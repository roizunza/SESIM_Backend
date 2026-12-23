import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChartColumn, Plus } from 'lucide-react';
import { backend } from '../../../lib/sesim/supabase';
import { Fila } from '../capturista/CapturistaSidebar';
import { indicadorPorAtender, filtrarMesa } from './reglasMesa';
import './VisorCampos.css';

/**
 * Indicadores — mesa «Indicadores»: solo la lista de lo que toca atender (L4): el Administrador, los que aún tienen datos por llenar;
 * el Titular, los que ya están completos y esperan su aprobación (solo los lee: aprueba o rechaza con nota). El buscador recorre todo el catálogo (aprobados incluidos). El detalle de cada indicador es la ficha (`FichaIndicador`), que el
 * contenedor del perfil abre a la derecha (como el dictamen de capas); la lista se limita a pedir que se abra.
 * Administrador: da de alta y edita mientras no estén aprobados. Titular: revisa, aprueba, retira la aprobación y da de baja (I2).
 * Un indicador no se aprueba sin tendencia o valor de meta (lo exige la base). El umbral del semáforo lo fija solo el Titular.
 * `recarga` cambia cuando la ficha guardó algo: la lista se vuelve a leer.
 */
export default function PanelIndicadores({ titular = false, onCambio: avisar, onAbrir, recarga = 0 }) {
  const [filas, setFilas] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const cargar = useCallback(() => {
    backend.leer('indicador', { query: 'select=*&order=id' }).then((r) => { setFilas(r); setError(''); avisar?.(); }).catch((e) => setError(e.message));
  }, [avisar]);
  useEffect(() => { cargar(); }, [cargar, recarga]);
  const lista = useMemo(() => filtrarMesa(filas, q, (i) => indicadorPorAtender(i, titular), (i) => `${i.id} ${i.nombre ?? ''}`)
    .sort((a, b) => Number(!!a.estatus_aprobado) - Number(!!b.estatus_aprobado) || String(a.id).localeCompare(String(b.id), 'es', { numeric: true })), [filas, q, titular]);
  const buscando = q.trim() !== '';

  return (
    <div className="cap-mesa">
      <p className="cap-ayuda">{titular ? 'Aquí ves los indicadores con todos sus datos que esperan tu aprobación: los lees y los apruebas, o los devuelves con comentario. Si falta un dato, lo termina de llenar el Administrador.' : 'Aquí ves los indicadores a los que todavía les faltan datos por llenar (mínimo y recomendados). Cuando estén completos pasan al Titular.'} Para encontrar cualquiera del catálogo (aprobados incluidos), usa el buscador.</p>
      {!titular && <button type="button" className="cap-ver-todo" onClick={() => onAbrir?.(null)}><Plus size={14} aria-hidden="true" /> Nuevo indicador</button>}
      <input type="search" className="form-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar indicador…" aria-label="Buscar indicador" />
      {error && <p className="cap-vacio">No se pudo leer: {error}</p>}
      {!filas && !error && <p className="cap-vacio">Cargando…</p>}
      {buscando && filas && <p className="cap-ayuda">Resultados en todo el catálogo: {lista.length}.</p>}
      {lista.map((i) => (
        <Fila key={i.id} Icono={ChartColumn} tipo="Indicador" titulo={i.id} detalle={i.nombre} estado={i.activo === false ? 'De baja' : i.estatus_aprobado ? 'Aprobado' : 'Sin aprobar'} onClick={() => onAbrir?.(i)} />
      ))}
      {filas && !lista.length && <p className="cap-vacio">{buscando ? 'Ningún indicador coincide.' : 'No hay indicadores por atender.'}</p>}
    </div>
  );
}
