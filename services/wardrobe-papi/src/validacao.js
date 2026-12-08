// Validação dos pedidos da Wardrobe PAPI (contracts/wardrobe-papi.yaml), escrita à mão como nos outros
// serviços. Junta TODOS os erros em `campos` (422 VALIDACAO) e devolve os valores limpos, só com os
// campos do contrato (o resto é ignorado).
//
// A Wardrobe SAPI volta a validar o formato; valida-se aqui na mesma porque a PAPI não confia em quem a
// chama para cumprir o contrato, e assim os erros do utilizador nem chegam à SAPI.
import { CABECALHO_ID_UTILIZADOR, validacao } from '@garms/common';

// SET Peca.estacao (igual ao schema Estacao do contrato)
export const ESTACOES = Object.freeze(['primavera', 'verao', 'outono', 'inverno']);
const TAMANHO_PAGINA = { omissao: 24, maximo: 100 };

/** Inteiro ≥ 1 vindo do URL (texto). Recusa "abc", "0", "7.5", "1e3", "-2" e parâmetros repetidos. */
function inteiroDoUrl(valor, campo, campos) {
  const id = typeof valor === 'string' && /^\d+$/.test(valor) ? Number(valor) : NaN;
  if (!Number.isSafeInteger(id) || id < 1) {
    campos.push({ campo, erro: 'tem de ser um inteiro maior ou igual a 1' });
    return undefined;
  }
  return id;
}

