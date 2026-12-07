// Receber e validar a imagem de um upload (ADD-01 POST /photos), igual na Wardrobe PAPI e na Wardrobe SAPI.
// A SAPI volta a validar o que a PAPI já validou: é a última porta antes do bucket (defesa em profundidade).
//
// - O ficheiro vem em multipart/form-data, no campo «ficheiro» (FicheiroImagem nos contratos). Quem o lê é o
//   multer, para a memória (5 MB no máximo: não vale a pena escrever no disco do container).
// - O formato confirma-se pelos primeiros bytes (a «assinatura» de cada formato), nunca pelo nome do ficheiro
//   nem pelo Content-Type que o browser declara: esses qualquer pessoa os muda.
// - Erros do contrato: 413 FICHEIRO_GRANDE e 415 FORMATO_INVALIDO. Sem ficheiro (ou sem multipart) também é 415:
//   o contrato da EAPI não tem 422 neste endpoint, e para quem envia é o mesmo problema (não veio uma imagem).
import multer from 'multer';
import { ErroApi } from './erros.js';

export const TAMANHO_MAXIMO_IMAGEM = 5 * 1024 * 1024;
export const CAMPO_IMAGEM = 'ficheiro';

/** Formatos aceites: extensão do ficheiro guardado e tipo MIME. */
export const FORMATOS_IMAGEM = {
  jpeg: { extensao: 'jpg', tipo: 'image/jpeg' },
  png: { extensao: 'png', tipo: 'image/png' },
  webp: { extensao: 'webp', tipo: 'image/webp' },
};

export const ficheiroGrande = () => new ErroApi(413, 'FICHEIRO_GRANDE', 'Ficheiro maior que 5 MB');
export const formatoInvalido = () => new ErroApi(415, 'FORMATO_INVALIDO', 'Formato não suportado');

const comeca = (bytes, assinatura, inicio = 0) => assinatura.every((byte, i) => bytes[inicio + i] === byte);
const ASCII = (texto) => [...texto].map((c) => c.charCodeAt(0));

/**
 * Formato da imagem pelos primeiros bytes.
 * @param {Uint8Array} bytes
 * @returns {'jpeg' | 'png' | 'webp' | null}
 */
export function detetarFormatoImagem(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (comeca(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (comeca(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (comeca(bytes, ASCII('RIFF')) && comeca(bytes, ASCII('WEBP'), 8)) return 'webp';
  return null;
}

/**
 * Middleware que lê a imagem do pedido e a valida. Se correr bem, deixa em req.imagem = { bytes, formato };
 * se não, passa ao tratarErros um 413 ou um 415 no formato Erro.
 * @param {{ tamanhoMaximo?: number }} [opcoes]
 */
export function receberImagem({ tamanhoMaximo = TAMANHO_MAXIMO_IMAGEM } = {}) {
  const ler = multer({
    storage: multer.memoryStorage(),
    // Um só ficheiro e quase nenhum campo de texto: o resto é recusado (evita pedidos enormes de campos)
    limits: { fileSize: tamanhoMaximo, files: 1, fields: 5, fieldSize: 1024 },
  }).single(CAMPO_IMAGEM);

  return (req, res, next) => {
    ler(req, res, (erro) => {
      if (erro?.code === 'LIMIT_FILE_SIZE') return next(ficheiroGrande());
      // Outro campo, mais de um ficheiro ou multipart mal formado: não veio uma imagem válida
      if (erro) return next(formatoInvalido());
      const formato = req.file ? detetarFormatoImagem(req.file.buffer) : null;
      if (!formato) return next(formatoInvalido());
      req.imagem = { bytes: req.file.buffer, formato };
      next();
    });
  };
}
