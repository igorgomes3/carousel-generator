/**
 * Persistência da publicação social.
 *
 * `contas_sociais` guarda a conexão do usuário; `posts_sociais` o que foi enviado.
 * Leitura pelo dono (RLS), escrita pelo servidor (`service_role`) — status de
 * publicação não é campo que o cliente deva poder forjar.
 */
import type { Sessao } from "@/lib/auth/supabase-servidor";
import { comoServico, comoUsuario } from "@/lib/auth/supabase-servidor";

export interface ContaSocial {
  id: string;
  plataforma: string;
  profileId: string | null;
  accountId: string | null;
  username: string | null;
  status: string;
}

interface LinhaConta {
  id: string;
  plataforma: string;
  zernio_profile_id: string | null;
  zernio_account_id: string | null;
  username: string | null;
  status: string;
}

const CAMPOS = "id,plataforma,zernio_profile_id,zernio_account_id,username,status";

function daLinha(l: LinhaConta): ContaSocial {
  return {
    id: l.id,
    plataforma: l.plataforma,
    profileId: l.zernio_profile_id,
    accountId: l.zernio_account_id,
    username: l.username,
    status: l.status,
  };
}

export async function lerContaDoUsuario(sessao: Sessao): Promise<ContaSocial | null> {
  const { ok, dados } = await comoUsuario<LinhaConta[]>(
    sessao,
    `contas_sociais?select=${CAMPOS}&user_id=eq.${sessao.usuario.id}&plataforma=eq.instagram&limit=1`,
  );
  if (!ok || !dados || dados.length === 0) return null;
  return daLinha(dados[0]);
}

export async function salvarPerfilDoUsuario(
  userId: string,
  profileId: string,
): Promise<{ ok: boolean; erro?: string }> {
  const { ok, erro } = await comoServico<null>("contas_sociais", {
    method: "POST",
    headers: { prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      user_id: userId,
      plataforma: "instagram",
      zernio_profile_id: profileId,
      status: "perfil_criado",
      atualizado_em: new Date().toISOString(),
    }),
  });
  return ok ? { ok: true } : { ok: false, erro: erro ?? "não foi possível guardar o perfil" };
}

export async function marcarContaConectada(
  userId: string,
  accountId: string,
  username: string | null,
): Promise<void> {
  await comoServico<null>(
    `contas_sociais?user_id=eq.${userId}&plataforma=eq.instagram`,
    {
      method: "PATCH",
      headers: { prefer: "return=minimal" },
      body: JSON.stringify({
        zernio_account_id: accountId,
        username,
        status: "conectado",
        atualizado_em: new Date().toISOString(),
      }),
    },
  );
}

/** Marca a conta como desconectada e limpa o accountId (o profile permanece). */
export async function limparContaDoUsuario(userId: string): Promise<void> {
  await comoServico<null>(`contas_sociais?user_id=eq.${userId}&plataforma=eq.instagram`, {
    method: "PATCH",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({
      zernio_account_id: null,
      username: null,
      status: "desconectado",
      atualizado_em: new Date().toISOString(),
    }),
  });
}

export async function registrarPostSocial(dados: {
  userId: string;
  projetoId: string | null;
  zernioPostId: string | null;
  status: string;
  permalink?: string | null;
  agendadoPara?: string | null;
}): Promise<void> {
  await comoServico<null>("posts_sociais", {
    method: "POST",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({
      user_id: dados.userId,
      projeto_id: dados.projetoId,
      zernio_post_id: dados.zernioPostId,
      plataforma: "instagram",
      status: dados.status,
      permalink: dados.permalink ?? null,
      agendado_para: dados.agendadoPara ?? null,
    }),
  });
}

/** Atualiza pelo id do post na Zernio (usado pelo webhook). */
export async function atualizarPorPostZernio(
  zernioPostId: string,
  campos: { status?: string; permalink?: string | null; erro?: string | null },
): Promise<void> {
  await comoServico<null>(`posts_sociais?zernio_post_id=eq.${encodeURIComponent(zernioPostId)}`, {
    method: "PATCH",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({ ...campos, atualizado_em: new Date().toISOString() }),
  });
}

/**
 * Dedupe de webhook: insere o id do evento; se já existe, o insert falha e quem
 * chama deve ignorar o evento (entrega é at-least-once).
 */
export async function registrarEvento(
  id: string,
  evento: string,
  payload: unknown,
): Promise<{ novo: boolean }> {
  const { ok } = await comoServico<null>("webhook_eventos", {
    method: "POST",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({ id, evento, payload }),
  });
  return { novo: ok };
}
