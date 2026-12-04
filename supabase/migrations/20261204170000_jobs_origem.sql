-- Separa o job do dia do job de teste.
--
-- O botão "Testar agora" precisa rodar o mesmo caminho sem colidir com o post
-- automático do dia (índice único por usuário+data). A origem distingue os dois.
alter table public.autopilot_jobs
  add column if not exists origem text not null default 'autopilot';

alter table public.autopilot_jobs drop constraint if exists autopilot_jobs_user_id_data_referencia_key;
create unique index if not exists autopilot_jobs_user_dia_origem_uidx
  on public.autopilot_jobs (user_id, data_referencia, origem);
