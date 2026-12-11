import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { caminhoMiniatura, criarFotosSupabase, planearFoto } from '../src/fotos.js';

const imagem = await sharp({ create: { width: 5, height: 5, channels: 3, background: '#112233' } }).jpeg().toBuffer();
const resposta = (dados = {}) => new Response(JSON.stringify(dados), { status: 200 });
function falso(responder) {
  const pedidos = [];
  const fetch = vi.fn(async (url, opts) => {
    const pedido = { url, metodo: opts.method, corpo: opts.body };
    pedidos.push(pedido);
    return responder(pedido);
  });
  return { fotos: criarFotosSupabase({ url: 'https://storage.invalid', chave: 'teste', bucket: 'fotos', fetch }), pedidos };
}

describe('SCRUM-49: limpeza de objetos específicos no Storage', () => {
  it('planeia previamente originais e miniaturas de forma única', () => {
    const a = planearFoto(7, 'peca', 'jpeg');
    expect(a.foto).toMatch(/^pecas\/7\/[a-f0-9-]{36}\.jpg$/);
    expect(a.miniatura).toBe(caminhoMiniatura(a.foto));
    expect(planearFoto(7, 'avatar', 'jpeg').miniatura).toBeNull();
    expect(planearFoto(7, 'peca', 'jpeg').foto).not.toBe(a.foto);
  });
  it('guardar com plano grava nos caminhos do diário', async () => {
    const plano = planearFoto(7, 'peca', 'jpeg');
    const { fotos, pedidos } = falso(({ url, corpo }) => url.includes('/object/sign/')
      ? resposta(JSON.parse(corpo).paths.map((path) => ({ path, signedURL: `/object/sign/fotos/${path}?token=ok` })))
      : resposta());
    const result = await fotos.guardar(7, 'peca', { bytes: imagem, formato: 'jpeg' }, plano);
    expect(result.foto).toBe(plano.foto);
    expect(pedidos[0].url).toContain(plano.miniatura);
    expect(pedidos[1].url).toContain(plano.foto);
  });
  it('só elimina caminhos exatos, não a pasta completa', async () => {
    const plano = planearFoto(7, 'peca', 'jpeg');
    const { fotos, pedidos } = falso(() => resposta());
    expect(await fotos.apagarCaminhos(7, [plano.foto, plano.miniatura])).toBe(2);
    expect(pedidos).toHaveLength(1);
    expect(JSON.parse(pedidos[0].corpo).prefixes).toEqual([plano.foto, plano.miniatura]);
  });
  it('não apaga fotos de outra identidade', async () => {
    const { fotos, pedidos } = falso(() => resposta());
    await expect(fotos.apagarCaminhos(7, ['pecas/8/segredo.jpg'])).rejects.toThrow(/pasta/);
    expect(pedidos).toHaveLength(0);
  });
  it('falha no Supabase mantém a tarefa por confirmar', async () => {
    const plano = planearFoto(7, 'avatar', 'jpeg');
    const { fotos } = falso(() => new Response('erro', { status: 500 }));
    await expect(fotos.apagarCaminhos(7, [plano.foto])).rejects.toMatchObject({ estado: 503 });
  });
});
