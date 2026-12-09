// Dados iniciais do modo de dados falsos, no formato dos schemas de contracts/openapi.yaml.
// O catálogo é o dos seeds da BD (database/seeds). Podem acrescentar-se peças e conjuntos à vontade.

/** Miniatura falsa: um quadrado com a cor da peça (sem pedidos à internet). */
export function miniatura(corCodigo, letra = '') {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">` +
    `<rect width="200" height="200" fill="${corCodigo}"/>` +
    `<text x="100" y="118" font-family="sans-serif" font-size="56" text-anchor="middle" fill="#ffffff" opacity=".85">${letra}</text>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const CATALOGO = {
  categorias: [
    { idCategoria: 1, nome: 'Partes de cima' },
    { idCategoria: 2, nome: 'Partes de baixo' },
    { idCategoria: 3, nome: 'Casacos' },
    { idCategoria: 4, nome: 'Vestidos' },
    { idCategoria: 5, nome: 'Calçado' },
  ],
  estacoes: ['primavera', 'verao', 'outono', 'inverno'],
  estilos: ['casual', 'minimalista', 'classico', 'elegante', 'desportivo', 'streetwear', 'boho'],
  etiquetasMeteo: [
    { idEtiquetaMeteorologica: 1, codigo: 'frio', nomeApresentado: 'Frio', grupo: 'temperatura' },
    { idEtiquetaMeteorologica: 2, codigo: 'fresco', nomeApresentado: 'Fresco', grupo: 'temperatura' },
    { idEtiquetaMeteorologica: 3, codigo: 'ameno', nomeApresentado: 'Ameno', grupo: 'temperatura' },
    { idEtiquetaMeteorologica: 4, codigo: 'quente', nomeApresentado: 'Quente', grupo: 'temperatura' },
    { idEtiquetaMeteorologica: 5, codigo: 'muito_quente', nomeApresentado: 'Muito quente', grupo: 'temperatura' },
    { idEtiquetaMeteorologica: 6, codigo: 'impermeavel', nomeApresentado: 'Impermeável', grupo: 'condicao' },
    { idEtiquetaMeteorologica: 7, codigo: 'corta_vento', nomeApresentado: 'Corta-vento', grupo: 'condicao' },
    { idEtiquetaMeteorologica: 8, codigo: 'respiravel', nomeApresentado: 'Respirável', grupo: 'condicao' },
    { idEtiquetaMeteorologica: 9, codigo: 'isolante', nomeApresentado: 'Isolante', grupo: 'condicao' },
  ],
};

const categoria = (id) => CATALOGO.categorias.find((c) => c.idCategoria === id);
const etiquetas = (...ids) => CATALOGO.etiquetasMeteo.filter((e) => ids.includes(e.idEtiquetaMeteorologica));

function peca(idPeca, nome, idCategoria, corNome, corCodigo, estacao, idsEtiquetas, extra = {}) {
  return {
    idPeca,
    nome,
    categoria: categoria(idCategoria),
    estacao,
    corNome,
    corCodigo,
    miniaturaUrl: miniatura(corCodigo, nome[0]),
    favorita: false,
    fotoUrl: miniatura(corCodigo, nome[0]),
    estadoFoto: 'processada',
    etiquetasMeteo: etiquetas(...idsEtiquetas),
    dataCriado: '2026-11-02T18:20:00Z',
    usos: 0,
    ...extra,
  };
}

/** Peças completas (schema Peca). A lista (PecaResumo) é gerada a partir destas. */
export function pecasIniciais() {
  return [
    peca(42, 'Casaco impermeável', 3, 'azul-marinho', '#1E3A8A', ['outono', 'inverno'], [2, 6, 7], { favorita: true, usos: 5 }),
    peca(43, 'Camisola de lã', 1, 'cinzento', '#6B7280', ['outono', 'inverno'], [1, 9], { usos: 3 }),
    peca(44, 'T-shirt branca', 1, 'branco', '#D1D5DB', ['primavera', 'verao'], [4, 8], { usos: 8 }),
    peca(45, 'Calças de ganga', 2, 'azul', '#2563EB', ['primavera', 'outono', 'inverno'], [2, 3], { favorita: true, usos: 6 }),
    peca(46, 'Calções de linho', 2, 'bege', '#D6C7A1', ['verao'], [4, 5, 8]),
    peca(47, 'Vestido floral', 4, 'verde', '#2F5D50', ['primavera', 'verao'], [3, 4]),
    peca(48, 'Botas de chuva', 5, 'preto', '#111827', ['outono', 'inverno'], [1, 2, 6], { usos: 2 }),
    peca(49, 'Sapatilhas', 5, 'branco', '#E5E7EB', ['primavera', 'verao', 'outono'], [3, 4, 8], { usos: 10 }),
    peca(50, 'Sobretudo', 3, 'camel', '#B08D57', ['inverno'], [1, 9]),
    peca(51, 'Camisa de algodão', 1, 'azul-claro', '#93C5FD', ['primavera', 'verao', 'outono'], [3, 8]),
    // SCRUM-111: mais peças (24 no total) para o catálogo ter mais de uma página e se ver o «Carregar mais»
    peca(52, 'Pólo', 1, 'azul-marinho', '#1F3A5F', ['primavera', 'verao'], [3, 4, 8]),
    peca(53, 'Camisola de gola alta', 1, 'creme', '#EDE4D3', ['outono', 'inverno'], [1, 2, 9]),
    peca(54, 'Top de alças', 1, 'terracota', '#D97B58', ['verao'], [4, 5, 8]),
    peca(55, 'Sweatshirt', 1, 'verde-salva', '#86A890', ['primavera', 'outono', 'inverno'], [2, 3]),
    peca(56, 'Chinos', 2, 'azul-marinho', '#2E4A6B', ['primavera', 'verao', 'outono', 'inverno'], [2, 3]),
    peca(57, 'Saia plissada', 2, 'mostarda', '#C9A227', ['primavera', 'outono'], [3]),
    peca(58, 'Calças de fato de treino', 2, 'cinzento-escuro', '#374151', ['primavera', 'verao', 'outono', 'inverno'], [2, 3, 8]),
    peca(59, 'Blusão de ganga', 3, 'azul', '#5B7FA6', ['primavera', 'outono'], [2, 3, 7]),
    peca(60, 'Corta-vento', 3, 'verde-escuro', '#264D3B', ['primavera', 'outono'], [2, 6, 7]),
    peca(61, 'Parka acolchoada', 3, 'preto', '#1F2937', ['inverno'], [1, 6, 9]),
    peca(62, 'Vestido de malha', 4, 'cinzento', '#9CA3AF', ['outono', 'inverno'], [1, 2, 9]),
    peca(63, 'Vestido de verão', 4, 'amarelo', '#F2D16B', ['verao'], [4, 5, 8]),
    peca(64, 'Sandálias', 5, 'castanho', '#8B5E3C', ['verao'], [4, 5, 8]),
    peca(65, 'Botins de camurça', 5, 'camel', '#A47148', ['outono', 'inverno'], [1, 2]),
  ];
}

/** Conjuntos (schema Conjunto), referenciando as peças por idPeca. */
export function conjuntosIniciais() {
  return [
    { idConjunto: 9, nome: 'Ida à faculdade', codigoEstilo: 'casual', conjuntoFavorito: true, idsPecas: [43, 45, 49], usos: 3 },
    { idConjunto: 10, nome: 'Dia de chuva', codigoEstilo: 'casual', conjuntoFavorito: false, idsPecas: [42, 45, 48], usos: 2 },
    { idConjunto: 11, nome: 'Verão na praia', codigoEstilo: 'boho', conjuntoFavorito: false, idsPecas: [44, 46, 49], usos: 0 },
  ];
}

export function contaInicial(nome = 'Sara Freire', email = 'sara@exemplo.pt') {
  return { idUtilizador: 7, nome, email, fotoPerfilUrl: null, dataCriado: '2026-10-01T10:00:00Z' };
}

export function preferenciasIniciais() {
  return {
    estilos: ['casual', 'minimalista'],
    priorizarFavorito: true,
    evitarRepeticao: true,
    aprenderComUso: true,
    localizacaoAtiva: false,
    cidade: 'Ponta Delgada',
    notificacoesAtivas: true,
  };
}

/** Cidades do «Escolher cidade» (schema Cidade do GET /locations). */
export const CIDADES = [
  { cidade: 'Ponta Delgada', pais: 'Portugal', latitude: 37.74, longitude: -25.67 },
  { cidade: 'Angra do Heroísmo', pais: 'Portugal', latitude: 38.65, longitude: -27.22 },
  { cidade: 'Lisboa', pais: 'Portugal', latitude: 38.72, longitude: -9.14 },
  { cidade: 'Porto', pais: 'Portugal', latitude: 41.15, longitude: -8.61 },
];

export const METEOROLOGIA = {
  temperatura: 17.5,
  estado: 'chuva',
  min: 14.0,
  max: 19.0,
  chuva: 70,
  atualizadoEm: '2026-11-19T08:00:00Z',
};

export const PROXIMOS_EVENTOS = [
  { idEvento: 15, titulo: 'Jantar de curso', dataEvento: '2026-12-12', horaInicio: '20:00', local: 'Ponta Delgada', nota: 'Levar casaco', conjunto: null },
];

/** Sugestões que o «Trocar» vai alternando (schema Sugestao, sem idSugestao/estado/dataAlvo). */
export const SUGESTOES = [
  { descricao: 'Casual para dia de chuva', motivos: ['Chuva prevista: peça impermeável', 'Estilo preferido: casual'], idsPecas: [42, 45, 48], idConjunto: 10 },
  { descricao: 'Confortável e quente', motivos: ['Temperatura fresca: camisola de lã', 'Não usada nos últimos 7 dias'], idsPecas: [43, 45, 49], idConjunto: null },
  { descricao: 'Clássico para a tarde', motivos: ['Estilo preferido: minimalista', 'Peça favorita'], idsPecas: [51, 45, 48], idConjunto: null },
];
