// Secção «Conta» do Perfil (F6, SCRUM-116): foto (PER-02 PUT /me/avatar), nome (PER-01 PATCH /me) e email, que
// vem do Auth0 e é só de leitura. Mostra também os contadores do GET /me (ACC-04) e os favoritos.
import { useState } from 'react';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi } from '../../api/cliente.js';
import { Botao, Cartao } from '../../componentes';
import estilos from './Perfil.module.css';

const TIPOS_FOTO = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_FOTO = 5 * 1024 * 1024; // 5 MB (413 no contrato)
const MAX_NOME = 45;
const MENSAGEM_ERRO = 'Não foi possível guardar. Tenta de novo.';

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/**
 * @param {{ conta: object, favoritos?: { pecas: number, conjuntos: number } }} props
 *   conta = Me (GET /me): idUtilizador, nome, email, fotoPerfilUrl, contadores (null se a Wardrobe PAPI falhar)
 */
export function ContaPerfil({ conta, favoritos }) {
  const api = useApi();
  const [nomeGuardado, setNomeGuardado] = useState(conta.nome);
  const [nome, setNome] = useState(conta.nome);
  const [erroNome, setErroNome] = useState(null);
  const [aGuardarNome, setAGuardarNome] = useState(false);
  const [foto, setFoto] = useState(conta.fotoPerfilUrl);
  const [erroFoto, setErroFoto] = useState(null);
  const [aCarregarFoto, setACarregarFoto] = useState(false);
  const [mensagem, setMensagem] = useState(null);

  async function mudarFoto(evento) {
    const ficheiro = evento.target.files?.[0];
    evento.target.value = '';
    if (!ficheiro || aCarregarFoto) return;
    setMensagem(null);
    if (!TIPOS_FOTO.includes(ficheiro.type)) return setErroFoto('Só são aceites imagens JPEG, PNG ou WebP.');
    if (ficheiro.size > MAX_FOTO) return setErroFoto('A imagem tem mais de 5 MB.');
    setErroFoto(null);
    setACarregarFoto(true);
    try {
      const { fotoPerfilUrl } = await api.conta.mudarFoto(ficheiro);
      setFoto(fotoPerfilUrl);
      setMensagem('Foto atualizada.');
    } catch (e) {
      setErroFoto(e instanceof ErroApi ? e.message : MENSAGEM_ERRO); // 413, 415, 503…
    } finally {
      setACarregarFoto(false);
    }
  }

  async function guardarNome(evento) {
    evento.preventDefault();
    if (aGuardarNome) return;
    setMensagem(null);
    const limpo = nome.trim();
    if (!limpo) return setErroNome('Escreve o teu nome.');
    if (limpo.length > MAX_NOME) return setErroNome(`O nome tem de ter no máximo ${MAX_NOME} caracteres.`);
    setErroNome(null);
    setAGuardarNome(true);
    try {
      const atualizada = await api.conta.alterarNome(limpo);
      setNomeGuardado(atualizada.nome);
      setNome(atualizada.nome);
      setMensagem('Nome guardado.');
    } catch (e) {
      // 422: a mensagem do campo «nome»; outros erros: a mensagem geral
      setErroNome(e instanceof ErroApi ? (e.erroDoCampo('nome') ?? e.message) : MENSAGEM_ERRO);
    } finally {
      setAGuardarNome(false);
    }
  }

  const { contadores } = conta;

  return (
    <Cartao as="section" className={estilos.secao} aria-labelledby="conta-titulo">
      <h2 id="conta-titulo" className={estilos.secaoTitulo}>
        Conta
      </h2>

      <div className={estilos.linhaFoto}>
        <span className={estilos.avatar}>
          {foto ? (
            <img src={foto} alt="Foto de perfil" />
          ) : (
            <span aria-hidden="true">{nomeGuardado.trim().charAt(0).toUpperCase()}</span>
          )}
        </span>
        <label className={estilos.botaoFicheiro}>
          {aCarregarFoto ? 'A carregar…' : 'Mudar foto'}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="so-leitor-ecra"
            onChange={mudarFoto}
            disabled={aCarregarFoto}
          />
        </label>
      </div>
      {erroFoto && (
        <p className={estilos.erroCampo} role="alert">
          {erroFoto}
        </p>
      )}

      <form className={estilos.formNome} onSubmit={guardarNome} noValidate>
        <label htmlFor="perfil-nome" className={estilos.rotulo}>
          Nome
        </label>
        <div className={estilos.linhaCampo}>
          <input
            id="perfil-nome"
            className={estilos.campo}
            value={nome}
            maxLength={MAX_NOME}
            autoComplete="name"
            onChange={(evento) => setNome(evento.target.value)}
            aria-invalid={erroNome ? true : undefined}
            aria-describedby={erroNome ? 'erro-perfil-nome' : undefined}
          />
          <Botao type="submit" variante="secundario" disabled={aGuardarNome || nome.trim() === nomeGuardado}>
            {aGuardarNome ? 'A guardar…' : 'Guardar nome'}
          </Botao>
        </div>
        {erroNome && (
          <p id="erro-perfil-nome" className={estilos.erroCampo} role="alert">
            {erroNome}
          </p>
        )}
      </form>

      <div>
        <p className={estilos.rotulo}>Email</p>
        <p>{conta.email}</p>
        <p className={estilos.ajuda}>Vem da conta com que inicias sessão: não se muda aqui.</p>
      </div>

      {mensagem && (
        <p className={estilos.sucesso} role="status">
          {mensagem}
        </p>
      )}

      {contadores &&
        (contadores.pecas ? (
          <p className={estilos.contadores}>
            {plural(contadores.pecas, 'peça', 'peças')} · {plural(contadores.conjuntos, 'conjunto', 'conjuntos')} ·{' '}
            {plural(contadores.usos, 'uso', 'usos')}
            {favoritos && ` · ${plural(favoritos.pecas, 'peça favorita', 'peças favoritas')}`}
          </p>
        ) : (
          <div className={estilos.vazio}>
            <p>Ainda não tens peças no guarda-roupa.</p>
            <Botao variante="secundario" para="/pieces/new">
              Adicionar a primeira peça
            </Botao>
          </div>
        ))}
    </Cartao>
  );
}