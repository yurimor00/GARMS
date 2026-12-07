# weather-sapi (porta 3003)

System API de meteorologia: previsão do dia e pesquisa de cidades a partir do Open-Meteo. Não tem tabelas: a
previsão fica em cache no Redis (30 min), partilhada por todas as réplicas.

- Base: `http://localhost:3003/api/v1` (só rede interna; todos os pedidos exigem `X-Internal-Api-Key`)
- Contrato: [contracts/weather-sapi.yaml](../../contracts/weather-sapi.yaml) (2.0.0)

## Rotas

| Rota | Código | Quem chama | Respostas |
| --- | --- | --- | --- |
| `GET /forecast?latitude=&longitude=` ou `?cidade=` | SUG-03 | EAPI (`/weather`), Recommendation Service, Planner PAPI | 200 `Meteorologia`, 422 `SEM_LOCALIZACAO` / `VALIDACAO`, 503 `METEO_INDISPONIVEL` |
| `GET /geocoding?q=` | SUG-04 | EAPI (`/locations`, ecrã «Choose city») | 200 lista de `Cidade` (até 10), 422 `PESQUISA_CURTA`, 503 |
| `POST /jobs/refresh-forecasts` | — | CronJob `refresh-forecasts` do Kubernetes, de 30 em 30 min | 202 `{ locais, alterados }` |

`POST /alerts` (webhook de alertas e `weather.alert`) fica para o SCRUM-103.

## Como funciona

- **Estado do tempo:** o código WMO do Open-Meteo traduz-se num de 6 estados: `limpo`, `nublado`, `nevoeiro`, `chuva`,
  `neve`, `trovoada` ([src/estados.js](src/estados.js)).
- **Cache:** a chave é o local com as coordenadas arredondadas a 2 casas (~1 km), por exemplo `meteo:previsao:37.74,-25.68`.
  Utilizadores da mesma zona partilham a mesma previsão.
- **Locais seguidos:** cada `GET /forecast` e cada evento `user.location.updated` (fila `weather-sapi.events`) registam o
  local no sorted set `meteo:seguidos`. Um local sem pedidos há 7 dias deixa de ser seguido.
- **Job de 30 em 30 min:** vai buscar a previsão de cada local seguido, atualiza a cache e publica `weather.updated`
  (`{ idUtilizador: null, data: { locationKey, ...Meteorologia } }`) **só se a previsão mudou de forma relevante**
  (estado, mín./máx. ao grau, chuva em degraus de 10 %).
- **Porquê um CronJob e não um temporizador no serviço:** com 2 réplicas, um `setInterval` corria 2 vezes e publicava
  eventos duplicados. O CronJob faz um só pedido, e o Service entrega-o a uma réplica qualquer.
- **Se o Redis falhar:** a previsão vem do Open-Meteo na mesma (sem cache) e fica um `warn` no log. Por isso o `/health`
  não verifica o Redis nem o RabbitMQ.
- **Se o Open-Meteo falhar:** 503 `METEO_INDISPONIVEL`. A EAPI trata-o como «Weather unavailable» (regra 7).

## Variáveis de ambiente

| Variável | Obrigatória | Para quê |
| --- | --- | --- |
| `INTERNAL_API_KEY` | sim | Chave partilhada com os outros serviços |
| `REDIS_URL` | sim | Cache e locais seguidos |
| `RABBITMQ_URL` | sim | Publicar `weather.updated` e consumir `user.location.updated` |
| `OPEN_METEO_FORECAST_URL` | não | Por omissão `https://api.open-meteo.com/v1/forecast` |
| `OPEN_METEO_GEOCODING_URL` | não | Por omissão `https://geocoding-api.open-meteo.com/v1/search` |
| `PORT`, `LOG_LEVEL` | não | 3003 e `info` |

## Correr

```
npm run dev -w @garms/weather-sapi                    # lê o .env da raiz
npm run test:coverage -w @garms/weather-sapi          # testes unitários
docker compose --env-file .env -f deploy/docker-compose.yml up -d --build weather-sapi
```
