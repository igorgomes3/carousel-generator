"use client";

/**
 * "Publicar no Instagram" — a ponte entre o carrossel pronto e a Zernio.
 *
 * Estados: publicação desligada (bloco não aparece), conta não conectada (botão
 * de OAuth) e conectado (publicar agora ou agendar).
 *
 * ## Por que o fluxo é dividido em três etapas
 *
 * Antes, um único POST fazia rasterizar + subir + criar o post, e a tela ficava
 * em "Enviando..." sem sinal de vida por 30 a 40 segundos — o usuário achava que
 * tinha travado. Agora o navegador:
 *
 *   1. rasteriza cada card (`cardComoDataUrl`, com progresso "card i de N");
 *   2. sobe cada um em `/api/social/midia` (uma chamada por imagem);
 *   3. cria o post em `/api/social/post`.
 *
 * Cada etapa move a barra de progresso com fato, não com animação de enfeite.
 * A confirmação saiu do `window.confirm` e virou modal do produto, porque o
 * Instagram não permite apagar post publicado pela API.
 */
import { useCallback, useEffect, useState } from "react";

import { cardComoDataUrl } from "@/lib/estudio/exportar";
import { ModalConfirmar, OverlayPublicacao, type FasePublicacao } from "@/components/estudio/publicacao-ui";

const COR = {
  tinta: "#0B1220",
  suave: "#475467",
  fraco: "#6B6660",
  borda: "#E2E8F0",
  acao: "#0E7490",
  ok: "#166534",
  erro: "#B42318",
};

interface EstadoSocial {
  configurado: boolean;
  conectado: boolean;
  username: string | null;
}

/** Rasteriza os cards do palco de export, um por um, avisando o progresso. */
async function cardsCompostos(aoAndar?: (feitos: number, total: number) => void): Promise<string[]> {
  const nodes = Array.from(document.querySelectorAll<HTMLElement>("[data-card-export]")).slice(0, 20);
  aoAndar?.(0, nodes.length);
  const urls: string[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const url = await cardComoDataUrl(nodes[i]);
    if (url) urls.push(url);
    aoAndar?.(i + 1, nodes.length);
  }
  return urls;
}

