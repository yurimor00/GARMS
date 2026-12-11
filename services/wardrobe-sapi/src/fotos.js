// Fotos no Supabase Storage (SCRUM-120). Regra 6: a Wardrobe SAPI é o único serviço que acede ao bucket.
// A BD só guarda o caminho no bucket (Peca.foto); as respostas levam links assinados e temporários.
//
// Decisões (cofre do Obsidian, Decisões/):
// - «Supabase por fetch direto»: pedidos HTTP à API REST do Storage, sem biblioteca;
// - «Miniatura gerada no upload»: o POST /photos guarda a foto e uma miniatura WebP ao lado
//   (pecas/7/abc.jpg → pecas/7/abc_thumb.webp), por isso a peça nasce com estadoFoto = processada;
// - «Fotos sem metadados e links de 1 hora»: a foto é gravada outra vez sem EXIF (GPS), rodada e com o lado
//   maior até 2000 px; os links assinados valem 1 hora.
//
// Pastas: pecas/{idUtilizador}/{uuid}.{ext} e avatares/{idUtilizador}/{uuid}.{ext}. O nome é aleatório (não se
// adivinha nem se repete) e a extensão vem do formato detetado, nunca do nome enviado pelo browser.
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { FORMATOS_IMAGEM, formatoInvalido, servicoIndisponivel } from '@garms/common';

export const VALIDADE_LINKS_S = 3600;
export const TIMEOUT_SUPABASE_MS = 10000;
const LADO_MAXIMO = { peca: 2000, avatar: 512 };
const LADO_MINIATURA = 400;
const PASTAS = { peca: 'pecas', avatar: 'avatares' };
const QUALIDADE = { jpeg: { quality: 85, mozjpeg: true }, png: {}, webp: { quality: 85 } };
// Tamanho de página da listagem e do apagar em lote do Storage
const LOTE = 1000;

/** Caminho de uma foto de peça do utilizador: pecas/{idUtilizador}/{ficheiro}, sem subpastas nem «..». */
export function caminhoDoUtilizador(caminho, idUtilizador) {
  const prefixo = `${PASTAS.peca}/${idUtilizador}/`;
  if (typeof caminho !== 'string' || !caminho.startsWith(prefixo)) return false;
  const ficheiro = caminho.slice(prefixo.length);
  return /^[A-Za-z0-9._-]+$/.test(ficheiro) && !ficheiro.startsWith('.');
}

/** Caminho da foto de perfil do utilizador: avatares/{idUtilizador}/{ficheiro}, sem subpastas nem «..» (PER-02). */
export function avatarDoUtilizador(caminho, idUtilizador) {
  const prefixo = `${PASTAS.avatar}/${idUtilizador}/`;
  if (typeof caminho !== 'string' || !caminho.startsWith(prefixo)) return false;
  const ficheiro = caminho.slice(prefixo.length);
  return /^[A-Za-z0-9._-]+$/.test(ficheiro) && !ficheiro.startsWith('.');
}

/** Caminho da miniatura de uma foto: a mesma pasta e o mesmo nome, com _thumb.webp. */
export function caminhoMiniatura(caminho) {
  return `${caminho.replace(/\.[A-Za-z0-9]+$/, '')}_thumb.webp`;
}

/** Cria caminhos únicos ANTES de iniciar as chamadas remotas do upload. */
export function planearFoto(idUtilizador, tipo, formato) {
  const pasta = PASTAS[tipo];
  const ext = FORMATOS_IMAGEM[formato]?.extensao;
  if (!Number.isSafeInteger(idUtilizador) || idUtilizador < 1 || !pasta || !ext) throw formatoInvalido();
  const foto = `${pasta}/${idUtilizador}/${randomUUID()}.${ext}`;
  return { foto, miniatura: tipo === 'peca' ? caminhoMiniatura(foto) : null };
}

/**
 * Grava a imagem outra vez com o sharp: sem metadados (o sharp não os copia), rodada pela orientação do EXIF
 * e reduzida. Para as peças, gera também a miniatura WebP. Se o sharp não conseguir ler a imagem (ficheiro
 * corrompido que só começa bem), é 415.
 * @param {Buffer} bytes
 * @param {'jpeg' | 'png' | 'webp'} formato detetado pelos primeiros bytes
 * @param {'peca' | 'avatar'} tipo
 * @returns {Promise<{ original: Buffer, miniatura: Buffer | null }>}
 */
