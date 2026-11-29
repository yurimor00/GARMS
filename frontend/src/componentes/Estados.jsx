// Estados que todas as páginas têm de mostrar (CLAUDE.md: «estados vazios e de erro têm ecrã próprio»).
//   <ACarregar />                                     enquanto o pedido não responde
//   <EstadoVazio titulo texto acao={<Botao…/>} />     quando não há nada para mostrar
//   <EstadoErro erro={erro} aoTentarDeNovo={fn} />    quando o pedido falha
import estilos from './Estados.module.css';
import { Botao } from './Botao.jsx';

export function ACarregar({ texto = 'A carregar…' }) {
  return (
    <div className={estilos.estado} role="status" aria-live="polite">
      <span className={estilos.roda} aria-hidden="true" />
      <p className={estilos.texto}>{texto}</p>
    </div>
  );
}

export function EstadoVazio({ titulo, texto, acao, icone = '👕' }) {
  return (
    <div className={estilos.estado}>
      <span className={estilos.icone} aria-hidden="true">{icone}</span>
      <h2 className={estilos.titulo}>{titulo}</h2>
      {texto && <p className={estilos.texto}>{texto}</p>}
      {acao}
    </div>
  );
}

export function EstadoErro({ erro, titulo = 'Algo correu mal', aoTentarDeNovo }) {
  // 404 = não existe (ou não é do utilizador: a API responde sempre 404, NFR-05)
  const naoExiste = erro?.estado === 404;
  return (
    <div className={`${estilos.estado} ${estilos.erro}`} role="alert">
      <span className={estilos.icone} aria-hidden="true">{naoExiste ? '🔍' : '⚠️'}</span>
      <h2 className={estilos.titulo}>{naoExiste ? 'Não encontrado' : titulo}</h2>
      <p className={estilos.texto}>{erro?.message ?? 'Ocorreu um erro inesperado. Tenta de novo.'}</p>
      {aoTentarDeNovo && !naoExiste && (
        <Botao variante="secundario" onClick={aoTentarDeNovo}>
          Tentar de novo
        </Botao>
      )}
    </div>
  );
}
