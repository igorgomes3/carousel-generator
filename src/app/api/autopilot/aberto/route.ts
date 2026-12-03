/**
 * `POST /api/autopilot/aberto` — o usuário abriu um post automático.
 *
 * Zera o freio de inatividade (`posts_sem_abrir`). Sem esta rota o contador só
 * subia: o piloto pausava após 3 posts não abertos e **não havia como voltar** —
 * a tela mandava "abra qualquer post e ative de novo", mas abrir não fazia nada.
 */
import { NextRequest, NextResponse } from "next/server";

import { exigirSessao } from "@/lib/auth/supabase-servidor";
import { marcarPostAberto } from "@/lib/autopilot/perfil";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const portao = await exigirSessao(request);
  if (!portao.ok) return portao.resposta;

  await marcarPostAberto(portao.sessao).catch(() => {});
  return NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
