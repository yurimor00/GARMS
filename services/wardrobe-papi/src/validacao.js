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
