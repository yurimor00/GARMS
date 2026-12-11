// Cliente da Wardrobe SAPI (contracts/wardrobe-sapi.yaml) na Account PAPI: só a foto de perfil (PER-02,
// SCRUM-116). A Wardrobe SAPI é a única que fala com o bucket (regra 6).
// - enviarAvatar: POST /photos?tipo=avatar → { foto, url }. O 413 FICHEIRO_GRANDE e o 415 FORMATO_INVALIDO
//   passam para fora tal como vêm; o resto (401, 5xx, resposta estranha) é 503.
// - linkDoAvatar: GET /photos/link → o link assinado (ou null, sem Supabase configurado). Quem decide o que
//   fazer se falhar é src/contas.js (a foto é secundária: a conta aparece na mesma, sem foto).
import { FORMATOS_IMAGEM, criarClienteInterno, ficheiroGrande, formatoInvalido, respostaInesperada } from '@garms/common';

const SERVICO = 'wardrobe-sapi';
// Enviar até 5 MB e esperar que a SAPI reduza a imagem e a grave no Supabase demora mais do que um pedido JSON
export const TIMEOUT_FOTOS_MS = 15000;
// O link vai no GET /me: não pode prender a página
export const TIMEOUT_LINK_MS = 3000;

/**
 * @param {{ url: string, chaveInterna: string, timeoutFotosMs?: number, timeoutLinkMs?: number, fetch?: typeof fetch }} opcoes
 *   url: WARDROBE_SAPI_URL (ex.: http://wardrobe-sapi:3002/api/v1)
 */
export function criarClienteWardrobeSapi({
  url,
  chaveInterna,
  timeoutFotosMs = TIMEOUT_FOTOS_MS,
  timeoutLinkMs = TIMEOUT_LINK_MS,
  fetch,
}) {
  const fotos = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs: timeoutFotosMs, fetch });
  const links = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs: timeoutLinkMs, fetch });

  return {
    /**
     * PER-02: grava a foto de perfil no bucket (avatares/{idUtilizador}/…, lado maior até 512 px).
     * @param {number} idUtilizador
     * @param {{ bytes: Buffer, formato: 'jpeg' | 'png' | 'webp' }} imagem já validada (receberImagem)
     * @returns {Promise<{ foto: string, url: string }>}
     */
    async enviarAvatar(idUtilizador, { bytes, formato }) {
      const { tipo, extensao } = FORMATOS_IMAGEM[formato];
      const formulario = new FormData();
      formulario.append('ficheiro', new Blob([bytes], { type: tipo }), `avatar.${extensao}`);
      const resposta = await fotos.pedido('POST', '/photos', { consulta: { idUtilizador, tipo: 'avatar' }, formulario });
      const { foto, url: link } = resposta.corpo ?? {};
      if (resposta.estado === 201 && typeof foto === 'string' && typeof link === 'string') return { foto, url: link };
      if (resposta.estado === 413 && resposta.corpo?.codigo === 'FICHEIRO_GRANDE') throw ficheiroGrande();
      if (resposta.estado === 415 && resposta.corpo?.codigo === 'FORMATO_INVALIDO') throw formatoInvalido();
      throw respostaInesperada(SERVICO, 'POST /photos', resposta);
    },

    /**
     * PER-08 / SCRUM-49: elimina todas as fotografias e avatares
     * de um utilizador através da Wardrobe SAPI.
     *
     * Só considera a limpeza concluída após receber HTTP 204.
     * Qualquer falha é propagada ao processador, para permitir
     * uma nova tentativa posterior.
     */
    async apagarFotosDoUtilizador(idUtilizador) {
      const resposta = await fotos.pedido('DELETE', '/photos', {
        consulta: { idUtilizador },
      });

      if (resposta.estado !== 204) {
        throw respostaInesperada(SERVICO, 'DELETE /photos', resposta);
      }
    },

    /**
     * Link assinado da foto de perfil guardada em Utilizador.fotoPerfil.
     * @returns {Promise<string | null>} o link, ou null (sem Supabase configurado, ou foto que não é do utilizador)
     */
    async linkDoAvatar(idUtilizador, foto) {
      const resposta = await links.pedido('GET', '/photos/link', { consulta: { idUtilizador, foto } });
      if (resposta.estado === 200 && (typeof resposta.corpo?.url === 'string' || resposta.corpo?.url === null)) {
        return resposta.corpo.url;
      }
      if (resposta.estado === 404) return null;
      throw respostaInesperada(SERVICO, 'GET /photos/link', resposta);
    },
  };
}
