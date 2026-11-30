-- Publicação via Zernio.
--
-- A CONTENTX gera o carrossel; a Zernio publica no Instagram. Três tabelas:
--
-- 1. `contas_sociais` — a conta de rede conectada de cada usuário. Guarda o
--    `profile_id` da Zernio (um profile por usuário, criado com `externalId` = id
--    do usuário) e o `account_id` que entra nos posts.
-- 2. `posts_sociais` — o que foi enviado, com o id do post na Zernio e o link
--    final. Serve para o webhook atualizar status sem adivinhar.
-- 3. `webhook_eventos` — dedupe. A entrega é at-least-once; inserir o id do
--    evento com chave primária é o que impede processar duas vezes.
--
-- O acesso do usuário é só leitura do que é dele; escrita vem do servidor
-- (`service_role`) porque chave de API e status de publicação não são do cliente.

create table if not exists public.contas_sociais (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  plataforma      text not null default 'instagram',
  -- Profile da Zernio: um por usuário. `externalId` no provedor = user_id.
  zernio_profile_id text,
  -- Conta conectada (o `accountId` dos posts).
  zernio_account_id text,
  username        text,
  status          text not null default 'pendente',
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  unique (user_id, plataforma)
);

alter table public.contas_sociais enable row level security;

drop policy if exists contas_sociais_leitura_dono on public.contas_sociais;
create policy contas_sociais_leitura_dono on public.contas_sociais
  for select using (auth.uid() = user_id);

revoke all on public.contas_sociais from anon;
grant select on public.contas_sociais to authenticated;
grant select, insert, update, delete on public.contas_sociais to service_role;

create table if not exists public.posts_sociais (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  projeto_id      uuid,
  zernio_post_id  text,
  plataforma      text not null default 'instagram',
  status          text not null default 'enviando',
  permalink       text,
  erro            text,
  agendado_para   timestamptz,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now()
);

create index if not exists posts_sociais_user_idx on public.posts_sociais (user_id, criado_em desc);
create unique index if not exists posts_sociais_zernio_uidx
  on public.posts_sociais (zernio_post_id) where zernio_post_id is not null;

alter table public.posts_sociais enable row level security;

drop policy if exists posts_sociais_leitura_dono on public.posts_sociais;
create policy posts_sociais_leitura_dono on public.posts_sociais
  for select using (auth.uid() = user_id);

revoke all on public.posts_sociais from anon;
grant select on public.posts_sociais to authenticated;
grant select, insert, update, delete on public.posts_sociais to service_role;

create table if not exists public.webhook_eventos (
  -- id do evento na Zernio (X-Zernio-Event-Id). PK = dedupe atômico.
  id          text primary key,
  evento      text,
  recebido_em timestamptz not null default now(),
  payload     jsonb
);

alter table public.webhook_eventos enable row level security;
revoke all on public.webhook_eventos from anon;
revoke all on public.webhook_eventos from authenticated;
grant select, insert, update, delete on public.webhook_eventos to service_role;
