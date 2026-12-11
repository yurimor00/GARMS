import { describe, expect, it, vi } from 'vitest';
import { ErroApi } from '@garms/common';
import { criarClienteUserSapi } from '../src/userSapi.js';
import { criarServicoContas } from '../src/contas.js';

const DADOS = { authSub: 'auth0|teste-bloqueado', nome: 'Teste', email: 'teste@exemplo.pt' };
const URL = 'http://user-sapi:3001/api/v1';

function clienteCom(estado, corpo) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(corpo), {
    status: estado, headers: { 'Content-Type': 'application/json' },
  }));
  return { cliente: criarClienteUserSapi({ url: URL, chaveInterna: 'teste-interno', fetch }), fetch };
}

describe('SCRUM-49 Passo 220: distinguir identidade em eliminacao de email duplicado', () => {
  it('User SAPI 409 CONTA_EM_ELIMINACAO propaga codigo distinto; nao retorna null', async () => {
    const { cliente } = clienteCom(409, { codigo: 'CONTA_EM_ELIMINACAO', mensagem: 'A conta esta em eliminacao.' });
    await expect(cliente.criar(DADOS)).rejects.toMatchObject({
      estado: 409, codigo: 'CONTA_EM_ELIMINACAO',
    });
  });

  it('User SAPI 409 EMAIL_JA_REGISTADO continua a devolver null (compatibilidade)', async () => {
    const { cliente } = clienteCom(409, { codigo: 'EMAIL_JA_REGISTADO', mensagem: 'Email ja registado.' });
    await expect(cliente.criar(DADOS)).resolves.toBeNull();
  });

  it('Account PAPI nao transforma um bloqueio de eliminacao em conflito de email', async () => {
    const { cliente } = clienteCom(409, { codigo: 'CONTA_EM_ELIMINACAO', mensagem: 'Em eliminacao.' });
    const procurarPorAuthSub = vi.fn(async () => null);
    const contas = criarServicoContas({ procurarPorAuthSub, criar: cliente.criar });
    await expect(contas.resolverConta(DADOS)).rejects.toMatchObject({
      estado: 409, codigo: 'CONTA_EM_ELIMINACAO',
    });
    expect(procurarPorAuthSub).toHaveBeenCalledOnce();
  });

  it('excecoes desconhecidas da User SAPI nao sao mascaradas pelo resolverConta', async () => {
    const erro = new ErroApi(503, 'SERVICO_INDISPONIVEL', 'Falha de comunicacao.');
    const contas = criarServicoContas({
      procurarPorAuthSub: vi.fn(async () => null),
      criar: vi.fn(async () => { throw erro; }),
    });
    await expect(contas.resolverConta(DADOS)).rejects.toBe(erro);
  });
});
