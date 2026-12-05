#!/usr/bin/env node
/**
 * Publica no Instagram o carrossel do dia gerado pelo autopilot.
 *
 * Roda depois do `autopilot-tick.sh` (que só cria TEXTO). Aqui:
 *
 *  1. acha os perfis com `publicar_automaticamente = true` e conta conectada;
 *  2. pega o projeto de hoje (`origem = autopilot`, `data_referencia = hoje`) que
 *     ainda não tem linha em `posts_sociais`;
 *  3. abre `/render/<token>` num Chromium headless e tira print de cada card no
 *     recorte 1080×1350 — o mesmo componente do estúdio, sem depender de sessão
 *     do usuário;
 *  4. sobe cada PNG para a Zernio e cria o post, AGENDADO para a hora do perfil
 *     (se a hora já passou, publica na hora);
 *  5. grava em `posts_sociais` para o webhook atualizar depois.
 *
 * Uso:
 *   node scripts/autopilot-publicar.mjs            # publica o que está pendente
 *   node scripts/autopilot-publicar.mjs --rascunho # cria rascunho (não publica)
 */
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const RAIZ = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const RASCUNHO = process.argv.includes("--rascunho");
const PROJETO_ARG = (process.argv.find((a) => a.startsWith("--projeto=")) ?? "").split("=")[1] || null;
const AGENDAR_ARG = (process.argv.find((a) => a.startsWith("--agendar=")) ?? "").split("=")[1] || null;
const CHAVE_ARG = (process.argv.find((a) => a.startsWith("--chave=")) ?? "").split("=")[1] || "";

const env = {};
for (const linha of readFileSync(`${RAIZ}/.env.local`, "utf8").split("\n")) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(linha.trim());
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const SB = env.CARROSSEL_SUPABASE_URL;
const SB_KEY = env.CARROSSEL_SUPABASE_SERVICE_ROLE_KEY;
const ZK = env.ZERNIO_API_KEY;
const APP = (env.NEXT_PUBLIC_APP_URL || "https://app.contentx.com.br").replace(/\/$/, "");

if (!SB || !SB_KEY || !ZK) {
  console.error("[autopilot-publicar] faltam credenciais (Supabase ou Zernio)");
  process.exit(1);
}

function sb(caminho, init = {}) {
  return fetch(`${SB}/rest/v1/${caminho}`, {
    ...init,
    headers: {
      apikey: SB_KEY,
      authorization: `Bearer ${SB_KEY}`,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  }).then(async (r) => ({ ok: r.ok, status: r.status, dados: await r.json().catch(() => null) }));
}

function hojeSP() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}

/**
 * Próxima ocorrência de HH:MM (São Paulo), SEMPRE no futuro.
 *
 * Antes, hora já passada virava `null` e o post era publicado na hora. Em
 * 30/11/2026 isso postou um carrossel sem autorização no perfil do cliente quando
 * rodei o job às 19h com hora configurada para 09h. Nunca publicar fora da janela:
 * se a hora do dia já passou, agenda para o dia seguinte.
 */
function quandoPublicar(hora) {
  const [h, m] = String(hora || "09:00").split(":").map((n) => Number.parseInt(n, 10) || 0);
  const agora = new Date();
  const agoraSP = new Date(agora.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
  const alvo = new Date(agoraSP);
  alvo.setHours(h, m, 0, 0);
  let diferenca = alvo.getTime() - agoraSP.getTime();
  if (diferenca <= 0) diferenca += 24 * 60 * 60 * 1000; // já passou hoje: amanhã
  return new Date(agora.getTime() + diferenca).toISOString();
}

async function renderizarCards(token, esperaImagem = []) {
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 1400 } });
    const page = await ctx.newPage();
    await page.goto(`${APP}/render/${token}`, { waitUntil: "networkidle", timeout: 60_000 });
    await page.waitForTimeout(1500);

    /**
     * Conferência (crítica do critic, 01/12/2026): PNG válido com a foto ausente
     * passa por qualquer teste de tamanho. Antes de rasterizar, cada card que o
     * documento diz ter imagem precisa de um <img> já decodificado e em data URL.
     * Sem isso, aborta em vez de publicar card chapado.
     */
    const estado = await page.evaluate(() =>
      Array.from(document.querySelectorAll("[data-card-export]")).map((n) => {
        const img = n.querySelector("img");
        if (!img) return { tem: false, ok: false, data: false };
        const src = img.getAttribute("src") ?? "";
        return { tem: true, ok: img.complete && img.naturalWidth > 0, data: src.startsWith("data:") };
      }),
    );
    for (let i = 0; i < esperaImagem.length; i += 1) {
      if (!esperaImagem[i]) continue;
      const e = estado[i];
      if (!e || !e.tem || !e.ok || !e.data) {
        throw new Error(`card ${i + 1}: a imagem não carregou no renderizador`);
      }
    }

    const nodes = page.locator("[data-card-export]");
    const total = await nodes.count();
    const cards = [];
    for (let i = 0; i < total; i += 1) {
      cards.push(await nodes.nth(i).screenshot({ type: "png" }));
    }
    return cards;
  } finally {
    await browser.close();
  }
}

