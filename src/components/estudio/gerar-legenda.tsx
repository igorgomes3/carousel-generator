"use client";

/**
 * "Gerar legenda e hashtags" — para carrossel que não tem publicação.
 *
 * O bloco de publicação só aparecia quando a legenda existia. Projeto salvo antes
 * do recurso (ou cujo pipeline devolveu a etapa de publicação vazia) ficava sem
 * nenhum caminho na tela: a pessoa via o vazio e precisava reescrever à mão.
 *
 * Uma chamada, com os cards como contexto. Ao voltar, o texto entra no estado do
 * carrossel e a tela passa a mostrar o bloco normal (com copiar e publicar).
 */
import { useCallback, useState } from "react";

const COR = {
  tinta: "#0B1220",
  suave: "#475467",
  fraco: "#6B6660",
  borda: "#E2E8F0",
  acao: "#0E7490",
  erro: "#B42318",
};

export interface PublicacaoGerada {
  legenda: string;
  hashtags: string[];
  melhorHorario: string;
}

export function GerarLegenda({
  projetoId,
  tema,
  titulo,
  slides,
  onGerada,
}: {
  projetoId?: string;
  tema?: string;
  titulo?: string;
  slides: { tipo: string; titulo: string; corpo: string }[];
  onGerada: (pub: PublicacaoGerada) => void;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const gerar = useCallback(async () => {
    setOcupado(true);
    setErro(null);
    try {
      const res = await fetch("/api/publicacao/gerar", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projetoId, tema, titulo, slides }),
      });
      const dados = (await res.json().catch(() => ({}))) as PublicacaoGerada & { erro?: string };
      if (!res.ok || !dados.legenda) {
        setErro(dados.erro ?? "Não foi possível gerar agora.");
        return;
      }
      onGerada({
        legenda: dados.legenda,
        hashtags: dados.hashtags ?? [],
        melhorHorario: dados.melhorHorario ?? "",
      });
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível gerar agora.");
    } finally {
      setOcupado(false);
    }
  }, [onGerada, projetoId, slides, tema, titulo]);

  return (
    <section
      aria-labelledby="gerar-legenda-titulo"
      className="rounded-2xl bg-white p-4"
      style={{ border: `1px solid ${COR.borda}` }}
    >
      <h2 id="gerar-legenda-titulo" className="text-[15px] font-semibold" style={{ color: COR.tinta }}>
        Legenda e hashtags
      </h2>
      <p className="mt-1 text-[13px]" style={{ color: COR.suave }}>
        Este carrossel ainda não tem legenda. A IA escreve a partir dos cards — depois você revisa,
        copia ou publica.
      </p>
      <button
        type="button"
        onClick={() => void gerar()}
        disabled={ocupado}
        className="mt-3 min-h-[44px] rounded-xl px-4 py-2.5 text-[14px] font-semibold text-white transition active:translate-y-px disabled:opacity-60"
        style={{ backgroundColor: COR.acao }}
      >
        {ocupado ? "Escrevendo..." : "Gerar legenda e hashtags"}
      </button>
      {erro ? (
        <p role="alert" className="mt-2 text-[13px] font-semibold" style={{ color: COR.erro }}>
          {erro}
        </p>
      ) : null}
    </section>
  );
}
