// SCRUM-49: serializa escritas da Wardrobe SAPI com o registo da eliminacao.
// A User SAPI adquire Utilizador FOR UPDATE antes de criar a intencao;
// todas as escritas Wardrobe mantem FOR SHARE ate COMMIT/ROLLBACK.
// Nunca consultar a intencao antes de adquirir o bloqueio do utilizador.
export const SQL_CONTA_PARTILHADA =
  'SELECT idUtilizador FROM Utilizador WHERE idUtilizador = ? FOR SHARE';
export const SQL_ELIMINACAO_PENDENTE =
  'SELECT idUtilizador FROM EliminacaoContaPendente WHERE idUtilizador = ?';

/**
 * Chamar na mesma ligacao transacional ANTES de ler ou escrever dados Wardrobe.
 * `false`: conta inexistente ou com eliminacao pendente. Se MySQL falhar, lanca.
 * Nao substituir por consulta fora da transacao (janela TOCTOU).
 */
export async function contaAtivaNaTransacao(ligacao, idUtilizador) {
  const [utilizadores] = await ligacao.execute(SQL_CONTA_PARTILHADA, [idUtilizador]);
  if (utilizadores.length !== 1) return false;
  const [pendentes] = await ligacao.execute(SQL_ELIMINACAO_PENDENTE, [idUtilizador]);
  return pendentes.length === 0;
}
