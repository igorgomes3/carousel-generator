"use client";

/**
 * Tela de login do carrossel.
 *
 * O carrossel é um SaaS independente: a conta é criada **aqui**, no Supabase do
 * próprio carrossel. Nenhum texto desta tela pode citar outro produto nosso — o
 * cliente que chega não sabe (nem precisa saber) que existe outro sistema.
 *
 * Três portas, todas abertas e sem administrador no meio:
 *   - entrar (e-mail + senha);
 *   - criar conta (self-serve, entra direto — ver `/api/auth/cadastro`);
 *   - esqueceu a senha (link por e-mail — ver `/esqueci-senha`).
 */
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";

import { entrar, destinoSeguro } from "@/lib/auth/sessao";

export default function LoginPage() {
  const router = useRouter();
  const params = useSearchParams();

  /**
   * Rede de segurança do link de redefinição.
   *
   * O link do e-mail traz `#access_token=…&type=recovery`. Se o provedor cair no
   * `site_url` em vez do `redirect_to` (aconteceu: a URL de destino precisa estar
   * na allow list do projeto), o hash chega aqui. Encaminhar preserva o token e a
   * pessoa continua o fluxo em vez de ver "link inválido".
   */
  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, "");
    const busca = window.location.search.replace(/^\?/, "");
    const doHash = new URLSearchParams(hash);
    const daBusca = new URLSearchParams(busca);

    /**
     * Link do e-mail recusado pelo provedor (expirado ou já consumido — clientes
     * como o Gmail abrem o link antes da pessoa, e o token é de uso único).
     * Antes isso caía no formulário de login sem explicação: a pessoa achava que
     * o sistema estava quebrado. Agora vai para "esqueci a senha" com o motivo.
     */
    const erro = doHash.get("error_code") ?? daBusca.get("error_code") ?? doHash.get("error");
    if (erro) {
      router.replace("/esqueci-senha?expirado=1");
      return;
    }

    if (!hash) return;
    const tipo = doHash.get("type");
    if (tipo === "recovery") router.replace(`/redefinir-senha#${hash}`);
  }, [router]);
  // `de` vem da URL: só caminho interno (ver `destinoSeguro`). Sem isso, um link
  // /login?de=//outro-site levaria a pessoa recém-logada para fora do produto.
  const destino = destinoSeguro(params.get("de"));
  // Três motivos para a pessoa estar aqui de novo, cada um com sua frase.
  const expirou = params.get("expirado") === "1";
  const saiu = params.get("saiu") === "1";
  const redefiniu = params.get("redefiniu") === "1";

  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [entrando, setEntrando] = useState(false);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setEntrando(true);
    try {
      await entrar(email, senha);
      router.replace(destino);
      router.refresh();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível entrar.");
    } finally {
      setEntrando(false);
    }
  }

  /**
   * Login em duas colunas, à la editorial: painel de tinta com a marca e uma
   * frase, formulário limpo à direita. A versão anterior era um cartãozinho
   * centralizado com borda e sombra, igual a qualquer template gerado.
   */
  return (
    <main className="grid min-h-screen grid-cols-1 lg:grid-cols-[1fr_1fr]">
      <aside
        className="relative hidden flex-col justify-between p-12 lg:flex"
        style={{ backgroundColor: "#0B1220", color: "#F7F5F2" }}
      >
        <div className="flex items-center gap-2">
          <span aria-hidden className="grid h-8 w-8 place-items-center rounded-md text-[15px] font-bold" style={{ backgroundColor: "#22D3EE", color: "#0B1220" }}>
            X
          </span>
          <span className="text-[15px] font-semibold tracking-[0.02em]">CONTENTX</span>
        </div>

        <div>
          <p className="max-w-[24ch] text-[34px] font-bold leading-[1.1] tracking-[-0.02em]">
            Um carrossel pronto por dia, sem abrir o editor.
          </p>
          <p className="mt-4 max-w-[38ch] text-[14px] leading-relaxed" style={{ color: "#A9B4C2" }}>
            Entre para ver seus projetos, revisar a legenda e publicar no Instagram.
          </p>
        </div>

        <p className="text-[12px]" style={{ color: "#8A97A6" }}>
          CONTENTX, gerador de carrossel
        </p>
      </aside>

      <section className="flex items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-[380px]">
          <div className="mb-7 lg:hidden">
            <span className="text-[18px] font-bold tracking-tight">CONTENTX</span>
          </div>

          <h1 className="text-[26px] font-bold leading-tight tracking-[-0.01em]" style={{ color: "#0B1220" }}>
            Entrar
          </h1>
          <p className="mt-1 text-[14px]" style={{ color: "#5B6672" }}>
            Sua conta do CONTENTX
          </p>

          {/* Estado explicado, não silêncio: quem foi deslogado no meio do trabalho
              precisa entender por que a tela voltou para cá. */}
          {expirou && !erro ? (
            <p role="status" className="mt-4 border-l-2 pl-3 text-[13px]" style={{ borderColor: "#D97706", color: "#92400E" }}>
              Sua sessão expirou. Entre de novo para continuar
              {destino !== "/" ? " de onde parou" : ""}, o que você já tinha salvo continua lá.
            </p>
          ) : null}
          {saiu && !erro ? (
            <p role="status" className="mt-4 border-l-2 pl-3 text-[13px]" style={{ borderColor: "#16A34A", color: "#166534" }}>
              Você saiu da sua conta. Pode fechar esta aba com segurança.
            </p>
          ) : null}
          {redefiniu && !erro ? (
            <p role="status" className="mt-4 border-l-2 pl-3 text-[13px]" style={{ borderColor: "#16A34A", color: "#166534" }}>
              Senha alterada. Entre com a senha nova.
            </p>
          ) : null}

          <form onSubmit={enviar} className="mt-6 grid gap-4">
            <label className="grid gap-1.5">
              <span className="text-[13px] font-medium" style={{ color: "#0B1220" }}>
                E-mail
              </span>
              <input
                id="email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="h-11 rounded-md px-3 text-[14px] outline-none focus:ring-2"
                style={{ border: "1px solid #D8DEE6", color: "#0B1220", ["--tw-ring-color" as string]: "#0E7490" }}
              />
            </label>

            <label className="grid gap-1.5">
              <span className="text-[13px] font-medium" style={{ color: "#0B1220" }}>
                Senha
              </span>
              <input
                id="senha"
                type="password"
                autoComplete="current-password"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                required
                className="h-11 rounded-md px-3 text-[14px] outline-none focus:ring-2"
                style={{ border: "1px solid #D8DEE6", color: "#0B1220", ["--tw-ring-color" as string]: "#0E7490" }}
              />
            </label>

            {erro ? (
              <p role="alert" className="border-l-2 pl-3 text-[13px] font-medium" style={{ borderColor: "#B42318", color: "#B42318" }}>
                {erro}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={entrando}
              className="mt-1 h-11 rounded-md text-[14px] font-semibold text-white transition active:translate-y-px disabled:opacity-60"
              style={{ backgroundColor: "#0B1220" }}
            >
              {entrando ? "Entrando" : "Entrar"}
            </button>
          </form>

          <div className="mt-6 flex items-center justify-between text-[13px]">
            <Link href="/esqueci-senha" className="underline underline-offset-2" style={{ color: "#5B6672" }}>
              Esqueci a senha
            </Link>
            <Link
              href={`/cadastro${destino !== "/" ? `?de=${encodeURIComponent(destino)}` : ""}`}
              className="underline underline-offset-2"
              style={{ color: "#0E7490" }}
            >
              Criar conta
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
