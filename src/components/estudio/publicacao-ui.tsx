"use client";

/**
 * Peças de UI da publicação: modal de confirmação e tela de progresso.
 *
 * Por que existem: o fluxo usava `window.confirm` (caixa do navegador, sem a
 * marca, sem contexto, sem contraste com o resto do produto) e, depois do aceite,
 * um "Enviando..." parado que parecia travado por 30 a 40 segundos.
 *
 * Regras que estes componentes seguem:
 * - o modal usa `role="dialog"` com foco preso e Esc para fechar (não é div com
 *   aparência de modal);
 * - a tela de progresso mostra ETAPA e NÚMERO ("Enviando card 2 de 5"), porque
 *   barra sem número não informa se falta 2 segundos ou 2 minutos;
 * - animações respeitam `prefers-reduced-motion` (a barra vira estática, o pulso
 *   do selo some).
 */
import { useEffect, useRef } from "react";

const COR = {
  tinta: "#0B1220",
  suave: "#475467",
  fraco: "#6B6660",
  borda: "#E2E8F0",
  acao: "#0E7490",
  ok: "#166534",
  erro: "#B42318",
};

export function ModalConfirmar({
  aberto,
  titulo,
  descricao,
  rotuloConfirmar,
  rotuloCancelar = "Cancelar",
  onConfirmar,
  onCancelar,
}: {
  aberto: boolean;
  titulo: string;
  descricao: string;
  rotuloConfirmar: string;
  rotuloCancelar?: string;
  onConfirmar: () => void;
  onCancelar: () => void;
}) {
  const caixa = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!aberto) return;
    const antes = document.activeElement as HTMLElement | null;
    caixa.current?.querySelector<HTMLButtonElement>("[data-primario]")?.focus();

    function aoTeclar(e: KeyboardEvent) {
      if (e.key === "Escape") onCancelar();
      if (e.key !== "Tab" || !caixa.current) return;
      const focaveis = caixa.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focaveis.length === 0) return;
      const primeiro = focaveis[0];
      const ultimo = focaveis[focaveis.length - 1];
      if (e.shiftKey && document.activeElement === primeiro) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && document.activeElement === ultimo) {
        e.preventDefault();
        primeiro.focus();
      }
    }

    document.addEventListener("keydown", aoTeclar);
    return () => {
      document.removeEventListener("keydown", aoTeclar);
      antes?.focus();
    };
  }, [aberto, onCancelar]);

  if (!aberto) return null;

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center px-4"
      style={{ backgroundColor: "rgba(11,18,32,.55)", backdropFilter: "blur(2px)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancelar();
      }}
    >
      <div
        ref={caixa}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirmar-titulo"
        aria-describedby="confirmar-descricao"
        className="w-full max-w-[420px] rounded-2xl bg-white p-5"
        style={{ border: `1px solid ${COR.borda}`, boxShadow: "0 24px 60px rgba(11,18,32,.24)" }}
      >
        <h2 id="confirmar-titulo" className="text-[17px] font-bold" style={{ color: COR.tinta }}>
          {titulo}
        </h2>
        <p id="confirmar-descricao" className="mt-1.5 text-[14px] leading-relaxed" style={{ color: COR.suave }}>
          {descricao}
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancelar}
            className="min-h-[44px] rounded-xl px-4 py-2.5 text-[14px] font-semibold"
            style={{ backgroundColor: "#fff", color: COR.tinta, border: `1px solid ${COR.borda}` }}
          >
            {rotuloCancelar}
          </button>
          <button
            type="button"
            data-primario
            onClick={onConfirmar}
            className="min-h-[44px] rounded-xl px-4 py-2.5 text-[14px] font-semibold text-white transition active:translate-y-px"
            style={{ backgroundColor: COR.acao }}
          >
            {rotuloConfirmar}
          </button>
        </div>
      </div>
    </div>
  );
}

export type FasePublicacao = "preparando" | "enviando" | "publicando" | "sucesso" | "erro";

