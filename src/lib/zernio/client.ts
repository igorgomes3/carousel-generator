/**
 * Cliente mínimo da Zernio — a camada de publicação da CONTENTX.
 *
 * Por que existe: gerar carrossel a gente já faz; publicar no Instagram exige
 * OAuth com a Meta, upload de mídia e fila de publicação. A Zernio entrega isso
 * como API única (`https://zernio.com/api/v1`), com um profile por cliente.
 *
 * Regras que este arquivo guarda:
 * - a chave vive só no servidor (painel `/admin` → tabela `config_zernio`, com
 *   `ZERNIO_API_KEY` no `.env` como herança); o navegador nunca fala com a
 *   Zernio, só com as nossas rotas;
 * - toda chamada passa por `chamar()`, que normaliza erro em português e nunca
 *   vaza a chave na mensagem;
 * - sem chave configurada, `zernioConfigurado()` é falso e as rotas respondem
 *   503 explicando — o produto continua funcionando com download de PNG.
 *
 * Contrato conferido em 27/11/2026 com a skill oficial `zernio-api`
 * (github.com/zernio-dev/zernio-api): posts aceitam até 20 itens de carrossel,
 * `upload-direct` até 25 MB com retenção de 7 dias, e webhook é assinado com
 * HMAC-SHA256 do corpo cru.
 */

import { configZernioEfetiva } from "./config";

const BASE = "https://zernio.com/api/v1";

/**
 * A publicação está ligada? Resolve a chave no banco e, se não houver, no
 * ambiente — nessa ordem.
 *
 * Era síncrona lendo `process.env` e passaria a mentir agora que a chave pode
 * viver só no painel. Assíncrona de propósito: quem esquecer o `await` não
 * compila, em vez de esconder o erro em runtime.
 */
export async function zernioConfigurado(): Promise<boolean> {
  const cfg = await configZernioEfetiva().catch(() => ({ apiKey: "", webhookSecret: "" }));
  chaveAtual = cfg.apiKey.trim();
  return Boolean(chaveAtual);
}

/**
 * Chave resolvida da última leitura.
 *
 * `chamar()` chama `zernioConfigurado()` antes de montar os cabeçalhos, então
 * `chave()` continua síncrona e não precisa reescrever o ponto de uso.
 */
let chaveAtual = "";

export interface RespostaZernio<T> {
  ok: boolean;
  status: number;
  dados: T | null;
  erro: string | null;
}

interface Pedido {
  metodo?: "GET" | "POST" | "DELETE" | "PUT";
  caminho: string;
  corpo?: unknown;
  /** FormData para upload; substitui `corpo`. */
  form?: FormData;
  /** Idempotency-Key nas escritas que não podem duplicar. */
  idempotencia?: string;
  /** Teto de tempo da chamada. Só o teste do painel usa; o resto confia no default. */
  timeoutMs?: number;
}

function chave(): string {
  const k = chaveAtual.trim();
  if (!k) throw new Error("A chave da Zernio não está configurada.");
  return k;
}

/** Chamada crua, com erro legível. Nunca lança por status HTTP. */
export async function chamar<T>({ metodo = "GET", caminho, corpo, form, idempotencia, timeoutMs }: Pedido) {
  // Sem chave resolvida não há cabeçalho para montar; 503 é o que as rotas
  // traduzem para "publicação desligada", em vez de um 401 confuso.
  if (!(await zernioConfigurado())) {
    return {
      ok: false,
      status: 503,
      dados: null,
      erro: "A chave da Zernio não está configurada.",
    } as RespostaZernio<T>;
  }

  const cabecalhos: Record<string, string> = { authorization: `Bearer ${chave()}` };
  if (!form) cabecalhos["content-type"] = "application/json";
  if (idempotencia) cabecalhos["idempotency-key"] = idempotencia;

  let res: Response;
  try {
    res = await fetch(`${BASE}${caminho}`, {
      method: metodo,
      headers: cabecalhos,
      body: form ?? (corpo === undefined ? undefined : JSON.stringify(corpo)),
      cache: "no-store",
      ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    });
  } catch {
    return { ok: false, status: 0, dados: null, erro: "A Zernio não respondeu. Tente de novo." } as RespostaZernio<T>;
  }

  const texto = await res.text().catch(() => "");
  let dados: unknown = null;
  if (texto) {
    try {
      dados = JSON.parse(texto);
    } catch {
      dados = null;
    }
  }

  if (!res.ok) {
    const d = dados as { message?: string; error?: string; code?: string } | null;
    const detalhe = d?.message ?? d?.error ?? texto.slice(0, 200);
    return {
      ok: false,
      status: res.status,
      dados: null,
      erro: traduzirErro(res.status, detalhe),
    } as RespostaZernio<T>;
  }

  return { ok: true, status: res.status, dados: (dados as T) ?? null, erro: null };
}

