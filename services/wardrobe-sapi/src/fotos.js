// URLs das fotos das peças. A BD só guarda o caminho no bucket (Peca.foto); as respostas levam URLs.
//
// PROVISÓRIO até ao SCRUM-120: ainda não há ligação ao Supabase Storage. Esta versão devolve um
// endereço no domínio reservado `.invalid` (nunca resolve), para se ver logo que não é um link real,
// e não há miniaturas (miniaturaUrl = null, que o contrato permite). O SCRUM-120 troca este módulo
// por um com links assinados e temporários do bucket privado; o resto do serviço não muda, porque
// só usa estas duas funções (por isso já são assíncronas, como as do Supabase).

const BASE_PROVISORIA = 'https://fotos.invalid/';

export function criarFotosProvisorias() {
  return {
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
