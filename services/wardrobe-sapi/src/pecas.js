// Acesso às peças (Peca, PecaEtiquetaMeteorologica, em dw_principal). É o único sítio da Wardrobe SAPI
// que escreve SQL das peças: as rotas validam o pedido e chamam estas funções.
//
// - Sempre pool.execute com `?` (prepared statements): os valores nunca entram no texto do SQL.
//   Só a estrutura muda (que filtros entram), e essa vem do código, nunca do pedido.
// - Colunas explícitas, sem SELECT *.
// - Posse (NFR-05): todas as consultas levam `idUtilizador = ?`. A peça de outra pessoa não aparece,
//   como se não existisse.

// Colunas de PecaResumo, mais foto e estadoFoto para as rotas calcularem a miniaturaUrl
const COLUNAS_RESUMO =
  'p.idPeca, p.nome, p.idCategoria, c.nome AS nomeCategoria, p.estacao, p.corNome, p.corCodigo, ' +
  'p.favorita, p.foto, p.estadoFoto';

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
  return {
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
  };
}
