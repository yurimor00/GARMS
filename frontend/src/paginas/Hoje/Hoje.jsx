// Ecrã Hoje (rota /). Provisório: a página a sério é a F5 (SCRUM-115).
// Já mostra o padrão que TODAS as páginas devem seguir: useApi() + usePedido() + os três estados.
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, CabecalhoPagina, Cartao, EmConstrucao, EstadoErro } from '../../componentes';
import estilos from './Hoje.module.css';

export function Hoje() {
  const api = useApi();
  const { dados: conta, erro, aCarregar, recarregar } = usePedido(() => api.conta.obter(), []);

  if (aCarregar) return <ACarregar />;
  if (erro) return <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />;

  const primeiroNome = conta.nome.split(' ')[0];
  return (
    <>
      <CabecalhoPagina titulo={`Olá, ${primeiroNome}`} subtitulo="O que vestir hoje?" />
      <div className={estilos.contadores}>
        <Cartao><strong>{conta.contadores.pecas}</strong> peças</Cartao>
        <Cartao><strong>{conta.contadores.conjuntos}</strong> conjuntos</Cartao>
        <Cartao><strong>{conta.contadores.usos}</strong> utilizações</Cartao>
      </div>
      <EmConstrucao
        ticket="SCRUM-115 (F5)"
        descricao="Tempo de hoje, sugestão do dia com os motivos, «Vestir isto» e «Trocar», e os estados «Meteorologia indisponível» e «Escolher cidade»."
      />
    </>
  );
}
