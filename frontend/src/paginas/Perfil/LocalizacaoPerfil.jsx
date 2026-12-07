// Secção «Localização» do Perfil (F6, SCRUM-116): SUG-05 PUT /me/location.
// Usar o GPS (coordenadas arredondadas a 2 casas, NFR-05) ou escolher uma cidade. Se a pessoa recusar a
// permissão, ou o dispositivo não tiver GPS, passa para a cidade escrita à mão (US16).
import { useState } from 'react';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi } from '../../api/cliente.js';
import { Botao, Cartao } from '../../componentes';
import estilos from './Perfil.module.css';

const MAX_CIDADE = 45;
const MENSAGEM_ERRO = 'Não foi possível guardar a localização. Tenta de novo.';
const MENSAGEM_SEM_GPS = 'Não foi possível obter a tua localização. Escreve a tua cidade.';

/** Arredonda a 2 casas decimais (cerca de 1 km): o contrato e o NFR-05 não guardam mais do que isso. */
const arredondar = (valor) => Math.round(valor * 100) / 100;

/** Pede a posição ao browser; rejeita se não houver GPS ou se a pessoa recusar. */
function obterPosicao() {
  return new Promise((resolve, reject) => {
    if (!globalThis.navigator?.geolocation) {
      reject(new Error('sem GPS'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: arredondar(coords.latitude), longitude: arredondar(coords.longitude) }),
      reject,
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
    );
  });
}

/** @param {{ preferencias: object }} props  preferencias = PreferenciasVista (localizacaoAtiva, cidade) */
export function LocalizacaoPerfil({ preferencias }) {
  const api = useApi();
  const [usarGps, setUsarGps] = useState(Boolean(preferencias.localizacaoAtiva));
  const [cidade, setCidade] = useState(preferencias.cidade ?? '');
  const [guardada, setGuardada] = useState({
    localizacaoAtiva: Boolean(preferencias.localizacaoAtiva),
    cidade: preferencias.cidade ?? null,
  });
  const [aGuardar, setAGuardar] = useState(false);
  const [erroCidade, setErroCidade] = useState(null);
  const [erro, setErro] = useState(null);
  const [guardado, setGuardado] = useState(false);

  function escolherModo(gps) {
    setUsarGps(gps);
    setErro(null);
    setErroCidade(null);
    setGuardado(false);
  }

  async function guardar(evento) {
    evento.preventDefault();
    if (aGuardar) return;
    setErro(null);
    setErroCidade(null);
    setGuardado(false);

    let pedido;
    if (usarGps) {
      setAGuardar(true);
      try {
        pedido = { localizacaoAtiva: true, ...(await obterPosicao()) };
      } catch {
        // Permissão recusada ou sem GPS: a pessoa escreve a cidade (US16)
        setUsarGps(false);
        setErro(MENSAGEM_SEM_GPS);
        setAGuardar(false);
        return;
      }
    } else {
      const limpa = cidade.trim();
      if (!limpa) return setErroCidade('Escreve a tua cidade.');
      if (limpa.length > MAX_CIDADE) return setErroCidade(`A cidade tem de ter no máximo ${MAX_CIDADE} caracteres.`);
      pedido = { localizacaoAtiva: false, cidade: limpa };
      setAGuardar(true);
    }

    try {
      const resposta = await api.conta.guardarLocalizacao(pedido);
      setGuardada(resposta);
      if (resposta.cidade) setCidade(resposta.cidade);
      setGuardado(true);
    } catch (e) {
      if (e instanceof ErroApi && e.erroDoCampo('cidade')) setErroCidade(e.erroDoCampo('cidade'));
      else setErro(e instanceof ErroApi ? e.message : MENSAGEM_ERRO);
    } finally {
      setAGuardar(false);
    }
  }

  const atual = guardada.localizacaoAtiva
    ? 'A usar a tua localização atual.'
    : guardada.cidade
      ? `A usar a cidade: ${guardada.cidade}.`
      : 'Ainda não escolheste uma localização.';

  return (
    <Cartao as="section" className={estilos.secao} aria-labelledby="localizacao-titulo">
      <h2 id="localizacao-titulo" className={estilos.secaoTitulo}>
        Localização
      </h2>
      <p className={estilos.ajuda}>Serve para a meteorologia do ecrã Hoje. {atual}</p>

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
            <input
              id="perfil-cidade"
              className={estilos.campo}
              value={cidade}
              maxLength={MAX_CIDADE}
              autoComplete="address-level2"
              placeholder="Ex.: Ponta Delgada"
              onChange={(evento) => {
                setCidade(evento.target.value);
                setErroCidade(null);
              }}
              aria-invalid={erroCidade ? true : undefined}
              aria-describedby={erroCidade ? 'erro-perfil-cidade' : undefined}
            />
            {erroCidade && (
              <p id="erro-perfil-cidade" className={estilos.erroCampo} role="alert">
                {erroCidade}
              </p>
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
          <Botao type="submit" disabled={aGuardar}>
            {aGuardar ? 'A guardar…' : 'Guardar localização'}
          </Botao>
        </div>
      </form>
    </Cartao>
  );
}