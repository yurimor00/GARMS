import { validacao } from '@garms/common';
import { contaAtivaNaTransacao } from './contaAtivaTransacao.js';

const MYSQL_REFERENCIA_INEXISTENTE = 1452;

const UTILIZADOR_INEXISTENTE = { campo: 'idUtilizador', erro: 'utilizador inexistente' };
const PECA_INEXISTENTE = { campo: 'pecas', erro: 'peça inexistente' };

const COLUNAS_CONJUNTO =
  'c.idConjunto, c.idUtilizador, c.nome, c.codigoEstilo, c.conjuntoFavorito, ' +
  '(SELECT COUNT(*) FROM RegistoUso r WHERE r.idConjunto = c.idConjunto) AS usos';

const COLUNAS_PECA_CONJUNTO =
  'cp.idConjunto, p.idPeca, p.foto, p.estadoFoto, p.eliminadaData';

async function executarComReferencia(ligacao, sql, params, campoSeFalhar) {
  try {
    return await ligacao.execute(sql, params);
  } catch (erro) {
    if (erro.errno === MYSQL_REFERENCIA_INEXISTENTE) throw validacao([campoSeFalhar]);
    throw erro;
  }
}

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
    async listar({ idUtilizador, codigoEstilo, conjuntoFavorito, page = 1, size = 15 }) {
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

      const where = `WHERE ${condicoes.join(' AND ')}`;
      const [[contagem]] = await pool.execute(
        `SELECT COUNT(*) AS total FROM Conjunto c ${where}`,
        params,
      );
      const total = Number(contagem.total);

      const limite = Math.max(1, Number(size));
      const deslocamento = Math.max(0, (Number(page) - 1) * limite);

      // LIMIT/OFFSET como parâmetros em texto: com prepared statements, o MySQL 8
      // recusa números do mysql2 nestes dois lugares (ER_WRONG_ARGUMENTS).
      const [linhas] = await pool.execute(
        `SELECT ${COLUNAS_CONJUNTO} FROM Conjunto c ${where} ORDER BY c.idConjunto DESC LIMIT ? OFFSET ?`,
        [...params, String(limite), String(deslocamento)],
      );

      const ids = linhas.map((l) => l.idConjunto);
      const pecasPorConjunto = await carregarPecasPorConjunto(pool, ids);
      const itens = linhas.map((linha) => lerConjunto(linha, pecasPorConjunto.get(linha.idConjunto) ?? []));

      return { itens, total };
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
        if (!(await contaAtivaNaTransacao(ligacao, idUtilizador))) {
          throw validacao([UTILIZADOR_INEXISTENTE]);
        }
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
     * OTF-04 / OTF-06: altera campos do conjunto e, se `pecas` vier, substitui ConjuntoPeca.
     * @returns {Promise<object | null>} null se não existir ou for de outra pessoa (→ 404)
     */
    async alterar(idUtilizador, idConjunto, alteracoes) {
      const ligacao = await pool.getConnection();
      try {
        await ligacao.beginTransaction();
        if (!(await contaAtivaNaTransacao(ligacao, idUtilizador))) {
          await ligacao.rollback();
          return null;
        }

        const [existentes] = await ligacao.execute(
          'SELECT idConjunto FROM Conjunto WHERE idConjunto = ? AND idUtilizador = ?',
          [idConjunto, idUtilizador],
        );
        if (!existentes.length) {
          await ligacao.rollback();
          return null;
        }

        const sets = [];
        const params = [];

        if (alteracoes.nome !== undefined) {
          sets.push('nome = ?');
          params.push(alteracoes.nome);
        }
        if (alteracoes.codigoEstilo !== undefined) {
          sets.push('codigoEstilo = ?');
          params.push(alteracoes.codigoEstilo);
        }
        if (alteracoes.conjuntoFavorito !== undefined) {
          sets.push('conjuntoFavorito = ?');
          params.push(alteracoes.conjuntoFavorito ? 1 : 0);
        }

        if (sets.length) {
          await ligacao.execute(
            `UPDATE Conjunto SET ${sets.join(', ')} WHERE idConjunto = ? AND idUtilizador = ?`,
            [...params, idConjunto, idUtilizador],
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
     * OTF-05: elimina um conjunto do utilizador (RegistoUso/Evento ficam com idConjunto = NULL).
     * @returns {Promise<boolean>} false se não existir ou for de outra pessoa (→ 404)
     */
    async eliminar(idUtilizador, idConjunto) {
      // Antes era um DELETE autonomo: nao esperava pelo bloqueio da conta.
      const ligacao = await pool.getConnection();
      try {
        await ligacao.beginTransaction();
        if (!(await contaAtivaNaTransacao(ligacao, idUtilizador))) {
          await ligacao.rollback();
          return false;
        }
        const [resultado] = await ligacao.execute(
          'DELETE FROM Conjunto WHERE idConjunto = ? AND idUtilizador = ?',
          [idConjunto, idUtilizador],
        );
        await ligacao.commit();
        return resultado.affectedRows > 0;
      } catch (erro) {
        await ligacao.rollback().catch(() => {});
        throw erro;
      } finally {
        ligacao.release();
      }
    },
  };

  return repositorio;
}
