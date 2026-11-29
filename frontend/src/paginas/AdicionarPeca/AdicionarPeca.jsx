// Adicionar peça (rota /pieces/new). Provisório: F3 (SCRUM-113).
import { CabecalhoPagina, EmConstrucao } from '../../componentes';

export function AdicionarPeca() {
  return (
    <>
      <CabecalhoPagina titulo="Adicionar peça" />
      <EmConstrucao
        ticket="SCRUM-113 (F3)"
        descricao="3 passos: foto (api.fotos.carregar), formulário e guardar (api.pecas.criar)."
      />
    </>
  );
}
