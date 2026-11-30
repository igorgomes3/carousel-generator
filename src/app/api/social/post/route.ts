/**
 * `POST /api/social/post` — cria o post já com as imagens hospedadas.
 *
 * Segundo passo da publicação: o navegador sobe cada card em
 * `/api/social/midia` (com progresso visível) e aqui só se cria o carrossel com a
 * legenda, as URLs e o horário. Fica rápido (uma chamada) e a barra de progresso
 * reflete trabalho real.
 */
import { NextRequest, NextResponse } from "next/server";

import { exigirSessao } from "@/lib/auth/supabase-servidor";
import { lerContaDoUsuario, registrarPostSocial } from "@/lib/social/repo";
import { criarPost, zernioConfigurado } from "@/lib/zernio/client";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

const MAX_CARDS = 20;

export async function POST(request: NextRequest) {
  const portao = await exigirSessao(request);
  if (!portao.ok) return portao.resposta;

  if (!(await zernioConfigurado())) {
    return NextResponse.json(
      { erro: "A publicação no Instagram ainda não está ligada neste servidor.", codigo: "social_desligado" },
      { status: 503 },
    );
  }

  const corpo =
    ((await request.json().catch(() => null)) as
      | { projetoId?: string; legenda?: string; urls?: unknown; agendarPara?: string | null; rascunho?: boolean }
      | null) ?? {};

  const urls = Array.isArray(corpo.urls)
    ? corpo.urls.filter((u): u is string => typeof u === "string" && /^https:\/\//.test(u))
    : [];
  if (urls.length === 0) {
    return NextResponse.json({ erro: "Nenhuma imagem foi enviada." }, { status: 400 });
  }
  if (urls.length > MAX_CARDS) {
    return NextResponse.json(
      { erro: `O Instagram aceita no máximo ${MAX_CARDS} cards por carrossel.` },
      { status: 400 },
    );
  }

  const legenda = (corpo.legenda ?? "").trim();
  if (!legenda) {
    return NextResponse.json({ erro: "O carrossel precisa de legenda para publicar." }, { status: 400 });
  }

  const conta = await lerContaDoUsuario(portao.sessao).catch(() => null);
  if (!conta?.accountId || conta.status !== "conectado") {
    return NextResponse.json({ erro: "Conecte o Instagram antes de publicar.", codigo: "sem_conta" }, { status: 409 });
  }

  const pedido = await criarPost({
    accountId: conta.accountId,
    legenda,
    midias: urls.map((url) => ({ url, type: "image" as const })),
    agendarPara: corpo.agendarPara ?? null,
    rascunho: corpo.rascunho === true,
    idempotencia: `${portao.sessao.usuario.id}:${corpo?.projetoId ?? "avulso"}:${Date.now()}`,
    externalId: corpo?.projetoId ? String(corpo.projetoId).slice(0, 200) : undefined,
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
    status: post?.status ?? (corpo?.agendarPara ? "agendado" : "publicado"),
    permalink,
    agendadoPara: corpo.agendarPara ?? null,
  }).catch(() => {});

  return NextResponse.json(
    { ok: true, postId: post?._id ?? null, status: post?.status ?? null, permalink, agendadoPara: corpo?.agendarPara ?? null },
    { headers: { "cache-control": "no-store" } },
  );
}
