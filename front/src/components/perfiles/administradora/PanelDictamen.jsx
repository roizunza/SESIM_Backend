import React, { useState } from 'react';
import { CheckCircle, XCircle, Globe, Loader2 } from 'lucide-react';
import { useMediciones, dictaminarMedicionApi, evidenciaVigenteDe } from '../../../lib/sesim/medicionesApi';
import '../comun/Comun.css';

/**
 * Acciones de dictamen sobre una medición, contra la API real (medicionesApi → api.fn_dictaminar_medicion):
 *   revision      → Validar (vigente_admin)   requiere evidencia vigente
 *                 → Rechazar                  requiere comentario
 *   vigente_admin → Publicar (vigente_publico)
 *                 → Rechazar
 * Regla de Rocío (22-dic-2026): solo el Administrador Titular valida y publica mediciones, y quien la capturó no la dictamina
 * (cuatro ojos). Aquí se muestra así; la base todavía acepta también al Administrador (migración 227): ajustarla queda
 * en la cola de backend. Este componente NO es el candado.
 * Se monta como pie de <DetalleMedicion>.
 */
const PanelDictamen = ({ medicion, sesion }) => {
  const { evidencias } = useMediciones();
  const [comentario, setComentario] = useState('');
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);

  if (!medicion) return null;
  if (medicion.estado === 'vigente_publico') return <div className="aviso aviso-ok">Publicada.</div>;
  if (!['revision', 'vigente_admin'].includes(medicion.estado)) return null;
  if (sesion?.perfil !== 'administrador_titular') {
    return <div className="aviso aviso-alerta">Solo el Administrador Titular valida y publica mediciones.</div>;
  }
  if (medicion.usuario_captura === sesion.id) {
    return <div className="aviso aviso-alerta">La capturaste tú: la valida y publica otra persona (cuatro ojos).</div>;
  }

  const hayEvidencia = Boolean(evidenciaVigenteDe(medicion.id, evidencias));

  const ejecutar = async (decision) => {
    if (decision === 'rechazar' && !comentario.trim()) { setError('Escribe el motivo de la devolución.'); return; }
    setError('');
    setOcupado(true);
    try {
      await dictaminarMedicionApi(medicion.id, decision, comentario.trim() || null);
      setComentario('');
    } catch (err) {
      setError(err.message);
    } finally {
      setOcupado(false);
    }
  };

  return (
    <>
      <textarea className="textarea-sesim" placeholder="Comentario (obligatorio para devolver)…" value={comentario} onChange={(e) => setComentario(e.target.value)} />
      {error && <div className="aviso aviso-error">{error}</div>}
      <div className="fila-botones">
        <button type="button" className="btn-base btn-peligro" disabled={ocupado} onClick={() => ejecutar('rechazar')}><XCircle size={15} /> Devolver</button>
        {medicion.estado === 'revision' ? (
          <button type="button" className="btn-base btn-exito" disabled={ocupado || !hayEvidencia} title={hayEvidencia ? '' : 'Sin evidencia no se puede validar'} aria-busy={ocupado} onClick={() => ejecutar('validar')}>
            {ocupado ? <Loader2 size={15} className="girando" /> : <CheckCircle size={15} />} Validar
          </button>
        ) : (
          <button type="button" className="btn-base btn-azul" disabled={ocupado} aria-busy={ocupado} onClick={() => ejecutar('publicar')}>
            {ocupado ? <Loader2 size={15} className="girando" /> : <Globe size={15} />} Publicar
          </button>
        )}
      </div>
    </>
  );
};

export default PanelDictamen;
