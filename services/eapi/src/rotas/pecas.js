// Rotas das peças (SCRUM-122). Contrato: contracts/openapi.yaml (tag Peças).
//
// A EAPI não tem regras das peças: encaminha para a Wardrobe PAPI (regra 2: escritas passam sempre por uma
// PAPI) com o utilizador do token (req.idUtilizador, regra 3) e devolve a resposta. A validação dos filtros
// e dos corpos é da Wardrobe PAPI; os 404 e 422 dela chegam à app sem mudanças (ver wardrobePapi.js).
//
// O que é da EAPI:
// - idPeca que não é um inteiro positivo: 404 sem chamar ninguém (não existe nenhuma peça com esse id);
// - o cabeçalho X-Total-Count da lista e o Location do 201.
import express from 'express';
import { naoEncontrado } from '@garms/common';

const ID_VALIDO = /^[1-9]\d{0,15}$/;

/** idPeca do caminho, ou 404 se não for um inteiro positivo (NFR-05: o mesmo 404 de uma peça que não existe). */
function idPecaDoCaminho(req) {
  const texto = req.params.idPeca;
  const idPeca = Number(texto);
  if (!ID_VALIDO.test(texto) || !Number.isSafeInteger(idPeca)) throw naoEncontrado();
  return idPeca;
}

/**
 * @param {{ wardrobePapi: ReturnType<typeof import('../wardrobePapi.js').criarClienteWardrobePapi> }} dependencias
 */
export function rotasPecas({ wardrobePapi }) {
  const router = express.Router();

  // WDB-01: lista paginada e filtrada; o total vai em X-Total-Count. 200 | 422 | 503
  router.get('/pieces', async (req, res) => {
    const { itens, total } = await wardrobePapi.listarPecas(req.idUtilizador, req.query);
    res.set('X-Total-Count', String(total));
    res.json({ items: itens });
  });

  // ADD-02: guardar a peça (passo 3 de 3), com a foto do POST /photos. 201 | 404 FOTO_INVALIDA | 422 | 503
  router.post('/pieces', async (req, res) => {
    const criada = await wardrobePapi.criarPeca(req.idUtilizador, req.body ?? {});
    res.status(201).location(`/api/v1/pieces/${criada.idPeca}`).json(criada);
  });

  // WDB-03: detalhe, com os usos. 200 | 404 | 503
  router.get('/pieces/:idPeca', async (req, res) => {
    res.json(await wardrobePapi.obterPeca(req.idUtilizador, idPecaDoCaminho(req)));
  });

  // WDB-04: editar só os campos enviados. 200 | 404 | 422 | 503
  router.patch('/pieces/:idPeca', async (req, res) => {
    const idPeca = idPecaDoCaminho(req);
    res.json(await wardrobePapi.alterarPeca(req.idUtilizador, idPeca, req.body ?? {}));
  });

  // WDB-06: eliminação lógica. 204 | 404 | 503
  router.delete('/pieces/:idPeca', async (req, res) => {
    await wardrobePapi.eliminarPeca(req.idUtilizador, idPecaDoCaminho(req));
    res.status(204).end();
  });

  // WDB-05: marcar ou desmarcar como favorita (idempotente). 200 | 404 | 422 | 503
  router.put('/pieces/:idPeca/favourite', async (req, res) => {
    const idPeca = idPecaDoCaminho(req);
    res.json(await wardrobePapi.marcarPecaFavorita(req.idUtilizador, idPeca, req.body ?? {}));
  });

  return router;
}
