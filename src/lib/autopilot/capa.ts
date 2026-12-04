/**
 * Capa do post diário.
 *
 * O piloto automático gera TEXTO; sem imagem o card sai de cor sólida no feed —
 * feio e com cara de defeito. Aqui a capa é gerada uma vez por dia e aplicada a
 * todos os cards (mesmo efeito do "usar a imagem da capa em todos os cards" do
 * estúdio), o que mantém o custo em 1 imagem por perfil por dia.
 *
 * Falha não derruba o post: devolve `null` e o job segue com os cards em cor
 * sólida — publicação chapada é melhor que dia sem publicação.
 */
import { configEfetiva } from "@/lib/ia/config";

export interface CapaGerada {
  dataUrl: string;
  modelo: string;
}

export async function gerarCapaDoPost(
  tema: string,
  /** Título do card: quando vem, a imagem é feita para aquele slide específico. */
  tituloDoCard?: string,
  /** Contexto do negócio (nicho/oferta): ancora a cena no mundo real do cliente. */
  contexto?: { nicho?: string; oferta?: string },
): Promise<CapaGerada | null> {
  const cfg = await configEfetiva();
  if (!cfg.imagemApiKey) return null;

  /**
   * Prompt de CAPA, não de fundo genérico.
   *
   * A versão anterior pedia "composição limpa, luz natural, cores sóbrias" — saía
   * foto de banco de imagens, sem relação com o tema e sem força no feed (relato
   * do cliente em 04/12/2026). Aqui a direção é de capa de revista: cena concreta,
   * luz dramática, alto contraste, cor saturada e o terço inferior reservado para
   * o título do card.
   */
  const ideia = tituloDoCard?.trim() ? `${tema} — ${tituloDoCard.trim()}` : tema;
  const mundo = [contexto?.nicho, contexto?.oferta].filter(Boolean).join(" · ");
  const prompt =
    `Fotografia editorial de capa para Instagram. Ideia a ilustrar: ${ideia}.\n` +
    "Cena concreta e literal (pessoa, objeto, gesto), nunca abstrata. Enquadramento fechado, sujeito ocupando cerca de 60% do quadro, " +
    "luz dramática com contraluz quente e sombra profunda, alto contraste, cores saturadas e vivas, textura visível, " +
    "atmosfera cinematográfica, lente 35mm, profundidade de campo rasa.\n" +
    "Deixe o terço inferior escuro e vazio para receber o título do card.\n" +
    (mundo ? `Mundo do cliente: ${mundo}. ` : "") +
    "A cena precisa mostrar LITERALMENTE o objeto do assunto (se fala de mensagens, aparece celular com conversas e notificações; " +
    "se fala de agenda, aparece agenda; se fala de dinheiro, aparece dinheiro) — metáfora genérica não serve.\n" +
    "Proibido: texto, letras, números, logotipo, marca d'água, colagem, ilustração vetorial, aparência de banco de imagens.";

  try {
    const res = await fetch(`${cfg.imagemBaseUrl}/images/generations`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${cfg.imagemApiKey}`,
      },
      body: JSON.stringify({
        model: cfg.imagemModel,
        prompt,
        n: 1,
        size: "1088x1360",
        response_format: "b64_json",
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(90_000),
    });

    if (!res.ok) {
      console.error("[autopilot] capa recusada:", res.status, (await res.text()).slice(0, 160));
      return null;
    }

    const dados = (await res.json().catch(() => null)) as {
      data?: { b64_json?: string; url?: string }[];
    } | null;

    const primeiro = dados?.data?.[0];
    if (primeiro?.b64_json) {
      return { dataUrl: `data:image/png;base64,${primeiro.b64_json}`, modelo: cfg.imagemModel };
    }
    if (primeiro?.url) {
      const bin = await fetch(primeiro.url);
      if (!bin.ok) return null;
      const buffer = Buffer.from(await bin.arrayBuffer());
      return { dataUrl: `data:image/png;base64,${buffer.toString("base64")}`, modelo: cfg.imagemModel };
    }
    return null;
  } catch (erro) {
    console.error("[autopilot] falha ao gerar capa:", erro);
    return null;
  }
}
