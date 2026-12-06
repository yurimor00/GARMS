// Detalhe de uma peça (rota /pieces/:idPeca), F2 (SCRUM-112): ver os dados, editar, eliminar com confirmação e
// marcar como favorita.
//   WDB-03 GET /pieces/{idPeca} (com as vezes que foi usada) · WDB-04 PATCH (só os campos alterados)
//   WDB-05 PUT /pieces/{idPeca}/favourite (BotaoFavorito, SCRUM-101) · WDB-06 DELETE (volta ao guarda-roupa)
// Uma peça que não existe, ou que não é da pessoa, dá 404: mostra o estado de erro «Não encontrado».
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi } from '../../api/cliente.js';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, Botao, CabecalhoPagina, Cartao, EstadoErro } from '../../componentes';
import { BotaoFavorito } from './BotaoFavorito.jsx';
import { FormularioPeca } from './FormularioPeca.jsx';
import { rotuloDaCor, textoEstacoes } from './opcoesPeca.js';
import estilos from './Peca.module.css';

const MENSAGEM_ERRO_ELIMINAR = 'Não foi possível eliminar a peça. Tenta de novo.';

/** «Ainda não foi usada», «1 vez», «5 vezes». */
function textoUsos(usos = 0) {
  if (!usos) return 'Ainda não foi usada';
  return usos === 1 ? '1 vez' : `${usos} vezes`;
}

export function Peca() {
  const { idPeca } = useParams();
  const api = useApi();
  const navegar = useNavigate();
  const { dados, erro, aCarregar, recarregar } = usePedido(() => api.pecas.obter(idPeca), [idPeca]);
  const [alterada, setAlterada] = useState(null); // a peça depois de um PATCH (evita pedir outra vez)
  const [aEditar, setAEditar] = useState(false);
  const [aConfirmar, setAConfirmar] = useState(false);
  const [aEliminar, setAEliminar] = useState(false);
  const [erroEliminar, setErroEliminar] = useState(null);

  if (aCarregar) return <ACarregar />;
  if (erro) {
    return (
      <>
        <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />
        <div className={estilos.voltar}>
          <Botao variante="secundario" para="/wardrobe">
            Voltar ao guarda-roupa
          </Botao>
        </div>
      </>
    );
  }

  const peca = alterada?.idPeca === dados.idPeca ? alterada : dados;

  // WDB-04: o FormularioPeca só chama isto se algum campo mudou; os erros (ex.: 422) voltam para o formulário
  async function guardar(alteracoes) {
    const resposta = await api.pecas.alterar(peca.idPeca, alteracoes);
    setAlterada({ ...peca, ...resposta });
    setAEditar(false);
  }

  // WDB-06: depois de confirmar, elimina e volta ao guarda-roupa
  async function eliminar() {
    if (aEliminar) return;
    setAEliminar(true);
    setErroEliminar(null);
    try {
      await api.pecas.eliminar(peca.idPeca);
      navegar('/wardrobe', { replace: true });
    } catch (e) {
      setErroEliminar(e instanceof ErroApi ? e.message : MENSAGEM_ERRO_ELIMINAR);
      setAEliminar(false);
    }
  }

  const etiquetas = peca.etiquetasMeteo ?? [];

  return (
    <>
      <CabecalhoPagina
        titulo={peca.nome}
        subtitulo={peca.categoria.nome}
        acao={
          <div className={estilos.favorito}>
            <BotaoFavorito
              key={peca.idPeca}
              favorita={peca.favorita}
              aoAlternar={(favorita) => api.pecas.marcarFavorita(peca.idPeca, favorita)}
            />
          </div>
        }
      />

      <div className={estilos.detalhe}>
        {/* Sem foto (ainda a processar ou falhou), fica o quadrado com a cor da peça */}
        <div className={estilos.foto} style={{ backgroundColor: peca.corCodigo }}>
          {peca.fotoUrl && <img src={peca.fotoUrl} alt={`Fotografia de ${peca.nome}`} />}
        </div>

        <Cartao className={estilos.painel}>
          {peca.estadoFoto === 'pendente' && <p className={estilos.aviso}>A fotografia ainda está a ser processada.</p>}
          {peca.estadoFoto === 'falhou' && <p className={estilos.aviso}>Não foi possível processar a fotografia.</p>}

          {aEditar ? (
            <FormularioPeca peca={peca} aoGuardar={guardar} aoCancelar={() => setAEditar(false)} />
          ) : (
            <>
              <dl className={estilos.dados}>
                <div>
                  <dt>Categoria</dt>
                  <dd>{peca.categoria.nome}</dd>
                </div>
                <div>
                  <dt>Cor</dt>
                  <dd>
                    <span className={estilos.amostra} style={{ backgroundColor: peca.corCodigo }} aria-hidden="true" />
                    {rotuloDaCor(peca.corNome)}
                  </dd>
                </div>
                <div>
                  <dt>Estação</dt>
                  <dd>{textoEstacoes(peca.estacao)}</dd>
                </div>
                <div>
                  <dt>Tempo</dt>
                  <dd>{etiquetas.length ? etiquetas.map((e) => e.nomeApresentado).join(', ') : 'Sem etiquetas'}</dd>
                </div>
                <div>
                  <dt>Usada</dt>
                  <dd>{textoUsos(peca.usos)}</dd>
                </div>
              </dl>

              {aConfirmar ? (
                <div
                  className={estilos.confirmacao}
                  role="alertdialog"
                  aria-labelledby="eliminar-titulo"
                  aria-describedby="eliminar-texto"
                >
                  <h2 id="eliminar-titulo">Eliminar esta peça?</h2>
                  <p id="eliminar-texto">
                    Sai do guarda-roupa e deixa de aparecer nas sugestões. Nos conjuntos onde está, fica marcada como
                    eliminada.
                  </p>
                  <div className={estilos.acoes}>
                    <Botao variante="perigo" onClick={eliminar} disabled={aEliminar}>
                      {aEliminar ? 'A eliminar…' : 'Eliminar peça'}
                    </Botao>
                    <Botao variante="secundario" onClick={() => setAConfirmar(false)} disabled={aEliminar}>
                      Cancelar
                    </Botao>
                  </div>
                </div>
              ) : (
                <div className={estilos.acoes}>
                  <Botao onClick={() => setAEditar(true)}>Editar</Botao>
                  <Botao variante="perigo" onClick={() => setAConfirmar(true)}>
                    Eliminar
                  </Botao>
                </div>
              )}
              {erroEliminar && (
                <p className={estilos.erro} role="alert">
                  {erroEliminar}
                </p>
              )}
            </>
          )}
        </Cartao>
      </div>

      <div className={estilos.voltar}>
        <Botao variante="secundario" para="/wardrobe">
          Voltar ao guarda-roupa
        </Botao>
      </div>
    </>
  );
}