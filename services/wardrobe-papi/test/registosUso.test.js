// Testes do registo de uso na Wardrobe PAPI (SCRUM-33 / HIS-01): regras e rotas, com uma Wardrobe SAPI
// e um RabbitMQ falsos.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import {
  hojeUtc,
  semanaUtc,
  validarPeriodo,
  validarPeriodoEstatisticas,
  validarRegistoUsoCriar,
} from '../src/rotas/registosUso.js';

const logger = criarLogger({ servico: 'wardrobe-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

// RegistoUso como a Wardrobe SAPI o devolve
const REGISTO_SAPI = {
  idRegistoUso: 130,
  dataUso: '2026-12-01',
  idConjunto: 9,
  nomeConjunto: 'Ida à faculdade',
  origem: 'manual',
  condicaoMeteo: null,
  temperatura: null,
  pecas: [
    { idPeca: 42, eliminada: false, miniaturaUrl: null },
    { idPeca: 45, eliminada: false, miniaturaUrl: null },
  ],
};

/** App com uma Wardrobe SAPI falsa e um RabbitMQ falso. */
function montar(registarUso = async () => REGISTO_SAPI) {
  const wardrobeSapi = { registarUso: vi.fn(registarUso) };
  const eventos = { publicarSemFalhar: vi.fn(async () => ({ eventId: 'e1' })) };
  const app = criarApp({ logger, chaveInterna: CHAVE, wardrobeSapi, eventos });
  const enviar = (corpo, idUtilizador = '7') =>
    request(app)
      .post('/api/v1/wear-logs')
      .set('X-Internal-Api-Key', CHAVE)
      .set('X-User-Id', idUtilizador)
      .send(corpo);
  return { wardrobeSapi, eventos, enviar };
}

describe('POST /wear-logs (HIS-01)', () => {
  it('201 com { idRegistoUso }; regista em nome do X-User-Id (origem manual) e publica planner.outfit.worn', async () => {
    const { enviar, wardrobeSapi, eventos } = montar();
    const res = await enviar({ idConjunto: 9, dataUso: '2026-12-01', idUtilizador: 8 });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ idRegistoUso: 130 });
    expect(wardrobeSapi.registarUso).toHaveBeenCalledWith(7, {
      idConjunto: 9,
      dataUso: '2026-12-01',
      origem: 'manual',
      condicaoMeteo: null,
      temperatura: null,
    });
    expect(eventos.publicarSemFalhar).toHaveBeenCalledWith('planner.outfit.worn', {
      idUtilizador: 7,
      data: { idRegistoUso: 130, idConjunto: 9, dataUso: '2026-12-01', origem: 'manual', pecas: [42, 45] },
    });
  });

  it('sem dataUso: regista com a data de hoje e passa o tempo que a EAPI enviou', async () => {
    const { enviar, wardrobeSapi } = montar();
    const res = await enviar({ idConjunto: 9, condicaoMeteo: 'chuva', temperatura: 17.5 });

    expect(res.status).toBe(201);
    expect(wardrobeSapi.registarUso).toHaveBeenCalledWith(7, {
      idConjunto: 9,
      dataUso: hojeUtc(),
      origem: 'manual',
      condicaoMeteo: 'chuva',
      temperatura: 17.5,
    });
  });

  it('404 NAO_ENCONTRADO se o conjunto não existir ou for de outra pessoa; não publica o evento', async () => {
    const { enviar, eventos } = montar(async () => null);
    const res = await enviar({ idConjunto: 999, dataUso: '2026-12-01' });

    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('422 com data futura, sem chamar a Wardrobe SAPI', async () => {
    const { enviar, wardrobeSapi } = montar();
    const res = await enviar({ idConjunto: 9, dataUso: '2999-01-01' });

    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'dataUso', erro: 'não pode ser uma data futura' }]);
    expect(wardrobeSapi.registarUso).not.toHaveBeenCalled();
  });

  it('422 sem idConjunto e com data inválida', async () => {
    const { enviar } = montar();
    const res = await enviar({ dataUso: '09/12/2026' });

    expect(res.status).toBe(422);
    expect(res.body.campos.map((c) => c.campo)).toEqual(['idConjunto', 'dataUso']);
  });

  it('se a Wardrobe SAPI falhar: 503', async () => {
    const { enviar } = montar(async () => {
      throw servicoIndisponivel();
    });
    const res = await enviar({ idConjunto: 9, dataUso: '2026-12-01' });
    expect(res.status).toBe(503);
  });

  it('se o evento não for publicado, o registo fica feito e a resposta é 201 na mesma', async () => {
    const { enviar, eventos } = montar();
    eventos.publicarSemFalhar.mockResolvedValueOnce(null);
    const res = await enviar({ idConjunto: 9, dataUso: '2026-12-01' });
    expect(res.status).toBe(201);
  });
});

