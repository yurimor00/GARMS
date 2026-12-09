// Secção «Localização» do Perfil (F6, SCRUM-116): SUG-05 PUT /me/location.
// Usar o GPS (coordenadas arredondadas a 2 casas, NFR-05) ou escolher uma cidade. Se a pessoa recusar a
// permissão, ou o dispositivo não tiver GPS, passa para a escolha da cidade (US16).
// Decisão «Só cidades com alertas» (SCRUM-103): a cidade escolhe-se da lista do GET /locations (SUG-04), que só
// tem cidades com alertas, e vai sempre com as coordenadas. Com o GPS, grava-se a cidade com alertas mais
// próxima (até 30 km); mais longe, a Account PAPI responde 422 e a app pede para escolher uma cidade.
import { useState } from 'react';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi } from '../../api/cliente.js';
import { Botao, Cartao } from '../../componentes';
import {
  AJUDA_CIDADES,
  MENSAGEM_CIDADE_SEM_ALERTAS,
  MENSAGEM_SEM_ALERTAS,
  foraDasZonasComAlertas,
  obterPosicao,
} from './partilhado.js';
import estilos from './Perfil.module.css';

const MENSAGEM_ERRO = 'Não foi possível guardar a localização. Tenta de novo.';
const MENSAGEM_SEM_GPS = 'Não foi possível obter a tua localização. Escolhe uma cidade.';
const MENSAGEM_PROCURAR = 'Não foi possível procurar. Tenta de novo.';

