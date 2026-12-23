import { useCallback, useEffect, useMemo, useState } from 'react';
import { FileText, Plus } from 'lucide-react';
import { backend } from '../../../lib/sesim/supabase';
import { Fila } from '../capturista/CapturistaSidebar';
import { instrumentoPorAtender, filtrarMesa } from './reglasMesa';
import './VisorCampos.css';

/**
 * Instrumentos de origen — mesa «Instrumentos»: solo la lista de lo que toca atender (L4). La ficha de cada instrumento
 * (`FichaInstrumento`) la abre el contenedor del perfil a la derecha; la lista se limita a pedir que se abra.
 *  · Administrador: los borradores (completar y enviar a revisión).  · Titular: los enviados a revisión y los validados por publicar.
 * El buscador recorre todo el catálogo. `recarga` cambia cuando la ficha guardó algo: la lista se vuelve a leer.
 */
const ESTATUS = { borrador: 'Borrador', revision: 'En revisión', vigente_admin: 'Uso interno', vigente_publico: 'Publicado' };
const ORDEN = ['revision', 'vigente_admin', 'borrador', 'vigente_publico'];

export default function PanelInstrumentos({ titular, onAbrir, onCambio: avisar, recarga = 0 }) {
  const [filas, setFilas] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const cargar = useCallback(() => {
    backend.leer('instrumento_origen', { query: 'select=*&order=id' }).then((r) => { setFilas(r); setError(''); avisar?.(); }).catch((e) => setError(e.message));
  }, [avisar]);
  useEffect(() => { cargar(); }, [cargar, recarga]);
  const lista = useMemo(() => filtrarMesa(filas, q, (i) => instrumentoPorAtender(i, titular), (i) => `${i.id} ${i.clave ?? ''} ${i.nombre ?? ''}`)
    .sort((a, b) => ORDEN.indexOf(a.estatus) - ORDEN.indexOf(b.estatus) || String(a.id).localeCompare(String(b.id), 'es', { numeric: true })), [filas, q, titular]);
  const buscando = q.trim() !== '';

  return (
    <div className="cap-mesa">
      <p className="cap-ayuda">{titular ? 'Aquí ves los instrumentos que esperan tu dictamen: los enviados a revisión y los validados por publicar.' : 'Aquí ves tus borradores: complétalos y envíalos a revisión del Titular. Los devueltos por el Titular vuelven aquí.'} Para encontrar cualquiera del catálogo, usa el buscador.</p>
      <button type="button" className="cap-ver-todo" onClick={() => onAbrir?.(null)}><Plus size={14} aria-hidden="true" /> Nuevo instrumento</button>
      <input type="search" className="form-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar instrumento…" aria-label="Buscar instrumento" />
      {error && <p className="cap-vacio">No se pudo leer: {error}</p>}
      {!filas && !error && <p className="cap-vacio">Cargando…</p>}
      {buscando && filas && <p className="cap-ayuda">Resultados en todo el catálogo: {lista.length}.</p>}
      {lista.map((i) => (
        <Fila key={i.id} Icono={FileText} tipo="Instrumento" titulo={i.clave || i.id} detalle={i.nombre} estado={`${ESTATUS[i.estatus] ?? i.estatus}${i.activo === false ? ' · baja' : ''}`} onClick={() => onAbrir?.(i)} />
      ))}
      {filas && !lista.length && <p className="cap-vacio">{buscando ? 'Ningún instrumento coincide.' : 'No hay instrumentos por atender.'}</p>}
    </div>
  );
}
