// Sugestão do dia do ecrã Hoje (F5, SCRUM-115). Ecrãs do Figma: Today (SuggestionCard + WhyThis) e, sem
// sugestão, a lista «Your saved outfits» de Today – Weather unavailable / Location denied.
// Decisão «Today sem Recommendation Service»: na API real a sugestao vem sempre null (o serviço ficou fora da
// entrega), por isso o ecrã mostra os conjuntos guardados. Com dados falsos, o cartão da sugestão aparece.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi } from '../../api/cliente.js';
import { usePedido } from '../../api/usePedido.js';
import { Botao } from '../../componentes';
import iconeBrilho from './icones/brilho.svg';
import iconeSeta from './icones/seta.svg';
import estilos from './Hoje.module.css';

/** Miniatura de uma peça (a foto vem da API; sem foto, o quadrado fica vazio com o nome para o leitor de ecrã). */
function Miniatura({ peca, tamanho }) {
  return (
    <span className={`${estilos.miniatura} ${tamanho === 'pequena' ? estilos.miniaturaPequena : ''}`}>
      {peca.miniaturaUrl ? <img src={peca.miniaturaUrl} alt={peca.nome} loading="lazy" /> : <span className="so-leitor-ecra">{peca.nome}</span>}
    </span>
  );
}

/**
 * Cartão da sugestão: peças, descrição, «Porquê esta sugestão» (motivos), «Vestir isto» (SUG-08) e «Trocar» (SUG-02).
 * @param {{ sugestao: object }} props
 */
export function CartaoSugestao({ sugestao: inicial }) {
  const api = useApi();
  const [sugestao, setSugestao] = useState(inicial);
  const [aTrabalhar, setATrabalhar] = useState(false);
  const [erro, setErro] = useState(null);
  const aceite = sugestao.estado === 'aceite';

  async function executar(acao) {
    setErro(null);
    setATrabalhar(true);
    try {
      await acao();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Ocorreu um erro inesperado. Tenta de novo.');
    } finally {
      setATrabalhar(false);
    }
  }

  const vestir = () =>
    executar(async () => {
      await api.hoje.aceitar(sugestao.idSugestao);
      setSugestao({ ...sugestao, estado: 'aceite' });
    });
  const trocar = () => executar(async () => setSugestao(await api.hoje.trocar()));

  return (
    <section className={estilos.secao} aria-labelledby="sugestao-titulo">
      <h2 id="sugestao-titulo" className={estilos.secaoTitulo}>
        Sugestão de hoje
      </h2>
      <div className={estilos.cartaoSugestao}>
        <div className={estilos.pecasSugestao}>
          {sugestao.pecas.map((peca) => (
            <Miniatura key={peca.idPeca} peca={peca} />
          ))}
        </div>
        <p className={estilos.descricao}>{sugestao.descricao}</p>
        <div className={estilos.porque}>
          <h3 className={estilos.porqueTitulo}>
            <img src={iconeBrilho} alt="" width="16" height="16" />
            Porquê esta sugestão
          </h3>
          <ul className={estilos.motivos}>
            {sugestao.motivos.map((motivo) => (
              <li key={motivo} className={estilos.motivo}>
                {motivo}
              </li>
            ))}
          </ul>
        </div>
        {erro && (
          <p className={estilos.erro} role="alert">
            {erro}
          </p>
        )}
        {aceite ? (
          <p className={estilos.sucesso} role="status">
            Registado no teu histórico. Bom dia!
          </p>
        ) : (
          <div className={estilos.botoes}>
            <Botao className={estilos.botaoFigma} onClick={vestir} disabled={aTrabalhar}>
              Vestir isto
            </Botao>
            <Botao variante="secundario" className={estilos.botaoFigma} onClick={trocar} disabled={aTrabalhar}>
              Trocar
            </Botao>
          </div>
        )}
      </div>
    </section>
  );
}

const CONJUNTOS_MOSTRADOS = 2;

/** Sem sugestão do dia: os conjuntos guardados (como no Figma), com «Ver todos» para a lista completa. */
export function ConjuntosGuardados() {
  const api = useApi();
  const { dados, erro, aCarregar } = usePedido(() => api.conjuntos.listar({ page: 1, size: CONJUNTOS_MOSTRADOS }), []);
  const conjuntos = dados?.items ?? [];

  return (
    <section className={estilos.secao} aria-labelledby="conjuntos-titulo">
      <div className={estilos.secaoCabecalho}>
        <h2 id="conjuntos-titulo" className={estilos.secaoTitulo}>
          Os teus conjuntos
        </h2>
        <Link to="/outfits" className={estilos.ligacao}>
          Ver todos
        </Link>
      </div>
      <p className={estilos.avisoTexto}>A sugestão do dia não está disponível de momento.</p>

      {!aCarregar && !erro && conjuntos.length === 0 && (
        <div className={estilos.semConjuntos}>
          <p className={estilos.avisoTexto}>Ainda não tens conjuntos guardados.</p>
          <Botao variante="secundario" para="/outfits/new">
            Criar conjunto
          </Botao>
        </div>
      )}

      {conjuntos.length > 0 && (
        <ul className={estilos.listaConjuntos}>
          {conjuntos.map((conjunto) => (
            <li key={conjunto.idConjunto}>
              <Link to={`/outfits/${conjunto.idConjunto}`} className={estilos.linhaConjunto}>
                <span className={estilos.pecasConjunto}>
                  {(conjunto.pecas ?? []).slice(0, 3).map((peca) => (
                    <Miniatura key={peca.idPeca} peca={peca} tamanho="pequena" />
                  ))}
                </span>
                <span className={estilos.nomeConjunto}>{conjunto.nome}</span>
                <img src={iconeSeta} alt="" width="18" height="18" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
