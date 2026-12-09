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
        {ativa ? '♥' : '♡'}
      </button>
      {erro && (
        <p role="alert" className={styles.erro}>
          Não foi possível atualizar. Tenta de novo.
        </p>
      )}
    </>
  );
}