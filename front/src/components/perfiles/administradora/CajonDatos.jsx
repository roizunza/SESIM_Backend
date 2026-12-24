import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  X, Circle, Pencil, Hourglass, CornerUpLeft, Check, BadgeCheck, Table2, ClipboardPen, ClipboardCheck, Loader2, Info, CalendarRange, RefreshCw, Lock,
} from 'lucide-react';
import { tablas } from '../../../lib/sesim/api';
import { useSesion } from '../../../lib/sesim/sesion';
import {
  ROTULO_ESTADO, TIPOS_PERIODO, CORTES, ID_ESTADO, nombreCorte, periodoDe, indicadoresMedibles, unidadesDeCaptura, celda, resumenPeriodo, vencida, armarEstado,
} from '../../../lib/sesim/datosMedicion';
import { tiendaDatos, cargarDatos } from '../../../lib/sesim/datosMedicionApi';
import CapturaDatos from './CapturaDatos';
import RevisionDatos from './RevisionDatos';
import './CajonDatos.css';

/**
 * «Datos» (Bloque 3 · Paso 2, migración 265): matriz «Por capturar», captura del Administrador y revisión del Titular, contra el servidor.
 * Lo capturado queda en la base (api.fn_*): sobrevive a recargar y lo ven las personas con permiso. El Capturista no entra aquí.
 * Catálogos (indicadores, unidades territoriales): api.indicador y api.unidad_territorial. Mediciones, anexos y devoluciones: datosMedicionApi.js.
 */
const ICONO_ESTADO = { borrador: Pencil, revision: Hourglass, devuelta: CornerUpLeft, validada: Check, publicada: BadgeCheck };

/** Solo el Administrador y el Titular entran a «Datos»; cualquier otro perfil (el Capturista, por ejemplo) no ve ni mediciones ni captura. */
export default function CajonDatos({ titular, onClose }) {
  const sesion = useSesion();
  if (!['administrador', 'administrador_titular'].includes(sesion?.perfil)) return <SinAcceso onClose={onClose} />;
  return <CajonDatosInterno titular={titular} onClose={onClose} sesion={sesion} />;
}

function SinAcceso({ onClose }) {
  return (
    <div className="modal-drawer dc-drawer dc-flotante cd" role="dialog" aria-modal="false" aria-label="Datos de indicadores">
      <div className="modal-drawer-header">
        <div><h3 className="dc-titulo">Datos de indicadores</h3></div>
        <button type="button" className="btn-close-drawer" onClick={onClose} aria-label="Cerrar"><X size={20} /></button>
      </div>
      <div className="modal-drawer-content dc-cuerpo">
        <div className="aviso aviso-error" role="alert"><Lock size={14} aria-hidden="true" /> Su perfil no tiene acceso a las mediciones. La captura la hace el Administrador y la revisión, el Administrador Titular.</div>
      </div>
    </div>
  );
}

