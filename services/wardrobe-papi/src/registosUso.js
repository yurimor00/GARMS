// Regras do registo de uso (HIS-01, SCRUM-33), do histórico (HIS-02, SCRUM-34) e das estatísticas (HIS-03,
// SCRUM-35) na Wardrobe PAPI. Não sabe nada de HTTP: recebe o cliente da Wardrobe SAPI e a publicação de
// eventos, e devolve os registos ou lança
// os erros do contrato.
//
// Decisão SCRUM-33: o contrato põe o HIS-01 na Planner PAPI, que não existe. Para não criar um serviço
// novo antes do congelamento do código, o histórico fica na Wardrobe PAPI (que já fala com a Wardrobe
// SAPI, onde estão RegistoUso e RegistoUsoPeca). Ver contracts/ALTERACOES.md.
import { ErroApi } from '@garms/common';

export const EVENTO_CONJUNTO_USADO = 'planner.outfit.worn';

function conjuntoNaoEncontrado() {
  return new ErroApi(404, 'NAO_ENCONTRADO', 'Conjunto não encontrado.');
}

/**
 * @param {{
 *   wardrobeSapi: ReturnType<typeof import('./wardrobeSapi.js').criarClienteWardrobeSapi>,
 *   eventos: { publicarSemFalhar: (tipo: string, evento: object) => Promise<object | null> },
 * }} dependencias
 */
export function criarServicoRegistosUso({ wardrobeSapi, eventos }) {
  return {
    /**
     * HIS-02: registos do utilizador entre duas datas (inclusive), do mais recente para o mais antigo.
     * O período já vem validado pela rota (no máximo 92 dias).
     * @param {number} idUtilizador
     * @param {{ desde: string, ate: string }} periodo
     * @returns {Promise<object[]>} RegistoUso[]
     */
    async listar(idUtilizador, periodo) {
      return wardrobeSapi.listarRegistosUso(idUtilizador, periodo);
    },

    /**
     * HIS-03: peças mais e menos usadas no período (30 ou 90 dias, já validado pela rota). A Wardrobe SAPI
     * conta os registos de uso desde a data e escolhe as peças de cada lista.
     * @param {number} idUtilizador
     * @param {{ periodo: string, desde: string }} periodo
     * @returns {Promise<{ periodo: string, maisUsadas: object[], menosUsadas: object[] }>} Estatisticas
     */
    async estatisticas(idUtilizador, { periodo, desde }) {
      const { maisUsadas, menosUsadas } = await wardrobeSapi.obterAgregadosUso(idUtilizador, desde);
      return { periodo, maisUsadas, menosUsadas };
    },
    
    /**
     * HIS-01: regista o conjunto usado numa data (origem manual). A Wardrobe SAPI copia o nome e as peças
     * do conjunto e confirma a posse (404 se não for do utilizador). Publica planner.outfit.worn.
     * @param {number} idUtilizador
     * @param {{ idConjunto: number, dataUso: string, condicaoMeteo: string | null, temperatura: number | null }} dados
     * @returns {Promise<{ idRegistoUso: number }>}
     */
    async registar(idUtilizador, { idConjunto, dataUso, condicaoMeteo, temperatura }) {
      const registo = await wardrobeSapi.registarUso(idUtilizador, {
        idConjunto,
        dataUso,
        origem: 'manual',
        condicaoMeteo,
        temperatura,
      });
      if (!registo) throw conjuntoNaoEncontrado();

      await eventos.publicarSemFalhar(EVENTO_CONJUNTO_USADO, {
        idUtilizador,
        data: {
          idRegistoUso: registo.idRegistoUso,
          idConjunto: registo.idConjunto ?? idConjunto,
          dataUso: registo.dataUso,
          origem: registo.origem,
          pecas: (registo.pecas ?? []).map((p) => p.idPeca),
        },
      });
      return { idRegistoUso: registo.idRegistoUso };
    },
  };
}