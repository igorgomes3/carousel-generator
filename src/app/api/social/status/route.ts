/**
 * `GET /api/social/status` — a conta social está pronta para publicar?
 *
 * A tela usa isto para decidir entre "Conectar Instagram" e "Publicar no
 * Instagram". Quando a Zernio não está configurada no servidor, responde
 * `configurado: false` e a interface simplesmente não oferece publicação —
 * o produto continua entregando PNG.
 */
import { NextRequest, NextResponse } from "next/server";

import { exigirSessao } from "@/lib/auth/supabase-servidor";
import { lerContaDoUsuario } from "@/lib/social/repo";
import { zernioConfigurado } from "@/lib/zernio/client";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const portao = await exigirSessao(request);
  if (!portao.ok) return portao.resposta;

  const configurado = await zernioConfigurado();
  const conta = configurado ? await lerContaDoUsuario(portao.sessao).catch(() => null) : null;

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
