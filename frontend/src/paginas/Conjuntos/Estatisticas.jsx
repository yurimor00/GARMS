// Estatísticas de utilização (rota /outfits/stats), HIS-03 (SCRUM-35, US11): as peças mais usadas e as menos
// usadas nos últimos 30 ou 90 dias, para se perceber o que se repete e o que fica esquecido no guarda-roupa.
// Contam todos os registos de uso, incluindo as sugestões aceites. Uma peça nunca aparece nas duas listas.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, Botao, CabecalhoPagina, EstadoErro, EstadoVazio } from '../../componentes';
import estilos from './Estatisticas.module.css';

const PERIODOS = [
  { valor: '30d', texto: 'Últimos 30 dias' },
  { valor: '90d', texto: 'Últimos 90 dias' },
];

/** 0 → «Nunca usada», 1 → «1 vez», 3 → «3 vezes». */
function textoVezes(vezes) {
  if (vezes === 0) return 'Nunca usada';
  return vezes === 1 ? '1 vez' : `${vezes} vezes`;
}

function ListaUsos({ id, titulo, usos, textoVazio }) {
  return (
    <section className={estilos.seccao} aria-labelledby={id}>
      <h2 id={id} className={estilos.titulo}>
        {titulo}
      </h2>
      {usos.length === 0 ? (
        <p className={estilos.vazio}>{textoVazio}</p>
      ) : (
        <ol className={estilos.lista}>
          {usos.map(({ peca, vezes }) => (
            <li key={peca.idPeca} className={estilos.item}>
              <div className={estilos.celula}>
                {peca.miniaturaUrl ? (
                  <img src={peca.miniaturaUrl} alt="" className={estilos.miniatura} />
                ) : (
                  <span className={estilos.marcador} aria-hidden="true">
                    {peca.nome.charAt(0)}
                  </span>
                )}
              </div>
              <Link to={`/pieces/${peca.idPeca}`} className={estilos.nome}>
                {peca.nome}
              </Link>
              <span className={vezes === 0 ? `${estilos.vezes} ${estilos.nunca}` : estilos.vezes}>{textoVezes(vezes)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function Estatisticas() {
  const api = useApi();
  const [periodo, setPeriodo] = useState('30d');
  const { dados, erro, aCarregar, recarregar } = usePedido(() => api.historico.estatisticas({ periodo }), [periodo]);
  const semPecas = Boolean(dados) && !dados.maisUsadas.length && !dados.menosUsadas.length;

  return (
    <div className={estilos.pagina}>
      <CabecalhoPagina
        titulo="Estatísticas"
        subtitulo="As peças que mais usas e as que ficam esquecidas."
        acao={
          <Botao variante="secundario" para="/outfits/history">
            Voltar ao histórico
          </Botao>
        }
      />

      <div className={estilos.periodos} role="group" aria-label="Período">
        {PERIODOS.map(({ valor, texto }) => (
          <Botao
            key={valor}
            variante={valor === periodo ? 'primario' : 'secundario'}
            aria-pressed={valor === periodo}
            onClick={() => setPeriodo(valor)}
          >
            {texto}
          </Botao>
        ))}
      </div>

      {aCarregar && <ACarregar texto="A carregar as estatísticas…" />}
      {!aCarregar && erro && <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />}

      {!aCarregar && semPecas && (
        <EstadoVazio
          titulo="Ainda não há peças"
          texto="Adiciona peças ao guarda-roupa e regista o que vestes para veres aqui as estatísticas."
          acao={<Botao para="/wardrobe">Ir para o guarda-roupa</Botao>}
        />
      )}

      {!aCarregar && dados && !semPecas && (
        <div className={estilos.grelha}>
          <ListaUsos
            id="mais-usadas"
            titulo="Mais usadas"
            usos={dados.maisUsadas}
            textoVazio="Nenhuma peça foi usada neste período. Usa «Registar uso» na lista de conjuntos."
          />
          <ListaUsos
            id="menos-usadas"
            titulo="Menos usadas"
            usos={dados.menosUsadas}
            textoVazio="Todas as tuas peças já aparecem nas mais usadas."
          />
        </div>
      )}
    </div>
  );
}