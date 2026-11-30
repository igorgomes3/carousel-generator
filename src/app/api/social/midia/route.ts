/**
 * `POST /api/social/midia` — sobe UM card para a Zernio e devolve a URL pública.
 *
 * Por que uma rota por arquivo: publicar cinco cards numa requisição só deixava a
 * tela com um "Enviando..." opaco por 20 a 40 segundos. Com uma chamada por card,
 * o navegador consegue mostrar progresso real (2 de 5 enviados) e a barra anda
 * conforme o trabalho acontece, em vez de fingir.
 *
 * A chave da Zernio continua só no servidor; o navegador manda a imagem, recebe a
 * URL e nada mais.
 */
import { NextRequest, NextResponse } from "next/server";

import { exigirSessao } from "@/lib/auth/supabase-servidor";
import { subirMidia, zernioConfigurado } from "@/lib/zernio/client";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BYTES = 8 * 1024 * 1024;

export async function POST(request: NextRequest) {
  const portao = await exigirSessao(request);
  if (!portao.ok) return portao.resposta;

  if (!(await zernioConfigurado())) {
    return NextResponse.json(
      { erro: "A publicação no Instagram ainda não está ligada neste servidor.", codigo: "social_desligado" },
      { status: 503 },
    );
  }

  const corpo = (await request.json().catch(() => null)) as
    | { imagem?: string; nome?: string }
    | null;

  const dataUrl = typeof corpo?.imagem === "string" ? corpo.imagem.trim() : "";
  const parsed = /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(dataUrl);
  if (!parsed) {
    return NextResponse.json({ erro: "A imagem do card não está em formato aceito." }, { status: 400 });
  }

  const bytes = Buffer.from(parsed[2], "base64");
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) {
    return NextResponse.json(
      { erro: "Cada card precisa ter até 8 MB em PNG ou JPEG." },
      { status: 400 },
    );
  }

  const nome = (corpo?.nome ?? "card.png").replace(/[^\w.-]+/g, "-").slice(-60) || "card.png";
  const arquivo = new File([bytes], nome, { type: parsed[1] });

  const envio = await subirMidia(arquivo);
  const url = envio.dados?.publicUrl ?? envio.dados?.url;
  if (!envio.ok || !url) {
    return NextResponse.json({ erro: envio.erro ?? "Falha ao subir a imagem." }, { status: 502 });
  }

  return NextResponse.json({ url }, { headers: { "cache-control": "no-store" } });
}
