// Perfil (rota /profile), F6 (SCRUM-116): dados da conta, foto, preferências das sugestões, notificações e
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

  let secoes;
  if (aCarregar) secoes = <ACarregar texto="A carregar o perfil…" />;
  else if (erro) secoes = <EstadoErro titulo="Não foi possível carregar o perfil" erro={erro} aoTentarDeNovo={recarregar} />;
  else {
    const [conta, preferencias] = dados;
    secoes = (
      <div className={estilos.secoes}>
        <ContaPerfil conta={conta} favoritos={preferencias.favoritos} />
        <PreferenciasPerfil preferencias={preferencias} />
        <NotificacoesPerfil
          ativas={preferencias.notificacoesAtivas}
          lembretesEventosAtivos={preferencias.lembretesEventosAtivos}
        />
        <LocalizacaoPerfil preferencias={preferencias} />
      </div>
    );
  }

  return (
    <>
      <CabecalhoPagina titulo="Perfil" subtitulo={user?.email} />
      {secoes}
      <DescarregarDados />
      <EliminarConta />
      <div className={estilos.sair}>
        {/* Logout do Auth0 (termina a sessão lá também) e volta à página inicial pública */}
        <Botao variante="secundario" onClick={terminarSessao}>
          Terminar sessão
        </Botao>
      </div>
    </>
  );
}