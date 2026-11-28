# user-sapi (porta 3001)

System API de utilizadores e preferências (schema `dw_principal`). Serviço interno: só a Account PAPI a chama,
sempre com `X-Internal-Api-Key`. Contrato: [contracts/user-sapi.yaml](../../contracts/user-sapi.yaml) (2.0.1).

- Base: `http://localhost:3001/api/v1` (no compose, a porta só fica em `127.0.0.1`)
- Endpoints (SCRUM-105): `GET /users?authSub=`, `POST /users`, `GET /users/{idUtilizador}`
- Health checks: `GET /health/live` (vivo) e `GET /health` (com `SELECT 1` ao MySQL)

## Código

| Ficheiro | O quê |
| --- | --- |
| `src/server.js` | Arranque: configuração, pool do MySQL, porta e encerramento limpo |
| `src/config.js` | Variáveis de ambiente (`INTERNAL_API_KEY`, `MYSQL_*`, `PORT`, `LOG_LEVEL`) |
| `src/app.js` | Express: correlationId, logs, health, chave interna, rotas, erros |
| `src/rotas/utilizadores.js` | As rotas do contrato |
| `src/validacao.js` | Validação dos pedidos (422 `VALIDACAO` com todos os `campos`) |
| `src/utilizadores.js` | O único ficheiro com SQL (prepared statements, transação no `criar`) |

## Correr

```powershell
# na raiz do repositório
docker compose --env-file .env -f deploy/docker-compose.yml up -d --build user-sapi   # levanta também o MySQL
npm test -w @garms/user-sapi                                                          # unitários
```

Testes de integração (pytest, com o MySQL real): ver [tests/README.md](../../tests/README.md).
