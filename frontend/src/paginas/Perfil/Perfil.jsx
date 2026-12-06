// Perfil (rota /profile). Provisório: F6 (SCRUM-116). O «Terminar sessão» já funciona (SCRUM-110).
import { useAuth0 } from '@auth0/auth0-react';
import { Botao, CabecalhoPagina, EmConstrucao } from '../../componentes';
import estilos from './Perfil.module.css';
import { DescarregarDados } from './DescarregarDados.jsx';
import { EliminarConta } from './EliminarConta.jsx';


export function Perfil() {
  const { user, logout } = useAuth0();
  return (
    <>
      <CabecalhoPagina titulo="Perfil" subtitulo={user?.email} />
      <EmConstrucao
        ticket="SCRUM-116 (F6)"
        descricao="Nome e foto, até 3 estilos, opções das sugestões, notificações e cidade (api.conta.*)."
      />
      <DescarregarDados />
      <EliminarConta />
      <div className={estilos.sair}>
        {/* Logout do Auth0 (termina a sessão lá também) e volta à app, que pede o login outra vez */}
        <Botao variante="secundario" onClick={() => logout({ logoutParams: { returnTo: window.location.origin } })}>
          Terminar sessão
        </Botao>
      </div>
    </>
  );
}
