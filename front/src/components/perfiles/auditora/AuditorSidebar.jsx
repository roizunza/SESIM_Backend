import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  History, LogOut, Route, PanelLeftOpen, PanelLeftClose, Eye, Library, ArrowRight, CircleHelp, ChartColumn,
  Layers, RefreshCw, Hourglass, BadgeCheck, Globe2, FileText, LayoutDashboard, FileDown, Search, CircleSlash, CircleCheck, CircleDashed,
} from 'lucide-react';
import { cerrarSesion } from '../../../lib/sesim/sesion';
import { backend } from '../../../lib/sesim/supabase';
import { Fila } from '../capturista/CapturistaSidebar';
import '../capturista/Capturista.css';
import '../administradora/AdminPerfil.css';
import '../administradora/VisorCampos.css';
import './Auditor.css';

/**
 * Panel del Auditor: el mismo diseño del Capturista y de la administración, en la paleta gris (perfiles-tema.css).
 * Solo observa: ninguna acción cambia datos. Tres pestañas (Capas, Instrumentos, Indicadores) con una sola lista cada una:
 * buscador y filtro «Estado» (Borrador · En revisión · Validada · Publicada). No hay interruptor «Público | Uso interno»: el estado
 * de cada elemento se ve en su etiqueta (icono + contorno, no color, para no confundirlo con el semáforo).
 * Las devoluciones y sus plazos se consultan en la Bitácora; los reportes, en «Reportes».
 */
const ESTATUS = { borrador: 'Borrador', revision: 'En revisión', vigente_admin: 'Validada', vigente_publico: 'Publicada' };
const CLAVE = { borrador: 'borrador', revision: 'revision', vigente_admin: 'validada', vigente_publico: 'publicada' };
const ORDEN_ESTATUS = ['revision', 'vigente_admin', 'borrador', 'vigente_publico'];
const ICONO_ETQ = { borrador: CircleDashed, revision: Hourglass, validada: BadgeCheck, publicada: Globe2, propuesta: RefreshCw, baja: CircleSlash, aprobado: CircleCheck, sin: CircleDashed };
const OPC_ELEMENTO = [['borrador', 'Borrador'], ['revision', 'En revisión'], ['validada', 'Validada'], ['publicada', 'Publicada']];
const OPC_INSTRUMENTO = [...OPC_ELEMENTO, ['baja', 'De baja']];
const OPC_INDICADOR = [['aprobado', 'Aprobado'], ['sin', 'Sin aprobar'], ['baja', 'De baja']];

/** Estado en la lista: icono y contorno distintos (punteado, sólido, relleno); nunca solo color. */
function Etiqueta({ clave, texto }) {
  const Icono = ICONO_ETQ[clave] ?? CircleDashed;
  return <span className={`aud-etq aud-etq--${clave}`}><Icono size={12} aria-hidden="true" /> {texto}</span>;
}

