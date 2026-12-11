// SCRUM-116 (PER-02): foto de perfil na Account PAPI, pela app inteira (supertest), com uma User SAPI falsa em
// memória e uma Wardrobe SAPI falsa. Inclui o fotoPerfilUrl do GET /accounts/{id} e o cliente da Wardrobe SAPI.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, ficheiroGrande, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { criarClienteWardrobeSapi } from '../src/wardrobeSapi.js';
import { userSapiFalsa, utilizador } from './utils.js';

const logger = criarLogger({ servico: 'account-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';
// Os primeiros bytes de um PNG chegam para o receberImagem detetar o formato
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const link = (foto) => `https://fotos.test/${foto}`;

function wardrobeSapiFalsa(substituir = {}) {
  return {
    enviarAvatar: vi.fn(async (idUtilizador) => ({ foto: `avatares/${idUtilizador}/nova.png`, url: link(`avatares/${idUtilizador}/nova.png`) })),
    linkDoAvatar: vi.fn(async (_id, foto) => link(foto)),
    ...substituir,
  };
}

function montar({
  userSapi = userSapiFalsa([utilizador(7, 'auth0|sara')]),
  wardrobeSapi = wardrobeSapiFalsa(),
} = {}) {
  const eventos = { publicarSemFalhar: vi.fn() };
  const app = criarApp({ logger, chaveInterna: CHAVE, userSapi, eventos, wardrobeSapi });
  const enviar = (ficheiro = PNG, idUtilizador = '7') => {
    const r = request(app).put('/api/v1/me/avatar').set('X-Internal-Api-Key', CHAVE).set('X-User-Id', idUtilizador);
    return ficheiro ? r.attach('ficheiro', ficheiro, 'foto.png') : r;
  };
  const obterConta = (id = 7) => request(app).get(`/api/v1/accounts/${id}`).set('X-Internal-Api-Key', CHAVE);
  return { app, userSapi, wardrobeSapi, enviar, obterConta };
}

describe('PUT /me/avatar (PER-02)', () => {
  it('200 { fotoPerfilUrl }: grava no bucket e guarda o caminho em fotoPerfil', async () => {
    const { enviar, userSapi, wardrobeSapi } = montar();
    const res = await enviar();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ fotoPerfilUrl: 'https://fotos.test/avatares/7/nova.png' });
    expect(wardrobeSapi.enviarAvatar).toHaveBeenCalledWith(7, { bytes: PNG, formato: 'png' });
    expect(userSapi.chamadas).toContainEqual(['alterar', 7, { fotoPerfil: 'avatares/7/nova.png' }]);
    expect(userSapi.utilizadores[0].fotoPerfil).toBe('avatares/7/nova.png');
  });

  it('415 FORMATO_INVALIDO se não vier uma imagem, sem chamar a Wardrobe SAPI', async () => {
    const { enviar, wardrobeSapi } = montar();
    const res = await enviar(Buffer.from('isto não é uma imagem, só texto'));
    expect(res.status).toBe(415);
    expect(res.body.codigo).toBe('FORMATO_INVALIDO');
    expect(wardrobeSapi.enviarAvatar).not.toHaveBeenCalled();
  });

  it('415 sem ficheiro', async () => {
    expect((await montar().enviar(null)).status).toBe(415);
  });

  it('413 vindo da Wardrobe SAPI passa tal como veio, sem mudar a fotoPerfil', async () => {
    const wardrobeSapi = wardrobeSapiFalsa({ enviarAvatar: vi.fn(async () => Promise.reject(ficheiroGrande())) });
    const { enviar, userSapi } = montar({ wardrobeSapi });
    const res = await enviar();
    expect(res.status).toBe(413);
    expect(userSapi.utilizadores[0].fotoPerfil).toBeNull();
  });

  it('404 se a conta já não existir, sem gravar nada no bucket', async () => {
    const { enviar, wardrobeSapi } = montar();
    const res = await enviar(PNG, '99');
    expect(res.status).toBe(404);
    expect(wardrobeSapi.enviarAvatar).not.toHaveBeenCalled();
  });

  it('503 sem Wardrobe SAPI configurada', async () => {
    const res = await montar({ wardrobeSapi: null }).enviar();
    expect(res.status).toBe(503);
  });

  it('422 sem X-User-Id', async () => {
    const { app } = montar();
    const res = await request(app).put('/api/v1/me/avatar').set('X-Internal-Api-Key', CHAVE).attach('ficheiro', PNG, 'f.png');
    expect(res.status).toBe(422);
  });
});

