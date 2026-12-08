// Cliente HTTP da EAPI. As páginas NUNCA chamam fetch diretamente: usam as funções de recursos.js
// (através de useApi()), que passam todas por aqui.
//
// - Põe o access token do Auth0 em Authorization: Bearer.
// - 401: pede um token novo ao Auth0 e repete o pedido UMA vez; se voltar a dar 401, a sessão
//   acabou e a app volta ao login (regra do CLAUDE.md).
//   Exceção: 401 REAUTENTICACAO_NECESSARIA (DELETE /me sem login recente) não é uma sessão perdida:
//   um token renovado não resolve, por isso o erro vai logo para a página (EliminarConta.jsx).
// - Erros: converte o formato Erro da API ({ codigo, mensagem, campos? }) num ErroApi.
// - Listas: junta o total do cabeçalho X-Total-Count à resposta ({ items, total }).

export const BASE_API = '/api/v1';

/** Erro de um pedido à API, com os campos do formato Erro dos contratos. */
export class ErroApi extends Error {
  /**
   * @param {number} estado código HTTP (0 = sem ligação ao servidor)
   * @param {string} codigo ex.: NAO_ENCONTRADO, VALIDACAO
   * @param {string} mensagem para mostrar ao utilizador
   * @param {{ campo: string, erro: string }[]} [campos] só nos 422 (VALIDACAO)
   */
  constructor(estado, codigo, mensagem, campos = []) {
    super(mensagem);
    this.name = 'ErroApi';
    this.estado = estado;
    this.codigo = codigo;
    this.campos = campos;
  }

  /** Mensagem de erro de um campo do formulário (422), ou undefined. */
  erroDoCampo(campo) {
    return this.campos.find((c) => c.campo === campo)?.erro;
  }
}

const MENSAGEM_GENERICA = 'Ocorreu um erro inesperado. Tenta de novo.';

/** 401 do DELETE /me quando o login não é recente (contracts/openapi.yaml, PER-08). */
export const REAUTENTICACAO_NECESSARIA = 'REAUTENTICACAO_NECESSARIA';

async function erroDaResposta(resposta) {
  let corpo = null;
  try {
    corpo = await resposta.json();
  } catch {
    // Sem corpo JSON (ex.: 502 do proxy): fica a mensagem genérica
  }
  return new ErroApi(
    resposta.status,
    corpo?.codigo ?? 'ERRO_INTERNO',
    corpo?.mensagem ?? MENSAGEM_GENERICA,
    corpo?.campos ?? [],
  );
}

/** Junta a query ao caminho, ignorando valores vazios (filtros não escolhidos). */
export function montarUrl(base, caminho, query) {
  const params = new URLSearchParams();
  for (const [chave, valor] of Object.entries(query ?? {})) {
    if (valor === undefined || valor === null || valor === '') continue;
    for (const v of Array.isArray(valor) ? valor : [valor]) params.append(chave, String(v));
  }
  const texto = params.toString();
  return `${base}${caminho}${texto ? `?${texto}` : ''}`;
}

/**
 * @param {{
 *   obterToken: (opcoes: { forcarRenovacao: boolean }) => Promise<string>,
 *   aoPerderSessao?: () => void,
 *   fetchFn?: typeof fetch,
 *   base?: string,
 * }} opcoes
 * @returns {(metodo: string, caminho: string, opcoes?: { query?: object, corpo?: unknown, ficheiro?: Blob }) => Promise<any>}
 */
export function criarCliente({ obterToken, aoPerderSessao, fetchFn = (...a) => fetch(...a), base = BASE_API }) {
  return async function pedir(metodo, caminho, { query, corpo, ficheiro } = {}) {
    const url = montarUrl(base, caminho, query);

    async function enviar(forcarRenovacao) {
      const token = await obterToken({ forcarRenovacao });
      const cabecalhos = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
      let body;
      if (ficheiro) {
        // Uploads (POST /photos, PUT /me/avatar): multipart com o campo «ficheiro» (FicheiroImagem)
        body = new FormData();
        body.append('ficheiro', ficheiro);
      } else if (corpo !== undefined) {
        cabecalhos['Content-Type'] = 'application/json';
        body = JSON.stringify(corpo);
      }
      try {
        return await fetchFn(url, { method: metodo, headers: cabecalhos, body });
      } catch {
        throw new ErroApi(0, 'SEM_LIGACAO', 'Sem ligação ao servidor. Verifica a internet e tenta de novo.');
      }
    }

    let resposta = await enviar(false);
    if (resposta.status === 401) {
      // A resposta deste primeiro pedido só serve para ver o código do erro (se se repetir, conta a nova)
      const erro = await erroDaResposta(resposta);
      if (erro.codigo === REAUTENTICACAO_NECESSARIA) throw erro;
      resposta = await enviar(true);
      if (resposta.status === 401) {
        aoPerderSessao?.();
        throw await erroDaResposta(resposta);
      }
    }
    if (!resposta.ok) throw await erroDaResposta(resposta);

    if (resposta.status === 204) return null;
    const dados = await resposta.json();
    const total = resposta.headers.get('X-Total-Count');
    return total === null ? dados : { ...dados, total: Number(total) };
  };
}