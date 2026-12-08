// Ecrã Hoje (rota /), F5 SCRUM-115. Ecrãs do Figma: Today, Today – Weather unavailable, Today – Location denied
// (mobile) e Desktop – Today. Contrato: GET /today (SUG-01), openapi.yaml 2.0.8.
// Decisão «Today sem Recommendation Service»: cada parte falha sozinha (regra 7).
// - tempo: meteorologia, ou «Meteorologia indisponível» (null), ou «Localização desligada» (422 SEM_LOCALIZACAO);
// - sugestão do dia: o cartão, ou os conjuntos guardados quando vem null;
// - desktop: coluna «Em breve» (só com eventos) e o cartão dos estilos.
// O nome e os contadores vêm do /me (contadores = null mostra «—»), e o estilo do /me/preferences.
import { useState } from 'react';
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, CabecalhoPagina, Cartao, EstadoErro } from '../../componentes';
import { SemLocalizacao, Tempo, TempoIndisponivel } from './CartaoTempo.jsx';
import { Lateral } from './Lateral.jsx';
import { CartaoSugestao, ConjuntosGuardados } from './Sugestao.jsx';
import estilos from './Hoje.module.css';

/** Número do contador, ou «—» se não houver (com um título que explica porquê ao passar o rato). */
function Contador({ valor }) {
  if (valor === undefined || valor === null) {
    return <strong title="Não foi possível obter este número agora">—</strong>;
  }
  return <strong>{valor}</strong>;
}

/** «segunda-feira, 9 de novembro» */
const dataDeHoje = () =>
  new Intl.DateTimeFormat('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

/** Tempo e sugestão do /today, com os três estados do tempo. */
function ConteudoHoje({ hoje, erro, aCarregar, recarregar, preferencias }) {
  // «Tentar de novo» (SUG-03) só troca o cartão do tempo; um /today novo volta a usar a resposta dele
  const [tentativa, setTentativa] = useState({ hoje: null, meteorologia: null });
  const meteorologia = tentativa.hoje === hoje && tentativa.meteorologia ? tentativa.meteorologia : hoje?.meteorologia;

  if (aCarregar && !hoje) return <ACarregar />;
  if (erro?.estado === 422 && erro.codigo === 'SEM_LOCALIZACAO') {
    return (
      <>
        <SemLocalizacao aoGuardar={recarregar} />
        <ConjuntosGuardados />
      </>
    );
  }
  if (erro) return <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />;

  return (
    <>
      {meteorologia ? (
        <Tempo meteorologia={meteorologia} preferencias={preferencias} />
      ) : (
        <TempoIndisponivel aoObter={(previsao) => setTentativa({ hoje, meteorologia: previsao })} />
      )}
      {hoje.sugestao ? <CartaoSugestao key={hoje.sugestao.idSugestao} sugestao={hoje.sugestao} /> : <ConjuntosGuardados />}
    </>
  );
}

export function Hoje() {
  const api = useApi();
  const { dados: conta, erro, aCarregar, recarregar: recarregarConta } = usePedido(() => api.conta.obter(), []);
  const pedidoHoje = usePedido(() => api.hoje.obter(), []);
  // As preferências só servem para o nome do local e o cartão dos estilos: se falharem, o ecrã continua
  const { dados: preferencias, recarregar: recarregarPreferencias } = usePedido(() => api.conta.obterPreferencias(), []);

  if (aCarregar) return <ACarregar />;
  if (erro) return <EstadoErro erro={erro} aoTentarDeNovo={recarregarConta} />;

  const primeiroNome = conta.nome.split(' ')[0];
  // contadores = null quando a EAPI não os conseguiu obter (contrato 2.0.3): mostra «—», não 0
  const { contadores } = conta;
  const recarregarHoje = () => {
    recarregarPreferencias(); // a localização mudou: o nome do local também
    pedidoHoje.recarregar();
  };

  return (
    <>
      <CabecalhoPagina titulo={`Olá, ${primeiroNome}`} subtitulo={dataDeHoje()} />
      <div className={estilos.contadores}>
        <Cartao><Contador valor={contadores?.pecas} /> peças</Cartao>
        <Cartao><Contador valor={contadores?.conjuntos} /> conjuntos</Cartao>
        <Cartao><Contador valor={contadores?.usos} /> utilizações</Cartao>
      </div>
      <div className={estilos.grelha}>
        <div className={estilos.principal}>
          <ConteudoHoje
            hoje={pedidoHoje.dados}
            erro={pedidoHoje.erro}
            aCarregar={pedidoHoje.aCarregar}
            recarregar={recarregarHoje}
            preferencias={preferencias}
          />
        </div>
        <Lateral eventos={pedidoHoje.dados?.proximosEventos ?? []} preferencias={preferencias} contadores={contadores} />
      </div>
    </>
  );
}
