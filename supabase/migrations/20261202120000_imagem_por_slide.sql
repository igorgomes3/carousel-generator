-- Automação diária: capa única ou uma imagem por card.
--
-- O job nasceu gerando só a capa (reaproveitada em todos os cards) por custo. O
-- cliente pediu a opção de gerar uma imagem por slide; a escolha fica no perfil e
-- o custo é explícito na tela (n imagens por dia).
alter table public.perfis_automacao
  add column if not exists imagens_por_slide boolean not null default false;

grant update (imagens_por_slide) on public.perfis_automacao to authenticated;
