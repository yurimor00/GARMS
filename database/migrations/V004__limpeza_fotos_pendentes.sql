-- V004: tarefas persistentes de limpeza de fotografias.
-- Sem FK para Utilizador: sobrevivem à eliminação da conta.
-- Uma tarefa só é removida após confirmação de sucesso no Storage.
-- As reservas permitem recuperar execuções interrompidas.

USE dw_principal;

CREATE TABLE IF NOT EXISTS LimpezaFotosPendente (
  idUtilizador      INT NOT NULL,
  criadaEm          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  proximaTentativaEm DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  tentativas        INT UNSIGNED NOT NULL DEFAULT 0,
  reservaToken CHAR(36) NULL DEFAULT NULL,
  reservadoAte DATETIME NULL DEFAULT NULL,

  PRIMARY KEY (idUtilizador),
  INDEX ix_limpeza_fotos_proxima (proximaTentativaEm, reservadoAte)
) ENGINE = InnoDB;
