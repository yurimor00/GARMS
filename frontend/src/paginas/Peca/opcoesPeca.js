// Opções e regras do formulário de uma peça, partilhadas por «Adicionar peça» (F3, SCRUM-113) e pela edição
// no detalhe da peça (F2, SCRUM-112). As regras são as do contrato (PecaCriar / PecaAlterar).

export const MAX_NOME = 45;

export const NOMES_ESTACOES = { primavera: 'Primavera', verao: 'Verão', outono: 'Outono', inverno: 'Inverno' };
export const NOMES_GRUPOS = { temperatura: 'Temperatura', condicao: 'Condições' };

/** Cores que a pessoa pode escolher: corNome e corCodigo do contrato (são dados da peça, não estilos da app). */
export const CORES = [
  { nome: 'preto', rotulo: 'Preto', codigo: '#111827' },
  { nome: 'branco', rotulo: 'Branco', codigo: '#F9FAFB' },
  { nome: 'cinzento', rotulo: 'Cinzento', codigo: '#6B7280' },
  { nome: 'bege', rotulo: 'Bege', codigo: '#D6C7A1' },
  { nome: 'castanho', rotulo: 'Castanho', codigo: '#7C4A2D' },
  { nome: 'azul-marinho', rotulo: 'Azul-marinho', codigo: '#1E3A8A' },
  { nome: 'azul', rotulo: 'Azul', codigo: '#2563EB' },
  { nome: 'verde', rotulo: 'Verde', codigo: '#2F5D50' },
  { nome: 'amarelo', rotulo: 'Amarelo', codigo: '#FACC15' },
  { nome: 'laranja', rotulo: 'Laranja', codigo: '#EA580C' },
  { nome: 'vermelho', rotulo: 'Vermelho', codigo: '#B91C1C' },
  { nome: 'rosa', rotulo: 'Rosa', codigo: '#F9A8D4' },
];

/** «azul-marinho» → «Azul-marinho» (para cores que não estão na lista, ex.: peças antigas). */
export const rotuloDaCor = (nome) => CORES.find((c) => c.nome === nome)?.rotulo ?? nome.charAt(0).toUpperCase() + nome.slice(1);

/** Estações pela ordem do ano: «Primavera, Verão»; com as quatro, «Todo o ano». */
export function textoEstacoes(estacao = []) {
  const ordem = Object.keys(NOMES_ESTACOES);
  if (ordem.every((e) => estacao.includes(e))) return 'Todo o ano';
  return ordem
    .filter((e) => estacao.includes(e))
    .map((e) => NOMES_ESTACOES[e])
    .join(', ');
}

/** Os erros da API usam corNome / corCodigo; no formulário é um só campo («cor»). */
export const campoDoFormulario = (campo) => (campo === 'corNome' || campo === 'corCodigo' ? 'cor' : campo);

/** Junta ou retira um valor de uma lista (caixas de seleção). */
export const alternar = (lista, valor) => (lista.includes(valor) ? lista.filter((v) => v !== valor) : [...lista, valor]);

/** Erros dos campos dos detalhes (nome, categoria, cor, estação), antes de enviar à API. */
export function errosDosDetalhes({ nome, idCategoria, cor, estacao }) {
  const erros = {};
  if (!nome.trim()) erros.nome = 'Escreve o nome da peça.';
  else if (nome.trim().length > MAX_NOME) erros.nome = `O nome tem de ter no máximo ${MAX_NOME} caracteres.`;
  if (!idCategoria) erros.idCategoria = 'Escolhe a categoria.';
  if (!cor) erros.cor = 'Escolhe a cor.';
  if (!estacao.length) erros.estacao = 'Escolhe pelo menos uma estação.';
  return erros;
}

/** Erros 422 da API ({ campos: [{ campo, erro }] }) → { campoDoFormulario: mensagem }. */
export function errosDaApi(campos = []) {
  const erros = {};
  for (const { campo, erro } of campos) erros[campoDoFormulario(campo)] = erro;
  return erros;
}

const mesmos = (a, b) => a.length === b.length && a.every((v) => b.includes(v));

/**
 * Só os campos que mudaram, para o PATCH (WDB-04: «só os campos alterados»).
 * @param peca a Peca como veio de GET /pieces/{idPeca}
 * @param valores os valores do formulário ({ nome, idCategoria, cor: { nome, codigo }, estacao, etiquetasMeteo })
 */
export function alteracoesDaPeca(peca, valores) {
  const mudou = {};
  const nome = valores.nome.trim();
  if (nome !== peca.nome) mudou.nome = nome;
  if (Number(valores.idCategoria) !== peca.categoria.idCategoria) mudou.idCategoria = Number(valores.idCategoria);
  if (valores.cor.nome !== peca.corNome || valores.cor.codigo !== peca.corCodigo) {
    mudou.corNome = valores.cor.nome;
    mudou.corCodigo = valores.cor.codigo;
  }
  if (!mesmos(valores.estacao, peca.estacao)) mudou.estacao = valores.estacao;
  const etiquetasAntes = peca.etiquetasMeteo.map((e) => e.idEtiquetaMeteorologica);
  if (!mesmos(valores.etiquetasMeteo, etiquetasAntes)) mudou.etiquetasMeteo = valores.etiquetasMeteo;
  return mudou;
}