export function PublicarInstagram({
  projetoId,
  legenda,
  hash,
}: {
  projetoId?: string;
  legenda?: string;
  hash?: string[];
}) {
  const [estado, setEstado] = useState<EstadoSocial | null>(null);
  const [conectando, setConectando] = useState(false);
  const [agendar, setAgendar] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const [fase, setFase] = useState<FasePublicacao | null>(null);
  const [progresso, setProgresso] = useState({ atual: 0, total: 0 });
  const [resultado, setResultado] = useState<{ permalink?: string | null; agendadoPara?: string | null }>({});
  const [erro, setErro] = useState<string | null>(null);

  // `?publicar=1` vem do botão "Publicar" da lista de projetos: abre a
  // confirmação aqui, onde os cards existem para serem rasterizados.
  const [pedidoDePublicar] = useState(() =>
    typeof window === "undefined" ? false : new URLSearchParams(window.location.search).get("publicar") === "1",
  );

  useEffect(() => {
    let vivo = true;
    fetch("/api/social/status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: EstadoSocial | null) => {
        if (vivo && d) setEstado(d);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, []);

  useEffect(() => {
    if (pedidoDePublicar && estado?.conectado) setConfirmando(true);
  }, [pedidoDePublicar, estado?.conectado]);

  const conectar = useCallback(async () => {
    setConectando(true);
    setErro(null);
    const res = await fetch("/api/social/conectar", { method: "POST" });
    const dados = (await res.json().catch(() => ({}))) as { authUrl?: string; erro?: string };
    if (!res.ok || !dados.authUrl) {
      setErro(dados.erro ?? "Não foi possível abrir a conexão.");
      setConectando(false);
      return;
    }
    window.location.href = dados.authUrl;
  }, []);

  const publicar = useCallback(async () => {
    setConfirmando(false);
    setErro(null);
    setResultado({});
    setProgresso({ atual: 0, total: 0 });
    setFase("preparando");

    try {
      const cards = await cardsCompostos((feitos, total) => setProgresso({ atual: feitos, total }));
      if (cards.length === 0) throw new Error("Não foi possível preparar os cards para publicar.");

      setFase("enviando");
      setProgresso({ atual: 0, total: cards.length });
      const urls: string[] = [];
      for (let i = 0; i < cards.length; i += 1) {
        const res = await fetch("/api/social/midia", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ imagem: cards[i], nome: `card-${String(i + 1).padStart(2, "0")}.png` }),
        });
        const dados = (await res.json().catch(() => ({}))) as { url?: string; erro?: string };
        if (!res.ok || !dados.url) {
          throw new Error(dados.erro ?? `Falha ao enviar o card ${i + 1}.`);
        }
        urls.push(dados.url);
        setProgresso({ atual: i + 1, total: cards.length });
      }

      setFase("publicando");
      const texto = [legenda?.trim(), (hash ?? []).join(" ")].filter(Boolean).join("\n\n");
      const res = await fetch("/api/social/post", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          projetoId,
          legenda: texto,
          urls,
          agendarPara: agendar ? new Date(agendar).toISOString() : null,
        }),
      });
      const dados = (await res.json().catch(() => ({}))) as {
        permalink?: string | null;
        agendadoPara?: string | null;
        erro?: string;
      };
      if (!res.ok) throw new Error(dados.erro ?? "A publicação falhou.");

      setResultado({ permalink: dados.permalink ?? null, agendadoPara: dados.agendadoPara ?? null });
      setFase("sucesso");
    } catch (e) {
      // `fetch` cru lança "Failed to fetch" — texto de máquina, em inglês, que não
      // diz o que fazer. Traduzimos o caso de rede; o resto já vem em português
      // das nossas rotas.
      const bruto = e instanceof Error ? e.message : "";
      const rede = /failed to fetch|networkerror|load failed/i.test(bruto);
      setErro(
        rede
          ? "Perdemos a conexão durante o envio. Verifique a internet e tente de novo."
          : bruto || "A publicação falhou.",
      );
      setFase("erro");
    }
  }, [agendar, hash, legenda, projetoId]);

  if (!estado?.configurado) return null;

  const ocupado = fase !== null && fase !== "sucesso" && fase !== "erro";

  return (
    <section
      aria-labelledby="publicar-titulo"
      className="rounded-2xl bg-white p-4"
      style={{ border: `1px solid ${COR.borda}` }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="publicar-titulo" className="text-[15px] font-semibold" style={{ color: COR.tinta }}>
          Publicar no Instagram
        </h2>
        <span className="text-[12px]" style={{ color: COR.fraco }}>
          {estado.conectado
            ? `Conectado${estado.username ? ` como @${estado.username}` : ""}`
            : "Nenhuma conta conectada"}
        </span>
      </div>

      {!estado.conectado ? (
        <>
          <p className="mt-1 text-[13px]" style={{ color: COR.suave }}>
            Conecte sua conta profissional do Instagram para publicar o carrossel direto daqui. Precisa
            ser conta Business ou Creator.
          </p>
          <button
            type="button"
            onClick={() => void conectar()}
            disabled={conectando}
            className="mt-3 min-h-[44px] rounded-xl px-4 py-2.5 text-[14px] font-semibold text-white disabled:opacity-60"
            style={{ backgroundColor: COR.acao }}
          >
            {conectando ? "Abrindo..." : "Conectar Instagram"}
          </button>
        </>
      ) : (
        <>
          <p className="mt-1 text-[13px]" style={{ color: COR.suave }}>
            O carrossel sobe com a legenda e as hashtags deste projeto. Sem data, publica agora.
          </p>
          <p className="mt-1 text-[12px]" style={{ color: COR.fraco }}>
            O Instagram não permite apagar pela API um post já publicado. Remover depois só pelo
            aplicativo do Instagram.
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="grid gap-1">
              <span className="text-[12px]" style={{ color: COR.fraco }}>
                Agendar (opcional)
              </span>
              <input
                type="datetime-local"
                value={agendar}
                onChange={(e) => setAgendar(e.target.value)}
                className="h-11 rounded-xl px-3 text-[14px]"
                style={{ border: `1px solid ${COR.borda}`, color: COR.tinta }}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                if (agendar) {
                  void publicar();
                  return;
                }
                setConfirmando(true);
              }}
              disabled={ocupado}
              className="min-h-[44px] rounded-xl px-4 py-2.5 text-[14px] font-semibold text-white disabled:opacity-60"
              style={{ backgroundColor: COR.acao }}
            >
              {agendar ? "Agendar publicação" : "Publicar agora"}
            </button>
          </div>
        </>
      )}

      {erro && !fase ? (
        <p role="alert" className="mt-2 text-[13px] font-semibold" style={{ color: COR.erro }}>
          {erro}
        </p>
      ) : null}

      <ModalConfirmar
        aberto={confirmando}
        titulo="Publicar agora no Instagram?"
        descricao={`O carrossel vai ao ar na hora${estado.username ? ` em @${estado.username}` : ""}, com legenda e hashtags. O Instagram não permite apagar pela API depois — a remoção é só pelo aplicativo.`}
        rotuloConfirmar="Publicar agora"
        onConfirmar={() => void publicar()}
        onCancelar={() => setConfirmando(false)}
      />

      {fase ? (
        <OverlayPublicacao
          fase={fase}
          atual={progresso.atual}
          total={progresso.total}
          permalink={resultado.permalink ?? null}
          agendadoPara={resultado.agendadoPara ?? null}
          erro={erro}
          onFechar={() => {
            setFase(null);
            setProgresso({ atual: 0, total: 0 });
          }}
        />
      ) : null}
    </section>
  );
}
