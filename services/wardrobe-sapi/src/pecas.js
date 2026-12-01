// Acesso às peças (Peca, PecaEtiquetaMeteorologica, em dw_principal). É o único sítio da Wardrobe SAPI
// que escreve SQL das peças: as rotas validam o pedido e chamam estas funções.
//
// - Sempre pool.execute com `?` (prepared statements): os valores nunca entram no texto do SQL.
//   Só a estrutura muda (que filtros entram), e essa vem do código, nunca do pedido.
// - Colunas explícitas, sem SELECT *.
// - Posse (NFR-05): todas as consultas levam `idUtilizador = ?`. A peça de outra pessoa não aparece,
//   como se não existisse.
// - Categoria ou etiqueta inexistente: não se verifica antes de gravar. Grava-se logo e a chave
//   estrangeira da BD recusa; o erro passa a 422 com o campo certo.
import { validacao } from '@garms/common';

// ER_NO_REFERENCED_ROW_2: a chave estrangeira aponta para uma linha que não existe
const MYSQL_REFERENCIA_INEXISTENTE = 1452;

// Chave estrangeira (migração V001) → campo do pedido
const CAMPO_DA_CHAVE = {
  fk_peca_categoria: { campo: 'idCategoria', erro: 'categoria inexistente' },
  fk_pe_etiqueta: { campo: 'etiquetasMeteo', erro: 'etiqueta meteorológica inexistente' },
  fk_peca_utilizador: { campo: 'idUtilizador', erro: 'utilizador inexistente' },
};

/** Erro de chave estrangeira do MySQL → 422 VALIDACAO; outros erros passam tal como vieram. */
function traduzirErroReferencia(erro) {
  if (erro.errno !== MYSQL_REFERENCIA_INEXISTENTE) return erro;
  const chave = Object.keys(CAMPO_DA_CHAVE).find((nome) => erro.message?.includes(`\`${nome}\``));
  return chave ? validacao([CAMPO_DA_CHAVE[chave]]) : erro;
}

// Colunas de PecaResumo, mais foto e estadoFoto para as rotas calcularem a miniaturaUrl
const COLUNAS_RESUMO =
  'p.idPeca, p.nome, p.idCategoria, c.nome AS nomeCategoria, p.estacao, p.corNome, p.corCodigo, ' +
  'p.favorita, p.foto, p.estadoFoto';

// Colunas extra do detalhe (PecaRegisto). `usos` conta os dias em que a peça foi usada (RegistoUsoPeca).
const COLUNAS_DETALHE =
  `${COLUNAS_RESUMO}, p.idUtilizador, p.dataCriado, p.eliminadaData, ` +
  '(SELECT COUNT(*) FROM RegistoUsoPeca r WHERE r.idPeca = p.idPeca) AS usos';

const COLUNAS_ETIQUETA = 'e.idEtiquetaMeteorologica, e.codigo, e.nomeApresentado, e.grupo';

