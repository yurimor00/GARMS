# Testes

| Tipo | Onde | Ferramenta | Corre na CI |
| --- | --- | --- | --- |
| Unitários | `packages/*/test/`, `services/*/test/` | Vitest (+ supertest), cobertura v8 | Sim, em cada PR |
| API | `tests/api/` | pytest + Playwright (`APIRequestContext`), relatório `pytest-html` | Sim, em cada PR (contra a EAPI, a Account PAPI e a User SAPI no compose, com o MySQL real) |
| E2E | `tests/e2e/` | Playwright (`pytest-playwright`) no browser, fluxos dos episódios principais, login real pelo Auth0 | Ainda não (em local; ver «E2E») |

Nomes com o código do endpoint ou da US: `test_PER01_nome_demasiado_longo`. O comportamento comum da EAPI
(health checks, formato `Erro`, `correlationId`) usa o prefixo `test_EAPI_`; o da User SAPI, `test_USERSAPI_`; o da Account PAPI, `test_ACCPAPI_`.

## Unitários (na raiz do repositório)

```powershell
npm test                    # todos os workspaces
npm run test:coverage       # com cobertura: relatório HTML em packages/common/coverage/ e services/eapi/coverage/
npm test -w @garms/eapi     # só um serviço
```

## API (pytest)

Uma vez, criar o ambiente Python:

```powershell
python -m venv tests/.venv
tests/.venv/Scripts/pip install -r tests/requirements.txt
```

Com a EAPI a correr (`docker compose --env-file .env -f deploy/docker-compose.yml up -d eapi`, ou `npm run dev:eapi`):

```powershell
cd tests
.venv/Scripts/python -m pytest              # relatório em tests/reports/api.html
$env:EAPI_URL="http://localhost:3000"       # outro endereço, se for preciso
```

**O pytest não lê o `.env`.** Os testes que precisam de credenciais são saltados (`SKIPPED`) se as variáveis
não estiverem no terminal:

| Variáveis | Testes | Sem elas |
| --- | --- | --- |
| `INTERNAL_API_KEY` | User SAPI e Account PAPI (`api/test_user_sapi.py`, `api/test_account_papi.py`), que são chamadas diretamente | Saltados |
| `AUTH0_TEST_CLIENT_ID`, `AUTH0_TEST_CLIENT_SECRET`, `TEST_USER1_EMAIL`, `TEST_USER1_PASSWORD` | Os que precisam de um token real do Auth0 (ACC-01 e `GET /me`, em `api/test_me.py`) | Saltados |

Para correr tudo, com a EAPI e a Account PAPI no compose (`up -d eapi account-papi`; a Account PAPI levanta a User SAPI e o MySQL),
copiar as variáveis do `.env` para o terminal (PowerShell, na pasta `tests`). Só ficam nesse terminal e os
valores não aparecem no ecrã:

```powershell
cd tests
foreach ($v in 'INTERNAL_API_KEY','AUTH0_DOMAIN','AUTH0_AUDIENCE','AUTH0_TEST_CLIENT_ID','AUTH0_TEST_CLIENT_SECRET','TEST_USER1_EMAIL','TEST_USER1_PASSWORD') {
  $linha = Select-String -Path ../.env -Pattern "^$v=(.*)$"
  if ($linha) { Set-Item "env:$v" $linha.Matches[0].Groups[1].Value }
}
.venv/Scripts/python -m pytest              # deve dar "passed" sem nenhum "skipped"
```

Na CI, as credenciais do Auth0 vêm dos secrets do repositório e a chave interna é gerada no `ci.env`.

**Enquanto a Wardrobe PAPI não existir,** cada `GET /me` demora mais cerca de 2 s (o tempo limite dos contadores), e
os testes do `/me` aceitam `contadores: null`. Por isso a execução completa demora cerca de 20 s em vez de 5 s.
Quando a Wardrobe PAPI entrar no compose, volta ao normal sem mudar os testes.

