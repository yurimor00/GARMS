// SCRUM-49: serializacao das escritas com o registo de eliminacao.
// A ordem de bloqueio e sempre Utilizador primeiro, para evitar que uma
// intencao de eliminacao entre entre a verificacao e o COMMIT de uma escrita.
/**
 * Chamar DENTRO de uma transacao, antes de alterar dados da conta.
 * O registo da intencao deve obter o mesmo SELECT ... FOR UPDATE.
 * @param {import('mysql2/promise').PoolConnection} ligacao
 * @param {number} idUtilizador
 * @returns {Promise<boolean>}
 */
export async function bloquearUtilizadorAtivo(ligacao, idUtilizador) {
  const [utilizadores] = await ligacao.execute(
    'SELECT idUtilizador FROM Utilizador WHERE idUtilizador = ? FOR UPDATE',
    [idUtilizador],
  );
  if (!utilizadores[0]) return false;

  // A primeira consulta e uma leitura bloqueante/atual. Esta consulta e feita
  // depois de adquirir a linha de Utilizador e antes de qualquer alteracao.
  // Um registo posterior da intencao tera de aguardar o COMMIT desta transacao.
  const [pendentes] = await ligacao.execute(
    'SELECT idUtilizador FROM EliminacaoContaPendente WHERE idUtilizador = ?',
    [idUtilizador],
  );
  return pendentes.length === 0;
}
