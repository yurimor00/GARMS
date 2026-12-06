// Cliente HTTP para chamar outro serviço interno (PAPI → SAPI, EAPI → PAPI, Recommendation → SAPI).
// Faz sempre o mesmo em todos os serviços, para nenhum se esquecer de uma parte:
// - envia a X-Internal-Api-Key (regra 1: os serviços internos recusam pedidos sem ela);
// - passa o X-Correlation-Id do pedido em curso, para o mesmo pedido se seguir nos logs de todos os serviços;
// - envia o X-User-Id quando o pedido é feito em nome de um utilizador (EAPI → PAPIs);
// - tem um tempo limite: um serviço pendurado não pode pendurar quem o chama;
// - se o outro serviço não responder (rede, timeout), lança 503 SERVICO_INDISPONIVEL.
//
// Não decide o que cada estado HTTP significa: devolve { estado, corpo } e quem chama trata os casos
// do contrato (ex.: 404 → «não existe», 409 → conflito). Para os estados que o contrato não prevê,
// usar `respostaInesperada`, que também dá 503 (o problema não é do utilizador).
import { CABECALHO_CHAVE_INTERNA } from './chaveInterna.js';
import { CABECALHO_CORRELATION_ID, obterCorrelationId } from './contexto.js';
import { servicoIndisponivel } from './erros.js';

const TIMEOUT_POR_OMISSAO_MS = 5000;

// Regra 3: o utilizador vem sempre do token; a EAPI envia-o às PAPIs neste cabeçalho (nunca vem da app)
export const CABECALHO_ID_UTILIZADOR = 'X-User-Id';

/**
 * @param {{
 *   servico: string,        nome do serviço chamado, só para os logs (ex.: 'user-sapi')
 *   url: string,            base com o /api/v1 (ex.: http://user-sapi:3001/api/v1)
 *   chaveInterna: string,
 *   timeoutMs?: number,
 *   fetch?: typeof fetch,   para os testes
 * }} opcoes
 */
export function criarClienteInterno({ servico, url, chaveInterna, timeoutMs = TIMEOUT_POR_OMISSAO_MS, fetch: fetchFn = fetch }) {
  if (!url) throw new Error(`URL do serviço ${servico} não está definido`);
  if (!chaveInterna) throw new Error('INTERNAL_API_KEY não está definida');
  const base = url.replace(/\/+$/, '');

  return {
    /**
     * @param {string} metodo GET, POST, PATCH, PUT, DELETE
     * @param {string} caminho a partir do /api/v1 (ex.: '/users'); os valores variáveis já codificados
     * @param {{
     *   corpo?: unknown,
     *   formulario?: FormData,
     *   bruto?: { dados: Uint8Array, tipo: string },
     *   consulta?: Record<string, string | number>,
     *   idUtilizador?: number,
     * }} [opcoes] o corpo vai num de três formatos (só um de cada vez):
     *   corpo: JSON (o caso normal);
     *   formulario: multipart/form-data (ex.: a PAPI a reenviar uma imagem à SAPI); o fetch põe o Content-Type
     *     com o boundary;
     *   bruto: bytes já prontos com o seu Content-Type (ex.: a EAPI a encaminhar o upload sem o abrir).
     *   idUtilizador: vai em X-User-Id (pedidos da EAPI às PAPIs em nome do utilizador autenticado)
     * @returns {Promise<{ estado: number, corpo: any, cabecalhos: Headers }>} corpo = JSON da resposta, ou null
     *   se não houver; cabecalhos = cabeçalhos da resposta (ex.: X-Total-Count das listas)
     */
    async pedido(metodo, caminho, { corpo, formulario, bruto, consulta, idUtilizador } = {}) {
      const consultaTexto = consulta ? `?${new URLSearchParams(consulta)}` : '';
      const cabecalhos = { Accept: 'application/json', [CABECALHO_CHAVE_INTERNA]: chaveInterna };
      const correlationId = obterCorrelationId();
      if (correlationId) cabecalhos[CABECALHO_CORRELATION_ID] = correlationId;
      if ([corpo, formulario, bruto].filter((c) => c !== undefined).length > 1) {
        throw new Error('pedido: usar só um de corpo, formulario ou bruto');
      }
      let corpoEnviado;
      if (corpo !== undefined) {
        cabecalhos['Content-Type'] = 'application/json';
        corpoEnviado = JSON.stringify(corpo);
      } else if (formulario !== undefined) {
        corpoEnviado = formulario;
      } else if (bruto !== undefined) {
        cabecalhos['Content-Type'] = bruto.tipo;
        corpoEnviado = bruto.dados;
      }
      if (idUtilizador !== undefined) {
        // Falha alto em vez de enviar um utilizador errado ou vazio (seria um bug grave de posse)
        if (!Number.isSafeInteger(idUtilizador) || idUtilizador < 1) {
          throw new Error(`idUtilizador inválido para ${CABECALHO_ID_UTILIZADOR}: ${idUtilizador}`);
        }
        cabecalhos[CABECALHO_ID_UTILIZADOR] = String(idUtilizador);
      }

      let resposta;
      try {
        resposta = await fetchFn(`${base}${caminho}${consultaTexto}`, {
          method: metodo,
          headers: cabecalhos,
          body: corpoEnviado,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (erro) {
        const motivo = erro.name === 'TimeoutError' ? `sem resposta em ${timeoutMs} ms` : erro.message;
        throw indisponivel(`${servico} não respondeu a ${metodo} ${caminho}: ${motivo}`);
      }

      // 204 ou corpo que não é JSON (ex.: página de erro de um proxy): corpo = null
      const corpoResposta = await resposta.json().catch(() => null);
      return { estado: resposta.status, corpo: corpoResposta, cabecalhos: resposta.headers };
    },
  };
}

/**
 * Estado que o contrato do serviço chamado não prevê neste caso (ex.: 401 por chave errada, 500, 422
 * a dados que já foram validados). Para fora é 503; o detalhe fica em `causa`, que vai para o log.
 * @param {string} servico
 * @param {string} operacao ex.: 'GET /users'
 * @param {{ estado: number, corpo: any }} resposta
 */
export function respostaInesperada(servico, operacao, { estado, corpo }) {
  return indisponivel(`${servico} respondeu ${estado} (${corpo?.codigo ?? 'sem código'}) a ${operacao}`);
}

function indisponivel(causa) {
  const erro = servicoIndisponivel();
  erro.causa = causa;
  return erro;
}
