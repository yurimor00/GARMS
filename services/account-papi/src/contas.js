// Regras de negócio da conta. É aqui que vive a decisão «é um primeiro login?», que a User SAPI não
// conhece (ela só procura e cria linhas). Não sabe nada de HTTP: recebe o cliente da User SAPI
// (funções que devolvem um utilizador ou null) e devolve objetos `Conta` do contrato.
import { ErroApi, naoEncontrado } from '@garms/common';

// Mensagem do exemplo do 409 em contracts/account-papi.yaml (a app mostra-a ao utilizador)
export const MENSAGEM_EMAIL_JA_REGISTADO =
  'Já existe uma conta com este email. Entre com o método que usou da primeira vez.';

/**
 * UtilizadorRegisto (User SAPI) → Conta (Account PAPI).
 * - Sem `authSub`: é um identificador do Auth0 que a app não precisa de ver (fica só entre serviços).
 * - `fotoPerfilUrl` a null por agora: o URL assinado é da Wardrobe SAPI (regra 6, só ela acede ao
 *   bucket), que ainda não existe. Quando existir (PER-02), troca-se o caminho `fotoPerfil` pelo URL.
 */
export function paraConta(utilizador) {
  return {
    idUtilizador: utilizador.idUtilizador,
    nome: utilizador.nome,
    email: utilizador.email,
    fotoPerfilUrl: null,
    dataCriado: utilizador.dataCriado,
  };
}

/**
 * @param {ReturnType<typeof import('./userSapi.js').criarClienteUserSapi>} userSapi
 */
export function criarServicoContas(userSapi) {
  return {
    /**
     * ACC-01 (POST /accounts): obter ou criar a conta de um utilizador do Auth0. Idempotente.
     *
     * 1. Procura pelo authSub. Encontra → 200 (é o caso normal: a EAPI só chama isto quando o `sub`
     *    não está no Redis, por isso a maior parte das vezes a conta já existe).
     * 2. Não encontra → cria. 201.
     * 3. A User SAPI responde 409 (índice único) → volta a procurar pelo authSub:
     *    - encontra: outro pedido do mesmo login criou a conta entre o passo 1 e o 2 (a app faz vários
     *      pedidos logo a seguir ao login, e há várias réplicas). Não é erro: 200 com essa conta.
     *    - não encontra: o email pertence a outra conta (outro método de login). 409 para a app.
     *
     * @param {{ authSub: string, nome: string, email: string }} dados já validados
     * @returns {Promise<{ criada: boolean, conta: object }>}
     */
    async resolverConta(dados) {
      const existente = await userSapi.procurarPorAuthSub(dados.authSub);
      if (existente) return { criada: false, conta: paraConta(existente) };

      const criado = await userSapi.criar(dados);
      if (criado) return { criada: true, conta: paraConta(criado) };

      const criadoEntretanto = await userSapi.procurarPorAuthSub(dados.authSub);
      if (criadoEntretanto) return { criada: false, conta: paraConta(criadoEntretanto) };

      throw new ErroApi(409, 'EMAIL_JA_REGISTADO', MENSAGEM_EMAIL_JA_REGISTADO);
    },

    /**
     * ACC-04, PER-07 (GET /accounts/{idUtilizador}): dados da conta. 404 se não existir.
     * O id vem sempre da EAPI (do token, via Redis), nunca da app: não há forma de pedir a conta de outra pessoa.
     */
    async obterConta(idUtilizador) {
      const utilizador = await userSapi.obterPorId(idUtilizador);
      if (!utilizador) throw naoEncontrado();
      return paraConta(utilizador);
    },

    /** PER-01 (PATCH /me): muda o nome. O email é do Auth0 e não se altera. 404 se a conta já não existir. */
    async alterarNome(idUtilizador, nome) {
      const utilizador = await userSapi.alterar(idUtilizador, { nome });
      if (!utilizador) throw naoEncontrado();
      return paraConta(utilizador);
    },
  };
}