describe('fotoPerfilUrl na Conta (GET /accounts/{id})', () => {
  it('com foto: o link assinado pela Wardrobe SAPI', async () => {
    const userSapi = userSapiFalsa([utilizador(7, 'auth0|sara', { fotoPerfil: 'avatares/7/a.png' })]);
    const { obterConta, wardrobeSapi } = montar({ userSapi });
    const res = await obterConta();
    expect(res.status).toBe(200);
    expect(res.body.fotoPerfilUrl).toBe('https://fotos.test/avatares/7/a.png');
    expect(wardrobeSapi.linkDoAvatar).toHaveBeenCalledWith(7, 'avatares/7/a.png');
  });

  it('sem foto: null, sem chamar a Wardrobe SAPI', async () => {
    const { obterConta, wardrobeSapi } = montar();
    expect((await obterConta()).body.fotoPerfilUrl).toBeNull();
    expect(wardrobeSapi.linkDoAvatar).not.toHaveBeenCalled();
  });

  it('Wardrobe SAPI em baixo: a conta vem na mesma, com fotoPerfilUrl null (regra 7)', async () => {
    const userSapi = userSapiFalsa([utilizador(7, 'auth0|sara', { fotoPerfil: 'avatares/7/a.png' })]);
    const wardrobeSapi = wardrobeSapiFalsa({ linkDoAvatar: vi.fn(async () => Promise.reject(servicoIndisponivel())) });
    const res = await montar({ userSapi, wardrobeSapi }).obterConta();
    expect(res.status).toBe(200);
    expect(res.body.fotoPerfilUrl).toBeNull();
  });
});

describe('Wardrobe SAPI (cliente da Account PAPI)', () => {
  function clienteCom(estado, corpo) {
    const pedidos = [];
    const fetch = async (url, opcoes) => {
      pedidos.push({ url, metodo: opcoes.method, corpo: opcoes.body });
      return new Response(corpo === undefined ? null : JSON.stringify(corpo), { status: estado });
    };
    return { cliente: criarClienteWardrobeSapi({ url: 'http://wardrobe-sapi:3002/api/v1', chaveInterna: 'x', fetch }), pedidos };
  }

  it('enviarAvatar: POST /photos?tipo=avatar em multipart, campo «ficheiro»', async () => {
    const { cliente, pedidos } = clienteCom(201, { foto: 'avatares/7/a.png', url: 'https://x/a' });
    expect(await cliente.enviarAvatar(7, { bytes: PNG, formato: 'png' })).toEqual({ foto: 'avatares/7/a.png', url: 'https://x/a' });
    expect(pedidos[0].metodo).toBe('POST');
    expect(pedidos[0].url).toBe('http://wardrobe-sapi:3002/api/v1/photos?idUtilizador=7&tipo=avatar');
    expect(pedidos[0].corpo).toBeInstanceOf(FormData);
    expect(pedidos[0].corpo.get('ficheiro')).toBeTruthy();
  });

  it.each([
    [413, 'FICHEIRO_GRANDE', 413],
    [415, 'FORMATO_INVALIDO', 415],
    [500, 'ERRO_INTERNO', 503],
  ])('enviarAvatar: %s %s → %s', async (estado, codigo, esperado) => {
    const { cliente } = clienteCom(estado, { codigo, mensagem: 'x' });
    await expect(cliente.enviarAvatar(7, { bytes: PNG, formato: 'png' })).rejects.toMatchObject({ estado: esperado });
  });

  it('apagarFotosDoUtilizador: DELETE /photos devolve sucesso com 204', async () => {
    const { cliente, pedidos } = clienteCom(204);

    await expect(cliente.apagarFotosDoUtilizador(7)).resolves.toBeUndefined();

    expect(pedidos).toHaveLength(1);
    expect(pedidos[0].metodo).toBe('DELETE');
    expect(pedidos[0].url).toBe(
      'http://wardrobe-sapi:3002/api/v1/photos?idUtilizador=7',
    );
  });

  it.each([500, 503])(
    'apagarFotosDoUtilizador: erro HTTP %i permite repetir a limpeza',
    async (estado) => {
      const { cliente } = clienteCom(estado, {
        codigo: 'SERVICO_INDISPONIVEL',
        mensagem: 'Não foi possível eliminar as fotografias.',
      });

      await expect(cliente.apagarFotosDoUtilizador(7)).rejects.toMatchObject({
        estado: 503,
      });
    },
  );

  it('apagarFotosDoUtilizador: falha de rede não é tratada como sucesso', async () => {
    const cliente = criarClienteWardrobeSapi({
      url: 'http://wardrobe-sapi:3002/api/v1',
      chaveInterna: 'x',
      fetch: vi.fn(async () => {
        throw new Error('Ligação indisponível');
      }),
    });

    await expect(cliente.apagarFotosDoUtilizador(7)).rejects.toMatchObject({
      estado: 503,
    });
  });

  it('linkDoAvatar: GET /photos/link → url; null no 404 e quando não há Supabase', async () => {
    const { cliente, pedidos } = clienteCom(200, { url: 'https://x/a' });
    expect(await cliente.linkDoAvatar(7, 'avatares/7/a.png')).toBe('https://x/a');
    expect(pedidos[0].url).toBe('http://wardrobe-sapi:3002/api/v1/photos/link?idUtilizador=7&foto=avatares%2F7%2Fa.png');

    expect(await clienteCom(404, { codigo: 'FOTO_INVALIDA', mensagem: 'x' }).cliente.linkDoAvatar(7, 'x')).toBeNull();
    expect(await clienteCom(200, { url: null }).cliente.linkDoAvatar(7, 'avatares/7/a.png')).toBeNull();
  });

  it('linkDoAvatar: 500 → 503', async () => {
    await expect(clienteCom(500, { codigo: 'X', mensagem: 'x' }).cliente.linkDoAvatar(7, 'a')).rejects.toMatchObject({ estado: 503 });
  });
});
