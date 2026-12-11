import express from 'express';

/**
 * SCRUM-49: execucao manual/agendada da recuperacao de eliminacoes.
 * A app monta este router DEPOIS de exigirChaveInterna.
 * Nenhuma rota deste router deve ser exposta diretamente pela EAPI.
 *
 * @param {{ executarLote: () => Promise<{ reclamadas: number, concluidas: number, reagendadas: number }> }} servico
 */
export function rotasEliminacoesConta(servico) {
  const router = express.Router();

  router.post('/jobs/account-deletions/run', async (_req, res) => {
    const resumo = await servico.executarLote();
    return res.status(200).json(resumo);
  });

  return router;
}
