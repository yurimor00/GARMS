// Rotas do histórico da Wardrobe PAPI: registar (HIS-01, SCRUM-33), consultar (HIS-02, SCRUM-34) e ver as
// estatísticas (HIS-03, SCRUM-35). Validam o pedido, chamam as regras (src/registosUso.js) e respondem.
// O utilizador vem sempre do X-User-Id (req.idUtilizador).
import express from 'express';
import { validacao } from '@garms/common';
import { objetoDoCorpo } from '../validacao.js';

const FORMATO_DATA = /^\d{4}-\d{2}-\d{2}$/;
const MAXIMO_CONDICAO = 45;
// HIS-02: o histórico devolve no máximo 92 dias de cada vez (contrato)
export const MAXIMO_DIAS = 92;
const DIA_MS = 24 * 60 * 60 * 1000;

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Data de hoje em UTC ("AAAA-MM-DD"). Recebe o instante para os testes. */
export const hojeUtc = (agora = new Date()) => agora.toISOString().slice(0, 10);

/** "AAAA-MM-DD" que existe no calendário (recusa 2026-02-30). */
function dataValida(valor) {
  if (typeof valor !== 'string' || !FORMATO_DATA.test(valor)) return false;
  const data = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === valor;
}

/** "AAAA-MM-DD" + n dias (n pode ser negativo). */
function somarDias(data, n) {
  return new Date(Date.parse(`${data}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
}

/** Semana atual em UTC, de segunda a domingo: { desde, ate }. Recebe o instante para os testes. */
export function semanaUtc(agora = new Date()) {
  const hoje = hojeUtc(agora);
  const diaDaSemana = (new Date(`${hoje}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = segunda
  const desde = somarDias(hoje, -diaDaSemana);
  return { desde, ate: somarDias(desde, 6) };
}

/**
 * Query do GET /wear-logs → { desde, ate }, ou 422 com os campos errados.
 * - Sem from nem to: a semana atual (segunda a domingo).
 * - Só um dos dois: a semana que começa (from) ou acaba (to) nessa data.
 * - from não pode ser depois de to, e o período tem no máximo 92 dias.
 */
export function validarPeriodo(query = {}, agora = new Date()) {
  const campos = [];
  let { from, to } = query;
  if (from === undefined && to === undefined) ({ desde: from, ate: to } = semanaUtc(agora));

  if (from !== undefined && !dataValida(from)) campos.push({ campo: 'from', erro: 'tem de ser uma data no formato AAAA-MM-DD' });
  if (to !== undefined && !dataValida(to)) campos.push({ campo: 'to', erro: 'tem de ser uma data no formato AAAA-MM-DD' });
  if (campos.length) throw validacao(campos);

  if (from === undefined) from = somarDias(to, -6);
  if (to === undefined) to = somarDias(from, 6);
  if (from > to) throw validacao([{ campo: 'from', erro: 'não pode ser depois de to' }]);
  const dias = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DIA_MS) + 1;
  if (dias > MAXIMO_DIAS) throw validacao([{ campo: 'to', erro: `o período tem no máximo ${MAXIMO_DIAS} dias` }]);
  return { desde: from, ate: to };
}

// HIS-03: períodos das estatísticas e quantos dias tem cada um (contando com hoje)
export const PERIODOS_ESTATISTICAS = Object.freeze({ '30d': 30, '90d': 90 });

/**
 * Query do GET /wear-logs/stats → { periodo, desde }, ou 422. periodo: 30d (por omissão) ou 90d.
 * desde é o primeiro dia do período, em UTC: com 30d, hoje e os 29 dias antes.
 */
export function validarPeriodoEstatisticas(query = {}, agora = new Date()) {
  const { periodo = '30d' } = query;
  if (typeof periodo !== 'string' || !Object.hasOwn(PERIODOS_ESTATISTICAS, periodo)) {
    throw validacao([{ campo: 'periodo', erro: 'tem de ser 30d ou 90d' }]);
  }
  return { periodo, desde: somarDias(hojeUtc(agora), -(PERIODOS_ESTATISTICAS[periodo] - 1)) };
}

/**
 * Corpo do POST /wear-logs → { idConjunto, dataUso, condicaoMeteo, temperatura }, ou 422 com os campos errados.
 * - dataUso: hoje por omissão; não pode ser futura (US09: «numa determinada data»).
 * - condicaoMeteo e temperatura: opcionais; a EAPI envia-os quando a data é hoje (o tempo do dia).
 * O "hoje" é o de UTC: nos Açores (UTC-1) a data local nunca passa à frente da de UTC.
 */
export function validarRegistoUsoCriar(corpo, agora = new Date()) {
  const dados = objetoDoCorpo(corpo);
  const campos = [];
  const hoje = hojeUtc(agora);
  const { idConjunto, dataUso = hoje, condicaoMeteo = null, temperatura = null } = dados;

  if (!Number.isSafeInteger(idConjunto) || idConjunto < 1) {
    campos.push({ campo: 'idConjunto', erro: 'tem de ser um inteiro maior ou igual a 1' });
  }
  if (!dataValida(dataUso)) {
    campos.push({ campo: 'dataUso', erro: 'tem de ser uma data no formato AAAA-MM-DD' });
  } else if (dataUso > hoje) {
    campos.push({ campo: 'dataUso', erro: 'não pode ser uma data futura' });
  }
  if (condicaoMeteo !== null && (typeof condicaoMeteo !== 'string' || condicaoMeteo.length > MAXIMO_CONDICAO)) {
    campos.push({ campo: 'condicaoMeteo', erro: `texto até ${MAXIMO_CONDICAO} caracteres, ou null` });
  }
  if (temperatura !== null && (typeof temperatura !== 'number' || !Number.isFinite(temperatura))) {
    campos.push({ campo: 'temperatura', erro: 'tem de ser um número, ou null' });
  }

  if (campos.length) throw validacao(campos);
  return { idConjunto, dataUso, condicaoMeteo, temperatura };
}

/**
 * @param {ReturnType<typeof import('../registosUso.js').criarServicoRegistosUso>} registosUso
 */
export function rotasRegistosUso(registosUso) {
  const router = express.Router();

  // HIS-02: histórico do utilizador no período (semana atual por omissão). 200 | 422 | 503
  router.get(
    '/wear-logs',
    asyncRoute(async (req, res) => {
      const periodo = validarPeriodo(req.query);
      res.json(await registosUso.listar(req.idUtilizador, periodo));
    }),
  );

   // HIS-03: peças mais e menos usadas nos últimos 30 ou 90 dias. 200 | 422 | 503
  router.get(
    '/wear-logs/stats',
    asyncRoute(async (req, res) => {
      const periodo = validarPeriodoEstatisticas(req.query);
      res.json(await registosUso.estatisticas(req.idUtilizador, periodo));
    }),
  );
  
  // HIS-01: regista o conjunto usado numa data e publica planner.outfit.worn. 201 | 404 | 422 | 503
  router.post(
    '/wear-logs',
    asyncRoute(async (req, res) => {
      const dados = validarRegistoUsoCriar(req.body);
      res.status(201).json(await registosUso.registar(req.idUtilizador, dados));
    }),
  );

  return router;
}