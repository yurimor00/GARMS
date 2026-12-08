// Testes dos conjuntos na Wardrobe PAPI (SCRUM-37 / OTF-03): regras e rotas, com uma Wardrobe SAPI
// e um RabbitMQ falsos.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { ErroApi, criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';

const logger = criarLogger({ servico: 'wardrobe-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

// Conjunto como a Wardrobe SAPI o devolve (inclui idUtilizador interno)
const CONJUNTO_SAPI = {
  idConjunto: 12,
  nome: 'Conjunto de trabalho',
  codigoEstilo: 'casual',
  conjuntoFavorito: false,
  pecas: [
    { idPeca: 1, nome: 'Camisa branca' },
    { idPeca: 2, nome: 'Calças chino' },
  ],
  usos: 0,
  idUtilizador: 7,
};

// O mesmo conjunto no contrato da PAPI (sem idUtilizador)
const { idUtilizador: _u, ...CONJUNTO } = CONJUNTO_SAPI;

const DADOS_CRIAR = {
  nome: 'Conjunto de trabalho',
  codigoEstilo: 'casual',
  pecas: [1, 2],
};

const CONJUNTO_NO_EVENTO = {
  idConjunto: 12,
  nome: 'Conjunto de trabalho',
  codigoEstilo: 'casual',
  conjuntoFavorito: false,
  pecas: [1, 2],
};

/** App com uma Wardrobe SAPI falsa (cada método pode ser trocado) e um RabbitMQ falso. */
function montar(sapi = {}) {
  const wardrobeSapi = {
    contadores: vi.fn(),
    listarPecas: vi.fn(async () => ({
      itens: [{ idPeca: 1 }, { idPeca: 2 }],
      total: 2,
    })),
    obterPeca: vi.fn(),
    criarPeca: vi.fn(),
    alterarPeca: vi.fn(),
    criarConjunto: vi.fn(async () => CONJUNTO_SAPI),
    ...sapi,
  };
  const eventos = { publicarSemFalhar: vi.fn(async () => ({ eventId: 'e1' })) };
  const app = criarApp({ logger, chaveInterna: CHAVE, wardrobeSapi, eventos });
  const pedir = (metodo, caminho, idUtilizador = '7') =>
    request(app)[metodo](`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE).set('X-User-Id', idUtilizador);
  return { wardrobeSapi, eventos, pedir };
}

describe('POST /outfits (OTF-03)', () => {
  it('201 com o Conjunto sem idUtilizador; valida posse das peças e publica wardrobe.outfit.changed (criada)', async () => {
    const { pedir, wardrobeSapi, eventos } = montar();
    const res = await pedir('post', '/outfits', '7').send({ ...DADOS_CRIAR, idUtilizador: 8 });

    expect(res.status).toBe(201);
    expect(res.body).toEqual(CONJUNTO);
    expect(res.body).not.toHaveProperty('idUtilizador');
    expect(wardrobeSapi.listarPecas).toHaveBeenCalledWith(7, { ids: '1,2', page: 1, size: 2 });
    expect(wardrobeSapi.criarConjunto).toHaveBeenCalledWith(7, DADOS_CRIAR);
    expect(eventos.publicarSemFalhar).toHaveBeenCalledWith('wardrobe.outfit.changed', {
      idUtilizador: 7,
      data: { acao: 'criada', conjunto: CONJUNTO_NO_EVENTO },
    });
  });

  it('se o evento não for publicado, o conjunto fica gravado e a resposta é 201 na mesma', async () => {
    const { pedir, eventos } = montar();
    eventos.publicarSemFalhar.mockResolvedValue(null);
    const res = await pedir('post', '/outfits').send(DADOS_CRIAR);
    expect(res.status).toBe(201);
    expect(res.body).toEqual(CONJUNTO);
  });

  it('422 com corpo inválido (menos de 2 peças ou nome vazio), sem chegar à SAPI nem publicar', async () => {
    const { pedir, wardrobeSapi, eventos } = montar();
    const res = await pedir('post', '/outfits').send({ nome: '', pecas: [1] });
    expect(res.status).toBe(422);
    expect(res.body.campos.map((c) => c.campo)).toEqual(['nome', 'pecas']);
    expect(wardrobeSapi.listarPecas).not.toHaveBeenCalled();
    expect(wardrobeSapi.criarConjunto).not.toHaveBeenCalled();
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('404 PECA_INVALIDA se alguma peça não existir, estiver eliminada ou for de outro utilizador', async () => {
    const { pedir, wardrobeSapi, eventos } = montar({
      listarPecas: vi.fn(async () => ({ itens: [{ idPeca: 1 }], total: 1 })),
    });
    const res = await pedir('post', '/outfits').send({ nome: 'Conjunto inválido', pecas: [1, 99] });
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('PECA_INVALIDA');
    expect(wardrobeSapi.criarConjunto).not.toHaveBeenCalled();
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('503 se a Wardrobe SAPI falhar', async () => {
    const res = await montar({
      listarPecas: vi.fn(async () => {
        throw servicoIndisponivel();
      }),
    })
      .pedir('post', '/outfits')
      .send(DADOS_CRIAR);
    expect(res.status).toBe(503);
  });

  it('propaga erro da SAPI sem publicar evento', async () => {
    const { pedir, eventos } = montar({
      criarConjunto: vi.fn(async () => {
        throw new ErroApi(404, 'PECA_INVALIDA', 'Peça inválida na SAPI');
      }),
    });
    const res = await pedir('post', '/outfits').send(DADOS_CRIAR);
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('PECA_INVALIDA');
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });
});