export function OverlayPublicacao({
  fase,
  atual,
  total,
  permalink,
  agendadoPara,
  erro,
  onFechar,
}: {
  fase: FasePublicacao;
  atual: number;
  total: number;
  permalink?: string | null;
  agendadoPara?: string | null;
  erro?: string | null;
  onFechar: () => void;
}) {
  // Faixas do progresso: o trabalho é desigual (rasterizar é rápido, subir não),
  // então cada etapa ocupa um trecho da barra em vez de dividir por igual.
  const base = fase === "preparando" ? 0 : fase === "enviando" ? 35 : fase === "publicando" ? 85 : 100;
  const trecho =
    fase === "preparando"
      ? total > 0
        ? (atual / total) * 35
        : 6
      : fase === "enviando"
        ? total > 0
          ? (atual / total) * 50
          : 0
        : fase === "publicando"
          ? 8
          : 0;
  const percentual = Math.min(100, Math.round(base + trecho));

  const etapa =
    fase === "preparando"
      ? { numero: 1, rotulo: "montando as imagens" }
      : fase === "enviando"
        ? { numero: 2, rotulo: "enviando para o Instagram" }
        : fase === "publicando"
          ? { numero: 3, rotulo: "criando o post" }
          : null;

  const titulo =
    fase === "preparando"
      ? "Preparando os cards"
      : fase === "enviando"
        ? `Enviando card ${Math.max(atual, 1)} de ${total || "?"}`
        : fase === "publicando"
          ? "Publicando no Instagram"
          : fase === "sucesso"
            ? agendadoPara
              ? "Publicação agendada"
              : "Publicado"
            : "Não deu certo";

  const detalhe =
    fase === "sucesso"
      ? agendadoPara
        ? `Sai no Instagram em ${new Date(agendadoPara).toLocaleString("pt-BR")}.`
        : "O carrossel está no seu perfil, com legenda e hashtags."
      : fase === "erro"
        ? erro ?? "Tente de novo em instantes."
        : "Isso leva alguns segundos. Pode deixar esta aba aberta.";

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center px-4"
      style={{ backgroundColor: "rgba(11,18,32,.6)", backdropFilter: "blur(3px)" }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-live="polite"
        aria-labelledby="progresso-titulo"
        aria-busy={fase !== "sucesso" && fase !== "erro"}
        className="w-full max-w-[440px] rounded-2xl bg-white p-6 text-center"
        style={{ border: `1px solid ${COR.borda}`, boxShadow: "0 28px 70px rgba(11,18,32,.3)" }}
      >
        <div className="mx-auto grid size-14 place-items-center">
          {fase === "sucesso" ? (
            <span
              className="grid size-14 place-items-center rounded-full text-[26px] font-bold text-white"
              style={{ backgroundColor: COR.ok }}
              aria-hidden
            >
              ✓
            </span>
          ) : fase === "erro" ? (
            <span
              className="grid size-14 place-items-center rounded-full text-[26px] font-bold text-white"
              style={{ backgroundColor: COR.erro }}
              aria-hidden
            >
              !
            </span>
          ) : fase === "publicando" ? (
            // Spinner SÓ na etapa sem medida (criar o post). Nas etapas com
            // contagem, a barra já comunica progresso — misturar os dois confunde.
            <span
              aria-hidden
              className="size-14 rounded-full motion-safe:animate-spin"
              style={{
                border: `4px solid #D6EFF4`,
                borderTopColor: COR.acao,
                animationDuration: "1.1s",
              }}
            />
          ) : (
            // Etapas medidas não ganham selo numérico: o número repetiria a
            // porcentagem logo abaixo. O espaço fica reservado para o cartão não
            // pular de altura quando o resultado chega.
            <span aria-hidden className="size-14" />
          )}
        </div>

        <h2 id="progresso-titulo" className="mt-3 text-[18px] font-bold" style={{ color: COR.tinta }}>
          {titulo}
        </h2>
        {etapa ? (
          <p className="mt-1 text-[12px] font-semibold uppercase tracking-[0.08em]" style={{ color: COR.fraco }}>
            Etapa {etapa.numero} de 3 · {etapa.rotulo}
          </p>
        ) : null}
        <p className="mt-1 text-[13px]" style={{ color: COR.suave }}>
          {detalhe}
        </p>

        {fase !== "sucesso" && fase !== "erro" ? (
          <>
            <div
              className="mt-4 h-2 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: "#E6EEF1" }}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percentual}
            >
              <div
                className="h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none"
                style={{ width: `${percentual}%`, backgroundColor: COR.acao }}
              />
            </div>
            <p className="mt-1 text-[12px] tabular-nums" style={{ color: COR.fraco }}>
              {percentual}% do envio
            </p>
          </>
        ) : null}

        {fase === "sucesso" && permalink ? (
          <a
            href={permalink}
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-block min-h-[44px] rounded-xl px-4 py-2.5 text-[14px] font-semibold text-white"
            style={{ backgroundColor: COR.acao }}
          >
            Ver no Instagram
          </a>
        ) : null}

        {fase === "sucesso" || fase === "erro" ? (
          <button
            type="button"
            onClick={onFechar}
            className="mt-3 min-h-[44px] w-full rounded-xl px-4 py-2.5 text-[14px] font-semibold"
            style={{ backgroundColor: "#fff", color: COR.tinta, border: `1px solid ${COR.borda}` }}
          >
            Fechar
          </button>
        ) : null}
      </div>
    </div>
  );
}
