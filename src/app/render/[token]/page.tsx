/**
 * `/render/<token>` — os cards em tamanho de export, sem interface.
 *
 * Existe para o piloto automático conseguir PUBLICAR sozinho. O PNG do card nasce
 * no navegador (html-to-image no estúdio); o job diário não tem navegador do
 * usuário, então esta página entrega o MESMO componente de card, já no recorte
 * 1080×1350, e um Chromium headless tira o print de cada `[data-card-export]`.
 *
 * **Imagens inline de propósito.** O cartão aponta para
 * `/api/projetos/<id>/arquivos/<nome>`, rota que exige sessão (cookie). Aqui não há
 * visitante logado — é o Chromium do job —, então as imagens são lidas do disco e
 * embutidas como data URL antes de renderizar. Sem isso o card sairia sem foto,
 * que foi exatamente o defeito do primeiro post publicado.
 *
 * Público pelo token (`token_publico`), o mesmo do link compartilhado. Não há
 * escrita nesta rota e `noindex` porque é página de máquina.
 */
import type { Metadata } from "next";
import { promises as fs } from "node:fs";
import path from "node:path";
import { notFound } from "next/navigation";

import { Cartao } from "@/components/estudio/cartao";
import { BLEED_Y, EXPORT_H, EXPORT_W } from "@/lib/estudio/area-segura";
import { projetoPorToken, RAIZ_DADOS } from "@/lib/estudio/armazenamento";
import type { SlideCarrossel } from "@/lib/estudio/tipos";
import { templatePorId } from "@/lib/templates";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: "render",
};

const TIPOS: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

/** Caminho do arquivo → data URL (ou null quando não existe/está fora do padrão). */
async function imagemInline(projetoId: string, src: string | null): Promise<string | null> {
  if (!src) return null;
  if (src.startsWith("data:")) return src;

  const m = /\/api\/projetos\/[^/]+\/arquivos\/([^/?#]+)/.exec(src);
  const nome = m?.[1];
  if (!nome || !/^[A-Za-z0-9._-]{1,80}$/.test(nome)) return null;

  const extensao = nome.split(".").pop()?.toLowerCase() ?? "";
  const tipo = TIPOS[extensao];
  if (!tipo) return null;

  try {
    const caminho = path.join(RAIZ_DADOS, "projetos", projetoId, "arquivos", nome);
    const bytes = await fs.readFile(caminho);
    return `data:${tipo};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

export default async function RenderPage({ params }: { params: { token: string } }) {
  const projeto = await projetoPorToken(params.token).catch(() => null);
  if (!projeto || projeto.slides.length === 0) notFound();

  const template = templatePorId(projeto.templateId);
  const slides: SlideCarrossel[] = await Promise.all(
    projeto.slides.map(async (slide) => ({
      ...slide,
      imagem: await imagemInline(projeto.id, slide.imagem),
    })),
  );

  return (
    <main style={{ margin: 0, padding: 0, background: "#FFFFFF" }}>
      {slides.map((slide, i) => (
        <div
          key={i}
          data-card-export
          style={{ width: EXPORT_W, height: EXPORT_H, overflow: "hidden", position: "relative" }}
        >
          <div style={{ marginTop: -BLEED_Y }}>
            <Cartao
              slide={slide}
              template={template}
              aparencia={undefined}
              arroba={projeto.arroba}
              guia={false}
              indice={i}
              total={slides.length}
              largura={EXPORT_W}
            />
          </div>
        </div>
      ))}
    </main>
  );
}
