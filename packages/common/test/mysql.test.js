import { beforeEach, describe, expect, it, vi } from 'vitest';

// mysql2 falso: guarda as opções do pool e deixa simular uma BD em baixo
const mysqlFalso = vi.hoisted(() => {
  const pool = { query: vi.fn(), end: vi.fn() };
  return { pool, createPool: vi.fn(() => pool) };
});
vi.mock('mysql2/promise', () => ({ default: { createPool: mysqlFalso.createPool } }));

const { criarPoolMysql, lerConfigMysql } = await import('../src/mysql.js');

const env = {
  MYSQL_HOST: 'mysql',
  MYSQL_USER: 'garms_user_sapi',
  MYSQL_PASSWORD: 'segredo',
  MYSQL_DB_PRINCIPAL: 'dw_principal',
};

describe('lerConfigMysql', () => {
  it('valores por omissão: porta 3306 e verificação do certificado ligada', () => {
    expect(lerConfigMysql(env, { baseDados: 'MYSQL_DB_PRINCIPAL' })).toEqual({
      host: 'mysql',
      porta: 3306,
      utilizador: 'garms_user_sapi',
      password: 'segredo',
      baseDados: 'dw_principal',
      verificarCertificado: true,
    });
  });

  it('MYSQL_SSL_VERIFICAR=false desliga só a verificação (compose)', () => {
    const config = lerConfigMysql({ ...env, MYSQL_SSL_VERIFICAR: 'false' }, { baseDados: 'MYSQL_DB_PRINCIPAL' });
    expect(config.verificarCertificado).toBe(false);
  });

  it('falha no arranque se faltar uma variável obrigatória, incluindo o schema', () => {
    for (const nome of Object.keys(env)) {
      expect(() => lerConfigMysql({ ...env, [nome]: '' }, { baseDados: 'MYSQL_DB_PRINCIPAL' })).toThrow(
        new RegExp(nome),
      );
    }
  });

  it('recusa porta e MYSQL_SSL_VERIFICAR inválidos', () => {
    const base = { baseDados: 'MYSQL_DB_PRINCIPAL' };
    expect(() => lerConfigMysql({ ...env, MYSQL_PORT: 'abc' }, base)).toThrow(/MYSQL_PORT/);
    expect(() => lerConfigMysql({ ...env, MYSQL_SSL_VERIFICAR: 'sim' }, base)).toThrow(/MYSQL_SSL_VERIFICAR/);
  });
});

describe('criarPoolMysql', () => {
  const config = lerConfigMysql(env, { baseDados: 'MYSQL_DB_PRINCIPAL' });

  beforeEach(() => {
    mysqlFalso.createPool.mockClear();
    mysqlFalso.pool.query.mockReset();
    mysqlFalso.pool.end.mockReset().mockResolvedValue();
  });

  it('cria o pool com TLS verificado, UTC, utf8mb4 e até 10 ligações', () => {
    criarPoolMysql(config);
    expect(mysqlFalso.createPool).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'mysql',
        port: 3306,
        user: 'garms_user_sapi',
        database: 'dw_principal',
        ssl: { rejectUnauthorized: true },
        timezone: 'Z',
        charset: 'utf8mb4',
        decimalNumbers: true,
        connectionLimit: 10,
      }),
    );
  });

  it('sem verificação do certificado: continua com TLS, só não verifica', () => {
    criarPoolMysql({ ...config, verificarCertificado: false });
    expect(mysqlFalso.createPool.mock.calls[0][0].ssl).toEqual({ rejectUnauthorized: false });
  });

  it('verificar() faz SELECT 1 e falha se a BD não responder (para o /health)', async () => {
    const mysql = criarPoolMysql(config);
    mysqlFalso.pool.query.mockResolvedValueOnce([[{ 1: 1 }]]);
    await expect(mysql.verificar()).resolves.toBeUndefined();
    expect(mysqlFalso.pool.query).toHaveBeenCalledWith('SELECT 1');

    mysqlFalso.pool.query.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(mysql.verificar()).rejects.toThrow('ECONNREFUSED');
  });

  it('fechar() termina o pool e não rebenta se já estiver fechado', async () => {
    const mysql = criarPoolMysql(config);
    mysqlFalso.pool.end.mockRejectedValueOnce(new Error('Pool is closed'));
    await expect(mysql.fechar()).resolves.toBeUndefined();
    expect(mysqlFalso.pool.end).toHaveBeenCalled();
  });
});
