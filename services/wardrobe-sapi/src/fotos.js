// Fotos das peças. A BD só guarda o caminho no bucket (Peca.foto); as respostas levam URLs.
//
// PROVISÓRIO até ao SCRUM-120: ainda não há ligação ao Supabase Storage. Esta versão:
// - devolve um endereço no domínio reservado `.invalid` (nunca resolve), para se ver logo que não é
//   um link real, e não há miniaturas (miniaturaUrl = null, que o contrato permite);
// - em fotoDoUtilizador só confirma que o caminho está na pasta do utilizador, sem ver se o ficheiro
//   existe no bucket.
// O SCRUM-120 troca este módulo por um com o Supabase (links assinados e temporários, ficheiro
// confirmado no bucket, miniaturas); o resto do serviço não muda, porque só usa estas três funções
// (por isso já são assíncronas, como as do Supabase).

const BASE_PROVISORIA = 'https://fotos.invalid/';

/** Caminho de uma foto de peça do utilizador: pecas/{idUtilizador}/{ficheiro}, sem subpastas nem «..». */
function caminhoDoUtilizador(caminho, idUtilizador) {
  const prefixo = `pecas/${idUtilizador}/`;
  if (!caminho.startsWith(prefixo)) return false;
  const ficheiro = caminho.slice(prefixo.length);
  return /^[A-Za-z0-9._-]+$/.test(ficheiro) && !ficheiro.startsWith('.');
}

export function criarFotosProvisorias() {
  return {
    /** POST /pieces: a foto existe e é do utilizador? Se não for, a rota responde 404 FOTO_INVALIDA. */
    async fotoDoUtilizador(caminho, idUtilizador) {
      return caminhoDoUtilizador(caminho, idUtilizador);
    },

    /** fotoUrl: link da foto original. */
    async urlFoto(caminho) {
      return BASE_PROVISORIA + caminho.split('/').map(encodeURIComponent).join('/');
    },

    /** miniaturaUrl: link da miniatura, ou null se ainda não existir (estadoFoto ≠ processada). */
    async urlMiniatura() {
      return null;
    },
  };
}
