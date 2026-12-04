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
  return NextResponse.json({ hoje, usuarios }, { headers: { "cache-control": "no-store" } });
}

export async function POST(request: NextRequest) {
  if (!autorizado(request)) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });

  const corpo = (await request.json().catch(() => null)) as
    | { userId?: string; etapa?: Etapa; origem?: "autopilot" | "teste" }
    | null;
  const userId = typeof corpo?.userId === "string" ? corpo.userId : "";
  const etapa = ETAPAS.includes(corpo?.etapa as Etapa) ? (corpo?.etapa as Etapa) : null;
  if (!userId || !etapa) return NextResponse.json({ erro: "informe userId e etapa" }, { status: 400 });

  // `origem: "teste"` permite o workflow de teste agendado (5 min) rodar sem sessão.
  const origem = corpo?.origem === "teste" ? "teste" : "autopilot";
  const resultado = await executarEtapa(userId, etapa, { origem, data: hojeSP() });
  return NextResponse.json(resultado, { status: resultado.ok ? 200 : 502 });
}
