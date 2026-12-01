// Validação dos pedidos da Wardrobe PAPI (contracts/wardrobe-papi.yaml), escrita à mão como nos outros
// serviços. Junta TODOS os erros em `campos` (422 VALIDACAO) e devolve os valores limpos, só com os
// campos do contrato (o resto é ignorado).
//
// A Wardrobe SAPI volta a validar o formato; valida-se aqui na mesma porque a PAPI não confia em quem a
// chama para cumprir o contrato, e assim os erros do utilizador nem chegam à SAPI.
import { CABECALHO_ID_UTILIZADOR, validacao } from '@garms/common';

/**
 * Middleware: o X-User-Id (idUtilizador que a EAPI tirou do token do Auth0) é obrigatório em todas as
 * rotas da API. Fica em req.idUtilizador. Sem ele, 422: é um erro de quem chama (a EAPI), não do utilizador.
 */
export function exigirIdUtilizador() {
  return (req, _res, next) => {
    const valor = req.get(CABECALHO_ID_UTILIZADOR);
    const id = typeof valor === 'string' && /^\d+$/.test(valor) ? Number(valor) : NaN;
    if (!Number.isSafeInteger(id) || id < 1) {
      return next(validacao([{ campo: CABECALHO_ID_UTILIZADOR, erro: 'tem de ser um inteiro maior ou igual a 1' }]));
    }
    req.idUtilizador = id;
    next();
  };
}
