/**
 * `POST /api/admin/zernio/teste` — a credencial salva funciona de verdade?
 *
 * Só administrador. Faz uma chamada REAL (`GET /v1/accounts`, ~8 s de teto) e
 * devolve status, latência e contagem de contas. Validar só o formato da string
 * aprovaria chave revogada, e a falha apareceria depois, na primeira publicação
 * de um cliente — que é o momento mais caro para descobrir.
 *
 * Não é leitura de estado: é ação, por isso POST. Nunca devolve a chave, só o
 * resultado e de onde ela veio (painel ou ambiente).
 */
import { NextRequest, NextResponse } from "next/server";

import { ehAdmin } from "@/lib/auth/admin";
import { exigirSessao } from "@/lib/auth/supabase-servidor";
import { testarConexao } from "@/lib/zernio/client";
import { ambienteZernio, lerConfigZernio } from "@/lib/zernio/config";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  const portao = await exigirSessao(request);
  if (!portao.ok) return portao.resposta;

  if (!ehAdmin(portao.sessao.usuario.email)) {
    return NextResponse.json({ erro: "Apenas o administrador acessa esta área." }, { status: 403 });
  }

  const [cfg, ambiente] = await Promise.all([
    lerConfigZernio().catch(() => null),
    Promise.resolve(ambienteZernio()),
  ]);
  const origem = cfg?.apiKey ? "painel" : ambiente.apiKey ? "ambiente" : "nenhuma";

  const teste = await testarConexao();

  return NextResponse.json(
    { ...teste, origem },
    { headers: { "cache-control": "no-store" } },
  );
}
