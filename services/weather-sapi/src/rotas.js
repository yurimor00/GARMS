// Rotas da Weather SAPI (contracts/weather-sapi.yaml 2.0.3). Só validam o pedido e chamam o serviço.
import { Router } from 'express';
import { ErroApi, validacao } from '@garms/common';
import { RAIO_KM } from './cobertura.js';
import { coordenadasValidas } from './locais.js';

const semLocalizacao = (mensagem = 'Sem localização.') => new ErroApi(422, 'SEM_LOCALIZACAO', mensagem);

/** "37.74" → 37.74; vazio → undefined; texto que não é número → NaN */
function numero(valor) {
  if (valor === undefined || valor === '') return undefined;
  return typeof valor === 'string' && valor.trim() !== '' ? Number(valor) : Number.NaN;
}

/** latitude e longitude obrigatórias e no intervalo; senão 422 VALIDACAO com os campos. */
function coordenadasObrigatorias(consulta) {
  const latitude = numero(consulta.latitude);
  const longitude = numero(consulta.longitude);
  const campos = [];
  if (latitude === undefined) campos.push({ campo: 'latitude', erro: 'obrigatória' });
  else if (!coordenadasValidas(latitude, 0)) campos.push({ campo: 'latitude', erro: 'tem de ser um número entre -90 e 90' });
  if (longitude === undefined) campos.push({ campo: 'longitude', erro: 'obrigatória' });
  else if (!coordenadasValidas(0, longitude)) {
    campos.push({ campo: 'longitude', erro: 'tem de ser um número entre -180 e 180' });
  }
  if (campos.length) throw validacao(campos);
  return { latitude, longitude };
}

/**
 * @param {ReturnType<typeof import('./meteorologia.js').criarServicoMeteorologia>} meteorologia
 * @param {ReturnType<typeof import('./alertas.js').criarServicoAlertas>} alertas
 * @param {ReturnType<typeof import('./cobertura.js').criarCobertura>} cobertura
 */
export function rotasMeteorologia(meteorologia, alertas, cobertura) {
  const router = Router();

  // SUG-03 (via EAPI), SUG-01/02 (Recommendation Service), HIS-01 (Planner PAPI)
  router.get('/forecast', async (req, res) => {
    const latitude = numero(req.query.latitude);
    const longitude = numero(req.query.longitude);
    const cidade = typeof req.query.cidade === 'string' ? req.query.cidade.trim() : '';

    if (latitude !== undefined || longitude !== undefined) {
      if (latitude === undefined || longitude === undefined) throw semLocalizacao('Faltam a latitude ou a longitude.');
      const campos = [];
      if (!coordenadasValidas(latitude, 0)) campos.push({ campo: 'latitude', erro: 'tem de ser um número entre -90 e 90' });
      if (!coordenadasValidas(0, longitude)) campos.push({ campo: 'longitude', erro: 'tem de ser um número entre -180 e 180' });
      if (campos.length) throw validacao(campos);
      return res.json(await meteorologia.previsao(latitude, longitude));
    }

    if (cidade) {
      // A primeira cidade do geocoding (a mais relevante para o Open-Meteo)
      const [encontrada] = await meteorologia.procurarCidades(cidade);
      if (!encontrada) throw semLocalizacao('Cidade não encontrada.');
      return res.json(await meteorologia.previsao(encontrada.latitude, encontrada.longitude));
    }

    throw semLocalizacao();
  });

  // SUG-04 (via EAPI): ecrã «Choose city». Decisão «Só cidades com alertas»: procura só nas cidades com alertas
  // (TOMORROW_LOCAIS), não no geocoding do Open-Meteo
  router.get('/geocoding', (req, res) => {
    const texto = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (texto.length < 2) throw new ErroApi(422, 'PESQUISA_CURTA', 'Pesquisa com menos de 2 letras.');
    res.json(cobertura.procurar(texto));
  });

  // SUG-05 (Account PAPI, antes de gravar a localização): a cidade com alertas mais próxima, até RAIO_KM
  router.get('/locations/nearest', (req, res) => {
    const { latitude, longitude } = coordenadasObrigatorias(req.query);
    const cidade = cobertura.maisProxima(latitude, longitude);
    if (!cidade) throw new ErroApi(404, 'NAO_ENCONTRADO', `Não há alertas meteorológicos a menos de ${RAIO_KM} km.`);
    res.json(cidade);
  });

  // SUG-07 (via EAPI, depois de validar a assinatura): alerta do Tomorrow.io → weather.alert
  router.post('/alerts', async (req, res) => {
    res.status(202).json(await alertas.registar(req.body));
  });

  // SUG-06 (EAPI, quando alguém se liga ao /ws): alertas ainda ativos no local (decisão «Alertas ativos guardados
  // no Redis»)
  router.get('/alerts/active', async (req, res) => {
    const { latitude, longitude } = coordenadasObrigatorias(req.query);
    res.json(await alertas.ativos(latitude, longitude));
  });

  // CronJob do Kubernetes, de 30 em 30 min (deploy/k8s/weather-sapi.yaml)
  router.post('/jobs/refresh-forecasts', async (req, res) => {
    res.status(202).json(await meteorologia.atualizarSeguidos());
  });

  return router;
}
