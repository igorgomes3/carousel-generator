/**
 * Chave e segredo da Zernio — do administrador, editáveis no painel.
 *
 * Antes disto as duas credenciais viviam só em `ZERNIO_API_KEY` /
 * `ZERNIO_WEBHOOK_SECRET` no `.env.local`: trocar exigia shell e restart, e
 * rotacionar depois de um vazamento dependia de quem tem SSH. Agora a fonte
 * principal é a tabela `config_zernio` (service_role), e o ambiente virou
 * fallback — o que já estava configurado continua valendo sem ninguém redigitar.
 * É o mesmo desenho de `lib/ia/config.ts`, de propósito: uma forma de configurar
 * o produto, não duas.
 *
 * Regras que este arquivo guarda:
 * - banco primeiro, ambiente depois (`coalesce` aplicado em código), porque tela
 *   que grava num lugar e código que lê de outro vira "salvei e não mudou nada";
 * - banco fora do ar NÃO desliga a publicação: cai no ambiente congelado no
 *   import, então o Instagram continua publicando com a chave que já existia;
 * - o valor nunca sai daqui para o navegador: quem lê recebe máscara.
 */
import { comoServico } from "@/lib/auth/supabase-servidor";

export interface ConfigZernio {
  apiKey: string | null;
  webhookSecret: string | null;
  atualizadoPor: string | null;
  atualizadoEm: string | null;
}

export interface ConfigZernioResolvida {
  apiKey: string;
  webhookSecret: string;
}

interface LinhaConfig {
  api_key: string | null;
  webhook_secret: string | null;
  atualizado_por: string | null;
  atualizado_em: string | null;
}

/**
 * Cópia do ambiente no import. Congelar evita que um `process.env` reescrito por
 * outro módulo (o painel de IA projeta `OPENAI_*`) mude a herança no meio da
 * requisição.
 */
const AMBIENTE_ORIGINAL = {
  apiKey: (process.env.ZERNIO_API_KEY ?? "").trim(),
  webhookSecret: (process.env.ZERNIO_WEBHOOK_SECRET ?? "").trim(),
};

/** O que o ambiente oferece — a tela usa para dizer a origem da credencial. */
export function ambienteZernio(): { apiKey: boolean; webhookSecret: boolean } {
  return {
    apiKey: Boolean(AMBIENTE_ORIGINAL.apiKey),
    webhookSecret: Boolean(AMBIENTE_ORIGINAL.webhookSecret),
  };
}

function daLinha(linha: LinhaConfig | null): ConfigZernio {
  return {
    apiKey: linha?.api_key?.trim() || null,
    webhookSecret: linha?.webhook_secret?.trim() || null,
    atualizadoPor: linha?.atualizado_por ?? null,
    atualizadoEm: linha?.atualizado_em ?? null,
  };
}

let cache: { em: number; valor: ConfigZernio } | null = null;
const CACHE_MS = 15_000;

export function limparCacheConfigZernio() {
  cache = null;
}

export async function lerConfigZernio(): Promise<ConfigZernio> {
  if (cache && Date.now() - cache.em < CACHE_MS) return cache.valor;

  const { ok, dados } = await comoServico<LinhaConfig[]>("config_zernio?select=*&limit=1").catch(
    () => ({ ok: false, dados: null }) as { ok: boolean; dados: null },
  );

  // Banco fora do ar não pode derrubar publicação: quem resolve cai no ambiente.
  const valor = ok && dados && dados.length > 0 ? daLinha(dados[0]) : daLinha(null);
  cache = { em: Date.now(), valor };
  return valor;
}

/** Banco primeiro, ambiente depois. É o que o cliente da Zernio consome. */
export async function configZernioEfetiva(): Promise<ConfigZernioResolvida> {
  const cfg = await lerConfigZernio();
  return {
    apiKey: cfg.apiKey || AMBIENTE_ORIGINAL.apiKey,
    webhookSecret: cfg.webhookSecret || AMBIENTE_ORIGINAL.webhookSecret,
  };
}

export interface PatchZernio {
  apiKey?: string | null;
  webhookSecret?: string | null;
}

/**
 * Grava a configuração. Campo ausente mantém o que está lá; `null` apaga (e a
 * resolução volta para o ambiente). Sem essa distinção, abrir a tela e salvar
 * apagaria a chave que ninguém pediu para apagar.
 */
export async function gravarConfigZernio(
  patch: PatchZernio,
  por: string,
): Promise<{ ok: boolean; erro?: string }> {
  const atual = await lerConfigZernio();

  const corpo = {
    id: true,
    api_key: patch.apiKey === undefined ? atual.apiKey : patch.apiKey,
    webhook_secret: patch.webhookSecret === undefined ? atual.webhookSecret : patch.webhookSecret,
    atualizado_por: por,
    atualizado_em: new Date().toISOString(),
  };

  const { ok, erro } = await comoServico<null>("config_zernio", {
    method: "POST",
    headers: { prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(corpo),
  });

  limparCacheConfigZernio();
  return ok ? { ok: true } : { ok: false, erro: erro ?? "não foi possível salvar" };
}

/** Mostra o suficiente para reconhecer a credencial, nunca a credencial. */
export function mascarar(valor: string | null): string | null {
  if (!valor) return null;
  if (valor.length <= 8) return "••••";
  return `${valor.slice(0, 4)}••••${valor.slice(-4)}`;
}
