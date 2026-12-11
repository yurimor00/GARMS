// SCRUM-49: diário durável dos uploads de fotografias.
// A tarefa é escrita e COMMITADA antes de qualquer pedido ao Supabase.
// Não tem FK para Utilizador: sobrevive à eliminação da conta.
import { randomUUID } from 'node:crypto';

// Tempo de segurança: o processamento do upload começa depois do registo.
// O worker não apaga uma tentativa em curso antes de passar este prazo.
export const ESPERA_UPLOAD_MINUTOS = 30;
export const LIMITE_LOTE_UPLOADS = 10;

/** @param {import('mysql2/promise').Pool} pool */
export function criarRepositorioUploadsPendentes(pool) {
  if (typeof pool?.execute !== 'function' || typeof pool?.getConnection !== 'function') {
    throw new Error('Diário de uploads: pool MySQL obrigatório.');
  }
  return {
    async registar({ idUtilizador, foto, miniatura }) {
      const idUpload = randomUUID();
      await pool.execute(
        `INSERT INTO UploadFotoPendente
           (idUpload, idUtilizador, foto, miniatura, proximaTentativaEm)
         VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 30 MINUTE))`,
        [idUpload, idUtilizador, foto, miniatura ?? null],
      );
      return idUpload;
    },

    // A ligacao do upload mantem este bloqueio ate COMMIT/ROLLBACK.
    // A Wardrobe SAPI tem UPDATE neste diario, NAO em Utilizador.
    async bloquear(ligacao, idUpload) {
      const [linhas] = await ligacao.execute(
        'SELECT idUpload FROM UploadFotoPendente WHERE idUpload = ? AND reservaToken IS NULL FOR UPDATE',
        [idUpload],
      );
      return linhas.length === 1;
    },

    // Só uma tentativa não reclamada pode ser dada como bem-sucedida.
    // Se o DELETE falhar, NÃO devolver HTTP 201: a limpeza mantém-se possível.
    async confirmar(idUpload) {
      const [resultado] = await pool.execute(
        'DELETE FROM UploadFotoPendente WHERE idUpload = ? AND reservaToken IS NULL',
        [idUpload],
      );
      return resultado.affectedRows === 1;
    },

    // Upload falhou: disponibilizar já a tarefa; em caso de falha desta operação,
    // o prazo de segurança de 30 minutos continua registado para reconciliação.
    async adiantar(idUpload) {
      const [resultado] = await pool.execute(
        'UPDATE UploadFotoPendente SET proximaTentativaEm = NOW() WHERE idUpload = ? AND reservaToken IS NULL',
        [idUpload],
      );
      return resultado.affectedRows === 1;
    },

    async reclamar() {
      const token = randomUUID();
      const [resultado] = await pool.execute(
        `UPDATE UploadFotoPendente
         SET reservaToken = ?, reservadoAte = DATE_ADD(NOW(), INTERVAL 15 MINUTE), tentativas = tentativas + 1
         WHERE proximaTentativaEm <= NOW()
           AND (reservadoAte IS NULL OR reservadoAte <= NOW())
         ORDER BY proximaTentativaEm, idUpload LIMIT 1`,
        [token],
      );
      if (resultado.affectedRows === 0) return null;
      const [linhas] = await pool.execute(
        'SELECT idUpload, idUtilizador, foto, miniatura, tentativas FROM UploadFotoPendente WHERE reservaToken = ?',
        [token],
      );
      if (linhas.length !== 1) throw new Error('Não foi possível recuperar a limpeza de upload reservada.');
      return { ...linhas[0], reservaToken: token };
    },

    /**
     * Executa a remocao remota mantendo FOR SHARE sobre Utilizador
     * (se ainda existir) e FOR UPDATE na tarefa. O upload ativo
     * tambem detem FOR UPDATE nessa tarefa ate terminar o Storage.
     * Se a ligação cair depois de o Supabase responder, o ROLLBACK preserva a
     * tarefa, que poderá repetir uma remoção idempotente.
     */
    async consumir(tarefa, apagar) {
      const ligacao = await pool.getConnection();
      let transacao = false;
      try {
        await ligacao.beginTransaction();
        transacao = true;
        await ligacao.execute(
          'SELECT idUtilizador FROM Utilizador WHERE idUtilizador = ? FOR SHARE',
          [tarefa.idUtilizador],
        );
        const [linhas] = await ligacao.execute(
          `SELECT foto, miniatura FROM UploadFotoPendente
           WHERE idUpload = ? AND reservaToken = ? AND reservadoAte > NOW() FOR UPDATE`,
          [tarefa.idUpload, tarefa.reservaToken],
        );
        if (linhas.length === 0) {
          await ligacao.rollback();
          transacao = false;
          return false;
        }
        // Usar SEMPRE os caminhos que estão no MySQL, nunca os dados do caller.
        await apagar(tarefa.idUtilizador, [linhas[0].foto, linhas[0].miniatura].filter(Boolean));
        const [resultado] = await ligacao.execute(
          `DELETE FROM UploadFotoPendente
           WHERE idUpload = ? AND reservaToken = ? AND reservadoAte > NOW()`,
          [tarefa.idUpload, tarefa.reservaToken],
        );
        if (resultado.affectedRows !== 1) {
          throw new Error('Reserva da limpeza expirou antes da confirmação.');
        }
        await ligacao.commit();
        transacao = false;
        return true;
      } catch (erro) {
        if (transacao) await ligacao.rollback().catch(() => {});
        throw erro;
      } finally {
        ligacao.release();
      }
    },

    async reagendar(idUpload, token) {
      const [resultado] = await pool.execute(
        `UPDATE UploadFotoPendente
         SET proximaTentativaEm = DATE_ADD(
           NOW(), INTERVAL LEAST(3600, 30 * POW(2, LEAST(tentativas - 1, 8))) SECOND
         ), reservaToken = NULL, reservadoAte = NULL
         WHERE idUpload = ? AND reservaToken = ? AND reservadoAte > NOW()`,
        [idUpload, token],
      );
      return resultado.affectedRows === 1;
    },
  };
}

