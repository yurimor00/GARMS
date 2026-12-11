// Cliente da Account PAPI (contracts/account-papi.yaml 2.0.1): POST /accounts (ACC-01), GET /accounts/{id} (ACC-04)
// e as rotas /me do SCRUM-124 (PER-01, PER-04, PER-05, PER-06), do SCRUM-126 (SUG-05) e do SCRUM-99 (PER-08),
// sempre com o X-User-Id do utilizador autenticado.
// O transporte (chave interna, correlationId, tempo limite, 503 se não responder) é o criarClienteInterno
// do @garms/common, igual em todos os serviços; aqui fica só o que cada estado HTTP da Account PAPI quer dizer.
import { CABECALHO_ID_UTILIZADOR, ErroApi, criarClienteInterno, naoAutenticado, respostaInesperada } from '@garms/common';

const SERVICO = 'account-papi';
// PER-02: o upload leva até 5 MB e passa pela Account PAPI, pela Wardrobe SAPI (sharp) e pelo Supabase
export const TIMEOUT_FOTO_MS = 20000;
// PER-08: a Account PAPI fala com o Auth0 (token + DELETE) e com a User SAPI antes de responder
export const TIMEOUT_ELIMINAR_MS = 15000;

const MENSAGEM_EMAIL_JA_REGISTADO =
  'Já existe uma conta com este email. Entre com o método que usou da primeira vez.';

const MENSAGEM_AUTH_INDISPONIVEL = 'Não foi possível eliminar a conta. Tente daqui a pouco.';

// A app mostra esta mensagem no 503 (mais útil do que a genérica do @garms/common)
const MENSAGEM_INDISPONIVEL = 'Não foi possível carregar a conta. Tente daqui a pouco.';

/**
 * @param {{ url: string, chaveInterna: string, timeoutMs?: number, fetch?: typeof fetch }} opcoes
 *   url: ACCOUNT_PAPI_URL (ex.: http://account-papi:3004/api/v1)
 */
