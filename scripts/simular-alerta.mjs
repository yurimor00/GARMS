// Simulador de alertas do Tomorrow.io (SCRUM-103, SUG-07): envia um alerta assinado para o webhook, para a demo
// não depender do tempo que fizer. Usa o mesmo segredo e o mesmo algoritmo que o Tomorrow.io:
//   X-Signature: t={timestamp},sig={HMAC-SHA256(segredo, timestamp) em hex}
// (segundo https://docs.tomorrow.io/reference/api-webhooks só o timestamp é assinado, não o corpo).
//
//   npm run simular:alerta                               # START, para WEATHER_ALERT_WEBHOOK_URL
//   npm run simular:alerta -- --tipo END
//   npm run simular:alerta -- --assinatura-invalida      # deve dar 401 ASSINATURA_INVALIDA
//   npm run simular:alerta -- --url http://localhost:3000/api/v1/webhooks/weather-alerts
//   npm run simular:alerta -- --mostrar                  # só mostra o corpo, não envia
//   npm run simular:alerta -- --id garms-e2e-123          # outro alert.id (a Weather SAPI ignora o mesmo alerta,
//                                                         # fase e hora de início repetidos durante 24 h)
//
// O corpo segue o formato da documentação do Tomorrow.io ({ data: { alert, insight, locations, notification,
// event } }). Quando houver um pedido real capturado (docs/evidencias/), confirmar campos e formato do timestamp.
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';

const args = process.argv.slice(2);
const opcao = (nome) => (args.includes(nome) ? args[args.indexOf(nome) + 1] : undefined);
const ficheiro = opcao('--env') ?? '.env';
if (existsSync(ficheiro)) process.loadEnvFile(ficheiro);

const TIPOS = ['PRIOR', 'START', 'END', 'PUBLISH'];
const tipo = (opcao('--tipo') ?? 'START').toUpperCase();
if (!TIPOS.includes(tipo)) {
  console.error(`--tipo tem de ser um de: ${TIPOS.join(', ')}`);
  process.exit(2);
}
const url = opcao('--url') ?? process.env.WEATHER_ALERT_WEBHOOK_URL;
const segredo = process.env.WEATHER_ALERT_WEBHOOK_SECRET;
const assinaturaInvalida = args.includes('--assinatura-invalida');
const soMostrar = args.includes('--mostrar');

const agora = new Date();
const inicio = new Date(Math.ceil(agora.getTime() / 3_600_000) * 3_600_000); // próxima hora certa
const fim = new Date(inicio.getTime() + 4 * 3_600_000);

const corpo = {
  data: {
    alert: { id: opcao('--id') ?? 'garms-simulador-chuva-forte', name: 'Chuva forte (simulado)' },
    insight: { id: 'heavy-rain' },
    locations: [{ id: 'garms-ponta-delgada' }],
    notification: {
      type: tipo,
      ...(tipo === 'PRIOR' ? { value: 30 } : {}),
      ...(tipo === 'END' ? { value: 0 } : {}),
      title: 'Chuva forte',
      description: 'Chuva forte prevista em Ponta Delgada (alerta simulado pelo GARMS).',
    },
    event: {
      ...(tipo !== 'END' ? { startTime: inicio.toISOString() } : {}),
      ...(tipo === 'END' || tipo === 'PUBLISH' ? { endTime: fim.toISOString() } : {}),
      eventValues: { precipitationIntensity: 12.5 },
      triggerValues: { precipitationIntensity: 12.5 },
    },
  },
};

if (soMostrar) {
  console.log(JSON.stringify(corpo, null, 2));
  process.exit(0);
}
if (!url) {
  console.error('Falta o destino: WEATHER_ALERT_WEBHOOK_URL no .env ou --url <endereço>.');
  process.exit(2);
}
if (!segredo && !assinaturaInvalida) {
  console.error('Falta WEATHER_ALERT_WEBHOOK_SECRET no .env (o segredo do webhook no Tomorrow.io).');
  process.exit(2);
}

const timestamp = String(Math.floor(agora.getTime() / 1000));
const sig = assinaturaInvalida
  ? randomBytes(32).toString('hex')
  : createHmac('sha256', segredo).update(timestamp).digest('hex');

const destino = new URL(url);
console.log(`A enviar alerta ${tipo}${assinaturaInvalida ? ' com assinatura inválida' : ''} para ${destino.origin}${destino.pathname}`);
try {
  const resposta = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Signature': `t=${timestamp},sig=${sig}` },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(10_000),
  });
  const texto = await resposta.text();
  console.log(`Resposta: HTTP ${resposta.status}${texto ? ` ${texto.slice(0, 300)}` : ''}`);
  const esperado = assinaturaInvalida ? resposta.status === 401 : resposta.ok;
  if (!esperado) console.error(assinaturaInvalida ? 'Esperava 401.' : 'Esperava 2xx (o contrato diz 202).');
  process.exit(esperado ? 0 : 1);
} catch (erro) {
  console.error(`Não consegui enviar: ${erro.message}`);
  process.exit(1);
}
