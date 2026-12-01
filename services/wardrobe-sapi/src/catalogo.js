// Acesso às tabelas do catálogo (Categoria e EtiquetaMeteorologica, em dw_principal). Só leitura:
// o utilizador MySQL garms_wardrobe_sapi só tem SELECT nestas tabelas. Os dados vêm dos seeds (S001).
import { ESTACOES, ESTILOS } from './dominio.js';

/**
 * @param {import('mysql2/promise').Pool} pool
 */
export function criarRepositorioCatalogo(pool) {
  return {
    /** WDB-02: opções fixas do formulário da peça (schema Catalogo do contrato). */
    async obter() {
      // As duas consultas são independentes: correm em paralelo
      const [[categorias], [etiquetasMeteo]] = await Promise.all([
        pool.execute('SELECT idCategoria, nome FROM Categoria ORDER BY idCategoria'),
        pool.execute(
          'SELECT idEtiquetaMeteorologica, codigo, nomeApresentado, grupo FROM EtiquetaMeteorologica ' +
            'ORDER BY idEtiquetaMeteorologica',
        ),
      ]);
      return { categorias, estacoes: [...ESTACOES], estilos: [...ESTILOS], etiquetasMeteo };
    },
  };
}
