// Rotas do histórico da Wardrobe SAPI (contracts/wardrobe-sapi.yaml): HIS-01 (SCRUM-33), HIS-02 (SCRUM-34) e
// HIS-03 (SCRUM-35).
// Valida o FORMATO do pedido (as regras, como a data não poder ser futura, são da Wardrobe PAPI), chama o
// repositório (src/registosUso.js), troca o caminho da foto das peças por miniaturaUrl e responde.
import express from 'express';
import { naoEncontrado, validacao } from '@garms/common';
import { caminhoMiniatura } from '../fotos.js';
import { ordenarUsos } from '../registosUso.js';

const ORIGENS = Object.freeze(['sugestao', 'manual', 'evento']);
const FORMATO_DATA = /^\d{4}-\d{2}-\d{2}$/;
const MAXIMO_CONDICAO = 45;
// DECIMAL(4,1): de -999.9 a 999.9
const LIMITE_TEMPERATURA = 999.9;

const inteiroPositivo = (valor) => Number.isSafeInteger(valor) && valor >= 1;

/** "AAAA-MM-DD" que existe no calendário (recusa 2026-02-30). */
function dataValida(valor) {
  if (typeof valor !== 'string' || !FORMATO_DATA.test(valor)) return false;
  const data = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === valor;
}

/** Corpo do POST /wear-logs → dados limpos, ou 422 com todos os campos errados. */
export function validarRegistoUsoCriar(corpo) {
  if (typeof corpo !== 'object' || corpo === null || Array.isArray(corpo)) {
    throw validacao([{ campo: 'corpo', erro: 'tem de ser um objeto JSON' }]);
  }
  const campos = [];
  const { idUtilizador, idConjunto, dataUso, origem = 'manual', condicaoMeteo = null, temperatura = null } = corpo;

  if (!inteiroPositivo(idUtilizador)) campos.push({ campo: 'idUtilizador', erro: 'tem de ser um inteiro maior ou igual a 1' });
  if (!inteiroPositivo(idConjunto)) campos.push({ campo: 'idConjunto', erro: 'tem de ser um inteiro maior ou igual a 1' });
  if (!dataValida(dataUso)) campos.push({ campo: 'dataUso', erro: 'tem de ser uma data no formato AAAA-MM-DD' });
  if (!ORIGENS.includes(origem)) campos.push({ campo: 'origem', erro: `tem de ser um de: ${ORIGENS.join(', ')}` });
  if (condicaoMeteo !== null && (typeof condicaoMeteo !== 'string' || condicaoMeteo.length > MAXIMO_CONDICAO)) {
    campos.push({ campo: 'condicaoMeteo', erro: `texto até ${MAXIMO_CONDICAO} caracteres, ou null` });
  }
  if (
    temperatura !== null &&
    (typeof temperatura !== 'number' || !Number.isFinite(temperatura) || Math.abs(temperatura) > LIMITE_TEMPERATURA)
  ) {
    campos.push({ campo: 'temperatura', erro: 'tem de ser um número entre -999.9 e 999.9, ou null' });
  }

  if (campos.length) throw validacao(campos);
  return {
    idUtilizador,
    idConjunto,
    dataUso,
    origem,
    condicaoMeteo,
    temperatura: temperatura === null ? null : Math.round(temperatura * 10) / 10,
  };
}

/** Query do GET /wear-logs → { idUtilizador, desde, ate }, ou 422. As regras do período são da Wardrobe PAPI. */
export function validarRegistosUsoListar(query = {}) {
  const campos = [];
  const texto = query.idUtilizador;
  const idUtilizador = typeof texto === 'string' && /^\d+$/.test(texto) ? Number(texto) : NaN;
  if (!Number.isSafeInteger(idUtilizador) || idUtilizador < 1) {
    campos.push({ campo: 'idUtilizador', erro: 'tem de ser um inteiro maior ou igual a 1' });
  }
  if (!dataValida(query.from)) campos.push({ campo: 'from', erro: 'tem de ser uma data no formato AAAA-MM-DD' });
  if (!dataValida(query.to)) campos.push({ campo: 'to', erro: 'tem de ser uma data no formato AAAA-MM-DD' });
  if (!campos.length && query.from > query.to) campos.push({ campo: 'from', erro: 'não pode ser depois de to' });
  if (campos.length) throw validacao(campos);
  return { idUtilizador, desde: query.from, ate: query.to };
}

