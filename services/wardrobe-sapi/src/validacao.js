// Validação dos pedidos da Wardrobe SAPI (contracts/wardrobe-sapi.yaml), escrita à mão como na User SAPI:
// evita-se uma biblioteca nova. Cada função junta TODOS os erros em `campos` (formato do 422 VALIDACAO)
// e devolve os valores já limpos, só com os campos do contrato (o resto é ignorado).
//
// Aqui só se valida o FORMATO. As regras de negócio (ex.: o que acontece a uma peça eliminada) são da
// Wardrobe PAPI.
import { validacao } from '@garms/common';
import { ESTACOES } from './dominio.js';

const TAMANHO_PAGINA = { omissao: 24, maximo: 100 };
// Limite de ids por pedido em GET /pieces?ids= (validar a posse das peças de um conjunto, OTF-03/04)
const MAXIMO_IDS = 100;

/**
 * Inteiro ≥ 1 vindo do URL (texto). Recusa "abc", "0", "7.5", "1e3", "-2" e parâmetros repetidos.
 * @returns {number | undefined}
 */
function inteiroPositivo(valor, campo, campos) {
  const id = typeof valor === 'string' && /^\d+$/.test(valor) ? Number(valor) : NaN;
  if (!Number.isSafeInteger(id) || id < 1) {
    campos.push({ campo, erro: 'tem de ser um inteiro maior ou igual a 1' });
    return undefined;
  }
  return id;
}

/** Texto opcional do URL, sem espaços nas pontas; vazio conta como «não enviado». */
function textoOpcional(valor, campo, maximo, campos) {
  if (valor === undefined) return undefined;
  if (typeof valor !== 'string') {
    campos.push({ campo, erro: 'tem de ser texto' });
    return undefined;
  }
  const limpo = valor.trim();
  if (limpo === '') return undefined;
  if (limpo.length > maximo) {
    campos.push({ campo, erro: `máximo ${maximo} caracteres` });
    return undefined;
  }
  return limpo;
}

/** Parâmetro idUtilizador (obrigatório em quase todas as rotas: dono dos dados, vem da PAPI). */
export function validarIdUtilizador(query) {
  const campos = [];
  const idUtilizador = inteiroPositivo(query.idUtilizador, 'idUtilizador', campos);
  if (campos.length) throw validacao(campos);
  return idUtilizador;
}

/** Rotas /pieces/{idPeca}: o id da peça (caminho) e o dono (query). */
export function validarPecaDoUtilizador(params, query) {
  const campos = [];
  const idPeca = inteiroPositivo(params.idPeca, 'idPeca', campos);
  const idUtilizador = inteiroPositivo(query.idUtilizador, 'idUtilizador', campos);
  if (campos.length) throw validacao(campos);
  return { idPeca, idUtilizador };
}

/** GET /pieces: idUtilizador, filtros opcionais e paginação. */
export function validarFiltrosPecas(query) {
  const campos = [];
  const filtros = { idUtilizador: inteiroPositivo(query.idUtilizador, 'idUtilizador', campos) };

  // ids=12,18,31: lista de idPeca sem repetidos
  if (query.ids !== undefined) {
    const partes = typeof query.ids === 'string' ? query.ids.split(',').map((p) => p.trim()) : [''];
    const ids = [];
    for (const parte of partes) {
      const id = inteiroPositivo(parte, 'ids', []);
      if (id === undefined) {
        ids.length = 0;
        campos.push({ campo: 'ids', erro: 'lista de inteiros maiores ou iguais a 1, separados por vírgulas' });
        break;
      }
      if (!ids.includes(id)) ids.push(id);
    }
    if (ids.length > MAXIMO_IDS) {
      campos.push({ campo: 'ids', erro: `máximo ${MAXIMO_IDS} ids` });
    } else if (ids.length) {
      filtros.ids = ids;
    }
  }

  const q = textoOpcional(query.q, 'q', 45, campos);
  if (q !== undefined) filtros.q = q;

  if (query.idCategoria !== undefined) {
    const idCategoria = inteiroPositivo(query.idCategoria, 'idCategoria', campos);
    if (idCategoria !== undefined) filtros.idCategoria = idCategoria;
  }

  if (query.estacao !== undefined) {
    if (ESTACOES.includes(query.estacao)) filtros.estacao = query.estacao;
    else campos.push({ campo: 'estacao', erro: `tem de ser um de: ${ESTACOES.join(', ')}` });
  }

  const corNome = textoOpcional(query.corNome, 'corNome', 45, campos);
  if (corNome !== undefined) filtros.corNome = corNome;

  if (query.favorita !== undefined) {
    if (query.favorita === 'true' || query.favorita === 'false') filtros.favorita = query.favorita === 'true';
    else campos.push({ campo: 'favorita', erro: 'tem de ser true ou false' });
  }

  filtros.page = 1;
  if (query.page !== undefined) {
    filtros.page = inteiroPositivo(query.page, 'page', campos);
  }

  filtros.size = TAMANHO_PAGINA.omissao;
  if (query.size !== undefined) {
    const size = inteiroPositivo(query.size, 'size', campos);
    if (size !== undefined && size > TAMANHO_PAGINA.maximo) {
      campos.push({ campo: 'size', erro: `máximo ${TAMANHO_PAGINA.maximo}` });
    }
    filtros.size = size;
  }

  if (campos.length) throw validacao(campos);
  return filtros;
}
