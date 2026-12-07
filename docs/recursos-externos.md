# Recursos externos do GARMS

Serviços fora do nosso cluster de que a app precisa, como estão configurados e como verificar que respondem. Os segredos nunca vão para o Git: ficam no `.env` (local) e nos Secrets do Kubernetes (`node deploy/k8s/secrets.mjs`).

Verificar tudo de uma vez, a partir da raiz:

```
npm run verificar:recursos
```

| Recurso | Para quê | Quem o usa | Variáveis |
| --- | --- | --- | --- |
| Supabase Storage | Fotos das peças e avatares | Só a Wardrobe SAPI (regra 6) | `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_BUCKET` |
| Open-Meteo | Previsão e pesquisa de cidades | Só a Weather SAPI | `OPEN_METEO_FORECAST_URL`, `OPEN_METEO_GEOCODING_URL` |
| Tomorrow.io | Alertas meteorológicos por webhook (SUG-07) | Envia para a EAPI, que reencaminha para a Weather SAPI | `WEATHER_ALERT_WEBHOOK_SECRET`, `TOMORROW_API_KEY` (opcional) |

## Supabase Storage

- **Projeto:** `garms` (ref `vjfyozifaqqhnkpjffwy`), região `eu-west-3` (Paris), plano gratuito. `SUPABASE_URL=https://vjfyozifaqqhnkpjffwy.supabase.co`.
- **Base de dados do projeto:** todo o projeto Supabase traz um Postgres. Não o usamos. A BD do GARMS é o MySQL no Azure; do Supabase só usamos o Storage.
- **Bucket `fotos`:** privado, limite de 5 MB por ficheiro, só `image/jpeg`, `image/png` e `image/webp`. Os limites estão no próprio bucket, além da validação 413/415 na Wardrobe SAPI.
- **Bucket `fotos-testes`:** igual ao `fotos`, para o docker compose e o CI (`SUPABASE_BUCKET_COMPOSE`, por omissão `fotos-testes`). O MySQL do compose tem números de utilizador diferentes dos do Azure; com um só bucket, as pastas `pecas/{idUtilizador}/` dos testes misturavam-se com as reais, e o `DELETE /photos` dos testes podia apagá-las. O cluster usa o `fotos` (`SUPABASE_BUCKET`).
- **Pastas:** `pecas/{idUtilizador}/…` e `avatares/…`. A BD guarda só o caminho; as respostas devolvem links assinados e temporários.
- **Sem policies (RLS):** nenhum utilizador do Supabase (`anon`, `authenticated`) consegue ler ou escrever. Só a chave secreta, que vive apenas na Wardrobe SAPI, passa por cima do RLS.
- **Chave secreta:** no dashboard, Project Settings → API Keys → *Secret keys* → criar `garms-wardrobe-sapi` (começa por `sb_secret_`) e pô-la em `SUPABASE_SERVICE_KEY`. Se for exposta, apaga-se e cria-se outra no mesmo sítio.
- **Miniaturas:** as transformações de imagem do Supabase só existem no plano Pro. A miniatura tem de ser gerada na Wardrobe SAPI (decisão do SCRUM-120) ou o `miniaturaUrl` fica `null`, como o contrato permite.
- **Encriptação em repouso:** os ficheiros do Storage ficam encriptados em repouso (AES-256) pelo Supabase. Em trânsito, tudo é HTTPS.
- **Pausa:** os projetos gratuitos pausam ao fim de 7 dias sem atividade. Antes da apresentação, abrir o dashboard e, se estiver pausado, carregar em *Restore*.
- **Limites do plano gratuito:** 1 GB de ficheiros e ficheiros até 50 MB (os nossos ficam pelos 5 MB).

## Open-Meteo

- **Sem conta nem chave:** gratuito para uso não comercial, até cerca de 10 000 pedidos por dia.
- **Uso:** a Weather SAPI guarda a previsão no Redis durante 30 min (chave: latitude e longitude arredondadas a 2 casas), e o CronJob atualiza-a de 30 em 30 min. Assim ficamos muito abaixo do limite.

