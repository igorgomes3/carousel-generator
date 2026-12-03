"use client";

/**
 * Conexão do Instagram na própria conta — não só na tela de publicação.
 *
 * Antes, o único caminho para conectar era abrir um carrossel e usar o bloco
 * "Publicar no Instagram". Isso obrigava a pessoa a ter uma peça pronta para
 * fazer uma configuração de conta. Aqui a conexão mora onde ela pertence:
 * Configurações, ao lado da assinatura e das chaves de IA.
 *
 * Estados: desligado no servidor (não renderiza), sem conta (botão conectar),
 * conectado (mostra @ e permite reconectar, útil quando o token expira).
 * O retorno do OAuth chega como `?social=ok` ou `?social=erro&motivo=...`.
 */
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

import { ModalConfirmar } from "@/components/estudio/publicacao-ui";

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

const MOTIVOS: Record<string, string> = {
  desligado: "A publicação está desligada neste servidor.",
  sem_conta: "A autorização terminou sem devolver a conta. Tente de novo.",
};

export function ConexaoInstagram() {
  const params = useSearchParams();
  const [estado, setEstado] = useState<EstadoSocial | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [confirmando, setConfirmando] = useState(false);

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
    const resultado = params.get("social");
    if (resultado === "ok") {
      setAviso({ tipo: "ok", texto: "Instagram conectado. Já pode publicar daqui." });
    } else if (resultado === "erro") {
      const motivo = params.get("motivo") ?? "";
      setAviso({
        tipo: "erro",
        texto: MOTIVOS[motivo] ?? "Não foi possível conectar o Instagram. Tente de novo.",
      });
    }
  }, [params]);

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

  const desconectar = useCallback(async () => {
    setConfirmando(false);
    setOcupado(true);
    try {
      const res = await fetch("/api/social/desconectar", { method: "POST" });
      const dados = (await res.json().catch(() => ({}))) as { erro?: string };
      if (!res.ok) throw new Error(dados.erro ?? "Não foi possível desconectar.");
      setEstado((atual) => (atual ? { ...atual, conectado: false, username: null } : atual));
      setAviso({ tipo: "ok", texto: "Instagram desconectado. Agora conecte a conta certa." });
    } catch (e) {
      setAviso({ tipo: "erro", texto: e instanceof Error ? e.message : "Não foi possível desconectar." });
    } finally {
      setOcupado(false);
    }
  }, []);

  if (!estado?.configurado) return null;

  return (
    <section
      aria-labelledby="instagram-titulo"
      className="rounded-2xl bg-white p-4 sm:p-5"
      style={{ border: `1px solid ${COR.borda}` }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="instagram-titulo" className="text-[15px] font-semibold" style={{ color: COR.tinta }}>
          Instagram
        </h2>
        <span
          className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
          style={
            estado.conectado
              ? { backgroundColor: "#F0FDF4", color: COR.ok, border: "1px solid #BBF7D0" }
              : { backgroundColor: "#F5F7F9", color: COR.suave, border: `1px solid ${COR.borda}` }
          }
        >
          {estado.conectado ? "conectado" : "não conectado"}
        </span>
      </div>

      <p className="mt-1 text-[13px]" style={{ color: COR.suave }}>
        {estado.conectado
          ? `Publicando como${estado.username ? ` @${estado.username}` : " a conta conectada"}. Reconecte se o acesso expirar.`
          : "Conecte sua conta profissional (Business ou Creator) para publicar os carrosséis direto do produto, sem baixar PNG."}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void conectar()}
          disabled={ocupado}
          className="min-h-[44px] rounded-xl px-4 py-2.5 text-[14px] font-semibold text-white transition active:translate-y-px disabled:opacity-60"
          style={{ backgroundColor: COR.acao }}
        >
          {ocupado ? "Abrindo..." : estado.conectado ? "Reconectar Instagram" : "Conectar Instagram"}
        </button>
        {estado.conectado ? (
          <button
            type="button"
            onClick={() => setConfirmando(true)}
            disabled={ocupado}
            className="min-h-[44px] rounded-xl px-4 py-2.5 text-[14px] font-semibold disabled:opacity-60"
            style={{ backgroundColor: "#fff", color: COR.erro, border: `1px solid ${COR.borda}` }}
          >
            Desconectar
          </button>
        ) : null}
        <a
          href="/projetos"
          className="min-h-[44px] rounded-xl px-4 py-2.5 text-[14px] font-semibold"
          style={{ color: COR.tinta, border: `1px solid ${COR.borda}`, backgroundColor: "#fff" }}
        >
          Ir para meus projetos
        </a>
      </div>

      <ModalConfirmar
        aberto={confirmando}
        titulo="Desconectar o Instagram?"
        descricao={`A conta ${estado.username ? `@${estado.username} ` : ""}sai deste perfil. Você poderá conectar outra em seguida.`}
        rotuloConfirmar="Desconectar"
        onConfirmar={() => void desconectar()}
        onCancelar={() => setConfirmando(false)}
      />

      {aviso ? (
        <p
          role="status"
          aria-live="polite"
          className="mt-2 text-[13px] font-semibold"
          style={{ color: aviso.tipo === "ok" ? COR.ok : COR.erro }}
        >
          {aviso.texto}
        </p>
      ) : null}
    </section>
  );
}
