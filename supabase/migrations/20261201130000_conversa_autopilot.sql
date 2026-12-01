-- Histórico da conversa do piloto automático.
--
-- A tela "Conte do seu negócio" guardava as mensagens só no estado do React: ao
-- recarregar, sumiam, e parecia que a entrevista nunca tinha acontecido. Agora a
-- conversa mora no perfil, como o briefing.
alter table public.perfis_automacao
  add column if not exists conversa jsonb not null default '[]'::jsonb;

grant update (conversa) on public.perfis_automacao to authenticated;
