// Rotas do histórico da Wardrobe SAPI (contracts/wardrobe-sapi.yaml): HIS-01 (SCRUM-33).
// Valida o FORMATO do pedido (as regras, como a data não poder ser futura, são da Wardrobe PAPI), chama o
// repositório (src/registosUso.js), troca o caminho da foto das peças por miniaturaUrl e responde.
import express from 'express';
import { naoEncontrado, validacao } from '@garms/common';
import { caminhoMiniatura } from '../fotos.js';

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

  // HIS-01: grava RegistoUso + RegistoUsoPeca (copia o nome e as peças do conjunto). 201 | 404 | 422
  router.post('/wear-logs', async (req, res) => {
    const dados = validarRegistoUsoCriar(req.body);
    const registo = await registosUso.criar(dados);
    if (!registo) throw naoEncontrado();
    res.status(201).json({ ...registo, pecas: await anexarMiniaturas(registo.pecas, fotos) });
  });

  return router;
}