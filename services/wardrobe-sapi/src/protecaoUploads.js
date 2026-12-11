// SCRUM-49: proteger uploads Supabase contra a eliminação concorrente.
// A Wardrobe SAPI partilha o MySQL dw_principal com a User SAPI.
// O registo da intenção adquire Utilizador FOR UPDATE; os uploads adquirem
// FOR SHARE e mantêm a transação aberta ATÉ terminar a escrita no Storage.
// FOR SHARE precisa apenas de SELECT: não conceder UPDATE sobre Utilizador.
import { naoEncontrado } from '@garms/common';
import { planearFoto } from './fotos.js';

export const SQL_CONTA_PARTILHADA =
  'SELECT idUtilizador FROM Utilizador WHERE idUtilizador = ? FOR SHARE';
export const SQL_ELIMINACAO_PENDENTE =
  'SELECT idUtilizador FROM EliminacaoContaPendente WHERE idUtilizador = ?';

/**
 * Substitui apenas guardar(), preservando assinar(), fotoDoUtilizador() e
 * apagarDoUtilizador(). Acesso à BD indisponível = upload recusado (fail closed).
 *
 * IMPORTANTE: não mover a escrita do Storage para fora da transação. Não há
 * transação distribuída entre MySQL e Supabase: falhas de rede depois de um
 * upload parcialmente aceite continuam a exigir reconciliação/limpeza.
 *
 * @param {{ guardar: Function }} fotos Cliente original do Storage
 * @param {import('mysql2/promise').Pool} pool Pool de dw_principal
 */
export function protegerFotosComContaAtiva(fotos, pool, { diario = null } = {}) {
  if (typeof fotos?.guardar !== 'function' || typeof pool?.getConnection !== 'function') {
    throw new Error('Proteção de uploads: fotos e pool MySQL são obrigatórios.');
  }
  if (diario && ['registar', 'bloquear', 'confirmar', 'adiantar'].some((nome) => typeof diario[nome] !== 'function')) {
    throw new Error('Proteção de uploads: diário persistente incompleto.');
  }
  return {
    ...fotos,
    async guardar(idUtilizador, tipo, imagem) {
      if (!Number.isSafeInteger(idUtilizador) || idUtilizador <= 0) throw naoEncontrado();
      const ligacao = await pool.getConnection();
      let emTransacao = false;
      let idUpload = null;
      try {
        await ligacao.beginTransaction();
        emTransacao = true;
        // A linha partilhada fica bloqueada desde antes da verificação até
        // depois do upload e assinatura, impedindo o registo da eliminação.
        const [utilizadores] = await ligacao.execute(SQL_CONTA_PARTILHADA, [idUtilizador]);
        if (utilizadores.length !== 1) throw naoEncontrado();
        const [pendentes] = await ligacao.execute(SQL_ELIMINACAO_PENDENTE, [idUtilizador]);
        if (pendentes.length !== 0) throw naoEncontrado();

        // O diário é persistido numa SEGUNDA ligação/autocommit, antes de
        // enviar qualquer byte ao Supabase. Se houver crash, a tarefa sobrevive.
        const plano = diario ? planearFoto(idUtilizador, tipo, imagem.formato) : null;
        if (diario) {
          idUpload = await diario.registar({ idUtilizador, ...plano });
          // Bloqueio EXCLUSIVO apenas no diario (nao na conta).
          // Evita que o worker limpe este objeto enquanto o Storage o escreve.
          if (!(await diario.bloquear(ligacao, idUpload))) {
            throw new Error('Nao foi possivel bloquear o diario do upload antes do Storage.');
          }
        }
        const resultado = await fotos.guardar(idUtilizador, tipo, imagem, plano);
        await ligacao.commit();
        emTransacao = false;
        // Só devolver sucesso depois de a tarefa deixar de ser elegível
        // para limpeza. Um timeout neste passo é falha do pedido.
        if (diario && !(await diario.confirmar(idUpload))) {
          throw new Error('Não foi possível confirmar o upload no diário persistente.');
        }
        return resultado;
      } catch (erro) {
        if (emTransacao) await ligacao.rollback().catch(() => {});
        if (diario && idUpload) {
          // Se adiantar falhar, o prazo de segurança na BD assegura retry.
          await diario.adiantar(idUpload).catch(() => {});
        }
        throw erro;
      } finally {
        ligacao.release();
      }
    },
  };
}
