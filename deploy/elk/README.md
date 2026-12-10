# Elastic Stack: logs centralizados e métricas por serviço (SCRUM-129)

Decisão «Logs centralizados com ELK». Recolhe os logs de todos os serviços do namespace `garms` num só sítio, com pesquisa e painéis no Kibana.

```
pods do garms (stdout, JSON do pino)
   → Filebeat (DaemonSet: lê /var/log/containers, junta os dados do pod, lê o JSON e usa a hora do serviço)
   → Elasticsearch (1 nó, um índice por dia garms-logs-AAAA.MM.DD, retenção de 3 dias pelo ILM)
   → Kibana (pesquisas guardadas e painel «GARMS · Serviços»)
```

**Sem Logstash (10/12/2026):** com a Elastic Stack completa (com o Logstash), a VM do Docker (5 GB, 12 CPUs) chegava a uma carga de 116. A API do Kubernetes e o RabbitMQ caíam. O que o pipeline do Logstash fazia (ler o JSON, usar o campo `time` como hora do evento, guardar `erro` e `causa` em texto, tirar campos inúteis) passou para os processadores do Filebeat. Poupa ~650 MB e uma JVM inteira.

Fica separado do `deploy/` da app: a app não depende dele, e liga-se ou desliga-se sozinho. Os serviços não mudam e continuam a escrever no stdout (`packages/common`, pino).

## Ficheiros

| Ficheiro | O que faz |
| --- | --- |
| `namespace.yaml` | Namespace `logging` |
| `elasticsearch.yaml` | StatefulSet de 1 nó, com heap de 512 MB e volume persistente |
| `filebeat.yaml` | DaemonSet do Filebeat, com RBAC só de leitura (pods, namespaces, nós). Os processadores leem o JSON do pino, usam o campo `time` como hora do evento, guardam `erro` e `causa` em texto e enviam para o Elasticsearch |
| `kibana.yaml` | Deployment do Kibana, com `strategy: Recreate` |
| `elasticsearch/ilm-garms-logs.json` | Política ILM: apaga os índices com mais de 3 dias |
| `elasticsearch/template-garms-logs.json` | Index template de `garms-logs-*` (tipos dos campos) |
| `kibana/garms.ndjson` | Data view, pesquisas guardadas, visualizações e painel |
| `configurar.yaml` | Job idempotente que carrega o ILM, o template e o `garms.ndjson` |

## Ligar

A Elastic Stack ocupa cerca de 1,5 GB (Elasticsearch ~1 GB, Kibana ~0,5 GB, Filebeat). A VM do Docker tem 5 GB (`.wslconfig`, com `swap=4GB`). Antes de a ligar:
- **Compose local:** parar (`docker compose --env-file .env -f deploy/docker-compose.yml stop`).
- **Serviços replicados:** pôr a 1 réplica a eapi, a wardrobe-sapi, a wardrobe-papi e a weather-sapi.

```bash
kubectl -n garms scale deploy/eapi deploy/wardrobe-sapi deploy/wardrobe-papi deploy/weather-sapi --replicas=1
kubectl apply -k deploy/elk/
kubectl -n logging get pods -w        # o Elasticsearch demora 1 a 2 minutos
kubectl -n logging port-forward svc/kibana 5601:5601
```

Kibana em http://localhost:5601. Em **Analytics → Discover** ficam as pesquisas «GARMS · Erros e avisos» e «GARMS · Seguir um pedido (correlationId)». Em **Analytics → Dashboards** fica o painel «GARMS · Serviços».

Para voltar a carregar o `garms.ndjson` ou o template depois de os mudar:

```bash
kubectl -n logging delete job elk-configurar && kubectl apply -k deploy/elk/
```

## Desligar (sem perder os dados)

```bash
kubectl -n logging scale deploy/kibana sts/elasticsearch --replicas=0
# O Filebeat é um DaemonSet e não aceita scale: fica sem nó onde correr
kubectl -n logging patch ds filebeat -p '{"spec":{"template":{"spec":{"nodeSelector":{"garms/elk":"ligado"}}}}}'
kubectl -n garms scale deploy/eapi deploy/wardrobe-sapi deploy/wardrobe-papi deploy/weather-sapi --replicas=2
```

Para voltar a ligar depois de desligar assim: `kubectl apply -k deploy/elk/` e tirar o `nodeSelector` do Filebeat:

```bash
kubectl -n logging patch ds filebeat --type json -p '[{"op":"remove","path":"/spec/template/spec/nodeSelector"}]'
```

O `apply` sozinho não o tira, porque o `nodeSelector` não vem do manifesto.

## Métricas por serviço

As métricas vêm dos logs de cada pedido HTTP, que o `pino-http` já escreve em todos os serviços (`servico`, `req.method`, `req.path`, `res.statusCode`, `duracaoMs`). Não há código novo nos serviços nem um Prometheus à parte. O painel «GARMS · Serviços» mostra, por serviço:
- **Pedidos:** número de pedidos ao longo do tempo.
- **Latência:** `duracaoMs` (média e percentil 95).
- **Erros:** pedidos com `res.statusCode` 5xx e linhas com `level: error`.

## Limitações

- **Um nó só:** sem réplicas do Elasticsearch. Se o volume se perder, perdem-se os logs (são só de 3 dias).
- **Memória:** com a Elastic Stack ligada, o cluster fica no limite. Para mostrar o load balancer com 2 réplicas da EAPI, é melhor desligá-la.
- **Só o namespace `garms`:** os logs do Traefik e do próprio Kubernetes não são recolhidos.