function traduzirErro(status: number, detalhe: string | undefined): string {
  if (status === 402) {
    return "A conta da Zernio está sem cobrança configurada, então a publicação está bloqueada.";
  }
  if (status === 401 || status === 403) {
    return "A chave da Zernio foi recusada. Confira a chave em Admin → Publicação no Instagram.";
  }
  if (status === 429) {
    return "A Zernio pediu para esperar um pouco (limite de requisições). Tente em instantes.";
  }
  if (status >= 500) return "A Zernio teve um problema interno. Tente de novo em instantes.";
  return detalhe?.trim() || `A Zernio recusou a chamada (HTTP ${status}).`;
}

/* ------------------------------------------------------------------ */
/* Profiles                                                            */
/* ------------------------------------------------------------------ */

export interface ProfileZernio {
  _id: string;
  name?: string;
  externalId?: string;
}

/** Garante o profile do usuário: busca por externalId, cria se não existir. */
export async function garantirPerfil(
  userId: string,
  nome: string,
): Promise<RespostaZernio<ProfileZernio>> {
  const busca = await chamar<{ profiles?: ProfileZernio[] } | ProfileZernio[]>({
    caminho: `/profiles?externalId=${encodeURIComponent(userId)}`,
  });
  if (busca.ok) {
    const lista = Array.isArray(busca.dados) ? busca.dados : busca.dados?.profiles ?? [];
    /**
     * Só aceita profile com o `externalId` DESTE usuário.
     *
     * Antes havia `?? lista[0]`: se o filtro do provedor não recortasse (ou viesse
     * a lista inteira do workspace), o primeiro profile era usado — e tudo que a
     * pessoa publicava caía na conta do primeiro cliente. Silêncio aqui é o pior
     * tipo de erro: publica no perfil errado sem ninguém notar.
     */
    const achado = lista.find((p) => p.externalId === userId);
    if (achado?._id) return { ok: true, status: 200, dados: achado, erro: null };
  }

  const criado = await chamar<{ profile?: ProfileZernio } | ProfileZernio>({
    metodo: "POST",
    caminho: "/profiles",
    corpo: { name: nome.slice(0, 80) || "CONTENTX", externalId: userId },
  });
  if (!criado.ok) return { ok: false, status: criado.status, dados: null, erro: criado.erro };

  const p = (criado.dados as { profile?: ProfileZernio })?.profile ?? (criado.dados as ProfileZernio);
  if (!p?._id) {
    return { ok: false, status: 500, dados: null, erro: "A Zernio criou o perfil sem id." };
  }
  return { ok: true, status: 201, dados: p, erro: null };
}

/* ------------------------------------------------------------------ */
/* Conexão (OAuth)                                                     */
/* ------------------------------------------------------------------ */

/** URL de autorização do Instagram para o profile do usuário. */
export async function urlDeConexao(
  profileId: string,
  redirectUrl: string,
): Promise<RespostaZernio<{ authUrl?: string; state?: string }>> {
  const q = new URLSearchParams({ profileId, redirect_url: redirectUrl, scopes: "posting" });
  return chamar({ caminho: `/connect/instagram?${q.toString()}` });
}

/** Fecha o callback do OAuth (a Zernio troca o `code` pela credencial). */
export async function concluirConexao(
  queryString: string,
): Promise<RespostaZernio<{ accountId?: string; username?: string }>> {
  return chamar({
    metodo: "POST",
    caminho: `/connect/instagram?${queryString}`,
    corpo: {},
  });
}

/**
 * Confere que a conta pertence MESMO ao profile informado.
 *
 * Defesa em profundidade: o id da conta vem do nosso banco, mas antes de publicar
 * vale confirmar no provedor que ela está sob o profile deste usuário.
 */
export async function contaPertenceAoPerfil(
  profileId: string,
  accountId: string,
): Promise<boolean> {
  const contas = await contasDoPerfil(profileId);
  if (!contas.ok) return false;
  // O provedor expõe o id da conta em `_id` (e às vezes em `accountId`).
  return (contas.dados?.accounts ?? []).some((c) => (c.accountId ?? c._id) === accountId);
}

/** Contas conectadas de um profile (usado para saber se pode publicar). */
export async function contasDoPerfil(
  profileId: string,
): Promise<
  RespostaZernio<{ accounts?: { accountId?: string; _id?: string; username?: string; platform?: string }[] }>
> {
  return chamar({ caminho: `/accounts?profileId=${encodeURIComponent(profileId)}` });
}

/* ------------------------------------------------------------------ */
/* Mídia                                                               */
/* ------------------------------------------------------------------ */

/**
 * Sobe um arquivo e devolve a URL pública.
 *
 * `upload-direct` aceita até 25 MB e guarda por 7 dias — dimensionado para os
 * PNGs do carrossel (1 a 3 MB). O presign em 3 passos existe para arquivos
 * maiores e fica como plano B quando o direto recusar por tamanho.
 */
