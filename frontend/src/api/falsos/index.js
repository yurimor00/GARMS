// Modo de dados falsos (VITE_DADOS_FALSOS=true): as MESMAS funções de recursos.js, com os dados em
// memória (perdem-se ao recarregar a página). Servem para fazer as páginas antes de o backend existir.
//
// Imitam o contrato da EAPI: mesmos campos, paginação com total, e os erros principais
// (404 NAO_ENCONTRADO, 422 VALIDACAO com campos, 413/415 nas fotos, 409 no «Trocar»).
//
// Cenários, para ver os estados vazios e de erro (no URL: http://localhost:5173/?cenario=vazio):
//   vazio      sem peças, sem conjuntos e sem sugestão
//   erro       todos os pedidos falham (503 SERVICO_INDISPONIVEL)
//   sem-meteo  o ecrã Hoje sem meteorologia (meteorologia = null; «Tentar de novo» falha)
//   sem-localizacao  o ecrã Hoje sem localização guardada (/today dá 422 SEM_LOCALIZACAO até se escolher uma)
import { ErroApi } from '../cliente.js';
import {
  CATALOGO,
  CIDADES,
  METEOROLOGIA,
  PROXIMOS_EVENTOS,
  SUGESTOES,
  conjuntosIniciais,
  contaInicial,
  miniatura,
  pecasIniciais,
  preferenciasIniciais,
} from './dados.js';

export const CENARIOS = ['vazio', 'erro', 'sem-meteo', 'sem-localizacao'];

const TIPOS_IMAGEM = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGEM = 5 * 1024 * 1024;

/** Cenário escolhido no URL (?cenario=…), ou null. */
export function cenarioDoUrl(search = globalThis.location?.search ?? '') {
  const cenario = new URLSearchParams(search).get('cenario');
  return CENARIOS.includes(cenario) ? cenario : null;
}

/** Data de hoje no fuso do dispositivo, + n dias ("AAAA-MM-DD"). */
function dataLocal(n = 0) {
  const agora = new Date();
  const local = new Date(agora.getTime() - agora.getTimezoneOffset() * 60000 + n * 24 * 60 * 60 * 1000);
  return local.toISOString().slice(0, 10);
}

/** Histórico falso (HIS-02), com datas relativas a hoje: hoje, há uma semana e há duas semanas. */
function registosIniciais() {
  return [
    { idRegistoUso: 500, dataUso: dataLocal(0), idConjunto: 10, nomeConjunto: 'Dia de chuva', origem: 'manual', condicaoMeteo: 'chuva', temperatura: 17.5, idsPecas: [42, 45, 48] },
    { idRegistoUso: 499, dataUso: dataLocal(-7), idConjunto: 11, nomeConjunto: 'Verão na praia', origem: 'sugestao', condicaoMeteo: 'sol', temperatura: 24, idsPecas: [44, 46, 49] },
    { idRegistoUso: 498, dataUso: dataLocal(-14), idConjunto: 9, nomeConjunto: 'Ida à faculdade', origem: 'manual', condicaoMeteo: null, temperatura: null, idsPecas: [43, 45, 49] },
  ];
}

const naoEncontrado = () => new ErroApi(404, 'NAO_ENCONTRADO', 'Recurso não encontrado.');
const validacao = (campos) => new ErroApi(422, 'VALIDACAO', 'Há campos inválidos.', campos);

/** Como o GET /locations/nearest da Weather SAPI: a cidade de CIDADES mais próxima até 30 km, ou null. */
function cidadeComAlertasMaisProxima(latitude, longitude) {
  const rad = (graus) => (graus * Math.PI) / 180;
  const distanciaKm = (c) => {
    const a =
      Math.sin(rad(c.latitude - latitude) / 2) ** 2 +
      Math.cos(rad(latitude)) * Math.cos(rad(c.latitude)) * Math.sin(rad(c.longitude - longitude) / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(a));
  };
  const ordenadas = [...CIDADES].sort((a, b) => distanciaKm(a) - distanciaKm(b));
  return ordenadas.length && distanciaKm(ordenadas[0]) <= 30 ? ordenadas[0] : null;
}

/**
 * @param {{ cenario?: string | null, atrasoMs?: number, nome?: string, email?: string }} [opcoes]
 *   atrasoMs: tempo de resposta simulado (para se ver o estado «a carregar»); 0 nos testes.
 */
