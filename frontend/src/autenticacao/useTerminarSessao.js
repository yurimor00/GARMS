// Terminar sessão sem corrida com o login (SCRUM-110).
// O logout do Auth0 apaga primeiro o token no browser e só depois redireciona para o Auth0. Se nesse
// intervalo um pedido à API perguntar pelo token, a sessão fica vazia e, numa rota privada, o
// ExigirSessao abria um login novo, que às vezes ganhava ao logout. Por isso vai-se primeiro para «/»,
// que sem sessão mostra a página inicial pública, e só depois se chama o logout.
import { useAuth0 } from '@auth0/auth0-react';
import { useNavigate } from 'react-router-dom';

export function useTerminarSessao() {
  const { logout } = useAuth0();
  const navegar = useNavigate();
  return () => {
    navegar('/', { replace: true });
    logout({ logoutParams: { returnTo: window.location.origin } });
  };
}