async function subir(buffer, nome) {
  const form = new FormData();
  form.append("file", new Blob([buffer], { type: "image/png" }), nome);
  const res = await fetch("https://zernio.com/api/v1/media/upload-direct", {
    method: "POST",
    headers: { authorization: `Bearer ${ZK}` },
    body: form,
  });
  const dados = await res.json().catch(() => ({}));
  const url = dados.url ?? dados.publicUrl;
  if (!res.ok || !url) throw new Error(`upload falhou: ${res.status} ${JSON.stringify(dados).slice(0, 120)}`);
  return url;
}

async function criarPost({ accountId, legenda, urls, agendarPara, projetoId, rascunho }) {
  const corpo = {
    content: legenda,
    mediaItems: urls.map((url) => ({ url, type: "image" })),
    platforms: [{ platform: "instagram", accountId }],
    externalId: String(projetoId).slice(0, 200),
  };
  if (rascunho) corpo.isDraft = true;
  else if (agendarPara) corpo.scheduledFor = agendarPara;
  else corpo.publishNow = true;

  const res = await fetch("https://zernio.com/api/v1/posts", {
    method: "POST",
    headers: {
      authorization: `Bearer ${ZK}`,
      "content-type": "application/json",
      // Chave por execução: antes era fixa por projeto e o provedor devolvia o
      // post ANTIGO (com os cards sem foto) como se fosse a publicação nova.
      // Agora cada envio tem a sua; o duplo clique continua barrado pela UI.
      "idempotency-key": CHAVE_ARG || `autopilot-${projetoId}-${Date.now()}`,
    },
    body: JSON.stringify(corpo),
  });
  const dados = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`post falhou: ${res.status} ${JSON.stringify(dados).slice(0, 160)}`);
  return dados.post ?? {};
}

/* ------------------------------------------------------------------ */

/**
 * Modo `--projeto=<id>`: publica UM projeto, do servidor.
 *
 * É o caminho usado pelo botão da interface. Rasterizar no navegador dependia do
 * bundle carregado na aba (aba antiga publicava card sem foto) e do fetch das
 * imagens com cookie; aqui o renderizador é o mesmo Chromium do job diário, com
 * as imagens lidas do disco. Uma execução, um resultado verificável.
 */
