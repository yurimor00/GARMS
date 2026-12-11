import { contaAtivaNaTransacao } from './contaAtivaTransacao.js';

// Acesso aos registos de uso (RegistoUso, RegistoUsoPeca, em dw_principal): HIS-01 (SCRUM-33), HIS-02 (SCRUM-34)
// e HIS-03 (SCRUM-35).
// É o único sítio da Wardrobe SAPI que escreve SQL do histórico: a rota valida o pedido e chama estas funções.
//
// - O registo é uma «fotografia» do dia: copia o nome do conjunto e as peças, para o histórico
//   continuar certo se o conjunto for alterado ou apagado (idConjunto passa a NULL pelo ON DELETE SET NULL).
// - A cópia é feita aqui, na mesma transação que o INSERT, para o nome e as peças serem os do momento.
// - Posse (NFR-05): o conjunto só é encontrado se for do utilizador (`idUtilizador = ?`); senão → null (404).
// - Peças copiadas: só as que não estão eliminadas. Se todas estiverem eliminadas, copiam-se todas, para o
//   registo nunca ficar sem peças.

const COLUNAS_REGISTO =
  'r.idRegistoUso, r.dataUso, r.idConjunto, r.nomeConjunto, r.origem, r.condicaoMeteo, r.temperatura';

/** DATE do MySQL (Date à meia-noite UTC, porque o pool usa timezone 'Z') → "AAAA-MM-DD". */
function data(valor) {
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  return valor === null || valor === undefined ? null : String(valor).slice(0, 10);
}

// HIS-03: quantas peças aparecem em cada lista (mais usadas e menos usadas)
export const LIMITE_ESTATISTICAS = 5;

/**
 * HIS-03: usos de cada peça → { maisUsadas, menosUsadas }, no máximo `limite` em cada.
 * - maisUsadas: só peças usadas pelo menos uma vez, da mais usada para a menos usada.
 * - menosUsadas: as restantes (incluindo as nunca usadas), da menos usada para a mais usada. Uma peça
 *   nunca aparece nas duas listas, mesmo com poucas peças.
 * Empates: por nome e depois por idPeca, para a ordem ser sempre a mesma.
 */
export function ordenarUsos(usos, limite = LIMITE_ESTATISTICAS) {
  const porNome = (a, b) => a.nome.localeCompare(b.nome, 'pt') || a.idPeca - b.idPeca;
  const maisUsadas = usos
    .filter((u) => u.vezes > 0)
    .sort((a, b) => b.vezes - a.vezes || porNome(a, b))
    .slice(0, limite);
  const escolhidas = new Set(maisUsadas.map((u) => u.idPeca));
  const menosUsadas = usos
    .filter((u) => !escolhidas.has(u.idPeca))
    .sort((a, b) => a.vezes - b.vezes || porNome(a, b))
    .slice(0, limite);
  return { maisUsadas, menosUsadas };
}

const numeroOuNull = (valor) => (valor === null || valor === undefined ? null : Number(valor));

function lerRegisto(linha, pecas) {
  return {
    idRegistoUso: linha.idRegistoUso,
    dataUso: data(linha.dataUso),
    idConjunto: linha.idConjunto ?? null,
    nomeConjunto: linha.nomeConjunto,
    origem: linha.origem,
    condicaoMeteo: linha.condicaoMeteo ?? null,
    temperatura: numeroOuNull(linha.temperatura),
    pecas,
  };
}

/**
 * @param {import('mysql2/promise').Pool} pool
 */
