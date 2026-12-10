// Histórico de utilização (rota /outfits/history), HIS-02 (SCRUM-34, US10): os conjuntos usados, semana a
// semana (segunda a domingo), organizados por data, do dia mais recente para o mais antigo.
// Cada registo mostra o nome e as peças do conjunto no dia em que foi usado (é uma cópia: continua certo
// mesmo que o conjunto tenha sido alterado ou apagado) e o tempo, quando foi guardado.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, Botao, CabecalhoPagina, EstadoErro, EstadoVazio } from '../../componentes';
import { dataDeHoje, dataLegivel, diaDaSemana, semanaDe, somarDias } from './datas.js';
import estilos from './Historico.module.css';

// Sem Recommendation Service não há registos com origem «sugestao» (#74)
const ORIGENS = { evento: 'Evento' };

/** "Chuva · 17,5 °C", só com o que estiver guardado. */
function textoTempo({ condicaoMeteo, temperatura }) {
  const partes = [];
  if (condicaoMeteo) partes.push(condicaoMeteo.charAt(0).toUpperCase() + condicaoMeteo.slice(1));
  if (typeof temperatura === 'number') partes.push(`${temperatura.toLocaleString('pt-PT')} °C`);
  return partes.join(' · ');
}

/** Registos (já ordenados pela API) → [{ data, registos }], uma entrada por dia. */
function agruparPorData(registos) {
  const grupos = [];
  for (const registo of registos) {
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.data === registo.dataUso) ultimo.registos.push(registo);
    else grupos.push({ data: registo.dataUso, registos: [registo] });
  }
  return grupos;
}

function CartaoRegisto({ registo }) {
  const tempo = textoTempo(registo);
  const origem = ORIGENS[registo.origem];
  return (
    <li className={estilos.cartao}>
      <div className={estilos.colagem}>
        {registo.pecas.slice(0, 4).map((peca) => (
          <div key={peca.idPeca} className={estilos.celula}>
            {peca.miniaturaUrl ? (
              <img src={peca.miniaturaUrl} alt="" className={estilos.miniatura} />
            ) : (
              <span className={estilos.marcador}>#{peca.idPeca}</span>
            )}
          </div>
        ))}
      </div>
      <div className={estilos.info}>
        <h3 className={estilos.nome}>
          {registo.idConjunto ? (
            <Link to={`/outfits/${registo.idConjunto}`} className={estilos.ligacao}>
              {registo.nomeConjunto}
            </Link>
          ) : (
            registo.nomeConjunto
          )}
        </h3>
        <p className={estilos.detalhe}>
          {registo.pecas.length} {registo.pecas.length === 1 ? 'peça' : 'peças'}
          {tempo ? ` · ${tempo}` : ''}
          {origem ? ` · ${origem}` : ''}
        </p>
      </div>
    </li>
  );
}

export function Historico() {
  const api = useApi();
  const semanaAtual = semanaDe(dataDeHoje());
  const [semana, setSemana] = useState(semanaAtual);
  const eSemanaAtual = semana.desde === semanaAtual.desde;

  const { dados, erro, aCarregar, recarregar } = usePedido(
    () => api.historico.listar({ from: semana.desde, to: semana.ate }),
    [semana.desde],
  );

  const mudarSemana = (dias) => setSemana(semanaDe(somarDias(semana.desde, dias)));
  const grupos = agruparPorData(dados ?? []);

  return (
    <div className={estilos.pagina}>
      <CabecalhoPagina
        titulo="Histórico"
        subtitulo={`${dataLegivel(semana.desde)} – ${dataLegivel(semana.ate)}`}
        acao={
          <div className={estilos.acoesCabecalho}>
            <Botao variante="secundario" para="/outfits/stats">
              Estatísticas
            </Botao>
            <Botao variante="secundario" para="/outfits">
              Voltar aos conjuntos
            </Botao>
          </div>
        }
      />

      <nav className={estilos.navegacao} aria-label="Escolher a semana">
        <Botao variante="secundario" onClick={() => mudarSemana(-7)}>
          ‹ Semana anterior
        </Botao>
        {!eSemanaAtual && (
          <Botao variante="secundario" onClick={() => setSemana(semanaAtual)}>
            Esta semana
          </Botao>
        )}
        <Botao variante="secundario" onClick={() => mudarSemana(7)} disabled={eSemanaAtual}>
          Semana seguinte ›
        </Botao>
      </nav>

      {aCarregar && !dados && <ACarregar />}
      {erro && <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />}

      {!erro && dados && grupos.length === 0 && (
        <EstadoVazio
          titulo="Sem registos nesta semana"
          texto="Usa «Registar uso» na lista de conjuntos para guardar o que vestiste em cada dia."
          acao={<Botao para="/outfits">Ir para os conjuntos</Botao>}
        />
      )}

      {!erro &&
        grupos.map(({ data, registos }) => (
          <section key={data} className={estilos.dia} aria-label={`${diaDaSemana(data)}, ${dataLegivel(data)}`}>
            <h2 className={estilos.data}>
              {diaDaSemana(data)}, {dataLegivel(data)}
            </h2>
            <ul className={estilos.lista}>
              {registos.map((registo) => (
                <CartaoRegisto key={registo.idRegistoUso} registo={registo} />
              ))}
            </ul>
          </section>
        ))}
    </div>
  );
}