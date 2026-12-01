// Testes do catálogo (passo 2 do SCRUM-119, WDB-02): repositório com um pool do MySQL falso e rota
// com um repositório falso. Os testes contra o MySQL real ficam nos testes de API (tests/api).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import { criarRepositorioCatalogo } from '../src/catalogo.js';

const logger = criarLogger({ servico: 'wardrobe-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

const CATEGORIAS = [
  { idCategoria: 1, nome: 'Partes de cima' },
  { idCategoria: 3, nome: 'Casacos' },
];
const ETIQUETAS = [
  { idEtiquetaMeteorologica: 1, codigo: 'frio', nomeApresentado: 'Frio', grupo: 'temperatura' },
  { idEtiquetaMeteorologica: 6, codigo: 'impermeavel', nomeApresentado: 'Impermeável', grupo: 'condicao' },
];

/** Pool falso: responde conforme a tabela pedida no SQL. */
function poolFalso() {
  return {
    execute: vi.fn(async (sql) => {
      if (sql.includes('FROM Categoria')) return [CATEGORIAS];
      if (sql.includes('FROM EtiquetaMeteorologica')) return [ETIQUETAS];
      throw new Error(`SQL inesperado: ${sql}`);
    }),
  };
}

describe('Wardrobe SAPI: repositório do catálogo', () => {
  it('WDB-02 obter: categorias e etiquetas da BD, estações e estilos iguais ao SET e ao ENUM', async () => {
    const pool = poolFalso();
    const catalogo = await criarRepositorioCatalogo(pool).obter();

    expect(catalogo).toEqual({
      categorias: CATEGORIAS,
      estacoes: ['primavera', 'verao', 'outono', 'inverno'],
      estilos: ['casual', 'minimalista', 'classico', 'elegante', 'desportivo', 'streetwear', 'boho'],
      etiquetasMeteo: ETIQUETAS,
    });
  });

  it('colunas explícitas (sem SELECT *) e ordem estável pelo id', async () => {
    const pool = poolFalso();
    await criarRepositorioCatalogo(pool).obter();

    const sqls = pool.execute.mock.calls.map(([sql]) => sql);
    expect(sqls).toHaveLength(2);
    for (const sql of sqls) {
      expect(sql).not.toMatch(/SELECT \*/);
      expect(sql).toMatch(/ORDER BY id/);
    }
  });

  it('devolve cópias das listas fixas (quem recebe pode alterá-las sem estragar as próximas respostas)', async () => {
    const repo = criarRepositorioCatalogo(poolFalso());
    const primeiro = await repo.obter();
    primeiro.estacoes.push('monção');
    expect((await repo.obter()).estacoes).toHaveLength(4);
  });
});

describe('GET /catalog (WDB-02)', () => {
  function montar(catalogo) {
    const app = criarApp({ logger, chaveInterna: CHAVE, catalogo });
    return request(app).get('/api/v1/catalog').set('X-Internal-Api-Key', CHAVE);
  }

  it('200 com o Catalogo do contrato', async () => {
    const res = await montar(criarRepositorioCatalogo(poolFalso()));
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['categorias', 'estacoes', 'estilos', 'etiquetasMeteo']);
    expect(res.body.categorias[1]).toEqual({ idCategoria: 3, nome: 'Casacos' });
    expect(res.body.etiquetasMeteo[1]).toEqual({
      idEtiquetaMeteorologica: 6,
      codigo: 'impermeavel',
      nomeApresentado: 'Impermeável',
      grupo: 'condicao',
    });
  });

  it('500 no formato Erro se a BD falhar (sem expor o erro do MySQL)', async () => {
    const res = await montar({ obter: vi.fn(async () => Promise.reject(new Error('ECONNREFUSED 10.0.0.5'))) });
    expect(res.status).toBe(500);
    expect(res.body.codigo).toBeDefined();
    expect(res.body.mensagem).toBeDefined();
    expect(JSON.stringify(res.body)).not.toMatch(/ECONNREFUSED/);
  });
});
