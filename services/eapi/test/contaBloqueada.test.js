import { describe, expect, it, vi } from 'vitest';
import { criarClienteAccountPapi } from '../src/accountPapi.js';
import { idUtilizadorDoToken } from '../src/utilizador.js';

const URL = 'http://account-papi:3004/api/v1';
const DADOS = { authSub: 'auth0|teste-bloqueado', nome: 'Teste', email: 'teste@exemplo.pt' };

function clienteCom(estado, corpo) {
  const fetch = vi.fn(async () => new Response(corpo === undefined ? null : JSON.stringify(corpo), {
    status: estado, ...(corpo === undefined ? {} : { headers: { 'Content-Type': 'application/json' } }),
  }));
  return { cliente: criarClienteAccountPapi({ url: URL, chaveInterna: 'teste-interno', fetch }), fetch };
}

describe('SCRUM-49 Passo 220: EAPI recebe erro correto de conta bloqueada', () => {
  it('409 CONTA_EM_ELIMINACAO interno vira 401 NAO_AUTENTICADO publico', async () => {
    const { cliente } = clienteCom(409, { codigo: 'CONTA_EM_ELIMINACAO', mensagem: 'A conta esta em eliminacao.' });
    await expect(cliente.resolverConta(DADOS)).rejects.toMatchObject({
      estado: 401, codigo: 'NAO_AUTENTICADO',
      message: 'A conta já não está ativa. Inicie sessão novamente.',
    });
  });

  it('409 EMAIL_JA_REGISTADO continua a ser 409 com a mensagem fornecida', async () => {
    const { cliente } = clienteCom(409, { codigo: 'EMAIL_JA_REGISTADO', mensagem: 'Email utilizado.' });
    await expect(cliente.resolverConta(DADOS)).rejects.toMatchObject({
      estado: 409, codigo: 'EMAIL_JA_REGISTADO', message: 'Email utilizado.',
    });
  });

  it('409 sem corpo conserva o comportamento anterior de compatibilidade', async () => {
    const { cliente } = clienteCom(409);
    await expect(cliente.resolverConta(DADOS)).rejects.toMatchObject({
      estado: 409, codigo: 'EMAIL_JA_REGISTADO',
    });
  });

  it('200 continua a resolver idUtilizador', async () => {
    const { cliente } = clienteCom(200, { idUtilizador: 7 });
    await expect(cliente.resolverConta(DADOS)).resolves.toBe(7);
  });

  it('resolucao por token recusada nao guarda identidade bloqueada no Redis', async () => {
    const { cliente } = clienteCom(409, { codigo: 'CONTA_EM_ELIMINACAO', mensagem: 'Conta eliminada.' });
    const cache = { obter: vi.fn(async () => null), guardar: vi.fn() };
    await expect(idUtilizadorDoToken({ cache, accountPapi: cliente }, {
      sub: DADOS.authSub,
      'https://garms/email': DADOS.email,
      'https://garms/name': DADOS.nome,
    })).rejects.toMatchObject({ estado: 401, codigo: 'NAO_AUTENTICADO' });
    expect(cache.guardar).not.toHaveBeenCalled();
  });
});
