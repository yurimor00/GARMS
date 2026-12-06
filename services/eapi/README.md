# eapi (porta 3000)

Experience API: única porta pública. Valida o access token do Auth0, rate limiting (Redis), agregação, WebSocket em /ws e webhooks de alertas.

- Base: `http://localhost:3000/api/v1`
- Contrato: [contracts/openapi.yaml](../../contracts/openapi.yaml) (2.0.3)

## Estado

Arranque, ligações ao Redis e ao RabbitMQ, health checks, logs, `correlationId`, erros no formato `Erro`,
a **autenticação de todo o `/api/v1`** (token do Auth0 e ACC-01), **`GET /me`** (SCRUM-107), e as **peças e o catálogo**
(SCRUM-122): `GET /catalog` e as seis rotas de `/pieces`.
Ainda **não** tem o rate limiting, o `POST /photos` (ADD-01, à espera das fotos no Supabase, SCRUM-120) nem as outras rotas
(`/outfits`, `/today`, …).

## `GET /api/v1/me` (ACC-01, ACC-04)

O primeiro pedido da app depois do login ([src/rotas/me.js](src/rotas/me.js)). Quando a rota corre, a autenticação já
resolveu o `req.idUtilizador`. A rota agrega, **em paralelo**:

| Chamada | Para quê | Se falhar |
| --- | --- | --- |
| Account PAPI `GET /accounts/{idUtilizador}` | A conta (nome, email, foto, `dataCriado`) | 503: sem a conta não há `/me`. Se responder 404 (a conta foi eliminada), apaga a chave do Redis e responde 401 |
| Wardrobe PAPI `GET /summary` (`X-User-Id`, 2 s) | Os contadores `pecas`, `conjuntos` e `usos` | 200 com `contadores: null` e um `warn` no log com a causa (regra 7) |

**Enquanto a Wardrobe PAPI não existir:** o `/me` responde sempre `contadores: null` e demora mais cerca de 2 s, porque o
pedido a `wardrobe-papi` só desiste no tempo limite. Desaparece quando a Wardrobe PAPI entrar no compose e no cluster.

**Frontend:** `contadores` pode vir a `null`. As páginas que os mostram (Hoje, SCRUM-115; Perfil, SCRUM-116) mostram «—»,
nunca 0 (ver o `Contador` em [frontend/src/paginas/Hoje/Hoje.jsx](../../frontend/src/paginas/Hoje/Hoje.jsx)).

## Peças e catálogo (SCRUM-122)

| Rota | Código | Para onde vai | Respostas |
| --- | --- | --- | --- |
| `GET /catalog` | WDB-02 | Wardrobe SAPI `GET /catalog` (leitura direta, regra 2), com **1 h de cache em memória** | 200, 503 |
| `GET /pieces` | WDB-01 | Wardrobe PAPI `GET /pieces` (só os filtros do contrato) | 200 com `X-Total-Count`, 422, 503 |
| `POST /pieces` | ADD-02 | Wardrobe PAPI `POST /pieces` | 201 com `Location`, 404 `FOTO_INVALIDA`, 422, 503 |
| `GET /pieces/{idPeca}` | WDB-03 | Wardrobe PAPI `GET /pieces/{idPeca}` (já traz os `usos`) | 200, 404, 503 |
| `PATCH /pieces/{idPeca}` | WDB-04 | Wardrobe PAPI `PATCH /pieces/{idPeca}` | 200, 404, 422, 503 |
| `DELETE /pieces/{idPeca}` | WDB-06 | Wardrobe PAPI `DELETE /pieces/{idPeca}` | 204, 404, 503 |
| `PUT /pieces/{idPeca}/favourite` | WDB-05 | Wardrobe PAPI `PUT /pieces/{idPeca}/favourite` | 200, 404, 422, 503 |

- **A EAPI não tem regras das peças:** valida o token, envia o utilizador em `X-User-Id` e devolve a resposta. Os filtros e
  os corpos são validados pela Wardrobe PAPI.
- **Erros da Wardrobe PAPI:** os 404 (`NAO_ENCONTRADO`, `FOTO_INVALIDA`) e os 422 (`VALIDACAO`, com `campos`) chegam à app
  sem mudanças. Qualquer outro estado (401 da chave interna, 5xx, corpo estranho) é 503, com a causa no log.
- **`idPeca` que não é um inteiro positivo:** 404 sem chamar a Wardrobe PAPI (o mesmo 404 de uma peça que não existe).
- **Tempo limite:** 5 s nas peças (2 s só nos contadores do `/me`).
- **Cache do catálogo:** pedidos ao mesmo tempo fazem um só pedido à Wardrobe SAPI; uma falha não fica guardada; se a
  Wardrobe SAPI falhar depois de a cópia expirar, devolve a cópia antiga (com um `warn` no log) em vez de 503.

## Autenticação (`/api/v1`)

Cada pedido passa por dois middlewares, por esta ordem:

1. **`validarToken`** ([src/auth.js](src/auth.js)): valida o access token com `express-oauth2-jwt-bearer`.
   Só RS256, chaves do JWKS de `https://<AUTH0_DOMAIN>/.well-known/jwks.json`, `iss` = `https://<AUTH0_DOMAIN>/`
   e `aud` = `AUTH0_AUDIENCE`.
   - **Sem token ou com um token inválido:** 401 `NAO_AUTENTICADO`, com o cabeçalho `WWW-Authenticate`.
     Também numa rota que não existe, para não se revelar o que existe.
   - **Token expirado:** a mensagem é «Sessão expirada.».
   - **JWKS do Auth0 inacessível:** 503 `SERVICO_INDISPONIVEL`, para a app tentar outra vez em vez de voltar ao login.
