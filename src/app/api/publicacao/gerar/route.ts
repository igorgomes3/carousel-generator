/**
 * `POST /api/publicacao/gerar` — escreve legenda, hashtags e horário de um
 * carrossel que já existe (ou que acabou de ser gerado na tela).
 *
 * Por que existe: a publicação nasce junto com a geração, mas carrossel salvo
 * antes disso (ou cujo pipeline devolveu publicação vazia) ficava sem legenda e
 * sem NENHUM caminho na tela para produzir uma — o usuário via o bloco vazio e
 * precisava reescrever tudo à mão, ou gerar outro carrossel.
 *
 * Uma chamada só, curta, com o conteúdo dos cards como contexto. Reaproveita a
 * chave do usuário (a mesma das outras gerações) e grava no projeto quando o
 * `projetoId` vem no corpo.
 */
import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";

import { exigirSessao } from "@/lib/auth/supabase-servidor";
import { aplicarConfigParaUsuario } from "@/lib/ia/config";
import { salvarProjeto } from "@/lib/estudio/armazenamento";
import {
  hashtagsDeReserva,
  normalizarHashtags,
  normalizarLegenda,
} from "@/lib/estudio/publicacao";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

interface SlideEntrada {
  tipo?: string;
  titulo?: string;
  corpo?: string;
}

export async function POST(request: NextRequest) {
  const portao = await exigirSessao(request);
  if (!portao.ok) return portao.resposta;

  const corpo = (await request.json().catch(() => null)) as
    | { projetoId?: string; tema?: string; titulo?: string; slides?: SlideEntrada[] }
    | null;

  const slides = (corpo?.slides ?? []).filter((s) => typeof s?.titulo === "string");
  if (slides.length === 0) {
    return NextResponse.json({ erro: "O carrossel não tem cards para basear a legenda." }, { status: 400 });
  }

  const config = await aplicarConfigParaUsuario(portao.sessao.usuario.id);
  if (!config.llmApiKey) {
    return NextResponse.json(
      { erro: "A geração de texto está sem chave de IA. Peça ao administrador para configurar." },
      { status: 503 },
    );
  }

  const roteiro = slides
    .map((s, i) => `${i + 1}. ${s.titulo}\n   ${(s.corpo ?? "").slice(0, 240)}`)
    .join("\n");

  const cliente = new OpenAI({
    apiKey: config.llmApiKey,
    baseURL: config.llmBaseUrl || undefined,
    maxRetries: 1,
  });

  try {
    const resposta = await cliente.chat.completions.create({
      model: config.llmModel,
      temperature: 0.6,
      messages: [
        {
          role: "system",
          content: `Você escreve a legenda de publicação de um carrossel de Instagram.

Regras:
- Até 400 caracteres, português do Brasil, sem emoji.
- A legenda NÃO repete o carrossel: abre uma segunda porta para o mesmo assunto ou faz a pergunta que ele responde.
- Os primeiros 125 caracteres são o que aparece antes do "mais": ponha aí a frase mais forte.
- Hashtags: de 5 a 12, específicas do tema, em minúsculas, sem acento, sem tag genérica (#amor, #vida, #fyp).
- "melhor_horario": janela + motivo em uma frase curta.

Responda só JSON: {"legenda": "...", "hashtags": ["#a"], "melhor_horario": "..."}`,
        },
        {
          role: "user",
          content: `Assunto do carrossel: ${corpo?.tema || corpo?.titulo || slides[0]?.titulo}
Cards:
${roteiro}`,
        },
      ],
      response_format: { type: "json_object" },
    });

    const bruto = resposta.choices[0]?.message?.content?.trim();
    if (!bruto) throw new Error("resposta vazia");
    const dados = JSON.parse(bruto) as {
      legenda?: unknown;
      hashtags?: unknown;
      melhor_horario?: unknown;
    };

    const legenda = normalizarLegenda(dados.legenda);
    const hashtags = normalizarHashtags(dados.hashtags);
    const melhorHorario =
      typeof dados.melhor_horario === "string" ? dados.melhor_horario.trim().slice(0, 200) : "";

    if (!legenda) throw new Error("legenda vazia");

    if (corpo?.projetoId) {
      const salvo = await salvarProjeto(portao.sessao, corpo.projetoId, {
        legenda,
        hashtags,
        melhorHorario,
      }).catch(() => null);
      if (!salvo || !salvo.ok) {
        // Gera mesmo assim: a tela usa o texto na hora e o próximo "Salvar" grava.
        console.warn("[publicacao] legenda gerada mas não persistida:", salvo?.ok);
      }
    }

    return NextResponse.json(
      {
        legenda,
        hashtags: hashtags.length > 0 ? hashtags : hashtagsDeReserva(null),
        melhorHorario,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (erro) {
    console.error("[publicacao] falha ao gerar legenda:", erro);
    return NextResponse.json(
      { erro: "Não consegui escrever a legenda agora. Tente de novo." },
      { status: 502 },
    );
  }
}
