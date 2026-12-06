// Validação dos pedidos da Wardrobe SAPI (contracts/wardrobe-sapi.yaml), escrita à mão como na User SAPI:
// evita-se uma biblioteca nova. Cada função junta TODOS os erros em `campos` (formato do 422 VALIDACAO)
// e devolve os valores já limpos, só com os campos do contrato (o resto é ignorado).
//
// Aqui só se valida o FORMATO. As regras de negócio (ex.: o que acontece a uma peça eliminada) são da
// Wardrobe PAPI.
import { validacao } from '@garms/common';
import { ESTACOES, ESTILOS } from './dominio.js';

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

// --- Campos do corpo das peças (PecaCriar / PecaAlterar do contrato) ---------------------------------
// Cada validador recebe o valor e a lista `campos`; devolve o valor limpo, ou acrescenta o erro.

const FORMATO_COR = /^#[0-9A-Fa-f]{6}$/;

function textoDoCorpo(valor, campo, maximo, campos) {
  if (typeof valor !== 'string' || valor.trim() === '') {
    campos.push({ campo, erro: 'texto obrigatório' });
    return undefined;
  }
  const limpo = valor.trim();
  if (limpo.length > maximo) {
    campos.push({ campo, erro: `máximo ${maximo} caracteres` });
    return undefined;
  }
  return limpo;
}

function inteiroDoCorpo(valor, campo, campos) {
  if (!Number.isSafeInteger(valor) || valor < 1) {
    campos.push({ campo, erro: 'tem de ser um inteiro maior ou igual a 1' });
    return undefined;
  }
  return valor;
}

const CAMPOS_PECA = {
  // Caminho devolvido por POST /photos. Aqui só o formato; a posse da foto é vista em fotos.js (404)
  foto: (valor, campos) => textoDoCorpo(valor, 'foto', 255, campos),
  nome: (valor, campos) => textoDoCorpo(valor, 'nome', 45, campos),
  idCategoria: (valor, campos) => inteiroDoCorpo(valor, 'idCategoria', campos),
  estacao: (valor, campos) => {
    const valida =
      Array.isArray(valor) &&
      valor.length > 0 &&
      valor.every((e) => ESTACOES.includes(e)) &&
      new Set(valor).size === valor.length;
    if (!valida) {
      campos.push({ campo: 'estacao', erro: `lista sem repetidos, com pelo menos um de: ${ESTACOES.join(', ')}` });
      return undefined;
    }
    // Pela ordem do SET, para a BD e as respostas ficarem sempre iguais
    return ESTACOES.filter((e) => valor.includes(e));
  },
  corNome: (valor, campos) => textoDoCorpo(valor, 'corNome', 45, campos),
  corCodigo: (valor, campos) => {
    if (typeof valor !== 'string' || !FORMATO_COR.test(valor)) {
      campos.push({ campo: 'corCodigo', erro: 'formato #RRGGBB' });
      return undefined;
    }
    return valor.toUpperCase();
  },
  // Pode ir vazia (peça sem etiquetas)
  etiquetasMeteo: (valor, campos) => {
    const valida =
      Array.isArray(valor) &&
      valor.every((id) => Number.isSafeInteger(id) && id >= 1) &&
      new Set(valor).size === valor.length;
    if (!valida) {
      campos.push({ campo: 'etiquetasMeteo', erro: 'lista de inteiros maiores ou iguais a 1, sem repetidos' });
      return undefined;
    }
    return [...valor];
  },
};

/** O corpo tem de ser um objeto JSON; outra coisa conta como corpo vazio. */
function objetoDoCorpo(corpo) {
  return corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : {};
}

