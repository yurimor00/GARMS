# Testes de desempenho (k6)

O k6 corre em Docker (`grafana/k6:0.54.0`), sem nada para instalar. Usa o token real do utilizador de teste 1,
pedido uma só vez no início com o mesmo fluxo de teste do pytest. A validação do token na EAPI não é desligada.

| Teste | Ficheiro | O que mede | Limites (o k6 sai com erro se falharem) |
| --- | --- | --- | --- |
| Catálogo (NFR-03, WDB-01, WDB-02) | `catalogo.js` | `GET /pieces?page=1&size=20` e `GET /catalog`, 5 utilizadores durante 1 min | p95 < 2 s em cada um, < 1 % de erros |
| Carga na EAPI | `carga.js` | `GET /me`, `GET /pieces` e `GET /catalog`, a subir até 20 e depois até 50 utilizadores (3 min 30 s) | p95 < 2 s, < 1 % de erros |

## Correr

Contra o cluster (Traefik em http://localhost), a partir da raiz do repositório:

```powershell
tests/performance/correr.ps1 catalogo
tests/performance/correr.ps1 carga
tests/performance/correr.ps1 catalogo -BaseUrl http://host.docker.internal:3000   # EAPI do compose
```

O script lê as credenciais do `.env` (`AUTH0_DOMAIN`, `AUTH0_AUDIENCE`, `AUTH0_TEST_CLIENT_ID`,
`AUTH0_TEST_CLIENT_SECRET`, `TEST_USER1_EMAIL`, `TEST_USER1_PASSWORD`) e passa ao Docker só os nomes das variáveis.
O resumo fica em `tests/reports/desempenho-<teste>.json` (fora do Git).

**Antes da carga:** desligar a Elastic Stack e pôr os serviços nas 2 réplicas do manifesto (`deploy/elk/README.md`,
«Desligar»). Com as duas coisas ligadas, a memória do cluster não chega.

**Rate limiting:** a EAPI deixa cada utilizador fazer 300 pedidos por minuto (#71). Os dois testes usam um só
utilizador de teste e passam esse valor (o do catálogo faz ~450 pedidos por minuto e a carga chega aos ~3700),
por isso receberiam 429. Subir o limite só durante os testes e repor no fim:

```bash
kubectl -n garms set env deploy/eapi RATE_LIMIT_PER_MINUTE=100000   # reinicia as réplicas da EAPI
tests/performance/correr.ps1 catalogo
tests/performance/correr.ps1 carga
kubectl -n garms set env deploy/eapi RATE_LIMIT_PER_MINUTE-          # volta aos 300
```

## Distribuição pelas réplicas

A EAPI não diz em que réplica respondeu, mas cada réplica regista cada pedido no seu log (`pino-http`). Depois da
carga, contar os pedidos de cada pod desde a hora de início (UTC):

```bash
for p in $(kubectl -n garms get pods -l app=eapi -o name); do
  echo "$p: $(kubectl -n garms logs $p --since-time=<início> | grep -cE '"msg":"GET /api/v1/(me|pieces|catalog)')"
done
```

Trocar `app=eapi` por `app=wardrobe-papi` ou `app=wardrobe-sapi` para ver os serviços internos.

## Resultados (cluster do Docker Desktop, 10/12/2026)

Base de dados no Azure (Spain Central). O utilizador de teste tem poucas peças.

**Catálogo:** 473 pedidos, 0 % de erros. `GET /pieces` com p95 de 409 ms (máximo de 1,58 s) e `GET /catalog` com
p95 de 30 ms (vem da cache de 1 h da EAPI). O NFR-03 cumpre-se com folga.

**Carga (2 réplicas de cada serviço):** 13 057 pedidos em 3 min 30 s (cerca de 62 por segundo no pico), 0 % de
erros, p95 de 426 ms no total e de 534 ms no `GET /pieces`.

| Serviço | Réplica 1 | Réplica 2 | Quem distribui |
| --- | --- | --- | --- |
| EAPI | 6528 | 6528 | Traefik (round-robin por pedido) |
| Wardrobe PAPI | 4988 | 3716 | Service do Kubernetes |
| Wardrobe SAPI | 1768 | 2585 | Service do Kubernetes |

O Traefik divide os pedidos ao meio. Entre serviços internos, o Service do Kubernetes escolhe a réplica por
ligação, e as ligações HTTP keep-alive ficam presas à réplica que as abriu. Por isso a divisão não é exata, mas as
duas réplicas trabalham.
