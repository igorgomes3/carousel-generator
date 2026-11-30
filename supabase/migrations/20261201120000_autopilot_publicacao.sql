-- Autopilot publicando de verdade: duas colunas no perfil.
--
-- Até aqui o job diário parava no carrossel de TEXTO (slides + legenda +
-- hashtags) e a pessoa publicava à mão. Agora o perfil pode pedir publicação
-- automática, e o job usa a Zernio para postar no Instagram.
--
-- `publicar_automaticamente` nasce FALSE de propósito: publicar sem ninguém olhar
-- em perfil real é ação de risco, então é opt-in explícito do usuário.
--
-- `hora_publicacao` é "HH:MM" em America/Sao_Paulo (texto, validado na aplicação):
-- o post do dia é AGENDADO para essa hora; se a hora já passou quando o job roda,
-- publica na hora.

alter table public.perfis_automacao
  add column if not exists publicar_automaticamente boolean not null default false;
alter table public.perfis_automacao
  add column if not exists hora_publicacao text not null default '09:00';

-- O grant de UPDATE é por coluna (para `liberado` ficar fora), então as colunas
-- novas precisam ser incluídas explicitamente.
grant update (publicar_automaticamente, hora_publicacao)
  on public.perfis_automacao to authenticated;