Cada teste cria utilizadores com um `authSub` aleatório (`teste|pytest-…`). Ainda não são apagados: falta o
`DELETE /users/{id}` (SCRUM-99). Na CI, a BD é descartada no fim.

Os testes de API não precisam de browser: o Playwright só faz os pedidos HTTP. Os testes E2E vão precisar de
`playwright install chromium`. O estado de login (`storageState`) não vai para o Git.

## E2E (Playwright no browser)

Uma vez, depois do ambiente Python: `tests/.venv/Scripts/python -m playwright install chromium`.

Com o frontend a correr (`npm run dev:frontend`, em http://localhost:5173, a porta autorizada no Auth0):

```powershell
cd tests
foreach ($v in 'AUTH0_DOMAIN','TEST_USER1_EMAIL','TEST_USER1_PASSWORD') {
  $linha = Select-String -Path ../.env -Pattern "^$v=(.*)$"
  if ($linha) { Set-Item "env:$v" $linha.Matches[0].Groups[1].Value }
}
.venv/Scripts/python -m pytest e2e                      # relatório em tests/reports/e2e.html
.venv/Scripts/python -m pytest e2e --headed --slowmo 300 # para ver o browser
.venv/Scripts/python -m pytest e2e --device "Pixel 7"    # layout de telemóvel (mobile-first)
$env:APP_URL="https://garms.pt"                          # a app no cluster (o endereço tem de estar autorizado no Auth0)
```

- **Login:** é feito pela página do Auth0 com o utilizador de teste 1, uma vez por execução. O estado (`storageState`) fica em `tests/e2e/.auth/`, fora do Git. Sem as credenciais, só correm os testes da página inicial (`test_inicio.py`).
- **Consentimento:** em `localhost`, o Auth0 mostra o ecrã «Authorize App» em todas as autorizações. Os testes aceitam-no sozinhos.
- **Tokens só em memória:** cada página nova volta ao Auth0, que reconhece a sessão sem formulário. Os testes entram por uma rota privada e navegam pelo menu. Abrir `/` numa página nova mostra a página inicial pública, mesmo com sessão.
- **Dados falsos ou API real:** os mesmos testes servem para os dois modos. O `npm run dev` usa dados falsos por omissão; com `VITE_DADOS_FALSOS=false` e a EAPI no compose, os testes fazem o caminho completo até à BD. O cenário «sem meteorologia» (`?cenario=sem-meteo`) só corre com dados falsos.
- **Páginas por fazer:** os testes de «Adicionar peça» (SCRUM-113), «Conjuntos» (SCRUM-114) e do resto do ecrã «Hoje» (SCRUM-115) são saltados enquanto a página mostrar «Em construção». Quando a página entrar, passam a correr sozinhos. Os rótulos que procuram (ex.: «Nome», «Categoria», «Trocar», «Vestir isto») estão no topo de cada ficheiro: se a página usar outros, ajusta-se o teste.
- **Alertas meteorológicos (`test_alertas.py`, SCRUM-103):** só com a API real. Corre o simulador (`scripts/simular-alerta.mjs`) contra `{APP_URL}/api/v1/webhooks/weather-alerts` e confirma que a faixa «Alerta meteorológico» aparece e sai com END. Precisa também de `AUTH0_AUDIENCE`, `AUTH0_TEST_CLIENT_ID` e `AUTH0_TEST_CLIENT_SECRET` no terminal (token dos pedidos REST) e do `WEATHER_ALERT_WEBHOOK_SECRET` no `.env`, igual ao da EAPI; sem eles, é saltado. Deixa o utilizador de teste 1 em Ponta Delgada.
- **Falhas:** captura de ecrã e trace em `tests/test-results/` (abrir o trace com `.venv/Scripts/playwright show-trace <ficheiro>.zip`).

## Evidência para o relatório

- **Na CI:** cada execução do workflow «Testes» guarda os artefactos `cobertura` e `relatorio-api` (separador *Actions* do GitHub).
- **Em local:** `tests/reports/` e `*/coverage/` estão no `.gitignore`.