export function criarRepositorioRegistosUso(pool) {
  const repositorio = {
        /**
     * HIS-03: quantas vezes cada peça do utilizador (não eliminada) foi usada desde uma data (inclusive),
     * contando os registos de uso (RegistoUsoPeca), incluindo os das sugestões aceites. As peças nunca
     * usadas no período vêm com vezes = 0 (é o que mostra as peças esquecidas).
     * @param {number} idUtilizador
     * @param {string | null} desde "AAAA-MM-DD", ou null para contar todos os registos
     * @returns {Promise<Array<{ idPeca: number, nome: string, foto: string | null, estadoFoto: string, vezes: number }>>}
     */
    async contarUsosPecas(idUtilizador, desde) {
      const condicaoData = desde ? ' AND r.dataUso >= ?' : '';
      const [linhas] = await pool.execute(
        'SELECT p.idPeca, p.nome, p.foto, p.estadoFoto, COUNT(r.idRegistoUso) AS vezes FROM Peca p ' +
          'LEFT JOIN RegistoUsoPeca rp ON rp.idPeca = p.idPeca ' +
          `LEFT JOIN RegistoUso r ON r.idRegistoUso = rp.idRegistoUso AND r.idUtilizador = ?${condicaoData} ` +
          'WHERE p.idUtilizador = ? AND p.eliminadaData IS NULL ' +
          'GROUP BY p.idPeca, p.nome, p.foto, p.estadoFoto',
        desde ? [idUtilizador, desde, idUtilizador] : [idUtilizador, idUtilizador],
      );
      return linhas.map((l) => ({
        idPeca: l.idPeca,
        nome: l.nome,
        foto: l.foto,
        estadoFoto: l.estadoFoto,
        vezes: Number(l.vezes),
      }));
    },
    /**
     * HIS-01: regista que o utilizador usou um conjunto numa data.
     * @param {{ idUtilizador: number, idConjunto: number, dataUso: string, origem: string,
     *   condicaoMeteo: string | null, temperatura: number | null }} dados
     * @returns {Promise<object | null>} o registo criado, ou null se o conjunto não existir ou for de outra pessoa
     */
    async criar({ idUtilizador, idConjunto, dataUso, origem, condicaoMeteo, temperatura }) {
      const ligacao = await pool.getConnection();
      let idRegistoUso;
      try {
        await ligacao.beginTransaction();
        if (!(await contaAtivaNaTransacao(ligacao, idUtilizador))) {
          await ligacao.rollback();
          return null;
        }

        const [conjuntos] = await ligacao.execute(
          'SELECT c.nome FROM Conjunto c WHERE c.idConjunto = ? AND c.idUtilizador = ?',
          [idConjunto, idUtilizador],
        );
        const [conjunto] = conjuntos;
        if (!conjunto) {
          await ligacao.rollback();
          return null;
        }

        const [pecasConjunto] = await ligacao.execute(
          'SELECT p.idPeca, p.eliminadaData FROM ConjuntoPeca cp JOIN Peca p ON p.idPeca = cp.idPeca ' +
            'WHERE cp.idConjunto = ? ORDER BY p.idPeca ASC',
          [idConjunto],
        );
        const ativas = pecasConjunto.filter((p) => p.eliminadaData === null);
        const idsPecas = (ativas.length ? ativas : pecasConjunto).map((p) => p.idPeca);

        const [resultado] = await ligacao.execute(
          'INSERT INTO RegistoUso (idUtilizador, idConjunto, dataUso, nomeConjunto, condicaoMeteo, temperatura, origem) ' +
            'VALUES (?, ?, ?, ?, ?, ?, ?)',
          [idUtilizador, idConjunto, dataUso, conjunto.nome, condicaoMeteo, temperatura, origem],
        );
        idRegistoUso = resultado.insertId;

        if (idsPecas.length) {
          await ligacao.execute(
            'INSERT INTO RegistoUsoPeca (idRegistoUso, idPeca) VALUES ' + idsPecas.map(() => '(?, ?)').join(', '),
            idsPecas.flatMap((idPeca) => [idRegistoUso, idPeca]),
          );
        }

        await ligacao.commit();
      } catch (erro) {
        await ligacao.rollback().catch(() => {});
        throw erro;
      } finally {
        ligacao.release();
      }

      return repositorio.obter(idUtilizador, idRegistoUso);
    },

    /**
     * HIS-02: registos do utilizador entre duas datas (inclusive), do mais recente para o mais antigo.
     * As peças de todos os registos vêm numa só consulta.
     * @param {number} idUtilizador
     * @param {{ desde: string, ate: string }} periodo datas "AAAA-MM-DD"
     * @returns {Promise<object[]>}
     */
    async listar(idUtilizador, { desde, ate }) {
      const [linhas] = await pool.execute(
        `SELECT ${COLUNAS_REGISTO} FROM RegistoUso r ` +
          'WHERE r.idUtilizador = ? AND r.dataUso BETWEEN ? AND ? ' +
          'ORDER BY r.dataUso DESC, r.idRegistoUso DESC',
        [idUtilizador, desde, ate],
      );
      if (!linhas.length) return [];

      const ids = linhas.map((l) => l.idRegistoUso);
      const [pecas] = await pool.execute(
        'SELECT rp.idRegistoUso, p.idPeca, p.foto, p.estadoFoto, p.eliminadaData FROM RegistoUsoPeca rp ' +
          `JOIN Peca p ON p.idPeca = rp.idPeca WHERE rp.idRegistoUso IN (${ids.map(() => '?').join(', ')}) ` +
          'ORDER BY rp.idRegistoUso, p.idPeca ASC',
        ids,
      );
      const porRegisto = new Map(ids.map((id) => [id, []]));
      for (const p of pecas) {
        porRegisto.get(p.idRegistoUso)?.push({
          idPeca: p.idPeca,
          foto: p.foto,
          estadoFoto: p.estadoFoto,
          eliminada: p.eliminadaData !== null,
        });
      }
      return linhas.map((linha) => lerRegisto(linha, porRegisto.get(linha.idRegistoUso) ?? []));
    },

    /**
     * Um registo do utilizador, com as peças (foto e estado, para a rota trocar pela miniatura).
     * @returns {Promise<object | null>}
     */
    async obter(idUtilizador, idRegistoUso) {
      const [linhas] = await pool.execute(
        `SELECT ${COLUNAS_REGISTO} FROM RegistoUso r WHERE r.idRegistoUso = ? AND r.idUtilizador = ?`,
        [idRegistoUso, idUtilizador],
      );
      const [linha] = linhas;
      if (!linha) return null;

      const [pecas] = await pool.execute(
        'SELECT p.idPeca, p.foto, p.estadoFoto, p.eliminadaData FROM RegistoUsoPeca rp ' +
          'JOIN Peca p ON p.idPeca = rp.idPeca WHERE rp.idRegistoUso = ? ORDER BY p.idPeca ASC',
        [idRegistoUso],
      );
      return lerRegisto(
        linha,
        pecas.map((p) => ({ idPeca: p.idPeca, foto: p.foto, estadoFoto: p.estadoFoto, eliminada: p.eliminadaData !== null })),
      );
    },
  };
  return repositorio;
}
