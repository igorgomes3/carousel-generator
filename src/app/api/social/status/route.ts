/**
 * `GET /api/social/status` — a conta social está pronta para publicar?
 *
 * A tela usa isto para decidir entre "Conectar Instagram" e "Publicar no
 * Instagram". Quando a Zernio não está configurada, responde `configurado: false`
 * e a interface não oferece publicação (o produto segue entregando PNG).
 *
 * **Reconciliação:** se a conta existe no provedor mas o nosso banco ainda diz
 * `perfil_criado`, conserta aqui. O webhook `account.connected` é a fonte de
 * verdade, mas pode chegar antes do deploy que passou a tratá-lo — foi o que
 * aconteceu com a conta do Clécio em 30/11/2026: o Instagram conectou, o provedor
 * registrou, e o banco ficou atrás.
 */
import { NextRequest, NextResponse } from "next/server";

import { exigirSessao } from "@/lib/auth/supabase-servidor";
import { lerContaDoUsuario, marcarContaConectada } from "@/lib/social/repo";
import { contasDoPerfil, zernioConfigurado } from "@/lib/zernio/client";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const portao = await exigirSessao(request);
  if (!portao.ok) return portao.resposta;

  const configurado = await zernioConfigurado();
  if (!configurado) {
    return NextResponse.json(
      { configurado: false, conectado: false, username: null, plataforma: "instagram" },
      { headers: { "cache-control": "no-store" } },
    );
  }

  let conta = await lerContaDoUsuario(portao.sessao).catch(() => null);

  if (conta?.profileId && !conta.accountId) {
    const provider = await contasDoPerfil(conta.profileId).catch(() => null);
    const lista = provider?.dados?.accounts ?? [];
    const instagram =
      lista.find((c) => (c.platform ?? "instagram") === "instagram") ?? lista[0] ?? null;
    if (instagram?.accountId) {
      await marcarContaConectada(
        portao.sessao.usuario.id,
        instagram.accountId,
        instagram.username ?? null,
      ).catch(() => {});
      conta = {
        ...conta,
        accountId: instagram.accountId,
        username: instagram.username ?? null,
        status: "conectado",
      };
    }
  }

  return NextResponse.json(
    {
      configurado,
      conectado: Boolean(conta?.accountId && conta?.status === "conectado"),
      username: conta?.username ?? null,
      plataforma: "instagram",
    },
    { headers: { "cache-control": "no-store" } },
  );
}
