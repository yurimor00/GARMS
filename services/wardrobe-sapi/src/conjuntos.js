// Acesso aos conjuntos (Conjunto, ConjuntoPeca, em dw_principal). É o único sítio da Wardrobe SAPI
// que escreve SQL dos conjuntos: as rotas validam o pedido e chamam estas funções.
//
// - Sempre pool.execute com `?` (prepared statements).
// - Colunas explícitas, sem SELECT *.
// - Posse (NFR-05): todas as consultas levam `idUtilizador = ?`. O conjunto de outra pessoa não
//   aparece (404).
// - Peças associadas (ConjuntoPeca): na leitura devolve também peças eliminadas (eliminadaData != NULL)
//   com `eliminada: true` e a miniatura (SCRUM-121).
import { validacao } from '@garms/common';

const MYSQL_REFERENCIA_INEXISTENTE = 1452;

const UTILIZADOR_INEXISTENTE = { campo: 'idUtilizador', erro: 'utilizador inexistente' };
const PECA_INEXISTENTE = { campo: 'pecas', erro: 'peça inexistente' };

const COLUNAS_CONJUNTO =
  'c.idConjunto, c.idUtilizador, c.nome, c.codigoEstilo, c.conjuntoFavorito, ' +
  '(SELECT COUNT(*) FROM RegistoUso r WHERE r.idConjunto = c.idConjunto) AS usos';

const COLUNAS_PECA_CONJUNTO =
  'cp.idConjunto, p.idPeca, p.foto, p.estadoFoto, p.eliminadaData';

/** Corre uma instrução; se a chave estrangeira a recusar, lança 422 no campo indicado. */
async function executarComReferencia(ligacao, sql, params, campoSeFalhar) {
  try {
    return await ligacao.execute(sql, params);
  } catch (erro) {
    if (erro.errno === MYSQL_REFERENCIA_INEXISTENTE) throw validacao([campoSeFalhar]);
    throw erro;
  }
}

/** Grava as peças do conjunto (um só INSERT). Peça inexistente → 422. */
async function gravarPecasConjunto(ligacao, idConjunto, pecas) {
  if (!pecas.length) return;
  await executarComReferencia(
    ligacao,
    'INSERT INTO ConjuntoPeca (idConjunto, idPeca) VALUES ' +
      pecas.map(() => '(?, ?)').join(', '),
    pecas.flatMap((idPeca) => [idConjunto, idPeca]),
    PECA_INEXISTENTE,
  );
}

/** Carrega as peças de um ou mais conjuntos, agrupadas por idConjunto. */
async function carregarPecasPorConjunto(executor, idsConjuntos) {
  const mapa = new Map(idsConjuntos.map((id) => [id, []]));
  if (!idsConjuntos.length) return mapa;

  const placeholders = idsConjuntos.map(() => '?').join(', ');
  const [linhas] = await executor.execute(
    `SELECT ${COLUNAS_PECA_CONJUNTO} FROM ConjuntoPeca cp ` +
      'JOIN Peca p ON p.idPeca = cp.idPeca ' +
      `WHERE cp.idConjunto IN (${placeholders}) ORDER BY cp.idPeca ASC`,
    idsConjuntos,
  );

  for (const linha of linhas) {
    mapa.get(linha.idConjunto)?.push({
      idPeca: linha.idPeca,
      foto: linha.foto,
      estadoFoto: linha.estadoFoto,
      eliminada: linha.eliminadaData !== null,
    });
  }
  return mapa;
}

function lerConjunto(linha, pecas) {
  return {
    idConjunto: linha.idConjunto,
    idUtilizador: linha.idUtilizador,
    nome: linha.nome,
    codigoEstilo: linha.codigoEstilo ?? null,
    conjuntoFavorito: Boolean(linha.conjuntoFavorito),
    pecas,
    usos: Number(linha.usos),
  };
}

/**
 * @param {import('mysql2/promise').Pool} pool
 */
