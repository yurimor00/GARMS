// Testes do POST /photos da Wardrobe PAPI (ADD-01), com uma Wardrobe SAPI falsa.
// O envio real (PAPI → SAPI → Supabase) fica nos testes de API (tests/api).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, ficheiroGrande, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';

const logger = criarLogger({ servico: 'wardrobe-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 1)]);
const FOTO = { foto: 'pecas/7/abc.jpg', url: 'https://supabase/assinado' };

function montar(enviarFoto = async () => FOTO) {
  const wardrobeSapi = { enviarFoto: vi.fn(enviarFoto) };
  const eventos = { publicarSemFalhar: vi.fn() };
  const app = criarApp({ logger, chaveInterna: CHAVE, wardrobeSapi, eventos });
  const enviar = (ficheiro, nome = 'foto.jpg', idUtilizador = '7') => {
    let pedido = request(app).post('/api/v1/photos').set('X-Internal-Api-Key', CHAVE);
    if (idUtilizador) pedido = pedido.set('X-User-Id', idUtilizador);
    return ficheiro ? pedido.attach('ficheiro', ficheiro, nome) : pedido;
  };
  return { wardrobeSapi, eventos, enviar };
}

describe('POST /photos (ADD-01)', () => {
  it('201 com a Foto { foto, url }: a imagem validada segue para a SAPI em nome do X-User-Id', async () => {
    const { wardrobeSapi, eventos, enviar } = montar();
    const res = await enviar(JPEG);

    expect(res.status).toBe(201);
    expect(res.body).toEqual(FOTO);
    expect(wardrobeSapi.enviarFoto).toHaveBeenCalledWith(7, { bytes: JPEG, formato: 'jpeg' });
    // Uma foto sozinha não é uma peça: não há evento
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('413 FICHEIRO_GRANDE acima de 5 MB, sem chamar a SAPI', async () => {
    const { wardrobeSapi, enviar } = montar();
    const res = await enviar(Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]));
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ codigo: 'FICHEIRO_GRANDE', mensagem: 'Ficheiro maior que 5 MB' });
    expect(wardrobeSapi.enviarFoto).not.toHaveBeenCalled();
  });

  it.each([
    ['um ficheiro que não é imagem', Buffer.from('isto é texto, não uma foto')],
    ['sem ficheiro', null],
  ])('415 FORMATO_INVALIDO com %s, sem chamar a SAPI', async (_, ficheiro) => {
    const { wardrobeSapi, enviar } = montar();
    const res = await enviar(ficheiro, 'nota.txt');
    expect(res.status).toBe(415);
    expect(res.body).toEqual({ codigo: 'FORMATO_INVALIDO', mensagem: 'Formato não suportado' });
    expect(wardrobeSapi.enviarFoto).not.toHaveBeenCalled();
  });

  it('sem X-User-Id: 422, antes de ler o ficheiro (regra 3)', async () => {
    const { wardrobeSapi, enviar } = montar();
    const res = await enviar(JPEG, 'foto.jpg', null);
    expect(res.status).toBe(422);
    expect(wardrobeSapi.enviarFoto).not.toHaveBeenCalled();
  });

  it.each([
    ['413 vindo da SAPI', ficheiroGrande, 413],
    ['503 (SAPI ou Supabase em baixo)', servicoIndisponivel, 503],
  ])('%s passa no formato Erro', async (_, erro, estado) => {
    const res = await montar(async () => {
      throw erro();
    }).enviar(JPEG);
    expect(res.status).toBe(estado);
    expect(res.body.codigo).toBe(erro().codigo);
  });
});
