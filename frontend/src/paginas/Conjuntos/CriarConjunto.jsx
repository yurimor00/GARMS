// Criador de conjuntos (rota /outfits/new), SCRUM-74: seleção de peças já registadas
// com espaços dedicados (Top, Bottom, Outer, Shoes), estilo, filtros e envio para POST /outfits.
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi } from '../../api/cliente.js';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, Botao, EstadoErro, EstadoVazio } from '../../componentes';
import estilos from './CriarConjunto.module.css';

const TAMANHO_PAGINA_PECAS = 100;

const ROTULOS_ESTILO = {
  casual: 'Casual',
  minimalista: 'Minimalista',
  classico: 'Clássico',
  elegante: 'Elegante',
  desportivo: 'Desportivo',
  streetwear: 'Streetwear',
  boho: 'Boho',
};

const SLOTS_CONJUNTO = [
  {
    chave: 'top',
    rotulo: 'Top',
    palavras: ['top', 'camisola', 't-shirt', 'camisa', 'blusa', 'malha', 'partes de cima'],
  },
  {
    chave: 'bottom',
    rotulo: 'Bottom',
    palavras: ['bottom', 'calça', 'calcas', 'jeans', 'saia', 'calções', 'calcoes', 'partes de baixo'],
  },
  {
    chave: 'outer',
    rotulo: 'Outer',
    palavras: ['outer', 'casaco', 'blusão', 'blusao', 'sobretudo', 'parka', 'casacos'],
  },
  {
    chave: 'shoes',
    rotulo: 'Shoes',
    palavras: ['shoe', 'sapat', 'ténis', 'tenis', 'bota', 'sandália', 'sandalia', 'calçado', 'calcado'],
  },
];

const SLOTS_INICIAIS = {
  top: null,
  bottom: null,
  outer: null,
  shoes: null,
};

function rotuloEstilo(codigo) {
  return ROTULOS_ESTILO[codigo] ?? codigo;
}

function chaveCategoria(peca) {
  const nomeCat = peca.categoria?.nome?.trim();
  if (nomeCat) return `nome:${nomeCat.toLowerCase()}`;
  if (peca.categoria?.idCategoria !== undefined && peca.categoria?.idCategoria !== null) {
    return `id:${peca.categoria.idCategoria}`;
  }
  return 'outros';
}

function rotuloCategoria(peca) {
  return peca.categoria?.nome?.trim() || 'Outros';
}

function slotDaPeca(peca) {
  const texto = `${peca.categoria?.nome ?? ''} ${peca.nome ?? ''}`.toLowerCase();
  const encontrado = SLOTS_CONJUNTO.find((slot) => slot.palavras.some((palavra) => texto.includes(palavra)));
  return encontrado?.chave ?? 'top';
}

