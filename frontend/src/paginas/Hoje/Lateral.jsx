// Coluna da direita do ecrã Hoje, só no desktop (F5, SCRUM-115). Ecrã do Figma: Desktop – Today («Coming up» e StyleCard).
// «Em breve» só aparece quando há próximos eventos: sem Planner PAPI, o /today devolve proximosEventos = []
// (decisão «Today sem Recommendation Service»), e o cartão fica escondido.
import { Link } from 'react-router-dom';
import { ESTILOS } from '../Perfil/partilhado.js';
import iconePaleta from './icones/paleta.svg';
import estilos from './Hoje.module.css';

const NOME_ESTILO = Object.fromEntries(ESTILOS.map(({ valor, nome }) => [valor, nome]));

/** «sex. 12 · 20:00» a partir de dataEvento (AAAA-MM-DD) e horaInicio (HH:MM, opcional). */
function quando({ dataEvento, horaInicio }) {
  const data = new Date(`${dataEvento}T00:00:00`);
  const dia = new Intl.DateTimeFormat('pt-PT', { weekday: 'short', day: 'numeric' }).format(data);
  return horaInicio ? `${dia} · ${horaInicio.slice(0, 5)}` : dia;
}

/** @param {{ eventos: object[] }} props  Evento do contrato (idEvento, titulo, dataEvento, horaInicio, …) */
function EmBreve({ eventos }) {
  return (
    <section className={estilos.secao} aria-labelledby="em-breve-titulo">
      <h2 id="em-breve-titulo" className={estilos.secaoTitulo}>
        Em breve
      </h2>
      <ul className={estilos.listaEventos}>
        {eventos.map((evento) => (
          <li key={evento.idEvento} className={estilos.evento}>
            <span className={estilos.eventoMarca} aria-hidden="true" />
            <span>
              <span className={estilos.eventoTitulo}>{evento.titulo}</span>
              <span className={estilos.eventoQuando}>{quando(evento)}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Estilos preferidos e favoritos (GET /me/preferences), com «Editar» para o Perfil. */
function CartaoEstilo({ preferencias, contadores }) {
  const nomes = (preferencias.estilos ?? []).map((e) => NOME_ESTILO[e] ?? e);
  const detalhes = [];
  if (preferencias.favoritos) detalhes.push(`${preferencias.favoritos.pecas} peças favoritas`);
  if (contadores) detalhes.push(`${contadores.conjuntos} conjuntos`);
  return (
    <div className={estilos.cartaoEstilo}>
      <span className={estilos.cartaoEstiloIcone}>
        <img src={iconePaleta} alt="" width="18" height="18" />
      </span>
      <span className={estilos.cartaoEstiloTexto}>
        <span className={estilos.eventoTitulo}>{nomes.length ? nomes.join(' · ') : 'Sem estilos preferidos'}</span>
        {detalhes.length > 0 && <span className={estilos.eventoQuando}>{detalhes.join(' · ')}</span>}
      </span>
      <Link to="/profile" className={estilos.ligacao}>
        Editar
      </Link>
    </div>
  );
}

/** @param {{ eventos: object[], preferencias: object | null, contadores: object | null }} props */
export function Lateral({ eventos, preferencias, contadores }) {
  if (!eventos.length && !preferencias) return null;
  return (
    <aside className={estilos.lateral} aria-label="Resumo">
      {eventos.length > 0 && <EmBreve eventos={eventos} />}
      {preferencias && <CartaoEstilo preferencias={preferencias} contadores={contadores} />}
    </aside>
  );
}