2. **`resolverUtilizador`** ([src/utilizador.js](src/utilizador.js), **ACC-01**): converte o `sub` no `idUtilizador`.
   - **Cache:** procura `eapi:utilizador:<sub>` no Redis (TTL de 6 h).
   - **Primeiro pedido de uma conta:** chama `POST /accounts` da Account PAPI com `authSub`, `nome` e `email` das claims
     `https://garms/*`, e guarda o resultado na cache. Se o token não tiver nome, usa a parte do email antes do `@`.
   - **Redis em baixo:** a EAPI continua a funcionar, só perde a cache.
   - **Erros:** 409 `EMAIL_JA_REGISTADO` (o email já pertence a outra conta); 503 se a Account PAPI falhar;
     401 se o token não tiver a claim de email (falta a Action post-login).
   - **Depois:** `req.idUtilizador` fica disponível para as rotas, que o enviam às PAPIs em `X-User-Id`.

Os health checks ficam fora do `/api/v1` e não pedem token. A validação nunca se desliga: os testes unitários usam
um JWKS local ([test/auth.helpers.js](test/auth.helpers.js)) e os de API um token real de um utilizador de teste.

## Correr

| Como | Comando (na raiz) | Redis e RabbitMQ |
| --- | --- | --- |
| No Windows, a desenvolver | `npm run dev:eapi` (reinicia a cada alteração) | `REDIS_URL` e `RABBITMQ_URL` do `.env` (localhost) |
| No Docker | `docker compose --env-file .env -f deploy/docker-compose.yml up -d --build eapi` | Hosts `redis` e `rabbitmq` do compose |

No Docker a porta fica em `127.0.0.1:3000` (`EAPI_PORT` no `.env` muda a porta publicada no PC). Logs: `docker logs -f garms-eapi`.

## Variáveis de ambiente

| Variável | Obrigatória | Para quê |
| --- | --- | --- |
| `REDIS_URL` | Sim | Cache partilhada (rate limiting, `sub` → `idUtilizador`, catálogo) |
| `RABBITMQ_URL` | Sim | Eventos (`recommendation.ready`, `weather.alert` para o WebSocket) |
| `AUTH0_DOMAIN` | Sim | Domínio do login (`login.garms.pt`). O issuer dos tokens é `https://<AUTH0_DOMAIN>/` |
| `AUTH0_AUDIENCE` | Sim | Identificador da API «GARMS EAPI» no Auth0 (`https://garms.pt/api`) |
| `ACCOUNT_PAPI_URL` | Sim | Account PAPI, para o ACC-01 e o `GET /me` (`http://account-papi:3004/api/v1` no compose e no cluster) |
| `WARDROBE_PAPI_URL` | Sim | Wardrobe PAPI: contadores do `GET /me` e peças (`http://wardrobe-papi:3006/api/v1`) |
| `WARDROBE_SAPI_URL` | Sim | Wardrobe SAPI, só para o `GET /catalog` (`http://wardrobe-sapi:3002/api/v1`) |
| `INTERNAL_API_KEY` | Sim | Chave enviada em `X-Internal-Api-Key` aos serviços internos (segredo) |
| `PORT` | Não (3000) | Porta onde a EAPI escuta. **Não** usar `EAPI_PORT`: o Kubernetes injeta essa variável (`tcp://IP:porta`) para o Service `eapi` |
| `LOG_LEVEL` | Não (`info`) | `error`, `warn`, `info` ou `debug` |
| `TRUST_PROXY` | Não | Número de proxies à frente (1 no cluster, atrás do Traefik); vazio em local |

Se faltar uma obrigatória, a EAPI não arranca e diz qual é.

## Health checks (fora do `/api/v1`, sem Ingress)

| Rota | Probe do Kubernetes | Responde |
| --- | --- | --- |
| `GET /health/live` | `livenessProbe` | 200 enquanto o processo estiver vivo (não verifica dependências) |
| `GET /health` | `readinessProbe` | 200 com `dependencias: { redis: ok, rabbitmq: ok }`; 503 se alguma falhar |

Se o Redis ou o RabbitMQ caírem, a EAPI continua a correr, o `/health` passa a 503 e as ligações
voltam sozinhas. No `SIGTERM` (Docker, Kubernetes) acaba os pedidos em curso e fecha as ligações.

## Estrutura

```
src/
  server.js   arranque: config, ligações, listen, encerramento limpo (sem testes unitários: coberto pelos testes de API)
  app.js      monta o Express (middlewares, rotas, erros); recebe as dependências, por isso é testável
  config.js   lê e valida as variáveis de ambiente
  auth.js     validação do access token do Auth0
  utilizador.js  ACC-01: sub → idUtilizador (cache no Redis + Account PAPI)
  accountPapi.js cliente da Account PAPI (POST /accounts, GET /accounts/{id})
  wardrobePapi.js cliente da Wardrobe PAPI (GET /summary com 2 s; peças com 5 s)
  wardrobeSapi.js cliente da Wardrobe SAPI (GET /catalog)
  catalogo.js    cache do catálogo em memória (1 h)
  rotas/me.js    GET /me: agrega a conta e os contadores
  rotas/pecas.js     WDB-01, WDB-03 a WDB-06, ADD-02
  rotas/catalogo.js  WDB-02
test/         Vitest + supertest (auth.helpers.js: chaves e JWKS de teste)
Dockerfile    build a partir da raiz do repositório
```

Os clientes das PAPIs usam o `criarClienteInterno` (chave interna, `correlationId`, `X-User-Id`, tempo limite, 503).
O que é comum a todos os serviços (logs, erros, `correlationId`, health checks, RabbitMQ, cliente interno) vem de
[`@garms/common`](../../packages/common/).