/**
 * Query do GET /wear-logs/aggregates → { idUtilizador, desde }, ou 422. from é opcional (sem ele, contam-se
 * todos os registos); o período (30 ou 90 dias) é escolhido pela Wardrobe PAPI.
 */
export function validarAgregadosUso(query = {}) {
  const campos = [];
  const texto = query.idUtilizador;
  const idUtilizador = typeof texto === 'string' && /^\d+$/.test(texto) ? Number(texto) : NaN;
  if (!Number.isSafeInteger(idUtilizador) || idUtilizador < 1) {
    campos.push({ campo: 'idUtilizador', erro: 'tem de ser um inteiro maior ou igual a 1' });
  }
  if (query.from !== undefined && !dataValida(query.from)) {
    campos.push({ campo: 'from', erro: 'tem de ser uma data no formato AAAA-MM-DD' });
  }
  if (campos.length) throw validacao(campos);
  return { idUtilizador, desde: query.from ?? null };
}

/** Peças com foto → PecaNoConjunto ({ idPeca, eliminada, miniaturaUrl }). */
async function anexarMiniaturas(pecas, fotos) {
  const miniaturas = pecas.map((p) => (p.foto ? caminhoMiniatura(p.foto) : null));
  const caminhos = miniaturas.filter((c) => c !== null);
  const links = caminhos.length ? await fotos.assinar(caminhos) : new Map();
  return pecas.map(({ idPeca, eliminada }, i) => ({
    idPeca,
    eliminada,
    miniaturaUrl: miniaturas[i] ? (links.get(miniaturas[i]) ?? null) : null,
  }));
}

/**
 * @param {ReturnType<typeof import('../registosUso.js').criarRepositorioRegistosUso>} registosUso
 * @param {{ assinar: (caminhos: string[]) => Promise<Map<string, string>> }} fotos
 */
export function rotasRegistosUso(registosUso, fotos) {
  const router = express.Router();

  // HIS-02: registos do utilizador entre from e to (inclusive), do mais recente para o mais antigo. 200 | 422
  router.get('/wear-logs', async (req, res) => {
    const { idUtilizador, desde, ate } = validarRegistosUsoListar(req.query);
    const registos = await registosUso.listar(idUtilizador, { desde, ate });
    // Todas as miniaturas assinadas de uma vez (um só pedido ao bucket)
    const todas = await anexarMiniaturas(registos.flatMap((r) => r.pecas), fotos);
    let i = 0;
    res.json(registos.map((r) => ({ ...r, pecas: r.pecas.map(() => todas[i++]) })));
  });

  // HIS-03: peças mais e menos usadas desde from (AgregadoUso). 200 | 422
  router.get('/wear-logs/aggregates', async (req, res) => {
    const { idUtilizador, desde } = validarAgregadosUso(req.query);
    const { maisUsadas, menosUsadas } = ordenarUsos(await registosUso.contarUsosPecas(idUtilizador, desde));
    // Miniaturas das duas listas assinadas de uma vez
    const todas = [...maisUsadas, ...menosUsadas];
    const miniaturas = await anexarMiniaturas(todas.map((u) => ({ ...u, eliminada: false })), fotos);
    const usoPeca = (u, i) => ({
      peca: { idPeca: u.idPeca, nome: u.nome, miniaturaUrl: miniaturas[i].miniaturaUrl },
      vezes: u.vezes,
    });
    res.json({
      maisUsadas: maisUsadas.map((u, i) => usoPeca(u, i)),
      menosUsadas: menosUsadas.map((u, i) => usoPeca(u, maisUsadas.length + i)),
    });
  });
  
  // HIS-01: grava RegistoUso + RegistoUsoPeca (copia o nome e as peças do conjunto). 201 | 404 | 422
  router.post('/wear-logs', async (req, res) => {
    const dados = validarRegistoUsoCriar(req.body);
    const registo = await registosUso.criar(dados);
    if (!registo) throw naoEncontrado();
    res.status(201).json({ ...registo, pecas: await anexarMiniaturas(registo.pecas, fotos) });
  });

  return router;
}