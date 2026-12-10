// Coração de favorito do conjunto (OTF-06). Muda logo no ecrã e volta atrás se o pedido falhar.
import { useState } from 'react';
import styles from './BotaoFavorito.module.css';

export function BotaoFavorito({ favorita, aoAlternar }) {
  const [ativa, setAtiva] = useState(Boolean(favorita));
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState(false);

  async function alternar() {
    if (aGuardar) return;
    const proximo = !ativa;
    setAtiva(proximo);
    setErro(false);
    setAGuardar(true);
    try {
      await aoAlternar(proximo);
    } catch {
      setAtiva(!proximo);
      setErro(true);
    } finally {
      setAGuardar(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={ativa ? `${styles.botao} ${styles.ativa}` : styles.botao}
        aria-pressed={ativa}
        aria-label={ativa ? 'Remover dos favoritos' : 'Marcar como favorito'}
        onClick={alternar}
        disabled={aGuardar}
      >
        {/* Coração em SVG: o carácter ♥ muda de forma e tamanho conforme o tipo de letra. */}
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" className={styles.icone}>
          <path
            d="M12 20.5s-7.5-4.6-9.3-9.2C1.5 8.2 3.4 4.5 7 4.5c2 0 3.6 1.1 5 3 1.4-1.9 3-3 5-3 3.6 0 5.5 3.7 4.3 6.8-1.8 4.6-9.3 9.2-9.3 9.2z"
            fill={ativa ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {erro && (
        <p role="alert" className={styles.erro}>
          Não foi possível atualizar. Tenta de novo.
        </p>
      )}
    </>
  );
}