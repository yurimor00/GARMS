import { servicoIndisponivel } from '@garms/common';

const CAMPOS_CATALOGO = ['categorias', 'estacoes', 'estilos', 'etiquetasMeteo'];

function validarCatalogo(dados) {
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) {
    return false;
  }
  return CAMPOS_CATALOGO.every((campo) => Array.isArray(dados[campo]));
}

export function criarClienteWardrobeSapi({ url, chaveInterna, fetch = globalThis.fetch }) {
  const baseUrl = String(url || '').replace(/\/+$/, '');

  return {
    async obterCatalogo() {
      const endpoint = `${baseUrl}/catalog`;
      const cabecalhos = {
        Accept: 'application/json',
      };
      if (chaveInterna) {
        cabecalhos['X-Internal-Api-Key'] = chaveInterna;
      }

      let resposta;
      try {
        resposta = await fetch(endpoint, {
          method: 'GET',
          headers: cabecalhos,
        });
      } catch (err) {
        const erro = servicoIndisponivel();
        erro.causa = `wardrobe-sapi não respondeu a GET /catalog: ${err?.message ?? String(err)}`;
        throw erro;
      }

      if (!resposta.ok) {
        const erro = servicoIndisponivel();
        erro.causa = `wardrobe-sapi respondeu ${resposta.status} a GET /catalog`;
        throw erro;
      }

      let corpo;
      try {
        corpo = await resposta.json();
      } catch (err) {
        const erro = servicoIndisponivel();
        erro.causa = `wardrobe-sapi devolveu JSON inválido em GET /catalog: ${err?.message ?? String(err)}`;
        throw erro;
      }

      if (!validarCatalogo(corpo)) {
        const erro = servicoIndisponivel();
        erro.causa = 'wardrobe-sapi devolveu payload incompleto em GET /catalog';
        throw erro;
      }

      return {
        categorias: corpo.categorias,
        estacoes: corpo.estacoes,
        estilos: corpo.estilos,
        etiquetasMeteo: corpo.etiquetasMeteo,
      };
    },
  };
}