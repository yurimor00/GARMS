// Perfil (rota /profile), F6 (SCRUM-116): dados da conta, foto, estilo, notificações e
// localização. Carrega ACC-04 GET /me e PER-04 GET /me/preferences ao mesmo tempo.
// Também aqui: «Descarregar os meus dados» (SCRUM-98), «Eliminar conta» (SCRUM-99) e «Terminar sessão» (SCRUM-110).
import { useAuth0 } from '@auth0/auth0-react';
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { useTerminarSessao } from '../../autenticacao/useTerminarSessao.js';
import { ACarregar, Botao, CabecalhoPagina, EstadoErro } from '../../componentes';
import { ContaPerfil } from './ContaPerfil.jsx';
import { DescarregarDados } from './DescarregarDados.jsx';
import { EliminarConta } from './EliminarConta.jsx';
import { LocalizacaoPerfil } from './LocalizacaoPerfil.jsx';
import { NotificacoesPerfil, PreferenciasPerfil } from './PreferenciasPerfil.jsx';
import estilos from './Perfil.module.css';

export function Perfil() {
  const { user } = useAuth0();
  const terminarSessao = useTerminarSessao();
  const api = useApi();
  const { dados, erro, aCarregar, recarregar } = usePedido(
    () => Promise.all([api.conta.obter(), api.conta.obterPreferencias()]),
    [],
  );

  // Três grupos: conta, preferências e ações da conta. No mobile ficam por esta ordem, um por baixo do
  // outro; no desktop a conta e as ações ficam à esquerda e as preferências ocupam a coluna da direita.
  let conta = null;
  let preferenciasSecoes;
  if (aCarregar) preferenciasSecoes = <ACarregar texto="A carregar o perfil…" />;
  else if (erro) {
    preferenciasSecoes = (
      <EstadoErro titulo="Não foi possível carregar o perfil" erro={erro} aoTentarDeNovo={recarregar} />
    );
  } else {
    const [dadosConta, preferencias] = dados;
    conta = <ContaPerfil conta={dadosConta} favoritos={preferencias.favoritos} />;
    preferenciasSecoes = (
      <>
        <PreferenciasPerfil preferencias={preferencias} />
        <NotificacoesPerfil ativas={preferencias.notificacoesAtivas} />
        <LocalizacaoPerfil preferencias={preferencias} />
      </>
    );
  }

  return (
    <>
      <CabecalhoPagina titulo="Perfil" subtitulo={user?.email} />
      <div className={estilos.grelha}>
        {conta && <div className={estilos.grupoConta}>{conta}</div>}
        <div className={estilos.grupoPreferencias}>{preferenciasSecoes}</div>
        <div className={estilos.grupoAcoes}>
          <DescarregarDados />
          <EliminarConta />
          <div className={estilos.sair}>
            {/* Logout do Auth0 (termina a sessão lá também) e volta à página inicial pública */}
            <Botao variante="secundario" onClick={terminarSessao}>
              Terminar sessão
            </Botao>
          </div>
        </div>
      </div>
    </>
  );
}