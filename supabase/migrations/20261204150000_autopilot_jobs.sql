-- Job do post diário em etapas.
--
-- Antes era uma chamada só (pauta → texto → 6 imagens → publicação). Qualquer
-- falha perdia o dia inteiro, sem ponto de retomada. Agora cada etapa tem estado
-- persistido e pode ser repetida sozinha — pelo app ou por um workflow do n8n.
create table if not exists public.autopilot_jobs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  data_referencia date not null,
  etapa          text not null default 'pauta',
  estado         text not null default 'pendente',
  tema           text,
  gancho         text,
  slides         jsonb,
  legenda        text,
  hashtags       jsonb,
  projeto_id     uuid,
  imagens_feitas int not null default 0,
  tentativas     int not null default 0,
  erro           text,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (user_id, data_referencia)
);

alter table public.autopilot_jobs enable row level security;
revoke all on public.autopilot_jobs from anon;
revoke all on public.autopilot_jobs from authenticated;
grant select, insert, update, delete on public.autopilot_jobs to service_role;
