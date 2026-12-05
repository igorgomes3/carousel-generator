/**
 * Execução das etapas do post diário — compartilhada pelo cron e pelo botão
 * "Testar agora" da tela.
 *
 * Antes a lógica vivia dentro da rota do cron; para o usuário poder disparar o
 * mesmo caminho pela UI (e ver progresso), ela virou esta função. O que muda entre
 * os dois modos é só a origem do projeto: `autopilot` (job do dia, com índice
 * único por usuário+dia) ou `teste` (pode repetir, é teste).
 */
import { arquetipoDoDia } from "@/lib/autopilot/arquetipos";
import { gerarCapaDoPost } from "@/lib/autopilot/capa";
import { gerarPautaDoDia } from "@/lib/autopilot/pauta";
import { lerPerfilDoUsuarioPorId, registrarFalha, registrarSucesso } from "@/lib/autopilot/perfil";
import { comoServico } from "@/lib/auth/supabase-servidor";
import { promptDeEmergencia } from "@/lib/conteudo";
import { criarProjeto } from "@/lib/estudio/armazenamento";
import { gerarDocumentoCompleto } from "@/lib/gerar-documento";
import { slidesDoDocumento } from "@/lib/estudio/do-documento";
import { aplicarConfigParaUsuario } from "@/lib/ia/config";
import { generateCarouselSlides } from "@/lib/langchain";

const SLIDES = 6;
const ORCAMENTO_IMAGENS_MS = 240_000;
const TENTATIVAS_MAX = 3;

export const ETAPAS = ["pauta", "texto", "imagens", "projeto", "publicacao"] as const;
export type Etapa = (typeof ETAPAS)[number];

export interface JobEtapa {
  id: string;
  user_id: string;
  data_referencia: string;
  etapa: string;
  estado: string;
  tema: string | null;
  slides: { tipo: string; titulo: string; corpo: string; imagem?: string | null }[] | null;
  legenda: string | null;
  hashtags: string[] | null;
  projeto_id: string | null;
  imagens_feitas: number;
  tentativas: number;
  erro: string | null;
}

