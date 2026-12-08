// Exportação do guarda-roupa (PER-07, SCRUM-98): tudo o que é do utilizador em dw_principal, para o
// ficheiro JSON do RGPD. Só leituras, todas filtradas pelo idUtilizador (nunca se exporta nada de outra
// pessoa). As fotos saem como caminhos no bucket; quem as troca pelos URLs assinados é a rota.
//
// - Peças: só as não eliminadas (as eliminadas já não aparecem na app). Nos conjuntos e no histórico as
//   peças eliminadas continuam, com `eliminada: true`, para o registo ficar completo.
// - Datas: DATE → "AAAA-MM-DD" e TIME → "HH:MM", como no contrato (o mysql2 dá um Date e "HH:MM:SS").

const COLUNAS_PECA =
  'p.idPeca, p.nome, p.idCategoria, c.nome AS nomeCategoria, p.estacao, p.corNome, p.corCodigo, p.favorita, ' +
  'p.foto, p.estadoFoto, p.dataCriado, ' +
  '(SELECT COUNT(*) FROM RegistoUsoPeca r WHERE r.idPeca = p.idPeca) AS usos';

const COLUNAS_PECA_NO_CONJUNTO = 'p.idPeca, p.foto, p.estadoFoto, p.eliminadaData';

/** DATE do MySQL (Date à meia-noite UTC, porque o pool usa timezone 'Z') → "AAAA-MM-DD". */
function data(valor) {
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  return valor === null || valor === undefined ? null : String(valor).slice(0, 10);
}

/** TIME do MySQL ("20:00:00") → "20:00". */
const hora = (valor) => (valor === null || valor === undefined ? null : String(valor).slice(0, 5));

const numeroOuNull = (valor) => (valor === null || valor === undefined ? null : Number(valor));

/** O SET do MySQL chega como texto ('verao,outono'); o contrato quer uma lista. */
function lerEstacoes(valor) {
  if (Array.isArray(valor)) return valor;
  if (valor instanceof Set) return [...valor];
  return valor ? String(valor).split(',') : [];
}

/** Linhas {idX, ...peça} → Map idX → [PecaNoConjunto com foto e estadoFoto] (pela ordem das linhas). */
function agruparPecas(linhas, campoDono) {
  const grupos = new Map();
  for (const linha of linhas) {
    const lista = grupos.get(linha[campoDono]) ?? [];
    lista.push({
      idPeca: linha.idPeca,
      eliminada: linha.eliminadaData !== null && linha.eliminadaData !== undefined,
      foto: linha.foto,
      estadoFoto: linha.estadoFoto,
    });
    grupos.set(linha[campoDono], lista);
  }
  return grupos;
}

/**
 * @param {import('mysql2/promise').Pool} pool
 */
