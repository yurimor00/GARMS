// Faixa dos alertas meteorológicos no topo de todas as páginas (SUG-06, SCRUM-103).
// Só mostra: os alertas chegam pelo /ws (useAlertasMeteo). Rótulo fixo «Alerta meteorológico»; o título e a descrição
// aparecem como o fornecedor (Tomorrow.io) os manda, sem tradução (decisão «Falhas e detalhes dos alertas»).
// Por baixo do título, quando é: «Previsto a partir das 15:00» ou «Em curso até às 18:00» (descreverQuando).
import { descreverQuando } from '../tempoReal/alertas.js';
import estilos from './FaixaAlertas.module.css';

export const ROTULO_ALERTA = 'Alerta meteorológico';

/**
 * @param {{ alertas: { alertId: string, fase: string, titulo: string, descricao: string | null, inicio: string | null,
 *   fim: string | null }[], aoEsconder: (alertId: string) => void }} props
 */
export function FaixaAlertas({ alertas, aoEsconder }) {
  if (alertas.length === 0) return null;
  return (
    <section className={estilos.faixa} aria-label="Alertas meteorológicos">
      {alertas.map(({ alertId, fase, titulo, descricao, inicio, fim }) => (
        // role="alert": o leitor de ecrã anuncia o alerta quando aparece
        <div key={alertId} className={estilos.alerta} role="alert">
          <svg className={estilos.icone} viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
          </svg>
          <div className={estilos.texto}>
            <p className={estilos.rotulo}>{ROTULO_ALERTA}</p>
            <p className={estilos.titulo}>{titulo}</p>
            <p className={estilos.quando}>{descreverQuando({ fase, inicio, fim })}</p>
            {descricao && <p className={estilos.descricao}>{descricao}</p>}
          </div>
          <button type="button" className={estilos.fechar} onClick={() => aoEsconder(alertId)}
            aria-label={`Esconder alerta: ${titulo}`}>
            ×
          </button>
        </div>
      ))}
    </section>
  );
}
