// Validação dos pedidos da Account PAPI (contracts/account-papi.yaml), escrita à mão como na User SAPI:
// são poucos campos e evita-se uma biblioteca nova. Junta TODOS os erros em `campos` (422 VALIDACAO)
// e devolve os valores limpos, só com os campos do contrato (o resto do corpo é ignorado).
//
// Os dados do POST /accounts vêm do token, já tratados pela EAPI; valida-se na mesma porque a Account
// PAPI não confia em quem a chama para cumprir o contrato (e a User SAPI recusaria com um 422 que
// aqui seria lido como avaria).
import { CABECALHO_ID_UTILIZADOR, validacao } from '@garms/common';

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

/** POST /accounts (ContaResolver): authSub, nome e email. */
export function validarContaResolver(corpo) {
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

/** GET /accounts/{idUtilizador}: inteiro ≥ 1 (recusa "abc", "0", "7.5", "1e3"). */
export function validarIdUtilizador(valor) {
  const id = /^\d+$/.test(valor) ? Number(valor) : NaN;
  if (!Number.isSafeInteger(id) || id < 1) {
    throw validacao([{ campo: 'idUtilizador', erro: 'tem de ser um inteiro maior ou igual a 1' }]);
  }
  return id;
}

// --- SCRUM-124: rotas /me ------------------------------------------------------------------------

const ESTILOS = ['casual', 'minimalista', 'classico', 'elegante', 'desportivo', 'streetwear', 'boho'];
// Regra de negócio do PER-05 (US: «escolher até 3 estilos»). A User SAPI repete-a só como guarda da BD.
const MAX_ESTILOS = 3;

const objeto = (corpo) => (corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : {});

function booleano(valor, campo, campos) {
  if (typeof valor !== 'boolean') {
    campos.push({ campo, erro: 'tem de ser true ou false' });
    return undefined;
  }
  return valor;
}

/**
 * Middleware: o X-User-Id (idUtilizador que a EAPI tirou do token do Auth0) é obrigatório nas rotas
 * /me. Fica em req.idUtilizador. Sem ele, 422: é um erro de quem chama (a EAPI), não do utilizador.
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

/** PATCH /me (ContaAlterar): só o nome, obrigatório, 1 a 45 caracteres. */
export function validarContaAlterar(corpo) {
  const campos = [];
  const nome = textoObrigatorio(objeto(corpo).nome, 'nome', 45, campos);
  if (campos.length) throw validacao(campos);
  return { nome };
}

/** PUT /me/preferences (PreferenciasEstilo): todos os campos obrigatórios. */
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

/** PUT /me/notifications (Notificacoes): notificacoesAtivas obrigatório, booleano. */
export function validarNotificacoes(corpo) {
  const campos = [];
  const notificacoesAtivas = booleano(objeto(corpo).notificacoesAtivas, 'notificacoesAtivas', campos);
  if (campos.length) throw validacao(campos);
  return { notificacoesAtivas };
}

// --- SCRUM-126: localização (SUG-05) -------------------------------------------------------------

const arredondar2 = (n) => Math.round(n * 100) / 100;

/** Coordenada entre -limite e limite, arredondada a 2 casas (NFR-05); null se não vier. */
function coordenada(valor, campo, limite, campos) {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== 'number' || !Number.isFinite(valor) || Math.abs(valor) > limite) {
    campos.push({ campo, erro: `tem de ser um número entre -${limite} e ${limite}` });
    return undefined;
  }
  return arredondar2(valor);
}

/**
 * PUT /me/location (Localizacao). Decisão «Localização guardada no Try again e cidade com coordenadas»:
 * - localizacaoAtiva = true (GPS): latitude e longitude obrigatórias; cidade opcional;
 * - localizacaoAtiva = false (cidade escolhida): cidade obrigatória; coordenadas opcionais (as do
 *   GET /locations), para a Weather SAPI poder seguir o local;
 * - latitude e longitude vão sempre juntas.
 * É um PUT: devolve os quatro campos, com null no que não veio (não fica um GPS antigo com uma cidade nova).
 */
export function validarLocalizacao(corpo) {
  const dados = objeto(corpo);
  const campos = [];

  const localizacaoAtiva = booleano(dados.localizacaoAtiva, 'localizacaoAtiva', campos);
  const cidade =
    dados.cidade === undefined || dados.cidade === null ? null : textoObrigatorio(dados.cidade, 'cidade', 45, campos);
  const latitude = coordenada(dados.latitude, 'latitude', 90, campos);
  const longitude = coordenada(dados.longitude, 'longitude', 180, campos);

  if (latitude !== undefined && longitude !== undefined) {
    if (localizacaoAtiva === true && latitude === null && longitude === null) {
      campos.push({ campo: 'latitude', erro: 'obrigatória com localizacaoAtiva = true' });
      campos.push({ campo: 'longitude', erro: 'obrigatória com localizacaoAtiva = true' });
    } else if ((latitude === null) !== (longitude === null)) {
      campos.push({ campo: latitude === null ? 'latitude' : 'longitude', erro: 'latitude e longitude vão juntas' });
    }
  }
  if (localizacaoAtiva === false && cidade === null) {
    campos.push({ campo: 'cidade', erro: 'obrigatória com localizacaoAtiva = false' });
  }

  if (campos.length) throw validacao(campos);
  return { localizacaoAtiva, cidade, latitude, longitude };
}
