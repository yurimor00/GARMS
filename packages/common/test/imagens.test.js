// Receber e validar imagens (ADD-01): assinaturas dos formatos e o middleware com o multer.
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { tratarErros } from '../src/erros.js';
import { detetarFormatoImagem, receberImagem } from '../src/imagens.js';
import { criarLoggerSilencioso } from './utils.js';

// Primeiros bytes de cada formato, completados até aos 12 que a deteção exige
const completar = (bytes) => Buffer.concat([Buffer.from(bytes), Buffer.alloc(16)]);
const JPEG = completar([0xff, 0xd8, 0xff, 0xe0]);
const PNG = completar([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP = completar([...Buffer.from('RIFF'), 0x24, 0, 0, 0, ...Buffer.from('WEBPVP8 ')]);

describe('detetarFormatoImagem', () => {
  it.each([
    ['jpeg', JPEG],
    ['png', PNG],
    ['webp', WEBP],
  ])('reconhece %s pelos primeiros bytes', (formato, bytes) => {
    expect(detetarFormatoImagem(bytes)).toBe(formato);
  });

  it.each([
    ['texto', Buffer.from('isto não é uma imagem, é texto')],
    ['GIF (não aceite)', completar([...Buffer.from('GIF89a')])],
    ['RIFF que não é WebP (WAV)', completar([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WAVE')])],
    ['menos de 12 bytes', Buffer.from([0xff, 0xd8, 0xff])],
    ['vazio', null],
  ])('recusa %s', (_, bytes) => {
    expect(detetarFormatoImagem(bytes)).toBeNull();
  });
});

describe('receberImagem', () => {
  function montar(opcoes) {
    const app = express();
    app.post('/photos', receberImagem(opcoes), (req, res) =>
      res.status(201).json({ formato: req.imagem.formato, tamanho: req.imagem.bytes.length }),
    );
    app.use(tratarErros(criarLoggerSilencioso()));
    return app;
  }

  it('lê o ficheiro do campo «ficheiro» e deixa { bytes, formato } em req.imagem', async () => {
    const res = await request(montar()).post('/photos').attach('ficheiro', PNG, 'qualquer-nome.jpg');
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ formato: 'png', tamanho: PNG.length });
  });

  it('413 FICHEIRO_GRANDE acima do limite', async () => {
    const res = await request(montar({ tamanhoMaximo: 100 }))
      .post('/photos')
      .attach('ficheiro', Buffer.concat([JPEG, Buffer.alloc(200)]), 'grande.jpg');
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ codigo: 'FICHEIRO_GRANDE', mensagem: 'Ficheiro maior que 5 MB' });
  });

  it.each([
    ['um ficheiro que não é imagem', (pedido) => pedido.attach('ficheiro', Buffer.from('olá, sou texto!'), 'nota.txt')],
    ['o ficheiro noutro campo', (pedido) => pedido.attach('foto', JPEG, 'a.jpg')],
    ['dois ficheiros', (pedido) => pedido.attach('ficheiro', JPEG, 'a.jpg').attach('ficheiro', PNG, 'b.png')],
    ['um formulário sem ficheiro', (pedido) => pedido.field('nome', 'casaco')],
    ['JSON em vez de multipart', (pedido) => pedido.send({ ficheiro: 'abc' })],
    ['multipart mal formado', (pedido) => pedido.set('Content-Type', 'multipart/form-data; boundary=x').send('lixo')],
  ])('415 FORMATO_INVALIDO com %s', async (_, preparar) => {
    const res = await preparar(request(montar()).post('/photos'));
    expect(res.status).toBe(415);
    expect(res.body).toEqual({ codigo: 'FORMATO_INVALIDO', mensagem: 'Formato não suportado' });
  });
});