export function criarRepositorioConjuntos(pool) {
  const repositorio = {
    /**
     * OTF-01: lista paginada dos conjuntos do utilizador, mais recentes primeiro (idConjunto DESC).
     * @returns {Promise<{ itens: object[], total: number }>}
     */
    async listar({ idUtilizador, codigoEstilo, conjuntoFavorito, page, size }) {
      const condicoes = ['c.idUtilizador = ?'];
      const params = [idUtilizador];

      if (codigoEstilo !== undefined) {
        condicoes.push('c.codigoEstilo = ?');
        params.push(codigoEstilo);
      }
      if (conjuntoFavorito !== undefined) {
        condicoes.push('c.conjuntoFavorito = ?');
        params.push(conjuntoFavorito ? 1 : 0);
      }

      const onde = condicoes.join(' AND ');
      const [[linhas], [[{ total }]]] = await Promise.all([
        pool.execute(
          `SELECT ${COLUNAS_CONJUNTO} FROM Conjunto c ` +
            `WHERE ${onde} ORDER BY c.idConjunto DESC LIMIT ? OFFSET ?`,
          [...params, String(size), String((page - 1) * size)],
        ),
        pool.execute(`SELECT COUNT(*) AS total FROM Conjunto c WHERE ${onde}`, params),
      ]);

      const idsConjuntos = linhas.map((l) => l.idConjunto);
      const pecasPorConjunto = await carregarPecasPorConjunto(pool, idsConjuntos);

      const itens = linhas.map((linha) =>
        lerConjunto(linha, pecasPorConjunto.get(linha.idConjunto) ?? []),
      );
      return { itens, total: Number(total) };
    },

    /**
     * OTF-02: detalhe de um conjunto do utilizador (inclui peças eliminadas).
     * @returns {Promise<object | null>} null se não existir ou for de outra pessoa (→ 404)
     */
    async obter(idUtilizador, idConjunto) {
      const [linhas] = await pool.execute(
        `SELECT ${COLUNAS_CONJUNTO} FROM Conjunto c WHERE c.idConjunto = ? AND c.idUtilizador = ?`,
        [idConjunto, idUtilizador],
      );
      const [linha] = linhas;
      if (!linha) return null;

      const pecasPorConjunto = await carregarPecasPorConjunto(pool, [idConjunto]);
      return lerConjunto(linha, pecasPorConjunto.get(idConjunto) ?? []);
    },

    /**
     * OTF-03: grava Conjunto e ConjuntoPeca numa só transação e devolve o registo completo.
     */
    async criar({ idUtilizador, nome, codigoEstilo = null, pecas }) {
      const ligacao = await pool.getConnection();
      let idConjunto;
      try {
        await ligacao.beginTransaction();
        const [resultado] = await executarComReferencia(
          ligacao,
          'INSERT INTO Conjunto (idUtilizador, nome, codigoEstilo) VALUES (?, ?, ?)',
          [idUtilizador, nome, codigoEstilo],
          UTILIZADOR_INEXISTENTE,
        );
        idConjunto = resultado.insertId;
        await gravarPecasConjunto(ligacao, idConjunto, pecas);
        await ligacao.commit();
      } catch (erro) {
        await ligacao.rollback().catch(() => {});
        throw erro;
      } finally {
        ligacao.release();
      }
      return repositorio.obter(idUtilizador, idConjunto);
    },

    /**
     * OTF-04 / OTF-06: altera só os campos enviados numa transação. As peças enviadas substituem
     * as anteriores em ConjuntoPeca.
     * @returns {Promise<object | null>} o conjunto atualizado, ou null se não for do utilizador (→ 404)
     */
    async alterar(idUtilizador, idConjunto, alteracoes) {
      const colunas = [];
      const valores = [];
      const definir = (coluna, valor) => {
        colunas.push(`${coluna} = ?`);
        valores.push(valor);
      };

      if (alteracoes.nome !== undefined) definir('nome', alteracoes.nome);
      if (alteracoes.codigoEstilo !== undefined) definir('codigoEstilo', alteracoes.codigoEstilo);
      if (alteracoes.conjuntoFavorito !== undefined) {
        definir('conjuntoFavorito', alteracoes.conjuntoFavorito ? 1 : 0);
      }

      const ligacao = await pool.getConnection();
      try {
        await ligacao.beginTransaction();
        const [donos] = await ligacao.execute(
          'SELECT idConjunto FROM Conjunto WHERE idConjunto = ? AND idUtilizador = ? FOR UPDATE',
          [idConjunto, idUtilizador],
        );
        if (!donos.length) {
          await ligacao.rollback();
          return null;
        }

        if (colunas.length) {
          await ligacao.execute(
            `UPDATE Conjunto SET ${colunas.join(', ')} WHERE idConjunto = ? AND idUtilizador = ?`,
            [...valores, idConjunto, idUtilizador],
          );
        }

        if (alteracoes.pecas !== undefined) {
          await ligacao.execute('DELETE FROM ConjuntoPeca WHERE idConjunto = ?', [idConjunto]);
          await gravarPecasConjunto(ligacao, idConjunto, alteracoes.pecas);
        }

        await ligacao.commit();
      } catch (erro) {
        await ligacao.rollback().catch(() => {});
        throw erro;
      } finally {
        ligacao.release();
      }

      return repositorio.obter(idUtilizador, idConjunto);
    },

    /**
     * OTF-05: apaga o conjunto do utilizador (ConjuntoPeca sai por CASCADE; RegistoUso e Evento
     * ficam com idConjunto = NULL).
     * @returns {Promise<boolean>} false se não existir ou for de outra pessoa (→ 404)
     */
    async eliminar(idUtilizador, idConjunto) {
      const [resultado] = await pool.execute(
        'DELETE FROM Conjunto WHERE idConjunto = ? AND idUtilizador = ?',
        [idConjunto, idUtilizador],
      );
      return resultado.affectedRows > 0;
    },
  };

  return repositorio;
}