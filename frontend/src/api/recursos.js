// Funções da API, agrupadas por recurso, iguais ao contrato da EAPI (contracts/openapi.yaml).
// Os dados falsos (falsos/index.js) têm EXATAMENTE as mesmas funções e devolvem o mesmo formato:
// as páginas não sabem se estão a falar com a EAPI ou com os dados falsos.
//
// Ao acrescentar uma função aqui, acrescentar também a versão falsa (e vice-versa).
// O código do endpoint (ACC-04, WDB-01, …) está ao lado de cada função.

/** @param {ReturnType<typeof import('./cliente.js').criarCliente>} pedir */
export function criarApiReal(pedir) {
  return {
    conta: {
      obter: () => pedir('GET', '/me'), // ACC-01, ACC-04 → Me (com contadores)
      alterarNome: (nome) => pedir('PATCH', '/me', { corpo: { nome } }), // PER-01
      mudarFoto: (ficheiro) => pedir('PUT', '/me/avatar', { ficheiro }), // PER-02 → FotoPerfil
      obterPreferencias: () => pedir('GET', '/me/preferences'), // PER-04 → PreferenciasVista
      guardarPreferencias: (preferencias) => pedir('PUT', '/me/preferences', { corpo: preferencias }), // PER-05
      guardarNotificacoes: (alteracoes) =>
        pedir('PUT', '/me/notifications', {
          corpo: typeof alteracoes === 'boolean' ? { notificacoesAtivas: alteracoes } : alteracoes,
        }), // PER-06 / SCRUM-97
      guardarLocalizacao: (localizacao) => pedir('PUT', '/me/location', { corpo: localizacao }), // SUG-05
      exportar: () => pedir('GET', '/me/export'), // PER-07 → Exportacao (todos os dados da pessoa)
      eliminar: () => pedir('DELETE', '/me'), // PER-08 → 204 (exige um login recente: ver EliminarConta.jsx)
    },

    catalogo: {
      obter: () => pedir('GET', '/catalog'), // WDB-02 → Catalogo (categorias, estações, estilos, etiquetas)
    },

    pecas: {
      /** WDB-01. filtros: { q, idCategoria, estacao, corNome, favorita, page, size } → { items, total } */
      listar: (filtros = {}) => pedir('GET', '/pieces', { query: filtros }),
      obter: (idPeca) => pedir('GET', `/pieces/${idPeca}`), // WDB-03 → Peca
      criar: (peca) => pedir('POST', '/pieces', { corpo: peca }), // ADD-02 → PecaCriada
      alterar: (idPeca, alteracoes) => pedir('PATCH', `/pieces/${idPeca}`, { corpo: alteracoes }), // WDB-04
      marcarFavorita: (idPeca, favorita) =>
        pedir('PUT', `/pieces/${idPeca}/favourite`, { corpo: { favorita } }), // WDB-05
      eliminar: (idPeca) => pedir('DELETE', `/pieces/${idPeca}`), // WDB-06
    },

    fotos: {
      carregar: (ficheiro) => pedir('POST', '/photos', { ficheiro }), // ADD-01 → Foto { foto, url }
    },

    conjuntos: {
      /** OTF-01. filtros: { codigoEstilo, conjuntoFavorito, page, size } → { items, total } */
      listar: (filtros = {}) => pedir('GET', '/outfits', { query: filtros }),
      obter: (idConjunto) => pedir('GET', `/outfits/${idConjunto}`), // OTF-02
      criar: (conjunto) => pedir('POST', '/outfits', { corpo: conjunto }), // OTF-03
      alterar: (idConjunto, alteracoes) => pedir('PATCH', `/outfits/${idConjunto}`, { corpo: alteracoes }), // OTF-04
      eliminar: (idConjunto) => pedir('DELETE', `/outfits/${idConjunto}`), // OTF-05
      marcarFavorito: (idConjunto, conjuntoFavorito) =>
        pedir('PUT', `/outfits/${idConjunto}/favourite`, { corpo: { conjuntoFavorito } }), // OTF-06
    },

    historico: {
      listar: (periodo = {}) => pedir('GET', '/wear-logs', { query: periodo }), // HIS-02: { from, to } → RegistoUso[]
      registar: (registo) => pedir('POST', '/wear-logs', { corpo: registo }), // HIS-01 → RegistoCriado { idRegistoUso }
      estatisticas: (periodo = {}) => pedir('GET', '/wear-logs/stats', { query: periodo }), // HIS-03: { periodo } → Estatisticas    
    },

    hoje: {
      obter: () => pedir('GET', '/today'), // SUG-01 → Hoje { meteorologia | null, sugestao | null, proximosEventos }
      trocar: () => pedir('POST', '/today/shuffle'), // SUG-02 («Trocar»)
      aceitar: (idSugestao) => pedir('POST', `/suggestions/${idSugestao}/accept`), // SUG-08 («Vestir isto»)
      tentarMeteorologia: () => pedir('GET', '/weather'), // SUG-03 («Tentar de novo»)
    },

    meteorologia: {
      procurarCidades: (q) => pedir('GET', '/locations', { query: { q } }), // SUG-04 («Escolher cidade») → Cidade[]
    },
  };
}