export function criarClienteAccountPapi({ url, chaveInterna, timeoutMs, fetch }) {
  const cliente = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs, fetch });
    const clienteFoto = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs: TIMEOUT_FOTO_MS, fetch });
  const clienteEliminar = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs: TIMEOUT_ELIMINAR_MS, fetch });

  return {
    /**
     * POST /accounts: obtém ou cria o Utilizador do `authSub` (idempotente).
     * @param {{ authSub: string, nome: string, email: string }} conta
     * @returns {Promise<number>} idUtilizador
     */
    async resolverConta(conta) {
      const resposta = await comMensagemDaConta(cliente.pedido('POST', '/accounts', { corpo: conta }));
      const { estado, corpo } = resposta;

      if ((estado === 200 || estado === 201) && Number.isInteger(corpo?.idUtilizador) && corpo.idUtilizador >= 1) {
        return corpo.idUtilizador;
      }
      // O bloqueio interno nao deve aparecer ao cliente como email duplicado.
      if (estado === 409 && corpo?.codigo === 'CONTA_EM_ELIMINACAO') {
        throw naoAutenticado('A conta já não está ativa. Inicie sessão novamente.');
      }
      if (estado === 409) {
        throw new ErroApi(409, 'EMAIL_JA_REGISTADO', corpo?.mensagem ?? MENSAGEM_EMAIL_JA_REGISTADO);
      }
      // 401 (chave interna errada), 422 (dados do token inválidos), 5xx ou conta sem idUtilizador:
      // problema do lado dos servidores, não do utilizador
      throw indisponivel(respostaInesperada(SERVICO, 'POST /accounts', resposta));
    },

    /**
     * GET /accounts/{idUtilizador} (ACC-04): dados da conta para o GET /me.
     * @param {number} idUtilizador vem sempre da autenticação (req.idUtilizador), nunca da app
     * @returns {Promise<object | null>} Conta, ou null se a conta já não existir (404)
     */
    async obterConta(idUtilizador) {
      const operacao = 'GET /accounts/{idUtilizador}';
      const resposta = await comMensagemDaConta(cliente.pedido('GET', `/accounts/${encodeURIComponent(idUtilizador)}`));
      const { estado, corpo } = resposta;

      if (estado === 200 && Number.isInteger(corpo?.idUtilizador)) return corpo;
      if (estado === 404) return null;
      // 422 (id inválido: bug nosso), 503 (a User SAPI falhou) ou resposta estranha
      throw indisponivel(respostaInesperada(SERVICO, operacao, resposta));
    },

    /** PER-01: PATCH /me só com o nome → Conta, ou null se a conta já não existir. */
    async alterarConta(idUtilizador, { nome }) {
      return pedidoMe('PATCH', '/me', idUtilizador, contaValida, { nome });
    },

    /** PER-04: GET /me/preferences → PreferenciasUtilizador (com as coordenadas), ou null. */
    async obterPreferencias(idUtilizador) {
      return pedidoMe('GET', '/me/preferences', idUtilizador, preferenciasValidas);
    },

    /** PER-05: PUT /me/preferences só com os quatro campos → PreferenciasEstilo, ou null. */
    async guardarPreferencias(idUtilizador, { estilos, priorizarFavorito, evitarRepeticao, aprenderComUso }) {
      const corpo = { estilos, priorizarFavorito, evitarRepeticao, aprenderComUso };
      return pedidoMe('PUT', '/me/preferences', idUtilizador, preferenciasValidas, corpo);
    },

    /** PER-06 / SCRUM-97: altera uma ou ambas as preferências; devolve os campos alterados ou null. */
    async alterarNotificacoes(idUtilizador, { notificacoesAtivas, lembretesEventosAtivos }) {
      const corpo = await pedidoMe(
        'PUT',
        '/me/notifications',
        idUtilizador,
        notificacoesValidas,
        { notificacoesAtivas, lembretesEventosAtivos }
      );

      return corpo && Object.fromEntries(
        Object.entries(corpo).filter(([campo]) =>
          ['notificacoesAtivas', 'lembretesEventosAtivos'].includes(campo)
        )
      );
    },

    /** SUG-05: PUT /me/location só com os quatro campos → Localizacao (com as coordenadas), ou null. */
    async guardarLocalizacao(idUtilizador, { localizacaoAtiva, cidade, latitude, longitude }) {
      const corpo = { localizacaoAtiva, cidade, latitude, longitude };
      return pedidoMe('PUT', '/me/location', idUtilizador, localizacaoValida, corpo);
    },

        /**
     * PER-02: PUT /me/avatar. A EAPI não abre o ficheiro: reencaminha o multipart tal como veio do browser
     * (bytes e Content-Type com o boundary) e quem o valida é a Account PAPI.
     * @param {number} idUtilizador
     * @param {{ dados: Uint8Array, tipo: string }} multipart
     * @returns {Promise<{ fotoPerfilUrl: string } | null>} FotoPerfil, ou null se a conta já não existir (404)
     */
    async mudarFoto(idUtilizador, multipart) {
      const resposta = await comMensagemDaConta(clienteFoto.pedido('PUT', '/me/avatar', { idUtilizador, bruto: multipart }));
      const { estado, corpo } = resposta;
      if (estado === 200 && typeof corpo?.fotoPerfilUrl === 'string') return { fotoPerfilUrl: corpo.fotoPerfilUrl };
      if (estado === 404) return null;
      // 413 FICHEIRO_GRANDE e 415 FORMATO_INVALIDO são de quem usa a app: passam tal como vieram
      if ((estado === 413 || estado === 415) && typeof corpo?.codigo === 'string' && typeof corpo?.mensagem === 'string') {
        throw new ErroApi(estado, corpo.codigo, corpo.mensagem);
      }
      throw indisponivel(respostaInesperada(SERVICO, 'PUT /me/avatar', resposta));
    },

    /**
     * PER-08: DELETE /me → true (204, eliminada) ou null (404, a conta já não existia).
     * O 502 AUTH_INDISPONIVEL passa para a app tal como veio (o Auth0 falhou e nada foi apagado);
     * tudo o resto → 503.
     */
    async eliminarConta(idUtilizador) {
      const resposta = await comMensagemDaConta(clienteEliminar.pedido('DELETE', '/me', { idUtilizador }));
      const { estado, corpo } = resposta;
      if (estado === 204) return true;
      if (estado === 404) return null;
      if (estado === 502 && corpo?.codigo === 'AUTH_INDISPONIVEL') {
        throw new ErroApi(502, 'AUTH_INDISPONIVEL', corpo.mensagem ?? MENSAGEM_AUTH_INDISPONIVEL);
      }
      throw indisponivel(respostaInesperada(SERVICO, 'DELETE /me', resposta));
    },
  };

  /**
   * Pedido a uma rota /me em nome do utilizador (X-User-Id):
   * - 200 com um corpo válido → o corpo;
   * - 404 → null (a conta já não existe; quem decide o que fazer é a rota);
   * - 422 no formato Erro sobre o corpo → passa para a app (é um erro de quem usa a app: nome vazio,
   *   4 estilos, ...). Só nas rotas com corpo, e nunca o 422 do X-User-Id: esse é um bug nosso (a EAPI
   *   é que o envia) e o contrato público nem o prevê;
   * - tudo o resto (401 da chave, 503 da User SAPI, corpo estranho) → 503.
   */
  async function pedidoMe(metodo, caminho, idUtilizador, corpoValido, corpo) {
    const operacao = `${metodo} ${caminho}`;
    const resposta = await comMensagemDaConta(cliente.pedido(metodo, caminho, { idUtilizador, corpo }));
    const { estado, corpo: recebido } = resposta;
    if (estado === 200 && corpoValido(recebido)) return recebido;
    if (estado === 404) return null;
    if (corpo !== undefined && estado === 422 && erroDeValidacaoDoCorpo(recebido)) {
      throw new ErroApi(422, recebido.codigo, recebido.mensagem, recebido.campos);
    }
    throw indisponivel(respostaInesperada(SERVICO, operacao, resposta));
  }
}

