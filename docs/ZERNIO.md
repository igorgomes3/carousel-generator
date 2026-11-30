# Publicação no Instagram via Zernio

A CONTENTX gera o carrossel; a Zernio publica. Esta é a integração que transforma
"baixar PNG e postar na mão" em "publicar daqui".

## Ligar

**Pelo painel, como as chaves de IA.** `/admin` (só para quem está em
`CARROSSEL_ADMINS`) → bloco **“Publicação no Instagram (Zernio)”**: chave da API,
segredo do webhook e a URL que precisa estar cadastrada no provider. Salvar não
publica nada nem faz chamada paga; o botão **Testar conexão** é que fala com a
Zernio (`GET /v1/accounts`) e mostra status, latência e quantas contas existem.

Ordem de resolução: tabela `config_zernio` (painel) → ambiente (`.env.local`).
O `.env` continua valendo como herança, então nada que já estava configurado
deixou de funcionar; apagar pelo painel (`__apagar__` na API) volta para o
ambiente.

```
ZERNIO_API_KEY=…         # fallback; o valor do painel tem prioridade
ZERNIO_WEBHOOK_SECRET=…  # idem
```

Sem chave o produto continua igual: o bloco “Publicar no Instagram” não aparece
e as rotas de publicação respondem `503 social_desligado`.

Webhook: criar em `POST /v1/webhooks/settings` (ou no dashboard) apontando para
`https://app.contentx.com.br/api/webhooks/zernio`, eventos `post.published`,
`post.failed`, `account.connected`, `account.disconnected`, com o mesmo `secret`
cadastrado no painel. A URL aparece na tela para copiar.

## Fluxo

1. **Conectar** — `POST /api/social/conectar` cria/recupera o profile da Zernio do
   usuário (`externalId` = id do usuário) e devolve `authUrl`. O navegador vai para
   o Instagram; a volta cai em `GET /api/social/callback`, que fecha o OAuth e
   grava `accountId`/`username` em `contas_sociais`.
2. **Publicar** — `POST /api/social/publicar` recebe as imagens em data URL
   (o PNG nasce no navegador), sobe cada uma por `/v1/media/upload-direct`, cria o
   carrossel com `POST /v1/posts` e registra em `posts_sociais`.
3. **Acompanhar** — `/api/webhooks/zernio` valida a assinatura HMAC, deduplica por
   `X-Zernio-Event-Id` (tabela `webhook_eventos`) e atualiza o status/permalink.

## Regras que vêm da plataforma

- Conta do Instagram precisa ser **Business ou Creator**.
- Carrossel: até **20 cards**, mesma proporção (o nosso card é 4:5), PNG/JPEG até
  8 MB por imagem.
- Acima de **25 posts/hora** por conta o post entra em fila (não falha); cap diário
  do Instagram é 100 por 24 h.
- Conteúdo idêntico não repete em 24 h (dedupe da Zernio): para repetir, mude
  legenda ou mídia.
- Mídia sobe por URL pública; `upload-direct` guarda por 7 dias e a URL não pode ser
  reutilizada em outro post.
- `DELETE /v1/posts/{id}`, `POST .../unpublish`, `POST .../retry` e `.../edit`
  existem: publicar não é irreversível.

## Tabelas

- `config_zernio` — chave da API e segredo do webhook (linha única, RLS sem
  policy, só `service_role`; a tela recebe máscara, nunca o valor).
- `contas_sociais` — conexão do usuário (RLS: dono lê; escrita só pelo servidor).
- `posts_sociais` — cada envio, com `zernio_post_id`, status e permalink.
- `webhook_eventos` — dedupe atômico por id de evento.

## Teste de fumaça (quando houver a chave)

1. `POST /api/social/conectar` e concluir o OAuth num Instagram Business.
2. Gerar um carrossel de 2 cards no estúdio e usar "Publicar agora".
3. Conferir `POST /v1/posts` 201 e o permalink na tela.
4. Disparar `POST /v1/webhooks/test` e verificar `webhook_eventos` + status no
   banco.
5. Repetir o mesmo publish duas vezes: a segunda deve ser bloqueada pela dedupe de
   conteúdo (24 h), não duplicar o post.

## Estado em 27/11/2026

- Chave e segredo configurados no servidor (`.env.local`, 600; cópia no cofre do projeto).
- Endpoint de webhook criado no provider: `https://app.contentx.com.br/api/webhooks/zernio`,
  eventos `post.published`, `post.failed`, `account.connected`, `account.disconnected`
  (id `6b0dc570f447c80769932d65`).
- Provas executadas: `GET /v1/accounts` 200; `POST /v1/media/upload-direct` 200 com URL
  pública; `POST /api/social/conectar` devolveu `authUrl` do Instagram; webhook assinado
  200, reenvio do mesmo id devolve `duplicado: true`, assinatura falsa 400.
- Pendente: concluir o OAuth de um Instagram Business/Creator (ação humana) e então
  publicar o primeiro carrossel de verdade.

### Segurança

A chave foi colada em conversa uma vez. Agora ela vive no banco (painel), não em
arquivo lido por shell, e trocar/rotacionar é `Admin → Publicação no Instagram →
Chave da API → Salvar → Testar conexão` — sem SSH. O `.env.local` continua com a
cópia antiga como herança; ao rotacionar em zernio.com/dashboard/api-keys, grave a
nova pelo painel e depois remova do `.env.local` e do cofre.

Prova automatizada (24 asserções, inclui o discriminador “lê do banco, não do
ambiente”): `node scripts/prova-zernio-admin.mjs`. Prints:
`scripts/capturas-zernio-admin.mjs` → `screenshots/30-11/`.
