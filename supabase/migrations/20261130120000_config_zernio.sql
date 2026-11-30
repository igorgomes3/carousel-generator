-- Chave e segredo da Zernio, editáveis pelo painel do administrador.
--
-- Por que existe: até aqui as duas credenciais viviam em `ZERNIO_API_KEY` /
-- `ZERNIO_WEBHOOK_SECRET` no `.env.local`, e trocar (ou rotacionar depois de um
-- vazamento) exigia shell e restart. O dono do produto precisa fazer isso pela
-- interface, como já faz com as chaves de IA em `config_ia`.
--
-- Mesmo desenho de `config_ia`: linha única, RLS ligada e **nenhuma policy** —
-- `anon` e `authenticated` não leem nem escrevem; só o `service_role` (o
-- servidor) toca. O valor devolvido à tela é sempre mascarado.
--
-- O ambiente continua valendo como herança: `lib/zernio/config.ts` resolve
-- banco → `.env`, então nada que já estava ligado deixa de funcionar.

create table if not exists public.config_zernio (
  id             boolean primary key default true,
  -- `Bearer` da API da Zernio (workspace). Nunca vai ao navegador.
  api_key        text,
  -- HMAC-SHA256 do corpo cru dos webhooks (`X-Zernio-Signature`).
  webhook_secret text,
  atualizado_por text,
  atualizado_em  timestamptz not null default now(),
  constraint config_zernio_linha_unica check (id)
);

alter table public.config_zernio enable row level security;

revoke all on public.config_zernio from anon;
revoke all on public.config_zernio from authenticated;

-- `service_role` em tabela nova só nasce com REFERENCES/TRIGGER/TRUNCATE:
-- sem o grant explícito o painel salva e o servidor não lê (42501 silencioso).
grant select, insert, update, delete on public.config_zernio to service_role;
