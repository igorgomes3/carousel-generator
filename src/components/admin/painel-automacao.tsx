"use client";

/**
 * "Piloto automático por usuário" no painel admin.
 *
 * O produto barra o piloto até um administrador liberar (`liberado`), porque cada
 * perfil ativo gasta LLM e imagem todo dia. Só que a tela do usuário só sabia
 * dizer "peça a um administrador" — não existia onde liberar. Aqui existe.
 *
 * A lista mostra e-mail, se está ativo, o freio de inatividade e a última
 * execução; o botão alterna a liberação. Liberar NÃO liga o piloto: quem liga é o
 * usuário. Revogar desliga.
 */
import { useCallback, useEffect, useState } from "react";

const COR = {
  tinta: "#0B1220",
  suave: "#475467",
  fraco: "#6B6660",
  borda: "#E2E8F0",
  acao: "#0E7490",
  ok: "#166534",
  erro: "#B42318",
};

interface PerfilAdmin {
  userId: string;
  email: string;
  ativo: boolean;
  liberado: boolean;
  postsSemAbrir: number;
  status: string | null;
  ultimaExecucaoEm: string | null;
  horaPublicacao: string | null;
  publicarAutomaticamente: boolean;
}

export function PainelAutomacao() {
  const [perfis, setPerfis] = useState<PerfilAdmin[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    const res = await fetch("/api/admin/automacao", { cache: "no-store" });
    const dados = (await res.json().catch(() => ({}))) as { perfis?: PerfilAdmin[]; erro?: string };
    if (!res.ok) {
      setErro(dados.erro ?? "Falha ao carregar os perfis.");
      return;
    }
    setErro(null);
    setPerfis(dados.perfis ?? []);
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const alternar = useCallback(
    async (perfil: PerfilAdmin) => {
      setOcupado(perfil.userId);
      try {
        const res = await fetch("/api/admin/automacao", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ userId: perfil.userId, liberado: !perfil.liberado }),
        });
        const dados = (await res.json().catch(() => ({}))) as { erro?: string };
        if (!res.ok) throw new Error(dados.erro ?? "Não foi possível alterar.");
        await carregar();
      } catch (e) {
        setErro(e instanceof Error ? e.message : "Não foi possível alterar.");
      } finally {
        setOcupado(null);
      }
    },
    [carregar],
  );

  return (
    <section
      className="rounded-2xl bg-white p-4 sm:p-5"
      style={{ border: `1px solid ${COR.borda}` }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[15px] font-semibold" style={{ color: COR.tinta }}>
          Piloto automático por usuário
        </h2>
        <span className="text-[12px]" style={{ color: COR.fraco }}>
          Liberar não liga o piloto: quem liga é o usuário
        </span>
      </div>
      <p className="mt-1 text-[13px]" style={{ color: COR.suave }}>
        Cada perfil liberado gera um carrossel por dia (texto + imagens, conforme a
        configuração dele). Revogar desliga o piloto na hora.
      </p>

      {erro ? (
        <p role="alert" className="mt-2 text-[13px] font-semibold" style={{ color: COR.erro }}>
          {erro}
        </p>
      ) : null}

      {perfis === null ? (
        <p className="mt-3 text-[13px]" style={{ color: COR.fraco }}>
          Carregando…
        </p>
      ) : perfis.length === 0 ? (
        <p className="mt-3 text-[13px]" style={{ color: COR.fraco }}>
          Nenhum perfil de automação criado ainda.
        </p>
      ) : (
        <ul className="mt-3 divide-y" style={{ borderColor: COR.borda }}>
          {perfis.map((p) => (
            <li key={p.userId} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="truncate text-[14px] font-semibold" style={{ color: COR.tinta }}>
                  {p.email}
                </p>
                <p className="mt-0.5 text-[12px]" style={{ color: COR.fraco }}>
                  {p.ativo ? "piloto ligado" : "piloto desligado"} · {p.status ?? "sem execução"}
                  {p.postsSemAbrir > 0 ? ` · ${p.postsSemAbrir} sem abrir` : ""}
                  {p.horaPublicacao ? ` · ${p.horaPublicacao}` : ""}
                  {p.publicarAutomaticamente ? " · publica sozinho" : ""}
                </p>
              </div>

              <div className="flex items-center gap-3">
                <span
                  className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                  style={
                    p.liberado
                      ? { backgroundColor: "#F0FDF4", color: COR.ok, border: "1px solid #BBF7D0" }
                      : { backgroundColor: "#F5F7F9", color: COR.suave, border: `1px solid ${COR.borda}` }
                  }
                >
                  {p.liberado ? "liberado" : "bloqueado"}
                </span>
                <button
                  type="button"
                  onClick={() => void alternar(p)}
                  disabled={ocupado === p.userId}
                  className="min-h-[36px] rounded-lg px-3 text-[13px] font-semibold disabled:opacity-60"
                  style={
                    p.liberado
                      ? { border: `1px solid ${COR.borda}`, backgroundColor: "#fff", color: COR.erro }
                      : { backgroundColor: COR.acao, color: "#fff" }
                  }
                >
                  {ocupado === p.userId ? "..." : p.liberado ? "Revogar" : "Liberar"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