if (PROJETO_ARG) {
  const linhasProjeto = await sb(
    `projetos?select=id,documento,token_publico&id=eq.${PROJETO_ARG}&limit=1`,
  );
  const projeto = (linhasProjeto.dados ?? [])[0];
  if (!projeto) {
    console.log(`RESULT=${JSON.stringify({ ok: false, erro: "Projeto não encontrado." })}`);
    process.exit(0);
  }

  const doc = projeto.documento ?? {};
  const dono = (await sb(`projetos?select=auth_user_id&id=eq.${PROJETO_ARG}&limit=1`)).dados?.[0]?.auth_user_id;
  const conta = (await sb(`contas_sociais?select=zernio_account_id,status&user_id=eq.${dono}&plataforma=eq.instagram&limit=1`)).dados?.[0];

  /**
   * Defesa em profundidade: a conta tem de estar sob o profile DESTE usuário.
   * Se o id do banco apontar para conta de outro profile, aborta em vez de
   * publicar no perfil alheio.
   */
  const perfilDoUsuario = (await sb(`contas_sociais?select=zernio_profile_id&user_id=eq.${dono}&plataforma=eq.instagram&limit=1`)).dados?.[0]?.zernio_profile_id;
  if (perfilDoUsuario && conta?.zernio_account_id) {
    const contasDoPerfil = await fetch(`https://zernio.com/api/v1/accounts?profileId=${perfilDoUsuario}`, {
      headers: { authorization: `Bearer ${ZK}` },
    }).then((r) => r.json()).catch(() => null);
    const pertence = (contasDoPerfil?.accounts ?? []).some(
      (a) => (a.accountId ?? a._id) === conta.zernio_account_id,
    );
    if (!pertence) {
      console.log(`RESULT=${JSON.stringify({ ok: false, erro: "A conta conectada não pertence a este perfil. Reconecte o Instagram." })}`);
      process.exit(0);
    }
  }

  if (!conta?.zernio_account_id || conta.status !== "conectado") {
    console.log(`RESULT=${JSON.stringify({ ok: false, erro: "Conecte o Instagram antes de publicar." })}`);
    process.exit(0);
  }

  const temImagem = (doc.slides ?? []).some((s) => Boolean(s?.imagem));
  if (!temImagem) {
    console.log(`RESULT=${JSON.stringify({ ok: false, erro: "Este carrossel está sem imagens. Gere a capa e tente de novo." })}`);
    process.exit(0);
  }

  const legenda = [String(doc.legenda ?? "").trim(), (doc.hashtags ?? []).join(" ")].filter(Boolean).join("\n\n");
  if (!legenda) {
    console.log(`RESULT=${JSON.stringify({ ok: false, erro: "O carrossel precisa de legenda para publicar." })}`);
    process.exit(0);
  }

  try {
    const esperaImagem = (doc.slides ?? []).map((s) => Boolean(s?.imagem));
    const cards = await renderizarCards(projeto.token_publico, esperaImagem);
    if (cards.length === 0) throw new Error("nenhum card renderizado");
    const urls = [];
    for (let i = 0; i < cards.length; i += 1) {
      urls.push(await subir(cards[i], `card-${String(i + 1).padStart(2, "0")}.png`));
    }
    const agendarPara = AGENDAR_ARG || (RASCUNHO ? null : quandoPublicar("09:00"));
    const post = await criarPost({
      accountId: conta.zernio_account_id,
      legenda,
      urls,
      /**
       * Sem `--agendar`, usa o horário calculado (09:00, ou amanhã se já passou).
       *
       * Antes ia `null` e `criarPost` caía em `publishNow: true`: qualquer
       * publicação sem --agendar saía NA HORA. Foi o que publicou de imediato em
       * 05/12/2026 (post Dgk-iaQCM_X) fora da janela das 09:00.
       */
      agendarPara: RASCUNHO ? null : agendarPara,
      projetoId: projeto.id,
      rascunho: RASCUNHO,
    });
    const permalink = post?.platforms?.[0]?.platformPostUrl ?? null;
    await sb(`posts_sociais`, {
      method: "POST",
      headers: { prefer: "return=minimal" },
      body: JSON.stringify({
        user_id: dono,
        projeto_id: projeto.id,
        zernio_post_id: post._id ?? null,
        plataforma: "instagram",
        status: post.status ?? (RASCUNHO ? "rascunho" : "publicado"),
        permalink,
        agendado_para: RASCUNHO ? null : agendarPara,
      }),
    });
    console.log(`RESULT=${JSON.stringify({ ok: true, postId: post._id ?? null, status: post.status ?? null, permalink, cards: cards.length })}`);
    process.exit(0);
  } catch (erro) {
    const msg = erro instanceof Error ? erro.message : String(erro);
    console.log(`RESULT=${JSON.stringify({ ok: false, erro: msg })}`);
    process.exit(0);
  }
}

const hoje = hojeSP();
const perfis = await sb(
  `perfis_automacao?select=user_id,publicar_automaticamente,hora_publicacao&publicar_automaticamente=eq.true&ativo=eq.true`,
);
if (!perfis.ok) {
  console.error("[autopilot-publicar] falha ao ler perfis:", perfis.status);
  process.exit(2);
}

