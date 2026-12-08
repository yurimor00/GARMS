// SCRUM-116 (PER-02): GET /photos/link da Wardrobe SAPI (link assinado da foto de perfil), com fotos falsas.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import { avatarDoUtilizador, criarFotosSemArmazenamento } from '../src/fotos.js';
import { criarFotosFalsas } from './ajuda/fotosFalsas.js';

const logger = criarLogger({ servico: 'wardrobe-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

function pedir(query, fotos = criarFotosFalsas()) {
  const app = criarApp({ logger, chaveInterna: CHAVE, fotos });
  return request(app).get(`/api/v1/photos/link${query}`).set('X-Internal-Api-Key', CHAVE);
}

describe('avatarDoUtilizador', () => {
  it('aceita uma foto na pasta de avatares do próprio utilizador', () => {
    expect(avatarDoUtilizador('avatares/7/abc.jpg', 7)).toBe(true);
  });

  it.each([
    'avatares/8/abc.jpg', // outra pessoa
    'avatares/77/abc.jpg', // 77 começa por 7, mas não é a pasta 7
    'pecas/7/abc.jpg', // foto de peça, não de perfil
    'avatares/7/../8/x.jpg',
    'avatares/7/sub/x.jpg',
    'avatares/7/.escondido',
    42,
  ])('recusa %s', (caminho) => {
    expect(avatarDoUtilizador(caminho, 7)).toBe(false);
  });
});

describe('GET /photos/link (PER-02)', () => {
  it('200 { url } com o link assinado da foto de perfil', async () => {
    const fotos = criarFotosFalsas();
    const res = await pedir('?idUtilizador=7&foto=avatares/7/abc.jpg', fotos);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: 'https://fotos.test/avatares/7/abc.jpg' });
    expect(fotos.assinar).toHaveBeenCalledWith(['avatares/7/abc.jpg']);
  });

  it('404 FOTO_INVALIDA para uma foto de outra pessoa ou fora da pasta de avatares, sem assinar nada', async () => {
    for (const foto of ['avatares/8/abc.jpg', 'pecas/7/abc.jpg']) {
      const fotos = criarFotosFalsas();
      const res = await pedir(`?idUtilizador=7&foto=${foto}`, fotos);
      expect(res.status, foto).toBe(404);
      expect(res.body.codigo).toBe('FOTO_INVALIDA');
      expect(fotos.assinar).not.toHaveBeenCalled();
    }
  });

  it('422 sem idUtilizador ou sem foto', async () => {
    expect((await pedir('?foto=avatares/7/abc.jpg')).status).toBe(422);
    expect((await pedir('?idUtilizador=7')).status).toBe(422);
  });

  it('sem Supabase configurado: 200 { url: null }', async () => {
    const res = await pedir('?idUtilizador=7&foto=avatares/7/abc.jpg', criarFotosSemArmazenamento());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: null });
  });

  it('401 sem a chave interna', async () => {
    const app = criarApp({ logger, chaveInterna: CHAVE, fotos: criarFotosFalsas() });
    expect((await request(app).get('/api/v1/photos/link?idUtilizador=7&foto=avatares/7/a.jpg')).status).toBe(401);
  });
});