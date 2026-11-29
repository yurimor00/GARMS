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
  };
}
