import express from 'express';

// SCRUM-49: rota interna. É montada depois de exigirChaveInterna no app.js.
export function rotasLimpezaUploads(servico) {
  const router = express.Router();
  router.post('/jobs/upload-cleanups/run', async (_req, res) => {
    res.status(200).json(await servico.executarLote());
  });
  return router;
}