/** POST /pieces (PecaCriarRegisto): idUtilizador + PecaCriar. */
export function validarPecaCriar(corpo) {
  const dados = objetoDoCorpo(corpo);
  const campos = [];
  const peca = { idUtilizador: inteiroDoCorpo(dados.idUtilizador, 'idUtilizador', campos) };

  for (const [campo, validar] of Object.entries(CAMPOS_PECA)) {
    if (campo === 'etiquetasMeteo' && dados[campo] === undefined) {
      peca.etiquetasMeteo = [];
    } else if (dados[campo] === undefined) {
      campos.push({ campo, erro: 'obrigatório' });
    } else {
      peca[campo] = validar(dados[campo], campos);
    }
  }

  if (campos.length) throw validacao(campos);
  return peca;
}

// Data e hora ISO 8601 com fuso (ex.: 2026-11-18T12:00:00Z), como o format: date-time do contrato
const FORMATO_DATA_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

// Campos que só o PATCH aceita (PecaAlterarRegisto): favorita (WDB-05) e eliminadaData (WDB-06)
const CAMPOS_SO_ALTERAR = {
  favorita: (valor, campos) => {
    if (typeof valor !== 'boolean') {
      campos.push({ campo: 'favorita', erro: 'tem de ser true ou false' });
      return undefined;
    }
    return valor;
  },
  // null volta a pôr a peça no catálogo; uma data elimina-a (eliminação lógica)
  eliminadaData: (valor, campos) => {
    if (valor === null) return null;
    const data = typeof valor === 'string' && FORMATO_DATA_HORA.test(valor) ? new Date(valor) : null;
    if (!data || Number.isNaN(data.getTime())) {
      campos.push({ campo: 'eliminadaData', erro: 'data e hora ISO 8601 (ex.: 2026-11-18T12:00:00Z) ou null' });
      return undefined;
    }
    return data;
  },
};

