# TelaLivre — Onde eu parei (addon)

Addon para Stremio/Nuvio: catálogo "Continuar assistindo" sincronizado entre
aparelhos. Cada usuário escolhe uma chave pessoal; a mesma chave em todos os
aparelhos mostra a mesma lista. Sem conta, sem senha, sem conteúdo — só o
progresso que o próprio usuário envia.

## O que já funciona (testado em 2026-12-31)
- `manifest.json` válido, com catálogos de filmes e séries
- Registrar progresso (filme e episódio, com temporada/episódio)
- Catálogo mostra percentual assistido; série mostra T:E
- Terminou de assistir (95%+) sai da lista sozinho
- Chaves diferentes não veem a lista uma da outra
- Página de configuração gera o link de instalação
- 12 testes automatizados passando: `node test/test.mjs`

## Como testar local
```
node test/test.mjs
```
Para servir local, qualquer servidor que rode o fetch handler de
`src/worker.js` serve; o caminho oficial é a Cloudflare Workers abaixo.

## Como publicar grátis (Cloudflare Workers)
1. `npx wrangler login`
2. `npx wrangler kv namespace create PROGRESSO` e cole o id no `wrangler.toml`
   (descomente o bloco kv_namespaces) — sem KV, a lista vive só na memória
   e some quando o Worker reinicia.
3. `npx wrangler deploy`
4. Abra `https://telalivre-onde-parei.SEU-SUBDOMINIO.workers.dev/configure`,
   escolha sua chave e cole o link gerado no Stremio/Nuvio.

## Rotas
- `GET /{chave}/manifest.json` — manifest do addon
- `GET /{chave}/catalog/{movie|series}/{id}.json` — catálogo continuar assistindo
- `POST /{chave}/progresso` — registra progresso
  `{id, type, name, poster?, year?, season?, episode?, positionSec, durationSec}`
- `GET /{chave}/progresso` — lista bruta para sincronizar
- `GET /configure` — página de configuração

## O que ainda falta (próximos passos)
- O Stremio/Nuvio não avisa o addon automaticamente quando você pausa um
  vídeo; hoje quem alimenta o progresso é uma chamada POST. Para a experiência
  completa, o TelaLivre (app) envia o progresso sozinho ao pausar/sair.
- Importar histórico do Trakt/Simkl (conta do próprio usuário).
- Trocar a chave pessoal por login de verdade quando houver usuários reais.