/** Texto opcional do URL, sem espaços nas pontas; vazio conta como «não enviado». */
function textoOpcionalDoUrl(valor, campo, maximo, campos) {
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

/** GET /pieces (WDB-01): filtros opcionais e paginação, só os do contrato da PAPI. */
export function validarFiltrosPecas(query) {
  const campos = [];
  const filtros = {};

  const q = textoOpcionalDoUrl(query.q, 'q', 45, campos);
  if (q !== undefined) filtros.q = q;

  if (query.idCategoria !== undefined) {
    const idCategoria = inteiroDoUrl(query.idCategoria, 'idCategoria', campos);
    if (idCategoria !== undefined) filtros.idCategoria = idCategoria;
  }

  if (query.estacao !== undefined) {
    if (ESTACOES.includes(query.estacao)) filtros.estacao = query.estacao;
    else campos.push({ campo: 'estacao', erro: `tem de ser um de: ${ESTACOES.join(', ')}` });
  }

  const corNome = textoOpcionalDoUrl(query.corNome, 'corNome', 45, campos);
  if (corNome !== undefined) filtros.corNome = corNome;

  if (query.favorita !== undefined) {
    if (query.favorita === 'true' || query.favorita === 'false') filtros.favorita = query.favorita === 'true';
    else campos.push({ campo: 'favorita', erro: 'tem de ser true ou false' });
  }

  filtros.page = query.page === undefined ? 1 : inteiroDoUrl(query.page, 'page', campos);

  filtros.size = TAMANHO_PAGINA.omissao;
  if (query.size !== undefined) {
    filtros.size = inteiroDoUrl(query.size, 'size', campos);
    if (filtros.size > TAMANHO_PAGINA.maximo) campos.push({ campo: 'size', erro: `máximo ${TAMANHO_PAGINA.maximo}` });
  }

  if (campos.length) throw validacao(campos);
  return filtros;
}

// --- Corpo das peças (PecaCriar / PecaAlterar do contrato) --------------------------------------------
// As mesmas regras de formato da Wardrobe SAPI. A existência da categoria e das etiquetas é confirmada
// pela SAPI (422 com o campo, que a PAPI passa para fora).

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

export const CAMPOS_PECA = {
  // Caminho devolvido por POST /photos (ADD-01); a posse da foto é confirmada pela SAPI (404 FOTO_INVALIDA)
  foto: (valor, campos) => textoDoCorpo(valor, 'foto', 255, campos),
  nome: (valor, campos) => textoDoCorpo(valor, 'nome', 45, campos),
  idCategoria: (valor, campos) => {
    if (!Number.isSafeInteger(valor) || valor < 1) {
      campos.push({ campo: 'idCategoria', erro: 'tem de ser um inteiro maior ou igual a 1' });
      return undefined;
    }
    return valor;
  },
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
export function objetoDoCorpo(corpo) {
  return corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : {};
}

/** POST /pieces (PecaCriar). Um idUtilizador no corpo é ignorado: o dono vem do X-User-Id. */
export function validarPecaCriar(corpo) {
  const dados = objetoDoCorpo(corpo);
  const campos = [];
  const peca = {};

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

/**
 * PATCH /pieces/{idPeca} (PecaAlterar): só os campos enviados, pelo menos um. favorita e eliminadaData
 * não fazem parte (têm rotas próprias: PUT /favourite e DELETE) e são ignorados.
 */
export function validarPecaAlterar(corpo) {
  const dados = objetoDoCorpo(corpo);
  const campos = [];
  const alteracoes = {};

  for (const [campo, validar] of Object.entries(CAMPOS_PECA)) {
    if (dados[campo] !== undefined) alteracoes[campo] = validar(dados[campo], campos);
  }
  if (!campos.length && !Object.keys(alteracoes).length) {
    campos.push({ campo: 'corpo', erro: 'enviar pelo menos um campo para alterar' });
  }

  if (campos.length) throw validacao(campos);
  return alteracoes;
}

/** PUT /pieces/{idPeca}/favourite (Favorita): { favorita: true | false }. */
export function validarFavorita(corpo) {
  const { favorita } = objetoDoCorpo(corpo);
  if (typeof favorita !== 'boolean') throw validacao([{ campo: 'favorita', erro: 'tem de ser true ou false' }]);
  return favorita;
}

/** Rotas /pieces/{idPeca}: o id da peça no caminho. */
export function validarIdPeca(params) {
  const campos = [];
  const idPeca = inteiroDoUrl(params.idPeca, 'idPeca', campos);
  if (campos.length) throw validacao(campos);
  return idPeca;
}

/**
 * Middleware: o X-User-Id (idUtilizador que a EAPI tirou do token do Auth0) é obrigatório em todas as
 * rotas da API. Fica em req.idUtilizador. Sem ele, 422: é um erro de quem chama (a EAPI), não do utilizador.
 */
export function exigirIdUtilizador() {
  return (req, _res, next) => {
    const valor = req.get(CABECALHO_ID_UTILIZADOR);
    const id = typeof valor === 'string' && /^\d+$/.test(valor) ? Number(valor) : NaN;
    if (!Number.isSafeInteger(id) || id < 1) {
      return next(validacao([{ campo: CABECALHO_ID_UTILIZADOR, erro: 'tem de ser um inteiro maior ou igual a 1' }]));
    }
    req.idUtilizador = id;
    next();
  };
}

export const ESTILOS_CONJUNTO = Object.freeze([
  'casual',
  'minimalista',
  'classico',
  'elegante',
  'desportivo',
  'streetwear',
  'boho',
]);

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

/** POST /outfits (OTF-03): nome + pecas + codigoEstilo opcional. idUtilizador no corpo é ignorado. */
export function validarConjuntoCriar(corpo) {
  const dados = objetoDoCorpo(corpo);
  const campos = [];
  const conjunto = {};

  if (dados.nome === undefined) {
    campos.push({ campo: 'nome', erro: 'obrigatório' });
  } else {
    conjunto.nome = textoDoCorpo(dados.nome, 'nome', 45, campos);
  }

  if (dados.codigoEstilo !== undefined && dados.codigoEstilo !== null) {
    if (typeof dados.codigoEstilo === 'string' && ESTILOS_CONJUNTO.includes(dados.codigoEstilo)) {
      conjunto.codigoEstilo = dados.codigoEstilo;
    } else {
      campos.push({ campo: 'codigoEstilo', erro: `tem de ser um de: ${ESTILOS_CONJUNTO.join(', ')}` });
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

export function validarIdConjunto(params) {
  const campos = [];
  const idConjunto = inteiroDoUrl(params?.idConjunto, 'idConjunto', campos);
  if (campos.length) throw validacao(campos);
  return idConjunto;
}

/** GET /outfits (OTF-01): codigoEstilo, conjuntoFavorito, page, size (omissão 15, máx 100). */
export function validarFiltrosConjuntos(query = {}) {
  const campos = [];
  const filtros = {};

  if (query.codigoEstilo !== undefined) {
    if (typeof query.codigoEstilo === 'string' && ESTILOS_CONJUNTO.includes(query.codigoEstilo)) {
      filtros.codigoEstilo = query.codigoEstilo;
    } else {
      campos.push({ campo: 'codigoEstilo', erro: `tem de ser um de: ${ESTILOS_CONJUNTO.join(', ')}` });
    }
  }

  if (query.conjuntoFavorito !== undefined) {
    if (query.conjuntoFavorito === 'true' || query.conjuntoFavorito === 'false') {
      filtros.conjuntoFavorito = query.conjuntoFavorito === 'true';
    } else {
      campos.push({ campo: 'conjuntoFavorito', erro: 'tem de ser true ou false' });
    }
  }

  filtros.page = query.page === undefined ? 1 : inteiroDoUrl(query.page, 'page', campos);

  filtros.size = TAMANHO_PAGINA_CONJUNTOS.omissao;
  if (query.size !== undefined) {
    const tamanho = inteiroDoUrl(query.size, 'size', campos);
    if (tamanho !== undefined) {
      filtros.size = tamanho;
      if (tamanho > TAMANHO_PAGINA_CONJUNTOS.maximo) {
        campos.push({ campo: 'size', erro: `máximo ${TAMANHO_PAGINA_CONJUNTOS.maximo}` });
      }
    }
  }

  if (campos.length) throw validacao(campos);
  return filtros;
}

/** PATCH /outfits/{idConjunto} (OTF-04): pelo menos um campo (nome, codigoEstilo ou null, pecas). */
export function validarConjuntoAlterar(corpo) {
  const dados = objetoDoCorpo(corpo);
  const campos = [];
  const alteracoes = {};
  let enviouCampo = false;

  if (dados.nome !== undefined) {
    enviouCampo = true;
    alteracoes.nome = textoDoCorpo(dados.nome, 'nome', 45, campos);
  }

  if (dados.codigoEstilo !== undefined) {
    enviouCampo = true;
    if (dados.codigoEstilo === null) {
      alteracoes.codigoEstilo = null;
    } else if (typeof dados.codigoEstilo === 'string' && ESTILOS_CONJUNTO.includes(dados.codigoEstilo)) {
      alteracoes.codigoEstilo = dados.codigoEstilo;
    } else {
      campos.push({ campo: 'codigoEstilo', erro: `tem de ser null ou um de: ${ESTILOS_CONJUNTO.join(', ')}` });
    }
  }

  if (dados.pecas !== undefined) {
    enviouCampo = true;
    alteracoes.pecas = validarListaPecasConjunto(dados.pecas, campos);
  }

  if (!enviouCampo && !campos.length) {
    campos.push({ campo: 'corpo', erro: 'enviar pelo menos um campo para alterar' });
  }

  if (campos.length) throw validacao(campos);
  return alteracoes;
}

/** PUT /outfits/{idConjunto}/favourite (OTF-06): { conjuntoFavorito: boolean }. */
export function validarConjuntoFavorito(corpo) {
  const { conjuntoFavorito } = objetoDoCorpo(corpo);
  if (typeof conjuntoFavorito !== 'boolean') {
    throw validacao([{ campo: 'conjuntoFavorito', erro: 'tem de ser true ou false' }]);
  }
  return conjuntoFavorito;
}