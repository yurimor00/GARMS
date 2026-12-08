// SCRUM-116 (PER-02): PUT /api/v1/me/avatar pela app inteira (supertest), com a Account PAPI falsa, e o
// mudarFoto do cliente da Account PAPI com um fetch falso.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { ErroApi, criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { criarClienteAccountPapi } from '../src/accountPapi.js';
import { rotasMe } from '../src/rotas/me.js';

const logger = criarLogger({ servico: 'eapi', nivel: 'silent' });
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const FOTO = { fotoPerfilUrl: 'https://fotos.test/avatares/7/nova.png' };

function montar({ accountPapi = { mudarFoto: vi.fn(async () => FOTO) }, cache = { apagar: vi.fn(async () => {}) } } = {}) {
  const autenticado = (req, res, next) => {
    req.auth = { payload: { sub: 'auth0|teste1' } };
    req.idUtilizador = 7;
    next();
  };
  const app = criarApp({ logger, autenticar: [autenticado], rotas: [rotasMe({ accountPapi, wardrobePapi: {}, cache })] });
  return { app, accountPapi, cache, enviar: () => request(app).put('/api/v1/me/avatar').attach('ficheiro', PNG, 'foto.png') };
}

describe('PUT /api/v1/me/avatar (PER-02)', () => {
  it('200 FotoPerfil: reencaminha o multipart tal como veio (bytes e Content-Type com o boundary)', async () => {
    const { enviar, accountPapi } = montar();
    const res = await enviar();
    expect(res.status).toBe(200);
    expect(res.body).toEqual(FOTO);
    const [idUtilizador, multipart] = accountPapi.mudarFoto.mock.calls[0];
    expect(idUtilizador).toBe(7);
    expect(multipart.tipo).toMatch(/^multipart\/form-data; boundary=/);
    expect(Buffer.isBuffer(multipart.dados)).toBe(true);
  });

  it('415 sem multipart, sem chamar a Account PAPI', async () => {
    const { app, accountPapi } = montar();
    const res = await request(app).put('/api/v1/me/avatar').send({ foto: 'x' });
    expect(res.status).toBe(415);
    expect(accountPapi.mudarFoto).not.toHaveBeenCalled();
  });

  it('413 e 415 da Account PAPI passam tal como vieram', async () => {
    for (const erro of [new ErroApi(413, 'FICHEIRO_GRANDE', 'Ficheiro maior que 5 MB'), new ErroApi(415, 'FORMATO_INVALIDO', 'Formato não suportado')]) {
      const res = await montar({ accountPapi: { mudarFoto: vi.fn(async () => Promise.reject(erro)) } }).enviar();
      expect(res.status).toBe(erro.estado);
      expect(res.body.codigo).toBe(erro.codigo);
    }
  });

  it('conta que já não existe (null): 401 e a cache limpa', async () => {
    const { enviar, cache } = montar({ accountPapi: { mudarFoto: vi.fn(async () => null) } });
    const res = await enviar();
    expect(res.status).toBe(401);
    expect(cache.apagar).toHaveBeenCalledWith('auth0|teste1');
  });

  it('503 se a Account PAPI não responder', async () => {
    const res = await montar({ accountPapi: { mudarFoto: vi.fn(async () => Promise.reject(servicoIndisponivel())) } }).enviar();
    expect(res.status).toBe(503);
  });
});

describe('Account PAPI: mudarFoto (PUT /me/avatar)', () => {
  function clienteCom(estado, corpo) {
    const pedidos = [];
    const fetch = async (url, opcoes) => {
      pedidos.push({ url, metodo: opcoes.method, cabecalhos: new Headers(opcoes.headers), corpo: opcoes.body });
      return new Response(corpo === undefined ? null : JSON.stringify(corpo), { status: estado });
    };
    return { cliente: criarClienteAccountPapi({ url: 'http://account-papi:3004/api/v1', chaveInterna: 'x', fetch }), pedidos };
  }
  const multipart = { dados: Buffer.from('--b\r\n...'), tipo: 'multipart/form-data; boundary=b' };

  it('200: FotoPerfil, com o X-User-Id e o multipart tal como veio', async () => {
    const { cliente, pedidos } = clienteCom(200, FOTO);
    expect(await cliente.mudarFoto(7, multipart)).toEqual(FOTO);
    expect(pedidos[0]).toMatchObject({ metodo: 'PUT', url: 'http://account-papi:3004/api/v1/me/avatar' });
    expect(pedidos[0].cabecalhos.get('X-User-Id')).toBe('7');
    expect(pedidos[0].cabecalhos.get('Content-Type')).toBe('multipart/form-data; boundary=b');
  });

  it('404: null', async () => {
    expect(await clienteCom(404, { codigo: 'NAO_ENCONTRADO', mensagem: 'x' }).cliente.mudarFoto(7, multipart)).toBeNull();
  });

  it.each([
    [413, 'FICHEIRO_GRANDE', 413],
    [415, 'FORMATO_INVALIDO', 415],
    [500, 'ERRO_INTERNO', 503],
    [422, 'VALIDACAO', 503],
  ])('%s %s → %s', async (estado, codigo, esperado) => {
    await expect(clienteCom(estado, { codigo, mensagem: 'x' }).cliente.mudarFoto(7, multipart)).rejects.toMatchObject({ estado: esperado });
  });
});