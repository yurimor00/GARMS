
-- V005: intencoes persistentes de eliminacao de contas.
-- Registadas antes de contactar o Auth0.
-- Sem FK para Utilizador: devem sobreviver ao DELETE da conta.
-- Remover apenas depois de concluir as etapas de eliminacao.
-- O authSub e um identificador pessoal e deve ser removido
-- com a tarefa quando o processamento terminar.

USE dw_principal;

CREATE TABLE IF NOT EXISTS EliminacaoContaPendente (
                                                     idUtilizador INT NOT NULL,
                                                     authSub VARCHAR(255) NOT NULL,

  criadaEm DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  proximaTentativaEm DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  tentativas INT UNSIGNED NOT NULL DEFAULT 0,

  reservaToken CHAR(36) NULL DEFAULT NULL,
  reservadoAte DATETIME NULL DEFAULT NULL,

  PRIMARY KEY (idUtilizador),
  UNIQUE INDEX uq_eliminacao_auth_sub (authSub),
  INDEX ix_eliminacao_proxima (
                                proximaTentativaEm,
                                reservadoAte
                              )
  ) ENGINE = InnoDB;
