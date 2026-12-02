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
): Promise<CapaGerada | null> {
  const cfg = await configEfetiva();
  if (!cfg.imagemApiKey) return null;

  const assunto = tituloDoCard?.trim() ? `${tema} (card: ${tituloDoCard.trim()})` : tema;
  const prompt = `Fotografia editorial de fundo para um card de Instagram sobre: ${assunto}.
Composição limpa com espaço vazio no topo para texto, luz natural, cores sóbrias.
Sem texto, sem letras, sem logotipo, sem marca d'água.`;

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
      signal: AbortSignal.timeout(180_000),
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
