// Ecrã Hoje (rota /). Provisório: a página a sério é a F5 (SCRUM-115).
// Já mostra o padrão que TODAS as páginas devem seguir: useApi() + usePedido() + os três estados.
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, CabecalhoPagina, Cartao, EmConstrucao, EstadoErro } from '../../componentes';
import estilos from './Hoje.module.css';

/** Número do contador, ou «—» se não houver (com um título que explica porquê ao passar o rato). */
function Contador({ valor }) {
  if (valor === undefined || valor === null) {
    return <strong title="Não foi possível obter este número agora">—</strong>;
  }
  return <strong>{valor}</strong>;
}

export function Hoje() {
  const api = useApi();
  const { dados: conta, erro, aCarregar, recarregar } = usePedido(() => api.conta.obter(), []);

  if (aCarregar) return <ACarregar />;
  if (erro) return <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />;

  const primeiroNome = conta.nome.split(' ')[0];
  // contadores = null quando a EAPI não os conseguiu obter (contrato 2.0.3): mostra «—», não 0
  const { contadores } = conta;
  return (
    <>
      <CabecalhoPagina titulo={`Olá, ${primeiroNome}`} subtitulo="O que vestir hoje?" />
      <div className={estilos.contadores}>
        <Cartao><Contador valor={contadores?.pecas} /> peças</Cartao>
        <Cartao><Contador valor={contadores?.conjuntos} /> conjuntos</Cartao>
        <Cartao><Contador valor={contadores?.usos} /> utilizações</Cartao>
      </div>
      <EmConstrucao
        ticket="SCRUM-115 (F5)"
        descricao="Tempo de hoje, sugestão do dia com os motivos, «Vestir isto» e «Trocar», e os estados «Meteorologia indisponível» e «Escolher cidade»."
      />
    </>
  );
}
