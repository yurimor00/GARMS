// Testes do cliente da API (SCRUM-110): token, 401 → repetir uma vez, formato Erro, X-Total-Count.
import { describe, expect, it, vi } from 'vitest';
import { ErroApi, criarCliente, montarUrl } from '../src/api/cliente.js';

function resposta(estado, corpo, cabecalhos = {}) {
  return new Response(corpo === undefined ? null : JSON.stringify(corpo), {
    status: estado,
    headers: { 'Content-Type': 'application/json', ...cabecalhos },
  });
}

function montar(respostas, tokens = ['token-1', 'token-2']) {
  const fila = [...respostas];
  const fetchFn = vi.fn(async () => {
    const r = fila.shift();
    if (r instanceof Error) throw r;
    return r;
  });
  const filaTokens = [...tokens];
  const obterToken = vi.fn(async () => filaTokens.shift() ?? 'token-x');
  const aoPerderSessao = vi.fn();
  const pedir = criarCliente({ obterToken, aoPerderSessao, fetchFn });
  return { pedir, fetchFn, obterToken, aoPerderSessao };
}

describe('cliente da API', () => {
  it('envia o access token em Authorization: Bearer e o caminho com /api/v1', async () => {
    const { pedir, fetchFn } = montar([resposta(200, { idUtilizador: 7 })]);
    expect(await pedir('GET', '/me')).toEqual({ idUtilizador: 7 });
    const [url, opcoes] = fetchFn.mock.calls[0];
    expect(url).toBe('/api/v1/me');
    expect(opcoes.method).toBe('GET');
    expect(opcoes.headers.Authorization).toBe('Bearer token-1');
  });

  it('listas: junta o total do X-Total-Count ({ items, total })', async () => {
    const { pedir } = montar([resposta(200, { items: [{ idPeca: 1 }] }, { 'X-Total-Count': '37' })]);
    expect(await pedir('GET', '/pieces', { query: { page: 2, size: 24 } })).toEqual({ items: [{ idPeca: 1 }], total: 37 });
  });

  it('401: pede um token novo e repete o pedido UMA vez', async () => {
    const { pedir, fetchFn, obterToken, aoPerderSessao } = montar([
      resposta(401, { codigo: 'NAO_AUTENTICADO', mensagem: 'x' }),
      resposta(200, { ok: true }),
    ]);
    expect(await pedir('GET', '/me')).toEqual({ ok: true });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(obterToken.mock.calls.map(([o]) => o.forcarRenovacao)).toEqual([false, true]);
    expect(fetchFn.mock.calls[1][1].headers.Authorization).toBe('Bearer token-2');
    expect(aoPerderSessao).not.toHaveBeenCalled();
  });

  it('401 duas vezes: a sessão acabou → volta ao login e lança o erro', async () => {
    const erro401 = () => resposta(401, { codigo: 'NAO_AUTENTICADO', mensagem: 'Sessão inválida ou expirada.' });
    const { pedir, fetchFn, aoPerderSessao } = montar([erro401(), erro401()]);
    const erro = await pedir('GET', '/me').catch((e) => e);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(aoPerderSessao).toHaveBeenCalledOnce();
    expect(erro).toBeInstanceOf(ErroApi);
    expect(erro.estado).toBe(401);
  });

    it('401 REAUTENTICACAO_NECESSARIA (DELETE /me, SCRUM-99): não repete nem volta ao login, lança logo o erro', async () => {
    const { pedir, fetchFn, aoPerderSessao } = montar([
      resposta(401, { codigo: 'REAUTENTICACAO_NECESSARIA', mensagem: 'Volte a iniciar sessão para confirmar a eliminação da conta.' }),
    ]);
    const erro = await pedir('DELETE', '/me').catch((e) => e);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(aoPerderSessao).not.toHaveBeenCalled();
    expect(erro).toMatchObject({ estado: 401, codigo: 'REAUTENTICACAO_NECESSARIA' });
  });

  it('converte o formato Erro (com campos nos 422)', async () => {
    const campos = [{ campo: 'nome', erro: 'máximo 45 caracteres' }];
    const { pedir } = montar([resposta(422, { codigo: 'VALIDACAO', mensagem: 'Há campos inválidos.', campos })]);
    const erro = await pedir('PATCH', '/me', { corpo: { nome: 'x' } }).catch((e) => e);
    expect(erro).toMatchObject({ estado: 422, codigo: 'VALIDACAO', message: 'Há campos inválidos.', campos });
    expect(erro.erroDoCampo('nome')).toBe('máximo 45 caracteres');
    expect(erro.erroDoCampo('email')).toBeUndefined();
  });

  it('resposta de erro sem JSON: mensagem genérica', async () => {
    const { pedir } = montar([new Response('Bad Gateway', { status: 502 })]);
    const erro = await pedir('GET', '/me').catch((e) => e);
    expect(erro).toMatchObject({ estado: 502, codigo: 'ERRO_INTERNO' });
    expect(erro.message).toMatch(/erro inesperado/);
  });

  it('sem ligação ao servidor: erro SEM_LIGACAO (estado 0)', async () => {
    const { pedir } = montar([new TypeError('Failed to fetch')]);
    const erro = await pedir('GET', '/me').catch((e) => e);
    expect(erro).toMatchObject({ estado: 0, codigo: 'SEM_LIGACAO' });
  });

  it('corpo JSON com Content-Type; uploads em multipart com o campo «ficheiro»; 204 devolve null', async () => {
    const { pedir, fetchFn } = montar([
      resposta(200, { nome: 'Sara F.' }),
      resposta(201, { foto: 'f' }),
      new Response(null, { status: 204 }),
    ]);
    await pedir('PATCH', '/me', { corpo: { nome: 'Sara F.' } });
    expect(fetchFn.mock.calls[0][1]).toMatchObject({
      body: '{"nome":"Sara F."}',
      headers: { 'Content-Type': 'application/json' },
    });

    await pedir('POST', '/photos', { ficheiro: new Blob(['x'], { type: 'image/png' }) });
    const corpo = fetchFn.mock.calls[1][1].body;
    expect(corpo).toBeInstanceOf(FormData);
    expect(corpo.get('ficheiro')).toBeTruthy();
    // O browser põe o Content-Type multipart com o boundary: não se pode definir à mão
    expect(fetchFn.mock.calls[1][1].headers['Content-Type']).toBeUndefined();

    expect(await pedir('DELETE', '/pieces/42')).toBeNull();
  });

  it('montarUrl ignora filtros vazios e repete listas', () => {
    expect(montarUrl('/api/v1', '/pieces', { q: 'casaco', idCategoria: '', estacao: undefined, favorita: false, x: ['a', 'b'] }))
      .toBe('/api/v1/pieces?q=casaco&favorita=false&x=a&x=b');
    expect(montarUrl('/api/v1', '/me')).toBe('/api/v1/me');
  });
});
