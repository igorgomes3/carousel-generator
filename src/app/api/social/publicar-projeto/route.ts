/**
 * `POST /api/social/publicar-projeto` — publica pelo SERVIDOR.
 *
 * Por que existe: rasterizar no navegador dependia de duas coisas frágeis — o
 * bundle carregado naquela aba e o `fetch` das fotos com cookie. Quando a imagem
 * falhava no carregamento, o card `Cartao` escondia o `<img>` e a publicação saía
 * com fundo sólido, sem erro nenhum (aconteceu duas vezes em 01/12/2026).
 *
 * Aqui o renderizador é o mesmo Chromium do job diário: abre `/render/<token>`
 * (que embute as imagens do disco em data URL), tira o print de cada card, sobe
 * para a Zernio e cria o post. A aba do usuário só pede e espera.
 *
 * O trabalho roda em `scripts/autopilot-publicar.mjs --projeto=<id>`, que devolve
 * uma linha `RESULT={json}` — contrato simples de ler e de testar isolado.
 */
import { NextRequest, NextResponse } from "next/server";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";

import { exigirSessao } from "@/lib/auth/supabase-servidor";
import { lerProjeto } from "@/lib/estudio/armazenamento";
import { contaPertenceAoPerfil, zernioConfigurado } from "@/lib/zernio/client";
import { lerContaDoUsuario } from "@/lib/social/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function idValido(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
}

export async function POST(request: NextRequest) {
  const portao = await exigirSessao(request);
  if (!portao.ok) return portao.resposta;

  if (!(await zernioConfigurado())) {
    return NextResponse.json(
      { erro: "A publicação no Instagram ainda não está ligada neste servidor.", codigo: "social_desligado" },
      { status: 503 },
    );
  }

  const corpo = (await request.json().catch(() => null)) as
    | { projetoId?: string; agendarPara?: string | null; rascunho?: boolean }
    | null;

  const projetoId = typeof corpo?.projetoId === "string" ? corpo.projetoId : "";
  if (!idValido(projetoId)) {
    return NextResponse.json({ erro: "Projeto inválido." }, { status: 400 });
  }

  // Autorização pelo dono: a leitura usa a RLS do usuário, então projeto de outra
  // pessoa responde "não encontrado" antes de qualquer trabalho.
  const projeto = await lerProjeto(portao.sessao, projetoId).catch(() => null);
  if (!projeto) {
    return NextResponse.json({ erro: "Projeto não encontrado." }, { status: 404 });
  }
  if (!projeto.slides.some((s) => Boolean(s.imagem))) {
    return NextResponse.json(
      { erro: "Este carrossel está sem imagens. Gere a capa antes de publicar." },
      { status: 409 },
    );
  }

  // A conta usada tem de ser a que ESTE usuário conectou.
  const conta = await lerContaDoUsuario(portao.sessao).catch(() => null);
  if (!conta?.accountId || !conta.profileId) {
    return NextResponse.json({ erro: "Conecte o Instagram antes de publicar." }, { status: 409 });
  }
  const pertence = await contaPertenceAoPerfil(conta.profileId, conta.accountId).catch(() => false);
  if (!pertence) {
    return NextResponse.json(
      { erro: "A conta conectada não pertence ao seu perfil. Reconecte o Instagram em Configurações." },
      { status: 409 },
    );
  }

  const agendar = typeof corpo?.agendarPara === "string" && corpo.agendarPara ? corpo.agendarPara : "";
  const script = path.join(process.cwd(), "scripts", "autopilot-publicar.mjs");
  const chaveEnvio = crypto.randomUUID();
  const args = [script, `--projeto=${projetoId}`, `--chave=${chaveEnvio}`];
  if (agendar) args.push(`--agendar=${agendar}`);
  // `rascunho` existe para teste de fumaça: cria no provedor sem publicar.
  if (corpo?.rascunho === true) args.push("--rascunho");

  const resultado = await new Promise<{ ok: boolean; dados: Record<string, unknown>; bruto: string }>(
    (resolver) => {
      const filho = spawn(process.execPath, args, {
        cwd: process.cwd(),
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let saida = "";
      filho.stdout.on("data", (b: Buffer) => {
        saida += b.toString();
      });
      filho.stderr.on("data", (b: Buffer) => {
        saida += b.toString();
      });

      const relogio = setTimeout(() => {
        filho.kill("SIGKILL");
        resolver({ ok: false, dados: { erro: "A publicação demorou demais. Tente de novo." }, bruto: saida });
      }, 240_000);

      filho.on("close", () => {
        clearTimeout(relogio);
        const linha = saida.split("\n").reverse().find((l) => l.startsWith("RESULT="));
        if (!linha) {
          console.error("[publicar-projeto] sem RESULT:", saida.slice(-400));
          resolver({ ok: false, dados: { erro: "Não foi possível concluir a publicação." }, bruto: saida });
          return;
        }
        try {
          const dados = JSON.parse(linha.slice("RESULT=".length)) as Record<string, unknown>;
          resolver({ ok: dados.ok === true, dados, bruto: saida });
        } catch {
          resolver({ ok: false, dados: { erro: "Resposta inválida do publicador." }, bruto: saida });
        }
      });
    },
  );

  if (!resultado.ok) {
    return NextResponse.json(
      { erro: String(resultado.dados.erro ?? "A publicação falhou.") },
      { status: 502 },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      postId: resultado.dados.postId ?? null,
      status: resultado.dados.status ?? null,
      permalink: resultado.dados.permalink ?? null,
      cards: resultado.dados.cards ?? null,
      agendadoPara: agendar || null,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