/**
 * Worker interno: limpa somente os caminhos de um upload interrompido.
 * Não chama apagarDoUtilizador(), porque isso apagaria fotos válidas da conta.
 */
export function criarServicoLimpezaUploads({ repositorio, fotos, logger }) {
  if (typeof repositorio?.reclamar !== 'function' ||
      typeof repositorio?.consumir !== 'function' ||
      typeof fotos?.apagarCaminhos !== 'function') {
    throw new Error('Limpeza de uploads: dependências obrigatórias em falta.');
  }
  return {
    async executarLote() {
      const resumo = { reclamadas: 0, concluidas: 0, reagendadas: 0 };
      for (let i = 0; i < LIMITE_LOTE_UPLOADS; i++) {
        const tarefa = await repositorio.reclamar();
        if (!tarefa) break;
        resumo.reclamadas++;
        try {
          const concluida = await repositorio.consumir(tarefa, (id, caminhos) => fotos.apagarCaminhos(id, caminhos));
          if (concluida) {
            resumo.concluidas++;
            logger?.info({ idUpload: tarefa.idUpload }, 'limpeza de upload concluída');
          } else {
            logger?.warn({ idUpload: tarefa.idUpload }, 'reserva de limpeza não está ativa; aguardar nova tentativa');
          }
        } catch (erro) {
          const reagendada = await repositorio.reagendar(tarefa.idUpload, tarefa.reservaToken);
          if (!reagendada) throw new Error('Não foi possível reagendar limpeza de upload.', { cause: erro });
          resumo.reagendadas++;
          logger?.warn({ idUpload: tarefa.idUpload, erro: erro?.message }, 'limpeza de upload reagendada');
        }
      }
      return resumo;
    },
  };
}
