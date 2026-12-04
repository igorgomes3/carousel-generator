/**
 * Perfil de automação: quem recebe um post por dia e sobre o quê.
 *
 * Uma linha por usuário (`perfis_automacao`). O cron fala com `service_role`;
 * a tela fala com o token do usuário e a RLS resolve (`auth.uid() = user_id`).
 *
 * Regras que este módulo guarda:
 * - `liberado` NÃO é do usuário. Signup é aberto e autoconfirm, então autopilot
 *   ligado por padrão seria torneira de custo aberta para qualquer bot. Quem
 *   libera é o administrador (ou o cap global em `listarElegiveis`).
 * - `posts_sem_abrir` é o freio de custo: três posts automáticos seguidos sem a
 *   pessoa abrir e o perfil é pausado sozinho.
 */
import type { Sessao } from "@/lib/auth/supabase-servidor";
import { comoServico, comoUsuario } from "@/lib/auth/supabase-servidor";

/** Teto de perfis ativos que o sistema gera por dia (custo). */
export const CAP_ATIVOS = 10;
/** Depois de N posts não abertos, o autopilot pausa sozinho. */
export const LIMITE_SEM_ABRIR = 3;
const HISTORICO_MAX = 20;

export interface Briefing {
  nicho: string;
  publico: string;
  oferta: string;
  tom: string;
  pilares: string[];
  /** @ do perfil, sem `@`. Metadado visual — não é fonte de verdade. */
  instagram?: string;
}

export interface PerfilAutomacao {
  userId: string;
  ativo: boolean;
  liberado: boolean;
  igHandle: string | null;
  briefing: Briefing;
  historicoTemas: string[];
  /** Publicar automaticamente no Instagram todo dia (opt-in). */
  publicarAutomaticamente: boolean;
  /** "HH:MM" em America/Sao_Paulo: hora em que o post do dia deve sair. */
  horaPublicacao: string;
  /** Gerar a capa (1 imagem/dia) junto com o post automático. */
  gerarCapaAutomaticamente: boolean;
  /** Gerar uma imagem por card em vez de repetir a capa. */
  imagensPorSlide: boolean;
  /** Histórico da conversa (usuário + agente), como veio do banco. */
  conversa: { papel: "usuario" | "agente"; texto: string }[];
  postsSemAbrir: number;
  ultimaExecucaoEm: string | null;
  ultimoStatus: string | null;
  ultimoErro: string | null;
}

interface LinhaPerfil {
  user_id: string;
  ativo: boolean;
  liberado: boolean;
  ig_handle: string | null;
  briefing: Record<string, unknown> | null;
  historico_temas: unknown;
  publicar_automaticamente: boolean | null;
  hora_publicacao: string | null;
  gerar_capa_automaticamente: boolean | null;
  imagens_por_slide: boolean | null;
  posts_sem_abrir: number | null;
  conversa: unknown;
  ultima_execucao_em: string | null;
  ultimo_status: string | null;
  ultimo_erro: string | null;
}

const CAMPOS =
  "user_id,ativo,liberado,ig_handle,briefing,historico_temas,publicar_automaticamente,hora_publicacao,gerar_capa_automaticamente,imagens_por_slide,conversa,posts_sem_abrir,ultima_execucao_em,ultimo_status,ultimo_erro";

/** Só o que a entrevista pergunta — nada de campo que a tela não coleta. */
export function normalizarBriefing(bruto: unknown): Briefing {
  const b = (bruto ?? {}) as Record<string, unknown>;
  const texto = (v: unknown, max = 280) =>
    typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
  const pilares = Array.isArray(b.pilares)
    ? b.pilares
        .filter((p): p is string => typeof p === "string")
        .map((p) => p.trim())
        .filter(Boolean)
        .slice(0, 6)
    : [];
  return {
    nicho: texto(b.nicho, 120),
    publico: texto(b.publico, 200),
    oferta: texto(b.oferta, 200),
    tom: texto(b.tom, 60),
    pilares,
    instagram: texto(b.instagram, 40).replace(/^@+/, "").toLowerCase() || undefined,
  };
}

/** Histórico saneado: só pares válidos, no máximo 40 mensagens. */
export function normalizarConversa(bruto: unknown): { papel: "usuario" | "agente"; texto: string }[] {
  if (!Array.isArray(bruto)) return [];
  return bruto
    .filter(
      (m): m is { papel: "usuario" | "agente"; texto: string } =>
        Boolean(m) &&
        typeof m === "object" &&
        (m as { papel?: unknown }).papel !== undefined &&
        ((m as { papel: string }).papel === "usuario" || (m as { papel: string }).papel === "agente") &&
        typeof (m as { texto?: unknown }).texto === "string" &&
        (m as { texto: string }).texto.trim().length > 0,
    )
    .map((m) => ({ papel: m.papel, texto: m.texto.slice(0, 1200) }))
    .slice(-40);
}

export function briefingCompleto(b: Briefing): boolean {
  return Boolean(b.nicho && b.publico && b.oferta);
}

