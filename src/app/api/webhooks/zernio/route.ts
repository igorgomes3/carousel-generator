/**
 * `POST /api/webhooks/zernio` — eventos de publicação.
 *
 * Contrato da Zernio (conferido na skill oficial):
 * - `POST` JSON, `X-Zernio-Event` diz o evento;
 * - `X-Zernio-Signature` é HMAC-SHA256 **do corpo cru** com o nosso secret;
 * - responder 2xx em até 5 s;
 * - entrega at-least-once → dedupe por `X-Zernio-Event-Id`.
 *
 * Assinatura inválida é 400 e não processa. Evento repetido é 200 imediato (sem
 * reprocessar), porque recusar faria a Zernio tentar de novo por horas.
 */
import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";

import { atualizarPorPostZernio, marcarContaConectada, registrarEvento } from "@/lib/social/repo";
import { configZernioEfetiva } from "@/lib/zernio/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Payload {
  id?: string;
  event?: string;
  profiles?: { id?: string; externalId?: string }[];
  post?: { _id?: string; status?: string; platforms?: { platformPostUrl?: string; status?: string }[] };
  account?: { accountId?: string; username?: string };
  error?: string;
  message?: string;
}

export async function POST(request: NextRequest) {
  const cfg = await configZernioEfetiva();
  const segredo = cfg.webhookSecret;
  if (!cfg.apiKey || !segredo) {
    // Sem configuração não há como validar assinatura; 503 faz a Zernio recolocar
    // na fila em vez de dead-letter imediato.
    return NextResponse.json({ ok: false, motivo: "nao_configurado" }, { status: 503 });
  }

  const cru = await request.text();
  const recebida = request.headers.get("x-zernio-signature") ?? "";
  const esperada = crypto.createHmac("sha256", segredo).update(cru).digest("hex");

  const iguais =
    recebida.length === esperada.length &&
    crypto.timingSafeEqual(Buffer.from(recebida, "utf8"), Buffer.from(esperada, "utf8"));
  if (!iguais) {
    return NextResponse.json({ ok: false, motivo: "assinatura_invalida" }, { status: 400 });
  }

  let payload: Payload = {};
  try {
    payload = JSON.parse(cru) as Payload;
  } catch {
    return NextResponse.json({ ok: false, motivo: "json_invalido" }, { status: 400 });
  }

  const idEvento = request.headers.get("x-zernio-event-id") ?? payload.id ?? "";
  if (idEvento) {
    const { novo } = await registrarEvento(idEvento, payload.event ?? "desconhecido", payload).catch(
      () => ({ novo: true }),
    );
    if (!novo) return NextResponse.json({ ok: true, duplicado: true });
  }

  const postId = payload.post?._id;

  try {
    switch (payload.event) {
      case "post.published":
      case "post.platform.published": {
        if (postId) {
          const permalink = payload.post?.platforms?.[0]?.platformPostUrl ?? null;
          await atualizarPorPostZernio(postId, { status: "publicado", permalink, erro: null });
        }
        break;
      }
      case "post.failed":
      case "post.platform.failed": {
        if (postId) {
          await atualizarPorPostZernio(postId, {
            status: "falhou",
            erro: (payload.error ?? payload.message ?? "falha na publicação").slice(0, 400),
          });
        }
        break;
      }
      case "account.connected": {
        // `externalId` é o nosso user_id: a conexão pode ser registrada mesmo se o
        // navegador do usuário nunca voltar ao nosso callback.
        const userId = payload.profiles?.[0]?.externalId;
        const accountId = payload.account?.accountId;
        if (userId && accountId) {
          await marcarContaConectada(userId, accountId, payload.account?.username ?? null);
        }
        break;
      }
      case "account.disconnected": {
        const userId = payload.profiles?.[0]?.externalId;
        if (userId) {
          const { comoServico } = await import("@/lib/auth/supabase-servidor");
          await comoServico<null>(`contas_sociais?user_id=eq.${userId}`, {
            method: "PATCH",
            headers: { prefer: "return=minimal" },
            body: JSON.stringify({ status: "desconectado", atualizado_em: new Date().toISOString() }),
          }).catch(() => {});
        }
        break;
      }
      default:
        // Eventos que não mudam o nosso estado (agendado, analytics…) já ficaram
        // registrados na tabela de dedupe.
        break;
    }
  } catch (erro) {
    console.error("[webhook zernio] falha ao processar:", erro);
    // 500 faz a Zernio tentar de novo; a dedupe evita reprocessar o que já passou.
    return NextResponse.json({ ok: false }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
