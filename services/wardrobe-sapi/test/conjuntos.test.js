// Testes dos conjuntos na Wardrobe SAPI (SCRUM-37 / OTF-03): repositório com um pool do MySQL
// falso e rota POST /outfits com um repositório falso.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, validacao } from '@garms/common';
import { criarApp } from '../src/app.js';
import { criarRepositorioConjuntos } from '../src/conjuntos.js';
import { criarFotosSemArmazenamento } from '../src/fotos.js';

const logger = criarLogger({ servico: 'wardrobe-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

const LINHA_CONJUNTO = {
  idConjunto: 21,
  idUtilizador: 7,
  nome: 'Conjunto base',
  codigoEstilo: 'casual',
  conjuntoFavorito: 0,
  usos: 0,
};

const PECAS_CONJUNTO = [
  { idConjunto: 21, idPeca: 1, foto: 'pecas/7/1.jpg', estadoFoto: 'processada', eliminadaData: null },
  { idConjunto: 21, idPeca: 2, foto: 'pecas/7/2.jpg', estadoFoto: 'pendente', eliminadaData: null },
];

const PECAS_ESPERADAS = [
  { idPeca: 1, foto: 'pecas/7/1.jpg', estadoFoto: 'processada', eliminada: false },
  { idPeca: 2, foto: 'pecas/7/2.jpg', estadoFoto: 'pendente', eliminada: false },
];

const CONJUNTO_CRIADO = {
  idConjunto: 21,
  idUtilizador: 7,
  nome: 'Conjunto base',
  codigoEstilo: 'casual',
  conjuntoFavorito: false,
  pecas: PECAS_ESPERADAS,
  usos: 0,
};

const DADOS_CRIAR = {
  idUtilizador: 7,
  nome: 'Conjunto base',
  codigoEstilo: 'casual',
  pecas: [1, 2],
};

const CONJUNTO_RESPOSTA = {
  idConjunto: 21,
  idUtilizador: 7,
  nome: 'Conjunto base',
  codigoEstilo: 'casual',
  conjuntoFavorito: false,
  pecas: [
    { idPeca: 1, eliminada: false, miniaturaUrl: null },
    { idPeca: 2, eliminada: false, miniaturaUrl: null },
  ],
  usos: 0,
};

function ligacaoFalsa(respostas) {
  const fila = [...respostas];
  return {
    beginTransaction: vi.fn(async () => {}),
    commit: vi.fn(async () => {}),
    rollback: vi.fn(async () => {}),
    release: vi.fn(),
    execute: vi.fn(async () => {
      const r = fila.shift();
      if (r instanceof Error) throw r;
      return r;
    }),
  };
}

function erroReferencia() {
  return Object.assign(new Error('Cannot add or update a child row: a foreign key constraint fails'), {
    errno: 1452,
    code: 'ER_NO_REFERENCED_ROW_2',
  });
}

describe('Wardrobe SAPI: repositório dos conjuntos, criar (OTF-03)', () => {
  function montarPool(ligacao) {
    return {
      getConnection: vi.fn(async () => ligacao),
      execute: vi.fn(async (sql) =>
        sql.includes('FROM ConjuntoPeca') ? [PECAS_CONJUNTO] : [[LINHA_CONJUNTO]],
      ),
    };
  }

  it('grava Conjunto e ConjuntoPeca numa transação, faz commit e devolve o conjunto criado', async () => {
    const ligacao = ligacaoFalsa([[{ insertId: 21 }], [{ affectedRows: 2 }]]);
    const pool = montarPool(ligacao);
    const criado = await criarRepositorioConjuntos(pool).criar(DADOS_CRIAR);

    expect(criado).toMatchObject(CONJUNTO_CRIADO);
    expect(ligacao.beginTransaction).toHaveBeenCalled();
    expect(ligacao.commit).toHaveBeenCalled();
    expect(ligacao.rollback).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();
  });

  it('faz rollback e liberta a ligação se falhar a inserção das peças', async () => {
    const ligacao = ligacaoFalsa([[{ insertId: 21 }], erroReferencia()]);
    const pool = montarPool(ligacao);

    await expect(criarRepositorioConjuntos(pool).criar(DADOS_CRIAR)).rejects.toThrow();
    expect(ligacao.rollback).toHaveBeenCalled();
    expect(ligacao.commit).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();
  });

  it('propaga erros inesperados da BD com rollback', async () => {
    const falha = new Error('ECONNRESET');
    const ligacao = ligacaoFalsa([falha]);
    const pool = montarPool(ligacao);

    await expect(criarRepositorioConjuntos(pool).criar(DADOS_CRIAR)).rejects.toBe(falha);
    expect(ligacao.rollback).toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();
  });
});

describe('POST /outfits (OTF-03)', () => {
  function montar(criar = async () => CONJUNTO_CRIADO) {
    const conjuntos = { criar: vi.fn(criar) };
    const app = criarApp({
      logger,
      chaveInterna: CHAVE,
      conjuntos,
      fotos: criarFotosSemArmazenamento(),
    });
    const enviar = (corpo) => request(app).post('/api/v1/outfits').set('X-Internal-Api-Key', CHAVE).send(corpo);
    return { conjuntos, enviar, app };
  }

  it('201 com o conjunto criado', async () => {
    const { enviar, conjuntos } = montar(async () => CONJUNTO_CRIADO);
    const res = await enviar(DADOS_CRIAR);

    expect(res.status).toBe(201);
    expect(res.body).toEqual(CONJUNTO_RESPOSTA);
    expect(conjuntos.criar).toHaveBeenCalledWith(DADOS_CRIAR);
  });

  it('422 com campos inválidos, sem gravar nada', async () => {
    const { enviar, conjuntos } = montar();
    const res = await enviar({ idUtilizador: 7, nome: '', pecas: [1] });

    expect(res.status).toBe(422);
    expect(res.body.codigo).toBe('VALIDACAO');
    expect(conjuntos.criar).not.toHaveBeenCalled();
  });

  it('422 vindo da validação/BD chega no formato Erro', async () => {
    const res = await montar(async () => {
      throw validacao([{ campo: 'pecas', erro: 'peça inválida' }]);
    }).enviar(DADOS_CRIAR);

    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'pecas', erro: 'peça inválida' }]);
  });
});