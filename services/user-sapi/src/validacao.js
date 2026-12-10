// Validação dos pedidos da User SAPI (contracts/user-sapi.yaml 2.0.2), escrita à mão: são poucos campos
// e evita-se uma biblioteca nova. Cada função junta TODOS os erros em `campos` (formato do 422 VALIDACAO)
// e devolve os valores já limpos, só com os campos do contrato (o resto do corpo é ignorado).
import { validacao } from '@garms/common';

// Formato simples x@y.z: o email vem do Auth0, que já o validou; isto só trava lixo óbvio.
const FORMATO_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Texto obrigatório, sem espaços nas pontas, até `maximo` caracteres. Acrescenta o erro a `campos`. */
function textoObrigatorio(valor, campo, maximo, campos) {
  if (typeof valor !== 'string' || valor.trim() === '') {
    campos.push({ campo, erro: 'obrigatório' });
    return undefined;
  }
  const limpo = valor.trim();
  if (limpo.length > maximo) {
    campos.push({ campo, erro: `máximo ${maximo} caracteres` });
    return undefined;
  }
  return limpo;
}

/** GET /users?authSub= */
export function validarAuthSub(query) {
  const campos = [];
  const authSub = textoObrigatorio(query.authSub, 'authSub', 255, campos);
  if (campos.length) throw validacao(campos);
  return authSub;
}

/** GET /users/{idUtilizador}: inteiro ≥ 1 (recusa "abc", "0", "7.5", "1e3"). */
export function validarIdUtilizador(valor) {
  const id = /^\d+$/.test(valor) ? Number(valor) : NaN;
  if (!Number.isSafeInteger(id) || id < 1) {
    throw validacao([{ campo: 'idUtilizador', erro: 'tem de ser um inteiro maior ou igual a 1' }]);
  }
  return id;
}

/** POST /users (UtilizadorCriar): authSub, nome e email. */
export function validarUtilizadorCriar(corpo) {
  const dados = corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : {};
  const campos = [];

  const authSub = textoObrigatorio(dados.authSub, 'authSub', 255, campos);
  const nome = textoObrigatorio(dados.nome, 'nome', 45, campos);
  let email = textoObrigatorio(dados.email, 'email', 255, campos);
  if (email !== undefined && !FORMATO_EMAIL.test(email)) {
    campos.push({ campo: 'email', erro: 'formato inválido' });
    email = undefined;
  }

  if (campos.length) throw validacao(campos);
  return { authSub, nome, email };
}

// --- SCRUM-124: conta e preferências -------------------------------------------------------------

const ESTILOS = ['casual', 'minimalista', 'classico', 'elegante', 'desportivo', 'streetwear', 'boho'];
const MAX_ESTILOS = 3;

const objeto = (corpo) => (corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : {});
const arredondar2 = (n) => Math.round(n * 100) / 100;

/** Texto até `maximo` caracteres ou null (cidade, fotoPerfil). Texto vazio é recusado. */
function textoOuNull(valor, campo, maximo, campos) {
  if (valor === null) return null;
  return textoObrigatorio(valor, campo, maximo, campos);
}

function booleano(valor, campo, campos) {
  if (typeof valor !== 'boolean') {
    campos.push({ campo, erro: 'tem de ser true ou false' });
    return undefined;
  }
  return valor;
}

/** Coordenada entre -limite e limite, ou null; arredondada a 2 casas (NFR-05). */
function coordenada(valor, campo, limite, campos) {
  if (valor === null) return null;
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < -limite || valor > limite) {
    campos.push({ campo, erro: `tem de ser um número entre -${limite} e ${limite}, ou null` });
    return undefined;
  }
  return arredondar2(valor);
}

/** Copia para `limpo` só os campos enviados, validados por `regras` (PATCH: pelo menos um). */
function validarParcial(corpo, regras) {
  const dados = objeto(corpo);
  const campos = [];
  const limpo = {};
  for (const [campo, validar] of Object.entries(regras)) {
    if (Object.hasOwn(dados, campo)) limpo[campo] = validar(dados[campo], campo, campos);
  }
  if (!campos.length && !Object.keys(limpo).length) {
    campos.push({ campo: 'corpo', erro: 'enviar pelo menos um campo para alterar' });
  }
  if (campos.length) throw validacao(campos);
  return limpo;
}

/** PATCH /users/{idUtilizador} (UtilizadorAlterar): nome e/ou fotoPerfil. */
export function validarUtilizadorAlterar(corpo) {
  return validarParcial(corpo, {
    nome: (v, c, campos) => textoObrigatorio(v, c, 45, campos),
    fotoPerfil: (v, c, campos) => textoOuNull(v, c, 255, campos),
  });
}

/** PUT /users/{idUtilizador}/preferences (PreferenciasEstilo): todos os campos obrigatórios. */
export function validarPreferenciasEstilo(corpo) {
  const dados = objeto(corpo);
  const campos = [];

  let estilos = dados.estilos;
  const valida =
    Array.isArray(estilos) &&
    estilos.length <= MAX_ESTILOS &&
    estilos.every((e) => ESTILOS.includes(e)) &&
    new Set(estilos).size === estilos.length;
  if (!valida) {
    campos.push({
      campo: 'estilos',
      erro: `lista sem repetidos, com no máximo ${MAX_ESTILOS} de: ${ESTILOS.join(', ')}`,
    });
    estilos = undefined;
  }
  const priorizarFavorito = booleano(dados.priorizarFavorito, 'priorizarFavorito', campos);
  const evitarRepeticao = booleano(dados.evitarRepeticao, 'evitarRepeticao', campos);
  const aprenderComUso = booleano(dados.aprenderComUso, 'aprenderComUso', campos);

  if (campos.length) throw validacao(campos);
  return { estilos, priorizarFavorito, evitarRepeticao, aprenderComUso };
}

/** PATCH /users/{idUtilizador}/preferences (PreferenciasAlterar): localização e/ou notificações. */
export function validarPreferenciasAlterar(corpo) {
  return validarParcial(corpo, {
    localizacaoAtiva: booleano,
    cidade: (v, c, campos) => textoOuNull(v, c, 45, campos),
    latitude: (v, c, campos) => coordenada(v, c, 90, campos),
    longitude: (v, c, campos) => coordenada(v, c, 180, campos),
    notificacoesAtivas: booleano,
    lembretesEventosAtivos: booleano,
  });
}
