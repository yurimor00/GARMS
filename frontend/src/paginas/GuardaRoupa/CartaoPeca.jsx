// Cartão de uma peça na grelha do guarda-roupa (F1, SCRUM-111). Ecrã do Figma: Wardrobe (PieceCard).
// Recebe uma PecaResumo (WDB-01) e leva ao detalhe da peça (F2, /pieces/{idPeca}).
import { Link } from 'react-router-dom';
import estilos from './GuardaRoupa.module.css';

const NOMES_ESTACOES = { primavera: 'Primavera', verao: 'Verão', outono: 'Outono', inverno: 'Inverno' };
const ESTACOES = Object.keys(NOMES_ESTACOES); // pela ordem do ano

/** «Primavera, Verão»; com as quatro estações, «Todo o ano». */
function textoEstacoes(estacao = []) {
  if (ESTACOES.every((e) => estacao.includes(e))) return 'Todo o ano';
  return ESTACOES.filter((e) => estacao.includes(e))
    .map((e) => NOMES_ESTACOES[e])
    .join(', ');
}

export function CartaoPeca({ peca }) {
  const { idPeca, nome, categoria, estacao, corCodigo, miniaturaUrl } = peca;
  return (
    <Link to={`/pieces/${idPeca}`} className={estilos.cartao}>
      {/* Sem miniatura (ainda a processar ou falhou), fica o quadrado com a cor da peça */}
      <span className={estilos.imagem} style={{ backgroundColor: corCodigo }}>
        {miniaturaUrl && (
          // alt vazio: o nome da peça já está escrito no cartão, o leitor de ecrã não o repete
          <img src={miniaturaUrl} alt="" width="200" height="200" loading="lazy" decoding="async" />
        )}
      </span>
      <span className={estilos.nome}>{nome}</span>
      <span className={estilos.detalhes}>
        {categoria.nome} · {textoEstacoes(estacao)}
      </span>
    </Link>
  );
}
