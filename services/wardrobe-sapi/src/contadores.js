// Contadores do utilizador (ContadoresUtilizador), para o GET /me (ACC-04) e o perfil (PER-04), pela
// Wardrobe PAPI (GET /summary). Contam peças, conjuntos e registos de uso de dw_principal.

/**
 * @param {import('mysql2/promise').Pool} pool
 */
export function criarRepositorioContadores(pool) {
  return {
    /** Não conta peças eliminadas (contrato: GET /stats). Uma só ida à BD, com subconsultas. */
    async obter(idUtilizador) {
      const [[linha]] = await pool.execute(
        'SELECT ' +
          '(SELECT COUNT(*) FROM Peca WHERE idUtilizador = ? AND eliminadaData IS NULL) AS pecas, ' +
          '(SELECT COUNT(*) FROM Conjunto WHERE idUtilizador = ?) AS conjuntos, ' +
          '(SELECT COUNT(*) FROM RegistoUso WHERE idUtilizador = ?) AS usos, ' +
          '(SELECT COUNT(*) FROM Peca WHERE idUtilizador = ? AND eliminadaData IS NULL AND favorita = 1) AS pecasFavoritas, ' +
          '(SELECT COUNT(*) FROM Conjunto WHERE idUtilizador = ? AND conjuntoFavorito = 1) AS conjuntosFavoritos',
        Array(5).fill(idUtilizador),
      );
      return {
        pecas: Number(linha.pecas),
        conjuntos: Number(linha.conjuntos),
        usos: Number(linha.usos),
        favoritos: { pecas: Number(linha.pecasFavoritas), conjuntos: Number(linha.conjuntosFavoritos) },
      };
    },
  };
}
