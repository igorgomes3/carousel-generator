/**
 * `POST /api/autopilot/teste-agendado` — "Testar em 5 minutos".
 *
 * O atraso não vive no app: quem espera é o n8n (nó Wait), porque um timer de
 * navegador morre quando a aba fecha e um worker próprio seria mais um mecanismo
 * para manter. Aqui só disparamos o webhook do workflow com o usuário da sessão.
 */
import { NextRequest, NextResponse } from "next/server";

import { exigirSessao } from "@/lib/auth/supabase-servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WEBHOOK = "https://flow.vorc.app/webhook/contentx-teste-5min";

export async function POST(request: NextRequest) {
  const portao = await exigirSessao(request);
  if (!portao.ok) return portao.resposta;

  try {
    const res = await fetch(WEBHOOK, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: portao.sessao.usuario.id }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });

    if (!res.ok) {
      // 404 aqui quase sempre significa workflow inativo no n8n.
      const dica =
        res.status === 404
          ? "O workflow 'CONTENTX — teste em 5 min' está inativo no n8n. Ative-o no painel e tente de novo."
          : `O n8n recusou o pedido (${res.status}).`;
      return NextResponse.json({ erro: dica }, { status: 502 });
    }

    return NextResponse.json(
      { ok: true, quando: "5 minutos" },
      { headers: { "cache-control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { erro: "Não conseguimos falar com o n8n agora. Tente em instantes." },
      { status: 502 },
    );
  }
}
