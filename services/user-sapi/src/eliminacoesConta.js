
import { ErroApi, naoEncontrado } from '@garms/common';
import { randomUUID } from 'node:crypto';

/**
 * SCRUM-49: registo persistente de eliminacoes de contas.
 *
 * A tarefa fica no MySQL antes de contactar o Auth0.
 * Sem FK para Utilizador, sobrevive a eliminacao da conta.
 *
 * @param {import('mysql2/promise').Pool} pool
 */
export function criarRepositorioEliminacoesConta(pool) {
  return {
    /**
     * Regista uma intencao de eliminacao de forma idempotente.
     *
     * So cria uma tarefa quando o idUtilizador e o authSub
     * correspondem a uma conta existente.
     *
     * Se a mesma tarefa ja existir, devolve sucesso.
     * Se pertencer a outra identidade, rejeita.
     */
    async registar(idUtilizador, authSub) {
      const ligacao = await pool.getConnection();
      try {
        await ligacao.beginTransaction();

        // Ordem obrigatoria em todas as escritas: bloquear primeiro Utilizador.
        // UPDATEs concorrentes usam exatamente o mesmo bloqueio antes de escrever.
        const [utilizadores] = await ligacao.execute(
          'SELECT idUtilizador, authSub FROM Utilizador WHERE idUtilizador = ? FOR UPDATE',
          [idUtilizador],
        );
        const utilizador = utilizadores[0] ?? null;
        if (utilizador?.authSub === authSub) {
          try {
            await ligacao.execute(
              `INSERT INTO EliminacaoContaPendente (idUtilizador, authSub)
               SELECT idUtilizador, authSub FROM Utilizador
               WHERE idUtilizador = ? AND authSub = ?`,
              [idUtilizador, authSub],
            );
          } catch (erro) {
            // A mesma tarefa pode ter sido registada anteriormente.
            if (erro.code !== 'ER_DUP_ENTRY') throw erro;
          }
        }

        // Consulta atual para preservar a idempotencia mesmo depois de DELETE Utilizador.
        const [linhas] = await ligacao.execute(
          'SELECT idUtilizador, authSub FROM EliminacaoContaPendente WHERE idUtilizador = ? FOR UPDATE',
          [idUtilizador],
        );
        const pendente = linhas[0] ?? null;
        if (!pendente) throw naoEncontrado();
        if (pendente.authSub !== authSub) {
          throw new ErroApi(409, 'ELIMINACAO_CONFLITANTE',
            'Existe uma eliminacao pendente para outra identidade.');
        }

        await ligacao.commit();
        return { idUtilizador: pendente.idUtilizador };
      } catch (erro) {
        await ligacao.rollback().catch(() => {});
        throw erro;
      } finally {
        ligacao.release();
      }
    },


    /**
     * Reserva uma eliminacao pendente durante 15 minutos.
     *
     * A atualizacao atomica impede que dois processadores
     * reclamem simultaneamente a mesma tarefa.
     *
     * @returns {Promise<{
     *   idUtilizador: number,
     *   authSub: string,
     *   reservaToken: string,
     *   tentativas: number
     * } | null>}
     */
    async reclamar() {
      const reservaToken = randomUUID();

      const [resultado] = await pool.execute(
        `UPDATE EliminacaoContaPendente
     SET reservaToken = ?,
         reservadoAte = DATE_ADD(NOW(), INTERVAL 15 MINUTE),
         tentativas = tentativas + 1
     WHERE proximaTentativaEm <= NOW()
       AND (reservadoAte IS NULL OR reservadoAte <= NOW())
     ORDER BY proximaTentativaEm, idUtilizador
     LIMIT 1`,
        [reservaToken],
      );

      if (resultado.affectedRows === 0) {
        // O CronJob account-deletions corre mesmo sem tarefas: purgar bloqueios
        // expirados em lotes pequenos, para nao reter hashes indefinidamente.
        await pool.execute(
          'DELETE FROM BloqueioIdentidadeEliminada WHERE expiraEm <= NOW() LIMIT 1000',
        );
        return null;
      }

      const [linhas] = await pool.execute(
        `SELECT idUtilizador, authSub, tentativas
     FROM EliminacaoContaPendente
     WHERE reservaToken = ?`,
        [reservaToken],
      );

      if (linhas.length !== 1) {
        throw new Error(
          'Nao foi possivel recuperar a eliminacao de conta reservada.',
        );
      }

      return {
        idUtilizador: linhas[0].idUtilizador,
        authSub: linhas[0].authSub,
        reservaToken,
        tentativas: linhas[0].tentativas,
      };
    },


    /**
     * Remove uma eliminacao pendente apenas quando:
     * - o token corresponde a reserva atual;
     * - a reserva ainda esta valida;
     * - o utilizador ja nao existe no MySQL.
     *
     * O processador so deve chamar este metodo depois de
     * confirmar as restantes etapas da eliminacao.
     */
    async concluir(idUtilizador, reservaToken) {
      const ligacao = await pool.getConnection();
      try {
        await ligacao.beginTransaction();

        // Bloquear a tarefa antes de a concluir. Uma reserva expirada nao pode
        // criar um bloqueio nem apagar uma tarefa reclamada por outro processo.
        const [tarefas] = await ligacao.execute(
          `SELECT authSub FROM EliminacaoContaPendente
           WHERE idUtilizador = ?
             AND reservaToken = ?
             AND reservadoAte > NOW()
           FOR UPDATE`,
          [idUtilizador, reservaToken],
        );
        if (tarefas.length !== 1) {
          await ligacao.rollback();
          return false;
        }

        // Nunca concluir enquanto os dados do utilizador ainda existem.
        const [utilizadores] = await ligacao.execute(
          'SELECT idUtilizador FROM Utilizador WHERE idUtilizador = ? FOR SHARE',
          [idUtilizador],
        );
        if (utilizadores.length !== 0) {
          await ligacao.rollback();
          return false;
        }

        // A tombstone e persistida NA MESMA TRANSACAO do DELETE da tarefa.
        // Sem esta atomicidade, um access token antigo poderia recriar a conta
        // entre a remocao de EliminacaoContaPendente e o bloqueio temporario.
        await ligacao.execute(
          `INSERT INTO BloqueioIdentidadeEliminada (authSubHash, expiraEm)
           VALUES (UNHEX(SHA2(?, 256)), DATE_ADD(NOW(), INTERVAL 48 HOUR))
           ON DUPLICATE KEY UPDATE expiraEm = GREATEST(expiraEm, VALUES(expiraEm))`,
          [tarefas[0].authSub],
        );

        const [resultado] = await ligacao.execute(
          `DELETE FROM EliminacaoContaPendente
           WHERE idUtilizador = ?
             AND reservaToken = ?
             AND reservadoAte > NOW()
             AND NOT EXISTS (
               SELECT 1 FROM Utilizador WHERE idUtilizador = ?
             )`,
          [idUtilizador, reservaToken, idUtilizador],
        );
        if (resultado.affectedRows !== 1) {
          throw new Error('Eliminacao pendente alterada antes da conclusao.');
        }

        await ligacao.commit();
        return true;
      } catch (erro) {
        await ligacao.rollback().catch(() => {});
        throw erro;
      } finally {
        ligacao.release();
      }
    },

    /**
     * Reagenda uma eliminacao falhada com atraso exponencial.
     *
     * O atraso comeca nos 30 segundos e fica limitado
     * a 3600 segundos (1 hora).
     *
     * Apenas a reserva atual, ainda valida, pode reagendar.
     */
    async reagendar(idUtilizador, reservaToken) {
      const [resultado] = await pool.execute(
        `UPDATE EliminacaoContaPendente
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
    }

  };
}