export function criarRepositorioExportacao(pool) {
  return {
    /**
     * @param {number} idUtilizador
     * @returns {Promise<{ pecas: object[], conjuntos: object[], historico: object[], eventos: object[] }>}
     *   pecas e as peças dentro de conjuntos e do histórico ainda com `foto` e `estadoFoto` (a rota troca-os pelos URLs)
     */
    async obter(idUtilizador) {
      // Uma de cada vez: são 7 consultas pequenas e assim a exportação não ocupa 7 ligações do pool
      const ler = async (sql) => (await pool.execute(sql, [idUtilizador]))[0];

      const pecas = await ler(
        `SELECT ${COLUNAS_PECA} FROM Peca p JOIN Categoria c ON c.idCategoria = p.idCategoria ` +
          'WHERE p.idUtilizador = ? AND p.eliminadaData IS NULL ORDER BY p.dataCriado, p.idPeca',
      );
      const etiquetas = await ler(
        'SELECT pe.idPeca, e.idEtiquetaMeteorologica, e.codigo, e.nomeApresentado, e.grupo ' +
          'FROM PecaEtiquetaMeteorologica pe ' +
          'JOIN EtiquetaMeteorologica e ON e.idEtiquetaMeteorologica = pe.idEtiquetaMeteorologica ' +
          'JOIN Peca p ON p.idPeca = pe.idPeca ' +
          'WHERE p.idUtilizador = ? AND p.eliminadaData IS NULL ORDER BY pe.idPeca, e.idEtiquetaMeteorologica',
      );
      const conjuntos = await ler(
        'SELECT cj.idConjunto, cj.nome, cj.codigoEstilo, cj.conjuntoFavorito, ' +
          '(SELECT COUNT(*) FROM RegistoUso r WHERE r.idConjunto = cj.idConjunto) AS usos ' +
          'FROM Conjunto cj WHERE cj.idUtilizador = ? ORDER BY cj.idConjunto',
      );
      const conjuntoPecas = await ler(
        `SELECT cp.idConjunto, ${COLUNAS_PECA_NO_CONJUNTO} FROM ConjuntoPeca cp ` +
          'JOIN Conjunto cj ON cj.idConjunto = cp.idConjunto JOIN Peca p ON p.idPeca = cp.idPeca ' +
          'WHERE cj.idUtilizador = ? ORDER BY cp.idConjunto, cp.idPeca',
      );
      // Histórico (registos de uso), mais recentes primeiro
      const historico = await ler(
        'SELECT idRegistoUso, dataUso, idConjunto, nomeConjunto, origem, condicaoMeteo, temperatura ' +
          'FROM RegistoUso WHERE idUtilizador = ? ORDER BY dataUso DESC, idRegistoUso DESC',
      );
      const historicoPecas = await ler(
        `SELECT rp.idRegistoUso, ${COLUNAS_PECA_NO_CONJUNTO} FROM RegistoUsoPeca rp ` +
          'JOIN RegistoUso r ON r.idRegistoUso = rp.idRegistoUso JOIN Peca p ON p.idPeca = rp.idPeca ' +
          'WHERE r.idUtilizador = ? ORDER BY rp.idRegistoUso, rp.idPeca',
      );
      // Eventos do calendário, com o nome do conjunto escolhido
      const eventos = await ler(
        'SELECT e.idEvento, e.titulo, e.dataEvento, e.horaInicio, e.local, e.nota, e.idConjunto, ' +
          'cj.nome AS nomeConjunto FROM Evento e LEFT JOIN Conjunto cj ON cj.idConjunto = e.idConjunto ' +
          'WHERE e.idUtilizador = ? ORDER BY e.dataEvento, e.idEvento',
      );


      const etiquetasPorPeca = new Map();
      for (const { idPeca, ...etiqueta } of etiquetas) {
        const lista = etiquetasPorPeca.get(idPeca) ?? [];
        lista.push(etiqueta);
        etiquetasPorPeca.set(idPeca, lista);
      }
      const pecasPorConjunto = agruparPecas(conjuntoPecas, 'idConjunto');
      const pecasPorRegisto = agruparPecas(historicoPecas, 'idRegistoUso');

      return {
        pecas: pecas.map((p) => ({
          idPeca: p.idPeca,
          nome: p.nome,
          categoria: { idCategoria: p.idCategoria, nome: p.nomeCategoria },
          estacao: lerEstacoes(p.estacao),
          corNome: p.corNome,
          corCodigo: p.corCodigo,
          favorita: Boolean(p.favorita),
          foto: p.foto,
          estadoFoto: p.estadoFoto,
          etiquetasMeteo: etiquetasPorPeca.get(p.idPeca) ?? [],
          dataCriado: p.dataCriado,
          usos: Number(p.usos),
        })),
        conjuntos: conjuntos.map((cj) => ({
          idConjunto: cj.idConjunto,
          nome: cj.nome,
          codigoEstilo: cj.codigoEstilo ?? null,
          conjuntoFavorito: Boolean(cj.conjuntoFavorito),
          pecas: pecasPorConjunto.get(cj.idConjunto) ?? [],
          usos: Number(cj.usos),
        })),
        historico: historico.map((r) => ({
          idRegistoUso: r.idRegistoUso,
          dataUso: data(r.dataUso),
          idConjunto: r.idConjunto ?? null,
          nomeConjunto: r.nomeConjunto,
          origem: r.origem,
          condicaoMeteo: r.condicaoMeteo ?? null,
          temperatura: numeroOuNull(r.temperatura),
          pecas: pecasPorRegisto.get(r.idRegistoUso) ?? [],
        })),
        eventos: eventos.map((e) => ({
          idEvento: e.idEvento,
          titulo: e.titulo,
          dataEvento: data(e.dataEvento),
          horaInicio: hora(e.horaInicio),
          local: e.local ?? null,
          nota: e.nota ?? null,
          conjunto: e.idConjunto ? { idConjunto: e.idConjunto, nome: e.nomeConjunto } : null,
        })),
      };
    },
  };
}