/** @param {{ preferencias: object }} props  preferencias = PreferenciasVista (localizacaoAtiva, cidade) */
export function LocalizacaoPerfil({ preferencias }) {
  const api = useApi();
  const [usarGps, setUsarGps] = useState(Boolean(preferencias.localizacaoAtiva));
  const [pesquisa, setPesquisa] = useState('');
  const [cidades, setCidades] = useState(null);
  const [escolhida, setEscolhida] = useState(null);
  const [guardada, setGuardada] = useState({
    localizacaoAtiva: Boolean(preferencias.localizacaoAtiva),
    cidade: preferencias.cidade ?? null,
  });
  const [aTrabalhar, setATrabalhar] = useState(false);
  const [erroCidade, setErroCidade] = useState(null);
  const [erro, setErro] = useState(null);
  const [guardado, setGuardado] = useState(false);

  function limparMensagens() {
    setErro(null);
    setErroCidade(null);
    setGuardado(false);
  }

  function escolherModo(gps) {
    setUsarGps(gps);
    limparMensagens();
  }

  async function procurar() {
    if (aTrabalhar) return;
    limparMensagens();
    const texto = pesquisa.trim();
    if (texto.length < 2) return setErroCidade('Escreve pelo menos 2 letras.');
    setATrabalhar(true);
    try {
      const encontradas = await api.meteorologia.procurarCidades(texto);
      setCidades(encontradas);
      setEscolhida(encontradas.length === 1 ? encontradas[0] : null);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : MENSAGEM_PROCURAR);
    } finally {
      setATrabalhar(false);
    }
  }

  async function guardar(evento) {
    evento.preventDefault();
    if (aTrabalhar) return;
    limparMensagens();

    let pedido;
    if (usarGps) {
      setATrabalhar(true);
      try {
        pedido = { localizacaoAtiva: true, ...(await obterPosicao()) };
      } catch {
        // Permissão recusada ou sem GPS: a pessoa escolhe a cidade (US16)
        setUsarGps(false);
        setErro(MENSAGEM_SEM_GPS);
        setATrabalhar(false);
        return;
      }
    } else {
      if (!escolhida) return setErroCidade('Procura e escolhe uma cidade da lista.');
      const { cidade, latitude, longitude } = escolhida;
      pedido = { localizacaoAtiva: false, cidade, latitude, longitude };
      setATrabalhar(true);
    }

    try {
      const resposta = await api.conta.guardarLocalizacao(pedido);
      setGuardada(resposta);
      setGuardado(true);
    } catch (e) {
      if (foraDasZonasComAlertas(e)) {
        // GPS longe de todas as cidades com alertas: passa para a escolha da cidade
        setUsarGps(false);
        setErro(MENSAGEM_SEM_ALERTAS);
      } else {
        setErro(e instanceof ErroApi ? e.message : MENSAGEM_ERRO);
      }
    } finally {
      setATrabalhar(false);
    }
  }

  const atual = guardada.cidade
    ? guardada.localizacaoAtiva
      ? `A usar a tua localização (${guardada.cidade}).`
      : `A usar a cidade: ${guardada.cidade}.`
    : guardada.localizacaoAtiva
      ? 'A usar a tua localização atual.'
      : 'Ainda não escolheste uma localização.';

  return (
    <Cartao as="section" className={estilos.secao} aria-labelledby="localizacao-titulo">
      <h2 id="localizacao-titulo" className={estilos.secaoTitulo}>
        Localização
      </h2>
      <p className={estilos.ajuda}>Serve para a meteorologia do ecrã Hoje e para os alertas. {atual}</p>

      <form className={estilos.formulario} onSubmit={guardar} noValidate>
        <fieldset className={estilos.grupo}>
          <legend className="so-leitor-ecra">Como escolher a localização</legend>
          <label className={estilos.interruptor}>
            <input type="radio" name="localizacao" checked={usarGps} onChange={() => escolherModo(true)} />
            Usar a minha localização (GPS)
          </label>
          <label className={estilos.interruptor}>
            <input type="radio" name="localizacao" checked={!usarGps} onChange={() => escolherModo(false)} />
            Escolher uma cidade
          </label>
        </fieldset>

        {!usarGps && (
          <div>
            <label htmlFor="perfil-cidade" className={estilos.rotulo}>
              Cidade
            </label>
            <p className={estilos.ajuda}>{AJUDA_CIDADES}</p>
            <div className={estilos.pesquisaCidade}>
              <input
                id="perfil-cidade"
                className={estilos.campo}
                value={pesquisa}
                maxLength={45}
                autoComplete="address-level2"
                placeholder="Ex.: Ponta Delgada"
                onChange={(evento) => {
                  setPesquisa(evento.target.value);
                  setErroCidade(null);
                }}
                onKeyDown={(evento) => {
                  // Enter procura (não grava): o formulário só grava com uma cidade da lista
                  if (evento.key === 'Enter') {
                    evento.preventDefault();
                    procurar();
                  }
                }}
                aria-invalid={erroCidade ? true : undefined}
                aria-describedby={erroCidade ? 'erro-perfil-cidade' : undefined}
              />
              <Botao type="button" variante="secundario" onClick={procurar} disabled={aTrabalhar}>
                Procurar
              </Botao>
            </div>
            {erroCidade && (
              <p id="erro-perfil-cidade" className={estilos.erroCampo} role="alert">
                {erroCidade}
              </p>
            )}
            {cidades?.length === 0 && <p className={estilos.ajuda}>{MENSAGEM_CIDADE_SEM_ALERTAS}</p>}
            {cidades?.length > 0 && (
              <ul className={estilos.cidades} aria-label="Cidades encontradas">
                {cidades.map((c) => {
                  const marcada = escolhida?.latitude === c.latitude && escolhida?.longitude === c.longitude;
                  return (
                    <li key={`${c.cidade}-${c.latitude}-${c.longitude}`}>
                      <button
                        type="button"
                        className={estilos.cidade}
                        aria-pressed={marcada}
                        onClick={() => {
                          setEscolhida(c);
                          setErroCidade(null);
                        }}
                      >
                        {c.cidade}, {c.pais}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {erro && (
          <p className={estilos.erroCampo} role="alert">
            {erro}
          </p>
        )}
        {guardado && (
          <p className={estilos.sucesso} role="status">
            Localização guardada.
          </p>
        )}
        <div>
          <Botao type="submit" disabled={aTrabalhar}>
            {aTrabalhar ? 'A guardar…' : 'Guardar localização'}
          </Botao>
        </div>
      </form>
    </Cartao>
  );
}
