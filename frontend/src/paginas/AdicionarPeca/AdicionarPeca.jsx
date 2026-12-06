// Adicionar peça (rota /pieces/new), F3 (SCRUM-113): registar uma peça em 3 passos (NFR-02 / SCRUM-46: no máximo 4).
//   1. Fotografia: câmara (mobile) ou ficheiro → ADD-01 POST /photos (só carrega a foto)
//   2. Detalhes: nome, categoria, cor e estação
//   3. Tempo e guardar: etiquetas meteorológicas → ADD-02 POST /pieces (cria a peça com a foto do passo 1)
// As categorias, as estações e as etiquetas vêm do catálogo (WDB-02 GET /catalog).
import { useState } from 'react';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi } from '../../api/cliente.js';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, Botao, CabecalhoPagina, Cartao, EstadoErro, EstadoVazio } from '../../componentes';
import estilos from './AdicionarPeca.module.css';

/** Passos de introdução de dados (NFR-02: no máximo 4). */
export const TOTAL_PASSOS = 3;
const TIPOS_FOTO = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_FOTO = 5 * 1024 * 1024; // 5 MB, como no contrato (413 FICHEIRO_GRANDE)
const MAX_NOME = 45;

const TITULOS_PASSOS = { 1: 'Fotografia', 2: 'Detalhes', 3: 'Tempo e guardar' };
const NOMES_ESTACOES = { primavera: 'Primavera', verao: 'Verão', outono: 'Outono', inverno: 'Inverno' };
const NOMES_GRUPOS = { temperatura: 'Temperatura', condicao: 'Condições' };
const MENSAGEM_ERRO = 'Ocorreu um erro inesperado. Tenta de novo.';

/** Cores que a pessoa pode escolher: corNome e corCodigo do contrato (são dados da peça, não estilos da app). */
const CORES = [
  { nome: 'preto', rotulo: 'Preto', codigo: '#111827' },
  { nome: 'branco', rotulo: 'Branco', codigo: '#F9FAFB' },
  { nome: 'cinzento', rotulo: 'Cinzento', codigo: '#6B7280' },
  { nome: 'bege', rotulo: 'Bege', codigo: '#D6C7A1' },
  { nome: 'castanho', rotulo: 'Castanho', codigo: '#7C4A2D' },
  { nome: 'azul-marinho', rotulo: 'Azul-marinho', codigo: '#1E3A8A' },
  { nome: 'azul', rotulo: 'Azul', codigo: '#2563EB' },
  { nome: 'verde', rotulo: 'Verde', codigo: '#2F5D50' },
  { nome: 'amarelo', rotulo: 'Amarelo', codigo: '#FACC15' },
  { nome: 'laranja', rotulo: 'Laranja', codigo: '#EA580C' },
  { nome: 'vermelho', rotulo: 'Vermelho', codigo: '#B91C1C' },
  { nome: 'rosa', rotulo: 'Rosa', codigo: '#F9A8D4' },
];

/** Campos de cada passo: um erro 422 leva a pessoa ao passo onde está o campo. */
const CAMPOS_PASSO_2 = ['nome', 'idCategoria', 'cor', 'estacao'];

/** Os erros da API usam corNome / corCodigo; no formulário é um só campo («cor»). */
const campoDoFormulario = (campo) => (campo === 'corNome' || campo === 'corCodigo' ? 'cor' : campo);

/** Valida a foto antes de enviar (o servidor também responde 415 / 413). */
function erroDaFoto(ficheiro) {
  if (!TIPOS_FOTO.includes(ficheiro.type)) return 'Só são aceites imagens JPEG, PNG ou WebP.';
  if (ficheiro.size > MAX_FOTO) return 'A imagem tem mais de 5 MB.';
  return null;
}