function CajonDatosInterno({ titular, onClose, sesion }) {
  const datos = useSyncExternalStore(tiendaDatos.suscribir, tiendaDatos.leer);
  const [cat, setCat] = useState({ cargando: true, error: '', indicadores: [], totalInd: 0, municipios: [] });
  const [vista, setVista] = useState('matriz'); // 'matriz' | 'trabajo'
  const [per, setPer] = useState({ tipo: 'anual', anio: String(new Date().getFullYear()), corte: 1 });
  const [indSel, setIndSel] = useState('');
  const [unidadSel, setUnidadSel] = useState('');
  const periodo = useMemo(() => periodoDe(per), [per]);
  const estado = useMemo(() => armarEstado(datos.lecturas, periodo, sesion?.id ?? null), [datos.lecturas, periodo, sesion?.id]);
  // Cada vez que se abre el cajón se vuelve a leer: lo que hicieron otras personas ya está en el servidor.
  useEffect(() => { cargarDatos(); }, []);

  useEffect(() => {
    let vivo = true;
    tablas(['indicador', 'unidad_territorial']).then((t) => {
      if (!vivo) return;
      setCat({
        cargando: false, error: '',
        indicadores: indicadoresMedibles(t.indicador),
        totalInd: (t.indicador ?? []).length,
        // api.unidad_territorial trae el nombre en `nom_mun` (no en `nombre`): se normaliza aquí para la matriz y la captura.
        municipios: (t.unidad_territorial ?? []).filter((u) => u.nivel === 'municipio').map((u) => ({ ...u, nombre: u.nombre ?? u.nom_mun })),
      });
    }).catch((e) => { if (vivo) setCat((c) => ({ ...c, cargando: false, error: e.message || 'No se pudo leer el catálogo.' })); });
    return () => { vivo = false; };
  }, []);

  useEffect(() => {
    const alTeclear = (e) => { if (e.key === 'Escape') onClose(); };
    globalThis.addEventListener('keydown', alTeclear);
    return () => globalThis.removeEventListener('keydown', alTeclear);
  }, [onClose]);

  const indicador = cat.indicadores.find((i) => i.id === indSel) ?? null;
  const columnas = useMemo(() => [{ id: ID_ESTADO, nombre: 'Estado', nivel: 'estado' }, ...[...cat.municipios].sort((a, b) => String(a.id).localeCompare(String(b.id)))], [cat.municipios]);
  const resumen = useMemo(() => (periodo ? resumenPeriodo(estado, periodo) : null), [estado, periodo]);

  const abrir = (idInd, idUnidad = '') => { setIndSel(idInd); setUnidadSel(idUnidad); setVista('trabajo'); };
  const setCorteSeguro = (tipo) => setPer((p) => ({ ...p, tipo, corte: Math.min(p.corte, CORTES[tipo]) }));

  return (
    <div className="modal-drawer dc-drawer dc-flotante cd" role="dialog" aria-modal="false" aria-label="Datos de indicadores">
      <div className="modal-drawer-header">
        <div>
          <p className="dc-rotulo">{titular ? 'Administrador Titular · revisa' : 'Administrador · captura'}</p>
          <h3 className="dc-titulo">Datos de indicadores</h3>
        </div>
        <button type="button" className="btn-close-drawer" onClick={onClose} aria-label="Cerrar"><X size={20} /></button>
      </div>

      <div className="modal-drawer-content dc-cuerpo">
        <details className="cd-frontera" open={vista === 'matriz'}>
          <summary><Info size={15} aria-hidden="true" /> Qué se hace aquí y qué se hace en «Indicadores»</summary>
          <p><strong>Indicadores</strong> (botón del riel): se arma y se completa la ficha y el catálogo, hasta que el Titular la aprueba.</p>
          <p><strong>Datos</strong> (esta ventana): {titular ? 'se revisan' : 'se capturan'} las mediciones y los anexos, <strong>solo de indicadores ya aprobados y activos</strong>{!cat.cargando && !cat.error ? <> — ahora {cat.indicadores.length} de {cat.totalInd}</> : null}. Los demás siguen en «Indicadores».</p>
        </details>

        <details className="cd-periodo-det" open={!periodo}>
          <summary><CalendarRange size={15} aria-hidden="true" /> Periodo: <strong>{periodo ? periodo.etiqueta : 'no válido'}</strong> <span className="cd-cambiar">cambiar</span></summary>
        <fieldset className="cd-periodo">
          <legend className="cd-solo-lector">Periodo (lo eliges tú)</legend>
          <label className="dc-campo"><span>Tipo</span>
            <select className="form-input" value={per.tipo} onChange={(e) => setCorteSeguro(e.target.value)} aria-label="Tipo de periodo">
              {TIPOS_PERIODO.map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
          <label className="dc-campo"><span>Año</span>
            <input className="form-input" type="number" min="2000" max="2100" step="1" value={per.anio} onChange={(e) => setPer((p) => ({ ...p, anio: e.target.value }))} aria-label="Año" />
          </label>
          {per.tipo !== 'anual' && (
            <label className="dc-campo"><span>Corte</span>
              <select className="form-input" value={per.corte} onChange={(e) => setPer((p) => ({ ...p, corte: Number(e.target.value) }))} aria-label="Corte del periodo">
                {Array.from({ length: CORTES[per.tipo] }, (_, i) => i + 1).map((c) => <option key={c} value={c}>{nombreCorte(per.tipo, c)}</option>)}
              </select>
            </label>
          )}
        </fieldset>
        </details>
        {!periodo && <div className="aviso aviso-error" role="alert">Periodo no válido: el año va de 2000 a 2100.</div>}

        <div className="cd-pestanas" role="tablist" aria-label="Vista">
          <button type="button" role="tab" aria-selected={vista === 'matriz'} className={vista === 'matriz' ? 'on' : ''} onClick={() => setVista('matriz')}><Table2 size={15} aria-hidden="true" /> Por capturar</button>
          <button type="button" role="tab" aria-selected={vista === 'trabajo'} className={vista === 'trabajo' ? 'on' : ''} onClick={() => setVista('trabajo')}>
            {titular ? <ClipboardCheck size={15} aria-hidden="true" /> : <ClipboardPen size={15} aria-hidden="true" />} {titular ? 'Revisar' : 'Capturar'}
          </button>
        </div>
        <p className="cd-nota cd-actualizar">
          <button type="button" className="btn-base btn-tertiary" onClick={() => cargarDatos()} disabled={datos.cargando} aria-label="Volver a leer las mediciones del servidor">
            <RefreshCw size={14} className={datos.cargando ? 'spin' : undefined} aria-hidden="true" /> Actualizar
          </button>
          {datos.cargado && !datos.cargando && <span> Mediciones leídas del servidor: {estado.medicionesTotal}.</span>}
        </p>

        {cat.cargando && <p className="fi-vacio"><Loader2 size={14} className="spin" aria-hidden="true" /> Leyendo el catálogo…</p>}
        {cat.error && <div className="aviso aviso-error" role="alert">No se pudo leer el catálogo: {cat.error}</div>}
        {datos.cargando && !datos.cargado && <p className="fi-vacio"><Loader2 size={14} className="spin" aria-hidden="true" /> Leyendo las mediciones…</p>}
        {datos.error && <div className="aviso aviso-error" role="alert">No se pudieron leer las mediciones: {datos.error} <button type="button" className="btn-base btn-tertiary" onClick={() => cargarDatos()}>Reintentar</button></div>}

        {!cat.cargando && !cat.error && datos.cargado && periodo && vista === 'matriz' && (
          <Matriz cat={cat} columnas={columnas} estado={estado} periodo={periodo} resumen={resumen} onAbrir={abrir} />
        )}
        {!cat.cargando && !cat.error && datos.cargado && periodo && vista === 'trabajo' && !titular && (
          <CapturaDatos cat={cat} estado={estado} periodo={periodo} indSel={indSel} onElegir={setIndSel} unidadSel={unidadSel} />
        )}
        {!cat.cargando && !cat.error && datos.cargado && periodo && vista === 'trabajo' && titular && (
          <RevisionDatos cat={cat} estado={estado} periodo={periodo} indSel={indSel} onElegir={setIndSel} sesion={sesion}
            onIrPeriodo={(e) => setPer({ tipo: e.tipo, anio: String(e.anio), corte: e.corte })} />
        )}
        {indicador === null && indSel && <p className="fi-vacio">El indicador elegido ya no está entre los medibles.</p>}
      </div>
    </div>
  );
}

function Matriz({ cat, columnas, estado, periodo, resumen, onAbrir }) {
  if (!cat.indicadores.length) return <p className="fi-vacio">Todavía no hay indicadores aprobados y activos: solo esos se miden. Los {cat.totalInd} que hay se arman, se completan y se aprueban en «Indicadores».</p>;
  if (cat.municipios.length === 0) return <div className="aviso aviso-error" role="alert">El catálogo no devolvió municipios (unidad territorial nivel «municipio»): no se puede armar la matriz.</div>;
  const total = Object.values(resumen).reduce((a, b) => a + b, 0);
  return (
    <section className="dc-bloque" aria-label="Por capturar">
      <h4>Por capturar · {periodo.etiqueta}</h4>
      <p className="cd-nota">Indicadores aprobados y activos. Cada casilla es un indicador en una unidad; los indicadores estatales solo se capturan en «Estado» y los demás, solo por municipio. Toca una casilla para trabajarla.</p>
      <ul className="cd-leyenda" aria-label="Qué significa cada ícono">
        <li><Circle size={13} aria-hidden="true" /> Sin captura</li>
        {Object.entries(ROTULO_ESTADO).map(([k, t]) => { const I = ICONO_ESTADO[k]; return <li key={k}><I size={13} aria-hidden="true" /> {t}{resumen[k] ? ` (${resumen[k]})` : ''}</li>; })}
      </ul>
      {total > 0 && <p className="cd-nota">{total} casilla{total === 1 ? '' : 's'} con algo capturado en este periodo.</p>}
      {total === 0 && <p className="cd-nota">Todavía no hay nada capturado en este periodo{estado.periodoExiste ? '' : ' (el periodo se crea en el servidor al guardar la primera medición)'}.</p>}
      <div className="cd-matriz-caja">
        <table className="cd-matriz">
          <caption className="cd-solo-lector">Matriz de indicadores por unidad territorial, periodo {periodo.etiqueta}</caption>
          <thead>
            <tr>
              <th scope="col" className="cd-ind">Indicador</th>
              {columnas.map((u) => <th key={u.id} scope="col" className="cd-col"><span>{u.nombre}</span></th>)}
            </tr>
          </thead>
          <tbody>
            {cat.indicadores.map((i) => {
              const unidades = new Set(unidadesDeCaptura(i, cat.municipios).map((u) => u.id));
              return (
                <tr key={i.id}>
                  <th scope="row" className="cd-ind"><code>{i.id}</code><small>{i.nombre}</small></th>
                  {columnas.map((u) => {
                    if (!unidades.has(u.id)) return <td key={u.id} className="cd-celda cd-celda--no" title="No aplica a este indicador"><span aria-label="No aplica">·</span></td>;
                    const r = celda(estado, i.id, u.id, periodo);
                    const Ic = r ? ICONO_ESTADO[r.estado] : Circle;
                    const texto = r ? `${ROTULO_ESTADO[r.estado]}${r.sinDato ? ', sin dato' : ''}${vencida(r) ? ', plazo vencido' : ''}` : 'Sin captura';
                    return (
                      <td key={u.id} className="cd-celda">
                        <button type="button" className={`cd-btn-celda${r ? ` cd-btn-celda--${r.estado}` : ''}`} title={`${i.id} · ${u.nombre}: ${texto}`} aria-label={`${i.id}, ${u.nombre}: ${texto}`} onClick={() => onAbrir(i.id, u.id)}>
                          <Ic size={15} aria-hidden="true" />{r?.sinDato && <i className="cd-sd" aria-hidden="true">s/d</i>}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
