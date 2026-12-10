// Cada função de recursos.js chama o endpoint certo do contrato (contracts/openapi.yaml),
// e os dados falsos têm exatamente as mesmas funções.
import { describe, expect, it, vi } from 'vitest';
import { criarApiFalsa } from '../src/api/falsos/index.js';
import { criarApiReal } from '../src/api/recursos.js';

const ficheiro = new Blob(['x'], { type: 'image/png' });

// [função, argumentos, método, caminho, opções esperadas]
const CASOS = [
  ['conta.eliminar', [], 'DELETE', '/me'],
  ['conta.obter', [], 'GET', '/me'],
  ['conta.alterarNome', ['nomeTeste.'], 'PATCH', '/me', { corpo: { nome: 'nomeTeste.' } }],
  ['conta.mudarFoto', [ficheiro], 'PUT', '/me/avatar', { ficheiro }],
  ['conta.obterPreferencias', [], 'GET', '/me/preferences'],
  ['conta.guardarPreferencias', [{ estilos: ['casual'] }], 'PUT', '/me/preferences', { corpo: { estilos: ['casual'] } }],
  ['conta.guardarNotificacoes', [true], 'PUT', '/me/notifications', { corpo: { notificacoesAtivas: true } }],
  ['conta.guardarLocalizacao', [{ localizacaoAtiva: true }], 'PUT', '/me/location', { corpo: { localizacaoAtiva: true } }],
  ['conta.exportar', [], 'GET', '/me/export'],
  ['catalogo.obter', [], 'GET', '/catalog'],
  ['pecas.listar', [{ page: 2 }], 'GET', '/pieces', { query: { page: 2 } }],
  ['pecas.obter', [42], 'GET', '/pieces/42'],
  ['pecas.criar', [{ nome: 'x' }], 'POST', '/pieces', { corpo: { nome: 'x' } }],
  ['pecas.alterar', [42, { nome: 'y' }], 'PATCH', '/pieces/42', { corpo: { nome: 'y' } }],
  ['pecas.marcarFavorita', [42, true], 'PUT', '/pieces/42/favourite', { corpo: { favorita: true } }],
  ['pecas.eliminar', [42], 'DELETE', '/pieces/42'],
  ['fotos.carregar', [ficheiro], 'POST', '/photos', { ficheiro }],
  ['conjuntos.listar', [{ conjuntoFavorito: true }], 'GET', '/outfits', { query: { conjuntoFavorito: true } }],
  ['conjuntos.obter', [9], 'GET', '/outfits/9'],
  ['conjuntos.criar', [{ nome: 'z', pecas: [1, 2] }], 'POST', '/outfits', { corpo: { nome: 'z', pecas: [1, 2] } }],
  ['conjuntos.alterar', [9, { nome: 'w' }], 'PATCH', '/outfits/9', { corpo: { nome: 'w' } }],
  ['conjuntos.eliminar', [9], 'DELETE', '/outfits/9'],
  ['conjuntos.marcarFavorito', [9, false], 'PUT', '/outfits/9/favourite', { corpo: { conjuntoFavorito: false } }],
  ['historico.listar', [{ from: '2026-12-07', to: '2026-12-13' }], 'GET', '/wear-logs', { query: { from: '2026-12-07', to: '2026-12-13' } }],
  ['historico.estatisticas', [{ periodo: '90d' }], 'GET', '/wear-logs/stats', { query: { periodo: '90d' } }],
  ['historico.registar', [{ idConjunto: 9, dataUso: '2026-12-01' }], 'POST', '/wear-logs', { corpo: { idConjunto: 9, dataUso: '2026-12-01' } }],
  ['hoje.obter', [], 'GET', '/today'],
  ['hoje.trocar', [], 'POST', '/today/shuffle'],
  ['hoje.aceitar', [88], 'POST', '/suggestions/88/accept'],
  ['hoje.tentarMeteorologia', [], 'GET', '/weather'],
  ['meteorologia.procurarCidades', ['Ponta'], 'GET', '/locations', { query: { q: 'Ponta' } }],
];

const funcao = (api, nome) => nome.split('.').reduce((obj, parte) => obj[parte], api);

describe('recursos da API', () => {
  it.each(CASOS)('%s → %s %s', async (nome, args, metodo, caminho, opcoes) => {
    const pedir = vi.fn(async () => ({}));
    await funcao(criarApiReal(pedir), nome)(...args);
    if (opcoes) expect(pedir).toHaveBeenCalledWith(metodo, caminho, opcoes);
    else expect(pedir).toHaveBeenCalledWith(metodo, caminho);
  });

  it('guardarNotificacoes aceita lembretes de eventos', async () => {
    const pedir = vi.fn(async () => ({}));

    await criarApiReal(pedir).conta.guardarNotificacoes({
      lembretesEventosAtivos: true,
    });

    expect(pedir).toHaveBeenCalledWith('PUT', '/me/notifications', {
      corpo: { lembretesEventosAtivos: true },
    });
  });

  it('os dados falsos têm exatamente as mesmas funções que a API real', () => {
    const forma = (api) =>
      Object.fromEntries(Object.entries(api).map(([recurso, funcoes]) => [recurso, Object.keys(funcoes).sort()]));
    expect(forma(criarApiFalsa({ atrasoMs: 0 }))).toEqual(forma(criarApiReal(vi.fn())));
  });

  it('todas as funções da API real estão testadas acima', () => {
    const todas = Object.entries(criarApiReal(vi.fn())).flatMap(([r, f]) => Object.keys(f).map((n) => `${r}.${n}`));
    expect(CASOS.map(([nome]) => nome).sort()).toEqual(todas.sort());
  });
});
