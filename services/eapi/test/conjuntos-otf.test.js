import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ErroApi, tratarErros } from '@garms/common';
import pino from 'pino';
import { rotasConjuntos } from '../src/rotas/conjuntos.js';
import { criarClienteWardrobePapi } from '../src/wardrobePapi.js';

function criarAppEapi(wardrobePapi) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.idUtilizador = 7;
    next();
  });
  app.use('/api/v1', rotasConjuntos({ wardrobePapi }));
  app.use(tratarErros(pino({ level: 'silent' })));
  return app;
}

describe('EAPI — Contratos OTF-01 a OTF-06 (openapi.yaml)', () => {
  it('OTF-03: POST /outfits responde 201 apenas com { idConjunto }', async () => {
    const wardrobePapi = {
      criarConjunto: vi.fn(async () => ({
        idConjunto: 15,
        nome: 'Ida à faculdade',
        codigoEstilo: 'casual',
        conjuntoFavorito: false,
        pecas: [{ idPeca: 1, miniaturaUrl: null, eliminada: false }],
        usos: 0,
      })),
    };

    const app = criarAppEapi(wardrobePapi);
    const res = await request(app)
      .post('/api/v1/outfits')
      .send({ nome: 'Ida à faculdade', codigoEstilo: 'casual', pecas: [1, 2] });

    expect(res.status).toBe(201);
    expect(res.headers.location).toBe('/api/v1/outfits/15');
    expect(res.body).toEqual({ idConjunto: 15 });
  });

  it('repassa 404/422 da Wardrobe PAPI e converte respostas inválidas em 503', async () => {
    const clienteReal = criarClienteWardrobePapi({
      url: 'http://wardrobe-papi.local/api/v1',
      chaveInterna: 'chave',
      fetch: vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ codigo: 'NAO_ENCONTRADO', mensagem: 'Conjunto não encontrado.' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ codigo: 'VALIDACAO', mensagem: 'Há campos inválidos.', campos: [{ campo: 'nome', erro: 'obrigatório' }] }), {
            status: 422,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
        .mockResolvedValueOnce(new Response('avaria interna', { status: 500 })),
    });

    const app = criarAppEapi(clienteReal);

    const r404 = await request(app).get('/api/v1/outfits/99');
    expect(r404.status).toBe(404);
    expect(r404.body.codigo).toBe('NAO_ENCONTRADO');

    const r422 = await request(app).post('/api/v1/outfits').send({});
    expect(r422.status).toBe(422);
    expect(r422.body.codigo).toBe('VALIDACAO');

    const r503 = await request(app).get('/api/v1/outfits/10');
    expect(r503.status).toBe(503);
  });
});