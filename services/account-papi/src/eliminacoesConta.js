import { EVENTO_CONTA_ELIMINADA } from './contas.js';

const LIMITE_LOTE = 10;

/**
 * SCRUM-49: coordenador de eliminacoes de contas pendentes.
 *
 * A User SAPI guarda e reserva tarefas no MySQL. O Auth0 aceita 404 como
 * sucesso, pelo que a eliminacao pode ser repetida depois de uma interrupcao.
 *
 * A tarefa so e removida depois de o Auth0 e a User SAPI confirmarem a
 * eliminacao e de o RabbitMQ confirmar a publicacao de user.deleted.
 * A confirmacao do broker nao significa que os consumidores ja processaram
 * o evento. O evento pode ser publicado mais de uma vez apos uma falha
 * na conclusao da tarefa; os consumidores devem ser idempotentes.
 */
export function criarServicoEliminacoesConta({ userSapi, auth0, eventos, logger }) {
  return {
    async executarLote() {
      // Nao reservar tarefas se faltarem dependencias obrigatorias.
      if (!userSapi || !auth0 || auth0.configurado === false ||
          typeof auth0.eliminarUtilizador !== 'function' ||
          !eventos || typeof eventos.publicar !== 'function') {
        throw new Error('Recuperacao de eliminacoes indisponivel: dependencias obrigatorias em falta.');
      }

      const resumo = { reclamadas: 0, concluidas: 0, reagendadas: 0 };

      for (let i = 0; i < LIMITE_LOTE; i++) {
        const tarefa = await userSapi.reclamarEliminacaoConta();
        if (!tarefa) break;

        const { idUtilizador, authSub, reservaToken } = tarefa;
        resumo.reclamadas++;

        try {
          // Idempotente: 404 no Auth0 significa que a identidade ja nao existe.
          await auth0.eliminarUtilizador(authSub);

          // 404 na User SAPI tambem e aceitavel: a conta ja foi eliminada.
          // Quando existe, a transacao MySQL cria a tarefa de limpeza de fotos.
          await userSapi.eliminar(idUtilizador);

          // Usar publicar(), nao publicarSemFalhar(): uma falha na publicacao
          // deve manter a tarefa pendente para uma futura tentativa.
          const envelope = await eventos.publicar(EVENTO_CONTA_ELIMINADA, {
            idUtilizador,
            data: {},
          });
          if (!envelope || typeof envelope.eventId !== 'string') {
            throw new Error('Publicacao de user.deleted sem confirmacao valida.');
          }

          // Se a conclusao falhar, a tarefa permanece para nova tentativa.
          const concluida = await userSapi.concluirEliminacaoConta(idUtilizador, reservaToken);
          // O cliente HTTP atual devolve undefined em 204 e lança em 409.
          // Não contar como sucesso um falso explícito de outro adaptador.
          if (concluida === false) {
            throw new Error('A reserva de eliminação deixou de estar válida antes da conclusão.');
          }
          resumo.concluidas++;
          logger?.info({ idUtilizador }, 'eliminacao de conta pendente concluida');
        } catch (erro) {
          // Se o reagendamento tambem falhar, a reserva expira naturalmente.
          // Nao ocultar essa falha nem apresentar o lote como bem-sucedido.
          try {
            const reagendada = await userSapi.reagendarEliminacaoConta(idUtilizador, reservaToken);
            if (reagendada === false) {
              throw new Error('A reserva de eliminação já não permite reagendamento.');
            }
          } catch (erroReagendamento) {
            logger?.error(
              {
                idUtilizador,
                erroOriginal: erro?.message,
                erroReagendamento: erroReagendamento?.message,
              },
              'nao foi possivel reagendar eliminacao pendente',
            );
            throw erroReagendamento;
          }

          resumo.reagendadas++;
          logger?.warn(
            { idUtilizador, erro: erro?.message },
            'eliminacao de conta pendente reagendada',
          );
        }
      }

      return resumo;
    },
  };
}