let publicados = 0;
for (const perfil of perfis.dados ?? []) {
  const conta = await sb(
    `contas_sociais?select=zernio_account_id,username,status&user_id=eq.${perfil.user_id}&plataforma=eq.instagram&limit=1`,
  );
  const alvo = (conta.dados ?? [])[0];
  if (!alvo?.zernio_account_id || alvo.status !== "conectado") {
    console.log(`[autopilot-publicar] ${perfil.user_id}: Instagram não conectado, pulando`);
    continue;
  }

  const projetos = await sb(
    `projetos?select=id,documento,token_publico&auth_user_id=eq.${perfil.user_id}&origem=eq.autopilot&data_referencia=eq.${hoje}&order=criado_em.desc&limit=1`,
  );
  const projeto = (projetos.dados ?? [])[0];
  if (!projeto) {
    console.log(`[autopilot-publicar] ${perfil.user_id}: sem projeto de hoje`);
    continue;
  }

  const jaEnviado = await sb(`posts_sociais?select=id&projeto_id=eq.${projeto.id}&limit=1`);
  if ((jaEnviado.dados ?? []).length > 0) {
    console.log(`[autopilot-publicar] ${perfil.user_id}: post de hoje já enviado`);
    continue;
  }

  const doc = projeto.documento ?? {};

  /**
   * Autopilot gera TEXTO (capa é on-demand, por custo). Publicar automático sem
   * imagem sairia com cards de cor sólida no feed — foi o que aconteceu no teste
   * de 30/11/2026. Sem imagem, o post fica para publicação manual.
   */
  const temImagem = (doc.slides ?? []).some((s) => Boolean(s?.imagem));
  if (!temImagem) {
    console.log(`[autopilot-publicar] ${perfil.user_id}: projeto sem imagem, deixando para publicação manual`);
    continue;
  }
  const legenda = [String(doc.legenda ?? "").trim(), (doc.hashtags ?? []).join(" ")]
    .filter(Boolean)
    .join("\n\n");
  if (!legenda) {
    console.log(`[autopilot-publicar] ${perfil.user_id}: projeto sem legenda, pulando`);
    continue;
  }

  try {
    const esperaImagem = (doc.slides ?? []).map((s) => Boolean(s?.imagem));
    const cards = await renderizarCards(projeto.token_publico, esperaImagem);
    if (cards.length === 0) throw new Error("nenhum card renderizado");
    const urls = [];
    for (let i = 0; i < cards.length; i += 1) {
      urls.push(await subir(cards[i], `card-${String(i + 1).padStart(2, "0")}.png`));
    }
    const agendarPara = RASCUNHO ? null : quandoPublicar(perfil.hora_publicacao);
    const post = await criarPost({
      accountId: alvo.zernio_account_id,
      legenda,
      urls,
      agendarPara,
      projetoId: projeto.id,
      rascunho: RASCUNHO,
    });

    await sb(`posts_sociais`, {
      method: "POST",
      headers: { prefer: "return=minimal" },
      body: JSON.stringify({
        user_id: perfil.user_id,
        projeto_id: projeto.id,
        zernio_post_id: post._id ?? null,
        plataforma: "instagram",
        status: post.status ?? (RASCUNHO ? "rascunho" : agendarPara ? "agendado" : "publicado"),
        agendado_para: agendarPara,
      }),
    });

    publicados += 1;
    console.log(
      `[autopilot-publicar] ${perfil.user_id}: ${cards.length} cards → ${post.status}${agendarPara ? ` para ${agendarPara}` : ""}${RASCUNHO ? " (rascunho)" : ""}`,
    );
  } catch (erro) {
    console.error(`[autopilot-publicar] ${perfil.user_id}: ${erro instanceof Error ? erro.message : erro}`);
    await sb(`perfis_automacao?user_id=eq.${perfil.user_id}`, {
      method: "PATCH",
      headers: { prefer: "return=minimal" },
      body: JSON.stringify({
        ultimo_status: "erro_publicacao",
        ultimo_erro: String(erro instanceof Error ? erro.message : erro).slice(0, 400),
        atualizado_em: new Date().toISOString(),
      }),
    });
  }
}

console.log(`[autopilot-publicar] fim: ${publicados} perfil(is) publicados${RASCUNHO ? " (modo rascunho)" : ""}`);
