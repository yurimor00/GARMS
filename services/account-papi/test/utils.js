// User SAPI falsa em memória, com a mesma interface que src/userSapi.js (utilizador ou null).
// Simula os dois índices únicos (authSub e email) para os testes do 409.

export function utilizador(idUtilizador, authSub, extra = {}) {
  return {
    idUtilizador,
    authSub,
    nome: 'Sara Freire',
    email: `${authSub.replace(/\W/g, '')}@exemplo.pt`,
    fotoPerfil: null,
    dataCriado: '2026-11-29T10:00:00.000Z',
    ...extra,
  };
}

/** PreferenciasUtilizador com os valores por omissão da migração V001. */
export function preferenciasPorOmissao(extra = {}) {
  return {
    estilos: [],
    priorizarFavorito: true,
    evitarRepeticao: true,
    aprenderComUso: true,
    localizacaoAtiva: false,
    cidade: null,
    latitude: null,
    longitude: null,
    notificacoesAtivas: false,
    lembretesEventosAtivos: false,
    ...extra,
  };
}

/**
 * @param {object[]} [iniciais] utilizadores que já existem
 * @param {{ antesDeCriar?: (dados: object, guardar: (u: object) => void) => void }} [opcoes]
 *   antesDeCriar: corre antes de cada `criar` (para simular outro pedido a criar a conta ao mesmo tempo)
 */
export function userSapiFalsa(iniciais = [], { antesDeCriar } = {}) {
  const utilizadores = [...iniciais];
  const chamadas = [];
  let proximoId = 100;
  const guardar = (u) => utilizadores.push(u);
  // Preferências por omissão (os DEFAULT da tabela PreferenciaUtilizador), criadas na primeira leitura
  const preferencias = new Map();
  const preferenciasDe = (id) => {
    if (!preferencias.has(id)) preferencias.set(id, preferenciasPorOmissao());
    return preferencias.get(id);
  };

  return {
    utilizadores,
    chamadas,
    async procurarPorAuthSub(authSub) {
      chamadas.push(['procurarPorAuthSub', authSub]);
      return utilizadores.find((u) => u.authSub === authSub) ?? null;
    },
    async criar(dados) {
      chamadas.push(['criar', dados]);
      antesDeCriar?.(dados, guardar);
      if (utilizadores.some((u) => u.authSub === dados.authSub || u.email === dados.email)) return null;
      const novo = { idUtilizador: proximoId++, ...dados, fotoPerfil: null, dataCriado: '2026-11-29T12:00:00.000Z' };
      guardar(novo);
      return novo;
    },
    async obterPorId(idUtilizador) {
      chamadas.push(['obterPorId', idUtilizador]);
      return utilizadores.find((u) => u.idUtilizador === idUtilizador) ?? null;
    },
    // SCRUM-124
    async alterar(idUtilizador, campos) {
      chamadas.push(['alterar', idUtilizador, campos]);
      const u = utilizadores.find((x) => x.idUtilizador === idUtilizador);
      if (!u) return null;
      Object.assign(u, campos);
      return u;
    },
    async obterPreferencias(idUtilizador) {
      chamadas.push(['obterPreferencias', idUtilizador]);
      if (!utilizadores.some((u) => u.idUtilizador === idUtilizador)) return null;
      return preferenciasDe(idUtilizador);
    },
    async substituirEstilos(idUtilizador, dados) {
      chamadas.push(['substituirEstilos', idUtilizador, dados]);
      if (!utilizadores.some((u) => u.idUtilizador === idUtilizador)) return null;
      Object.assign(preferenciasDe(idUtilizador), dados);
      return dados;
    },

    // SCRUM-99
    async eliminar(idUtilizador) {
      chamadas.push(['eliminar', idUtilizador]);
      const indice = utilizadores.findIndex((u) => u.idUtilizador === idUtilizador);
      if (indice === -1) return false;
      utilizadores.splice(indice, 1);
      return true;
    },

    async alterarPreferencias(idUtilizador, campos) {
      chamadas.push(['alterarPreferencias', idUtilizador, campos]);
      if (!utilizadores.some((u) => u.idUtilizador === idUtilizador)) return null;
      return Object.assign(preferenciasDe(idUtilizador), campos);
    },
  };
}