/** Escapa %, _ e \ para o texto da pesquisa ser procurado tal como está (LIKE). */
function escaparLike(texto) {
  return texto.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** O SET do MySQL chega como texto ('verao,outono'); o contrato quer uma lista. */
function lerEstacoes(valor) {
  if (Array.isArray(valor)) return valor;
  if (valor instanceof Set) return [...valor];
  return valor ? String(valor).split(',') : [];
}

/** Linha da BD → peça resumida (ainda com foto e estadoFoto; as rotas trocam-nos pelos URLs). */
function lerResumo(linha) {
  return {
    idPeca: linha.idPeca,
    nome: linha.nome,
    categoria: { idCategoria: linha.idCategoria, nome: linha.nomeCategoria },
    estacao: lerEstacoes(linha.estacao),
    corNome: linha.corNome,
    corCodigo: linha.corCodigo,
    favorita: Boolean(linha.favorita),
    foto: linha.foto,
    estadoFoto: linha.estadoFoto,
  };
}

/**
 * @param {import('mysql2/promise').Pool} pool
 */
export function criarRepositorioPecas(pool) {
  const repositorio = {
    /**
     * WDB-01 (e OTF-03/04 com `ids`, SUG-01/02): peças não eliminadas do utilizador, mais recentes primeiro.
     * @returns {Promise<{ itens: object[], total: number }>}
     */
    async listar({ idUtilizador, ids, q, idCategoria, estacao, corNome, favorita, page, size }) {
      const condicoes = ['p.idUtilizador = ?', 'p.eliminadaData IS NULL'];
      const params = [idUtilizador];

      if (ids?.length) {
        condicoes.push(`p.idPeca IN (${ids.map(() => '?').join(', ')})`);
        params.push(...ids);
      }
      if (q !== undefined) {
        condicoes.push('p.nome LIKE ?');
        params.push(`%${escaparLike(q)}%`);
      }
      if (idCategoria !== undefined) {
        condicoes.push('p.idCategoria = ?');
        params.push(idCategoria);
      }
      if (estacao !== undefined) {
        condicoes.push('FIND_IN_SET(?, p.estacao) > 0');
        params.push(estacao);
      }
      if (corNome !== undefined) {
        condicoes.push('p.corNome = ?');
        params.push(corNome);
      }
      if (favorita !== undefined) {
        condicoes.push('p.favorita = ?');
        params.push(favorita ? 1 : 0);
      }

      const onde = condicoes.join(' AND ');
      // LIMIT/OFFSET também como parâmetros. Vão como texto: com prepared statements, o MySQL 8
      // recusa números do mysql2 nestes dois lugares (ER_WRONG_ARGUMENTS).
      const [[linhas], [[{ total }]]] = await Promise.all([
        pool.execute(
          `SELECT ${COLUNAS_RESUMO} FROM Peca p JOIN Categoria c ON c.idCategoria = p.idCategoria ` +
            `WHERE ${onde} ORDER BY p.dataCriado DESC, p.idPeca DESC LIMIT ? OFFSET ?`,
          [...params, String(size), String((page - 1) * size)],
        ),
        pool.execute(`SELECT COUNT(*) AS total FROM Peca p WHERE ${onde}`, params),
      ]);

      return { itens: linhas.map(lerResumo), total: Number(total) };
    },

    /**
     * WDB-03: uma peça do utilizador, com etiquetas e número de usos. Devolve também peças eliminadas
     * (o histórico e os conjuntos continuam a mostrá-las); quem decide o que fazer com elas é a PAPI.
     * @returns {Promise<object | null>} null se não existir ou for de outra pessoa (→ 404)
     */
    async obter(idUtilizador, idPeca) {
      // As etiquetas pedem-se ao mesmo tempo; só são devolvidas se a peça for do utilizador
      const [[linhas], [etiquetasMeteo]] = await Promise.all([
        pool.execute(
          `SELECT ${COLUNAS_DETALHE} FROM Peca p JOIN Categoria c ON c.idCategoria = p.idCategoria ` +
            'WHERE p.idPeca = ? AND p.idUtilizador = ?',
          [idPeca, idUtilizador],
        ),
        pool.execute(
          `SELECT ${COLUNAS_ETIQUETA} FROM PecaEtiquetaMeteorologica pe ` +
            'JOIN EtiquetaMeteorologica e ON e.idEtiquetaMeteorologica = pe.idEtiquetaMeteorologica ' +
            'WHERE pe.idPeca = ? ORDER BY e.idEtiquetaMeteorologica',
          [idPeca],
        ),
      ]);
      const [linha] = linhas;
      if (!linha) return null;

      return {
        ...lerResumo(linha),
        idUtilizador: linha.idUtilizador,
        etiquetasMeteo,
        dataCriado: linha.dataCriado,
        eliminadaData: linha.eliminadaData,
        usos: Number(linha.usos),
      };
    },

    /**
     * ADD-02: grava a Peca e as suas etiquetas numa só transação (ou fica tudo, ou nada) e devolve a
     * peça como ficou na BD. A foto já foi confirmada pela rota. estadoFoto fica 'pendente' (DEFAULT):
     * a miniatura é do SCRUM-120.
     */
    async criar({ idUtilizador, foto, nome, idCategoria, estacao, corNome, corCodigo, etiquetasMeteo }) {
      const ligacao = await pool.getConnection();
      let idPeca;
      try {
        await ligacao.beginTransaction();
        const [resultado] = await ligacao.execute(
          'INSERT INTO Peca (idUtilizador, idCategoria, nome, foto, corNome, corCodigo, estacao) ' +
            'VALUES (?, ?, ?, ?, ?, ?, ?)',
          // O SET do MySQL recebe as estações como texto separado por vírgulas
          [idUtilizador, idCategoria, nome, foto, corNome, corCodigo, estacao.join(',')],
        );
        idPeca = resultado.insertId;
        if (etiquetasMeteo.length) {
          await ligacao.execute(
            'INSERT INTO PecaEtiquetaMeteorologica (idPeca, idEtiquetaMeteorologica) VALUES ' +
              etiquetasMeteo.map(() => '(?, ?)').join(', '),
            etiquetasMeteo.flatMap((idEtiqueta) => [idPeca, idEtiqueta]),
          );
        }
        await ligacao.commit();
      } catch (erro) {
        await ligacao.rollback().catch(() => {});
        throw traduzirErroReferencia(erro);
      } finally {
        ligacao.release();
      }
      // Lê de volta (depois do commit) para devolver dataCriado, estadoFoto, etiquetas e categoria
      return repositorio.obter(idUtilizador, idPeca);
    },

    /**
     * WDB-04 (editar), WDB-05 (favorita), WDB-06 (eliminadaData): altera só os campos enviados, numa
     * transação. As etiquetas enviadas substituem as anteriores. Uma foto nova volta a pôr
     * estadoFoto = 'pendente' (a miniatura tem de ser gerada outra vez, SCRUM-120).
     * @returns {Promise<object | null>} a peça como ficou, ou null se não for do utilizador (→ 404)
     */
    async alterar(idUtilizador, idPeca, alteracoes) {
      // Coluna da Peca → valor para a BD. Os nomes das colunas vêm daqui, nunca do pedido.
      const colunas = [];
      const valores = [];
      const definir = (coluna, valor) => {
        colunas.push(`${coluna} = ?`);
        valores.push(valor);
      };
      for (const campo of ['nome', 'idCategoria', 'corNome', 'corCodigo', 'eliminadaData']) {
        if (alteracoes[campo] !== undefined) definir(campo, alteracoes[campo]);
      }
      if (alteracoes.estacao !== undefined) definir('estacao', alteracoes.estacao.join(','));
      if (alteracoes.favorita !== undefined) definir('favorita', alteracoes.favorita ? 1 : 0);
      if (alteracoes.foto !== undefined) {
        definir('foto', alteracoes.foto);
        definir('estadoFoto', 'pendente');
      }

      const ligacao = await pool.getConnection();
      try {
        await ligacao.beginTransaction();
        // Posse primeiro (e bloqueia a linha até ao fim da transação): de outra pessoa = não existe
        const [donas] = await ligacao.execute(
          'SELECT idPeca FROM Peca WHERE idPeca = ? AND idUtilizador = ? FOR UPDATE',
          [idPeca, idUtilizador],
        );
        if (!donas.length) {
          await ligacao.rollback();
          return null;
        }

        if (colunas.length) {
          await ligacao.execute(`UPDATE Peca SET ${colunas.join(', ')} WHERE idPeca = ? AND idUtilizador = ?`, [
            ...valores,
            idPeca,
            idUtilizador,
          ]);
        }
        if (alteracoes.etiquetasMeteo !== undefined) {
          await ligacao.execute('DELETE FROM PecaEtiquetaMeteorologica WHERE idPeca = ?', [idPeca]);
          if (alteracoes.etiquetasMeteo.length) {
            await ligacao.execute(
              'INSERT INTO PecaEtiquetaMeteorologica (idPeca, idEtiquetaMeteorologica) VALUES ' +
                alteracoes.etiquetasMeteo.map(() => '(?, ?)').join(', '),
              alteracoes.etiquetasMeteo.flatMap((idEtiqueta) => [idPeca, idEtiqueta]),
            );
          }
        }
        await ligacao.commit();
      } catch (erro) {
        await ligacao.rollback().catch(() => {});
        throw traduzirErroReferencia(erro);
      } finally {
        ligacao.release();
      }
      return repositorio.obter(idUtilizador, idPeca);
    },
  };
  return repositorio;
}
