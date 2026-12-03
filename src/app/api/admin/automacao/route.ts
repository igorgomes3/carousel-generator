/**
 * `GET|PATCH /api/admin/automacao` — liberar o piloto automático por usuário.
 *
 * `liberado` é o freio de custo do produto: sem ele, o job diário gasta LLM e
 * imagem no perfil de qualquer pessoa que se cadastre. Ele fica fora do grant de
 * UPDATE do usuário (só administrador liga) — mas faltava o caminho para o
 * administrador ligar: a tela mandava "peça a um administrador" e não existia
 * onde fazer. É o que esta rota resolve.
 *
 * `PATCH` aceita `{ userId, liberado }` (booleano) e registra quem liberou.
 */
import { NextRequest, NextResponse } from "next/server";

import { ehAdmin } from "@/lib/auth/admin";
import { comoServico, exigirSessao, urlSupabase } from "@/lib/auth/supabase-servidor";

export const dynamic = "force-dynamic";

interface LinhaPerfil {
  user_id: string;
  ativo: boolean;
  liberado: boolean;
  posts_sem_abrir: number | null;
  ultimo_status: string | null;
  ultima_execucao_em: string | null;
  hora_publicacao: string | null;
  publicar_automaticamente: boolean | null;
}

interface UsuarioAuth {
  id: string;
  email?: string | null;
}

async function exigirAdmin(request: NextRequest) {
  const portao = await exigirSessao(request);
  if (!portao.ok) return { ok: false as const, resposta: portao.resposta };
  if (!ehAdmin(portao.sessao.usuario.email)) {
    return {
      ok: false as const,
      resposta: NextResponse.json({ erro: "Apenas o administrador acessa esta área." }, { status: 403 }),
    };
  }
  return { ok: true as const, sessao: portao.sessao };
}

/**
 * E-mails dos usuários. A API de admin do GoTrue vive em `/auth/v1`, fora do
 * prefixo `/rest/v1` que `comoServico` usa — por isso a chamada direta.
 */
async function emailsPorId(): Promise<Map<string, string>> {
  const chave = process.env.CARROSSEL_SUPABASE_SERVICE_ROLE_KEY?.trim();
  const mapa = new Map<string, string>();
  if (!chave) return mapa;
  try {
    const res = await fetch(`${urlSupabase()}/auth/v1/admin/users?per_page=200`, {
      headers: { apikey: chave, Authorization: `Bearer ${chave}` },
      cache: "no-store",
    });
    if (!res.ok) return mapa;
    const dados = (await res.json()) as { users?: UsuarioAuth[] };
    for (const u of dados.users ?? []) {
      if (u?.id) mapa.set(u.id, u.email ?? "(sem e-mail)");
    }
  } catch {
    /* sem e-mails a lista ainda serve, só mostra "(conta removida)" */
  }
  return mapa;
}

export async function GET(request: NextRequest) {
  const portao = await exigirAdmin(request);
  if (!portao.ok) return portao.resposta;

  const { ok, dados, erro } = await comoServico<LinhaPerfil[]>(
    "perfis_automacao?select=user_id,ativo,liberado,posts_sem_abrir,ultimo_status,ultima_execucao_em,hora_publicacao,publicar_automaticamente&order=atualizado_em.desc&limit=200",
  );
  if (!ok) return NextResponse.json({ erro: erro ?? "Falha ao ler os perfis." }, { status: 502 });

  const emails = await emailsPorId();
  return NextResponse.json(
    {
      perfis: (dados ?? []).map((p) => ({
        userId: p.user_id,
        email: emails.get(p.user_id) ?? "(conta removida)",
        ativo: Boolean(p.ativo),
        liberado: Boolean(p.liberado),
        postsSemAbrir: Number(p.posts_sem_abrir ?? 0),
        status: p.ultimo_status,
        ultimaExecucaoEm: p.ultima_execucao_em,
        horaPublicacao: p.hora_publicacao,
        publicarAutomaticamente: Boolean(p.publicar_automaticamente),
      })),
    },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function PATCH(request: NextRequest) {
  const portao = await exigirAdmin(request);
  if (!portao.ok) return portao.resposta;

  const corpo = (await request.json().catch(() => null)) as
    | { userId?: string; liberado?: unknown }
    | null;

  const userId = typeof corpo?.userId === "string" ? corpo.userId : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(userId)) {
    return NextResponse.json({ erro: "Usuário inválido." }, { status: 400 });
  }
  if (typeof corpo?.liberado !== "boolean") {
    return NextResponse.json({ erro: "Informe liberado: true ou false." }, { status: 400 });
  }

  const liberado = corpo.liberado;
  const { ok, erro } = await comoServico<null>(`perfis_automacao?user_id=eq.${userId}`, {
    method: "PATCH",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({
      liberado,
      // Liberar não liga o piloto sozinho: quem liga é o usuário. Revogar, sim,
      // desliga — ninguém deve continuar gerando custo depois de perder a licença.
      ...(liberado ? {} : { ativo: false }),
      atualizado_em: new Date().toISOString(),
      ultimo_erro: null,
    }),
  });

  if (!ok) return NextResponse.json({ erro: erro ?? "Falha ao gravar." }, { status: 502 });

  console.log("[admin/automacao] liberado=", liberado, "user=", userId, "por=", portao.sessao.usuario.email);
  return NextResponse.json({ ok: true, userId, liberado }, { headers: { "cache-control": "no-store" } });
}
