# ELK: logs centralizados (SCRUM-129)

Os serviços do GARMS escrevem logs estruturados em JSON (pino, `packages/common`), com nível, serviço e o
`correlationId` de cada pedido. O ELK junta os logs de todos os pods num só sítio, com pesquisa e painéis.
Decisão «Logs centralizados com ELK» (Obsidian).

```
pods do namespace garms ──stdout──► ficheiros do nó ──► Filebeat (DaemonSet)
                                                            │ beats :5044
                                                            ▼
                                     Logstash: lê o JSON, separa os campos, normaliza «erro»
                                                            │
                                                            ▼
                     Elasticsearch: índice garms-logs-AAAA.MM.DD, apagado ao fim de 3 dias (ILM)
                                                            │
                                                            ▼
                     Kibana: data view «GARMS logs», pesquisas e painel (kibana/garms.ndjson)
```

## Ligar

O ELK fica separado da app (`deploy/`), num namespace próprio (`logging`):

```bash
kubectl apply -k deploy/elk/
kubectl -n logging get pods          # o primeiro arranque demora (imagens de ~1 GB e o Kibana a preparar-se)
kubectl -n logging port-forward svc/kibana 5601:5601
```

Kibana em http://localhost:5601 → **Discover** → data view **GARMS logs**.

O Job `elk-configurar` cria a política ILM e o index template no Elasticsearch, e importa o data view, as
pesquisas e o painel no Kibana. É idempotente. Para o voltar a correr (ex.: depois de mudar o painel):

```bash
kubectl -n logging delete job elk-configurar && kubectl apply -k deploy/elk/
```

## O que se pode pesquisar

Campos indexados (o resto fica no documento, mas não entra na pesquisa: ver `elasticsearch/template-garms-logs.json`):

| Campo | Exemplo |
| --- | --- |
| `servico` | `eapi`, `account-papi`, `wardrobe-sapi` |
| `level` | `info`, `warn`, `error` |
| `msg` | `GET /api/v1/me 401` |
| `correlationId` | o mesmo em todos os serviços por onde passou um pedido |
| `req.method`, `req.path`, `res.statusCode`, `duracaoMs` | linhas de pedido HTTP |
| `erro`, `causa`, `dependencia` | falhas (sempre em texto) |
| `kubernetes.pod.name`, `kubernetes.container.name` | réplica que escreveu a linha |

Exemplos (KQL): `level:error`, `servico:eapi and res.statusCode >= 500`, `correlationId:"…"`, `duracaoMs > 1000`.

## Recursos e limites

- **Memória:** Elasticsearch com heap de 512 MB (limite 1200 Mi), Logstash com 256 MB (limite 800 Mi), Kibana
  com 512 MB (limite 900 Mi) e Filebeat com limite de 200 Mi. O Docker Desktop precisa de ~5 GB
  (`C:\Users\<utilizador>\.wslconfig` com `memory=5GB`).
- **Segurança:** desligada no Elasticsearch e no Kibana (sem utilizadores nem TLS). Não há Ingress: só se chega
  ao Kibana por `port-forward`. É uma limitação declarada, aceitável num ambiente de desenvolvimento.
- **Retenção:** 3 dias (política ILM `garms-logs`), num volume de 5 GB.
- **Só a app:** o Filebeat lê só os pods do namespace `garms`. Os logs do próprio ELK não entram.

## Desligar

```bash
kubectl delete -k deploy/elk/        # apaga tudo, incluindo os logs guardados
```
