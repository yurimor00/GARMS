// «Registar uso» no cartão de um conjunto (HIS-01, SCRUM-33, US09): regista que a pessoa usou o conjunto
// numa data. A data é hoje por omissão e não pode ser futura (o campo não deixa e a API também recusa).
import { useState } from 'react';
import { useApi } from '../../api/ContextoApi.jsx';
import { ErroApi } from '../../api/cliente.js';
import { Botao } from '../../componentes';
import { dataDeHoje, dataLegivel } from './datas.js';
import estilos from './RegistarUso.module.css';

export function RegistarUso({ conjunto, aoRegistar }) {
  const api = useApi();
  const hoje = dataDeHoje();
  const [aberto, setAberto] = useState(false);
  const [dataUso, setDataUso] = useState(hoje);
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState(null);
  const [registadoEm, setRegistadoEm] = useState(null);

  function abrir() {
    setDataUso(hoje);
    setErro(null);
    setRegistadoEm(null);
    setAberto(true);
  }

  function cancelar() {
    if (aGuardar) return;
    setAberto(false);
    setErro(null);
  }

  async function registar(evento) {
    evento.preventDefault();
    if (aGuardar) return;
    if (!dataUso) {
      setErro('Escolhe a data em que usaste o conjunto.');
      return;
    }
    if (dataUso > hoje) {
      setErro('A data não pode ser no futuro.');
      return;
    }
    setAGuardar(true);
    setErro(null);
    try {
      await api.historico.registar({ idConjunto: conjunto.idConjunto, dataUso });
      setRegistadoEm(dataUso);
      setAberto(false);
      aoRegistar?.(dataUso);
    } catch (e) {
      const erroData = e instanceof ErroApi ? e.erroDoCampo?.('dataUso') : null;
      setErro(erroData || (e instanceof ErroApi ? e.message : 'Não foi possível registar o uso. Tenta de novo.'));
    } finally {
      setAGuardar(false);
    }
  }

  if (!aberto) {
    return (
      <div className={estilos.registar}>
        <Botao variante="secundario" onClick={abrir} aria-label={`Registar uso de ${conjunto.nome}`}>
          Registar uso
        </Botao>
        {registadoEm && (
          <p role="status" className={estilos.sucesso}>
            Uso registado a {dataLegivel(registadoEm)}.
          </p>
        )}
      </div>
    );
  }

  const idCampo = `data-uso-${conjunto.idConjunto}`;
  return (
    <form
      className={estilos.formulario}
      onSubmit={registar}
      aria-label={`Registar uso de ${conjunto.nome}`}
      noValidate
    >
      <label htmlFor={idCampo} className={estilos.etiqueta}>
        Data de uso
      </label>
      <input
        id={idCampo}
        type="date"
        className={estilos.campo}
        value={dataUso}
        max={hoje}
        onChange={(e) => {
          setDataUso(e.target.value);
          setErro(null);
        }}
        disabled={aGuardar}
        required
      />
      {erro && (
        <p role="alert" className={estilos.erro}>
          {erro}
        </p>
      )}
      <div className={estilos.acoes}>
        <Botao variante="secundario" onClick={cancelar} disabled={aGuardar}>
          Cancelar
        </Botao>
        <Botao type="submit" disabled={aGuardar}>
          {aGuardar ? 'A registar…' : 'Registar'}
        </Botao>
      </div>
    </form>
  );
}