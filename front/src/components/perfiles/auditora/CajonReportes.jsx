import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Info, FileDown, Route, Loader2, RefreshCw } from 'lucide-react';
import { cargarEventosAuditoria, TIPOS, ESTADOS } from '../administradora/eventosBitacora';
import { cargarTrazabilidad } from '../../trazabilidad/datos';
import { descargarReporte } from '../../../lib/sesim/reportes';
import { filtrarEventos, reporteR1, reporteR3 } from './reportesAuditor';
import '../../seguimiento/Seguimiento.css';
import '../administradora/VisorCampos.css';
import '../../seguimiento/SeguimientoVidrio.css';
import './Reportes.css';

/**
 * Cajón «Reportes» del Auditor. Solo lectura: arma el archivo con lo que el servidor ya entrega y lo descarga en el navegador;
 * no escribe nada (no hay registro de descargas por ahora). Cada archivo lleva cabecera, aviso de tope/0 registros y huella SHA-256.
 *   R1 Bitácora de auditoría (con filtros) · R2 Expediente (se pide desde Trazabilidad) · R3 Corte del catálogo · R4 y R5 en la siguiente entrega.
 */
const PERFILES = ['Capturista', 'Administrador', 'Administrador Titular'];
const FORMATOS = { pdf: 'PDF', xlsx: 'XLSX', csv: 'CSV' };
const fmtN = (n) => n.toLocaleString('es-MX');

function Tarjeta({ n, titulo, texto, chips, off = false, children }) {
  return (
    <section className={`sv-tarjeta rp-tarjeta${off ? ' rp-tarjeta--off' : ''}`} aria-label={`${n} ${titulo}`}>
      <h3><span className="rp-num">{n}</span> {titulo}{off && <span className="rp-chip">Siguiente entrega</span>}</h3>
      <p>{texto}</p>
      <div className="rp-chips">{chips.map((c) => <span key={c} className="rp-chip">{c}</span>)}</div>
      {children}
    </section>
  );
}

