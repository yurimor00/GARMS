-- SCRUM-97: preferência independente para lembretes de eventos (UC-33).
-- Não altera notificacoesAtivas, que continua a controlar apenas weather:alert.
-- Idempotente no MySQL 8.4: só acrescenta a coluna se ainda não existir.
USE dw_principal;

SET @migracao_lembretes = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE PreferenciaUtilizador ADD COLUMN lembretesEventosAtivos TINYINT(1) NOT NULL DEFAULT 0 AFTER notificacoesAtivas',
    'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE()
    AND table_name = 'PreferenciaUtilizador'
    AND column_name = 'lembretesEventosAtivos'
);
PREPARE migracao_lembretes FROM @migracao_lembretes;
EXECUTE migracao_lembretes;
DEALLOCATE PREPARE migracao_lembretes;
