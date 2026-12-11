// Regras de negócio da conta. É aqui que vive a decisão «é um primeiro login?», que a User SAPI não
// conhece (ela só procura e cria linhas). Não sabe nada de HTTP: recebe o cliente da User SAPI
// (funções que devolvem um utilizador ou null) e devolve objetos `Conta` do contrato.
import { ErroApi, naoEncontrado, servicoIndisponivel } from '@garms/common';
import { authIndisponivel } from './auth0.js';

// Mensagem do exemplo do 409 em contracts/account-papi.yaml (a app mostra-a ao utilizador)
export const MENSAGEM_EMAIL_JA_REGISTADO =
  'Já existe uma conta com este email. Entre com o método que usou da primeira vez.';

/**
 * UtilizadorRegisto (User SAPI) → Conta (Account PAPI).
 * - Sem `authSub`: é um identificador do Auth0 que a app não precisa de ver (fica só entre serviços).
 * - `fotoPerfilUrl`: o link assinado da foto (PER-02), que só a Wardrobe SAPI sabe fazer (regra 6). A BD só
 *   guarda o caminho (`fotoPerfil`), que nunca sai para a app. Sem link, vai a null.
 * @param {object} utilizador
 * @param {string | null} [fotoPerfilUrl]
 */
export function paraConta(utilizador, fotoPerfilUrl = null) {
  return {
    idUtilizador: utilizador.idUtilizador,
    nome: utilizador.nome,
    email: utilizador.email,
    fotoPerfilUrl,
    dataCriado: utilizador.dataCriado,
  };
}

export const EVENTO_CONTA_ELIMINADA = 'user.deleted';

/**
 * @param {ReturnType<typeof import('./userSapi.js').criarClienteUserSapi>} userSapi
 * @param {{
 *   auth0?: ReturnType<typeof import('./auth0.js').criarClienteAuth0>,
 *   eventos?: { publicarSemFalhar: (tipo: string, evento: object) => Promise<object | null> },
 * }} [dependencias] só a eliminação da conta (PER-08) precisa delas
 */
export function criarServicoContas(userSapi, { auth0, eventos, wardrobeSapi = null, logger } = {}) {
  /**
   * Conta com o link da foto de perfil. A foto é secundária (regra 7): se a Wardrobe SAPI não estiver
   * configurada ou não responder, a conta vem na mesma, com fotoPerfilUrl null (e um aviso no log).
   */
  async function contaComFoto(utilizador) {
    if (!utilizador.fotoPerfil || !wardrobeSapi) return paraConta(utilizador);
    try {
      return paraConta(utilizador, await wardrobeSapi.linkDoAvatar(utilizador.idUtilizador, utilizador.fotoPerfil));
    } catch (erro) {
      logger?.warn({ idUtilizador: utilizador.idUtilizador, causa: erro.causa }, 'conta sem foto: Wardrobe SAPI indisponível');
      return paraConta(utilizador);
    }
  }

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
      return contaComFoto(utilizador);
    },

    /** PER-01 (PATCH /me): muda o nome. O email é do Auth0 e não se altera. 404 se a conta já não existir. */
    async alterarNome(idUtilizador, nome) {
      const utilizador = await userSapi.alterar(idUtilizador, { nome });
      if (!utilizador) throw naoEncontrado();
      return contaComFoto(utilizador);
    },

    /**
     * PER-02 (PUT /me/avatar): grava a foto no bucket (Wardrobe SAPI POST /photos?tipo=avatar) e o caminho em
     * Utilizador.fotoPerfil (User SAPI PATCH /users/{id}). Devolve { fotoPerfilUrl }. 404 se a conta já não existir;
     * 413 e 415 vêm da Wardrobe SAPI; sem Wardrobe SAPI configurada (WARDROBE_SAPI_URL), 503.
     * A foto anterior fica no bucket até a conta ser eliminada (o DELETE /photos apaga a pasta toda).
     * @param {number} idUtilizador
     * @param {{ bytes: Buffer, formato: 'jpeg' | 'png' | 'webp' }} imagem já validada (receberImagem)
     */
    async mudarFoto(idUtilizador, imagem) {
      if (!wardrobeSapi) {
        const erro = servicoIndisponivel();
        erro.causa = 'sem WARDROBE_SAPI_URL: a Account PAPI não consegue guardar a foto de perfil';
        throw erro;
      }
      // Confirma primeiro que a conta existe, para não deixar fotos de contas que já não existem no bucket
      if (!(await userSapi.obterPorId(idUtilizador))) throw naoEncontrado();
      const { foto, url } = await wardrobeSapi.enviarAvatar(idUtilizador, imagem);
      const utilizador = await userSapi.alterar(idUtilizador, { fotoPerfil: foto });
      if (!utilizador) throw naoEncontrado();
      return { fotoPerfilUrl: url };
    },

    /**
     * PER-08 (DELETE /me): elimina a conta e todos os dados (RGPD). A EAPI já confirmou que o login é recente.
     *
     * Ordem segura para recuperação:
     * 1. Obtém o authSub na User SAPI; se a conta não existir, devolve 404.
     * 2. Regista no MySQL a intenção persistente de eliminação, antes de contactar o Auth0.
     * 3. Elimina a identidade no Auth0 (o cliente aceita 404 como sucesso).
     * 4. Elimina a conta e os seus dados na User SAPI; o DELETE regista a limpeza das fotografias
     *    na mesma transação MySQL. Um 404 aqui (outro pedido já apagou) não é erro.
     * 5. Tenta publicar user.deleted. Se o RabbitMQ falhar, a intenção permanece para recuperação.
     *
     * A tarefa fica pendente mesmo depois do sucesso síncrono: apenas o processador com reserva válida
     * pode concluí-la. Isto pode repetir user.deleted; os consumidores devem ser idempotentes.
     * A execução periódica de recuperação tem de estar configurada antes do deployment.
     */
    async eliminarConta(idUtilizador) {
      const utilizador = await userSapi.obterPorId(idUtilizador);
      if (!utilizador) throw naoEncontrado();

      // Uma configuração sabidamente incompleta não deve iniciar uma operação de eliminação.
      if (auth0?.configurado === false) {
        throw authIndisponivel('credenciais da Management API do Auth0 não configuradas');
      }

      // Ponto durável: se Auth0, MySQL ou RabbitMQ falharem depois disto,
      // o processador de recuperação poderá retomar a eliminação.
      // Nunca contactar o Auth0 se não for possível persistir esta intenção.
      await userSapi.registarEliminacaoConta(idUtilizador, utilizador.authSub);

      await auth0.eliminarUtilizador(utilizador.authSub);
      await userSapi.eliminar(idUtilizador);

      // Mantém a resposta 204 do contrato quando a conta foi removida do Auth0 e MySQL.
      // O evento é secundário: a tarefa persistente NÃO é apagada nesta rota.
      const publicado = await eventos.publicarSemFalhar(
        EVENTO_CONTA_ELIMINADA,
        { idUtilizador, data: {} },
      );
      if (!publicado) {
        logger?.warn({ idUtilizador }, 'user.deleted pendente para recuperação');
      }
    },
  };
}
