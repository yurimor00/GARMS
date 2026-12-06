// Formulário de edição de uma peça (F2, SCRUM-112): nome, categoria, cor, estação e etiquetas meteorológicas.
// As opções vêm do catálogo (WDB-02 GET /catalog). Envia só os campos alterados (WDB-04 PATCH /pieces/{idPeca})
// e mostra os erros 422 junto de cada campo. Usa os mesmos estilos de formulário de «Adicionar peça» (F3).
import { useState } from 'react';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi } from '../../api/cliente.js';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, Botao, EstadoErro } from '../../componentes';
import estilosForm from '../AdicionarPeca/AdicionarPeca.module.css';
import {
  CORES,
  MAX_NOME,
  NOMES_ESTACOES,
  NOMES_GRUPOS,
  alteracoesDaPeca,
  alternar,
  errosDaApi,
  errosDosDetalhes,
  rotuloDaCor,
} from './opcoesPeca.js';
import estilos from './Peca.module.css';

const MENSAGEM_ERRO = 'Não foi possível guardar as alterações. Tenta de novo.';

/**
 * @param {{ peca: object, aoGuardar: (alteracoes: object) => Promise<void>, aoCancelar: () => void }} props
 *   aoGuardar faz o PATCH; se falhar, o erro (ErroApi) aparece no formulário.
 */
