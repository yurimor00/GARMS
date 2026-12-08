// Testes da exportação do guarda-roupa (PER-07, SCRUM-98): repositório com um pool falso e GET /export
// com fotos falsas (sem MySQL nem Supabase).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../../wardrobe-papi/src/app.js';
import { criarRepositorioExportacao } from '../src/exportacao.js';
import { criarFotosFalsas, linkFalso } from './ajuda/fotosFalsas.js';

const logger = criarLogger({ servico: 'wardrobe-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

const LINHA_PECA = {
  idPeca: 42,
  nome: 'Casaco impermeável',
  idCategoria: 3,
  nomeCategoria: 'Casacos',
  estacao: 'outono,inverno',
  corNome: 'azul-marinho',
  corCodigo: '#1E3A8A',
  favorita: 1,
  foto: 'pecas/7/42.jpg',
  estadoFoto: 'processada',
  dataCriado: new Date('2026-11-02T18:20:00Z'),
  usos: '5',
};

/** Pool falso: devolve as linhas pela ordem das 7 consultas do repositório. */
function poolCom({ pecas = [], etiquetas = [], conjuntos = [], conjuntoPecas = [], historico = [], historicoPecas = [], eventos = [] }) {
  const respostas = [pecas, etiquetas, conjuntos, conjuntoPecas, historico, historicoPecas, eventos];
  return { execute: vi.fn(async () => [respostas.shift()]) };
}

describe('Wardrobe SAPI: repositório da exportação', () => {
  it('7 consultas, todas só com o idUtilizador como parâmetro; as peças sem as eliminadas', async () => {
    const pool = poolCom({});
    await criarRepositorioExportacao(pool).obter(7);
    expect(pool.execute).toHaveBeenCalledTimes(7);
    for (const [sql, params] of pool.execute.mock.calls) {
      expect(params).toEqual([7]);
      expect(sql).toMatch(/idUtilizador = \?/);
    }
    expect(pool.execute.mock.calls[0][0]).toMatch(/p\.eliminadaData IS NULL/);
  });

  it('junta etiquetas, peças dos conjuntos e do histórico; converte tipos e datas', async () => {
    const pool = poolCom({
      pecas: [LINHA_PECA],
      etiquetas: [{ idPeca: 42, idEtiquetaMeteorologica: 2, codigo: 'chuva', nomeApresentado: 'Chuva', grupo: 'condicao' }],
      conjuntos: [{ idConjunto: 9, nome: 'Ida à faculdade', codigoEstilo: null, conjuntoFavorito: 0, usos: 3 }],
      conjuntoPecas: [
        { idConjunto: 9, idPeca: 42, foto: 'pecas/7/42.jpg', estadoFoto: 'processada', eliminadaData: null },
        { idConjunto: 9, idPeca: 50, foto: 'pecas/7/50.jpg', estadoFoto: 'processada', eliminadaData: new Date() },
      ],
      historico: [
        {
          idRegistoUso: 130,
          dataUso: new Date('2026-11-19T00:00:00Z'),
          idConjunto: 9,
          nomeConjunto: 'Ida à faculdade',
          origem: 'manual',
          condicaoMeteo: 'chuva',
          temperatura: 17.5,
        },
      ],
      historicoPecas: [{ idRegistoUso: 130, idPeca: 42, foto: 'pecas/7/42.jpg', estadoFoto: 'processada', eliminadaData: null }],
      eventos: [
        {
          idEvento: 15,
          titulo: 'Jantar de curso',
          dataEvento: new Date('2026-12-12T00:00:00Z'),
          horaInicio: '20:00:00',
          local: null,
          nota: null,
          idConjunto: 9,
          nomeConjunto: 'Ida à faculdade',
        },
      ],
    });

    const dados = await criarRepositorioExportacao(pool).obter(7);

    expect(dados.pecas[0]).toMatchObject({
      idPeca: 42,
      categoria: { idCategoria: 3, nome: 'Casacos' },
      estacao: ['outono', 'inverno'],
      favorita: true,
      usos: 5,
      etiquetasMeteo: [{ idEtiquetaMeteorologica: 2, codigo: 'chuva', nomeApresentado: 'Chuva', grupo: 'condicao' }],
    });
    expect(dados.conjuntos[0]).toMatchObject({ idConjunto: 9, conjuntoFavorito: false, usos: 3 });
    expect(dados.conjuntos[0].pecas.map((p) => [p.idPeca, p.eliminada])).toEqual([
      [42, false],
      [50, true],
    ]);
    expect(dados.historico[0]).toMatchObject({ dataUso: '2026-11-19', temperatura: 17.5 });
    expect(dados.historico[0].pecas).toHaveLength(1);
    expect(dados.eventos[0]).toEqual({
      idEvento: 15,
      titulo: 'Jantar de curso',
      dataEvento: '2026-12-12',
      horaInicio: '20:00',
      local: null,
      nota: null,
      conjunto: { idConjunto: 9, nome: 'Ida à faculdade' },
    });
  });
});

describe('GET /export', () => {
  function montar(dados) {
    const exportacao = { obter: vi.fn(async () => dados) };
    const fotos = criarFotosFalsas();
    const app = criarApp({ logger, chaveInterna: CHAVE, exportacao, fotos });
    return { exportacao, fotos, pedir: (caminho) => request(app).get(`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE) };
  }

  const VAZIO = { pecas: [], conjuntos: [], historico: [], eventos: [] };

  it('utilizador sem nada: 200 com as quatro listas vazias', async () => {
    const { pedir, exportacao } = montar(VAZIO);
    const res = await pedir('/export?idUtilizador=7');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(VAZIO);
    expect(exportacao.obter).toHaveBeenCalledWith(7);
  });

  it('troca os caminhos das fotos pelos URLs assinados (num só pedido) e não devolve o caminho', async () => {
    const peca = { idPeca: 42, nome: 'Casaco', foto: 'pecas/7/42.jpg', estadoFoto: 'processada', usos: 0 };
    const naoProcessada = { idPeca: 50, eliminada: true, foto: 'pecas/7/50.jpg', estadoFoto: 'pendente' };
    const { pedir, fotos } = montar({
      ...VAZIO,
      pecas: [peca],
      conjuntos: [{ idConjunto: 9, pecas: [{ idPeca: 42, eliminada: false, foto: 'pecas/7/42.jpg', estadoFoto: 'processada' }, naoProcessada] }],
    });

    const res = await pedir('/export?idUtilizador=7');

    expect(res.status).toBe(200);
    expect(res.body.pecas[0]).toEqual({
      idPeca: 42,
      nome: 'Casaco',
      estadoFoto: 'processada',
      usos: 0,
      fotoUrl: linkFalso('pecas/7/42.jpg'),
      miniaturaUrl: linkFalso('pecas/7/42_thumb.webp'),
    });
    expect(res.body.conjuntos[0].pecas).toEqual([
      { idPeca: 42, eliminada: false, miniaturaUrl: linkFalso('pecas/7/42_thumb.webp') },
      { idPeca: 50, eliminada: true, miniaturaUrl: null },
    ]);
    expect(fotos.assinar).toHaveBeenCalledTimes(1);
  });

  it('422 sem idUtilizador válido (não chega à BD)', async () => {
    const { pedir, exportacao } = montar(VAZIO);
    expect((await pedir('/export')).status).toBe(422);
    expect((await pedir('/export?idUtilizador=abc')).status).toBe(422);
    expect(exportacao.obter).not.toHaveBeenCalled();
  });
});