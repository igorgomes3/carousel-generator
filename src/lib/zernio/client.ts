/**
 * Cliente mínimo da Zernio — a camada de publicação da CONTENTX.
 *
 * Por que existe: gerar carrossel a gente já faz; publicar no Instagram exige
 * OAuth com a Meta, upload de mídia e fila de publicação. A Zernio entrega isso
 * como API única (`https://zernio.com/api/v1`), com um profile por cliente.
 *
 * Regras que este arquivo guarda:
 * - a chave vive só no servidor (`ZERNIO_API_KEY`); o navegador nunca fala com a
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

const BASE = "https://zernio.com/api/v1";

export function zernioConfigurado(): boolean {
  return Boolean(process.env.ZERNIO_API_KEY?.trim());
}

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
}

function chave(): string {
  const k = process.env.ZERNIO_API_KEY?.trim();
  if (!k) throw new Error("ZERNIO_API_KEY não configurada.");
  return k;
}

/** Chamada crua, com erro legível. Nunca lança por status HTTP. */
export async function chamar<T>({ metodo = "GET", caminho, corpo, form, idempotencia }: Pedido) {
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
    return "A chave da Zernio foi recusada. Confira ZERNIO_API_KEY no servidor.";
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
    const achado = lista.find((p) => p.externalId === userId) ?? lista[0];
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

/** Contas conectadas de um profile (usado para saber se pode publicar). */
export async function contasDoPerfil(
  profileId: string,
): Promise<RespostaZernio<{ accounts?: { accountId?: string; username?: string; platform?: string }[] }>> {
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

  if (pedido.agendarPara) {
    corpo.scheduledFor = pedido.agendarPara;
    corpo.timezone = "America/Sao_Paulo";
  } else {
    corpo.publishNow = true;
  }

  return chamar({ metodo: "POST", caminho: "/posts", corpo, idempotencia: pedido.idempotencia });
}

/** Retira do ar um post publicado (suporte varia por plataforma). */
export async function despublicar(postId: string): Promise<RespostaZernio<unknown>> {
  return chamar({ metodo: "POST", caminho: `/posts/${encodeURIComponent(postId)}/unpublish`, corpo: {} });
}
