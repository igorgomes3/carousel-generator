/**
 * `POST /api/interno/autopilot/etapa` — o post diário em etapas retomáveis.
 *
 * Antes existia uma única chamada que fazia tudo. Qualquer falha (pauta com JSON
 * sujo, imagem 524, timeout) perdia o dia inteiro, sem ponto de retomada — foi o
 * que aconteceu em 04/12/2026.
 *
 * Agora o job vive em `autopilot_jobs`, com estado por etapa. Cada chamada faz
 * UMA etapa e pode ser repetida isoladamente, sem refazer o que já deu certo:
 *
 *   pauta → texto → imagens → projeto → publicacao
 *
 * Autenticação: `x-cron-secret` (o workflow do n8n chama; o navegador nunca).
 */
import { NextRequest, NextResponse } from "next/server";

import { arquetipoDoDia } from "@/lib/autopilot/arquetipos";
import { gerarCapaDoPost } from "@/lib/autopilot/capa";
import { gerarPautaDoDia } from "@/lib/autopilot/pauta";
import { lerPerfilDoUsuarioPorId, registrarFalha, registrarPostNaoAberto, registrarSucesso } from "@/lib/autopilot/perfil";
import { criarProjeto } from "@/lib/estudio/armazenamento";
import { comoServico } from "@/lib/auth/supabase-servidor";
import { promptDeEmergencia } from "@/lib/conteudo";
import { gerarDocumentoCompleto } from "@/lib/gerar-documento";
import { aplicarConfigParaUsuario } from "@/lib/ia/config";
import { generateCarouselSlides } from "@/lib/langchain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 900;

const SLIDES = 6;
const ORCAMENTO_IMAGENS_MS = 240_000;

interface Job {
  id: string;
  user_id: string;
  data_referencia: string;
  etapa: string;
  estado: string;
  tema: string | null;
  gancho: string | null;
  slides: { tipo: string; titulo: string; corpo: string; imagem?: string | null }[] | null;
  legenda: string | null;
  hashtags: string[] | null;
  projeto_id: string | null;
  imagens_feitas: number;
  tentativas: number;
  erro: string | null;
}

const ETAPAS = ["pauta", "texto", "imagens", "projeto", "publicacao"] as const;
type Etapa = (typeof ETAPAS)[number];

