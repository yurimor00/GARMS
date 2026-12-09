// Tempo do ecrã Hoje (F5, SCRUM-115). Ecrãs do Figma: Today (WeatherCard), Today – Weather unavailable e
// Today – Location denied (mobile), e Desktop – Today (WeatherCard na horizontal).
// Decisão «Today sem Recommendation Service»:
// - meteorologia = null → «Meteorologia indisponível»; «Tentar de novo» chama o /weather (SUG-03) e só troca este cartão;
// - 422 SEM_LOCALIZACAO → «Localização desligada», com «Permitir localização» (GPS) e «Escolher cidade» (SUG-04 + SUG-05).
// Decisão «Só cidades com alertas» (SCRUM-103): a pesquisa só tem cidades com alertas; um GPS longe de todas
// (422 no campo latitude) passa para «Escolher cidade».
import { useState } from 'react';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi } from '../../api/cliente.js';
import { Botao } from '../../componentes';
import {
  AJUDA_CIDADES,
  MENSAGEM_CIDADE_SEM_ALERTAS,
  MENSAGEM_SEM_ALERTAS,
  foraDasZonasComAlertas,
  obterPosicao,
} from '../Perfil/partilhado.js';
import iconeAlerta from './icones/alerta.svg';
import iconeChuva from './icones/chuva.svg';
import iconeNeve from './icones/neve.svg';
import iconeNevoeiro from './icones/nevoeiro.svg';
import iconeNuvem from './icones/nuvem.svg';
import iconePin from './icones/pin.svg';
import iconePinTerracota from './icones/pin-terracota.svg';
import iconeSol from './icones/sol.svg';
import iconeTrovoada from './icones/trovoada.svg';
import estilos from './Hoje.module.css';

/** Os seis estados do tempo da Weather SAPI (decisão «Seis estados do tempo»). */
const ESTADOS = {
  limpo: { texto: 'Céu limpo', icone: iconeSol },
  nublado: { texto: 'Nublado', icone: iconeNuvem },
  nevoeiro: { texto: 'Nevoeiro', icone: iconeNevoeiro },
  chuva: { texto: 'Chuva', icone: iconeChuva },
  neve: { texto: 'Neve', icone: iconeNeve },
  trovoada: { texto: 'Trovoada', icone: iconeTrovoada },
};

const graus = (valor) => `${Math.round(valor)}°`;

/** Onde é o tempo: a cidade guardada, ou «A tua localização» com o GPS (as coordenadas não chegam à app, NFR-05). */
function nomeDoLocal(preferencias) {
  if (preferencias?.localizacaoAtiva) return 'A tua localização';
  return preferencias?.cidade ?? null;
}

/** @param {{ meteorologia: object, preferencias: object | null }} props */
export function Tempo({ meteorologia, preferencias }) {
  const estado = ESTADOS[meteorologia.estado] ?? ESTADOS.nublado;
  const local = nomeDoLocal(preferencias);
  return (
    <section className={estilos.tempo} aria-label="Tempo de hoje">
      <div className={estilos.tempoPrincipal}>
        {local && (
          <p className={estilos.local}>
            <img src={iconePin} alt="" width="16" height="16" />
            {local}
          </p>
        )}
        <p className={estilos.temperatura}>{graus(meteorologia.temperatura)}</p>
        <p className={estilos.estadoTempo}>{estado.texto}</p>
      </div>
      <ul className={estilos.chips} aria-label="Detalhes do tempo">
        <li className={estilos.chip}>Máx. {graus(meteorologia.max)}</li>
        <li className={estilos.chip}>Mín. {graus(meteorologia.min)}</li>
        <li className={estilos.chip}>Chuva {Math.round(meteorologia.chuva)}%</li>
      </ul>
      <span className={estilos.iconeTempo}>
        <img src={estado.icone} alt="" width="34" height="34" />
      </span>
    </section>
  );
}

/** «Meteorologia indisponível» (SUG-03). Com sucesso, `aoObter` recebe a previsão e o Hoje troca o cartão. */
export function TempoIndisponivel({ aoObter }) {
  const api = useApi();
  const [aTentar, setATentar] = useState(false);
  const [falhou, setFalhou] = useState(false);

  async function tentarDeNovo() {
    setATentar(true);
    setFalhou(false);
    try {
      aoObter(await api.hoje.tentarMeteorologia());
    } catch {
      setFalhou(true);
    } finally {
      setATentar(false);
    }
  }

  return (
    <section className={`${estilos.aviso} ${estilos.avisoManteiga}`} aria-labelledby="tempo-indisponivel">
      <div className={estilos.avisoCabecalho}>
        <span className={estilos.avisoIcone}>
          <img src={iconeAlerta} alt="" width="22" height="22" />
        </span>
        <div>
          <h2 id="tempo-indisponivel" className={estilos.avisoTitulo}>
            Meteorologia indisponível
          </h2>
          <p className={estilos.avisoTexto}>Não foi possível carregar a previsão. Podes escolher um conjunto à mesma.</p>
        </div>
      </div>
      {falhou && (
        <p className={estilos.erro} role="alert">
          Continua indisponível. Tenta daqui a pouco.
        </p>
      )}
      <Botao variante="secundario" larguraTotal className={estilos.botaoFigma} onClick={tentarDeNovo} disabled={aTentar}>
        {aTentar ? 'A tentar…' : 'Tentar de novo'}
      </Botao>
    </section>
  );
}

