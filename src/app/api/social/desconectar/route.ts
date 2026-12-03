/**
 * `POST /api/social/desconectar` — desliga o Instagram desta conta.
 *
 * Existe por um caso real (03/12/2026): a pessoa queria conectar @elleva.00, mas o
 * navegador estava logado no Instagram como @rotina.dabiomedica — a Meta autoriza
 * a sessão ativa, não a que a pessoa digita. Sem desconectar, o perfil fica preso
 * na conta errada e não há caminho na tela para trocar.
 *
 * A desconexão remove a conta no provedor e limpa o vínculo local, mantendo o
 * profile (que é do usuário) para a próxima conexão.
 */
import { NextRequest, NextResponse } from "next/server";

import { exigirSessao } from "@/lib/auth/supabase-servidor";
import { lerContaDoUsuario, limparContaDoUsuario } from "@/lib/social/repo";
import { desconectarConta, zernioConfigurado } from "@/lib/zernio/client";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const portao = await exigirSessao(request);
  if (!portao.ok) return portao.resposta;

  if (!(await zernioConfigurado())) {
    return NextResponse.json(
      { erro: "A publicação no Instagram não está ligada neste servidor.", codigo: "social_desligado" },
      { status: 503 },
    );
  }

  const conta = await lerContaDoUsuario(portao.sessao).catch(() => null);
  if (!conta?.accountId) {
    await limparContaDoUsuario(portao.sessao.usuario.id).catch(() => {});
    return NextResponse.json({ ok: true, jaEstavaDesconectado: true });
  }

  const remocao = await desconectarConta(conta.accountId);
  // Se o provedor recusar (conta já removida lá), ainda limpamos o vínculo local:
  // deixar o registro apontando para uma conta morta trava a reconexão.
  if (!remocao.ok) {
    console.warn("[desconectar] provedor recusou:", remocao.status, remocao.erro);
  }

  await limparContaDoUsuario(portao.sessao.usuario.id).catch(() => {});
  return NextResponse.json(
    { ok: true, removidaNoProvedor: remocao.ok },
    { headers: { "cache-control": "no-store" } },
  );
}