/** Lista única: buscador + filtro «Estado» + filas. `filas` ya trae { clave, etiqueta, ... } por elemento. */
function Lista({ ayuda, opciones, items, cargando, error, vacio, onAbrirCapas, Icono, tipo, textoDe }) {
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState('todos');
  const lista = useMemo(() => {
    const t = q.trim().toLowerCase();
    return items.filter((i) => (estado === 'todos' || i.clave === estado) && (!t || textoDe(i).toLowerCase().includes(t)));
  }, [items, q, estado, textoDe]);
  return (
    <div className="cap-mesa">
      <p className="cap-ayuda">{ayuda}</p>
      <div className="aud-filtros">
        <label className="aud-campo"><Search size={14} aria-hidden="true" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar…" aria-label="Buscar" /></label>
        <label className="aud-campo aud-campo--estado"><select value={estado} onChange={(e) => setEstado(e.target.value)} aria-label="Estado">
          <option value="todos">Estado: todos</option>
          {opciones.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select></label>
      </div>
      {error && <p className="cap-vacio">No se pudo leer: {error}</p>}
      {cargando && !error && <p className="cap-vacio">Cargando…</p>}
      {!cargando && !error && lista.length === 0 && <p className="cap-vacio">{vacio}</p>}
      {lista.map((i) => <Fila key={i.id} Icono={Icono} tipo={tipo} titulo={i.titulo} detalle={i.detalle} estado={<Etiqueta clave={i.etqClave} texto={i.etiqueta} />} onClick={i.onClick} />)}
      {!cargando && !error && <p className="aud-cuenta">{lista.length} {lista.length === 1 ? 'elemento' : 'elementos'} · solo lectura</p>}
      {onAbrirCapas && <button type="button" className="cap-ver-todo" onClick={onAbrirCapas}>Abrir las capas del mapa <ArrowRight size={13} aria-hidden="true" /></button>}
    </div>
  );
}

function PanelCapas({ capasTodas, onVerCapa, onAbrirCapas }) {
  const items = useMemo(() => [...capasTodas].sort((a, b) => {
    const pa = a.metadatos_extra?.actualizacion_pendiente?.estado === 'pendiente' ? -1 : ORDEN_ESTATUS.indexOf(a.estatus);
    const pb = b.metadatos_extra?.actualizacion_pendiente?.estado === 'pendiente' ? -1 : ORDEN_ESTATUS.indexOf(b.estatus);
    return pa - pb || a.id.localeCompare(b.id, 'es');
  }).map((c) => {
    const prop = c.metadatos_extra?.actualizacion_pendiente?.estado === 'pendiente';
    return { id: c.id, titulo: c.id, detalle: c.titulo, clave: CLAVE[c.estatus] ?? c.estatus, etqClave: prop ? 'propuesta' : CLAVE[c.estatus] ?? 'borrador', etiqueta: prop ? 'Actualización propuesta' : ESTATUS[c.estatus] ?? c.estatus, onClick: () => onVerCapa(c.id) };
  }), [capasTodas, onVerCapa]);
  return <Lista ayuda="Todas las capas, también las que aún no son públicas. Pulsa una para abrir su ficha en consulta." opciones={OPC_ELEMENTO} items={items}
    cargando={capasTodas.length === 0} vacio="No hay capas con ese estado." onAbrirCapas={onAbrirCapas} Icono={Layers} tipo="Capa" textoDe={(i) => `${i.titulo} ${i.detalle}`} />;
}

function PanelTabla({ tabla, query, Icono, tipo, ayuda, opciones, aItem, vacio }) {
  const [filas, setFilas] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let vivo = true;
    backend.leer(tabla, { query }).then((f) => { if (vivo) setFilas(f); }).catch((e) => { if (vivo) setError(e.message); });
    return () => { vivo = false; };
  }, [tabla, query]);
  const items = useMemo(() => (filas ?? []).map(aItem), [filas, aItem]);
  return <Lista ayuda={ayuda} opciones={opciones} items={items} cargando={!filas} error={error} vacio={vacio} Icono={Icono} tipo={tipo} textoDe={(i) => `${i.titulo} ${i.detalle}`} />;
}

const itemInstrumento = (i) => {
  const baja = i.activo === false;
  const clave = baja ? 'baja' : CLAVE[i.estatus] ?? i.estatus;
  return { id: i.id, titulo: i.clave || i.id, detalle: i.nombre, clave, etqClave: clave, etiqueta: baja ? `De baja (${ESTATUS[i.estatus] ?? i.estatus})` : ESTATUS[i.estatus] ?? i.estatus };
};
const itemIndicador = (i) => {
  const clave = i.activo === false ? 'baja' : i.estatus_aprobado ? 'aprobado' : 'sin';
  return { id: i.id, titulo: i.id, detalle: i.nombre, clave, etqClave: clave, etiqueta: clave === 'baja' ? 'De baja' : clave === 'aprobado' ? 'Aprobado' : 'Sin aprobar' };
};