const ehObjeto = (valor) => typeof valor === 'object' && valor !== null && !Array.isArray(valor);
const contaValida = (corpo) => Number.isInteger(corpo?.idUtilizador);
const preferenciasValidas = (corpo) => Array.isArray(corpo?.estilos);
const notificacoesValidas = (corpo) => {
  const campos = ['notificacoesAtivas', 'lembretesEventosAtivos'];

  return (
    ehObjeto(corpo) &&
    campos.some((campo) => typeof corpo[campo] === 'boolean') &&
    campos.every(
      (campo) => corpo[campo] === undefined || typeof corpo[campo] === 'boolean'
    )
  );
};
const localizacaoValida = (corpo) => typeof corpo?.localizacaoAtiva === 'boolean';

/** 422 no formato Erro, com campos, nenhum deles o X-User-Id. */
function erroDeValidacaoDoCorpo(corpo) {
  return (
    ehObjeto(corpo) &&
    typeof corpo.codigo === 'string' &&
    typeof corpo.mensagem === 'string' &&
    Array.isArray(corpo.campos) &&
    corpo.campos.every((c) => c?.campo !== CABECALHO_ID_UTILIZADOR)
  );
}

/** Se a Account PAPI não responder, o 503 do cliente interno sai com a mensagem da conta. */
async function comMensagemDaConta(pedido) {
  try {
    return await pedido;
  } catch (erro) {
    throw indisponivel(erro);
  }
}

function indisponivel(erro) {
  if (erro instanceof ErroApi && erro.estado === 503) erro.message = MENSAGEM_INDISPONIVEL;
  return erro;
}
