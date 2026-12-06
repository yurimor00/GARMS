// Secções «Sugestões» e «Notificações» do Perfil (F6, SCRUM-116).
//   PreferenciasPerfil: até 3 estilos e as opções das sugestões → PER-05 PUT /me/preferences
//   NotificacoesPerfil: um interruptor que guarda logo → PER-06 PUT /me/notifications
import { useState } from 'react';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi } from '../../api/cliente.js';
import { Botao, Cartao } from '../../componentes';
import estilos from './Perfil.module.css';

export const MAX_ESTILOS = 3;
const MENSAGEM_ERRO = 'Não foi possível guardar. Tenta de novo.';

/** Estilos do contrato (Estilo) e como aparecem na interface. */
const ESTILOS = [
  { valor: 'casual', nome: 'Casual' },
  { valor: 'minimalista', nome: 'Minimalista' },
  { valor: 'classico', nome: 'Clássico' },
  { valor: 'elegante', nome: 'Elegante' },
  { valor: 'desportivo', nome: 'Desportivo' },
  { valor: 'streetwear', nome: 'Streetwear' },
  { valor: 'boho', nome: 'Boho' },
];

/** Opções das sugestões (PreferenciasEstilo). */
const OPCOES = [
  { campo: 'priorizarFavorito', nome: 'Dar prioridade às peças favoritas' },
  { campo: 'evitarRepeticao', nome: 'Evitar repetir o que usei há pouco' },
  { campo: 'aprenderComUso', nome: 'Aprender com o que uso' },
];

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
    <Cartao as="section" className={estilos.secao} aria-labelledby="sugestoes-titulo">
      <h2 id="sugestoes-titulo" className={estilos.secaoTitulo}>
        Sugestões
      </h2>
      <form className={estilos.formulario} onSubmit={guardar} noValidate>
        <fieldset className={estilos.grupo} aria-describedby="estilos-ajuda">
          <legend className={estilos.rotulo}>O teu estilo</legend>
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

        <fieldset className={estilos.grupo}>
          <legend className={estilos.rotulo}>Como escolher as sugestões</legend>
          {OPCOES.map(({ campo, nome }) => (
            <label key={campo} className={estilos.interruptor}>
              <input type="checkbox" checked={valores[campo]} onChange={(evento) => mudar({ [campo]: evento.target.checked })} />
              {nome}
            </label>
          ))}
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

/** @param {{ ativas: boolean }} props */
export function NotificacoesPerfil({ ativas }) {
  const api = useApi();
  const [ligadas, setLigadas] = useState(Boolean(ativas));
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState(null);

  // Guarda logo ao mudar; se falhar, volta ao valor anterior
  async function alternar(evento) {
    const pedido = evento.target.checked;
    setLigadas(pedido);
    setErro(null);
    setAGuardar(true);
    try {
      const { notificacoesAtivas } = await api.conta.guardarNotificacoes(pedido);
      setLigadas(notificacoesAtivas);
    } catch (e) {
      setLigadas(!pedido);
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
      <label className={estilos.interruptor}>
        <input type="checkbox" checked={ligadas} onChange={alternar} disabled={aGuardar} />
        Receber notificações (sugestão do dia e alertas do tempo)
      </label>
      {erro && (
        <p className={estilos.erroCampo} role="alert">
          {erro}
        </p>
      )}
    </Cartao>
  );
}