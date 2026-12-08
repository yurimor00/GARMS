// Acesso aos dados da tabela Utilizador (dw_principal). É o único sítio da User SAPI que escreve SQL:
// as rotas validam o pedido e chamam estas funções.
//
// - Sempre pool.execute com `?` (prepared statements): os valores nunca entram no texto do SQL.
// - Colunas explícitas, sem SELECT *: a resposta só muda quando este ficheiro mudar.
// - Duplicados: não se verifica antes de inserir (dois pedidos ao mesmo tempo passariam os dois).
//   Insere-se logo e o índice único (uq_utilizador_email / uq_utilizador_authsub) recusa o segundo.
import { ErroApi } from '@garms/common';

// Campos de UtilizadorRegisto (contracts/user-sapi.yaml), iguais às colunas da BD
const COLUNAS = 'idUtilizador, authSub, nome, email, fotoPerfil, dataCriado';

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
      const [linhas] = await pool.execute(`SELECT ${COLUNAS} FROM Utilizador WHERE authSub = ?`, [authSub]);
      return linhas[0] ?? null;
    },

    /** ACC-04, PER-07, PER-08. Devolve o utilizador ou null. */
    async obterPorId(idUtilizador) {
      const [linhas] = await pool.execute(`SELECT ${COLUNAS} FROM Utilizador WHERE idUtilizador = ?`, [idUtilizador]);
      return linhas[0] ?? null;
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
        const [resultado] = await ligacao.execute(
          'INSERT INTO Utilizador (authSub, nome, email) VALUES (?, ?, ?)',
          [authSub, nome, email],
        );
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

    /**
     * PER-04, SUG-01: PreferenciaUtilizador + EstiloUtilizador (PreferenciasUtilizador do contrato),
     * ou null se o utilizador não existir.
     */
    async obterPreferencias(idUtilizador) {
      return lerPreferencias(pool, idUtilizador);
    },
  };
}

const COLUNAS_PREFERENCIAS =
  'localizacaoAtiva, cidade, latitude, longitude, notificacoesAtivas, priorizarFavorito, evitarRepeticao, aprenderComUso';

/** Lê PreferenciaUtilizador + EstiloUtilizador. TINYINT(1) → boolean; DECIMAL já vem como número (decimalNumbers). */
async function lerPreferencias(executor, idUtilizador) {
  const [linhas] = await executor.execute(
    `SELECT ${COLUNAS_PREFERENCIAS} FROM PreferenciaUtilizador WHERE idUtilizador = ?`,
    [idUtilizador],
  );
  const p = linhas[0];
  if (!p) return null;
  const [estilos] = await executor.execute(
    'SELECT estilo FROM EstiloUtilizador WHERE idUtilizador = ? ORDER BY idEstiloUtilizador',
    [idUtilizador],
  );
  return {
    estilos: estilos.map((linha) => linha.estilo),
    priorizarFavorito: Boolean(p.priorizarFavorito),
    evitarRepeticao: Boolean(p.evitarRepeticao),
    aprenderComUso: Boolean(p.aprenderComUso),
    localizacaoAtiva: Boolean(p.localizacaoAtiva),
    cidade: p.cidade ?? null,
    latitude: p.latitude === null || p.latitude === undefined ? null : Number(p.latitude),
    longitude: p.longitude === null || p.longitude === undefined ? null : Number(p.longitude),
    notificacoesAtivas: Boolean(p.notificacoesAtivas),
  };
}