/** Erros dos campos do passo 2 (os mesmos que o contrato exige, para a pessoa os ver antes de guardar). */
function errosDosDetalhes({ nome, idCategoria, cor, estacao }) {
  const erros = {};
  if (!nome.trim()) erros.nome = 'Escreve o nome da peça.';
  else if (nome.trim().length > MAX_NOME) erros.nome = `O nome tem de ter no máximo ${MAX_NOME} caracteres.`;
  if (!idCategoria) erros.idCategoria = 'Escolhe a categoria.';
  if (!cor) erros.cor = 'Escolhe a cor.';
  if (!estacao.length) erros.estacao = 'Escolhe pelo menos uma estação.';
  return erros;
}

/** Junta ou retira um valor de uma lista (caixas de seleção). */
const alternar = (lista, valor) => (lista.includes(valor) ? lista.filter((v) => v !== valor) : [...lista, valor]);

export function AdicionarPeca() {
  const api = useApi();
  const catalogo = usePedido(() => api.catalogo.obter(), []);

  const [passo, setPasso] = useState(1);
  const [foto, setFoto] = useState(null); // { foto, url } devolvido por POST /photos
  const [aCarregarFoto, setACarregarFoto] = useState(false);
  const [erroFoto, setErroFoto] = useState(null);
  const [peca, setPeca] = useState({ nome: '', idCategoria: '', cor: null, estacao: [], etiquetasMeteo: [] });
  const [erros, setErros] = useState({});
  const [aGuardar, setAGuardar] = useState(false);
  const [erroGuardar, setErroGuardar] = useState(null);
  const [idCriada, setIdCriada] = useState(null);

  if (catalogo.aCarregar) return <ACarregar />;
  if (catalogo.erro) return <EstadoErro erro={catalogo.erro} aoTentarDeNovo={catalogo.recarregar} />;

  const { categorias, estacoes, etiquetasMeteo } = catalogo.dados;
  if (!categorias.length) {
    return (
      <>
        <CabecalhoPagina titulo="Adicionar peça" />
        <EstadoVazio
          titulo="Ainda não há categorias"
          texto="Sem categorias não é possível registar uma peça. Tenta mais tarde."
          acao={<Botao variante="secundario" para="/wardrobe">Voltar ao guarda-roupa</Botao>}
        />
      </>
    );
  }

  // Depois de guardar: abrir a peça criada ou voltar ao catálogo
  if (idCriada) {
    return (
      <>
        <CabecalhoPagina titulo="Peça guardada" />
        <Cartao className={estilos.sucesso}>
          <p role="status">A peça «{peca.nome.trim()}» já está no teu guarda-roupa.</p>
          <div className={estilos.acoes}>
            <Botao para={`/pieces/${idCriada}`}>Ver a peça</Botao>
            <Botao variante="secundario" para="/wardrobe">
              Voltar ao guarda-roupa
            </Botao>
          </div>
        </Cartao>
      </>
    );
  }

  const mudar = (campo, valor) => {
    setPeca((atual) => ({ ...atual, [campo]: valor }));
    setErros((atuais) => ({ ...atuais, [campo]: undefined }));
  };

  // Passo 1: valida e carrega logo a foto (ADD-01); a peça só é criada no passo 3
  async function escolherFoto(evento) {
    const ficheiro = evento.target.files?.[0];
    evento.target.value = ''; // permite escolher outra vez o mesmo ficheiro
    if (!ficheiro || aCarregarFoto) return;
    const invalida = erroDaFoto(ficheiro);
    if (invalida) {
      setErroFoto(invalida);
      return;
    }
    setErroFoto(null);
    setACarregarFoto(true);
    try {
      setFoto(await api.fotos.carregar(ficheiro));
    } catch (e) {
      setErroFoto(e instanceof ErroApi ? e.message : MENSAGEM_ERRO); // 413, 415, 503…
    } finally {
      setACarregarFoto(false);
    }
  }

  function continuarDetalhes() {
    const encontrados = errosDosDetalhes(peca);
    setErros(encontrados);
    if (!Object.keys(encontrados).length) setPasso(3);
  }

  // Passo 3: cria a peça (ADD-02)
  async function guardar() {
    if (aGuardar) return;
    setAGuardar(true);
    setErroGuardar(null);
    try {
      const { idPeca } = await api.pecas.criar({
        foto: foto.foto,
        nome: peca.nome.trim(),
        idCategoria: Number(peca.idCategoria),
        estacao: peca.estacao,
        corNome: peca.cor.nome,
        corCodigo: peca.cor.codigo,
        etiquetasMeteo: peca.etiquetasMeteo,
      });
      setIdCriada(idPeca);
    } catch (e) {
      if (e instanceof ErroApi && e.estado === 422) {
        // 422: mostra cada erro junto do seu campo e volta ao passo onde ele está
        const novos = {};
        for (const { campo, erro } of e.campos) novos[campoDoFormulario(campo)] = erro;
        setErros(novos);
        if (Object.keys(novos).some((campo) => CAMPOS_PASSO_2.includes(campo))) setPasso(2);
        else setErroGuardar(e.message);
      } else if (e instanceof ErroApi && e.codigo === 'FOTO_INVALIDA') {
        setFoto(null);
        setErroFoto(e.message);
        setPasso(1);
      } else {
        setErroGuardar(e instanceof ErroApi ? e.message : MENSAGEM_ERRO);
      }
    } finally {
      setAGuardar(false);
    }
  }

  const erroDoCampo = (campo) =>
    erros[campo] && (
      <p id={`erro-${campo}`} className={estilos.erroCampo} role="alert">
        {erros[campo]}
      </p>
    );
  const invalido = (campo) => (erros[campo] ? { 'aria-invalid': true, 'aria-describedby': `erro-${campo}` } : {});

  return (
    <>
      <CabecalhoPagina titulo="Adicionar peça" />

      <div className={estilos.progresso}>
        <p aria-live="polite">
          Passo {passo} de {TOTAL_PASSOS} · {TITULOS_PASSOS[passo]}
        </p>
        <div className={estilos.barra} aria-hidden="true">
          <span style={{ width: `${(passo / TOTAL_PASSOS) * 100}%` }} />
        </div>
      </div>

      <Cartao className={estilos.passo}>
        {passo === 1 && (
          <section aria-labelledby="titulo-passo">
            <h2 id="titulo-passo">Fotografia da peça</h2>
            <p className={estilos.ajuda}>Tira uma fotografia ou escolhe uma imagem (JPEG, PNG ou WebP, até 5 MB).</p>

            <div className={estilos.foto}>
              {foto ? (
                <img src={foto.url} alt="Fotografia da peça" />
              ) : (
                <span className={estilos.semFoto}>{aCarregarFoto ? 'A carregar a fotografia…' : 'Sem fotografia'}</span>
              )}
            </div>

            <div className={estilos.acoes}>
              <label className={`${estilos.ficheiro} ${estilos.soMobile}`}>
                Tirar fotografia
                <input type="file" accept="image/*" capture="environment" className="so-leitor-ecra" onChange={escolherFoto} disabled={aCarregarFoto} />
              </label>
              <label className={estilos.ficheiro}>
                {foto ? 'Escolher outra imagem' : 'Escolher da galeria'}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="so-leitor-ecra" onChange={escolherFoto} disabled={aCarregarFoto} />
              </label>
            </div>
            {erroFoto && (
              <p className={estilos.erroCampo} role="alert">
                {erroFoto}
              </p>
            )}

            <div className={estilos.navegacao}>
              <Botao variante="secundario" para="/wardrobe">
                Cancelar
              </Botao>
              <Botao onClick={() => setPasso(2)} disabled={!foto || aCarregarFoto}>
                Continuar
              </Botao>
            </div>
          </section>
        )}

        {passo === 2 && (
          <section aria-labelledby="titulo-passo">
            <h2 id="titulo-passo">Detalhes da peça</h2>

            <div className={estilos.campo}>
              <label htmlFor="peca-nome">Nome</label>
              <input
                id="peca-nome"
                className={estilos.entrada}
                value={peca.nome}
                maxLength={MAX_NOME}
                placeholder="Ex.: Casaco impermeável"
                onChange={(evento) => mudar('nome', evento.target.value)}
                {...invalido('nome')}
              />
              {erroDoCampo('nome')}
            </div>

            <div className={estilos.campo}>
              <label htmlFor="peca-categoria">Categoria</label>
              <select
                id="peca-categoria"
                className={estilos.entrada}
                value={peca.idCategoria}
                onChange={(evento) => mudar('idCategoria', evento.target.value)}
                {...invalido('idCategoria')}
              >
                <option value="">Escolhe uma categoria</option>
                {categorias.map((c) => (
                  <option key={c.idCategoria} value={c.idCategoria}>
                    {c.nome}
                  </option>
                ))}
              </select>
              {erroDoCampo('idCategoria')}
            </div>

            <fieldset className={estilos.grupo} {...invalido('cor')}>
              <legend>Cor</legend>
              <div className={estilos.cores}>
                {CORES.map((cor) => (
                  <label key={cor.nome} className={estilos.cor}>
                    <input
                      type="radio"
                      name="peca-cor"
                      value={cor.nome}
                      checked={peca.cor?.nome === cor.nome}
                      onChange={() => mudar('cor', cor)}
                    />
                    <span className={estilos.amostra} style={{ backgroundColor: cor.codigo }} aria-hidden="true" />
                    {cor.rotulo}
                  </label>
                ))}
              </div>
              {erroDoCampo('cor')}
            </fieldset>

            <fieldset className={estilos.grupo} {...invalido('estacao')}>
              <legend>Estação</legend>
              <div className={estilos.opcoes}>
                {estacoes.map((estacao) => (
                  <label key={estacao} className={estilos.opcao}>
                    <input
                      type="checkbox"
                      checked={peca.estacao.includes(estacao)}
                      onChange={() => mudar('estacao', alternar(peca.estacao, estacao))}
                    />
                    {NOMES_ESTACOES[estacao] ?? estacao}
                  </label>
                ))}
              </div>
              {erroDoCampo('estacao')}
            </fieldset>

            <div className={estilos.navegacao}>
              <Botao variante="secundario" onClick={() => setPasso(1)}>
                Voltar
              </Botao>
              <Botao onClick={continuarDetalhes}>Continuar</Botao>
            </div>
          </section>
        )}

        {passo === 3 && (
          <section aria-labelledby="titulo-passo">
            <h2 id="titulo-passo">Para que tempo serve?</h2>
            <p className={estilos.ajuda}>Opcional: ajuda a app a sugerir esta peça nos dias certos.</p>

            {Object.entries(NOMES_GRUPOS).map(([grupo, titulo]) => (
              <fieldset key={grupo} className={estilos.grupo}>
                <legend>{titulo}</legend>
                <div className={estilos.opcoes}>
                  {etiquetasMeteo
                    .filter((etiqueta) => etiqueta.grupo === grupo)
                    .map((etiqueta) => (
                      <label key={etiqueta.idEtiquetaMeteorologica} className={estilos.opcao}>
                        <input
                          type="checkbox"
                          checked={peca.etiquetasMeteo.includes(etiqueta.idEtiquetaMeteorologica)}
                          onChange={() =>
                            mudar('etiquetasMeteo', alternar(peca.etiquetasMeteo, etiqueta.idEtiquetaMeteorologica))
                          }
                        />
                        {etiqueta.nomeApresentado}
                      </label>
                    ))}
                </div>
              </fieldset>
            ))}
            {erroDoCampo('etiquetasMeteo')}
            {erroGuardar && (
              <p className={estilos.erroCampo} role="alert">
                {erroGuardar}
              </p>
            )}

            <div className={estilos.navegacao}>
              <Botao variante="secundario" onClick={() => setPasso(2)} disabled={aGuardar}>
                Voltar
              </Botao>
              <Botao onClick={guardar} disabled={aGuardar}>
                {aGuardar ? 'A guardar…' : 'Guardar peça'}
              </Botao>
            </div>
          </section>
        )}
      </Cartao>
    </>
  );
}