const MENSAGEM_SEM_GPS = 'Não foi possível obter a tua localização. Escolhe uma cidade.';
const MENSAGEM_ERRO = 'Não foi possível guardar a localização. Tenta de novo.';

/**
 * «Localização desligada» (422 SEM_LOCALIZACAO). Grava a localização com o PUT /me/location (SUG-05) e chama
 * `aoGuardar`, para o Hoje voltar a pedir o /today.
 */
export function SemLocalizacao({ aoGuardar }) {
  const api = useApi();
  const [escolherCidade, setEscolherCidade] = useState(false);
  const [pesquisa, setPesquisa] = useState('');
  const [cidades, setCidades] = useState(null);
  const [aTrabalhar, setATrabalhar] = useState(false);
  const [erro, setErro] = useState(null);

  async function guardar(localizacao) {
    try {
      await api.conta.guardarLocalizacao(localizacao);
      aoGuardar();
    } catch (e) {
      if (foraDasZonasComAlertas(e)) {
        setErro(MENSAGEM_SEM_ALERTAS);
        setEscolherCidade(true);
      } else {
        setErro(e instanceof ErroApi ? e.message : MENSAGEM_ERRO);
      }
      setATrabalhar(false);
    }
  }

  async function permitirLocalizacao() {
    setErro(null);
    setATrabalhar(true);
    let posicao;
    try {
      posicao = await obterPosicao();
    } catch {
      // Permissão recusada ou sem GPS: a pessoa escolhe a cidade (US16)
      setErro(MENSAGEM_SEM_GPS);
      setEscolherCidade(true);
      setATrabalhar(false);
      return;
    }
    await guardar({ localizacaoAtiva: true, ...posicao });
  }

  async function procurar(evento) {
    evento.preventDefault();
    setErro(null);
    setATrabalhar(true);
    try {
      setCidades(await api.meteorologia.procurarCidades(pesquisa.trim()));
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível procurar. Tenta de novo.');
    } finally {
      setATrabalhar(false);
    }
  }

  function escolher({ cidade, latitude, longitude }) {
    setErro(null);
    setATrabalhar(true);
    guardar({ localizacaoAtiva: false, cidade, latitude, longitude });
  }

  return (
    <section className={estilos.aviso} aria-labelledby="sem-localizacao">
      <div className={estilos.avisoCabecalho}>
        <span className={`${estilos.avisoIcone} ${estilos.avisoIconeTerracota}`}>
          <img src={iconePinTerracota} alt="" width="22" height="22" />
        </span>
        <div>
          <h2 id="sem-localizacao" className={estilos.avisoTitulo}>
            Localização desligada
          </h2>
          <p className={estilos.avisoTexto}>Permite o acesso para veres o tempo local, ou escolhe uma cidade.</p>
        </div>
      </div>

      {erro && (
        <p className={estilos.erro} role="alert">
          {erro}
        </p>
      )}

      {!escolherCidade && (
        <div className={estilos.botoes}>
          <Botao className={estilos.botaoFigma} onClick={permitirLocalizacao} disabled={aTrabalhar}>
            {aTrabalhar ? 'A localizar…' : 'Permitir localização'}
          </Botao>
          <Botao variante="secundario" className={estilos.botaoFigma} onClick={() => setEscolherCidade(true)} disabled={aTrabalhar}>
            Escolher cidade
          </Botao>
        </div>
      )}

      {escolherCidade && (
        <>
          <form className={estilos.pesquisaCidade} onSubmit={procurar} role="search">
            <label htmlFor="hoje-cidade" className="so-leitor-ecra">
              Cidade
            </label>
            <input
              id="hoje-cidade"
              className={estilos.campo}
              value={pesquisa}
              onChange={(evento) => setPesquisa(evento.target.value)}
              placeholder="Ex.: Ponta Delgada"
              autoComplete="address-level2"
              maxLength={45}
            />
            <Botao type="submit" variante="secundario" disabled={aTrabalhar || pesquisa.trim().length < 2}>
              Procurar
            </Botao>
          </form>
          <p className={estilos.avisoTexto}>{AJUDA_CIDADES}</p>
          {cidades?.length === 0 && <p className={estilos.avisoTexto}>{MENSAGEM_CIDADE_SEM_ALERTAS}</p>}
          {cidades?.length > 0 && (
            <ul className={estilos.cidades} aria-label="Cidades encontradas">
              {cidades.map((c) => (
                <li key={`${c.cidade}-${c.latitude}-${c.longitude}`}>
                  <button type="button" className={estilos.cidade} onClick={() => escolher(c)} disabled={aTrabalhar}>
                    {c.cidade}, {c.pais}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
