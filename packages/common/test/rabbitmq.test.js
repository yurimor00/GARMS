import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { comCorrelationId } from '../src/contexto.js';
import { criarLoggerEmMemoria, criarLoggerSilencioso } from './utils.js';

// amqplib falso: cada connect() devolve uma ligação que se pode "deitar abaixo" nos testes
const amqpFalso = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock('amqplib', () => ({ default: amqpFalso }));

const { criarLigacaoRabbit, criarEnvelope } = await import('../src/rabbitmq.js');

function ligacaoFalsa() {
  const ligacao = new EventEmitter();
  ligacao.close = vi.fn(async () => ligacao.emit('close'));
  return ligacao;
}

const opcoes = { url: 'amqp://teste', logger: criarLoggerSilencioso(), nomeLigacao: 'teste' };

describe('criarLigacaoRabbit', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    amqpFalso.connect.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('liga no arranque e verificar() passa', async () => {
    amqpFalso.connect.mockResolvedValue(ligacaoFalsa());
    const rabbit = criarLigacaoRabbit(opcoes);
    await vi.waitFor(() => expect(rabbit.ligado()).toBe(true));
    await expect(rabbit.verificar()).resolves.toBeUndefined();
    expect(amqpFalso.connect).toHaveBeenCalledWith('amqp://teste', { clientProperties: { connection_name: 'teste' } });
    await rabbit.fechar();
  });

  it('se o broker não estiver disponível, verificar() falha e volta a tentar com espera crescente', async () => {
    amqpFalso.connect.mockRejectedValueOnce(new Error('ECONNREFUSED')).mockRejectedValueOnce(new Error('ECONNREFUSED'));
    amqpFalso.connect.mockResolvedValue(ligacaoFalsa());
    const rabbit = criarLigacaoRabbit(opcoes);

    await vi.waitFor(() => expect(amqpFalso.connect).toHaveBeenCalledTimes(1));
    await expect(rabbit.verificar()).rejects.toThrow(/sem ligação/);

    await vi.advanceTimersByTimeAsync(1000); // 1.ª nova tentativa ao fim de 1 s
    expect(amqpFalso.connect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1999); // a 2.ª espera é de 2 s
    expect(amqpFalso.connect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(amqpFalso.connect).toHaveBeenCalledTimes(3);
    await vi.waitFor(() => expect(rabbit.ligado()).toBe(true));
    await rabbit.fechar();
  });

  it('se a ligação cair, volta a ligar sozinho', async () => {
    const primeira = ligacaoFalsa();
    amqpFalso.connect.mockResolvedValueOnce(primeira).mockResolvedValue(ligacaoFalsa());
    const rabbit = criarLigacaoRabbit(opcoes);
    await vi.waitFor(() => expect(rabbit.ligado()).toBe(true));

    primeira.emit('error', new Error('heartbeat timeout'));
    primeira.emit('close');
    expect(rabbit.ligado()).toBe(false);

    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(rabbit.ligado()).toBe(true));
    expect(amqpFalso.connect).toHaveBeenCalledTimes(2);
    await rabbit.fechar();
  });

  it('fechar() fecha a ligação e não volta a ligar', async () => {
    const ligacao = ligacaoFalsa();
    amqpFalso.connect.mockResolvedValue(ligacao);
    const rabbit = criarLigacaoRabbit(opcoes);
    await vi.waitFor(() => expect(rabbit.ligado()).toBe(true));

    await rabbit.fechar();
    expect(ligacao.close).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60000);
    expect(amqpFalso.connect).toHaveBeenCalledTimes(1);
  });
});

describe('criarEnvelope', () => {
  it('formato da folha de endpoints, com o correlationId do pedido em curso', () => {
    const envelope = comCorrelationId('pedido-123', () =>
      criarEnvelope('wardrobe.piece.changed', { idUtilizador: 7, data: { acao: 'criada' } }),
    );
    expect(envelope).toEqual({
      eventId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      type: 'wardrobe.piece.changed',
      version: 1,
      occurredAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
      correlationId: 'pedido-123',
      idUtilizador: 7,
      data: { acao: 'criada' },
    });
  });

  it('fora de um pedido o correlationId é null; cada envelope tem o seu eventId', () => {
    const a = criarEnvelope('x.y', { idUtilizador: 1, data: {}, version: 2 });
    const b = criarEnvelope('x.y', { idUtilizador: 1, data: {} });
    expect(a.correlationId).toBeNull();
    expect(a.version).toBe(2);
    expect(a.eventId).not.toBe(b.eventId);
  });
});

