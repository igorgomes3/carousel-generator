/**
 * Capturas de prova do bloco Zernio no painel do administrador.
 *
 * Roda contra o servidor já publicado, sem digitar senha no navegador: o access
 * token vem do BFF (`POST /api/auth/login`), é injetado como cookie `cr_sessao`
 * (httpOnly) junto do marcador `ac_sessao`, e o refresh vai para o localStorage
 * — sem ele `garantirSessao()` redireciona a página para o login.
 *
 * Também CLICA em "Testar conexão" e lê o resultado na tela: print de formulário
 * não prova que o botão funciona.
 *
 * Uso: `node scripts/capturas-zernio-admin.mjs [--url http://127.0.0.1:8099]`
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const iUrl = process.argv.indexOf("--url");
const BASE = (iUrl > -1 ? process.argv[iUrl + 1] : process.env.CAROUSEL_URL ?? "http://127.0.0.1:8099").replace(/\/$/, "");

const env = Object.fromEntries(
  fs
    .readFileSync(path.join(process.cwd(), ".env.local"), "utf8")
    .split("\n")
    .map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l.trim()))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]),
);
const cofre = JSON.parse(fs.readFileSync("/root/.ctxswap/contexts/carrossel/creds.json", "utf8")).env;
const email = process.env.CARROSSEL_QA_EMAIL ?? cofre.CARROSSEL_QA_EMAIL;
const senha = process.env.CARROSSEL_QA_PASSWORD ?? cofre.CARROSSEL_QA_PASSWORD;

const login = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, senha }),
});
const corpo = await login.json().catch(() => ({}));
if (login.status !== 200 || !corpo.access_token) {
  console.error("login falhou:", login.status, corpo.erro ?? "");
  process.exit(1);
}
const token = corpo.access_token;
const refresh = corpo.refresh_token ?? "";
console.log("login ok · token obtido pelo BFF (nada digitado no navegador)");

fs.mkdirSync("screenshots/30-11", { recursive: true });
const browser = await chromium.launch();
const resumo = [];

try {
  for (const [largura, sufixo] of [
    [1440, "1440"],
    [390, "390"],
  ]) {
    const ctx = await browser.newContext({ viewport: { width: largura, height: 1000 } });
    const url = new URL(BASE);
    const seguro = url.protocol === "https:";
    await ctx.addCookies([
      { name: "ac_sessao", value: "1", url: BASE, secure: seguro },
      { name: "cr_sessao", value: token, url: BASE, httpOnly: true, secure: seguro },
    ]);
    if (refresh) {
      await ctx.addInitScript((r) => {
        window.localStorage.setItem("ac_refresh", r);
      }, refresh);
    }

    const page = await ctx.newPage();
    await page.goto(`${BASE}/admin`, { waitUntil: "networkidle" });
    await page.waitForTimeout(900);

    const h1 = await page.locator("h1").first().textContent().catch(() => null);
    const temZernio = await page.getByText("Publicação no Instagram (Zernio)").count();
    const urlWebhook = await page
      .locator("code")
      .filter({ hasText: "/api/webhooks/zernio" })
      .first()
      .textContent()
      .catch(() => null);
    console.log(`[${sufixo}] h1: ${h1?.trim()} · bloco Zernio: ${temZernio > 0} · webhook: ${urlWebhook?.trim()}`);
    resumo.push({ sufixo, h1: h1?.trim(), blocoZernio: temZernio > 0, urlWebhook: urlWebhook?.trim() });

    await page.screenshot({ path: `screenshots/30-11/admin-zernio-${sufixo}.png`, fullPage: true });

    if (sufixo === "390") {
      // Toque de 44px e transbordo da URL: medidos, não estimados no print.
      const medidas = await page.evaluate(() => {
        const caixa = (el) => (el ? el.getBoundingClientRect() : null);
        const porTexto = (texto) =>
          [...document.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === texto);
        const codigo = [...document.querySelectorAll("code")].find((c) =>
          (c.textContent ?? "").includes("/api/webhooks/zernio"),
        );
        const copiar = caixa(porTexto("Copiar"));
        const testar = caixa(porTexto("Testar conexão"));
        return {
          copiar: copiar && { w: Math.round(copiar.width), h: Math.round(copiar.height) },
          testar: testar && { w: Math.round(testar.width), h: Math.round(testar.height) },
          urlTransborda: codigo ? codigo.scrollWidth > codigo.clientWidth + 1 : null,
          urlAltura: codigo ? Math.round(codigo.getBoundingClientRect().height) : null,
        };
      });
      console.log("medidas 390:", JSON.stringify(medidas));
      resumo.push({ sufixo: "medidas-390", ...medidas });
    }

    if (sufixo === "1440") {
      // Prova de que o botão faz a chamada real e mostra o resultado.
      await page.getByRole("button", { name: "Testar conexão" }).click();
      await page.waitForTimeout(4000);
      const resultado = await page
        .locator('[role="status"]')
        .first()
        .textContent()
        .catch(() => null);
      console.log("resultado do teste na tela:", resultado?.trim());
      resumo.push({ sufixo: "teste", resultado: resultado?.trim() });
      await page.screenshot({ path: "screenshots/30-11/admin-zernio-teste-1440.png", fullPage: true });
    }

    await ctx.close();
  }
} finally {
  await browser.close();
}

fs.writeFileSync("screenshots/30-11/resumo.json", JSON.stringify(resumo, null, 1));
