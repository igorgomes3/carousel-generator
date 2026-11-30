/**
 * Prova da configuração da Zernio no painel do administrador.
 *
 * O que este script prova, em ordem, com uma asserção por linha:
 *
 *  1. as rotas de admin respondem 401 sem sessão (não 200, não 500);
 *  2. o GET devolve máscara e origem, e o corpo NÃO contém a chave nem o
 *     segredo (comparado com o que está gravado no banco);
 *  3. `POST /api/admin/zernio/teste` faz chamada real e volta `ok: true`;
 *  4. o valor do BANCO manda: gravar uma chave inválida no painel faz o teste
 *     falhar com 401, mesmo existindo uma chave boa no `.env` — é o único jeito
 *     de separar "lê do banco" de "lê do ambiente";
 *  5. restaurar a chave real volta o teste para `ok: true`;
 *  6. o webhook continua validando com o segredo do banco: assinatura correta
 *     200, repetição `duplicado: true`, assinatura falsa 400.
 *
 * Uso: `node scripts/prova-zernio-admin.mjs [--url http://127.0.0.1:8099]`.
 * Credenciais vêm de `CARROSSEL_QA_EMAIL`/`CARROSSEL_QA_PASSWORD` no ambiente ou
 * do cofre do contexto. As chaves vêm do `.env.local` (nada é impresso).
 */
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";

const RAIZ = process.cwd();
const argUrl = process.argv.indexOf("--url");
const BASE = (argUrl > -1 ? process.argv[argUrl + 1] : "http://127.0.0.1:8099").replace(/\/$/, "");

let falhas = 0;
function ok(nome, condicao, detalhe = "") {
  if (condicao) {
    console.log(`ok   ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
  } else {
    falhas += 1;
    console.log(`FALHA ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
  }
}

function lerEnv(arquivo) {
  const env = {};
  if (!fs.existsSync(arquivo)) return env;
  for (const linha of fs.readFileSync(arquivo, "utf8").split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(linha.trim());
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

const env = lerEnv(path.join(RAIZ, ".env.local"));
const cofre = JSON.parse(
  fs.readFileSync("/root/.ctxswap/contexts/carrossel/creds.json", "utf8"),
).env;
const email = process.env.CARROSSEL_QA_EMAIL ?? env.CARROSSEL_QA_EMAIL ?? cofre.CARROSSEL_QA_EMAIL;
const senha = process.env.CARROSSEL_QA_PASSWORD ?? env.CARROSSEL_QA_PASSWORD ?? cofre.CARROSSEL_QA_PASSWORD;

const banco = env.CARROSSEL_SUPABASE_URL.replace(/\/$/, "");
const servico = env.CARROSSEL_SUPABASE_SERVICE_ROLE_KEY;

async function restaurarBanco() {
  const res = await fetch(`${banco}/rest/v1/config_zernio?select=*`, {
    headers: { apikey: servico, authorization: `Bearer ${servico}` },
  });
  return (await res.json())[0] ?? null;
}

/* 1. sem sessão ------------------------------------------------------------ */

{
  const get = await fetch(`${BASE}/api/admin/config`);
  ok("GET /api/admin/config sem sessão responde 401", get.status === 401, `status ${get.status}`);

  const teste = await fetch(`${BASE}/api/admin/zernio/teste`, { method: "POST" });
  ok("POST /api/admin/zernio/teste sem sessão responde 401", teste.status === 401, `status ${teste.status}`);
}

/* 2. login de administrador ------------------------------------------------ */

const login = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, senha }),
});
const corpoLogin = await login.json().catch(() => ({}));
const cookie = (login.headers.getSetCookie?.() ?? [])
  .map((c) => c.split(";")[0])
  .join("; ");
ok("login de administrador responde 200 com cookie", login.status === 200 && cookie.length > 0, `status ${login.status} · ${corpoLogin.usuario?.email ?? "?"}`);

const comSessao = (extra = {}) => ({
  ...extra,
  headers: { ...(extra.headers ?? {}), cookie },
});

/* 3. GET do painel: máscara e origem, nunca o valor ------------------------ */

const linhaBanco = await restaurarBanco();
const chaveBanco = linhaBanco?.api_key ?? "";
const segredoBanco = linhaBanco?.webhook_secret ?? "";
ok("banco tem chave da Zernio gravada", chaveBanco.length > 20, `${chaveBanco.length} caracteres`);
ok("banco tem segredo de webhook gravado", segredoBanco.length > 20, `${segredoBanco.length} caracteres`);

const get = await fetch(`${BASE}/api/admin/config`, { ...comSessao(), cache: "no-store" });
const textoGet = await get.text();
const dados = JSON.parse(textoGet || "{}");
const z = dados.config?.zernio ?? {};

ok("GET /api/admin/config responde 200 para admin", get.status === 200, `status ${get.status}`);
ok("origem da chave da API é o painel", z.origem?.apiKey === "painel", String(z.origem?.apiKey));
ok("origem do segredo é o painel", z.origem?.webhookSecret === "painel", String(z.origem?.webhookSecret));
ok("máscara da chave presente", typeof z.apiKeyMascara === "string" && z.apiKeyMascara.includes("•"), String(z.apiKeyMascara));
ok("máscara do segredo presente", typeof z.webhookSecretMascara === "string" && z.webhookSecretMascara.includes("•"), String(z.webhookSecretMascara));
ok("corpo do GET não contém a chave gravada", !textoGet.includes(chaveBanco));
ok("corpo do GET não contém o segredo gravado", !textoGet.includes(segredoBanco));
ok("URL do webhook aponta para a rota certa", String(z.webhookUrl).endsWith("/api/webhooks/zernio"), String(z.webhookUrl));