function hojeSP(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

async function lerJob(userId: string, hoje: string): Promise<Job | null> {
  const { dados } = await comoServico<Job[]>(
    `autopilot_jobs?select=*&user_id=eq.${userId}&data_referencia=eq.${hoje}&limit=1`,
  );
  return dados?.[0] ?? null;
}

async function gravarJob(id: string, patch: Partial<Job> & { estado?: string }) {
  await comoServico<null>(`autopilot_jobs?id=eq.${id}`, {
    method: "PATCH",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({ ...patch, atualizado_em: new Date().toISOString() }),
  });
}

/** `GET` devolve quem está elegível hoje — o workflow do n8n usa para iterar. */
export async function GET(request: NextRequest) {
  const segredo = process.env.AUTOPILOT_CRON_SECRET?.trim();
  if (!segredo || request.headers.get("x-cron-secret") !== segredo) {
    return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  }
  const hoje = hojeSP();
  const { dados } = await comoServico<{ user_id: string }[]>(
    "perfis_automacao?select=user_id&ativo=eq.true&liberado=eq.true&limit=50",
  );
  const { dados: feitos } = await comoServico<{ auth_user_id: string }[]>(
    `projetos?select=auth_user_id&origem=eq.autopilot&data_referencia=eq.${hoje}`,
  );
  const jaTem = new Set((feitos ?? []).map((f) => f.auth_user_id));
  const usuarios = (dados ?? []).map((d) => d.user_id).filter((id) => !jaTem.has(id));
  return NextResponse.json({ hoje, usuarios }, { headers: { "cache-control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const segredo = process.env.AUTOPILOT_CRON_SECRET?.trim();
  if (!segredo || request.headers.get("x-cron-secret") !== segredo) {
    return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  }

  const corpo = (await request.json().catch(() => null)) as
    | { userId?: string; etapa?: Etapa }
    | null;
  const userId = typeof corpo?.userId === "string" ? corpo.userId : "";
  const etapa = ETAPAS.includes(corpo?.etapa as Etapa) ? (corpo?.etapa as Etapa) : null;
  if (!userId || !etapa) {
    return NextResponse.json({ erro: "informe userId e etapa" }, { status: 400 });
  }

  const hoje = hojeSP();
  const perfil = await lerPerfilDoUsuarioPorId(userId);
  if (!perfil) return NextResponse.json({ erro: "perfil inexistente" }, { status: 404 });

  let job = await lerJob(userId, hoje);
  if (!job) {
    const { dados } = await comoServico<Job[]>("autopilot_jobs", {
      method: "POST",
      headers: { prefer: "return=representation" },
      body: JSON.stringify({ user_id: userId, data_referencia: hoje, etapa: "pauta" }),
    });
    job = dados?.[0] ?? null;
  }
  if (!job) return NextResponse.json({ erro: "não foi possível criar o job" }, { status: 502 });

  try {
    if (etapa === "pauta") {
      const pauta = await gerarPautaDoDia({
        briefing: perfil.briefing,
        arquetipo: arquetipoDoDia(new Date(), userId),
        historico: perfil.historicoTemas,
      });
      if (!pauta) throw new Error("pauta não devolveu tema");
      await gravarJob(job.id, { tema: pauta.tema, gancho: pauta.gancho, etapa: "texto", estado: "pendente", erro: null });
      return NextResponse.json({ ok: true, etapa, tema: pauta.tema });
    }

    if (!job.tema) return NextResponse.json({ erro: "rode a etapa 'pauta' antes" }, { status: 409 });

    if (etapa === "texto") {
      const config = await aplicarConfigParaUsuario(userId);
      if (!config.llmApiKey) throw new Error("sem chave de IA");

      const doc = await gerarDocumentoCompleto(job.tema, config.llmApiKey, SLIDES, {
        publico: `${perfil.briefing.publico} — oferta: ${perfil.briefing.oferta}`,
        tom: perfil.briefing.tom || undefined,
      }).catch(() => null);

      // O pipeline devolve o formato do editor; aqui só precisamos de texto por card.
      let slides = doc ? (doc.documento.slides as unknown[]) : null;
      if (!slides) {
        const direto = await generateCarouselSlides(
          job.tema,
          config.llmApiKey,
          promptDeEmergencia({ tema: job.tema, slides: SLIDES }),
        ).catch(() => null);
        slides = (direto as unknown[] | null) ?? null;
      }
      if (!slides || slides.length === 0) throw new Error("texto não gerado");

      const normalizados = (slides as { elements?: { type?: string; content?: string }[] }[]).map(
        (s, i) => ({
          tipo: i === 0 ? "capa" : i === slides!.length - 1 ? "cta" : "conteudo",
          titulo: String(s?.elements?.[0]?.content ?? "").slice(0, 120),
          corpo: String(s?.elements?.[1]?.content ?? "").slice(0, 600),
          imagem: null,
        }),
      );

      await gravarJob(job.id, {
        slides: normalizados,
        legenda: doc?.estrategia?.publicacao?.legenda ?? null,
        hashtags: doc?.estrategia?.publicacao?.hashtags ?? null,
        etapa: "imagens",
        estado: "pendente",
        erro: null,
      });
      return NextResponse.json({ ok: true, etapa, cards: normalizados.length });
    }

    if (etapa === "imagens") {
      if (!job.slides?.length) return NextResponse.json({ erro: "rode a etapa 'texto' antes" }, { status: 409 });
      if (!perfil.gerarCapaAutomaticamente) {
        await gravarJob(job.id, { etapa: "projeto", estado: "pendente" });
        return NextResponse.json({ ok: true, etapa, pulado: "capa desligada" });
      }

      const inicio = Date.now();
      const slides = [...job.slides];
      let feitas = job.imagens_feitas;
      for (let i = feitas; i < slides.length; i += 1) {
        if (Date.now() - inicio > ORCAMENTO_IMAGENS_MS) break;
        const imagem = await gerarCapaDoPost(job.tema!, slides[i].titulo);
        if (imagem) {
          slides[i] = { ...slides[i], imagem: imagem.dataUrl };
          feitas = i + 1;
        }
      }
      await gravarJob(job.id, { slides, imagens_feitas: feitas, etapa: "projeto", estado: "pendente", erro: null });
      return NextResponse.json({ ok: true, etapa, imagens: feitas });
    }

    if (etapa === "projeto") {
      if (job.projeto_id) return NextResponse.json({ ok: true, etapa, projetoId: job.projeto_id, jaExistia: true });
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
        { paraUsuario: userId, origem: "autopilot", dataReferencia: hoje },
      );
      if (!criado.ok) throw new Error("projeto não criado: " + criado.motivo);

      await gravarJob(job.id, { projeto_id: criado.projeto.id, etapa: "publicacao", estado: "pendente", erro: null });
      await registrarSucesso(userId, job.tema ?? "", perfil.historicoTemas);
      return NextResponse.json({ ok: true, etapa, projetoId: criado.projeto.id });
    }

    if (etapa === "publicacao") {
      if (!job.projeto_id) return NextResponse.json({ erro: "rode a etapa 'projeto' antes" }, { status: 409 });
      if (!perfil.publicarAutomaticamente) {
        await gravarJob(job.id, { estado: "concluido", etapa: "publicacao" });
        return NextResponse.json({ ok: true, etapa, pulado: "publicação manual" });
      }

      const res = await fetch(`${process.env.NEXT_PUBLIC_APP_URL ?? "http://127.0.0.1:8099"}/api/social/publicar-projeto`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-cron-secret": segredo },
        body: JSON.stringify({ projetoId: job.projeto_id }),
      });
      const dados = (await res.json().catch(() => ({}))) as { permalink?: string; erro?: string };
      if (!res.ok) throw new Error(dados.erro ?? `publicação ${res.status}`);

      await gravarJob(job.id, { estado: "concluido", erro: null });
      await registrarPostNaoAberto(userId, perfil.postsSemAbrir);
      return NextResponse.json({ ok: true, etapa, permalink: dados.permalink ?? null });
    }

    return NextResponse.json({ erro: "etapa desconhecida" }, { status: 400 });
  } catch (erro) {
    const msg = erro instanceof Error ? erro.message : "erro";
    await gravarJob(job.id, { estado: "erro", erro: msg.slice(0, 400), tentativas: (job.tentativas ?? 0) + 1 });
    await registrarFalha(userId, `${etapa}: ${msg}`).catch(() => {});
    return NextResponse.json({ ok: false, etapa, erro: msg.slice(0, 200) }, { status: 502 });
  }
}
