/**
 * `POST /api/social/publicar` — sobe os cards e cria o post na Zernio.
 *
 * Recebe as imagens como data URL porque é assim que o estúdio as tem hoje (o PNG
 * nasce no navegador). O servidor decodifica, sobe cada uma para a Zernio
 * (`upload-direct`, até 25 MB) e cria o carrossel com legenda + hashtags já
 * montadas pela publicação do projeto.
 *
 * Limites que vêm do Instagram e são checados antes de gastar rede: até 20 cards,
 * cada imagem até 8 MB.
 */
import { NextRequest, NextResponse } from "next/server";

import { exigirSessao } from "@/lib/auth/supabase-servidor";
import { lerContaDoUsuario, registrarPostSocial } from "@/lib/social/repo";
import { criarPost, subirMidia, zernioConfigurado } from "@/lib/zernio/client";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_CARDS = 20;
const MAX_BYTES = 8 * 1024 * 1024;

function dataUrlParaArquivo(dataUrl: string, nome: string): File | null {
  const m = /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(dataUrl.trim());
  if (!m) return null;
  const bytes = Buffer.from(m[2], "base64");
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) return null;
  return new File([bytes], nome, { type: m[1] });
}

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
    | {
        projetoId?: string;
        legenda?: string;
        imagens?: unknown;
        agendarPara?: string | null;
        rascunho?: boolean;
      }
    | null;

  if (!corpo) return NextResponse.json({ erro: "JSON inválido" }, { status: 400 });

  const imagens = Array.isArray(corpo.imagens) ? corpo.imagens.filter((i): i is string => typeof i === "string") : [];
  if (imagens.length === 0) {
    return NextResponse.json({ erro: "O carrossel não tem imagens para publicar." }, { status: 400 });
  }
  if (imagens.length > MAX_CARDS) {
    return NextResponse.json(
      { erro: `O Instagram aceita no máximo ${MAX_CARDS} cards por carrossel.` },
      { status: 400 },
    );
  }

  const conta = await lerContaDoUsuario(portao.sessao).catch(() => null);
  if (!conta?.accountId || conta.status !== "conectado") {
    return NextResponse.json(
      { erro: "Conecte o Instagram antes de publicar.", codigo: "sem_conta" },
      { status: 409 },
    );
  }

  // 1) mídia
  const urls: string[] = [];
  for (let i = 0; i < imagens.length; i += 1) {
    const arquivo = dataUrlParaArquivo(imagens[i], `card-${i + 1}.png`);
    if (!arquivo) {
      return NextResponse.json(
        { erro: `A imagem do card ${i + 1} não está em formato aceito (PNG/JPEG até 8 MB).` },
        { status: 400 },
      );
    }
    const envio = await subirMidia(arquivo);
    const url = envio.dados?.publicUrl ?? envio.dados?.url;
    if (!envio.ok || !url) {
      return NextResponse.json(
        { erro: envio.erro ?? `Falha ao subir a imagem do card ${i + 1}.` },
        { status: 502 },
      );
    }
    urls.push(url);
  }

  // 2) post
  const legenda = (corpo.legenda ?? "").trim();
  if (!legenda) {
    return NextResponse.json({ erro: "O carrossel precisa de legenda para publicar." }, { status: 400 });
  }

  const pedido = await criarPost({
    accountId: conta.accountId,
    legenda,
    midias: urls.map((url) => ({ url, type: "image" as const })),
    agendarPara: corpo.agendarPara ?? null,
    rascunho: corpo.rascunho === true,
    // idempotência por projeto + instante: repetir o clique não duplica o post
    idempotencia: `${portao.sessao.usuario.id}:${corpo.projetoId ?? "avulso"}:${Date.now()}`,
    externalId: corpo.projetoId ? String(corpo.projetoId).slice(0, 200) : undefined,
  });

  if (!pedido.ok) {
    await registrarPostSocial({
      userId: portao.sessao.usuario.id,
      projetoId: corpo.projetoId ?? null,
      zernioPostId: null,
      status: "falhou",
    }).catch(() => {});
    return NextResponse.json({ erro: pedido.erro ?? "A Zernio recusou a publicação." }, { status: 502 });
  }

  const post = pedido.dados?.post;
  const permalink = post?.platforms?.[0]?.platformPostUrl ?? null;
  await registrarPostSocial({
    userId: portao.sessao.usuario.id,
    projetoId: corpo.projetoId ?? null,
    zernioPostId: post?._id ?? null,
    status: post?.status ?? (corpo.agendarPara ? "agendado" : "publicado"),
    permalink,
    agendadoPara: corpo.agendarPara ?? null,
  }).catch(() => {});

  return NextResponse.json(
    {
      ok: true,
      postId: post?._id ?? null,
      status: post?.status ?? null,
      permalink,
      agendadoPara: corpo.agendarPara ?? null,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
