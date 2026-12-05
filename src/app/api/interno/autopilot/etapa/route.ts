/**
 * `GET|POST /api/interno/autopilot/etapa` — o post diário em etapas (cron/n8n).
 *
 * A lógica vive em `lib/autopilot/etapas.ts`, porque o botão "Testar agora" da
 * tela precisa do mesmo caminho (mudando só a origem do projeto). Autenticação:
 * `x-cron-secret`; o navegador nunca chama esta rota.
 */
import { NextRequest, NextResponse } from "next/server";

import { comoServico } from "@/lib/auth/supabase-servidor";
import { ETAPAS, executarEtapa, hojeSP, type Etapa } from "@/lib/autopilot/etapas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 900;

function autorizado(request: NextRequest): boolean {
  const segredo = process.env.AUTOPILOT_CRON_SECRET?.trim();
  return Boolean(segredo) && request.headers.get("x-cron-secret") === segredo;
}

/** Quem está elegível hoje — o workflow do n8n usa para iterar. */
export async function GET(request: NextRequest) {
  if (!autorizado(request)) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });

  const hoje = hojeSP();
  const { dados } = await comoServico<{ user_id: string }[]>(
    "perfis_automacao?select=user_id&ativo=eq.true&liberado=eq.true&limit=50",
  );
  const { dados: feitos } = await comoServico<{ auth_user_id: string }[]>(
    `projetos?select=auth_user_id&origem=eq.autopilot&data_referencia=eq.${hoje}`,
  );
  const jaTem = new Set((feitos ?? []).map((f) => f.auth_user_id));
  const usuarios = (dados ?? []).map((d) => d.user_id).filter((id) => !jaTem.has(id));
  /**
   * Resposta em ARRAY, de propósito.
   *
   * O workflow do n8n consumia `{hoje, usuarios}` e precisava de um nó Split Out
   * para virar itens. Na execução real de 05/12/2026 o Split Out devolveu zero
   * itens, o laço não rodou e o dia ficou sem post (execução "success" em 2 s).
   * Com o corpo sendo um array, o próprio n8n cria um item por usuário.
   */
  return NextResponse.json(
    usuarios.map((userId) => ({ userId })),
    { headers: { "cache-control": "no-store", "x-hoje": hoje } },
  );
}

export async function POST(request: NextRequest) {
  if (!autorizado(request)) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });

  const corpo = (await request.json().catch(() => null)) as
    | { userId?: string; projetoId?: string; etapa?: Etapa; origem?: "autopilot" | "teste" }
    | null;
  let userId = typeof corpo?.userId === "string" ? corpo.userId : "";

  /**
   * Etapa de publicação pode vir só com `projetoId`.
   *
   * O n8n perde o `userId` do laço depois que a etapa anterior devolve outro
   * corpo (foi o 400 de 05/12/2026 no nó "5. Publicação"). O projeto já sabe de
   * quem é; aqui derivamos o dono em vez de exigir o campo de quem chama.
   */
  if (!userId && typeof corpo?.projetoId === "string" && corpo.etapa === "publicacao") {
    const { dados } = await comoServico<{ auth_user_id: string }[]>(
      `projetos?select=auth_user_id&id=eq.${corpo.projetoId}&limit=1`,
    );
    userId = dados?.[0]?.auth_user_id ?? "";
  }
  const etapa = ETAPAS.includes(corpo?.etapa as Etapa) ? (corpo?.etapa as Etapa) : null;
  if (!userId || !etapa) return NextResponse.json({ erro: "informe userId e etapa" }, { status: 400 });

  // `origem: "teste"` permite o workflow de teste agendado (5 min) rodar sem sessão.
  const origem = corpo?.origem === "teste" ? "teste" : "autopilot";
  const resultado = await executarEtapa(userId, etapa, { origem, data: hojeSP() });
  return NextResponse.json(resultado, { status: resultado.ok ? 200 : 502 });
}
