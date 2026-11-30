/**
 * `GET /api/social/callback` — volta do OAuth do Instagram.
 *
 * Página, não API: o navegador do usuário chega aqui, então o retorno é sempre um
 * redirect com motivo na query (`?social=ok` ou `?social=erro&motivo=...`), nunca
 * JSON na cara de quem clicou.
 *
 * A sessão é necessária para saber de quem é a conta; se o cookie sumiu no meio
 * do caminho (janela anônima, outro navegador), manda para o login e volta.
 */
import { NextRequest, NextResponse } from "next/server";

import { sessaoDoPedido } from "@/lib/auth/supabase-servidor";
import { lerContaDoUsuario, marcarContaConectada } from "@/lib/social/repo";
import { concluirConexao, contasDoPerfil, zernioConfigurado } from "@/lib/zernio/client";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? request.nextUrl.origin).replace(/\/$/, "");

  const sessao = await sessaoDoPedido(request).catch(() => null);
  if (!sessao) {
    return NextResponse.redirect(`${base}/login?de=/configuracoes`);
  }

  if (!(await zernioConfigurado())) {
    return NextResponse.redirect(`${base}/configuracoes?social=erro&motivo=desligado`);
  }

  const query = request.nextUrl.search.replace(/^\?/, "");
  const concluida = await concluirConexao(query);
  if (!concluida.ok) {
    const motivo = encodeURIComponent(concluida.erro ?? "falha ao concluir");
    return NextResponse.redirect(`${base}/configuracoes?social=erro&motivo=${motivo}`);
  }

  // A conta pode vir no retorno ou só na listagem do profile; a listagem é a
  // fonte confiável (é ela que o resto do produto usa como `accountId`).
  const conta = await lerContaDoUsuario(sessao).catch(() => null);
  const contas = conta?.profileId
    ? await contasDoPerfil(conta.profileId).catch(() => null)
    : null;

  const lista = contas?.dados?.accounts ?? [];
  const instagram = lista.find((c) => (c.platform ?? "instagram") === "instagram") ?? lista[0];
  const accountId = concluida.dados?.accountId ?? instagram?.accountId ?? "";
  const username = concluida.dados?.username ?? instagram?.username ?? null;

  if (!accountId) {
    return NextResponse.redirect(`${base}/configuracoes?social=erro&motivo=sem_conta`);
  }

  await marcarContaConectada(sessao.usuario.id, accountId, username).catch(() => {});
  return NextResponse.redirect(`${base}/configuracoes?social=ok`);
}
