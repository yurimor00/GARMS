// Opção «Descarregar os meus dados» do Perfil (SCRUM-98, PER-07, UC-34, RGPD): pede o JSON à API
// (GET /me/export) e entrega-o como ficheiro. A EAPI usa o utilizador do token, por isso só se exporta
// os dados de quem tem a sessão aberta.
import { useState } from 'react';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi } from '../../api/cliente.js';
import { Botao, Cartao } from '../../componentes';
import estilos from './Perfil.module.css';

const MENSAGEM_ERRO = 'Não foi possível descarregar os teus dados. Tenta de novo.';

/** Entrega o JSON ao browser como ficheiro (digital-wardrobe-<idUtilizador>.json, como no contrato). */
function guardarFicheiro(exportacao) {
  const blob = new Blob([JSON.stringify(exportacao, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const ligacao = document.createElement('a');
  ligacao.href = url;
  ligacao.download = `digital-wardrobe-${exportacao.conta.idUtilizador}.json`;
  document.body.append(ligacao);
  ligacao.click();
  ligacao.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function DescarregarDados() {
  const api = useApi();
  const [aDescarregar, setADescarregar] = useState(false);
  const [erro, setErro] = useState(null);

  async function descarregar() {
    if (aDescarregar) return;
    setADescarregar(true);
    setErro(null);
    try {
      guardarFicheiro(await api.conta.exportar());
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : MENSAGEM_ERRO);
    } finally {
      setADescarregar(false);
    }
  }

  return (
    <Cartao as="section" className={`${estilos.secao} ${estilos.privacidade}`} aria-labelledby="privacidade-titulo">
      <h2 id="privacidade-titulo" className={estilos.secaoTitulo}>
        Privacidade e dados
      </h2>
      <p>Descarrega uma cópia dos teus dados em JSON: perfil, preferências, peças (com o link das fotos), conjuntos, histórico e eventos.</p>
      <Botao variante="secundario" onClick={descarregar} disabled={aDescarregar}>
        {aDescarregar ? 'A preparar…' : 'Descarregar os meus dados'}
      </Botao>
      {erro && <p role="alert">{erro}</p>}
    </Cartao>
  );
}