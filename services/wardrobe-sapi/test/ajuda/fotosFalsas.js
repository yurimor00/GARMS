// Fotos falsas para os testes das rotas: a mesma forma do criarFotosSupabase, sem rede.
// Os links são https://fotos.test/<caminho>; uma foto «existe» se estiver na pasta do utilizador.
import { vi } from 'vitest';
import { caminhoDoUtilizador } from '../../src/fotos.js';

export const linkFalso = (caminho) => `https://fotos.test/${caminho}`;

export function criarFotosFalsas(substituir = {}) {
  return {
    assinar: vi.fn(async (caminhos) => new Map(caminhos.map((caminho) => [caminho, linkFalso(caminho)]))),
    fotoDoUtilizador: vi.fn(async (caminho, idUtilizador) => caminhoDoUtilizador(caminho, idUtilizador)),
    guardar: vi.fn(async (idUtilizador, tipo, { formato }) => {
      const foto = `${tipo === 'avatar' ? 'avatares' : 'pecas'}/${idUtilizador}/nova.${formato === 'jpeg' ? 'jpg' : formato}`;
      return { foto, url: linkFalso(foto) };
    }),
    apagarDoUtilizador: vi.fn(async () => 0),
    ...substituir,
  };
}
