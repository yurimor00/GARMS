// Dependências falsas para os testes: Redis em memória (pode "cair"), Open-Meteo e RabbitMQ.
import { vi } from 'vitest';

/** Redis em memória com os comandos que a Weather SAPI usa. `redis.falhar = true` simula o Redis em baixo. */
export function redisFalso() {
  const valores = new Map();
  const ttls = new Map();
  const conjuntos = new Map(); // sorted sets: chave → Map(membro → pontuação)
  const hashes = new Map(); // hashes: chave → Map(campo → valor)
  const redis = {
    falhar: false,
    valores,
    ttls,
    conjuntos,
    hashes,
  };
  const verificar = () => {
    if (redis.falhar) throw new Error('The client is closed');
  };
  Object.assign(redis, {
    get: vi.fn(async (chave) => (verificar(), valores.get(chave) ?? null)),
    set: vi.fn(async (chave, valor, opcoes) => {
      verificar();
      if (opcoes?.NX && valores.has(chave)) return null;
      valores.set(chave, valor);
      if (opcoes?.EX) ttls.set(chave, opcoes.EX);
      return 'OK';
    }),
    zAdd: vi.fn(async (chave, { score, value }) => {
      verificar();
      if (!conjuntos.has(chave)) conjuntos.set(chave, new Map());
      conjuntos.get(chave).set(value, score);
      return 1;
    }),
    del: vi.fn(async (chave) => (verificar(), valores.delete(chave) ? 1 : 0)),
    // Com NX só põe prazo se não houver; com GT só o aumenta (sem prazo conta como infinito, como no Redis)
    expire: vi.fn(async (chave, segundos, modo) => {
      verificar();
      const atual = ttls.get(chave);
      if (modo === 'NX' && atual !== undefined) return 0;
      if (modo === 'GT' && (atual === undefined || segundos <= atual)) return 0;
      ttls.set(chave, segundos);
      return 1;
    }),
    hSet: vi.fn(async (chave, campo, valor) => {
      verificar();
      if (!hashes.has(chave)) hashes.set(chave, new Map());
      hashes.get(chave).set(campo, valor);
      return 1;
    }),
    hDel: vi.fn(async (chave, campo) => {
      verificar();
      const hash = hashes.get(chave);
      const apagou = hash?.delete(campo) ? 1 : 0;
      if (hash && hash.size === 0) hashes.delete(chave);
      return apagou;
    }),
    hGetAll: vi.fn(async (chave) => (verificar(), Object.fromEntries(hashes.get(chave) ?? new Map()))),
    zRemRangeByScore: vi.fn(async (chave, _min, max) => {
      verificar();
      const conjunto = conjuntos.get(chave) ?? new Map();
      for (const [membro, pontuacao] of conjunto) if (pontuacao <= max) conjunto.delete(membro);
      return 0;
    }),
    zRange: vi.fn(async (chave) => {
      verificar();
      return [...(conjuntos.get(chave) ?? new Map()).entries()].sort((a, b) => a[1] - b[1]).map(([m]) => m);
    }),
  });
  return redis;
}

export const PREVISAO = Object.freeze({
  temperatura: 17.5,
  estado: 'chuva',
  min: 14,
  max: 19,
  chuva: 70,
  atualizadoEm: '2026-12-06T08:00:00.000Z',
});

/** Open-Meteo falso: devolve PREVISAO (ou o que o teste mandar) e conta as chamadas. */
export function openMeteoFalso(previsao = PREVISAO) {
  return {
    previsao: vi.fn(async () => ({ ...previsao })),
    procurarCidades: vi.fn(async () => [{ cidade: 'Ponta Delgada', pais: 'Portugal', latitude: 37.7412, longitude: -25.6756 }]),
  };
}

export function eventosFalsos() {
  return { publicar: vi.fn(async (tipo, evento) => ({ type: tipo, ...evento })) };
}