function daLinha(linha: LinhaPerfil): PerfilAutomacao {
  return {
    userId: linha.user_id,
    ativo: Boolean(linha.ativo),
    liberado: Boolean(linha.liberado),
    igHandle: linha.ig_handle,
    briefing: normalizarBriefing(linha.briefing),
    historicoTemas: Array.isArray(linha.historico_temas)
      ? linha.historico_temas.filter((t): t is string => typeof t === "string")
      : [],
    publicarAutomaticamente: Boolean(linha.publicar_automaticamente),
    horaPublicacao: linha.hora_publicacao ?? "09:00",
    gerarCapaAutomaticamente: linha.gerar_capa_automaticamente ?? true,
    imagensPorSlide: Boolean(linha.imagens_por_slide),
    conversa: normalizarConversa(linha.conversa),
    postsSemAbrir: Number(linha.posts_sem_abrir ?? 0),
    ultimaExecucaoEm: linha.ultima_execucao_em,
    ultimoStatus: linha.ultimo_status,
    ultimoErro: linha.ultimo_erro,
  };
}

/** Perfil do usuário logado (RLS manda). `null` = ainda não fez a entrevista. */
/** Leitura por id de usuário, com service_role — usada pelo job (sem sessão). */
export async function lerPerfilDoUsuarioPorId(userId: string): Promise<PerfilAutomacao | null> {
  const { ok, dados } = await comoServico<LinhaPerfil[]>(
    `perfis_automacao?select=${CAMPOS}&user_id=eq.${userId}&limit=1`,
  );
  if (!ok || !dados || dados.length === 0) return null;
  return daLinha(dados[0]);
}

export async function lerPerfilDoUsuario(sessao: Sessao): Promise<PerfilAutomacao | null> {
  const { ok, dados } = await comoUsuario<LinhaPerfil[]>(
    sessao,
    `perfis_automacao?select=${CAMPOS}&user_id=eq.${sessao.usuario.id}&limit=1`,
  );
  if (!ok || !dados || dados.length === 0) return null;
  return daLinha(dados[0]);
}

/** Leitura pelo cron (service_role), por id de usuário. */
export async function lerPerfilPorId(userId: string): Promise<PerfilAutomacao | null> {
  const { ok, dados } = await comoServico<LinhaPerfil[]>(
    `perfis_automacao?select=${CAMPOS}&user_id=eq.${userId}&limit=1`,
  );
  if (!ok || !dados || dados.length === 0) return null;
  return daLinha(dados[0]);
}

export interface GravarPerfil {
  briefing?: Briefing;
  ativo?: boolean;
  igHandle?: string | null;
  publicarAutomaticamente?: boolean;
  /** "HH:MM" validado antes de gravar. */
  horaPublicacao?: string;
  gerarCapaAutomaticamente?: boolean;
  imagensPorSlide?: boolean;
  /** Histórico da conversa (só a rota de conversa usa). */
  conversa?: { papel: "usuario" | "agente"; texto: string }[];
}

/**
 * Grava o perfil do usuário. Só `ativo`, `ig_handle` e `briefing` — `liberado`
 * fica fora do grant de UPDATE de propósito (migration).
 */
export async function gravarPerfilDoUsuario(
  sessao: Sessao,
  dados: GravarPerfil,
): Promise<{ ok: boolean; erro?: string; perfil?: PerfilAutomacao }> {
  const corpo: Record<string, unknown> = { atualizado_em: new Date().toISOString() };
  if (dados.briefing !== undefined) corpo.briefing = dados.briefing;
  if (dados.ativo !== undefined) corpo.ativo = dados.ativo;
  /**
   * Reativar no painel tem de LIMPAR o freio de inatividade.
   *
   * `registrarPostNaoAberto` pausa com `ativo=false, ultimo_status=pausado_por_inatividade,
   * posts_sem_abrir=3`. Se o usuário só religa o piloto, `ativo` volta a true mas o
   * contador continua em 3 — e o job nunca mais considera o perfil elegível. Foi
   * por isso que o post do Clécio parou em 03/12/2026 mesmo com o piloto "ativo".
   */
  if (dados.ativo === true) {
    // `posts_sem_abrir` está no grant do usuário; `ultimo_status`/`ultimo_erro`
    // NÃO estão — e enviá-los junto fazia o PATCH inteiro falhar com 42501. O
    // reset desses dois é feito com service_role logo abaixo.
    corpo.posts_sem_abrir = 0;
  }
  if (dados.igHandle !== undefined) corpo.ig_handle = dados.igHandle;
  if (dados.publicarAutomaticamente !== undefined)
    corpo.publicar_automaticamente = dados.publicarAutomaticamente;
  if (dados.horaPublicacao !== undefined) corpo.hora_publicacao = dados.horaPublicacao;
  if (dados.gerarCapaAutomaticamente !== undefined)
    corpo.gerar_capa_automaticamente = dados.gerarCapaAutomaticamente;
  if (dados.imagensPorSlide !== undefined) corpo.imagens_por_slide = dados.imagensPorSlide;
  if (dados.conversa !== undefined) corpo.conversa = dados.conversa;

  /**
   * PATCH se já existe, INSERT se é a primeira entrevista.
   *
   * Não é upsert (`Prefer: resolution=merge-duplicates`) de propósito: o upsert
   * exige privilégio de UPDATE na TABELA, e a migration concede update só por
   * COLUNA para barrar `liberado` (usuário não liga autopilot sozinho). O
   * resultado era `permission denied for table perfis_automacao`.
   */
  const existente = await lerPerfilDoUsuario(sessao);
  const reativando = dados.ativo === true;

  const { ok, dados: salvo, erro } = existente
    ? await comoUsuario<LinhaPerfil[]>(
        sessao,
        `perfis_automacao?user_id=eq.${sessao.usuario.id}`,
        {
          method: "PATCH",
          headers: { prefer: "return=representation" },
          body: JSON.stringify(corpo),
        },
      )
    : await comoUsuario<LinhaPerfil[]>(sessao, "perfis_automacao", {
        method: "POST",
        headers: { prefer: "return=representation" },
        body: JSON.stringify({ ...corpo, user_id: sessao.usuario.id }),
      });

  if (!ok || !salvo || salvo.length === 0) {
    return { ok: false, erro: erro ?? "Não foi possível salvar." };
  }

  /**
   * Reativar limpa o status de pausa. `ultimo_status`/`ultimo_erro` NÃO estão no
   * grant de UPDATE do usuário — mandá-los no PATCH acima fazia a gravação inteira
   * falhar (42501) e o botão "Ativar" não fazia nada. Aqui vão por service_role.
   */
  if (reativando) {
    await comoServico<null>(`perfis_automacao?user_id=eq.${sessao.usuario.id}`, {
      method: "PATCH",
      headers: { prefer: "return=minimal" },
      body: JSON.stringify({ ultimo_status: "ok", ultimo_erro: null }),
    }).catch(() => {});
    const atualizado = await lerPerfilDoUsuario(sessao);
    if (atualizado) return { ok: true, perfil: atualizado };
  }

  return { ok: true, perfil: daLinha(salvo[0]) };
}