export default function CajonReportes({ sesion, onCerrar, onTrazabilidad }) {
  const raiz = useRef(null);
  const [carga, setCarga] = useState({ estado: 'cargando', datos: null, leidoEn: null, error: '' });
  const [filtros, setFiltros] = useState({ desde: '', hasta: '', tipo: 'todo', perfil: '', estado: '' });
  const [trabajando, setTrabajando] = useState('');
  const [resultado, setResultado] = useState(null);
  const [error, setError] = useState('');

  const leer = useCallback(() => {
    setCarga((c) => ({ ...c, estado: 'cargando', error: '' }));
    cargarEventosAuditoria(null)
      .then((datos) => setCarga({ estado: 'listo', datos, leidoEn: new Date(), error: '' }))
      .catch((e) => setCarga((c) => ({ ...c, estado: 'error', error: e.message })));
  }, []);
  useEffect(() => { leer(); }, [leer]);
  useEffect(() => { raiz.current?.focus(); }, []);
  useEffect(() => {
    const alTeclear = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (raiz.current?.contains(e.target) || e.target === document.body) onCerrar?.();
    };
    document.addEventListener('keydown', alTeclear);
    return () => document.removeEventListener('keydown', alTeclear);
  }, [onCerrar]);

  const cambiar = (k) => (e) => { setFiltros((f) => ({ ...f, [k]: e.target.value })); setResultado(null); };
  const datos = carga.datos;
  const salen = useMemo(() => (datos ? filtrarEventos(datos.eventos, filtros).length : null), [datos, filtros]);
  const fechasMal = filtros.desde && filtros.hasta && filtros.desde > filtros.hasta;
  const hayTope = (datos?.topes?.length ?? 0) > 0;
  const hayFallas = (datos?.fallas?.length ?? 0) > 0;

  const generar = async (codigo, formato) => {
    setError(''); setResultado(null); setTrabajando(`${codigo}-${formato}`);
    try {
      let rep;
      if (codigo === 'R1') rep = await reporteR1({ eventos: datos.eventos, filtros, topes: datos.topes, fallas: datos.fallas, sesion, leidoEn: carga.leidoEn });
      else {
        const d = await cargarTrazabilidad();
        rep = await reporteR3({ d, sesion });
      }
      await descargarReporte(rep, formato);
      setResultado({ codigo, formato: FORMATOS[formato], n: rep.n, huella: rep.huella, avisos: rep.avisos });
    } catch (e) {
      setError(`No se pudo generar el reporte: ${e.message}`);
    } finally { setTrabajando(''); }
  };
  const listo = carga.estado === 'listo' && !fechasMal;
  const Boton = ({ codigo, formato, pri = false, deshabilitado = false }) => (
    <button type="button" className={`rp-btn${pri ? ' rp-btn--pri' : ''}`} disabled={deshabilitado || !!trabajando} onClick={() => generar(codigo, formato)} aria-label={`Descargar ${codigo} en ${FORMATOS[formato]}`}>
      {trabajando === `${codigo}-${formato}` ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <FileDown size={15} aria-hidden="true" />} {FORMATOS[formato]}
    </button>
  );

  return (
    <aside ref={raiz} tabIndex={-1} className="modal-drawer dc-drawer dc-flotante sg-cajon sv sv-cajon rp-cajon" data-alto="media" aria-label="Reportes de auditoría">
      <div className="sv-cab">
        <div className="sv-cab__tit">
          <p className="sv-rotulo">Auditoría · solo lectura</p>
          <h2 className="sv-titulo">Reportes</h2>
        </div>
        <button type="button" className="sv-cerrar" onClick={onCerrar} aria-label="Cerrar y volver al mapa"><X size={22} /></button>
      </div>
      <div className="sv-cuerpo">
        <p className="rp-intro">Cada archivo lleva cabecera (quién lo generó, cuándo, filtros y alcance) y una huella SHA-256 de los datos, para poder comprobar que no se alteraron.</p>

        <Tarjeta n="R1" titulo="Bitácora de auditoría" texto="Eventos de capas, instrumentos, catálogos y cuentas, con filtros." chips={['PDF', 'XLSX', 'CSV']}>
          <div className="rp-form">
            <label>Desde<span className="rp-campo"><input type="date" value={filtros.desde} onChange={cambiar('desde')} aria-label="Desde" /></span></label>
            <label>Hasta<span className="rp-campo"><input type="date" value={filtros.hasta} onChange={cambiar('hasta')} aria-label="Hasta" /></span></label>
            <label>Tipo<span className="rp-campo"><select value={filtros.tipo} onChange={cambiar('tipo')} aria-label="Tipo">
              {TIPOS.map((t) => <option key={t.id} value={t.id}>{t.id === 'todo' ? 'Todos' : t.titulo}</option>)}
            </select></span></label>
            <label>Perfil<span className="rp-campo"><select value={filtros.perfil} onChange={cambiar('perfil')} aria-label="Perfil">
              <option value="">Todos</option>{PERFILES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select></span></label>
            <label className="rp-ancho">Estado del evento<span className="rp-campo"><select value={filtros.estado} onChange={cambiar('estado')} aria-label="Estado del evento">
              <option value="">Todos</option>{Object.entries(ESTADOS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
            </select></span></label>
          </div>
          <div className="rp-cuenta" role="status">
            <Info size={15} aria-hidden="true" />
            <span>
              {carga.estado === 'cargando' && 'Leyendo la bitácora del servidor…'}
              {carga.estado === 'error' && `No se pudo leer la bitácora: ${carga.error}`}
              {fechasMal && 'La fecha «Desde» es posterior a «Hasta».'}
              {listo && salen === 0 && <>Con estos filtros saldrán <b>0 registros</b>. El archivo se genera igual y lo dice.</>}
              {listo && salen > 0 && <>Con estos filtros saldrán <b>{fmtN(salen)} {salen === 1 ? 'registro' : 'registros'}</b>.</>}
            </span>
          </div>
          {listo && hayTope && <div className="rp-aviso" role="status"><Info size={15} aria-hidden="true" /><span><b>Tope de filas.</b> El servidor entrega como máximo {fmtN(5000)} eventos por consulta ({datos.topes.join('; ')}). El archivo llevará este mismo aviso; acota las fechas para ver el resto.</span></div>}
          {listo && hayFallas && <div className="rp-aviso" role="alert"><Info size={15} aria-hidden="true" /><span><b>Fuente no disponible.</b> No se pudo leer: {datos.fallas.join('; ')}. El archivo saldrá marcado como incompleto.</span></div>}
          <div className="rp-formatos">
            <Boton codigo="R1" formato="pdf" pri deshabilitado={!listo} />
            <Boton codigo="R1" formato="xlsx" deshabilitado={!listo} />
            <Boton codigo="R1" formato="csv" deshabilitado={!listo} />
            <button type="button" className="rp-btn" onClick={leer} disabled={carga.estado === 'cargando'} title="Volver a leer la bitácora del servidor"><RefreshCw size={15} aria-hidden="true" /> Releer</button>
          </div>
          {carga.leidoEn && <p className="rp-estado">Datos leídos del servidor a las {carga.leidoEn.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}</p>}
        </Tarjeta>

        <Tarjeta n="R2" titulo="Expediente de trazabilidad" texto="Recorrido completo de una capa, instrumento o indicador. Se pide desde Trazabilidad, en el elemento que estás viendo." chips={['PDF', 'CSV']}>
          <div className="rp-formatos"><button type="button" className="rp-btn" onClick={onTrazabilidad}><Route size={15} aria-hidden="true" /> Ir a Trazabilidad</button></div>
        </Tarjeta>

        <Tarjeta n="R3" titulo="Corte del catálogo" texto="Capas, instrumentos e indicadores tal como están al generar el archivo: estado, quién los subió y quién los validó, fechas y vínculos." chips={['XLSX · una hoja por tipo', 'CSV']}>
          <div className="rp-formatos"><Boton codigo="R3" formato="xlsx" pri /><Boton codigo="R3" formato="csv" /></div>
        </Tarjeta>

        <Tarjeta n="R4" titulo="Devoluciones y plazos" texto="Lo devuelto, a quién, motivo y días hábiles." chips={['CSV', 'PDF']} off />
        <Tarjeta n="R5" titulo="Estado del seguimiento" texto="La vista Ejecutiva de lo publicado, a una fecha." chips={['PDF']} off />

        {resultado && (
          <div className="rp-cuenta" role="status" data-testid="rp-resultado">
            <Info size={15} aria-hidden="true" />
            <span>
              <b>{resultado.codigo} · {resultado.formato} descargado.</b> {fmtN(resultado.n)} {resultado.n === 1 ? 'registro' : 'registros'}. Huella SHA-256: <code>{resultado.huella.slice(0, 16)}…</code>
              {resultado.avisos.length > 0 && <> Aviso: {resultado.avisos[0]}</>}
            </span>
          </div>
        )}
        {error && <div className="aviso aviso-error" role="alert">{error}</div>}
      </div>
    </aside>
  );
}
