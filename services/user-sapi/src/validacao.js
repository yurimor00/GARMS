// Validação dos pedidos da User SAPI (contracts/user-sapi.yaml 2.0.1), escrita à mão: são poucos campos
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