export async function prepararImagem(bytes, formato, tipo) {
  try {
    const imagem = sharp(bytes, { failOn: 'error' }).rotate();
    const lado = LADO_MAXIMO[tipo];
    const original = await imagem
      .clone()
      .resize(lado, lado, { fit: 'inside', withoutEnlargement: true })
      .toFormat(formato, QUALIDADE[formato])
      .toBuffer();
    const miniatura =
      tipo === 'peca'
        ? await imagem
            .clone()
            .resize(LADO_MINIATURA, LADO_MINIATURA, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 75 })
            .toBuffer()
        : null;
    return { original, miniatura };
  } catch {
    throw formatoInvalido();
  }
}

function indisponivel(causa) {
  const erro = servicoIndisponivel();
  erro.causa = causa;
  return erro;
}

/**
 * Substituto quando não há chaves do Supabase (decisão «Segredos externos opcionais»): as listas e os detalhes
 * respondem sem links (null), e o que precisa mesmo do bucket (enviar, confirmar ou apagar fotos) dá 503.
 * Tem a mesma forma do criarFotosSupabase, por isso as rotas não sabem qual das duas estão a usar.
 */
export function criarFotosSemArmazenamento() {
  const semBucket = async () => {
    throw indisponivel('Supabase Storage não configurado (faltam SUPABASE_URL e SUPABASE_SERVICE_KEY)');
  };
  return {
    assinar: async (caminhos) => new Map(caminhos.map((caminho) => [caminho, null])),
    guardar: semBucket,
    fotoDoUtilizador: semBucket,
    apagarDoUtilizador: semBucket,
    apagarCaminhos: semBucket,
  };
}

/**
 * @param {{
 *   url: string, chave: string, bucket: string,
 *   validadeS?: number, timeoutMs?: number,
 *   fetch?: typeof fetch,   para os testes
 * }} opcoes
 *   url: SUPABASE_URL; chave: SUPABASE_SERVICE_KEY (chave secreta, passa por cima do RLS); bucket: SUPABASE_BUCKET
 */