describe('validarRegistoUsoCriar', () => {
  it('a data de hoje é aceite e a de amanhã não', () => {
    const agora = new Date('2026-12-09T23:30:00Z');
    expect(validarRegistoUsoCriar({ idConjunto: 9, dataUso: '2026-12-09' }, agora).dataUso).toBe('2026-12-09');
    expect(() => validarRegistoUsoCriar({ idConjunto: 9, dataUso: '2026-12-10' }, agora)).toThrow();
  });

  it('recusa uma data que não existe no calendário', () => {
    expect(() => validarRegistoUsoCriar({ idConjunto: 9, dataUso: '2026-02-30' })).toThrow();
  });
});


describe('GET /wear-logs (HIS-02)', () => {
  function montarLista(listarRegistosUso = async () => [REGISTO_SAPI]) {
    const wardrobeSapi = { listarRegistosUso: vi.fn(listarRegistosUso) };
    const eventos = { publicarSemFalhar: vi.fn() };
    const app = criarApp({ logger, chaveInterna: CHAVE, wardrobeSapi, eventos });
    const pedir = (query = '', idUtilizador = '7') =>
      request(app)
        .get(`/api/v1/wear-logs${query}`)
        .set('X-Internal-Api-Key', CHAVE)
        .set('X-User-Id', idUtilizador);
    return { wardrobeSapi, pedir };
  }

  it('200 com os registos do X-User-Id no período pedido', async () => {
    const { pedir, wardrobeSapi } = montarLista();
    const res = await pedir('?from=2026-12-01&to=2026-12-07');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([REGISTO_SAPI]);
    expect(wardrobeSapi.listarRegistosUso).toHaveBeenCalledWith(7, { desde: '2026-12-01', ate: '2026-12-07' });
  });

  it('sem from nem to: pede a semana atual (segunda a domingo)', async () => {
    const { pedir, wardrobeSapi } = montarLista();
    const res = await pedir();

    expect(res.status).toBe(200);
    expect(wardrobeSapi.listarRegistosUso).toHaveBeenCalledWith(7, semanaUtc());
  });

  it('422 com mais de 92 dias, sem chamar a Wardrobe SAPI', async () => {
    const { pedir, wardrobeSapi } = montarLista();
    const res = await pedir('?from=2026-01-01&to=2026-12-31');

    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'to', erro: 'o período tem no máximo 92 dias' }]);
    expect(wardrobeSapi.listarRegistosUso).not.toHaveBeenCalled();
  });

  it('422 com from depois de to ou com uma data inválida', async () => {
    const { pedir } = montarLista();
    expect((await pedir('?from=2026-12-07&to=2026-12-01')).status).toBe(422);
    expect((await pedir('?from=ontem')).status).toBe(422);
  });

  it('se a Wardrobe SAPI falhar: 503', async () => {
    const { pedir } = montarLista(async () => {
      throw servicoIndisponivel();
    });
    expect((await pedir()).status).toBe(503);
  });
});