export function FormularioPeca({ peca, aoGuardar, aoCancelar }) {
  const api = useApi();
  const catalogo = usePedido(() => api.catalogo.obter(), []);
  const [valores, setValores] = useState(() => ({
    nome: peca.nome,
    idCategoria: String(peca.categoria.idCategoria),
    cor: valoresIniciaisDaCor(peca),
    estacao: [...peca.estacao],
    etiquetasMeteo: peca.etiquetasMeteo.map((e) => e.idEtiquetaMeteorologica),
  }));
  const [erros, setErros] = useState({});
  const [aGuardar, setAGuardar] = useState(false);
  const [erroGeral, setErroGeral] = useState(null);

  if (catalogo.aCarregar) return <ACarregar texto="A preparar o formulário…" />;
  if (catalogo.erro) return <EstadoErro erro={catalogo.erro} aoTentarDeNovo={catalogo.recarregar} />;

  const { categorias, estacoes, etiquetasMeteo } = catalogo.dados;
  // Uma peça antiga pode ter uma cor que não está na lista: fica como opção
  const cores = CORES.some((c) => c.nome === peca.corNome) ? CORES : [...CORES, valoresIniciaisDaCor(peca)];

  const mudar = (campo, valor) => {
    setValores((atuais) => ({ ...atuais, [campo]: valor }));
    setErros((atuais) => ({ ...atuais, [campo]: undefined }));
  };

  async function guardar(evento) {
    evento.preventDefault();
    if (aGuardar) return;
    const encontrados = errosDosDetalhes(valores);
    setErros(encontrados);
    if (Object.keys(encontrados).length) return;

    const mudou = alteracoesDaPeca(peca, valores);
    if (!Object.keys(mudou).length) {
      aoCancelar(); // nada mudou: não há pedido a fazer
      return;
    }
    setAGuardar(true);
    setErroGeral(null);
    try {
      await aoGuardar(mudou);
    } catch (e) {
      if (e instanceof ErroApi && e.estado === 422) {
        const novos = errosDaApi(e.campos);
        setErros(novos);
        if (!Object.keys(novos).length) setErroGeral(e.message);
      } else {
        setErroGeral(e instanceof ErroApi ? e.message : MENSAGEM_ERRO);
      }
      setAGuardar(false);
    }
  }

  const erroDoCampo = (campo) =>
    erros[campo] && (
      <p id={`erro-${campo}`} className={estilosForm.erroCampo} role="alert">
        {erros[campo]}
      </p>
    );
  const invalido = (campo) => (erros[campo] ? { 'aria-invalid': true, 'aria-describedby': `erro-${campo}` } : {});

  return (
    <form className={estilos.formulario} onSubmit={guardar} noValidate aria-labelledby="editar-titulo">
      <h2 id="editar-titulo">Editar peça</h2>

      <div className={estilosForm.campo}>
        <label htmlFor="peca-nome">Nome</label>
        <input
          id="peca-nome"
          className={estilosForm.entrada}
          value={valores.nome}
          maxLength={MAX_NOME}
          onChange={(evento) => mudar('nome', evento.target.value)}
          {...invalido('nome')}
        />
        {erroDoCampo('nome')}
      </div>

      <div className={estilosForm.campo}>
        <label htmlFor="peca-categoria">Categoria</label>
        <select
          id="peca-categoria"
          className={estilosForm.entrada}
          value={valores.idCategoria}
          onChange={(evento) => mudar('idCategoria', evento.target.value)}
          {...invalido('idCategoria')}
        >
          <option value="">Escolhe uma categoria</option>
          {categorias.map((c) => (
            <option key={c.idCategoria} value={c.idCategoria}>
              {c.nome}
            </option>
          ))}
        </select>
        {erroDoCampo('idCategoria')}
      </div>

      <fieldset className={estilosForm.grupo} {...invalido('cor')}>
        <legend>Cor</legend>
        <div className={estilosForm.cores}>
          {cores.map((cor) => (
            <label key={cor.nome} className={estilosForm.cor}>
              <input
                type="radio"
                name="peca-cor"
                value={cor.nome}
                checked={valores.cor?.nome === cor.nome}
                onChange={() => mudar('cor', cor)}
              />
              <span className={estilosForm.amostra} style={{ backgroundColor: cor.codigo }} aria-hidden="true" />
              {cor.rotulo}
            </label>
          ))}
        </div>
        {erroDoCampo('cor')}
      </fieldset>

      <fieldset className={estilosForm.grupo} {...invalido('estacao')}>
        <legend>Estação</legend>
        <div className={estilosForm.opcoes}>
          {estacoes.map((estacao) => (
            <label key={estacao} className={estilosForm.opcao}>
              <input
                type="checkbox"
                checked={valores.estacao.includes(estacao)}
                onChange={() => mudar('estacao', alternar(valores.estacao, estacao))}
              />
              {NOMES_ESTACOES[estacao] ?? estacao}
            </label>
          ))}
        </div>
        {erroDoCampo('estacao')}
      </fieldset>

      {Object.entries(NOMES_GRUPOS).map(([grupo, titulo]) => (
        <fieldset key={grupo} className={estilosForm.grupo}>
          <legend>{titulo}</legend>
          <div className={estilosForm.opcoes}>
            {etiquetasMeteo
              .filter((etiqueta) => etiqueta.grupo === grupo)
              .map((etiqueta) => (
                <label key={etiqueta.idEtiquetaMeteorologica} className={estilosForm.opcao}>
                  <input
                    type="checkbox"
                    checked={valores.etiquetasMeteo.includes(etiqueta.idEtiquetaMeteorologica)}
                    onChange={() =>
                      mudar('etiquetasMeteo', alternar(valores.etiquetasMeteo, etiqueta.idEtiquetaMeteorologica))
                    }
                  />
                  {etiqueta.nomeApresentado}
                </label>
              ))}
          </div>
        </fieldset>
      ))}
      {erroDoCampo('etiquetasMeteo')}

      {erroGeral && (
        <p className={estilosForm.erroCampo} role="alert">
          {erroGeral}
        </p>
      )}

      <div className={estilos.acoes}>
        <Botao type="submit" disabled={aGuardar}>
          {aGuardar ? 'A guardar…' : 'Guardar alterações'}
        </Botao>
        <Botao variante="secundario" onClick={aoCancelar} disabled={aGuardar}>
          Cancelar
        </Botao>
      </div>
    </form>
  );
}

/** A cor atual da peça como opção da lista. */
function valoresIniciaisDaCor(peca) {
  return { nome: peca.corNome, rotulo: rotuloDaCor(peca.corNome), codigo: peca.corCodigo };
}