## Tomorrow.io (alertas)

O plano gratuito dá **1 local monitorizado e 1 alerta**. Para a demo usamos Ponta Delgada. Como os alertas reais só chegam quando o tempo cumpre as condições, a demo usa também o simulador (ver abaixo).

### Configuração (uma vez)

1. Criar conta gratuita em https://app.tomorrow.io.
2. Em Development → Keys, copiar a API key para `TOMORROW_API_KEY`. É opcional e só serve para o `verificar:recursos`.
3. Criar o local: Ponta Delgada, latitude 37.74, longitude -25.67.
4. Criar 1 alerta ativo ligado a esse local (por exemplo, chuva forte), com as notificações `START` e `END`.
5. Em Development → Webhooks (https://app.tomorrow.io/development/webhooks), no tipo de evento *Alerts*:
   - Pôr primeiro um URL do https://webhook.site para ver um pedido real (cabeçalhos e corpo). Guardá-lo, sem segredos, em `docs/evidencias/tomorrow-webhook-exemplo.json`.
   - Copiar o segredo gerado para `WEATHER_ALERT_WEBHOOK_SECRET`.
   - Confirmar que o webhook está ativo. O que foi enviado aparece em Development → Activity.
6. Quando a EAPI estiver publicada pelo túnel, mudar o URL para `https://garms.pt/api/v1/webhooks/weather-alerts`. Se o `garms.pt` estiver atrás do Cloudflare Access, é preciso uma policy *Bypass* só para esse caminho, senão o Tomorrow.io é bloqueado. A configuração da Cloudflare é feita pelo dono da conta. Opcional: aceitar só pedidos do IP do Tomorrow.io, `35.231.166.26`.

### Como o Tomorrow.io assina o pedido

Segundo https://docs.tomorrow.io/reference/api-webhooks:

- **Cabeçalho:** `X-Signature: t={timestamp},sig={assinatura}`.
- **Assinatura:** `HMAC-SHA256(segredo, timestamp)` em hexadecimal. Só o timestamp é assinado, não o corpo. Por isso a EAPI deve também recusar timestamps antigos e comparar a assinatura em tempo constante (`crypto.timingSafeEqual`).
- **Reenvios:** se a resposta não for 2xx, o Tomorrow.io tenta mais duas vezes, com alguns minutos de intervalo. A Weather SAPI já ignora `alertId` repetidos.
- **Corpo:** `{ data: { alert, insight, locations[], notification: { type: PRIOR | START | END | PUBLISH, … }, event: { startTime, endTime, eventValues, … } } }`.

**Diferenças em relação aos contratos (a resolver no SCRUM-103):**
- O `openapi.yaml` diz «HMAC do corpo», mas o Tomorrow.io assina só o timestamp.
- O `AlertaWebhook` espera `alertId` e `eventType`, que o corpo real não tem. O `alertId` pode ser composto, por exemplo `alert.id` + `event.startTime` + `notification.type`.
- Com 1 só local no plano gratuito, a Weather SAPI não pode registar no fornecedor cada local novo (`user.location.updated`).

As alterações aos contratos são propostas e registadas no `contracts/ALTERACOES.md` nesse ticket.

### Simulador (para a demo e para os testes)

Envia um alerta no formato do Tomorrow.io, assinado com o mesmo segredo e o mesmo algoritmo:

```
npm run simular:alerta                              # START, para WEATHER_ALERT_WEBHOOK_URL
npm run simular:alerta -- --tipo END
npm run simular:alerta -- --assinatura-invalida     # deve dar 401 ASSINATURA_INVALIDA
npm run simular:alerta -- --url http://localhost:3000/api/v1/webhooks/weather-alerts
npm run simular:alerta -- --mostrar                 # só mostra o corpo
```
