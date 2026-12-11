// Acesso aos dados da tabela Utilizador (dw_principal). É o único sítio da User SAPI que escreve SQL:
// as rotas validam o pedido e chamam estas funções.
//
// - Sempre pool.execute com `?` (prepared statements): os valores nunca entram no texto do SQL.
// - Colunas explícitas, sem SELECT *: a resposta só muda quando este ficheiro mudar.
// - Duplicados: não se verifica antes de inserir (dois pedidos ao mesmo tempo passariam os dois).
//   Insere-se logo e o índice único (uq_utilizador_email / uq_utilizador_authsub) recusa o segundo.
import { ErroApi } from '@garms/common';
import { bloquearUtilizadorAtivo } from './contaAtivaTransacao.js';

// Campos de UtilizadorRegisto (contracts/user-sapi.yaml), iguais às colunas da BD
const COLUNAS = 'idUtilizador, authSub, nome, email, fotoPerfil, dataCriado';

// Colunas que o PATCH /users/{id} pode alterar. Só nomes desta lista entram no texto do SQL.
const COLUNAS_ALTERAVEIS = ['nome', 'fotoPerfil'];

// ER_DUP_ENTRY: violação de um índice UNIQUE
const MYSQL_CHAVE_DUPLICADA = 1062;

export const emailJaRegistado = () =>
  new ErroApi(409, 'EMAIL_JA_REGISTADO', 'Já existe uma conta com este email.');

/**
 * @param {import('mysql2/promise').Pool} pool
 */
export function criarRepositorioUtilizadores(pool) {
  return {
    /** ACC-01: a conta do Auth0 já tem Utilizador? Devolve o utilizador ou null. */
    async procurarPorAuthSub(authSub) {
      // Uma intencao pendente impede o acesso normal a esta identidade.
      const [linhas] = await pool.execute(
        `SELECT ${COLUNAS} FROM Utilizador AS u
         WHERE u.authSub = ?
           AND NOT EXISTS (
             SELECT 1 FROM EliminacaoContaPendente AS e
             WHERE e.idUtilizador = u.idUtilizador
           )`,
        [authSub],
      );
      return linhas[0] ?? null;
    },

    /** ACC-04, PER-07, PER-08. Devolve o utilizador ou null. */
    async obterPorId(idUtilizador) {
      const [linhas] = await pool.execute(
        `SELECT ${COLUNAS} FROM Utilizador AS u
         WHERE u.idUtilizador = ?
           AND NOT EXISTS (
             SELECT 1 FROM EliminacaoContaPendente AS e
             WHERE e.idUtilizador = u.idUtilizador
           )`,
        [idUtilizador],
      );
      return linhas[0] ?? null;
    },

    /**
     * PER-01 (nome) e PER-02 (fotoPerfil): altera só os campos enviados. O email e o authSub vêm do
     * Auth0 e não se alteram aqui. Devolve o utilizador atualizado ou null se não existir.
     */
    async alterar(idUtilizador, campos) {
      const colunas = COLUNAS_ALTERAVEIS.filter((c) => Object.hasOwn(campos, c));
      const ligacao = await pool.getConnection();
      try {
        await ligacao.beginTransaction();
        if (!(await bloquearUtilizadorAtivo(ligacao, idUtilizador))) {
          await ligacao.rollback();
          return null;
        }

        if (colunas.length) {
          await ligacao.execute(
            `UPDATE Utilizador AS u SET ${colunas.map((c) => `${c} = ?`).join(', ')}
             WHERE u.idUtilizador = ?
               AND NOT EXISTS (
                 SELECT 1 FROM EliminacaoContaPendente AS e
                 WHERE e.idUtilizador = u.idUtilizador
               )`,
            [...colunas.map((c) => campos[c]), idUtilizador],
          );
        }
        const [linhas] = await ligacao.execute(
          `SELECT ${COLUNAS} FROM Utilizador AS u
           WHERE u.idUtilizador = ?
             AND NOT EXISTS (
               SELECT 1 FROM EliminacaoContaPendente AS e
               WHERE e.idUtilizador = u.idUtilizador
             )`,
          [idUtilizador],
        );
        await ligacao.commit();
        return linhas[0] ?? null;
      } catch (erro) {
        await ligacao.rollback().catch(() => {});
        throw erro;
      } finally {
        ligacao.release();
      }
    },

    /**
     * PER-08: apaga o Utilizador. O ON DELETE CASCADE de dw_principal apaga também as preferências, os
     * estilos, as peças, os conjuntos, o histórico e os eventos (migração V001).
     * Devolve true se apagou, false se o utilizador já não existia.
     */

    async eliminar(idUtilizador) {
      const ligacao = await pool.getConnection();

      try {
        await ligacao.beginTransaction();

        const [resultado] = await ligacao.execute(
          'DELETE FROM Utilizador WHERE idUtilizador = ?',
          [idUtilizador],
        );

        if (resultado.affectedRows > 0) {
          await ligacao.execute(
            'INSERT INTO LimpezaFotosPendente (idUtilizador) VALUES (?)',
            [idUtilizador],
          );
        }

        await ligacao.commit();
        return resultado.affectedRows > 0;
      } catch (erro) {
        await ligacao.rollback().catch(() => {});
        throw erro;
      } finally {
        ligacao.release();
      }
    },

    /**
     * ACC-01 (primeiro login): cria o Utilizador e a PreferenciaUtilizador numa só transação,
     * para nunca ficar um utilizador sem preferências. Os valores por omissão das preferências
     * são os DEFAULT da tabela (migração V001), não estão repetidos aqui.
     * Lança 409 EMAIL_JA_REGISTADO se o email ou o authSub já existirem.
     */
    async criar({ authSub, nome, email }) {
      const ligacao = await pool.getConnection();
      try {
        await ligacao.beginTransaction();
        // Uma identidade com eliminacao pendente nao pode ser recriada,
        // mesmo depois de o registo antigo de Utilizador desaparecer.
        const [resultado] = await ligacao.execute(
          `INSERT INTO Utilizador (authSub, nome, email)
           SELECT ?, ?, ? FROM DUAL
           WHERE NOT EXISTS (
             SELECT 1 FROM EliminacaoContaPendente
             WHERE authSub = ?
           )
             AND NOT EXISTS (
               SELECT 1 FROM BloqueioIdentidadeEliminada
               WHERE authSubHash = UNHEX(SHA2(?, 256))
                 AND expiraEm > NOW()
             )`,
          [authSub, nome, email, authSub, authSub],
        );
        if (resultado.affectedRows === 0) {
          throw new ErroApi(
            409,
            'CONTA_EM_ELIMINACAO',
            'A conta esta em processo de eliminacao.',
          );
        }
        const idUtilizador = resultado.insertId;
        await ligacao.execute('INSERT INTO PreferenciaUtilizador (idUtilizador) VALUES (?)', [idUtilizador]);
        // Lê de volta para devolver o dataCriado tal como a BD o guardou
        const [linhas] = await ligacao.execute(`SELECT ${COLUNAS} FROM Utilizador WHERE idUtilizador = ?`, [
          idUtilizador,
        ]);
        await ligacao.commit();
        return linhas[0];
      } catch (erro) {
        await ligacao.rollback().catch(() => {});
        // O contrato usa o mesmo 409 para email e authSub repetidos; a Account PAPI volta a
        // procurar pelo authSub para distinguir (pedidos simultâneos do mesmo login).
        if (erro.errno === MYSQL_CHAVE_DUPLICADA) throw emailJaRegistado();
        throw erro;
      } finally {
        ligacao.release();
      }
    },
  };
}
