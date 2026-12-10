// SCRUM-124: rotas /me da Account PAPI pela app inteira (supertest), com uma User SAPI falsa em memória.
// O utilizador vem sempre do X-User-Id (regra 3), nunca do corpo do pedido.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { preferenciasPorOmissao, userSapiFalsa, utilizador } from './utils.js';

const logger = criarLogger({ servico: 'account-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';
const ESTILO = { estilos: ['casual', 'boho'], priorizarFavorito: true, evitarRepeticao: false, aprenderComUso: true };

/** App com a Sara (id 7) na User SAPI falsa. `idUtilizador` = valor do X-User-Id (null = não enviar). */
function montar({
  userSapi = userSapiFalsa([utilizador(7, 'auth0|sara')]),
  idUtilizador = '7',
  eventos = { publicarSemFalhar: vi.fn(async () => ({ eventId: 'e1' })) },
} = {}) {
  const app = criarApp({ logger, chaveInterna: CHAVE, userSapi, eventos });
  const pedir = (metodo, caminho) => {
    const r = request(app)[metodo](`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE);
    return idUtilizador === null ? r : r.set('X-User-Id', idUtilizador);
  };
  return { userSapi, eventos, pedir, app };
}

/** User SAPI cujos métodos falham todos com 503 (como o cliente real quando ela não responde). */
function userSapiEmBaixo() {
  const falha = async () => {
    throw servicoIndisponivel();
  };
  return { alterar: falha, obterPreferencias: falha, substituirEstilos: falha, alterarPreferencias: falha };
}

describe('X-User-Id (regra 3)', () => {
  it('422 sem X-User-Id ou com um valor que não é um inteiro ≥ 1, sem chamar a User SAPI', async () => {
    for (const idUtilizador of [null, 'abc', '0', '7.5']) {
      const { pedir, userSapi } = montar({ idUtilizador });
      const res = await pedir('get', '/me/preferences');
      expect(res.status, String(idUtilizador)).toBe(422);
      expect(res.body.campos).toEqual([{ campo: 'X-User-Id', erro: 'tem de ser um inteiro maior ou igual a 1' }]);
      expect(userSapi.chamadas).toEqual([]);
    }
  });

  it('as rotas /accounts continuam sem precisar de X-User-Id', async () => {
    const res = await montar({ idUtilizador: null }).pedir('get', '/accounts/7');
    expect(res.status).toBe(200);
  });

  it('401 sem a chave interna (regra 1)', async () => {
    const res = await request(montar().app).get('/api/v1/me/preferences').set('X-User-Id', '7');
    expect(res.status).toBe(401);
  });
});

describe('PATCH /me (PER-01)', () => {
  it('200 com a Conta atualizada (sem authSub); nome sem espaços nas pontas e só o nome segue', async () => {
    const { pedir, userSapi } = montar();
    const res = await pedir('patch', '/me').send({ nome: '  Sara F. ', email: 'outro@x.pt', idUtilizador: 99 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ idUtilizador: 7, nome: 'Sara F.', fotoPerfilUrl: null });
    expect(res.body).not.toHaveProperty('authSub');
    expect(userSapi.chamadas).toEqual([['alterar', 7, { nome: 'Sara F.' }]]);
  });

  it('422 com nome em falta, vazio, que não é texto ou com mais de 45 caracteres', async () => {
    const { pedir, userSapi } = montar();
    for (const corpo of [{}, { nome: '  ' }, { nome: 5 }, { nome: 'a'.repeat(46) }]) {
      const res = await pedir('patch', '/me').send(corpo);
      expect(res.status, JSON.stringify(corpo)).toBe(422);
      expect(res.body.campos.map((c) => c.campo)).toEqual(['nome']);
    }
    expect(userSapi.chamadas).toEqual([]);
  });

  it('404 NAO_ENCONTRADO se a conta já não existir', async () => {
    const res = await montar({ idUtilizador: '999' }).pedir('patch', '/me').send({ nome: 'X' });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ codigo: 'NAO_ENCONTRADO', mensagem: 'Recurso não encontrado.' });
  });

  it('503 se a User SAPI estiver em baixo', async () => {
    const res = await montar({ userSapi: userSapiEmBaixo() }).pedir('patch', '/me').send({ nome: 'X' });
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('SERVICO_INDISPONIVEL');
  });
});

describe('GET /me/preferences (PER-04)', () => {
  it('200 com as PreferenciasUtilizador do utilizador do X-User-Id', async () => {
    const { pedir, userSapi } = montar();
    const res = await pedir('get', '/me/preferences');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(preferenciasPorOmissao());
    expect(userSapi.chamadas).toEqual([['obterPreferencias', 7]]);
  });

  it('404 se a conta já não existir', async () => {
    expect((await montar({ idUtilizador: '999' }).pedir('get', '/me/preferences')).status).toBe(404);
  });

  it('503 se a User SAPI estiver em baixo', async () => {
    expect((await montar({ userSapi: userSapiEmBaixo() }).pedir('get', '/me/preferences')).status).toBe(503);
  });
});

describe('PUT /me/preferences (PER-05)', () => {
  it('200 com as PreferenciasEstilo; ficam guardadas e campos a mais são ignorados', async () => {
    const { pedir, userSapi } = montar();
    const res = await pedir('put', '/me/preferences').send({ ...ESTILO, notificacoesAtivas: true });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(ESTILO);
    expect(userSapi.chamadas).toEqual([['substituirEstilos', 7, ESTILO]]);
    expect((await pedir('get', '/me/preferences')).body).toMatchObject({ ...ESTILO, notificacoesAtivas: false });
  });

  it('aceita lista vazia e exatamente 3 estilos', async () => {
    const { pedir } = montar();
    expect((await pedir('put', '/me/preferences').send({ ...ESTILO, estilos: [] })).status).toBe(200);
    const tres = { ...ESTILO, estilos: ['casual', 'boho', 'classico'] };
    expect((await pedir('put', '/me/preferences').send(tres)).status).toBe(200);
  });

  it('422 com mais de 3 estilos (regra de negócio), repetidos, desconhecidos ou que não são lista', async () => {
    const { pedir, userSapi } = montar();
    const casos = [['casual', 'boho', 'classico', 'elegante'], ['casual', 'casual'], ['gotico'], 'casual', null];
    for (const estilos of casos) {
      const res = await pedir('put', '/me/preferences').send({ ...ESTILO, estilos });
      expect(res.status, JSON.stringify(estilos)).toBe(422);
      expect(res.body.campos.map((c) => c.campo)).toEqual(['estilos']);
    }
    expect(userSapi.chamadas).toEqual([]);
  });

  it('422 com TODOS os campos inválidos de uma vez', async () => {
    const res = await montar().pedir('put', '/me/preferences').send({ estilos: ['x'], evitarRepeticao: 'sim' });
    expect(res.status).toBe(422);
    expect(res.body.campos.map((c) => c.campo).sort()).toEqual(
      ['aprenderComUso', 'estilos', 'evitarRepeticao', 'priorizarFavorito'].sort(),
    );
  });

  it('404 se a conta já não existir', async () => {
    expect((await montar({ idUtilizador: '999' }).pedir('put', '/me/preferences').send(ESTILO)).status).toBe(404);
  });

  it('503 se a User SAPI estiver em baixo', async () => {
    const res = await montar({ userSapi: userSapiEmBaixo() }).pedir('put', '/me/preferences').send(ESTILO);
    expect(res.status).toBe(503);
  });
});

describe('PUT /me/preferences: evento user.preferences.updated (SCRUM-124, regra 5)', () => {
  it('publica o evento com o idUtilizador e as preferências guardadas', async () => {
    const { pedir, eventos } = montar();
    await pedir('put', '/me/preferences').send(ESTILO);
    expect(eventos.publicarSemFalhar).toHaveBeenCalledOnce();
    expect(eventos.publicarSemFalhar).toHaveBeenCalledWith('user.preferences.updated', { idUtilizador: 7, data: ESTILO });
  });

  it('se o RabbitMQ falhar (publicarSemFalhar devolve null), as preferências ficam guardadas e responde 200', async () => {
    const eventos = { publicarSemFalhar: vi.fn(async () => null) };
    const { pedir } = montar({ eventos });
    expect((await pedir('put', '/me/preferences').send(ESTILO)).status).toBe(200);
    expect((await pedir('get', '/me/preferences')).body).toMatchObject(ESTILO);
  });

  it('não publica nada se o pedido for inválido, se a conta não existir ou se a User SAPI falhar', async () => {
    for (const opcoes of [{}, { idUtilizador: '999' }, { userSapi: userSapiEmBaixo() }]) {
      const { pedir, eventos } = montar(opcoes);
      const corpo = Object.keys(opcoes).length ? ESTILO : { estilos: 'x' };
      await pedir('put', '/me/preferences').send(corpo);
      expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
    }
  });
});

describe('PUT /me/notifications (PER-06)', () => {
  it('200 com { notificacoesAtivas }; só esse campo segue para a User SAPI e fica guardado', async () => {
    const { pedir, userSapi, eventos } = montar();
    const res = await pedir('put', '/me/notifications').send({ notificacoesAtivas: true, cidade: 'Lisboa' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ notificacoesAtivas: true });
    expect(userSapi.chamadas).toEqual([['alterarPreferencias', 7, { notificacoesAtivas: true }]]);
    expect((await pedir('get', '/me/preferences')).body.notificacoesAtivas).toBe(true);
    // As notificações não fazem parte da cópia de preferências do Recommendation Service
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('422 sem notificacoesAtivas ou com um valor que não é booleano', async () => {
    const { pedir, userSapi } = montar();
    for (const corpo of [{}, { notificacoesAtivas: 'sim' }, { notificacoesAtivas: 1 }, { notificacoesAtivas: null }]) {
      const res = await pedir('put', '/me/notifications').send(corpo);
      expect(res.status, JSON.stringify(corpo)).toBe(422);
      expect(res.body.campos.map((c) => c.campo)).toEqual(['notificacoesAtivas']);
    }
    expect(userSapi.chamadas).toEqual([]);
  });

  it('SCRUM-97: as duas preferências são independentes e mantêm-se após nova leitura', async () => {
    const { pedir, userSapi } = montar();
    const ativarLembretes = await pedir('put', '/me/notifications').send({ lembretesEventosAtivos: true });
    expect(ativarLembretes.status).toBe(200);
    expect(ativarLembretes.body).toEqual({ lembretesEventosAtivos: true });
    expect(userSapi.chamadas[0]).toEqual(['alterarPreferencias', 7, { lembretesEventosAtivos: true }]);
    expect((await pedir('get', '/me/preferences')).body).toMatchObject({
      notificacoesAtivas: false,
      lembretesEventosAtivos: true,
    });
    const ativarMeteorologia = await pedir('put', '/me/notifications').send({
      notificacoesAtivas: true,
    });

    expect(ativarMeteorologia.status).toBe(200);
    expect(ativarMeteorologia.body).toEqual({
      notificacoesAtivas: true,
    });

    expect((await pedir('get', '/me/preferences')).body).toMatchObject({
      notificacoesAtivas: true,
      lembretesEventosAtivos: true,
    });
    const alterarAmbas = await pedir('put', '/me/notifications').send({
      notificacoesAtivas: true,
      lembretesEventosAtivos: false,
    });
    expect(alterarAmbas.status).toBe(200);
    expect(alterarAmbas.body).toEqual({ notificacoesAtivas: true, lembretesEventosAtivos: false });
  });

  it('SCRUM-97: recusa lembretesEventosAtivos não booleano sem alterar os dados', async () => {
    const { pedir, userSapi } = montar();
    const resposta = await pedir('put', '/me/notifications').send({ lembretesEventosAtivos: 'sim' });
    expect(resposta.status).toBe(422);
    expect(resposta.body.campos.map(({ campo }) => campo)).toEqual(['lembretesEventosAtivos']);
    expect(userSapi.chamadas).toEqual([]);
  });

  it('404 se a conta já não existir', async () => {
    const res = await montar({ idUtilizador: '999' }).pedir('put', '/me/notifications').send({ notificacoesAtivas: false });
    expect(res.status).toBe(404);
  });

  it('503 se a User SAPI estiver em baixo', async () => {
    const res = await montar({ userSapi: userSapiEmBaixo() })
      .pedir('put', '/me/notifications')
      .send({ notificacoesAtivas: false });
    expect(res.status).toBe(503);
  });
});