/** PATCH /pieces/{idPeca} (PecaAlterarRegisto): só os campos enviados, pelo menos um. */
export function validarPecaAlterar(corpo) {
  const dados = objetoDoCorpo(corpo);
  const campos = [];
  const alteracoes = {};

  for (const [campo, validar] of Object.entries({ ...CAMPOS_PECA, ...CAMPOS_SO_ALTERAR })) {
    if (dados[campo] !== undefined) alteracoes[campo] = validar(dados[campo], campos);
  }
  if (!campos.length && !Object.keys(alteracoes).length) {
    campos.push({ campo: 'corpo', erro: 'enviar pelo menos um campo para alterar' });
  }

  if (campos.length) throw validacao(campos);
  return alteracoes;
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

// --- Conjuntos (ConjuntoCriarRegisto / ConjuntoAlterarRegisto / filtros OTF-01) ---------------------

const TAMANHO_PAGINA_CONJUNTOS = { omissao: 15, maximo: 100 };

function validarListaPecasConjunto(valor, campos) {
  const valida =
    Array.isArray(valor) &&
    valor.length >= 2 &&
    valor.every((id) => Number.isSafeInteger(id) && id >= 1) &&
    new Set(valor).size === valor.length;
  if (!valida) {
    campos.push({
      campo: 'pecas',
      erro: 'lista de pelo menos 2 inteiros maiores ou iguais a 1, sem repetidos',
    });
    return undefined;
  }
  return [...valor];
}

/** POST /outfits (ConjuntoCriarRegisto): idUtilizador + nome + pecas + codigoEstilo opcional. */
export function validarConjuntoCriar(corpo) {
  const dados = objetoDoCorpo(corpo);
  const campos = [];
  const conjunto = {
    idUtilizador: inteiroDoCorpo(dados.idUtilizador, 'idUtilizador', campos),
  };

  if (dados.nome === undefined) {
    campos.push({ campo: 'nome', erro: 'obrigatório' });
  } else {
    conjunto.nome = textoDoCorpo(dados.nome, 'nome', 45, campos);
  }

  if (dados.codigoEstilo !== undefined) {
    if (dados.codigoEstilo === null) {
      conjunto.codigoEstilo = null;
    } else if (typeof dados.codigoEstilo === 'string' && ESTILOS.includes(dados.codigoEstilo)) {
      conjunto.codigoEstilo = dados.codigoEstilo;
    } else {
      campos.push({ campo: 'codigoEstilo', erro: `tem de ser um de: ${ESTILOS.join(', ')}` });
    }
  }

  if (dados.pecas === undefined) {
    campos.push({ campo: 'pecas', erro: 'obrigatório' });
  } else {
    conjunto.pecas = validarListaPecasConjunto(dados.pecas, campos);
  }

  if (campos.length) throw validacao(campos);
  return conjunto;
}

/** PATCH /outfits/{idConjunto} (ConjuntoAlterarRegisto): só os campos enviados, pelo menos um. */
export function validarConjuntoAlterar(corpo) {
  const dados = objetoDoCorpo(corpo);
  const campos = [];
  const alteracoes = {};

  if (dados.nome !== undefined) {
    alteracoes.nome = textoDoCorpo(dados.nome, 'nome', 45, campos);
  }
  if (dados.codigoEstilo !== undefined) {
    if (dados.codigoEstilo === null) {
      alteracoes.codigoEstilo = null;
    } else if (typeof dados.codigoEstilo === 'string' && ESTILOS.includes(dados.codigoEstilo)) {
      alteracoes.codigoEstilo = dados.codigoEstilo;
    } else {
      campos.push({ campo: 'codigoEstilo', erro: `tem de ser um de: ${ESTILOS.join(', ')}` });
    }
  }
  if (dados.pecas !== undefined) {
    alteracoes.pecas = validarListaPecasConjunto(dados.pecas, campos);
  }
  if (dados.conjuntoFavorito !== undefined) {
    if (typeof dados.conjuntoFavorito !== 'boolean') {
      campos.push({ campo: 'conjuntoFavorito', erro: 'tem de ser true ou false' });
    } else {
      alteracoes.conjuntoFavorito = dados.conjuntoFavorito;
    }
  }

  if (!campos.length && !Object.keys(alteracoes).length) {
    campos.push({ campo: 'corpo', erro: 'enviar pelo menos um campo para alterar' });
  }

  if (campos.length) throw validacao(campos);
  return alteracoes;
}

/** Rotas /outfits/{idConjunto}: o id do conjunto (caminho) e o dono (query). */
export function validarConjuntoDoUtilizador(params, query) {
  const campos = [];
  const idConjunto = inteiroPositivo(params.idConjunto, 'idConjunto', campos);
  const idUtilizador = inteiroPositivo(query.idUtilizador, 'idUtilizador', campos);
  if (campos.length) throw validacao(campos);
  return { idConjunto, idUtilizador };
}

/** GET /outfits: idUtilizador, filtros opcionais e paginação (default size 15). */
export function validarFiltrosConjuntos(query) {
  const campos = [];
  const filtros = {
    idUtilizador: inteiroPositivo(query.idUtilizador, 'idUtilizador', campos),
  };

  if (query.codigoEstilo !== undefined) {
    if (ESTILOS.includes(query.codigoEstilo)) filtros.codigoEstilo = query.codigoEstilo;
    else campos.push({ campo: 'codigoEstilo', erro: `tem de ser um de: ${ESTILOS.join(', ')}` });
  }

  if (query.conjuntoFavorito !== undefined) {
    if (query.conjuntoFavorito === 'true' || query.conjuntoFavorito === 'false') {
      filtros.conjuntoFavorito = query.conjuntoFavorito === 'true';
    } else {
      campos.push({ campo: 'conjuntoFavorito', erro: 'tem de ser true ou false' });
    }
  }

  filtros.page = 1;
  if (query.page !== undefined) {
    filtros.page = inteiroPositivo(query.page, 'page', campos);
  }

  filtros.size = TAMANHO_PAGINA_CONJUNTOS.omissao;
  if (query.size !== undefined) {
    const size = inteiroPositivo(query.size, 'size', campos);
    if (size !== undefined && size > TAMANHO_PAGINA_CONJUNTOS.maximo) {
      campos.push({ campo: 'size', erro: `máximo ${TAMANHO_PAGINA_CONJUNTOS.maximo}` });
    }
    filtros.size = size;
  }

  if (campos.length) throw validacao(campos);
  return filtros;
}