describe('publicar eventos', () => {
  /** Canal com publisher confirms falso: `confirmar` decide o que o broker responde a cada publish. */
  function canalFalso(confirmar = (cb) => cb(null)) {
    const canal = new EventEmitter();
    canal.publish = vi.fn((_exchange, _chave, _conteudo, _opcoes, cb) => {
      confirmar(cb);
      return true;
    });
    return canal;
  }

  function ligacaoComCanal(canais) {
    const ligacao = ligacaoFalsa();
    const fila = [...canais];
    ligacao.createConfirmChannel = vi.fn(async () => fila.shift());
    return ligacao;
  }

  async function ligado(ligacao, logger = criarLoggerSilencioso()) {
    amqpFalso.connect.mockResolvedValue(ligacao);
    const rabbit = criarLigacaoRabbit({ ...opcoes, logger });
    await vi.waitFor(() => expect(rabbit.ligado()).toBe(true));
    return rabbit;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    amqpFalso.connect.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('publica no dw.events com a routing key = type, persistente, e devolve o envelope', async () => {
    const canal = canalFalso();
    const rabbit = await ligado(ligacaoComCanal([canal]));

    const envelope = await comCorrelationId('pedido-9', () =>
      rabbit.publicar('wardrobe.piece.changed', { idUtilizador: 7, data: { acao: 'criada' } }),
    );

    expect(canal.publish).toHaveBeenCalledTimes(1);
    const [exchange, chave, conteudo, opcoesPublicar] = canal.publish.mock.calls[0];
    expect(exchange).toBe('dw.events');
    expect(chave).toBe('wardrobe.piece.changed');
    expect(JSON.parse(conteudo.toString())).toEqual(envelope);
    expect(opcoesPublicar).toMatchObject({
      persistent: true,
      contentType: 'application/json',
      messageId: envelope.eventId,
      type: 'wardrobe.piece.changed',
      correlationId: 'pedido-9',
    });
    expect(envelope.correlationId).toBe('pedido-9');
    await rabbit.fechar();
  });

  it('o canal é aberto só no primeiro evento e reutilizado', async () => {
    const ligacao = ligacaoComCanal([canalFalso()]);
    const rabbit = await ligado(ligacao);
    expect(ligacao.createConfirmChannel).not.toHaveBeenCalled();

    await rabbit.publicar('a.b', { idUtilizador: 1, data: {} });
    await rabbit.publicar('a.b', { idUtilizador: 1, data: {} });
    expect(ligacao.createConfirmChannel).toHaveBeenCalledTimes(1);
    await rabbit.fechar();
  });

  it('se o canal fechar, o próximo evento abre outro', async () => {
    const primeiro = canalFalso();
    const segundo = canalFalso();
    const ligacao = ligacaoComCanal([primeiro, segundo]);
    const rabbit = await ligado(ligacao);

    await rabbit.publicar('a.b', { idUtilizador: 1, data: {} });
    primeiro.emit('close');
    await rabbit.publicar('a.b', { idUtilizador: 1, data: {} });
    expect(ligacao.createConfirmChannel).toHaveBeenCalledTimes(2);
    expect(segundo.publish).toHaveBeenCalledTimes(1);
    await rabbit.fechar();
  });

  it('sem ligação: publicar lança', async () => {
    amqpFalso.connect.mockRejectedValue(new Error('ECONNREFUSED'));
    const rabbit = criarLigacaoRabbit(opcoes);
    await vi.waitFor(() => expect(amqpFalso.connect).toHaveBeenCalled());
    await expect(rabbit.publicar('a.b', { idUtilizador: 1, data: {} })).rejects.toThrow(/sem ligação/);
    await rabbit.fechar();
  });

  it('o broker recusa (nack): publicar lança', async () => {
    const rabbit = await ligado(ligacaoComCanal([canalFalso((cb) => cb(new Error('nack')))]));
    await expect(rabbit.publicar('a.b', { idUtilizador: 1, data: {} })).rejects.toThrow('nack');
    await rabbit.fechar();
  });

  it('o broker não confirma em 5 s: publicar lança', async () => {
    const rabbit = await ligado(ligacaoComCanal([canalFalso(() => {})]));
    const promessa = rabbit.publicar('a.b', { idUtilizador: 1, data: {} });
    const verificacao = expect(promessa).rejects.toThrow(/não confirmou/);
    await vi.advanceTimersByTimeAsync(5000);
    await verificacao;
    await rabbit.fechar();
  });

  it('publicarSemFalhar: se falhar, devolve null e regista um error com o eventId e o correlationId', async () => {
    const { logger, linhas } = criarLoggerEmMemoria();
    const rabbit = await ligado(ligacaoComCanal([canalFalso((cb) => cb(new Error('nack')))]), logger);

    const resultado = await comCorrelationId('pedido-1', () =>
      rabbit.publicarSemFalhar('wardrobe.piece.changed', { idUtilizador: 7, data: {} }),
    );

    expect(resultado).toBeNull();
    const erro = linhas.find((l) => l.level === 'error');
    expect(erro).toMatchObject({
      evento: 'wardrobe.piece.changed',
      correlationId: 'pedido-1',
      erro: 'nack',
      msg: 'evento não publicado (a escrita na BD já foi feita)',
    });
    expect(erro.eventId).toMatch(/^[0-9a-f-]{36}$/);
    await rabbit.fechar();
  });

  it('publicarSemFalhar: sem falhas devolve o envelope', async () => {
    const rabbit = await ligado(ligacaoComCanal([canalFalso()]));
    const envelope = await rabbit.publicarSemFalhar('a.b', { idUtilizador: 1, data: { x: 1 } });
    expect(envelope).toMatchObject({ type: 'a.b', idUtilizador: 1, data: { x: 1 } });
    await rabbit.fechar();
  });
});
