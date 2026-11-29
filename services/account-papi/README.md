# account-papi (porta 3004)

Process API da conta: as regras de negócio do provisionamento (ACC-01), do perfil, das preferências e da
eliminação. Serviço interno: só a EAPI a chama, sempre com `X-Internal-Api-Key`. Não tem base de dados:
a conta vive em `dw_principal`, mas quem lá chega é a User SAPI. Mais tarde, vai ser o único serviço a
falar com a Management API do Auth0 (`DELETE /me`).

Contrato: [contracts/account-papi.yaml](../../contracts/account-papi.yaml) (2.0.1).

- Base: `http://localhost:3004/api/v1` (no compose, a porta só fica em `127.0.0.1`)
- Endpoints (SCRUM-106): `POST /accounts` (ACC-01) e `GET /accounts/{idUtilizador}` (ACC-04, PER-07)
- Health checks: `GET /health/live` e `GET /health`. Nenhum verifica a User SAPI: cada serviço verifica só o
  que é seu, para uma falha da User SAPI não tirar todas as réplicas da Account PAPI do load balancer.

## POST /accounts: obter ou criar a conta (idempotente)

```
1. User SAPI GET /users?authSub=   encontra → 200
2. User SAPI POST /users           cria     → 201
3. (409) GET /users?authSub=       encontra → 200  (outro pedido do mesmo login criou a conta entretanto)
                                   não      → 409 EMAIL_JA_REGISTADO (o email é de outra conta)
```

Se a User SAPI não responder em 5 s, ou responder fora do seu contrato, a resposta é 503
`SERVICO_INDISPONIVEL`, com o detalhe só no log.

## Código

| Ficheiro | O quê |
| --- | --- |
| `src/server.js` | Arranque: configuração, cliente da User SAPI, porta e encerramento limpo |
| `src/config.js` | Variáveis de ambiente (`INTERNAL_API_KEY`, `USER_SAPI_URL`, `PORT`, `LOG_LEVEL`) |
| `src/app.js` | Express: correlationId, logs, health, chave interna, rotas, erros |
| `src/rotas/contas.js` | As rotas do contrato: validam, chamam as regras e escolhem o código de estado |
| `src/validacao.js` | `ContaResolver` e `idUtilizador` (422 `VALIDACAO` com todos os `campos`) |
| `src/contas.js` | As regras: «é um primeiro login?», o 409 resolvido por nova consulta, `UtilizadorRegisto` → `Conta` |
| `src/userSapi.js` | O único ficheiro que conhece os caminhos e os estados da User SAPI (usa o `criarClienteInterno` do `@garms/common`) |

## Correr

```powershell
# na raiz do repositório
docker compose --env-file .env -f deploy/docker-compose.yml up -d --build account-papi   # levanta também a User SAPI e o MySQL
npm test -w @garms/account-papi                                                          # unitários
npm run dev -w @garms/account-papi                                                       # sem Docker (lê o .env da raiz)
```

Testes de integração (pytest, com a User SAPI e o MySQL reais): ver [tests/README.md](../../tests/README.md).