export function criarFotosSupabase({
  url,
  chave,
  bucket,
  validadeS = VALIDADE_LINKS_S,
  timeoutMs = TIMEOUT_SUPABASE_MS,
  fetch: fetchFn = fetch,
}) {
  if (!url || !chave || !bucket) throw new Error('Supabase: faltam SUPABASE_URL, SUPABASE_SERVICE_KEY ou SUPABASE_BUCKET');
  const storage = `${url.replace(/\/+$/, '')}/storage/v1`;
  // O supabase-js envia a chave nos dois cabeçalhos; fazemos o mesmo
  const auth = { apikey: chave, Authorization: `Bearer ${chave}` };
  const codificar = (caminho) => caminho.split('/').map(encodeURIComponent).join('/');

  /** Pedido ao Storage. Rede em baixo ou sem resposta a tempo = 503 (o problema não é do utilizador). */
  async function pedido(metodo, caminho, { corpo, tipo, json } = {}) {
    const cabecalhos = { ...auth };
    if (json !== undefined) cabecalhos['Content-Type'] = 'application/json';
    else if (tipo) cabecalhos['Content-Type'] = tipo;
    try {
      return await fetchFn(`${storage}${caminho}`, {
        method: metodo,
        headers: cabecalhos,
        body: json !== undefined ? JSON.stringify(json) : corpo,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (erro) {
      const motivo = erro.name === 'TimeoutError' ? `sem resposta em ${timeoutMs} ms` : erro.message;
      throw indisponivel(`Supabase não respondeu a ${metodo} ${caminho.split('?')[0]}: ${motivo}`);
    }
  }

  async function exigirOk(resposta, operacao) {
    if (resposta.ok) return resposta;
    const detalhe = await resposta.text().catch(() => '');
    throw indisponivel(`Supabase respondeu ${resposta.status} a ${operacao}: ${detalhe.slice(0, 200)}`);
  }

  async function enviar(caminho, bytes, tipo) {
    await exigirOk(await pedido('POST', `/object/${bucket}/${codificar(caminho)}`, { corpo: bytes, tipo }), 'enviar');
  }

  /** Lista os ficheiros de uma pasta (todas as páginas). @returns {Promise<string[]>} caminhos completos */
  async function listar(pasta) {
    const caminhos = [];
    for (let offset = 0; ; offset += LOTE) {
      const resposta = await exigirOk(
        await pedido('POST', `/object/list/${bucket}`, { json: { prefix: pasta, limit: LOTE, offset } }),
        'listar',
      );
      const itens = await resposta.json();
      // Itens sem id são «pastas» virtuais; aqui só há ficheiros diretamente na pasta do utilizador
      caminhos.push(...itens.filter((item) => item.id).map((item) => `${pasta}${item.name}`));
      if (itens.length < LOTE) return caminhos;
    }
  }

  /**
   * Links assinados de vários ficheiros num só pedido (o catálogo assina a página inteira de uma vez).
   * @param {string[]} caminhos
   * @returns {Promise<Map<string, string | null>>} caminho → link (null se o ficheiro não existir)
   */
  async function assinar(caminhos) {
    const unicos = [...new Set(caminhos)];
    if (!unicos.length) return new Map();
    const resposta = await exigirOk(
      await pedido('POST', `/object/sign/${bucket}`, { json: { expiresIn: validadeS, paths: unicos } }),
      'assinar',
    );
    const links = new Map(unicos.map((caminho) => [caminho, null]));
    for (const item of await resposta.json()) {
      if (item.signedURL) links.set(item.path, `${storage}${item.signedURL}`);
    }
    return links;
  }

  return {
    assinar,

    /**
     * ADD-01 (tipo=peca) e PER-02 (tipo=avatar): grava a imagem (e a miniatura, nas peças) no bucket.
     * A miniatura vai primeiro: se a foto existe, a miniatura também (o POST /pieces só confirma a foto).
     * @returns {Promise<{ foto: string, url: string }>} Foto do contrato: caminho e link assinado
     */
    async guardar(idUtilizador, tipo, { bytes, formato }, plano = null) {
      const { original, miniatura } = await prepararImagem(bytes, formato, tipo);
      const foto = plano?.foto ?? planearFoto(idUtilizador, tipo, formato).foto;
      // O caminho pré-registado só pode pertencer à pasta e formato desta pessoa.
      // Impede substituir caminhos de outro utilizador por engano.
      const pertence = tipo === 'peca' ? caminhoDoUtilizador(foto, idUtilizador) : avatarDoUtilizador(foto, idUtilizador);
      const extensao = FORMATOS_IMAGEM[formato]?.extensao;
      if (!pertence || !extensao || !foto.endsWith(`.${extensao}`) ||
          (plano && (plano.miniatura ?? null) !== (tipo === 'peca' ? caminhoMiniatura(foto) : null))) {
        throw formatoInvalido();
      }
      if (miniatura) await enviar(caminhoMiniatura(foto), miniatura, FORMATOS_IMAGEM.webp.tipo);
      await enviar(foto, original, FORMATOS_IMAGEM[formato].tipo);
      const links = await assinar([foto]);
      const link = links.get(foto);
      if (!link) throw indisponivel('Supabase não assinou a foto acabada de gravar');
      return { foto, url: link };
    },

    /**
     * POST /pieces e PATCH com foto nova: o caminho está na pasta do utilizador e o ficheiro existe no bucket?
     * Se não, a rota responde 404 FOTO_INVALIDA. O Storage responde 400 (não 404) a um ficheiro inexistente.
     */
    async fotoDoUtilizador(caminho, idUtilizador) {
      if (!caminhoDoUtilizador(caminho, idUtilizador)) return false;
      const resposta = await pedido('HEAD', `/object/${bucket}/${codificar(caminho)}`);
      if (resposta.ok) return true;
      if (resposta.status === 400 || resposta.status === 404) return false;
      throw indisponivel(`Supabase respondeu ${resposta.status} a confirmar a foto`);
    },

    /**
     * SCRUM-49: compensação por upload, apaga APENAS os caminhos registados no diário.
     * O DELETE do Storage aceita repetir caminhos que já não existem.
     */
    async apagarCaminhos(idUtilizador, caminhos) {
      if (!Number.isSafeInteger(idUtilizador) || idUtilizador < 1 || !Array.isArray(caminhos) ||
          !caminhos.every((caminho) => caminhoDoUtilizador(caminho, idUtilizador) || avatarDoUtilizador(caminho, idUtilizador))) {
        throw new Error('Limpeza de upload: caminhos fora da pasta do utilizador.');
      }
      const unicos = [...new Set(caminhos)];
      for (let i = 0; i < unicos.length; i += LOTE) {
        await exigirOk(
          await pedido('DELETE', `/object/${bucket}`, { json: { prefixes: unicos.slice(i, i + LOTE) } }),
          'apagar caminhos de upload',
        );
      }
      return unicos.length;
    },

    /** DELETE /photos: apaga todas as fotos (peças e avatar) do utilizador. Usado quando a conta é eliminada. */
    async apagarDoUtilizador(idUtilizador) {
      const caminhos = [
        ...(await listar(`${PASTAS.peca}/${idUtilizador}/`)),
        ...(await listar(`${PASTAS.avatar}/${idUtilizador}/`)),
      ];
      for (let i = 0; i < caminhos.length; i += LOTE) {
        await exigirOk(
          await pedido('DELETE', `/object/${bucket}`, { json: { prefixes: caminhos.slice(i, i + LOTE) } }),
          'apagar',
        );
      }
      return caminhos.length;
    },
  };
}
