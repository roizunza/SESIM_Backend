import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChartColumn, Plus } from 'lucide-react';
import { leerIndicadores } from '../../../lib/sesim/indicadoresEnvio';
import { Fila } from '../capturista/CapturistaSidebar';
import { indicadorPorAtender, filtrarMesa } from './reglasMesa';
import { estadoIndicador, ROTULO_ESTADO } from './reglasFichaIndicador';
import './VisorCampos.css';

/**
 * Indicadores — mesa «Indicadores»: solo la lista de lo que toca atender (L4), según el ENVÍO REAL a revisión (migración 263):
 *  · Administrador: los NO enviados (por completar, por enviar o devueltos); de los devueltos se ve la nota del Titular en la propia fila.
 *  · Titular: solo los enviados a revisión (los lee y los aprueba, o los devuelve con comentario; no los edita).
 * El buscador recorre todo el catálogo (aprobados incluidos). El detalle de cada indicador es la ficha (`FichaIndicador`), que el
 * contenedor del perfil abre a la derecha (como el dictamen de capas); la lista se limita a pedir que se abra.
 * Un indicador no se aprueba sin haber sido enviado ni sin tendencia o valor de meta (lo exige la base). El umbral del semáforo lo fija solo el Titular.
 * `recarga` cambia cuando la ficha guardó algo: la lista se vuelve a leer.
 */
export default function PanelIndicadores({ titular = false, onCambio: avisar, onAbrir, recarga = 0 }) {
  const [filas, setFilas] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const cargar = useCallback(() => {
    leerIndicadores().then((r) => { setFilas(r); setError(''); avisar?.(); }).catch((e) => setError(e.message));
  }, [avisar]);
  useEffect(() => { cargar(); }, [cargar, recarga]);
  const lista = useMemo(() => filtrarMesa(filas, q, (i) => indicadorPorAtender(i, titular), (i) => `${i.id} ${i.nombre ?? ''}`)
    .sort((a, b) => Number(!!a.estatus_aprobado) - Number(!!b.estatus_aprobado) || Number(!!b.ultima_devolucion && !b.enviado_revision_en) - Number(!!a.ultima_devolucion && !a.enviado_revision_en)
      || String(a.id).localeCompare(String(b.id), 'es', { numeric: true })), [filas, q, titular]);
  const buscando = q.trim() !== '';

  return (
    <div className="cap-mesa">
      <p className="cap-ayuda">{titular ? 'Aquí ves los indicadores que el Administrador envió a revisión: los lees y los apruebas, o los devuelves con un comentario obligatorio. Los que aún no envía no te llegan.' : 'Aquí ves los indicadores que todavía no están enviados a revisión: por completar, por enviar o devueltos por el Titular (con su nota). Con todos los datos, los envías a revisión desde la ficha; enviado, un indicador ya no se edita ni se retira del envío.'} Para encontrar cualquiera del catálogo (aprobados incluidos), usa el buscador.</p>
      {!titular && <button type="button" className="cap-ver-todo" onClick={() => onAbrir?.(null)}><Plus size={14} aria-hidden="true" /> Nuevo indicador</button>}
      <input type="search" className="form-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar indicador…" aria-label="Buscar indicador" />
      {error && <p className="cap-vacio">No se pudo leer: {error}</p>}
      {!filas && !error && <p className="cap-vacio">Cargando…</p>}
      {buscando && filas && <p className="cap-ayuda">Resultados en todo el catálogo: {lista.length}.</p>}
      {lista.map((i) => (
        <Fila key={i.id} Icono={ChartColumn} tipo="Indicador" titulo={i.id} detalle={i.nombre} estado={ROTULO_ESTADO[estadoIndicador(i)]} alerta={!i.estatus_aprobado && !i.enviado_revision_en && i.ultima_devolucion ? `Nota del Titular: ${i.ultima_devolucion.comentario}` : undefined} onClick={() => onAbrir?.(i)} />
      ))}
      {filas && !lista.length && <p className="cap-vacio">{buscando ? 'Ningún indicador coincide.' : 'No hay indicadores por atender.'}</p>}
    </div>
  );
}
