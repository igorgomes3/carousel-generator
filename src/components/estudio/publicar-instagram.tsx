"use client";

/**
 * "Publicar no Instagram" — a ponte entre o carrossel pronto e a Zernio.
 *
 * Três estados, e o produto só mostra o que existe:
 * - publicação desligada no servidor (sem chave da Zernio) → o bloco não aparece;
 * - conta não conectada → um botão que abre o OAuth do Instagram;
 * - conectado → publicar agora ou agendar.
 *
 * As imagens vão como data URL: o PNG nasce no navegador (html-to-image) e o
 * servidor decodifica antes de subir para a Zernio. Quando o projeto já foi salvo,
 * o slide guarda um caminho (`/api/projetos/<id>/arquivos/<n>`), e o componente
 * busca esse caminho para transformar de volta em data URL — mesma origem, cookie
 * de sessão vale.
 */
import { useCallback, useEffect, useState } from "react";

import { cardComoDataUrl } from "@/lib/estudio/exportar";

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

/**
 * Rasteriza os cards como o download faria.
 *
 * O post do Instagram precisa da peça composta (texto sobre fundo). Antes esta
 * função pegava `slide.imagem` — a FOTO de capa — e o carrossel publicado sairia
 * sem título e sem texto.
 */
async function cardsCompostos(): Promise<string[]> {
  const nodes = Array.from(document.querySelectorAll<HTMLElement>("[data-card-export]"));
  const urls: string[] = [];
  for (const node of nodes.slice(0, 20)) {
    const url = await cardComoDataUrl(node);
    if (url) urls.push(url);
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
  const [ocupado, setOcupado] = useState(false);
  const [agendar, setAgendar] = useState("");
  const [aviso, setAviso] = useState<{ tipo: "ok" | "erro"; texto: string; link?: string } | null>(
    null,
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

  const conectar = useCallback(async () => {
    setOcupado(true);
    setAviso(null);
    const res = await fetch("/api/social/conectar", { method: "POST" });
    const dados = (await res.json().catch(() => ({}))) as { authUrl?: string; erro?: string };
    if (!res.ok || !dados.authUrl) {
      setAviso({ tipo: "erro", texto: dados.erro ?? "Não foi possível abrir a conexão." });
      setOcupado(false);
      return;
    }
    window.location.href = dados.authUrl;
  }, []);

  const publicar = useCallback(async () => {
    setOcupado(true);
    setAviso(null);
    try {
      const dataUrls = await cardsCompostos();
      if (dataUrls.length === 0) {
        throw new Error("Não foi possível preparar os cards para publicar.");
      }

      const texto = [legenda?.trim(), (hash ?? []).join(" ")].filter(Boolean).join("\n\n");
      const res = await fetch("/api/social/publicar", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          projetoId,
          legenda: texto,
          imagens: dataUrls,
          agendarPara: agendar ? new Date(agendar).toISOString() : null,
        }),
      });
      const dados = (await res.json().catch(() => ({}))) as {
        permalink?: string | null;
        agendadoPara?: string | null;
        erro?: string;
      };
      if (!res.ok) {
        setAviso({ tipo: "erro", texto: dados.erro ?? "A publicação falhou." });
      } else if (dados.agendadoPara) {
        setAviso({
          tipo: "ok",
          texto: `Agendado para ${new Date(dados.agendadoPara).toLocaleString("pt-BR")}.`,
        });
      } else {
        setAviso({
          tipo: "ok",
          texto: "Publicado no Instagram.",
          link: dados.permalink ?? undefined,
        });
      }
    } catch (e) {
      setAviso({ tipo: "erro", texto: e instanceof Error ? e.message : "A publicação falhou." });
    } finally {
      setOcupado(false);
    }
  }, [agendar, hash, legenda, projetoId]);

  if (!estado?.configurado) return null;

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
            disabled={ocupado}
            className="mt-3 min-h-[44px] rounded-xl px-4 py-2.5 text-[14px] font-semibold text-white disabled:opacity-60"
            style={{ backgroundColor: COR.acao }}
          >
            {ocupado ? "Abrindo..." : "Conectar Instagram"}
          </button>
        </>
      ) : (
        <>
          <p className="mt-1 text-[13px]" style={{ color: COR.suave }}>
            O carrossel sobe com a legenda e as hashtags deste projeto. Sem data, publica agora.
          </p>
          <p className="mt-1 text-[12px]" style={{ color: COR.fraco }}>
            O Instagram não permite apagar pela API um post já publicado — confira os cards antes de
            enviar. Remover depois só pelo aplicativo do Instagram.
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
                const ok = window.confirm(
                  "Publicar agora no Instagram? O post vai ao ar na hora e não pode ser apagado pela API depois.",
                );
                if (ok) void publicar();
              }}
              disabled={ocupado}
              className="min-h-[44px] rounded-xl px-4 py-2.5 text-[14px] font-semibold text-white disabled:opacity-60"
              style={{ backgroundColor: COR.acao }}
            >
              {ocupado ? "Enviando..." : agendar ? "Agendar publicação" : "Publicar agora"}
            </button>
          </div>
        </>
      )}

      {aviso ? (
        <p
          role="status"
          aria-live="polite"
          className="mt-2 text-[13px] font-semibold"
          style={{ color: aviso.tipo === "ok" ? COR.ok : COR.erro }}
        >
          {aviso.texto}
          {aviso.link ? (
            <>
              {" "}
              <a href={aviso.link} target="_blank" rel="noreferrer" className="underline">
                abrir post
              </a>
            </>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}
