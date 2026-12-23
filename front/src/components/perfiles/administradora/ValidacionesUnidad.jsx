import { useState } from 'react';
import { CircleCheck, CircleAlert, Info } from 'lucide-react';
import { UNIDADES_MEDIDA } from './reglasFichaIndicador';
import { reglaDe, validarValor } from '../../../lib/sesim/validacionesUnidad';
import './ValidacionesUnidad.css';

/**
 * «Validaciones por unidad»: una prueba (eliges la unidad, escribes un valor y ves si se aceptaría) y la tabla de las 19 unidades.
 * Solo el porcentaje de 0 a 100 está documentado en los criterios; el resto es propuesta por confirmar.
 * Pieza de referencia: no guarda nada ni habla con el servidor.
 */
export default function ValidacionesUnidad({ unidad: inicial = '', conTabla = true }) {
  const [unidad, setUnidad] = useState(inicial && UNIDADES_MEDIDA.includes(inicial) ? inicial : 'porcentaje');
  const [valor, setValor] = useState('');
  const regla = reglaDe(unidad);
  const v = validarValor(unidad, valor);

  return (
    <div className="vu">
      <div className="vu__prueba">
        <label className="dc-campo"><span>Unidad</span>
          <select className="form-input" value={unidad} onChange={(e) => setUnidad(e.target.value)} aria-label="Unidad a probar">
            {UNIDADES_MEDIDA.map((u) => <option key={u}>{u}</option>)}
          </select>
        </label>
        <label className="dc-campo"><span>Valor de prueba</span>
          <input className="form-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="Escribe un valor" aria-label="Valor de prueba" />
        </label>
      </div>
      <p className={`vu__res${v.vacio ? '' : v.ok ? ' vu__res--ok' : ' vu__res--mal'}`} role="status">
        {v.vacio ? <Info size={15} aria-hidden="true" /> : v.ok ? <CircleCheck size={15} aria-hidden="true" /> : <CircleAlert size={15} aria-hidden="true" />}
        <span>{v.vacio ? `«${unidad}»: ${regla.texto}${regla.documentada ? '' : ' (regla propuesta, por confirmar)'}.` : v.ok ? `Valor válido para «${unidad}».` : v.mensaje}</span>
      </p>
      {conTabla && (
        <div className="vu__tabla-caja">
          <table className="vu__tabla">
            <caption>Las 19 unidades que acepta el catálogo. Solo el porcentaje está documentado en los criterios; las demás reglas son propuesta, por confirmar.</caption>
            <thead><tr><th scope="col">Unidad</th><th scope="col">Qué se acepta al capturar</th></tr></thead>
            <tbody>
              {UNIDADES_MEDIDA.map((u) => {
                const r = reglaDe(u);
                return (
                  <tr key={u} className={u === unidad ? 'vu__fila--actual' : undefined}>
                    <th scope="row">{u}</th>
                    <td>{r.texto}{r.documentada && <small className="vu__doc"> · documentada en los criterios</small>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
