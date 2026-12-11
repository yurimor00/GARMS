-- SCRUM-49 V006: diário durável de uploads potencialmente incompletos.
-- Sem FK para Utilizador: se a conta for eliminada, as tentativas precisam de
-- continuar disponíveis para limpar os caminhos exatos do Supabase Storage.
USE dw_principal;

CREATE TABLE IF NOT EXISTS UploadFotoPendente (
  idUpload CHAR(36) NOT NULL,
  idUtilizador INT NOT NULL,
  foto VARCHAR(255) NOT NULL,
  miniatura VARCHAR(255) NULL,
  criadaEm DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  proximaTentativaEm DATETIME NOT NULL,
  tentativas INT UNSIGNED NOT NULL DEFAULT 0,
  reservaToken CHAR(36) NULL DEFAULT NULL,
  reservadoAte DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (idUpload),
  UNIQUE INDEX uq_upload_foto_caminho (foto),
  INDEX ix_upload_foto_proxima (proximaTentativaEm, reservadoAte),
  INDEX ix_upload_foto_utilizador (idUtilizador)
) ENGINE=InnoDB;
