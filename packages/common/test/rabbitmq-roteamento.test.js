// SCRUM-49: publisher confirms não garantem que uma mensagem tem fila destinatária.
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

const amqpFalso = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock('amqplib', () => ({ default: amqpFalso }));
const { criarLigacaoRabbit } = await import('../src/rabbitmq.js');

async function preparar(responder) {
  const canal = new EventEmitter();
  canal.publish = vi.fn((_exchange, chave, _buffer, opcoes, confirmar) => {
    responder?.({ canal, chave, opcoes, confirmar });
    return true;
  });
  const ligacao = new EventEmitter();
  ligacao.createConfirmChannel = vi.fn(async () => canal);
  ligacao.close = vi.fn(async () => ligacao.emit('close'));
  amqpFalso.connect.mockResolvedValue(ligacao);
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const rabbit = criarLigacaoRabbit({ url: 'amqp://falso', logger });
  await vi.waitFor(() => expect(rabbit.ligado()).toBe(true));
  return { canal, ligacao, rabbit, logger };
}

const EVENTO = { idUtilizador: 7, data: {} };

describe('SCRUM-49: RabbitMQ não pode perder user.deleted por ausência de binding', () => {
  it('um basic.return prevalece sobre publisher confirm positivo', async () => {
    const { canal, rabbit } = await preparar(({ canal, chave, opcoes, confirmar }) => {
      expect(chave).toBe('user.deleted');
      expect(opcoes.mandatory).toBe(true);
      canal.emit('return', { properties: { messageId: opcoes.messageId } });
      confirmar(null); // O RabbitMQ pode confirmar mesmo uma mensagem devolvida.
    });
    await expect(rabbit.publicar('user.deleted', EVENTO)).rejects.toThrow(/não tem fila destinatária/);
    expect(canal.listenerCount('return')).toBe(0);
    await rabbit.fechar();
  });

  it('um user.deleted com rota e confirm positivo continua a funcionar', async () => {
    const { canal, rabbit } = await preparar(({ confirmar }) => confirmar(null));
    const resultado = await rabbit.publicar('user.deleted', EVENTO);
    expect(resultado.type).toBe('user.deleted');
    expect(canal.publish.mock.calls[0][3]).toMatchObject({ mandatory: true, persistent: true });
    expect(canal.listenerCount('return')).toBe(0);
    await rabbit.fechar();
  });

  it('mensagens comuns não ativam a exigência de rota', async () => {
    const { canal, rabbit } = await preparar(({ canal, opcoes, confirmar }) => {
      expect(opcoes.mandatory).toBeUndefined();
      canal.emit('return', { properties: { messageId: opcoes.messageId } });
      confirmar(null);
    });
    await expect(rabbit.publicar('wardrobe.piece.changed', EVENTO)).resolves.toMatchObject({ idUtilizador: 7 });
    expect(canal.listenerCount('return')).toBe(0);
    await rabbit.fechar();
  });

  it('return de outra publicação não invalida a atual', async () => {
    const { rabbit } = await preparar(({ canal, confirmar }) => {
      canal.emit('return', { properties: { messageId: 'outro-id' } });
      confirmar(null);
    });
    await expect(rabbit.publicar('user.deleted', EVENTO)).resolves.toMatchObject({ type: 'user.deleted' });
    await rabbit.fechar();
  });

  it('um canal que fecha antes do confirm impede declarar sucesso', async () => {
    const { canal, rabbit } = await preparar(({ canal }) => canal.emit('close'));
    await expect(rabbit.publicar('user.deleted', EVENTO)).rejects.toThrow(/Canal RabbitMQ fechado/);
    expect(canal.listenerCount('return')).toBe(0);
    await rabbit.fechar();
  });

  it('erro síncrono em publish é propagado e liberta os listeners', async () => {
    const { canal, rabbit } = await preparar(() => { throw new Error('Canal inválido'); });
    await expect(rabbit.publicar('user.deleted', EVENTO)).rejects.toThrow('Canal inválido');
    expect(canal.listenerCount('return')).toBe(0);
    await rabbit.fechar();
  });

  it('publicarSemFalhar reporta null quando user.deleted não tem destino', async () => {
    const { rabbit, logger } = await preparar(({ canal, opcoes, confirmar }) => {
      canal.emit('return', { properties: { messageId: opcoes.messageId } });
      confirmar(null);
    });
    await expect(rabbit.publicarSemFalhar('user.deleted', EVENTO)).resolves.toBeNull();
    expect(logger.error).toHaveBeenCalledOnce();
    await rabbit.fechar();
  });
});
