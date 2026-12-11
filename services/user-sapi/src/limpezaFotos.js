
import { randomUUID } from 'node:crypto';

const DURACAO_RESERVA_MINUTOS = 15;

/**
 * SCRUM-49: tarefas persistentes de limpeza de fotografias.
 *
 * A tarefa não depende da existência do utilizador na BD.
 * Só é removida depois de a Wardrobe SAPI confirmar a limpeza.
 *
 * @param {import('mysql2/promise').Pool} pool
 */
export function criarRepositorioLimpezaFotos(pool) {
  return {
    /**
     * Reclama atomicamente uma tarefa disponível.
     * Devolve null quando não existem tarefas elegíveis.
     */
    async reclamar() {
      const reservaToken = randomUUID();

      const [resultado] = await pool.execute(
        `UPDATE LimpezaFotosPendente
         SET reservaToken = ?,
             reservadoAte = DATE_ADD(NOW(), INTERVAL 15 MINUTE),
             tentativas = tentativas + 1
         WHERE proximaTentativaEm <= NOW()
           AND (reservadoAte IS NULL OR reservadoAte <= NOW())
         ORDER BY proximaTentativaEm, idUtilizador
         LIMIT 1`,
        [reservaToken],
      );

      if (resultado.affectedRows === 0) return null;

      const [linhas] = await pool.execute(
        `SELECT idUtilizador, tentativas
         FROM LimpezaFotosPendente
         WHERE reservaToken = ?`,
        [reservaToken],
      );

      if (linhas.length !== 1) {
        throw new Error('Não foi possível recuperar a tarefa reservada');
      }

      return {
        idUtilizador: linhas[0].idUtilizador,
        reservaToken,
        tentativas: linhas[0].tentativas,
      };
    },

    /**
     * Confirma a limpeza.
     * Apenas a execução que possui o token pode remover a tarefa.
     */
    async concluir(idUtilizador, reservaToken) {
      const [resultado] = await pool.execute(
        `DELETE FROM LimpezaFotosPendente
         WHERE idUtilizador = ?
           AND reservaToken = ?
           AND reservadoAte > NOW()`,
        [idUtilizador, reservaToken],
      );


      return resultado.affectedRows === 1;
    },

    /**
     * Reagenda após falha.
     * Intervalo exponencial: começa em 30 segundos,
     * aumentando progressivamente até ao máximo de 1 hora.
     */
    async reagendar(idUtilizador, reservaToken) {
      const [resultado] = await pool.execute(
        `UPDATE LimpezaFotosPendente
         SET proximaTentativaEm = DATE_ADD(
               NOW(),
               INTERVAL LEAST(
                 3600,
                 30 * POW(2, LEAST(tentativas - 1, 8))
               ) SECOND
             ),
             reservaToken = NULL,
             reservadoAte = NULL
         WHERE idUtilizador = ?
           AND reservaToken = ?
           AND reservadoAte > NOW()`,
        [idUtilizador, reservaToken],
      );

      return resultado.affectedRows === 1;
    },
  };
}