const PanelInstrumentos = () => (
  <PanelTabla tabla="instrumento_origen" query="select=*&order=id" Icono={FileText} tipo="Instrumento" opciones={OPC_INSTRUMENTO} aItem={itemInstrumento}
    ayuda="Leyes, planes y programas de los que salen los indicadores." vacio="No hay instrumentos con ese estado." />
);

const PanelIndicadores = () => (
  <PanelTabla tabla="indicador" query="select=id,nombre,estatus_aprobado,activo&order=id" Icono={ChartColumn} tipo="Indicador" opciones={OPC_INDICADOR} aItem={itemIndicador}
    ayuda="Catálogo de indicadores. Los aprueba el Titular." vacio="No hay indicadores con ese estado." />
);

export default function AuditorSidebar({
  abierto, setAbierto, esMovil, sesion, capasTodas = [], onVerCapa, onGuia, onAbrirCapas, seguimientoAbierto = false, onSeguimiento, reportesAbierto = false, onReportes,
}) {
  const navigate = useNavigate();
  const [pestana, setPestana] = useState('capas');
  const salir = () => { cerrarSesion(); navigate('/'); };
  if (esMovil && !abierto) return null;

  if (!esMovil && !abierto) {
    return (
      <aside className="cap-barra cap-barra--riel" aria-label="Panel de auditoría (plegado)">
        <span className="cap-insignia" aria-hidden="true"><Eye size={24} /></span>
        <button type="button" className="cap-riel__btn cap-riel__btn--activo" onClick={() => { setPestana('capas'); setAbierto(true); }} title="Capas" aria-label="Capas"><Layers size={20} /></button>
        <button type="button" className="cap-riel__btn" onClick={() => navigate('/trazabilidad')} title="Trazabilidad" aria-label="Trazabilidad"><Route size={20} /></button>
        <button type="button" className="cap-riel__btn cap-toggle" onClick={() => setAbierto(true)} title="Abrir mi panel" aria-label="Abrir mi panel"><PanelLeftOpen size={20} /></button>
        <div className="cap-pestanas cap-pestanas--riel">
          <button type="button" className="cap-riel__btn" onClick={onAbrirCapas} title="Capas del mapa" aria-label="Capas del mapa"><Library size={20} /></button>
          <button type="button" className="cap-riel__btn" onClick={() => { setPestana('instrumentos'); setAbierto(true); }} title="Instrumentos" aria-label="Instrumentos"><FileText size={20} /></button>
          <button type="button" className="cap-riel__btn" onClick={() => { setPestana('indicadores'); setAbierto(true); }} title="Indicadores" aria-label="Indicadores"><ChartColumn size={20} /></button>
          {onSeguimiento && <button type="button" className={`cap-riel__btn${seguimientoAbierto ? ' cap-riel__btn--activo' : ''}`} onClick={onSeguimiento} aria-pressed={seguimientoAbierto} title="Seguimiento" aria-label="Seguimiento"><LayoutDashboard size={20} /></button>}
          {onReportes && <button type="button" className={`cap-riel__btn${reportesAbierto ? ' cap-riel__btn--activo' : ''}`} onClick={onReportes} aria-pressed={reportesAbierto} title="Reportes" aria-label="Reportes"><FileDown size={20} /></button>}
        </div>
        <span className="cap-riel__sep" />
        <button type="button" className="cap-riel__btn cap-bitacora" onClick={() => navigate('/bitacora')} title="Bitácora" aria-label="Bitácora"><History size={20} /></button>
        {onGuia && <button type="button" className="cap-riel__btn cap-guia-btn" onClick={onGuia} title="Guía" aria-label="Guía"><CircleHelp size={20} /></button>}
        <button type="button" className="cap-riel__btn" onClick={salir} title="Cerrar sesión" aria-label="Cerrar sesión"><LogOut size={20} /></button>
      </aside>
    );
  }

  return (
    <aside className="cap-barra cap-barra--abierta" aria-label="Panel de auditoría">
      <header className="cap-cab cap-cab--compacta">
        <div className="cap-cab__fila">
          <span className="cap-insignia" aria-hidden="true"><Eye size={22} /></span>
          <span className="cap-cab__id">
            <span className="cap-rol">Auditor</span>
            <strong className="cap-nombre">{sesion?.nombre || 'Sin nombre registrado'}</strong>
          </span>
          <button type="button" className="cap-icono cap-toggle" onClick={() => setAbierto(false)} title={esMovil ? 'Cerrar panel' : 'Plegar panel'} aria-label={esMovil ? 'Cerrar panel' : 'Plegar panel'}><PanelLeftClose size={20} /></button>
        </div>
      </header>

      <div className="adm-accesos" role="group" aria-label="Accesos">
        <button type="button" className="adm-acceso" onClick={() => navigate('/trazabilidad')} title="La vida de una capa, un instrumento o un indicador, de principio a fin">
          <Route size={16} aria-hidden="true" /> Trazabilidad
        </button>
        {onSeguimiento && (
          <button type="button" className="adm-acceso adm-acceso--seguimiento" onClick={onSeguimiento} aria-pressed={seguimientoAbierto} aria-label="Seguimiento" title="Cómo van los indicadores, con el mapa">
            <LayoutDashboard size={16} aria-hidden="true" /> Seguimiento
          </button>
        )}
        {onReportes && (
          <button type="button" className="adm-acceso adm-acceso--reportes" onClick={onReportes} aria-pressed={reportesAbierto} aria-label="Reportes" title="Descargar reportes de auditoría (PDF, XLSX, CSV)">
            <FileDown size={16} aria-hidden="true" /> Reportes
          </button>
        )}
      </div>

      <div className="cap-cola">
        <div className="cap-pestanas cap-pestanas--carpeta adm-cuatro" role="tablist" aria-label="Panel de consulta">
          <button type="button" role="tab" aria-selected={pestana === 'capas'} className={`cap-pestana${pestana === 'capas' ? ' cap-pestana--activa' : ''}`} onClick={() => setPestana('capas')}>
            <Layers size={16} aria-hidden="true" className="cap-pestana__ico" /> Capas
          </button>
          <button type="button" role="tab" aria-selected={pestana === 'instrumentos'} className={`cap-pestana${pestana === 'instrumentos' ? ' cap-pestana--activa' : ''}`} onClick={() => setPestana('instrumentos')}>
            <FileText size={16} aria-hidden="true" className="cap-pestana__ico" /> Instrumentos
          </button>
          <button type="button" role="tab" aria-selected={pestana === 'indicadores'} className={`cap-pestana${pestana === 'indicadores' ? ' cap-pestana--activa' : ''}`} onClick={() => setPestana('indicadores')}>
            <ChartColumn size={16} aria-hidden="true" className="cap-pestana__ico" /> Indicadores
          </button>
        </div>

        <div className="cap-carpeta cap-carpeta--mesa" role="tabpanel">
          {pestana === 'capas' && <PanelCapas capasTodas={capasTodas} onVerCapa={onVerCapa} onAbrirCapas={onAbrirCapas} />}
          {pestana === 'instrumentos' && <PanelInstrumentos />}
          {pestana === 'indicadores' && <PanelIndicadores />}
        </div>
      </div>

      <footer className="cap-pie cap-pie--fila">
        <button type="button" className="cap-mini cap-bitacora" onClick={() => navigate('/bitacora')}><History size={16} aria-hidden="true" /> Bitácora</button>
        {onGuia && <button type="button" className="cap-mini cap-guia-btn" onClick={onGuia}><CircleHelp size={16} aria-hidden="true" /> Guía</button>}
        <button type="button" className="cap-mini" onClick={salir}><LogOut size={16} aria-hidden="true" /> Salir</button>
      </footer>
    </aside>
  );
}
