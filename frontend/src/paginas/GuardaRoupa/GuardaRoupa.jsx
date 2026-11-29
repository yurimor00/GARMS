// Guarda-roupa (rota /wardrobe). Provisório: F1 (SCRUM-111) e, depois, os filtros F7 (SCRUM-117).
import { Botao, CabecalhoPagina, EmConstrucao } from '../../componentes';

export function GuardaRoupa() {
  return (
    <>
      <CabecalhoPagina titulo="Guarda-roupa" acao={<Botao para="/pieces/new">Adicionar peça</Botao>} />
      <EmConstrucao
        ticket="SCRUM-111 (F1)"
        descricao="Grelha das peças com miniaturas e paginação (api.pecas.listar), estado vazio e acesso ao detalhe."
      />
    </>
  );
}