export async function subirMidia(
  arquivo: File,
): Promise<RespostaZernio<{ publicUrl?: string; url?: string }>> {
  const form = new FormData();
  form.append("file", arquivo);
  const direto = await chamar<{ publicUrl?: string; url?: string }>({
    metodo: "POST",
    caminho: "/media/upload-direct",
    form,
  });
  if (direto.ok && (direto.dados?.publicUrl || direto.dados?.url)) return direto;

  // Plano B: presign + PUT.
  const presign = await chamar<{ uploadUrl?: string; publicUrl?: string }>({
    metodo: "POST",
    caminho: "/media/presign",
    corpo: { filename: arquivo.name, contentType: arquivo.type, size: arquivo.size },
  });
  if (!presign.ok || !presign.dados?.uploadUrl || !presign.dados.publicUrl) return direto;

  const envio = await fetch(presign.dados.uploadUrl, {
    method: "PUT",
    headers: { "content-type": arquivo.type },
    body: arquivo,
  }).catch(() => null);
  if (!envio?.ok) {
    return { ok: false, status: envio?.status ?? 0, dados: null, erro: "O envio da imagem falhou." };
  }
  return { ok: true, status: 200, dados: { publicUrl: presign.dados.publicUrl }, erro: null };
}

/* ------------------------------------------------------------------ */
/* Publicação                                                          */
/* ------------------------------------------------------------------ */

export interface ItemMidia {
  url: string;
  type?: "image" | "video";
  altText?: string;
}

export interface PedidoDePost {
  accountId: string;
  legenda: string;
  midias: ItemMidia[];
  /** ISO 8601 com fuso; ausente = publica agora. */
  agendarPara?: string | null;
  /** Idempotência: mesmo id não duplica o post. */
  idempotencia?: string;
  /** Rascunho: cria no provedor sem publicar nem agendar. */
  rascunho?: boolean;
  /** Seu id do projeto, devolvido nas leituras. */
  externalId?: string;
  titulo?: string;
}

export async function criarPost(
  pedido: PedidoDePost,
): Promise<RespostaZernio<{ post?: { _id?: string; status?: string; platforms?: { platformPostUrl?: string }[] } }>> {
  if (pedido.midias.length === 0) {
    return { ok: false, status: 400, dados: null, erro: "O carrossel não tem imagens." };
  }
  if (pedido.midias.length > 20) {
    return { ok: false, status: 400, dados: null, erro: "Instagram aceita até 20 cards por carrossel." };
  }

  const corpo: Record<string, unknown> = {
    content: pedido.legenda,
    mediaItems: pedido.midias.map((m) => ({
      url: m.url,
      type: m.type ?? "image",
      ...(m.altText ? { altText: m.altText } : {}),
    })),
    platforms: [{ platform: "instagram", accountId: pedido.accountId }],
    ...(pedido.titulo ? { title: pedido.titulo.slice(0, 120) } : {}),
    ...(pedido.externalId ? { externalId: pedido.externalId } : {}),
  };

  if (pedido.rascunho) {
    corpo.isDraft = true;
  } else if (pedido.agendarPara) {
    corpo.scheduledFor = pedido.agendarPara;
    corpo.timezone = "America/Sao_Paulo";
  } else {
    corpo.publishNow = true;
  }

  return chamar({ metodo: "POST", caminho: "/posts", corpo, idempotencia: pedido.idempotencia });
}

/**
 * Desconecta a conta do Instagram no provedor.
 *
 * Necessário porque o OAuth da Meta reaproveita a sessão do navegador: quem está
 * logado no Instagram no momento do clique é a conta que conecta — mesmo que a
 * pessoa queira outra. Sem desconectar, não há como trocar de conta.
 */
export async function desconectarConta(accountId: string): Promise<RespostaZernio<unknown>> {
  return chamar({ metodo: "DELETE", caminho: `/accounts/${encodeURIComponent(accountId)}` });
}

/** Retira do ar um post publicado (suporte varia por plataforma). */
export async function despublicar(postId: string): Promise<RespostaZernio<unknown>> {
  return chamar({ metodo: "POST", caminho: `/posts/${encodeURIComponent(postId)}/unpublish`, corpo: {} });
}

/* ------------------------------------------------------------------ */
/* Diagnóstico do painel                                               */
/* ------------------------------------------------------------------ */

export interface ResultadoTeste {
  ok: boolean;
  status: number;
  latenciaMs: number;
  /** Quantas contas o workspace já conectou (0 é estado válido, não erro). */
  contas: number;
  erro: string | null;
}

/**
 * Prova que a credencial salva funciona — chamada REAL, não validação de formato.
 *
 * Teste que só confere o formato da string aprova chave revogada, e a falha
 * aparece depois, na primeira publicação do cliente. `GET /accounts` é o
 * endpoint mais barato que exige a chave e não cria nada.
 */
export async function testarConexao(): Promise<ResultadoTeste> {
  const inicio = Date.now();
  const res = await chamar<{ accounts?: unknown[] }>({ caminho: "/accounts", timeoutMs: 8000 });
  return {
    ok: res.ok,
    status: res.status,
    latenciaMs: Date.now() - inicio,
    contas: Array.isArray(res.dados?.accounts) ? (res.dados?.accounts?.length ?? 0) : 0,
    erro: res.erro,
  };
}
