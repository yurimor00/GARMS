// Rota que não existe.
import { Botao, EstadoVazio } from '../../componentes';

export function NaoEncontrada() {
  return (
    <EstadoVazio
      icone="🧭"
      titulo="Página não encontrada"
      texto="O endereço não existe ou mudou."
      acao={<Botao para="/">Voltar ao início</Botao>}
    />
  );
}
