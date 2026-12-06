# Testes de desempenho (NFR-03, SCRUM-47)

> **NFR-03 (Performance, Must-have):** a aplicação deverá carregar o catálogo de vestuário num tempo máximo de
> 2 segundos, nas condições normais de utilização e teste definidas para o projeto.

**Ferramenta (decisão do grupo):** pytest + Playwright, as mesmas dos testes de API e E2E. Não há dependências
novas: o teste de carga usa pedidos em paralelo da biblioteca padrão do Python, dentro do pytest.

## Condições de teste

| Condição | Valor |
| --- | --- |
| Guarda-roupa | **100 peças** do utilizador de teste 1 (os testes criam as que faltarem, «Desempenho NNN», e apagam-nas no fim) |
| Pedido medido | `GET /api/v1/pieces?page=1&size=12` (WDB-01), o mesmo que a app faz ao abrir o catálogo |
| Repetições | 20 pedidos por teste, depois de 2 de aquecimento; conta o **p95** (19.º mais rápido de 20) |
| Limite | p95 ≤ **2 s** na API; ≤ **2 s** do clique até a grelha aparecer no browser |
| Dispositivos (E2E) | Desktop: Chromium 1280×720. Telemóvel: Pixel 7 emulado (`--device "Pixel 7"`) |
| Rede | Local (compose no PC) e cluster (Kubernetes do Docker Desktop, pelo Traefik). Para o telemóvel, medição manual com *Fast 4G* nas ferramentas do Chrome |
| Carga | 20 utilizadores em simultâneo × 10 pedidos cada (200 pedidos), contra a EAPI com **2 réplicas** no cluster |

Todas se mudam por variáveis de ambiente: `DESEMPENHO_PECAS`, `DESEMPENHO_REPETICOES`, `CARGA_UTILIZADORES`,
`CARGA_PEDIDOS`. Com `DESEMPENHO_MANTER=1`, as peças criadas ficam para a execução seguinte.

## O que se testa

| Teste | Onde | Mede |
| --- | --- | --- |
| `test_NFR03_WDB01_primeira_pagina` | `performance/` | Tempo de resposta da primeira página (p95 ≤ 2 s) |
| `test_NFR03_WDB01_todas_as_paginas` | `performance/` | As 9 páginas de 100 peças (o «Carregar mais»): cada uma ≤ 2 s |
| `test_NFR03_WDB01_pesquisa_e_filtros` | `performance/` | Pesquisa e filtros da F7 (p95 ≤ 2 s) |
| `test_carga_EAPI_varios_utilizadores_em_simultaneo` | `performance/` | Sem erros e p95 ≤ 2 s com 20 utilizadores; no cluster, pedidos distribuídos por 2 ou mais réplicas |
| `test_NFR03_catalogo_carrega_em_menos_de_2s` | `e2e/test_guarda_roupa.py` | Do clique em «Guarda-roupa» até a grelha aparecer no browser |

**Miniaturas (3.º critério do SCRUM-47):**
- **Na app (feito):** a grelha usa a `miniaturaUrl` e não a foto inteira, carrega 12 peças de cada vez e as imagens têm `loading="lazy"`, `decoding="async"` e tamanho fixo 200×200 (`CartaoPeca.jsx`), sem saltos na página.
- **No servidor (por fazer):** gerar as miniaturas é do SCRUM-120 (fotos no Supabase). Até lá, `miniaturaUrl` vem `null` e a app mostra o quadrado com a cor da peça.

## Como correr

Uma vez: o ambiente Python dos testes (ver `tests/README.md`). Depois, na pasta `tests`, copiar as credenciais do
`.env` para o terminal (só ficam nesse terminal):

```powershell
cd tests
foreach ($v in 'AUTH0_DOMAIN','AUTH0_AUDIENCE','AUTH0_TEST_CLIENT_ID','AUTH0_TEST_CLIENT_SECRET','TEST_USER1_EMAIL','TEST_USER1_PASSWORD') {
  $linha = Select-String -Path ../.env -Pattern "^$v=(.*)$"
  if ($linha) { Set-Item "env:$v" $linha.Matches[0].Groups[1].Value }
}
```

**1. Local (compose):** com o backend no compose (`docker compose --env-file .env -f deploy/docker-compose.yml up -d --build`):

```powershell
.venv/Scripts/python -m pytest performance
```

**2. Cluster, com o load balancer:** com o GARMS no Kubernetes do Docker Desktop (ver `deploy/k8s/README.md`):

```powershell
kubectl -n garms get deployment eapi                 # READY 2/2
$env:EAPI_URL="http://localhost"                      # pelo Traefik
$env:CARGA_K8S_NAMESPACE="garms"                      # conta os pedidos de cada réplica nos logs
.venv/Scripts/python -m pytest performance
kubectl -n garms scale deployment/eapi --replicas=3  # repetir com 3 réplicas, para comparar
.venv/Scripts/python -m pytest performance -k carga
kubectl -n garms scale deployment/eapi --replicas=2  # voltar ao normal
```

**3. No browser (E2E):** com o frontend ligado à API real (`VITE_DADOS_FALSOS=false` no `.env` e `npm run dev:frontend`):

```powershell
.venv/Scripts/python -m pytest e2e -k NFR03
.venv/Scripts/python -m pytest e2e -k NFR03 --device "Pixel 7"
```

Com os **dados falsos** o tempo de resposta é simulado (300 ms), por isso não serve de evidência do NFR-03.

## Resultados

Cada execução de `performance/` grava os resultados em `performance/resultados/` (`AAAA-MM-DD_HHMM_<eapi>.md` e
`.json`), com as condições e a tabela de tempos. Esses ficheiros vão para o Git: são a evidência para o relatório
da Fase 3. O relatório HTML do pytest fica em `tests/reports/desempenho.html` (fora do Git). As capturas de ecrã
(ferramentas do Chrome, `kubectl get pods`, relatórios) vão para `docs/`.

| Data | Onde | Réplicas | Primeira página p95 (ms) | Carga p95 (ms) | Pedidos/s | Erros | Resultado |
| --- | --- | --- | --- | --- | --- | --- | --- |
| *(preencher depois de correr)* | | | | | | | |