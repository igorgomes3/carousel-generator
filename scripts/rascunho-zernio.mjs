/**
 * Rascunho de validação (30/11/2026) — canalothor / @rotina.dabiomedica.
 *
 * Abre o projeto no estúdio, rasteriza os cards COMPOSTOS (mesmos nós que o
 * download usa), sobe cada PNG para a Zernio e cria o post como RASCUNHO
 * (`isDraft`), que não publica nem agenda nada.
 *
 * Uso: node scripts/rascunho-zernio.mjs <projetoId>
 */
import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const BASE = process.env.CAROUSEL_URL ?? "https://app.contentx.com.br";
const projetoId = process.argv[2];
const tok = readFileSync("/tmp/tok_clecio.txt", "utf8").trim();
const apiKey = readFileSync("/tmp/zernio_key.txt", "utf8").trim();
const accountId = process.argv[3];

mkdirSync("/tmp/cards-clecio", { recursive: true });

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 1200 } });
await ctx.addCookies([
  { name: "ac_sessao", value: "1", url: BASE },
  { name: "cr_sessao", value: tok, url: BASE, httpOnly: true, secure: true },
]);
const p = await ctx.newPage();
await p.goto(`${BASE}/?abrir=${projetoId}`, { waitUntil: "networkidle" });
await p.waitForTimeout(3000);

const info = await p.evaluate(() => {
  const nodes = Array.from(document.querySelectorAll("[data-card-export]"));
  return nodes.map((n) => ({
    w: n.getBoundingClientRect().width,
    h: n.getBoundingClientRect().height,
    ow: n.offsetWidth,
    oh: n.offsetHeight,
  }));
});
console.log("cards no palco:", info.length, "| tamanho CSS:", JSON.stringify(info[0] ?? {}));

const nodes = p.locator("[data-card-export]");
const total = await nodes.count();
const arquivos = [];
for (let i = 0; i < total; i += 1) {
  const alvo = `/tmp/cards-clecio/card-${String(i + 1).padStart(2, "0")}.png`;
  await nodes.nth(i).screenshot({ path: alvo });
  arquivos.push(alvo);
}
await b.close();
console.log("rasterizados:", arquivos.length);

// sobe e cria o rascunho
const midias = [];
for (const arquivo of arquivos) {
  const bytes = readFileSync(arquivo);
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "image/png" }), arquivo.split("/").pop());
  const res = await fetch("https://zernio.com/api/v1/media/upload-direct", {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}` },
    body: form,
  });
  const dados = await res.json().catch(() => ({}));
  const url = dados.url ?? dados.publicUrl;
  console.log("upload", arquivo.split("/").pop(), res.status, url ? "ok" : JSON.stringify(dados).slice(0, 120));
  if (url) midias.push({ url, type: "image" });
}

const projeto = JSON.parse(readFileSync("/tmp/proj_clecio.json", "utf8"));
const documento = projeto.documento ?? {};
const legenda = [documento.legenda?.trim(), (documento.hashtags ?? []).join(" ")]
  .filter(Boolean)
  .join("\n\n");

const post = await fetch("https://zernio.com/api/v1/posts", {
  method: "POST",
  headers: {
    authorization: `Bearer ${apiKey}`,
    "content-type": "application/json",
    "idempotency-key": `rascunho-${projetoId}`,
  },
  body: JSON.stringify({
    content: legenda,
    mediaItems: midias,
    platforms: [{ platform: "instagram", accountId }],
    isDraft: true,
    title: `[rascunho] ${projeto.nome}`.slice(0, 110),
    externalId: projetoId,
  }),
});
const corpo = await post.json().catch(() => ({}));
console.log("rascunho:", post.status, JSON.stringify(corpo).slice(0, 300));
writeFileSync("/tmp/rascunho_resultado.json", JSON.stringify(corpo, null, 2));
