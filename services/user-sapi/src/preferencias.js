// Acesso aos dados das tabelas PreferenciaUtilizador e EstiloUtilizador (dw_principal), SCRUM-124.
// Mesmas regras do src/utilizadores.js: só pool.execute com `?`, colunas explícitas, sem SELECT *.
//
// O mysql2 devolve TINYINT(1) como 0/1 e DECIMAL como texto ('37.740000'): converte-se aqui para o
// formato do contrato (booleanos e números), para as rotas não terem de saber como a BD guarda.

const COLUNAS_PREFERENCIA =
  'localizacaoAtiva, cidade, latitude, longitude, notificacoesAtivas, lembretesEventosAtivos, priorizarFavorito, evitarRepeticao, aprenderComUso';

const BOOLEANOS = ['localizacaoAtiva', 'notificacoesAtivas', 'lembretesEventosAtivos', 'priorizarFavorito', 'evitarRepeticao', 'aprenderComUso'];

// Colunas que o PATCH pode alterar. Só nomes desta lista entram no texto do SQL; os valores vão sempre em `?`.
const COLUNAS_ALTERAVEIS = ['localizacaoAtiva', 'cidade', 'latitude', 'longitude', 'notificacoesAtivas', 'lembretesEventosAtivos'];

const paraNumero = (valor) => (valor === null ? null : Number(valor));
const paraBd = (coluna, valor) => (BOOLEANOS.includes(coluna) ? Number(valor) : valor);

/** Linha da BD + estilos → PreferenciasUtilizador (contracts/user-sapi.yaml). */
function paraContrato(linha, estilos) {
  return {
    estilos,
    priorizarFavorito: Boolean(linha.priorizarFavorito),
    evitarRepeticao: Boolean(linha.evitarRepeticao),
    aprenderComUso: Boolean(linha.aprenderComUso),
    localizacaoAtiva: Boolean(linha.localizacaoAtiva),
    cidade: linha.cidade,
    latitude: paraNumero(linha.latitude),
    longitude: paraNumero(linha.longitude),
    notificacoesAtivas: Boolean(linha.notificacoesAtivas),
    lembretesEventosAtivos: Boolean(linha.lembretesEventosAtivos),
  };
}

/**
 * @param {import('mysql2/promise').Pool} pool
 */
export function criarRepositorioPreferencias(pool) {
  /** PER-04, SUG-01. Devolve as PreferenciasUtilizador ou null se o utilizador não existir. */
  async function obter(idUtilizador) {
    const [linhas] = await pool.execute(
      `SELECT ${COLUNAS_PREFERENCIA} FROM PreferenciaUtilizador WHERE idUtilizador = ?`,
      [idUtilizador],
    );
    if (!linhas[0]) return null;
    const [estilos] = await pool.execute(
      'SELECT estilo FROM EstiloUtilizador WHERE idUtilizador = ? ORDER BY idEstiloUtilizador',
      [idUtilizador],
    );
    return paraContrato(
      linhas[0],
      estilos.map((l) => l.estilo),
    );
  }

  return {
    obter,

    /**
     * PER-05: guarda as três opções e substitui os estilos, numa só transação (ou fica tudo, ou nada).
     * O SELECT ... FOR UPDATE bloqueia a linha das preferências: dois PUT ao mesmo tempo para o mesmo
     * utilizador ficam em fila, em vez de misturarem os estilos de um com os do outro.
     * Devolve as PreferenciasEstilo guardadas, ou null se o utilizador não existir.
     */
    async substituirEstilos(idUtilizador, { estilos, priorizarFavorito, evitarRepeticao, aprenderComUso }) {
      const ligacao = await pool.getConnection();
      try {
        await ligacao.beginTransaction();
        const [existe] = await ligacao.execute(
          'SELECT idPreferenciaUtilizador FROM PreferenciaUtilizador WHERE idUtilizador = ? FOR UPDATE',
          [idUtilizador],
        );
        if (!existe[0]) {
          await ligacao.rollback();
          return null;
        }
        await ligacao.execute(
          'UPDATE PreferenciaUtilizador SET priorizarFavorito = ?, evitarRepeticao = ?, aprenderComUso = ? WHERE idUtilizador = ?',
          [Number(priorizarFavorito), Number(evitarRepeticao), Number(aprenderComUso), idUtilizador],
        );
        await ligacao.execute('DELETE FROM EstiloUtilizador WHERE idUtilizador = ?', [idUtilizador]);
        if (estilos.length) {
          const valores = estilos.map(() => '(?, ?)').join(', ');
          await ligacao.execute(
            `INSERT INTO EstiloUtilizador (idUtilizador, estilo) VALUES ${valores}`,
            estilos.flatMap((estilo) => [idUtilizador, estilo]),
          );
        }
        await ligacao.commit();
        return { estilos, priorizarFavorito, evitarRepeticao, aprenderComUso };
      } catch (erro) {
        await ligacao.rollback().catch(() => {});
        throw erro;
      } finally {
        ligacao.release();
      }
    },

    /**
     * PER-06 (notificações) e SUG-05 (localização): altera só os campos enviados.
     * Devolve as PreferenciasUtilizador completas, ou null se o utilizador não existir.
     */
    async alterar(idUtilizador, campos) {
      const colunas = COLUNAS_ALTERAVEIS.filter((c) => Object.hasOwn(campos, c));
      if (colunas.length) {
        await pool.execute(
          `UPDATE PreferenciaUtilizador SET ${colunas.map((c) => `${c} = ?`).join(', ')} WHERE idUtilizador = ?`,
          [...colunas.map((c) => paraBd(c, campos[c])), idUtilizador],
        );
      }
      // Lê de volta em vez de confiar no affectedRows: um UPDATE com os mesmos valores não muda linhas
      return obter(idUtilizador);
    },
  };
}