/* 4. teste real ------------------------------------------------------------ */

const teste1 = await fetch(`${BASE}/api/admin/zernio/teste`, comSessao({ method: "POST" }));
const t1 = await teste1.json().catch(() => ({}));
ok("teste com a chave do banco passa", teste1.status === 200 && t1.ok === true, `status ${t1.status} · ${t1.latenciaMs} ms · ${t1.contas} conta(s) · origem ${t1.origem}`);

/* 5. o banco manda, não o ambiente ---------------------------------------- */

const ambienteTemChave = Boolean(env.ZERNIO_API_KEY);
const falsa = `sk_prova_painel_${Date.now()}`;
const put = await fetch(`${BASE}/api/admin/config`, {
  ...comSessao({ method: "PUT" }),
  headers: { "content-type": "application/json", cookie },
  body: JSON.stringify({ zernioApiKey: falsa }),
});
ok("PUT da chave falsa responde 200", put.status === 200, `status ${put.status}`);

const teste2 = await fetch(`${BASE}/api/admin/zernio/teste`, comSessao({ method: "POST" }));
const t2 = await teste2.json().catch(() => ({}));
ok("chave falsa no painel faz o teste falhar", teste2.status === 200 && t2.ok === false, `ok=${t2.ok} status=${t2.status} erro="${t2.erro ?? ""}"`);
if (ambienteTemChave) {
  ok(
    "com chave válida no .env o teste AINDA falha (prova que lê do banco)",
    t2.ok === false,
    "se tivesse passado, o código estaria lendo o ambiente",
  );
}

const getFalsa = await fetch(`${BASE}/api/admin/config`, { ...comSessao(), cache: "no-store" });
const mFalsa = (await getFalsa.json()).config?.zernio?.apiKeyMascara ?? "";
ok("máscara muda para a chave falsa", mFalsa === `${falsa.slice(0, 4)}••••${falsa.slice(-4)}`, mFalsa);

/* 6. restaura a chave real ------------------------------------------------- */

const putReal = await fetch(`${BASE}/api/admin/config`, {
  ...comSessao({ method: "PUT" }),
  headers: { "content-type": "application/json", cookie },
  body: JSON.stringify({ zernioApiKey: chaveBanco }),
});
ok("PUT da chave real responde 200", putReal.status === 200, `status ${putReal.status}`);

const teste3 = await fetch(`${BASE}/api/admin/zernio/teste`, comSessao({ method: "POST" }));
const t3 = await teste3.json().catch(() => ({}));
ok("teste volta a passar com a chave real", t3.ok === true, `status ${t3.status} · ${t3.latenciaMs} ms · origem ${t3.origem}`);

/* 7. webhook assinado com o segredo do banco ------------------------------- */

const payload = JSON.stringify({
  id: `prova-painel-${Date.now()}`,
  event: "post.scheduled",
  post: { _id: "prova-painel" },
});
const assinatura = crypto.createHmac("sha256", segredoBanco).update(payload).digest("hex");
const idEvento = JSON.parse(payload).id;

const envio1 = await fetch(`${BASE}/api/webhooks/zernio`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-zernio-signature": assinatura,
    "x-zernio-event-id": idEvento,
    "x-zernio-event": "post.scheduled",
  },
  body: payload,
});
const r1 = await envio1.json().catch(() => ({}));
ok("webhook com assinatura do segredo do banco responde 200", envio1.status === 200 && r1.ok === true, `status ${envio1.status}`);

const envio2 = await fetch(`${BASE}/api/webhooks/zernio`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-zernio-signature": assinatura,
    "x-zernio-event-id": idEvento,
  },
  body: payload,
});
const r2 = await envio2.json().catch(() => ({}));
ok("mesmo evento de novo é deduplicado", envio2.status === 200 && r2.duplicado === true, JSON.stringify(r2));

const envio3 = await fetch(`${BASE}/api/webhooks/zernio`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-zernio-signature": "0".repeat(64),
    "x-zernio-event-id": `${idEvento}-falsa`,
  },
  body: payload,
});
ok("assinatura falsa responde 400", envio3.status === 400, `status ${envio3.status}`);

/* 8. publicação continua ligada para o usuário ---------------------------- */

const status = await fetch(`${BASE}/api/social/status`, comSessao({ cache: "no-store" }));
const s = await status.json().catch(() => ({}));
ok("GET /api/social/status devolve configurado: true", status.status === 200 && s.configurado === true, JSON.stringify(s));

/* limpeza: o evento de prova não fica no banco ----------------------------- */

await fetch(`${banco}/rest/v1/webhook_eventos?id=eq.${encodeURIComponent(idEvento)}`, {
  method: "DELETE",
  headers: { apikey: servico, authorization: `Bearer ${servico}`, prefer: "return=minimal" },
});

console.log(falhas === 0 ? "\nTODAS AS ASSERÇÕES PASSARAM" : `\n${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