describe('validarPeriodo e semanaUtc', () => {
  it('a semana de quarta-feira, 9 de dezembro de 2026, vai de 7 a 13', () => {
    expect(semanaUtc(new Date('2026-12-09T15:00:00Z'))).toEqual({ desde: '2026-12-07', ate: '2026-12-13' });
  });

  it('ao domingo, a semana ainda é a que começou na segunda anterior', () => {
    expect(semanaUtc(new Date('2026-12-13T23:00:00Z'))).toEqual({ desde: '2026-12-07', ate: '2026-12-13' });
  });

  it('só com from (ou só com to): 7 dias a partir (ou até) dessa data', () => {
    expect(validarPeriodo({ from: '2026-12-01' })).toEqual({ desde: '2026-12-01', ate: '2026-12-07' });
    expect(validarPeriodo({ to: '2026-12-07' })).toEqual({ desde: '2026-12-01', ate: '2026-12-07' });
  });

  it('92 dias é o máximo aceite', () => {
    expect(validarPeriodo({ from: '2026-09-01', to: '2026-12-01' })).toEqual({ desde: '2026-09-01', ate: '2026-12-01' });
    expect(() => validarPeriodo({ from: '2026-09-01', to: '2026-12-02' })).toThrow();
  });
});


describe('GET /wear-logs/stats (HIS-03)', () => {
  const AGREGADO = {
    maisUsadas: [{ peca: { idPeca: 42, nome: 'Casaco impermeável', miniaturaUrl: null }, vezes: 3 }],
    menosUsadas: [{ peca: { idPeca: 43, nome: 'Camisola de lã', miniaturaUrl: null }, vezes: 0 }],
  };

  function montarEstatisticas(obterAgregadosUso = async () => AGREGADO) {
    const wardrobeSapi = { obterAgregadosUso: vi.fn(obterAgregadosUso) };
    const eventos = { publicarSemFalhar: vi.fn() };
    const app = criarApp({ logger, chaveInterna: CHAVE, wardrobeSapi, eventos });
    const pedir = (query = '') =>
      request(app).get(`/api/v1/wear-logs/stats${query}`).set('X-Internal-Api-Key', CHAVE).set('X-User-Id', '7');
    return { wardrobeSapi, pedir };
  }

  it('sem periodo: 30 dias (hoje e os 29 antes), com o periodo na resposta', async () => {
    const { pedir, wardrobeSapi } = montarEstatisticas();
    const res = await pedir();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ periodo: '30d', ...AGREGADO });
    expect(wardrobeSapi.obterAgregadosUso).toHaveBeenCalledWith(7, validarPeriodoEstatisticas({}).desde);
  });

  it('periodo=90d: pede os usos dos últimos 90 dias', async () => {
    const { pedir, wardrobeSapi } = montarEstatisticas();
    const res = await pedir('?periodo=90d');
    expect(res.status).toBe(200);
    expect(res.body.periodo).toBe('90d');
    expect(wardrobeSapi.obterAgregadosUso).toHaveBeenCalledWith(7, validarPeriodoEstatisticas({ periodo: '90d' }).desde);
  });

  it('422 com outro periodo, sem chamar a Wardrobe SAPI', async () => {
    const { pedir, wardrobeSapi } = montarEstatisticas();
    const res = await pedir('?periodo=7d');
    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'periodo', erro: 'tem de ser 30d ou 90d' }]);
    expect(wardrobeSapi.obterAgregadosUso).not.toHaveBeenCalled();
  });

  it('se a Wardrobe SAPI falhar: 503', async () => {
    const { pedir } = montarEstatisticas(async () => {
      throw servicoIndisponivel();
    });
    expect((await pedir()).status).toBe(503);
  });
});

describe('validarPeriodoEstatisticas', () => {
  const agora = new Date('2026-12-09T15:00:00Z');

  it('30d: de 10 de novembro a hoje (30 dias); 90d: de 11 de setembro', () => {
    expect(validarPeriodoEstatisticas({}, agora)).toEqual({ periodo: '30d', desde: '2026-11-10' });
    expect(validarPeriodoEstatisticas({ periodo: '90d' }, agora)).toEqual({ periodo: '90d', desde: '2026-09-11' });
  });

  it('recusa outros valores', () => {
    expect(() => validarPeriodoEstatisticas({ periodo: 'toString' }, agora)).toThrow();
    expect(() => validarPeriodoEstatisticas({ periodo: ['30d', '90d'] }, agora)).toThrow();
  });
});