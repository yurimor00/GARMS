// Testes do registo de uso na Wardrobe PAPI (SCRUM-33 / HIS-01): regras e rotas, com uma Wardrobe SAPI
// e um RabbitMQ falsos.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { hojeUtc, validarRegistoUsoCriar } from '../src/rotas/registosUso.js';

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