/** Perfis elegíveis hoje: ativos, liberados, entrevista completa e sem post do dia. */
export async function listarElegiveis(hoje: string): Promise<PerfilAutomacao[]> {
  const { ok, dados } = await comoServico<LinhaPerfil[]>(
    `perfis_automacao?select=${CAMPOS}&ativo=eq.true&liberado=eq.true&order=ultima_execucao_em.asc.nullsfirst&limit=${CAP_ATIVOS * 3}`,
  );
  if (!ok || !dados) return [];

  const perfis = dados.map(daLinha).filter((p) => briefingCompleto(p.briefing));

  // Já tem post automático hoje? Então não é elegível (idempotência do dia).
  const { dados: feitos } = await comoServico<{ auth_user_id: string }[]>(
    `projetos?select=auth_user_id&origem=eq.autopilot&data_referencia=eq.${hoje}`,
  );
  const jaTem = new Set((feitos ?? []).map((f) => f.auth_user_id));

  return perfis.filter((p) => !jaTem.has(p.userId)).slice(0, CAP_ATIVOS);
}

/** Registro de execução no perfil (sucesso). */
export async function registrarSucesso(
  userId: string,
  tema: string,
  historicoAtual: string[],
): Promise<void> {
  const historico = [tema, ...historicoAtual].slice(0, HISTORICO_MAX);
  await comoServico<null>(`perfis_automacao?user_id=eq.${userId}`, {
    method: "PATCH",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({
      historico_temas: historico,
      ultima_execucao_em: new Date().toISOString(),
      ultimo_status: "ok",
      ultimo_erro: null,
      posts_sem_abrir: 0,
      atualizado_em: new Date().toISOString(),
    }),
  });
}

/** Registro de falha. Duas falhas seguidas param o perfil (evita queimar cota). */
export async function registrarFalha(userId: string, erro: string): Promise<void> {
  await comoServico<null>(`perfis_automacao?user_id=eq.${userId}`, {
    method: "PATCH",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({
      ultima_execucao_em: new Date().toISOString(),
      ultimo_status: "erro",
      ultimo_erro: erro.slice(0, 400),
      atualizado_em: new Date().toISOString(),
    }),
  });
}

/** O usuário abriu/baixou um post automático: zera o freio de inatividade. */
export async function marcarPostAberto(sessao: Sessao): Promise<void> {
  await comoUsuario<null>(sessao, `perfis_automacao?user_id=eq.${sessao.usuario.id}`, {
    method: "PATCH",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({ posts_sem_abrir: 0, atualizado_em: new Date().toISOString() }),
  });
}

/** Incrementa o freio e pausa quando passa do limite. */
export async function registrarPostNaoAberto(userId: string, atual: number): Promise<void> {
  const proximo = atual + 1;
  const pausar = proximo >= LIMITE_SEM_ABRIR;
  await comoServico<null>(`perfis_automacao?user_id=eq.${userId}`, {
    method: "PATCH",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({
      posts_sem_abrir: proximo,
      ...(pausar ? { ativo: false, ultimo_status: "pausado_por_inatividade" } : {}),
      atualizado_em: new Date().toISOString(),
    }),
  });
}
