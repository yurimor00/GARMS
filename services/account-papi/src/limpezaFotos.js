
import { servicoIndisponivel } from '@garms/common';

const LIMITE_LOTE = 10;

/**
 * SCRUM-49: coordenador de limpeza persistente de fotografias.
 *
 * User SAPI: gere as tarefas no MySQL.
 * Wardrobe SAPI: elimina as fotografias no Supabase.
 *
 * A tarefa apenas é concluída depois de a Wardrobe SAPI
 * confirmar que a limpeza terminou.
 */
export function criarServicoLimpezaFotos({
                                           userSapi,
                                           wardrobeSapi,
                                           logger,
                                         }) {
  return {
    async executarLote() {
      // Não reclamar tarefas quando falta o serviço de Storage.
      if (!wardrobeSapi) {
        throw servicoIndisponivel();
      }

      const resumo = {
        reclamadas: 0,
        concluidas: 0,
        reagendadas: 0,
      };

      for (let i = 0; i < LIMITE_LOTE; i++) {
        const tarefa = await userSapi.reclamarLimpezaFotos();

        // Não existem mais tarefas elegíveis neste momento.
        if (!tarefa) break;

        const { idUtilizador, reservaToken } = tarefa;
        resumo.reclamadas++;

        try {
          await wardrobeSapi.apagarFotosDoUtilizador(
            idUtilizador,
          );
        } catch (erro) {
          // A limpeza falhou: manter a tarefa para nova tentativa.
          // Se o reagendamento falhar, a reserva acabará por expirar.
          const reagendada = await userSapi.reagendarLimpezaFotos(
            idUtilizador,
            reservaToken,
          );
          // O cliente HTTP responde undefined em 204 e lança em 409.
          if (reagendada === false) {
            throw new Error('A reserva de limpeza de fotos já não permite reagendamento.', { cause: erro });
          }
          resumo.reagendadas++;

          logger?.warn(
            { idUtilizador, erro: erro.message },
            'limpeza de fotografias reagendada',
          );

          continue;
        }

        // O Storage confirmou sucesso.
        // Se esta chamada falhar, a tarefa NÃO é considerada concluída.
        // A reserva expira e uma nova execução pode repetir a limpeza.
        const concluida = await userSapi.concluirLimpezaFotos(
          idUtilizador,
          reservaToken,
        );
        if (concluida === false) {
          throw new Error('A reserva de limpeza de fotos deixou de estar válida antes da conclusão.');
        }
        resumo.concluidas++;

        logger?.info(
          { idUtilizador },
          'limpeza de fotografias concluída',
        );
      }

      return resumo;
    },
  };
}
