// Verifica se os recursos externos do GARMS estão prontos a usar: Supabase Storage, Open-Meteo e Tomorrow.io.
// Lê o .env da raiz e nunca escreve segredos (nem URLs com chaves) no terminal.
//
//   npm run verificar:recursos
//   node scripts/verificar-recursos.mjs --env outro.env
//
// Supabase: envia um PNG de 1 px para <bucket>/_verificacao/, confirma que um tipo não permitido é recusado,
// cria um link assinado de 60 s e descarrega-o, confirma que o link público é recusado (bucket privado) e
// apaga o ficheiro. Open-Meteo: previsão e geocoding de Ponta Delgada. Tomorrow.io: só se houver TOMORROW_API_KEY.
// Sai com código 1 se alguma verificação falhar (as que ficam por fazer por falta de configuração não contam).
import { existsSync } from 'node:fs';

const args = process.argv.slice(2);
const ficheiro = args.includes('--env') ? args[args.indexOf('--env') + 1] : '.env';
if (existsSync(ficheiro)) process.loadEnvFile(ficheiro);
else console.warn(`Aviso: ${ficheiro} não existe; uso só as variáveis de ambiente.`);

const env = process.env;
const TEMPO_LIMITE = 10_000;
const PONTA_DELGADA = { latitude: 37.74, longitude: -25.67 };
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

let falhas = 0;
const ok = (msg) => console.log(`  OK      ${msg}`);
const falha = (msg) => {
  falhas += 1;
  console.log(`  FALHA   ${msg}`);
};
const salta = (msg) => console.log(`  --      ${msg}`);

async function pedido(url, opcoes = {}) {
  return fetch(url, { ...opcoes, signal: AbortSignal.timeout(TEMPO_LIMITE) });
}

/** Mensagem de erro de uma resposta, sem ecoar cabeçalhos nem URLs. */
async function motivo(resposta) {
  const texto = await resposta.text().catch(() => '');
  return `HTTP ${resposta.status}${texto ? `: ${texto.slice(0, 160)}` : ''}`;
}

async function verificarSupabase() {
  console.log('\nSupabase Storage');
  const base = env.SUPABASE_URL?.replace(/\/+$/, '');
  const chave = env.SUPABASE_SERVICE_KEY;
  const bucket = env.SUPABASE_BUCKET || 'fotos';
  if (!base || !chave) {
    salta('SUPABASE_URL ou SUPABASE_SERVICE_KEY por preencher no .env');
    return;
  }
  // O supabase-js envia a chave nos dois cabeçalhos; fazemos o mesmo
  const auth = { apikey: chave, Authorization: `Bearer ${chave}` };
  const storage = `${base}/storage/v1`;
  const caminho = `_verificacao/${Date.now()}.png`;

  try {
    const envio = await pedido(`${storage}/object/${bucket}/${caminho}`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'image/png', 'x-upsert': 'true' },
      body: PNG_1PX,
    });
    if (!envio.ok) {
      falha(`enviar ficheiro para o bucket «${bucket}» (${await motivo(envio)})`);
      return;
    }
    ok(`enviar ficheiro para o bucket «${bucket}»`);

    const tipoErrado = await pedido(`${storage}/object/${bucket}/_verificacao/${Date.now()}.txt`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'text/plain' },
      body: 'não é uma imagem',
    });
    if (tipoErrado.ok) falha('o bucket aceitou text/plain (devia aceitar só JPEG, PNG e WebP)');
    else ok(`tipo não permitido recusado (HTTP ${tipoErrado.status})`);

    const assinar = await pedido(`${storage}/object/sign/${bucket}/${caminho}`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: 60 }),
    });
    if (!assinar.ok) {
      falha(`criar link assinado (${await motivo(assinar)})`);
    } else {
      const { signedURL } = await assinar.json();
      const descarga = await pedido(`${storage}${signedURL}`);
      const bytes = descarga.ok ? Buffer.from(await descarga.arrayBuffer()) : null;
      if (bytes?.equals(PNG_1PX)) ok('descarregar pelo link assinado (60 s)');
      else falha(`descarregar pelo link assinado (HTTP ${descarga.status})`);
    }

    const publico = await pedido(`${storage}/object/public/${bucket}/${caminho}`);
    if (publico.ok) falha('o link público funciona: o bucket devia ser privado');
    else ok(`link público recusado (HTTP ${publico.status}): bucket privado`);
  } catch (erro) {
    falha(`ligação ao Supabase (${erro.message})`);
  } finally {
    const apagar = await pedido(`${storage}/object/${bucket}/${caminho}`, { method: 'DELETE', headers: auth }).catch(
      (erro) => ({ ok: false, status: erro.message }),
    );
    if (apagar.ok) ok('apagar o ficheiro de teste');
    else if (apagar.status !== 400 && apagar.status !== 404) falha(`apagar o ficheiro de teste (${apagar.status})`);
  }
}