export function hojeSP(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

export async function lerJob(userId: string, data: string, origem: "autopilot" | "teste"): Promise<JobEtapa | null> {
  const { dados } = await comoServico<JobEtapa[]>(
    `autopilot_jobs?select=*&user_id=eq.${userId}&data_referencia=eq.${data}&origem=eq.${origem}&limit=1`,
  );
  return dados?.[0] ?? null;
}

async function gravar(id: string, patch: Record<string, unknown>) {
  await comoServico<null>(`autopilot_jobs?id=eq.${id}`, {
    method: "PATCH",
    headers: { prefer: "return:minimal" },
    body: JSON.stringify({ ...patch, atualizado_em: new Date().toISOString() }),
  });
}

export interface ResultadoEtapa {
  ok: boolean;
  etapa: Etapa;
  erro?: string;
  [chave: string]: unknown;
}

export async function executarEtapa(
  userId: string,
  etapa: Etapa,
  opcoes: { origem: "autopilot" | "teste"; data: string },
): Promise<ResultadoEtapa> {
  const perfil = await lerPerfilDoUsuarioPorId(userId);
  if (!perfil) return { ok: false, etapa, erro: "perfil inexistente" };

  let job = await lerJob(userId, opcoes.data, opcoes.origem);
  if (!job) {
    const { dados } = await comoServico<JobEtapa[]>("autopilot_jobs", {
      method: "POST",
      headers: { prefer: "return=representation" },
      body: JSON.stringify({
        user_id: userId,
        data_referencia: opcoes.data,
        origem: opcoes.origem,
        etapa: "pauta",
      }),
    });
    job = dados?.[0] ?? null;
  }
  if (!job) return { ok: false, etapa, erro: "não foi possível criar o job" };
  if ((job.tentativas ?? 0) >= TENTATIVAS_MAX) {
    return { ok: false, etapa, erro: `limite de ${TENTATIVAS_MAX} tentativas atingido` };
  }

  try {
    if (etapa === "pauta") {
      const pauta = await gerarPautaDoDia({
        briefing: perfil.briefing,
        arquetipo: arquetipoDoDia(new Date(), userId),
        historico: perfil.historicoTemas,
      });
      if (!pauta) throw new Error("pauta não devolveu tema");
      /**
       * Teste começa do zero: se o job já tinha slides/imagens de uma rodada
       * anterior, a etapa de imagens pularia tudo (`imagens_feitas`) e o usuário
       * veria as imagens antigas achando que o prompt novo não funcionou.
       */
      const zerar = opcoes.origem === "teste"
        ? { slides: null, legenda: null, hashtags: null, imagens_feitas: 0, projeto_id: null, tentativas: 0 }
        : {};
      await gravar(job.id, { ...zerar, tema: pauta.tema, etapa: "texto", estado: "pendente", erro: null });
      return { ok: true, etapa, tema: pauta.tema };
    }

    if (!job.tema) return { ok: false, etapa, erro: "rode a etapa 'pauta' antes" };

    if (etapa === "texto") {
      const config = await aplicarConfigParaUsuario(userId);
      if (!config.llmApiKey) throw new Error("sem chave de IA");

      const doc = await gerarDocumentoCompleto(job.tema, config.llmApiKey, SLIDES, {
        publico: `${perfil.briefing.publico} — oferta: ${perfil.briefing.oferta}`,
        tom: perfil.briefing.tom || undefined,
      }).catch(() => null);

      let slidesOriginais = doc ? (doc.documento.slides as { elements?: unknown[] }[]) : null;
      if (!slidesOriginais) {
        const direto = await generateCarouselSlides(
          job.tema,
          config.llmApiKey,
          promptDeEmergencia({ tema: job.tema, slides: SLIDES }),
        ).catch(() => null);
        slidesOriginais = (direto as { elements?: unknown[] }[] | null) ?? null;
      }
      if (!slidesOriginais || slidesOriginais.length === 0) throw new Error("texto não gerado");

      /**
       * Conversão pelo MESMO leitor que o job diário usa (`slidesDoDocumento`).
       *
       * Antes eu lia `elements[0].content`, mas o formato do motor é `elements[].text`
       * — o resultado eram slides com título e corpo vazios, e o card caía no
       * placeholder ("Escreva a manchete aqui"). Bug visto no teste de 04/12/2026.
       */
      const normalizados = slidesDoDocumento(
        slidesOriginais as Parameters<typeof slidesDoDocumento>[0],
        SLIDES,
      ).map((s) => ({ ...s, imagem: null }));

      await gravar(job.id, {
        slides: normalizados,
        legenda: doc?.estrategia?.publicacao?.legenda ?? null,
        hashtags: doc?.estrategia?.publicacao?.hashtags ?? null,
        etapa: "imagens",
        estado: "pendente",
        erro: null,
      });
      return { ok: true, etapa, cards: normalizados.length };
    }

    if (etapa === "imagens") {
      if (!job.slides?.length) return { ok: false, etapa, erro: "rode a etapa 'texto' antes" };
      if (!perfil.gerarCapaAutomaticamente) {
        await gravar(job.id, { etapa: "projeto", estado: "pendente" });
        return { ok: true, etapa, pulado: "capa desligada" };
      }

      const inicio = Date.now();
      const slides = [...job.slides];
      let feitas = job.imagens_feitas;
      for (let i = feitas; i < slides.length; i += 1) {
        if (Date.now() - inicio > ORCAMENTO_IMAGENS_MS) break;
        const imagem = await gerarCapaDoPost(job.tema!, slides[i].titulo, {
          nicho: perfil.briefing.nicho,
          oferta: perfil.briefing.oferta,
        });
        if (imagem) {
          slides[i] = { ...slides[i], imagem: imagem.dataUrl };
          feitas = i + 1;
        }
      }
      await gravar(job.id, { slides, imagens_feitas: feitas, etapa: "projeto", estado: "pendente", erro: null });
      return { ok: true, etapa, imagens: feitas };
    }

    if (etapa === "projeto") {
      if (job.projeto_id) {
        /**
         * O projeto pode ter sido apagado (pelo usuário ou por limpeza) enquanto o
         * job guardava o id. Antes eu devolvia `jaExistia` e a tela mostrava um
         * link morto — "Não encontramos este projeto". Agora confiro a existência
         * e, se sumiu, recrio.
         */
        const { dados: existe } = await comoServico<{ id: string }[]>(
          `projetos?select=id&id=eq.${job.projeto_id}&limit=1`,
        );
        if (existe && existe.length > 0) {
          return { ok: true, etapa, projetoId: job.projeto_id, jaExistia: true };
        }
        await gravar(job.id, { projeto_id: null });
      }
      const criado = await criarProjeto(
        null,
        {
          nome: (job.tema ?? "Post diário").slice(0, 90),
          templateId: "minimalist",
          tema: job.tema ?? "",
          slides: (job.slides ?? []).map((s) => ({ ...s, imagem: s.imagem ?? null })),
          legenda: job.legenda ?? "",
          hashtags: job.hashtags ?? [],
          melhorHorario: "",
        },
        { paraUsuario: userId, origem: opcoes.origem === "teste" ? "manual" : "autopilot", dataReferencia: opcoes.data },
      );
      if (!criado.ok) throw new Error("projeto não criado: " + criado.motivo);

      await gravar(job.id, { projeto_id: criado.projeto.id, etapa: "publicacao", estado: "pendente", erro: null });
      if (opcoes.origem === "autopilot") {
        await registrarSucesso(userId, job.tema ?? "", perfil.historicoTemas);
      }
      return { ok: true, etapa, projetoId: criado.projeto.id };
    }

    if (etapa === "publicacao") {
      if (!job.projeto_id) return { ok: false, etapa, erro: "rode a etapa 'projeto' antes" };
      if (!perfil.publicarAutomaticamente) {
        await gravar(job.id, { estado: "concluido" });
        return { ok: true, etapa, pulado: "publicação manual" };
      }

      const segredo = process.env.AUTOPILOT_CRON_SECRET?.trim();
      const res = await fetch(
        `${(process.env.NEXT_PUBLIC_APP_URL ?? "http://127.0.0.1:8099").replace(/\/$/, "")}/api/social/publicar-projeto`,
        {
          method: "POST",
          headers: { "content-type": "application/json", ...(segredo ? { "x-cron-secret": segredo } : {}) },
          body: JSON.stringify({ projetoId: job.projeto_id }),
        },
      );
      const dados = (await res.json().catch(() => ({}))) as { permalink?: string; erro?: string };
      if (!res.ok) throw new Error(dados.erro ?? `publicação ${res.status}`);

      await gravar(job.id, { estado: "concluido", erro: null });
      return { ok: true, etapa, permalink: dados.permalink ?? null };
    }

    return { ok: false, etapa, erro: "etapa desconhecida" };
  } catch (erro) {
    const msg = erro instanceof Error ? erro.message : "erro";
    const tentativas = (job.tentativas ?? 0) + 1;
    await gravar(job.id, {
      estado: tentativas >= TENTATIVAS_MAX ? "falhou" : "erro",
      erro: msg.slice(0, 400),
      tentativas,
    });
    await registrarFalha(userId, `${etapa}: ${msg}`).catch(() => {});
    return { ok: false, etapa, erro: msg.slice(0, 200) };
  }
}
