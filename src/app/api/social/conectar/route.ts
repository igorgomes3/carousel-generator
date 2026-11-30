/**
 * `POST /api/social/conectar` — começa o OAuth do Instagram.
 *
 * Garante o profile da Zernio para este usuário (`externalId` = id do usuário) e
 * devolve a URL de autorização. O navegador vai para lá, a Meta autoriza e volta
 * em `/api/social/callback`.
 *
 * Sem `ZERNIO_API_KEY` a rota responde 503 com frase de produto, e a tela esconde
 * a publicação: o carrossel continua sendo entregue por download.
 */
import { NextRequest, NextResponse } from "next/server";

import { exigirSessao } from "@/lib/auth/supabase-servidor";
import { lerContaDoUsuario, salvarPerfilDoUsuario } from "@/lib/social/repo";
import { garantirPerfil, urlDeConexao, zernioConfigurado } from "@/lib/zernio/client";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const portao = await exigirSessao(request);
  if (!portao.ok) return portao.resposta;

  if (!(await zernioConfigurado())) {
    return NextResponse.json(
      {
        erro: "A publicação no Instagram ainda não está ligada neste servidor.",
        codigo: "social_desligado",
      },
      { status: 503 },
    );
  }

  const conta = await lerContaDoUsuario(portao.sessao).catch(() => null);
  let profileId = conta?.profileId ?? null;

  if (!profileId) {
    const nome = portao.sessao.usuario.nome || portao.sessao.usuario.email.split("@")[0];
    const perfil = await garantirPerfil(portao.sessao.usuario.id, nome);
    if (!perfil.ok || !perfil.dados?._id) {
      return NextResponse.json(
        { erro: perfil.erro ?? "Não foi possível preparar sua conta na Zernio." },
        { status: 502 },
      );
    }
    profileId = perfil.dados._id;
    await salvarPerfilDoUsuario(portao.sessao.usuario.id, profileId);
  }

  const base = (process.env.NEXT_PUBLIC_APP_URL ?? request.nextUrl.origin).replace(/\/$/, "");
  const conexao = await urlDeConexao(profileId, `${base}/api/social/callback`);
  if (!conexao.ok || !conexao.dados?.authUrl) {
    return NextResponse.json(
      { erro: conexao.erro ?? "A Zernio não devolveu a URL de autorização." },
      { status: 502 },
    );
  }

  return NextResponse.json(
    { authUrl: conexao.dados.authUrl },
    { headers: { "cache-control": "no-store" } },
  );
}
