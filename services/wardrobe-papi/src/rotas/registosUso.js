// Rotas do registo de uso da Wardrobe PAPI (HIS-01, SCRUM-33). Validam o pedido, chamam as regras
// (src/registosUso.js) e respondem. O utilizador vem sempre do X-User-Id (req.idUtilizador).
import express from 'express';
import { validacao } from '@garms/common';
import { objetoDoCorpo } from '../validacao.js';

const FORMATO_DATA = /^\d{4}-\d{2}-\d{2}$/;
const MAXIMO_CONDICAO = 45;

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Data de hoje em UTC ("AAAA-MM-DD"). Recebe o instante para os testes. */
export const hojeUtc = (agora = new Date()) => agora.toISOString().slice(0, 10);

/** "AAAA-MM-DD" que existe no calendário (recusa 2026-02-30). */
function dataValida(valor) {
  if (typeof valor !== 'string' || !FORMATO_DATA.test(valor)) return false;
  const data = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === valor;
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