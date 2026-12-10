// Secções «O teu estilo» e «Notificações» do Perfil (F6, SCRUM-116).
//   PreferenciasPerfil: até 3 estilos → PER-05 PUT /me/preferences
//     Sem Recommendation Service (fora da entrega), as opções das sugestões (priorizarFavorito, evitarRepeticao,
//     aprenderComUso) não aparecem (#74). O PUT exige-as, por isso são enviadas tal como vieram do GET.
//   NotificacoesPerfil: dois interruptores independentes → SCRUM-97 / PER-06 PUT /me/notifications
import { useState } from 'react';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi } from '../../api/cliente.js';
import { Botao, Cartao } from '../../componentes';
import estilos from './Perfil.module.css';
import { ESTILOS } from './partilhado.js';

export const MAX_ESTILOS = 3;
const MENSAGEM_ERRO = 'Não foi possível guardar. Tenta de novo.';

/** @param {{ preferencias: object }} props  preferencias = PreferenciasVista (GET /me/preferences) */
export function PreferenciasPerfil({ preferencias }) {
  const api = useApi();
  const [valores, setValores] = useState({
    estilos: preferencias.estilos ?? [],
    priorizarFavorito: Boolean(preferencias.priorizarFavorito),
    evitarRepeticao: Boolean(preferencias.evitarRepeticao),
    aprenderComUso: Boolean(preferencias.aprenderComUso),
  });
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState(null);
  const [guardado, setGuardado] = useState(false);

  const mudar = (alteracao) => {
    setValores((atuais) => ({ ...atuais, ...alteracao }));
    setGuardado(false);
    setErro(null);
  };

  function alternarEstilo(valor) {
    const { estilos: escolhidos } = valores;
    if (escolhidos.includes(valor)) mudar({ estilos: escolhidos.filter((e) => e !== valor) });
    else if (escolhidos.length < MAX_ESTILOS) mudar({ estilos: [...escolhidos, valor] });
  }

  async function guardar(evento) {
    evento.preventDefault();
    if (aGuardar) return;
    setAGuardar(true);
    setErro(null);
    try {
      const resposta = await api.conta.guardarPreferencias(valores);
      setValores((atuais) => ({ ...atuais, ...resposta }));
      setGuardado(true);
    } catch (e) {
      // 422: «no máximo 3 estilos», «estilo inválido»…
      setErro(e instanceof ErroApi ? (e.erroDoCampo('estilos') ?? e.message) : MENSAGEM_ERRO);
    } finally {
      setAGuardar(false);
    }
  }

  const cheio = valores.estilos.length >= MAX_ESTILOS;

  return (
    <Cartao as="section" className={estilos.secao} aria-labelledby="estilo-titulo">
      <h2 id="estilo-titulo" className={estilos.secaoTitulo}>
        O teu estilo
      </h2>
      <form className={estilos.formulario} onSubmit={guardar} noValidate>
        <fieldset className={estilos.grupo} aria-describedby="estilos-ajuda">
          <legend className={estilos.rotulo}>Estilos preferidos</legend>
          <p id="estilos-ajuda" className={estilos.ajuda}>
            Escolhe até {MAX_ESTILOS} estilos ({valores.estilos.length} de {MAX_ESTILOS}).
          </p>
          <div className={estilos.chips}>
            {ESTILOS.map(({ valor, nome }) => {
              const escolhido = valores.estilos.includes(valor);
              return (
                <label key={valor} className={estilos.chip}>
                  <input
                    type="checkbox"
                    checked={escolhido}
                    disabled={!escolhido && cheio}
                    onChange={() => alternarEstilo(valor)}
                  />
                  {nome}
                </label>
              );
            })}
          </div>
        </fieldset>

        {erro && (
          <p className={estilos.erroCampo} role="alert">
            {erro}
          </p>
        )}
        {guardado && (
          <p className={estilos.sucesso} role="status">
            Preferências guardadas.
          </p>
        )}
        <div>
          <Botao type="submit" disabled={aGuardar}>
            {aGuardar ? 'A guardar…' : 'Guardar preferências'}
          </Botao>
        </div>
      </form>
    </Cartao>
  );
}

const OPCOES_NOTIFICACOES = [
  { campo: 'notificacoesAtivas', nome: 'Receber alertas meteorológicos' },
  { campo: 'lembretesEventosAtivos', nome: 'Receber lembretes de eventos' },
];

/** @param {{ ativas: boolean, lembretesEventosAtivos?: boolean }} props */
export function NotificacoesPerfil({ ativas, lembretesEventosAtivos }) {
  const api = useApi();
  const [ligadas, setLigadas] = useState({
    notificacoesAtivas: Boolean(ativas),
    lembretesEventosAtivos: Boolean(lembretesEventosAtivos),
  });
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState(null);

  // Cada pedido altera apenas um campo; se falhar, reverte esse campo.
  async function alternar(campo, pedido) {
    if (aGuardar) return;
    const anterior = ligadas[campo];
    setLigadas((atuais) => ({ ...atuais, [campo]: pedido }));
    setErro(null);
    setAGuardar(true);
    try {
      const guardadas = await api.conta.guardarNotificacoes({ [campo]: pedido });
      setLigadas((atuais) => ({ ...atuais, [campo]: guardadas[campo] }));
    } catch (e) {
      setLigadas((atuais) => ({ ...atuais, [campo]: anterior }));
      setErro(e instanceof ErroApi ? e.message : MENSAGEM_ERRO);
    } finally {
      setAGuardar(false);
    }
  }

  return (
    <Cartao as="section" className={estilos.secao} aria-labelledby="notificacoes-titulo">
      <h2 id="notificacoes-titulo" className={estilos.secaoTitulo}>
        Notificações
      </h2>
      {OPCOES_NOTIFICACOES.map(({ campo, nome }) => (
        <label
          key={campo}
          className={`${estilos.interruptor} ${estilos.interruptorNotificacao}`}
        >
          <input
            type="checkbox"
            role="switch"
            checked={ligadas[campo]}
            onChange={(evento) => alternar(campo, evento.target.checked)}
            disabled={aGuardar}
          />

          <span
            className={estilos.pistaNotificacao}
            aria-hidden="true"
          />

          <span>{nome}</span>
        </label>
      ))}
      <p className={estilos.ajuda}>
        Os lembretes de eventos estarão disponíveis quando o planeamento de eventos estiver ativo.
      </p>
      {erro && (
        <p className={estilos.erroCampo} role="alert">
          {erro}
        </p>
      )}
    </Cartao>
  );
}