async function verificarOpenMeteo() {
  console.log('\nOpen-Meteo');
  const previsaoUrl = env.OPEN_METEO_FORECAST_URL || 'https://api.open-meteo.com/v1/forecast';
  const geocodingUrl = env.OPEN_METEO_GEOCODING_URL || 'https://geocoding-api.open-meteo.com/v1/search';
  try {
    const p = new URLSearchParams({
      latitude: PONTA_DELGADA.latitude,
      longitude: PONTA_DELGADA.longitude,
      current: 'temperature_2m,weather_code',
      daily: 'temperature_2m_min,temperature_2m_max,precipitation_probability_max',
      timezone: 'UTC',
      forecast_days: '1',
    });
    const previsao = await pedido(`${previsaoUrl}?${p}`);
    if (!previsao.ok) falha(`previsão (${await motivo(previsao)})`);
    else {
      const dados = await previsao.json();
      ok(`previsão de Ponta Delgada: ${dados.current?.temperature_2m} °C, chuva ${dados.daily?.precipitation_probability_max?.[0]} %`);
    }

    const g = new URLSearchParams({ name: 'Ponta Delgada', count: '1', language: 'pt' });
    const geocoding = await pedido(`${geocodingUrl}?${g}`);
    if (!geocoding.ok) falha(`geocoding (${await motivo(geocoding)})`);
    else {
      const [cidade] = (await geocoding.json()).results ?? [];
      if (cidade) ok(`geocoding: ${cidade.name}, ${cidade.country} (${cidade.latitude}, ${cidade.longitude})`);
      else falha('geocoding sem resultados para «Ponta Delgada»');
    }
  } catch (erro) {
    falha(`ligação ao Open-Meteo (${erro.message})`);
  }
}

async function verificarTomorrow() {
  console.log('\nTomorrow.io');
  if (!env.WEATHER_ALERT_WEBHOOK_SECRET) salta('WEATHER_ALERT_WEBHOOK_SECRET por preencher (Development → Webhooks)');
  else ok('WEATHER_ALERT_WEBHOOK_SECRET preenchido');
  if (!env.TOMORROW_API_KEY) {
    salta('TOMORROW_API_KEY por preencher (opcional)');
    return;
  }
  try {
    const p = new URLSearchParams({
      location: `${PONTA_DELGADA.latitude},${PONTA_DELGADA.longitude}`,
      apikey: env.TOMORROW_API_KEY,
    });
    const r = await pedido(`https://api.tomorrow.io/v4/weather/realtime?${p}`);
    if (r.ok) ok('API key válida (tempo em tempo real de Ponta Delgada)');
    else falha(`API key (HTTP ${r.status})`); // sem o corpo: não ecoar nada que possa trazer a chave
  } catch (erro) {
    falha(`ligação ao Tomorrow.io (${erro.message})`);
  }
}

await verificarSupabase();
await verificarOpenMeteo();
await verificarTomorrow();
console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nTudo o que está configurado responde.');
process.exit(falhas ? 1 : 0);
