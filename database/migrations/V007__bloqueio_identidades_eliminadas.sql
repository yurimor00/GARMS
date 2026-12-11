-- SCRUM-49: revogacao temporaria de identidades apagadas.
-- Aplicar DEPOIS da V006 e ANTES de iniciar o codigo do Passo 219.
-- Guarda APENAS SHA-256 binario do authSub (pseudonimo), sem id, email ou nome.
-- Retencao maxima logica: 48 horas apos conclusao; purga pelo CronJob account-deletions.
USE dw_principal;
CREATE TABLE IF NOT EXISTS BloqueioIdentidadeEliminada (
  authSubHash BINARY(32) NOT NULL,
  expiraEm DATETIME(6) NOT NULL,
  PRIMARY KEY (authSubHash),
  INDEX ix_bloqueio_identidade_expira (expiraEm)
) ENGINE=InnoDB;
