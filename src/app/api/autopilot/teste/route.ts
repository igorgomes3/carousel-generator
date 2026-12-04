/**
 * `POST /api/autopilot/teste` — "Testar agora" na tela do post diário.
 *
 * Roda UMA etapa por chamada, em nome do próprio usuário autenticado. A tela
 * encadeia as quatro (pauta → texto → imagens → projeto) mostrando progresso, e
 * no fim leva a pessoa ao projeto gerado — que ela revisa e publica pelo botão
 * normal, como qualquer carrossel.
 *
 * Por que etapa por etapa: o caminho completo leva 2–6 minutos (a geração de
 * imagens é a parte lenta). Uma chamada única estouraria qualquer timeout de
 * navegador e não daria sinal de vida.
 */
import { NextRequest, NextResponse } from "next/server";

import { exigirSessao } from "@/lib/auth/supabase-servidor";
import { ETAPAS, executarEtapa, hojeSP, type Etapa } from "@/lib/autopilot/etapas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 900;

export async function POST(request: NextRequest) {
  const portao = await exigirSessao(request);
  if (!portao.ok) return portao.resposta;

  const corpo = (await request.json().catch(() => null)) as { etapa?: Etapa } | null;
  const etapa = ETAPAS.includes(corpo?.etapa as Etapa) ? (corpo?.etapa as Etapa) : null;
  if (!etapa) return NextResponse.json({ erro: "etapa inválida" }, { status: 400 });

  const resultado = await executarEtapa(portao.sessao.usuario.id, etapa, {
    origem: "teste",
    data: hojeSP(),
  });

  return NextResponse.json(resultado, {
    status: resultado.ok ? 200 : 502,
    headers: { "cache-control": "no-store" },
  });
}