export function CriarConjunto() {
  const api = useApi();
  const navegar = useNavigate();

  const { dados, erro, aCarregar, recarregar } = usePedido(
    () => api.pecas.listar({ page: 1, size: TAMANHO_PAGINA_PECAS }),
    [],
  );

  const { dados: catalogo } = usePedido(() => api.catalogo.obter(), []);

  const [filtroAtivo, setFiltroAtivo] = useState('all');
  const [slotAtivo, setSlotAtivo] = useState(null);
  const [slotsSelecionados, setSlotsSelecionados] = useState(() => ({ ...SLOTS_INICIAIS }));
  const [nome, setNome] = useState('');
  const [codigoEstilo, setCodigoEstilo] = useState('');
  const [erroValidacao, setErroValidacao] = useState({});
  const [erroEnvio, setErroEnvio] = useState(null);
  const [aGuardar, setAGuardar] = useState(false);

  const pecasDisponiveis = useMemo(() => dados?.items ?? [], [dados?.items]);
  const estilosDisponiveis = catalogo?.estilos ?? [];

  const mapaPecasPorId = useMemo(() => {
    const mapa = new Map();
    for (const peca of pecasDisponiveis) {
      mapa.set(peca.idPeca, peca);
    }
    return mapa;
  }, [pecasDisponiveis]);

  const filtrosCategoria = useMemo(() => {
    const mapa = new Map();
    for (const peca of pecasDisponiveis) {
      const chave = chaveCategoria(peca);
      if (!mapa.has(chave)) {
        mapa.set(chave, { id: chave, rotulo: rotuloCategoria(peca) });
      }
    }
    const agrupados = Array.from(mapa.values()).sort((a, b) =>
      a.rotulo.localeCompare(b.rotulo, undefined, { sensitivity: 'base' }),
    );
    return [{ id: 'all', rotulo: 'Todas' }, ...agrupados];
  }, [pecasDisponiveis]);

  const pecasVisiveis = useMemo(() => {
    if (filtroAtivo === 'all') return pecasDisponiveis;
    return pecasDisponiveis.filter((peca) => chaveCategoria(peca) === filtroAtivo);
  }, [pecasDisponiveis, filtroAtivo]);

  const idsSelecionados = useMemo(() => {
    const unicos = [];
    const vistos = new Set();
    for (const slot of SLOTS_CONJUNTO) {
      const id = slotsSelecionados[slot.chave];
      if (id !== null && id !== undefined && !vistos.has(id)) {
        vistos.add(id);
        unicos.push(id);
      }
    }
    return unicos;
  }, [slotsSelecionados]);

  const conjuntoIdsSelecionados = useMemo(() => new Set(idsSelecionados), [idsSelecionados]);

  function clicarSlot(chaveSlot) {
    if (aGuardar) return;
    const proximoSlotAtivo = slotAtivo === chaveSlot ? null : chaveSlot;
    setSlotAtivo(proximoSlotAtivo);

    if (proximoSlotAtivo) {
      const slot = SLOTS_CONJUNTO.find((s) => s.chave === chaveSlot);
      const filtroCorrespondente = filtrosCategoria.find(
        (f) => f.id !== 'all' && slot?.palavras.some((p) => f.rotulo.toLowerCase().includes(p)),
      );
      if (filtroCorrespondente) {
        setFiltroAtivo(filtroCorrespondente.id);
      }
    }
  }

  function limparSlot(evento, chaveSlot) {
    evento.stopPropagation();
    if (aGuardar) return;
    setErroEnvio(null);
    setErroValidacao((prev) => ({ ...prev, pecas: undefined }));
    setSlotsSelecionados((prev) => ({
      ...prev,
      [chaveSlot]: null,
    }));
  }

  function alternarPeca(peca) {
    if (aGuardar) return;
    setErroEnvio(null);
    setErroValidacao((prev) => ({ ...prev, pecas: undefined }));

    setSlotsSelecionados((prev) => {
      const proximo = { ...prev };
      const destino = slotAtivo ?? slotDaPeca(peca);

      // Se a peça já estiver exatamente no slot destino, limpa esse slot
      if (proximo[destino] === peca.idPeca) {
        proximo[destino] = null;
        return proximo;
      }

      // Garante que a mesma peça não fica duplicada noutro slot
      for (const slot of SLOTS_CONJUNTO) {
        if (proximo[slot.chave] === peca.idPeca) {
          proximo[slot.chave] = null;
        }
      }

      proximo[destino] = peca.idPeca;
      return proximo;
    });

    if (slotAtivo) {
      setSlotAtivo(null);
    }
  }

  function descartar() {
    if (aGuardar) return;
    navegar(-1);
  }

  async function guardarConjunto(evento) {
    evento?.preventDefault();
    if (aGuardar) return;

    const nomeLimpo = nome.trim();
    const errosLocais = {};

    if (!nomeLimpo) {
      errosLocais.nome = 'Indica um nome para o conjunto.';
    } else if (nomeLimpo.length > 45) {
      errosLocais.nome = 'O nome não pode exceder 45 caracteres.';
    }

    if (idsSelecionados.length < 2) {
      errosLocais.pecas = 'Seleciona pelo menos 2 peças para criar um conjunto.';
    }

    if (Object.keys(errosLocais).length > 0) {
      setErroValidacao(errosLocais);
      return;
    }

    setErroValidacao({});
    setErroEnvio(null);
    setAGuardar(true);

    try {
      await api.conjuntos.criar({
        nome: nomeLimpo,
        pecas: idsSelecionados,
        ...(codigoEstilo ? { codigoEstilo } : {}),
      });
      navegar('/outfits', { replace: true });
    } catch (e) {
      if (e instanceof ErroApi && e.estado === 422) {
        setErroValidacao({
          nome: e.erroDoCampo('nome'),
          pecas: e.erroDoCampo('pecas'),
          codigoEstilo: e.erroDoCampo('codigoEstilo'),
        });
        if (!e.erroDoCampo('nome') && !e.erroDoCampo('pecas') && !e.erroDoCampo('codigoEstilo')) {
          setErroEnvio(e.message);
        }
      } else {
        setErroEnvio(e instanceof ErroApi ? e.message : 'Não foi possível guardar o conjunto. Tenta de novo.');
      }
      setAGuardar(false);
    }
  }

  if (aCarregar && !dados) return <ACarregar />;
  if (erro && !dados) {
    return <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />;
  }

  const slotSelecionadoInfo = slotAtivo
    ? SLOTS_CONJUNTO.find((slot) => slot.chave === slotAtivo)
    : null;

  return (
    <form className={estilos.pagina} onSubmit={guardarConjunto} noValidate>
      <header className={estilos.topo}>
        <div className={estilos.topoEsquerda}>
          <button
            type="button"
            className={estilos.botaoVoltar}
            onClick={descartar}
            aria-label="Voltar"
            disabled={aGuardar}
          >
            ‹
          </button>
          <h1 className={estilos.titulo}>Novo conjunto</h1>
        </div>

        <div className={estilos.topoDireita}>
          <button
            type="button"
            className={estilos.botaoDescartar}
            onClick={descartar}
            disabled={aGuardar}
          >
            Descartar
          </button>
          <Botao type="submit" disabled={aGuardar} className={estilos.guardarTopo}>
            {aGuardar ? 'A guardar…' : 'Guardar conjunto'}
          </Botao>
          <button
            type="submit"
            disabled={aGuardar}
            className={estilos.guardarMobileTopo}
          >
            {aGuardar ? '…' : 'Guardar'}
          </button>
        </div>
      </header>

      {erroEnvio && (
        <p className={estilos.erroGeral} role="alert">
          {erroEnvio}
        </p>
      )}

      <div className={estilos.corpo}>
        <section className={estilos.resumo} aria-label="Pré-visualização e detalhes do conjunto">
          <div className={estilos.slots}>
            {SLOTS_CONJUNTO.map((slot) => {
              const idPeca = slotsSelecionados[slot.chave];
              const pecaSlot = idPeca ? mapaPecasPorId.get(idPeca) ?? null : null;
              const imagem = pecaSlot?.miniaturaUrl || pecaSlot?.fotoUrl || null;
              const estaAtivo = slotAtivo === slot.chave;

              return (
                <div key={slot.chave} className={estilos.slotItem}>
                  <div className={estilos.wrapperSlot}>
                    <button
                      type="button"
                      aria-pressed={estaAtivo}
                      onClick={() => clicarSlot(slot.chave)}
                      disabled={aGuardar}
                      className={`${estilos.caixaSlot} ${
                        pecaSlot ? estilos.slotPreenchido : estilos.slotVazio
                      } ${estaAtivo ? estilos.slotAtivo : ''}`}
                      style={
                        pecaSlot && !imagem && pecaSlot.corCodigo
                          ? { backgroundColor: pecaSlot.corCodigo }
                          : undefined
                      }
                    >
                      {pecaSlot ? (
                        imagem ? (
                          <img src={imagem} alt={pecaSlot.nome} className={estilos.imagemSlot} />
                        ) : (
                          <span className={estilos.inicialSlot}>
                            {pecaSlot.nome?.[0]?.toUpperCase() ?? 'P'}
                          </span>
                        )
                      ) : (
                        <span className={estilos.maisSlot} aria-hidden="true">
                          +
                        </span>
                      )}
                    </button>
                    {pecaSlot && (
                      <button
                        type="button"
                        aria-label={`Remover peça de ${slot.rotulo}`}
                        onClick={(e) => limparSlot(e, slot.chave)}
                        disabled={aGuardar}
                        className={estilos.removerSlot}
                      >
                        ×
                      </button>
                    )}
                  </div>
                  <span className={estilos.rotuloSlot}>{slot.rotulo}</span>
                </div>
              );
            })}
          </div>

          <div className={estilos.campoNome}>
            <label htmlFor="nome-conjunto" className={estilos.etiquetaCampo}>
              Nome do conjunto
            </label>
            <input
              id="nome-conjunto"
              type="text"
              value={nome}
              onChange={(e) => {
                setNome(e.target.value);
                if (erroValidacao.nome) {
                  setErroValidacao((prev) => ({ ...prev, nome: undefined }));
                }
              }}
              placeholder="Ida à faculdade"
              maxLength={45}
              disabled={aGuardar}
              className={estilos.inputNome}
            />
            {erroValidacao.nome && (
              <p className={estilos.erroCampo} role="alert">
                {erroValidacao.nome}
              </p>
            )}
          </div>

          <div className={estilos.campoNome}>
            <label htmlFor="estilo-conjunto" className={estilos.etiquetaCampo}>
              Estilo
            </label>
            <select
              id="estilo-conjunto"
              value={codigoEstilo}
              onChange={(e) => {
                setCodigoEstilo(e.target.value);
                if (erroValidacao.codigoEstilo) {
                  setErroValidacao((prev) => ({ ...prev, codigoEstilo: undefined }));
                }
              }}
              disabled={aGuardar}
              className={estilos.inputNome}
            >
              <option value="">Sem estilo</option>
              {estilosDisponiveis.map((estilo) => (
                <option key={estilo} value={estilo}>
                  {rotuloEstilo(estilo)}
                </option>
              ))}
            </select>
            {erroValidacao.codigoEstilo && (
              <p className={estilos.erroCampo} role="alert">
                {erroValidacao.codigoEstilo}
              </p>
            )}
          </div>
        </section>

        <section className={estilos.catalogo} aria-label="Selecionar peças">
          <div className={estilos.cabecalhoPecas}>
            <h2 className={estilos.subtitulo}>
              {slotSelecionadoInfo
                ? `Selecionar peça para ${slotSelecionadoInfo.rotulo}`
                : 'Adicionar peças'}
            </h2>
            <span className={estilos.contador} aria-live="polite">
              {idsSelecionados.length}{' '}
              {idsSelecionados.length === 1 ? 'selecionada' : 'selecionadas'}
            </span>
          </div>

          <div className={estilos.filtros} role="tablist" aria-label="Filtrar peças por categoria">
            {filtrosCategoria.map((filtro) => {
              const ativo = filtroAtivo === filtro.id;
              return (
                <button
                  key={filtro.id}
                  type="button"
                  role="tab"
                  aria-selected={ativo}
                  onClick={() => setFiltroAtivo(filtro.id)}
                  className={`${estilos.chipFiltro} ${ativo ? estilos.chipAtivo : ''}`}
                >
                  {filtro.rotulo}
                </button>
              );
            })}
          </div>

          {erroValidacao.pecas && (
            <p className={estilos.erroCampo} role="alert">
              {erroValidacao.pecas}
            </p>
          )}

          {pecasVisiveis.length === 0 ? (
            <EstadoVazio
              titulo="Sem peças disponíveis"
              texto={
                filtroAtivo === 'all'
                  ? 'Adiciona peças ao teu guarda-roupa antes de criares um conjunto.'
                  : 'Não há peças registadas nesta categoria.'
              }
            />
          ) : (
            <ul className={estilos.grelhaPecas}>
              {pecasVisiveis.map((peca) => {
                const selecionada = conjuntoIdsSelecionados.has(peca.idPeca);
                const imagem = peca.miniaturaUrl || peca.fotoUrl || null;
                return (
                  <li key={peca.idPeca}>
                    <button
                      type="button"
                      aria-pressed={selecionada}
                      onClick={() => alternarPeca(peca)}
                      disabled={aGuardar}
                      className={`${estilos.cartaoPeca} ${selecionada ? estilos.cartaoSelecionado : ''}`}
                      style={!imagem && peca.corCodigo ? { backgroundColor: peca.corCodigo } : undefined}
                    >
                      {imagem ? (
                        <img src={imagem} alt={peca.nome} className={estilos.imagemPeca} />
                      ) : (
                        <span className={estilos.inicialPeca}>{peca.nome?.[0]?.toUpperCase() ?? 'P'}</span>
                      )}
                      {selecionada && (
                        <span className={estilos.visto} aria-hidden="true">
                          ✓
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <div className={estilos.barraInferiorMobile}>
        <Botao type="submit" disabled={aGuardar} className={estilos.botaoGuardarMobile}>
          {aGuardar ? 'A guardar…' : 'Guardar conjunto'}
        </Botao>
      </div>
    </form>
  );
}