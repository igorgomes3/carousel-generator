-- Capa automática no post diário.
--
-- Publicar card de cor sólida no feed é pior que não publicar: o piloto gerava só
-- texto e o card saía chapado. Agora o job gera UMA capa por dia (reaproveitada em
-- todos os cards, como o botão "repetir capa" do estúdio) e o usuário pode
-- desligar se não quiser custo de imagem.
alter table public.perfis_automacao
  add column if not exists gerar_capa_automaticamente boolean not null default true;

grant update (gerar_capa_automaticamente) on public.perfis_automacao to authenticated;
