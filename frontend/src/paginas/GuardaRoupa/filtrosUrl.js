// Filtros do guarda-roupa (F7, SCRUM-117) guardados no URL, para o botão «Voltar» funcionar e o link poder ser
// partilhado: /wardrobe?q=casaco&categoria=3&estacao=inverno&cor=azul&favoritas=1.
// Convertem entre o URL e os parâmetros do WDB-01 GET /pieces (q, idCategoria, estacao, corNome, favorita).

const ESTACOES = ['primavera', 'verao', 'outono', 'inverno'];

/** URLSearchParams → { q, idCategoria, estacao, corNome, favorita }, só com os filtros válidos. */
export function filtrosDoUrl(parametros) {
  const filtros = {};
  const q = parametros.get('q')?.trim();
  if (q) filtros.q = q;
  const categoria = Number(parametros.get('categoria'));
  if (Number.isInteger(categoria) && categoria >= 1) filtros.idCategoria = categoria;
  const estacao = parametros.get('estacao');
  if (ESTACOES.includes(estacao)) filtros.estacao = estacao;
  const cor = parametros.get('cor')?.trim();
  if (cor) filtros.corNome = cor;
  if (parametros.get('favoritas') === '1') filtros.favorita = true;
  return filtros;
}

/** { q, idCategoria, … } → os parâmetros do URL (sem os filtros vazios). */
export function urlDosFiltros(filtros) {
  const parametros = {};
  if (filtros.q) parametros.q = filtros.q;
  if (filtros.idCategoria) parametros.categoria = String(filtros.idCategoria);
  if (filtros.estacao) parametros.estacao = filtros.estacao;
  if (filtros.corNome) parametros.cor = filtros.corNome;
  if (filtros.favorita) parametros.favoritas = '1';
  return parametros;
}

/** Quantos filtros estão escolhidos (o texto da pesquisa conta como um). */
export const contarFiltros = (filtros) => Object.values(filtros).filter((v) => v !== undefined).length;