export function criarApiFalsa({ cenario = null, atrasoMs = 300, nome, email } = {}) {
  const vazio = cenario === 'vazio';
  const estado = {
    conta: contaInicial(nome, email),
    preferencias: {
      ...preferenciasIniciais(),
      ...(cenario === 'sem-localizacao' ? { localizacaoAtiva: false, cidade: null } : {}),
    },
    pecas: vazio ? [] : pecasIniciais(),
    conjuntos: vazio ? [] : conjuntosIniciais(),
    registos: vazio ? [] : registosIniciais(),
    fotos: new Set(),
    proximoId: 1000,
    indiceSugestao: 0,
    sugestao: null,
  };

  /** Resposta com atraso e cópia (a página não consegue alterar o estado «do servidor» por engano). */
  function responder(calcular) {
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        try {
          if (cenario === 'erro') {
            throw new ErroApi(503, 'SERVICO_INDISPONIVEL', 'Serviço temporariamente indisponível.');
          }
          const valor = calcular();
          resolve(valor === undefined ? null : structuredClone(valor));
        } catch (erro) {
          reject(erro);
        }
      }, atrasoMs);
    });
  }

  const encontrarPeca = (idPeca) => {
    const peca = estado.pecas.find((p) => p.idPeca === Number(idPeca) && !p.eliminada);
    if (!peca) throw naoEncontrado();
    return peca;
  };
  const encontrarConjunto = (idConjunto) => {
    const conjunto = estado.conjuntos.find((c) => c.idConjunto === Number(idConjunto));
    if (!conjunto) throw naoEncontrado();
    return conjunto;
  };

  const resumoPeca = ({ idPeca, nome, categoria, estacao, corNome, corCodigo, miniaturaUrl, favorita }) => ({
    idPeca, nome, categoria, estacao, corNome, corCodigo, miniaturaUrl, favorita,
  });
  const pecaNoConjunto = (idPeca) => {
    const peca = estado.pecas.find((p) => p.idPeca === idPeca);
    return { idPeca, miniaturaUrl: peca?.miniaturaUrl ?? null, eliminada: !peca || Boolean(peca.eliminada) };
  };
  const vistaConjunto = ({ idsPecas, ...conjunto }) => ({ ...conjunto, pecas: idsPecas.map(pecaNoConjunto) });
  const paginar = (lista, { page = 1, size = 24 }) => {
    const inicio = (Number(page) - 1) * Number(size);
    return { items: lista.slice(inicio, inicio + Number(size)), total: lista.length };
  };

  function validarFicheiro(ficheiro) {
    if (!ficheiro || !TIPOS_IMAGEM.includes(ficheiro.type)) {
      throw new ErroApi(415, 'TIPO_NAO_SUPORTADO', 'Só são aceites imagens JPEG, PNG ou WebP.');
    }
    if (ficheiro.size > MAX_IMAGEM) {
      throw new ErroApi(413, 'FICHEIRO_GRANDE', 'A imagem tem mais de 5 MB.');
    }
  }

  function validarPeca(dados, obrigatorios) {
    const campos = [];
    for (const campo of obrigatorios) {
      const valor = dados[campo];
      if (valor === undefined || valor === null || valor === '' || (Array.isArray(valor) && !valor.length)) {
        campos.push({ campo, erro: 'obrigatório' });
      }
    }
    if (typeof dados.nome === 'string' && dados.nome.trim().length > 45) {
      campos.push({ campo: 'nome', erro: 'máximo 45 caracteres' });
    }
    if (dados.idCategoria !== undefined && !CATALOGO.categorias.some((c) => c.idCategoria === Number(dados.idCategoria))) {
      campos.push({ campo: 'idCategoria', erro: 'categoria inexistente' });
    }
    if (campos.length) throw validacao(campos);
  }

  function aplicarPeca(peca, dados) {
    if (dados.nome !== undefined) peca.nome = dados.nome.trim();
    if (dados.idCategoria !== undefined) peca.categoria = CATALOGO.categorias.find((c) => c.idCategoria === Number(dados.idCategoria));
    if (dados.estacao !== undefined) peca.estacao = dados.estacao;
    if (dados.corNome !== undefined) peca.corNome = dados.corNome;
    if (dados.corCodigo !== undefined) {
      peca.corCodigo = dados.corCodigo;
      peca.miniaturaUrl = miniatura(dados.corCodigo, peca.nome[0]);
      peca.fotoUrl = peca.miniaturaUrl;
    }
    if (dados.etiquetasMeteo !== undefined) {
      peca.etiquetasMeteo = CATALOGO.etiquetasMeteo.filter((e) => dados.etiquetasMeteo.includes(e.idEtiquetaMeteorologica));
    }
  }

  function validarConjunto(dados, criar) {
    const campos = [];
    if (criar || dados.nome !== undefined) {
      if (typeof dados.nome !== 'string' || !dados.nome.trim()) campos.push({ campo: 'nome', erro: 'obrigatório' });
      else if (dados.nome.trim().length > 45) campos.push({ campo: 'nome', erro: 'máximo 45 caracteres' });
    }
    if (criar || dados.pecas !== undefined) {
      if (!Array.isArray(dados.pecas) || new Set(dados.pecas).size < 2) campos.push({ campo: 'pecas', erro: 'escolhe pelo menos 2 peças' });
    }
    if (campos.length) throw validacao(campos);
    for (const idPeca of dados.pecas ?? []) encontrarPeca(idPeca);
  }

  function novaSugestao() {
    if (vazio || estado.pecas.length < 2) return null;
    const base = SUGESTOES[estado.indiceSugestao % SUGESTOES.length];
    estado.indiceSugestao += 1;
    estado.sugestao = {
      idSugestao: 88 + estado.indiceSugestao,
      dataAlvo: new Date().toISOString().slice(0, 10),
      descricao: base.descricao,
      motivos: base.motivos,
      estado: 'proposta',
      idConjunto: base.idConjunto,
      pecas: base.idsPecas
        .map((id) => estado.pecas.find((p) => p.idPeca === id))
        .filter(Boolean)
        .map(({ idPeca, nome, miniaturaUrl }) => ({ idPeca, nome, miniaturaUrl })),
    };
    return estado.sugestao;
  }

  return {
    conta: {
      obter: () =>
        responder(() => ({
          ...estado.conta,
          contadores: {
            pecas: estado.pecas.filter((p) => !p.eliminada).length,
            conjuntos: estado.conjuntos.length,
            usos: estado.pecas.reduce((soma, p) => soma + p.usos, 0),
          },
        })),
      alterarNome: (nome) =>
        responder(() => {
          if (typeof nome !== 'string' || !nome.trim()) throw validacao([{ campo: 'nome', erro: 'obrigatório' }]);
          if (nome.trim().length > 45) throw validacao([{ campo: 'nome', erro: 'máximo 45 caracteres' }]);
          estado.conta.nome = nome.trim();
          return estado.conta;
        }),
      mudarFoto: (ficheiro) =>
        responder(() => {
          validarFicheiro(ficheiro);
          estado.conta.fotoPerfilUrl = miniatura('#2f5d50', estado.conta.nome[0]);
          return { fotoPerfilUrl: estado.conta.fotoPerfilUrl };
        }),
      obterPreferencias: () =>
        responder(() => ({
          ...estado.preferencias,
          favoritos: {
            pecas: estado.pecas.filter((p) => p.favorita && !p.eliminada).length,
            conjuntos: estado.conjuntos.filter((c) => c.conjuntoFavorito).length,
          },
        })),
      guardarPreferencias: (preferencias) =>
        responder(() => {
          const estilos = preferencias.estilos ?? [];
          if (estilos.length > 3) throw validacao([{ campo: 'estilos', erro: 'no máximo 3 estilos' }]);
          if (estilos.some((e) => !CATALOGO.estilos.includes(e))) throw validacao([{ campo: 'estilos', erro: 'estilo inválido' }]);
          const { priorizarFavorito, evitarRepeticao, aprenderComUso } = preferencias;
          Object.assign(estado.preferencias, { estilos, priorizarFavorito, evitarRepeticao, aprenderComUso });
          return { estilos, priorizarFavorito, evitarRepeticao, aprenderComUso };
        }),
      guardarNotificacoes: (alteracoes) =>
        responder(() => {
          const dados = typeof alteracoes === 'boolean' ? { notificacoesAtivas: alteracoes } : alteracoes;
          const campos = [];
          const guardar = {};
          for (const campo of ['notificacoesAtivas', 'lembretesEventosAtivos']) {
            if (dados && Object.hasOwn(dados, campo)) {
              if (typeof dados[campo] !== 'boolean') campos.push({ campo, erro: 'tem de ser true ou false' });
              else guardar[campo] = dados[campo];
            }
          }
          if (!Object.keys(guardar).length && !campos.length) {
            campos.push({ campo: 'notificacoesAtivas', erro: 'enviar notificacoesAtivas ou lembretesEventosAtivos' });
          }
          if (campos.length) throw validacao(campos);
          Object.assign(estado.preferencias, guardar);
          return guardar;
        }),
      // SUG-05, decisão «Só cidades com alertas»: coordenadas obrigatórias; grava a cidade com alertas mais
      // próxima (até 30 km), como a Account PAPI; mais longe, 422 no campo latitude
      guardarLocalizacao: (localizacao) =>
        responder(() => {
          const { latitude, longitude } = localizacao;
          const campos = [];
          if (!Number.isFinite(latitude)) campos.push({ campo: 'latitude', erro: 'obrigatória' });
          if (!Number.isFinite(longitude)) campos.push({ campo: 'longitude', erro: 'obrigatória' });
          if (campos.length) throw validacao(campos);
          const coberta = cidadeComAlertasMaisProxima(latitude, longitude);
          if (!coberta) throw validacao([{ campo: 'latitude', erro: 'fora das zonas com alertas' }]);
          estado.preferencias.localizacaoAtiva = Boolean(localizacao.localizacaoAtiva);
          estado.preferencias.cidade = coberta.cidade;
          return { localizacaoAtiva: estado.preferencias.localizacaoAtiva, cidade: estado.preferencias.cidade };
        }),
      // PER-07 → Exportacao. Sem peças eliminadas (nos conjuntos continuam, marcadas como eliminada).
      // Ainda não há registos de uso falsos, por isso o histórico vai vazio.
      exportar: () =>
        responder(() => ({
          conta: estado.conta,
          preferencias: estado.preferencias,
          pecas: estado.pecas.filter((p) => !p.eliminada),
          conjuntos: estado.conjuntos.map(vistaConjunto),
          historico: [],
          eventos: PROXIMOS_EVENTOS,
        })),
      // PER-08 → 204. Apaga tudo o que é da pessoa (como o ON DELETE CASCADE e o evento user.deleted).
      // O login recente é tratado pelo Auth0 (prompt=login) e verificado pela EAPI: aqui não se simula.
      eliminar: () =>
        responder(() => {
          estado.pecas = [];
          estado.conjuntos = [];
          estado.fotos.clear();
          estado.sugestao = null;
          estado.preferencias = preferenciasIniciais();
          return null;
        }),
    },

    catalogo: {
      obter: () => responder(() => CATALOGO),
    },

    pecas: {
      listar: (filtros = {}) =>
        responder(() => {
          const q = filtros.q?.trim().toLowerCase();
          const lista = estado.pecas
            .filter((p) => !p.eliminada)
            .filter((p) => !q || p.nome.toLowerCase().includes(q))
            .filter((p) => !filtros.idCategoria || p.categoria.idCategoria === Number(filtros.idCategoria))
            .filter((p) => !filtros.estacao || p.estacao.includes(filtros.estacao))
            .filter((p) => !filtros.corNome || p.corNome.includes(filtros.corNome))
            .filter((p) => filtros.favorita === undefined || p.favorita === (String(filtros.favorita) === 'true'))
            .map(resumoPeca);
          return paginar(lista, filtros);
        }),
      obter: (idPeca) => responder(() => encontrarPeca(idPeca)),
      criar: (dados) =>
        responder(() => {
          validarPeca(dados, ['foto', 'nome', 'idCategoria', 'estacao', 'corNome', 'corCodigo']);
          if (!estado.fotos.has(dados.foto)) {
            throw new ErroApi(404, 'FOTO_INVALIDA', 'A foto não existe ou não é do utilizador');
          }
          const idPeca = (estado.proximoId += 1);
          const nova = { idPeca, favorita: false, estadoFoto: 'processada', dataCriado: new Date().toISOString(), usos: 0, etiquetasMeteo: [] };
          aplicarPeca(nova, { ...dados, etiquetasMeteo: dados.etiquetasMeteo ?? [] });
          estado.pecas.unshift(nova);
          return { idPeca, estadoFoto: 'pendente' };
        }),
      alterar: (idPeca, alteracoes) =>
        responder(() => {
          const peca = encontrarPeca(idPeca);
          validarPeca(alteracoes, []);
          aplicarPeca(peca, alteracoes);
          return peca;
        }),
      marcarFavorita: (idPeca, favorita) =>
        responder(() => {
          const peca = encontrarPeca(idPeca);
          peca.favorita = Boolean(favorita);
          return { favorita: peca.favorita };
        }),
      eliminar: (idPeca) =>
        responder(() => {
          // Eliminação lógica: sai do catálogo, mas continua nos conjuntos (marcada como eliminada)
          encontrarPeca(idPeca).eliminada = true;
          return null;
        }),
    },

    fotos: {
      carregar: (ficheiro) =>
        responder(() => {
          validarFicheiro(ficheiro);
          const foto = `pecas/7/falsa-${(estado.proximoId += 1)}.jpg`;
          estado.fotos.add(foto);
          const url = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(ficheiro) : miniatura('#98a09b');
          return { foto, url };
        }),
    },

    conjuntos: {
      listar: (filtros = {}) =>
        responder(() => {
          const lista = estado.conjuntos
            .filter((c) => !filtros.codigoEstilo || c.codigoEstilo === filtros.codigoEstilo)
            .filter((c) => filtros.conjuntoFavorito === undefined || c.conjuntoFavorito === (String(filtros.conjuntoFavorito) === 'true'))
            .map(vistaConjunto);
          return paginar(lista, filtros);
        }),
      obter: (idConjunto) => responder(() => vistaConjunto(encontrarConjunto(idConjunto))),
      criar: (dados) =>
        responder(() => {
          validarConjunto(dados, true);
          const idConjunto = (estado.proximoId += 1);
          estado.conjuntos.unshift({
            idConjunto,
            nome: dados.nome.trim(),
            codigoEstilo: dados.codigoEstilo ?? null,
            conjuntoFavorito: false,
            idsPecas: [...new Set(dados.pecas.map(Number))],
            usos: 0,
          });
          return { idConjunto };
        }),
      alterar: (idConjunto, alteracoes) =>
        responder(() => {
          const conjunto = encontrarConjunto(idConjunto);
          validarConjunto(alteracoes, false);
          if (alteracoes.nome !== undefined) conjunto.nome = alteracoes.nome.trim();
          if (alteracoes.codigoEstilo !== undefined) conjunto.codigoEstilo = alteracoes.codigoEstilo;
          if (alteracoes.pecas !== undefined) conjunto.idsPecas = [...new Set(alteracoes.pecas.map(Number))];
          return vistaConjunto(conjunto);
        }),
      eliminar: (idConjunto) =>
        responder(() => {
          encontrarConjunto(idConjunto);
          estado.conjuntos = estado.conjuntos.filter((c) => c.idConjunto !== Number(idConjunto));
          return null;
        }),
      marcarFavorito: (idConjunto, conjuntoFavorito) =>
        responder(() => {
          const conjunto = encontrarConjunto(idConjunto);
          conjunto.conjuntoFavorito = Boolean(conjuntoFavorito);
          return { conjuntoFavorito: conjunto.conjuntoFavorito };
        }),
    },

    historico: {
      // HIS-02: registos entre from e to (inclusive), do mais recente para o mais antigo
      listar: ({ from, to } = {}) =>
        responder(() => {
          const desde = from ?? dataLocal(-6);
          const ate = to ?? dataLocal(0);
          return estado.registos
            .filter((r) => r.dataUso >= desde && r.dataUso <= ate)
            .sort((a, b) => b.dataUso.localeCompare(a.dataUso) || b.idRegistoUso - a.idRegistoUso)
            .map(({ idsPecas, ...registo }) => ({ ...registo, pecas: idsPecas.map(pecaNoConjunto) }));
        }),
     
      // HIS-03: peças mais e menos usadas nos últimos 30 ou 90 dias (no máximo 5 em cada lista, sem repetir)
      estatisticas: ({ periodo = '30d' } = {}) =>
        responder(() => {
          if (periodo !== '30d' && periodo !== '90d') throw validacao([{ campo: 'periodo', erro: 'tem de ser 30d ou 90d' }]);
          const desde = dataLocal(periodo === '90d' ? -89 : -29);
          const vezes = new Map();
          for (const registo of estado.registos) {
            if (registo.dataUso < desde) continue;
            for (const idPeca of registo.idsPecas) vezes.set(idPeca, (vezes.get(idPeca) ?? 0) + 1);
          }
          const usos = estado.pecas
            .filter((p) => !p.eliminada)
            .map(({ idPeca, nome, miniaturaUrl }) => ({ peca: { idPeca, nome, miniaturaUrl }, vezes: vezes.get(idPeca) ?? 0 }));
          const porNome = (a, b) => a.peca.nome.localeCompare(b.peca.nome, 'pt') || a.peca.idPeca - b.peca.idPeca;
          const maisUsadas = usos.filter((u) => u.vezes > 0).sort((a, b) => b.vezes - a.vezes || porNome(a, b)).slice(0, 5);
          const escolhidas = new Set(maisUsadas.map((u) => u.peca.idPeca));
          const menosUsadas = usos
            .filter((u) => !escolhidas.has(u.peca.idPeca))
            .sort((a, b) => a.vezes - b.vezes || porNome(a, b))
            .slice(0, 5);
          return { periodo, maisUsadas, menosUsadas };
        }),   
        
        // HIS-01: regista o conjunto usado numa data (hoje por omissão, nunca futura) e conta o uso
      registar: ({ idConjunto, dataUso } = {}) =>
        responder(() => {
          const conjunto = encontrarConjunto(idConjunto);
          const hoje = dataLocal(0);
          const data = dataUso ?? hoje;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) {
            throw validacao([{ campo: 'dataUso', erro: 'tem de ser uma data no formato AAAA-MM-DD' }]);
          }
          if (data > hoje) throw validacao([{ campo: 'dataUso', erro: 'não pode ser uma data futura' }]);
          conjunto.usos += 1;
          for (const idPeca of conjunto.idsPecas) {
            const peca = estado.pecas.find((p) => p.idPeca === idPeca);
            if (peca) peca.usos += 1;
          }
          const idRegistoUso = (estado.proximoId += 1);
          estado.registos.push({
            idRegistoUso,
            dataUso: data,
            idConjunto: conjunto.idConjunto,
            nomeConjunto: conjunto.nome,
            origem: 'manual',
            condicaoMeteo: null,
            temperatura: null,
            idsPecas: [...conjunto.idsPecas],
          });
          return { idRegistoUso };
        }),
    },

    hoje: {
      obter: () =>
        responder(() => {
          if (!estado.preferencias.localizacaoAtiva && !estado.preferencias.cidade) {
            throw new ErroApi(422, 'SEM_LOCALIZACAO', 'Sem localização. Escolha uma cidade.');
          }
          return {
          meteorologia: cenario === 'sem-meteo' ? null : METEOROLOGIA,
          sugestao: estado.sugestao ?? novaSugestao(),
          proximosEventos: PROXIMOS_EVENTOS,
          };
        }),
      trocar: () =>
        responder(() => {
          if (estado.sugestao) estado.sugestao.estado = 'trocada';
          const sugestao = novaSugestao();
          if (!sugestao) throw new ErroApi(409, 'SEM_ALTERNATIVAS', 'Não há peças suficientes para outra sugestão');
          return sugestao;
        }),
      aceitar: (idSugestao) =>
        responder(() => {
          if (!estado.sugestao || estado.sugestao.idSugestao !== Number(idSugestao)) throw naoEncontrado();
          estado.sugestao.estado = 'aceite';
          for (const { idPeca } of estado.sugestao.pecas) {
            const peca = estado.pecas.find((p) => p.idPeca === idPeca);
            if (peca) peca.usos += 1;
          }
          return { idRegistoUso: (estado.proximoId += 1) };
        }),
      tentarMeteorologia: () =>
        responder(() => {
          if (cenario === 'sem-meteo') throw new ErroApi(503, 'METEO_INDISPONIVEL', 'Serviço meteorológico indisponível');
          return METEOROLOGIA;
        }),
    },

    meteorologia: {
      procurarCidades: (q) =>
        responder(() => {
          const texto = String(q ?? '').trim();
          if (texto.length < 2) throw new ErroApi(422, 'PESQUISA_CURTA', 'Escreve pelo menos 2 letras.');
          const procura = texto.toLocaleLowerCase('pt-PT');
          return CIDADES.filter((c) => c.cidade.toLocaleLowerCase('pt-PT').includes(procura));
        }),
    },
  };
}