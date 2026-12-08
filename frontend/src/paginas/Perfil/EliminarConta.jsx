// Opção «Eliminar conta» do Perfil (SCRUM-99, PER-08, UC-35, US24, NFR-05/RGPD).
// O contrato exige um login recente (a EAPI recusa se a claim auth_time tiver mais de 5 minutos), por isso
// a eliminação faz-se em dois passos:
//   1. A pessoa confirma que quer eliminar (escreve ELIMINAR) e a app volta a pedir o login ao Auth0
//      (prompt=login). Depois do login, o Auth0 volta a /profile?eliminar=confirmar.
//   2. Com o login acabado de fazer, a pessoa confirma outra vez e a app chama DELETE /me.
//      Se correr bem (204), termina a sessão e volta à página inicial.
import { useAuth0 } from '@auth0/auth0-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi, REAUTENTICACAO_NECESSARIA } from '../../api/cliente.js';
import { Botao } from '../../componentes';
import estilos from './Perfil.module.css';

const PALAVRA_CONFIRMACAO = 'ELIMINAR';
const PASSO_CONFIRMAR = 'confirmar';
const MENSAGEM_ERRO = 'Não foi possível eliminar a tua conta. Tenta de novo.';

export function EliminarConta() {
  const api = useApi();
  const { loginWithRedirect, logout } = useAuth0();
  const [parametros, setParametros] = useSearchParams();
  const [aConfirmar, setAConfirmar] = useState(false);
  const [palavra, setPalavra] = useState('');
  const [aEliminar, setAEliminar] = useState(false);
  const [erro, setErro] = useState(null);
  // O login já não é recente (a pessoa demorou mais de 5 minutos a confirmar): é preciso entrar outra vez
  const [loginExpirado, setLoginExpirado] = useState(false);

  // Passo 2: a pessoa voltou do login recente e só falta a confirmação final
  const loginFeito = parametros.get('eliminar') === PASSO_CONFIRMAR;

  function cancelar() {
    setAConfirmar(false);
    setPalavra('');
    setErro(null);
    setLoginExpirado(false);
    if (loginFeito) {
      const semPasso = new URLSearchParams(parametros);
      semPasso.delete('eliminar');
      setParametros(semPasso, { replace: true });
    }
  }

  // Passo 1: pede outra vez o login ao Auth0 (o contrato exige um login com menos de 5 minutos)
  function pedirLogin() {
    loginWithRedirect({
      authorizationParams: { prompt: 'login' },
      appState: { returnTo: `/profile?eliminar=${PASSO_CONFIRMAR}` },
    });
  }

  async function eliminar() {
    if (aEliminar) return;
    setAEliminar(true);
    setErro(null);
    setLoginExpirado(false);
    try {
      await api.conta.eliminar();
      logout({ logoutParams: { returnTo: window.location.origin } });
    } catch (e) {
      // 401 REAUTENTICACAO_NECESSARIA (login com mais de 5 min), 502 AUTH_INDISPONIVEL (nada foi apagado), 503…
      setErro(e instanceof ErroApi ? e.message : MENSAGEM_ERRO);
      setLoginExpirado(e instanceof ErroApi && e.codigo === REAUTENTICACAO_NECESSARIA);
      setAEliminar(false);
    }
  }

  return (
    <section className={estilos.zonaPerigo} aria-labelledby="eliminar-titulo">
      <h2 id="eliminar-titulo">Eliminar conta</h2>
      <p>
        Apaga a tua conta e todos os teus dados: perfil, preferências, peças e fotos, conjuntos, histórico e
        eventos. <strong>Não é possível recuperar.</strong> Se quiseres guardar uma cópia, descarrega primeiro os teus
        dados.
      </p>

      {loginFeito ? (
        <div className={estilos.confirmacao}>
          <p>Confirma que queres eliminar a tua conta para sempre.</p>
          <div className={estilos.acoes}>
            {loginExpirado ? (
              <Botao variante="perigo" onClick={pedirLogin}>
                Iniciar sessão outra vez
              </Botao>
            ) : (
              <Botao variante="perigo" onClick={eliminar} disabled={aEliminar}>
                {aEliminar ? 'A eliminar…' : 'Eliminar a minha conta'}
              </Botao>
            )}
            <Botao variante="secundario" onClick={cancelar} disabled={aEliminar}>
              Cancelar
            </Botao>
          </div>
        </div>
      ) : aConfirmar ? (
        <div className={estilos.confirmacao}>
          <label htmlFor="eliminar-palavra">
            Para continuar, escreve <strong>{PALAVRA_CONFIRMACAO}</strong>. A seguir vais ter de iniciar sessão outra
            vez.
          </label>
          <input
            id="eliminar-palavra"
            className={estilos.campo}
            value={palavra}
            onChange={(evento) => setPalavra(evento.target.value)}
            autoComplete="off"
          />
          <div className={estilos.acoes}>
            <Botao variante="perigo" onClick={pedirLogin} disabled={palavra.trim() !== PALAVRA_CONFIRMACAO}>
              Continuar
            </Botao>
            <Botao variante="secundario" onClick={cancelar}>
              Cancelar
            </Botao>
          </div>
        </div>
      ) : (
        <Botao variante="perigo" onClick={() => setAConfirmar(true)}>
          Eliminar conta
        </Botao>
      )}

      {erro && <p role="alert">{erro}</p>}
    </section>
  );
}