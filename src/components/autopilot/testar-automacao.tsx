"use client";

/**
 * "Testar agora" — dispara o caminho do post diário em nome do próprio usuário.
 *
 * O caminho completo leva minutos (as imagens dominam), então a tela encadeia as
 * quatro etapas e mostra o estado de cada uma. No fim, leva ao projeto gerado, que
 * a pessoa revisa e publica pelo botão normal.
 *
 * A origem do job é `teste`: não colide com o post automático do dia nem conta
 * para o freio de inatividade.
 */
import { useCallback, useState } from "react";

const COR = {
  tinta: "#0B1220",
  suave: "#475467",
  fraco: "#6B6660",
  borda: "#E2E8F0",
  acao: "#0E7490",
  ok: "#166534",
  erro: "#B42318",
};

const ETAPAS = [
  { chave: "pauta", rotulo: "Escolher a pauta" },
  { chave: "texto", rotulo: "Escrever os cards e a legenda" },
  { chave: "imagens", rotulo: "Gerar as imagens" },
  { chave: "projeto", rotulo: "Montar o carrossel" },
] as const;

type Estado = "pendente" | "rodando" | "ok" | "erro";

export function TestarAutomacao() {
  const [estados, setEstados] = useState<Record<string, Estado>>({});
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [projetoId, setProjetoId] = useState<string | null>(null);
  const [rodando, setRodando] = useState(false);
  const [agendando, setAgendando] = useState(false);

  const rodar = useCallback(async () => {
    setRodando(true);
    setMensagem(null);
    setProjetoId(null);
    setEstados({});

    for (const etapa of ETAPAS) {
      setEstados((atual) => ({ ...atual, [etapa.chave]: "rodando" }));
      try {
        const res = await fetch("/api/autopilot/teste", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ etapa: etapa.chave }),
        });
        const dados = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          erro?: string;
          projetoId?: string;
          tema?: string;
          cards?: number;
          imagens?: number;
        };
        if (!res.ok || !dados.ok) throw new Error(dados.erro ?? `falhou na etapa ${etapa.chave}`);

        setEstados((atual) => ({ ...atual, [etapa.chave]: "ok" }));
        if (etapa.chave === "pauta" && dados.tema) setMensagem(`Pauta: ${dados.tema}`);
        if (etapa.chave === "texto" && dados.cards) setMensagem(`Texto pronto: ${dados.cards} cards`);
        if (etapa.chave === "imagens") setMensagem(`Imagens geradas: ${dados.imagens ?? 0}`);
        if (etapa.chave === "projeto" && dados.projetoId) setProjetoId(dados.projetoId);
      } catch (e) {
        setEstados((atual) => ({ ...atual, [etapa.chave]: "erro" }));
        setMensagem(e instanceof Error ? e.message : "O teste parou nesta etapa.");
        setRodando(false);
        return;
      }
    }

    setMensagem("Carrossel de teste pronto. Revise e publique pelo botão normal.");
    setRodando(false);
  }, []);

  const agendar = useCallback(async () => {
    setAgendando(true);
    setMensagem(null);
    try {
      const res = await fetch("/api/autopilot/teste-agendado", { method: "POST" });
      const dados = (await res.json().catch(() => ({}))) as { erro?: string };
      if (!res.ok) throw new Error(dados.erro ?? "Não foi possível agendar.");
      setMensagem("Teste agendado. O carrossel aparece em Meus projetos em cerca de 5 minutos.");
    } catch (e) {
      setMensagem(e instanceof Error ? e.message : "Não foi possível agendar.");
    } finally {
      setAgendando(false);
    }
  }, []);

  return (
    <section className="rounded-2xl bg-white p-4 sm:p-5" style={{ border: `1px solid ${COR.borda}` }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[15px] font-semibold" style={{ color: COR.tinta }}>
          Testar agora
        </h2>
        <span className="text-[12px]" style={{ color: COR.fraco }}>
          Roda o caminho do post diário sem esperar as 05:00
        </span>
      </div>
      <p className="mt-1 text-[13px]" style={{ color: COR.suave }}>
        Gera um carrossel de teste com a sua entrevista e as suas imagens. Não publica
        nada: no fim você abre o projeto e decide. Leva alguns minutos.
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void rodar()}
          disabled={rodando}
          className="min-h-[44px] rounded-xl px-4 py-2.5 text-[14px] font-semibold text-white disabled:opacity-60"
          style={{ backgroundColor: COR.acao }}
        >
          {rodando ? "Rodando…" : "Testar agora"}
        </button>
        <button
          type="button"
          onClick={() => void agendar()}
          disabled={rodando || agendando}
          className="min-h-[44px] rounded-xl px-4 py-2.5 text-[14px] font-semibold disabled:opacity-60"
          style={{ border: `1px solid ${COR.borda}`, backgroundColor: "#fff", color: COR.tinta }}
        >
          {agendando ? "Agendando…" : "Testar em 5 min"}
        </button>
      </div>

      <ol className="mt-3 grid gap-1.5">
        {ETAPAS.map((etapa) => {
          const estado = estados[etapa.chave] ?? "pendente";
          const cor =
            estado === "ok" ? COR.ok : estado === "erro" ? COR.erro : estado === "rodando" ? COR.acao : COR.fraco;
          return (
            <li key={etapa.chave} className="flex items-center gap-2 text-[13px]" style={{ color: cor }}>
              <span aria-hidden className="inline-block w-4 text-center">
                {estado === "ok" ? "✓" : estado === "erro" ? "✕" : estado === "rodando" ? "…" : "·"}
              </span>
              {etapa.rotulo}
            </li>
          );
        })}
      </ol>

      {mensagem ? (
        <p className="mt-2 text-[13px]" style={{ color: estados["projeto"] === "erro" ? COR.erro : COR.suave }}>
          {mensagem}
        </p>
      ) : null}

      {projetoId ? (
        <a
          href={`/?abrir=${encodeURIComponent(projetoId)}`}
          className="mt-3 inline-flex min-h-[44px] items-center rounded-xl px-4 text-[14px] font-semibold text-white"
          style={{ backgroundColor: COR.tinta }}
        >
          Abrir o carrossel gerado
        </a>
      ) : null}
    </section>
  );
}
