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

/**
 * Middleware das rotas /me: o X-User-Id (idUtilizador que a EAPI tirou do token do Auth0, regra 3) é
 * obrigatório. Fica em req.idUtilizador. Sem ele, 422: é um erro de quem chama (a EAPI), não do utilizador.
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

/** GET /accounts/{idUtilizador}: inteiro ≥ 1 (recusa "abc", "0", "7.5", "1e3"). */
export function validarIdUtilizador(valor) {
  const id = /^\d+$/.test(valor) ? Number(valor) : NaN;
  if (!Number.isSafeInteger(id) || id < 1) {
    throw validacao([{ campo: 'idUtilizador', erro: 'tem de ser um inteiro maior ou igual a 1' }]);
  }
  return id;
}