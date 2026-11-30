/**
 * `GET /api/social/callback` — volta do OAuth do Instagram.
 *
 * Como o fluxo realmente funciona (medido em 30/11/2026 contra a API):
 *
 * 1. `GET /v1/connect/instagram?…&redirect_url=<aqui>` devolve o `authUrl`;
 * 2. o Instagram devolve o `code` para a ZERNIO (`connect/instagram/callback`);
 * 3. a Zernio troca o code, cria a conta e só então manda o navegador para o
 *    nosso `redirect_url`. **Não há nada para trocar deste lado.**
 *
 * O bug corrigido: a versão anterior chamava `POST /v1/connect/instagram` com a
 * query recebida, tentando "concluir" um OAuth que a Zernio já havia concluído.
 * Ela recusava, e o usuário via "não foi possível conectar" mesmo tendo autorizado
 * tudo no Instagram.
 *
 * Duas defesas:
 * - se a query trouxer `code` + `state` (a Zernio repassou o OAuth cru), aí sim
 *   trocamos pelo endpoint de conexão;
 * - o estado final vem de `GET /v1/accounts?profileId=…`, que é a fonte de verdade
 *   sobre a conta existir — e o webhook `account.connected` cobre o caso de o
 *   navegador nunca voltar.
 */
import { NextRequest, NextResponse } from "next/server";

import { sessaoDoPedido } from "@/lib/auth/supabase-servidor";
import { lerContaDoUsuario, marcarContaConectada } from "@/lib/social/repo";
import { concluirConexao, contasDoPerfil, zernioConfigurado } from "@/lib/zernio/client";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? request.nextUrl.origin).replace(/\/$/, "");

  const sessao = await sessaoDoPedido(request).catch(() => null);
  if (!sessao) return NextResponse.redirect(`${base}/login?de=/configuracoes`);

  if (!(await zernioConfigurado())) {
    return NextResponse.redirect(`${base}/configuracoes?social=erro&motivo=desligado`);
  }

  const params = request.nextUrl.searchParams;
  console.log(
    "[social/callback] retorno:",
    Array.from(params.keys()).join(",") || "(sem query)",
    "| erro:",
    params.get("error") ?? "-",
  );

  if (params.get("code") && params.get("state")) {
    const troca = await concluirConexao(request.nextUrl.search.replace(/^\?/, ""));
    if (!troca.ok) {
      console.error("[social/callback] troca do code falhou:", troca.status, troca.erro);
    }
  }

  const conta = await lerContaDoUsuario(sessao).catch(() => null);
  if (!conta?.profileId) {
    return NextResponse.redirect(`${base}/configuracoes?social=erro&motivo=sem_perfil`);
  }

  const contas = await contasDoPerfil(conta.profileId).catch(() => null);
  const lista = contas?.dados?.accounts ?? [];
  const instagram =
    lista.find((c) => (c.platform ?? "instagram") === "instagram") ?? lista[0] ?? null;

  if (!instagram?.accountId) {
    const motivo = params.get("error") ?? params.get("error_description") ?? "sem_conta";
    console.error("[social/callback] sem conta no perfil", conta.profileId, "| motivo:", motivo);
    return NextResponse.redirect(
      `${base}/configuracoes?social=erro&motivo=${encodeURIComponent(String(motivo).slice(0, 60))}`,
    );
  }

  await marcarContaConectada(
    sessao.usuario.id,
    instagram.accountId,
    instagram.username ?? null,
  ).catch(() => {});
  return NextResponse.redirect(`${base}/configuracoes?social=ok`);
}
