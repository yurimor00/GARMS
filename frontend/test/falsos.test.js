// Testes dos dados falsos (SCRUM-110): têm de se comportar como o contrato da EAPI.
import { describe, expect, it } from 'vitest';
import { cenarioDoUrl, criarApiFalsa } from '../src/api/falsos/index.js';

const novaApi = (opcoes = {}) => criarApiFalsa({ atrasoMs: 0, ...opcoes });

describe('dados falsos', () => {
  it('WDB-01: lista paginada com total e só os campos de PecaResumo', async () => {
    const api = novaApi();
    const pagina = await api.pecas.listar({ page: 1, size: 4 });
    expect(pagina.items).toHaveLength(4);
    expect(pagina.total).toBe(24);
    expect(Object.keys(pagina.items[0]).sort()).toEqual(
      ['categoria', 'corCodigo', 'corNome', 'estacao', 'favorita', 'idPeca', 'miniaturaUrl', 'nome'].sort(),
    );
    expect((await api.pecas.listar({ page: 5, size: 5 })).items).toHaveLength(4); // última página incompleta
  });

  it('WDB-01: filtros por texto, categoria, estação e favorita', async () => {
    const api = novaApi();
    expect((await api.pecas.listar({ q: 'CASACO' })).items.map((p) => p.idPeca)).toEqual([42]);
    expect((await api.pecas.listar({ idCategoria: 5 })).total).toBe(4);
    expect((await api.pecas.listar({ estacao: 'verao' })).items.every((p) => p.estacao.includes('verao'))).toBe(true);
    expect((await api.pecas.listar({ favorita: true })).total).toBe(2);
  });

  it('WDB-03/06: peça inexistente ou eliminada dá 404; a eliminada continua nos conjuntos', async () => {
    const api = novaApi();
    await expect(api.pecas.obter(999)).rejects.toMatchObject({ estado: 404, codigo: 'NAO_ENCONTRADO' });
    await api.pecas.eliminar(43);
    await expect(api.pecas.obter(43)).rejects.toMatchObject({ estado: 404 });
    const conjunto = await api.conjuntos.obter(9);
    expect(conjunto.pecas.find((p) => p.idPeca === 43).eliminada).toBe(true);
  });

  it('ADD-01 + ADD-02: carregar a foto e criar a peça; 415, 413 e 422 com campos', async () => {
    const api = novaApi();
    await expect(api.fotos.carregar(new Blob(['x'], { type: 'image/gif' }))).rejects.toMatchObject({ estado: 415 });
    await expect(api.fotos.carregar({ type: 'image/jpeg', size: 6 * 1024 * 1024 })).rejects.toMatchObject({ estado: 413 });

    const { foto } = await api.fotos.carregar(new Blob(['x'], { type: 'image/jpeg' }));
    const invalida = await api.pecas.criar({ foto }).catch((e) => e);
    expect(invalida.estado).toBe(422);
    expect(invalida.campos.map((c) => c.campo)).toEqual(['nome', 'idCategoria', 'estacao', 'corNome', 'corCodigo']);

    const criada = await api.pecas.criar({
      foto, nome: 'Gorro', idCategoria: 3, estacao: ['inverno'], corNome: 'vermelho', corCodigo: '#c2412d',
    });
    expect(criada.estadoFoto).toBe('pendente');
    expect((await api.pecas.obter(criada.idPeca)).nome).toBe('Gorro');
    await expect(api.pecas.criar({ foto: 'nao/existe.jpg', nome: 'x', idCategoria: 1, estacao: ['verao'], corNome: 'a', corCodigo: '#000' }))
      .rejects.toMatchObject({ estado: 404, codigo: 'FOTO_INVALIDA' });
  });

  it('OTF-03: um conjunto precisa de pelo menos 2 peças', async () => {
    const api = novaApi();
    const erro = await api.conjuntos.criar({ nome: 'Só uma', pecas: [42] }).catch((e) => e);
    expect(erro).toMatchObject({ estado: 422, campos: [{ campo: 'pecas', erro: 'escolhe pelo menos 2 peças' }] });
    const { idConjunto } = await api.conjuntos.criar({ nome: 'Novo', pecas: [42, 45] });
    expect((await api.conjuntos.obter(idConjunto)).pecas).toHaveLength(2);
  });

  it('SUG-01/02/08: sugestão do dia, trocar e aceitar', async () => {
    const api = novaApi();
    const hoje = await api.hoje.obter();
    expect(hoje.meteorologia.temperatura).toBe(17.5);
    expect(hoje.sugestao.motivos.length).toBeGreaterThan(0);
    const outra = await api.hoje.trocar();
    expect(outra.idSugestao).not.toBe(hoje.sugestao.idSugestao);
    expect(await api.hoje.aceitar(outra.idSugestao)).toHaveProperty('idRegistoUso');
  });

  it('cenários: vazio, erro e sem-meteo', async () => {
    expect((await novaApi({ cenario: 'vazio' }).pecas.listar()).total).toBe(0);
    expect((await novaApi({ cenario: 'vazio' }).hoje.obter()).sugestao).toBeNull();
    await expect(novaApi({ cenario: 'vazio' }).hoje.trocar()).rejects.toMatchObject({ estado: 409, codigo: 'SEM_ALTERNATIVAS' });
    await expect(novaApi({ cenario: 'erro' }).catalogo.obter()).rejects.toMatchObject({ estado: 503 });
    const semMeteo = novaApi({ cenario: 'sem-meteo' });
    expect((await semMeteo.hoje.obter()).meteorologia).toBeNull();
    await expect(semMeteo.hoje.tentarMeteorologia()).rejects.toMatchObject({ codigo: 'METEO_INDISPONIVEL' });
    expect(cenarioDoUrl('?cenario=vazio')).toBe('vazio');
    expect(cenarioDoUrl('?cenario=inventado')).toBeNull();
  });

  it('as respostas são cópias: alterar o que a página recebe não muda os «dados do servidor»', async () => {
    const api = novaApi();
    const peca = await api.pecas.obter(42);
    peca.nome = 'mudado na página';
    expect((await api.pecas.obter(42)).nome).toBe('Casaco impermeável');
  });

  it('PER-01/05/06 e SUG-05: validações da conta e das preferências', async () => {
    const api = novaApi({ nome: 'Rui Costa' });
    expect((await api.conta.obter()).nome).toBe('Rui Costa');
    await expect(api.conta.alterarNome('x'.repeat(46))).rejects.toMatchObject({ estado: 422 });
    await expect(api.conta.guardarPreferencias({ estilos: ['casual', 'boho', 'elegante', 'classico'] }))
      .rejects.toMatchObject({ estado: 422 });
    expect(await api.conta.guardarNotificacoes(false)).toEqual({ notificacoesAtivas: false });
    expect(await api.conta.guardarNotificacoes({ lembretesEventosAtivos: true })).toEqual({ lembretesEventosAtivos: true });
    expect(await api.conta.obterPreferencias()).toMatchObject({ notificacoesAtivas: false, lembretesEventosAtivos: true });
    // Só cidades com alertas (SCRUM-103): coordenadas obrigatórias, grava a cidade com alertas mais próxima
    await expect(api.conta.guardarLocalizacao({ localizacaoAtiva: false, cidade: 'Angra' })).rejects.toMatchObject({
      estado: 422,
    });
    expect(await api.conta.guardarLocalizacao({ localizacaoAtiva: true, latitude: 37.75, longitude: -25.66 })).toEqual({
      localizacaoAtiva: true, cidade: 'Ponta Delgada',
    });
    await expect(api.conta.guardarLocalizacao({ localizacaoAtiva: true, latitude: 38.72, longitude: -9.14 }))
      .rejects.toMatchObject({ estado: 422, campos: [{ campo: 'latitude', erro: 'fora das zonas com alertas' }] });
    expect((await api.conta.obterPreferencias()).favoritos).toEqual({ pecas: 2, conjuntos: 1 });
  });
});
