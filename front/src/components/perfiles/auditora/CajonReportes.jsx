import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Info, FileDown, Route, Loader2, RefreshCw, CircleCheck, TriangleAlert, OctagonX, TrendingUp, CircleDashed, Map as MapIcon } from 'lucide-react';
import { cargarEventosAuditoria, TIPOS, ESTADOS } from '../administradora/eventosBitacora';
import { cargarTrazabilidad } from '../../trazabilidad/datos';
import { descargarReporte } from '../../../lib/sesim/reportes';
import { leerDevoluciones, TIPOS_DEVOLUCION, ESTADO_DEVOLUCION, NOMBRE_TIPO, resumenPorEstado, vencidaSinAnotar, etiquetaEstado, fechaCalendario } from '../../../lib/sesim/reporteDevoluciones';
import { leerSeguimiento, corteSeguimiento } from '../../../lib/sesim/reporteSeguimiento';
import { filtrarEventos, reporteR1, reporteR3, reporteR4, reporteR5 } from './reportesAuditor';
import '../../seguimiento/Seguimiento.css';
import '../administradora/VisorCampos.css';
import '../../seguimiento/SeguimientoVidrio.css';
import './Reportes.css';

/**
 * Cajón «Reportes» del Auditor. Solo lectura: arma el archivo con lo que el servidor ya entrega y lo descarga en el navegador;
 * no escribe nada (no hay registro de descargas por ahora). Cada archivo lleva cabecera, aviso de tope/0 registros y huella SHA-256.
 *   R1 Bitácora de auditoría (con filtros) · R2 Expediente (se pide desde Trazabilidad) · R3 Corte del catálogo · R4 Devoluciones y plazos (con filtros; lo lee api.fn_reporte_devoluciones)
 *   · R5 Estado del seguimiento (corte de la vista Ejecutiva con semáforo; las tablas se vuelven a leer del servidor al descargar).
 */
const PERFILES = ['Capturista', 'Administrador', 'Administrador Titular'];
const FORMATOS = { pdf: 'PDF', xlsx: 'XLSX', csv: 'CSV' };
const fmtN = (n) => n.toLocaleString('es-MX');
/** Cuántas devoluciones se enseñan en pantalla como vista previa; el archivo lleva todas. */
const VISTA_PREVIA = 5;
/** Ícono de cada grupo de la vista Ejecutiva (el color nunca va solo: lleva ícono y palabra). */
const ICONO_GRUPO = { 'en-meta': CircleCheck, atencion: TriangleAlert, rezago: OctagonX, comparativo: TrendingUp, neutro: MapIcon, pendiente: CircleDashed };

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
  const [filtros4, setFiltros4] = useState({ desde: '', hasta: '', tipo: '' });
  const [dev, setDev] = useState({ estado: 'cargando', datos: null, leidoEn: null, error: '' });
  const lectura4 = useRef(0);
  const [seg, setSeg] = useState({ estado: 'cargando', datos: null, leidoEn: null, error: '' });
  const [filtros5, setFiltros5] = useState({ eje: '', municipios: true });
  const lectura5 = useRef(0);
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

  const fechas4Mal = !!filtros4.desde && !!filtros4.hasta && filtros4.desde > filtros4.hasta;
  const leer4 = useCallback(() => {
    if (fechas4Mal) return;
    const turno = (lectura4.current += 1); // si cambian los filtros mientras se lee, la respuesta vieja se descarta
    setDev((d) => ({ ...d, estado: 'cargando', error: '' }));
    leerDevoluciones(filtros4)
      .then((datos) => { if (turno === lectura4.current) setDev({ estado: 'listo', datos, leidoEn: new Date(), error: '' }); })
      .catch((e) => { if (turno === lectura4.current) setDev({ estado: 'error', datos: null, leidoEn: null, error: e.message }); });
  }, [filtros4, fechas4Mal]);
  useEffect(() => { leer4(); }, [leer4]);
  const leer5 = useCallback(() => {
    const turno = (lectura5.current += 1);
    setSeg((d) => ({ ...d, estado: 'cargando', error: '' }));
    leerSeguimiento()
      .then(({ datos, leidoEn }) => { if (turno === lectura5.current) setSeg({ estado: 'listo', datos, leidoEn, error: '' }); })
      .catch((e) => { if (turno === lectura5.current) setSeg({ estado: 'error', datos: null, leidoEn: null, error: e.message }); });
  }, []);
  useEffect(() => { leer5(); }, [leer5]);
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
  const cambiar4 = (k) => (e) => { setFiltros4((f) => ({ ...f, [k]: e.target.value })); setResultado(null); };
  const datos = carga.datos;
  const salen = useMemo(() => (datos ? filtrarEventos(datos.eventos, filtros).length : null), [datos, filtros]);
  const fechasMal = filtros.desde && filtros.hasta && filtros.desde > filtros.hasta;
  const hayTope = (datos?.topes?.length ?? 0) > 0;
  const hayFallas = (datos?.fallas?.length ?? 0) > 0;

  const filas4 = dev.datos?.filas ?? [];
  const resumen4 = useMemo(() => resumenPorEstado(filas4), [filas4]);
  const sinAnotar4 = useMemo(() => filas4.filter(vencidaSinAnotar).length, [filas4]);

  const cambiar5 = (k) => (e) => { setFiltros5((f) => ({ ...f, [k]: k === 'municipios' ? e.target.checked : e.target.value })); setResultado(null); };
  // Vista previa del corte con lo leído al abrir; el archivo vuelve a leer del servidor al descargar.
  const corte5 = useMemo(() => {
    if (!seg.datos) return null;
    try { return corteSeguimiento(seg.datos, { ahora: seg.leidoEn, idEje: filtros5.eje, conMunicipios: filtros5.municipios }); } catch { return null; }
  }, [seg.datos, seg.leidoEn, filtros5]);
  const generar = async (codigo, formato) => {
    setError(''); setResultado(null); setTrabajando(`${codigo}-${formato}`);
    try {
      let rep;
      if (codigo === 'R1') rep = await reporteR1({ eventos: datos.eventos, filtros, topes: datos.topes, fallas: datos.fallas, sesion, leidoEn: carga.leidoEn });
      else if (codigo === 'R4') rep = await reporteR4({ filas: filas4, tope: !!dev.datos?.tope, filtros: filtros4, sesion, leidoEn: dev.leidoEn });
      else if (codigo === 'R5') {
        // Corte al momento de generar: se lee de nuevo del servidor y la pantalla se actualiza con lo mismo que lleva el archivo.
        const lectura = await leerSeguimiento();
        setSeg({ estado: 'listo', datos: lectura.datos, leidoEn: lectura.leidoEn, error: '' });
        rep = await reporteR5({ corte: corteSeguimiento(lectura.datos, { ahora: new Date(), idEje: filtros5.eje, conMunicipios: filtros5.municipios }), sesion, leidoEn: lectura.leidoEn });
      }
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
  const listo4 = dev.estado === 'listo' && !fechas4Mal;
  const listo5 = seg.estado === 'listo' && !!corte5;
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

        <Tarjeta n="R4" titulo="Devoluciones y plazos" texto="Capas, instrumentos e indicadores devueltos: motivo, quién devolvió, a quién, fecha límite, días hábiles restantes y estado. Las mediciones no entran." chips={['PDF', 'XLSX', 'CSV']}>
          <div className="rp-form">
            <label>Desde<span className="rp-campo"><input type="date" value={filtros4.desde} onChange={cambiar4('desde')} aria-label="Desde (devoluciones)" /></span></label>
            <label>Hasta<span className="rp-campo"><input type="date" value={filtros4.hasta} onChange={cambiar4('hasta')} aria-label="Hasta (devoluciones)" /></span></label>
            <label className="rp-ancho">Tipo<span className="rp-campo"><select value={filtros4.tipo} onChange={cambiar4('tipo')} aria-label="Tipo (devoluciones)">
              {TIPOS_DEVOLUCION.map((t) => <option key={t.id} value={t.id}>{t.titulo}</option>)}
            </select></span></label>
          </div>
          <p className="rp-nota">Las fechas son las de la devolución, en hora de Ciudad de México, ambas incluidas.</p>
          <div className="rp-cuenta" role="status" data-testid="rp-r4-cuenta">
            <Info size={15} aria-hidden="true" />
            <span>
              {dev.estado === 'cargando' && !fechas4Mal && 'Leyendo las devoluciones del servidor…'}
              {dev.estado === 'error' && `No se pudieron leer las devoluciones: ${dev.error}`}
              {fechas4Mal && 'La fecha «Desde» es posterior a «Hasta».'}
              {listo4 && filas4.length === 0 && <>Con estos filtros saldrán <b>0 registros</b>. El archivo se genera igual y lo dice.</>}
              {listo4 && filas4.length > 0 && <>Con estos filtros saldrán <b>{fmtN(filas4.length)} {filas4.length === 1 ? 'registro' : 'registros'}</b>{dev.datos.tope ? ' (tope)' : ''}.</>}
            </span>
          </div>
          {listo4 && dev.datos.tope && <div className="rp-aviso" role="status" data-testid="rp-r4-tope"><Info size={15} aria-hidden="true" /><span><b>Tope de filas.</b> Un archivo reúne como máximo {fmtN(filas4.length)} devoluciones y hay más con estos filtros. El archivo llevará este mismo aviso; acota las fechas o el tipo para ver el resto.</span></div>}
          {listo4 && resumen4.length > 0 && (
            <ul className="rp-resumen" aria-label="Devoluciones por estado" data-testid="rp-r4-resumen">
              {resumen4.map((r) => (
                <li key={r.estado} className={`rp-est rp-est--${ESTADO_DEVOLUCION[r.estado]?.tono ?? 'e4'}`} title={ESTADO_DEVOLUCION[r.estado]?.nota}>
                  <span className="rp-est__punto" aria-hidden="true" />{ESTADO_DEVOLUCION[r.estado]?.texto ?? r.estado}: <b>{fmtN(r.n)}</b>
                </li>
              ))}
            </ul>
          )}
          {listo4 && sinAnotar4 > 0 && <p className="rp-nota" data-testid="rp-r4-sin-anotar">{fmtN(sinAnotar4)} {sinAnotar4 === 1 ? 'devolución está vencida' : 'devoluciones están vencidas'} por la fecha de hoy, pero la tabla de seguimiento aún las guarda como pendientes; el archivo lo indica en «Estado en la tabla». Consultar este reporte no modifica nada.</p>}
          {listo4 && filas4.length > 0 && (
            <>
              <ul className="rp-prev" aria-label="Vista previa de las devoluciones" data-testid="rp-r4-prev">
                {filas4.slice(0, VISTA_PREVIA).map((f) => (
                  <li key={f.id_dictamen} className="rp-prev__fila">
                    <p className="rp-prev__tit"><span className="rp-chip">{NOMBRE_TIPO[f.tipo] ?? f.tipo}</span><span className="rp-prev__id">{f.objeto_id}</span></p>
                    <p className="rp-prev__nombre">{f.titulo || '(sin título registrado)'}</p>
                    <p className="rp-prev__motivo">{f.motivo}</p>
                    <p className="rp-prev__meta"><span className={`rp-est rp-est--${ESTADO_DEVOLUCION[f.estado]?.tono ?? 'e4'}`}><span className="rp-est__punto" aria-hidden="true" />{etiquetaEstado(f)}</span></p>
                    <p className="rp-prev__meta">
                      Devolvió {f.devuelto_por || 'sin dato'}
                      {f.tipo === 'indicador' ? ' · sin destinatario ni plazo (indicador)'
                        : f.estado === 'sin_seguimiento' ? ' · sin destinatario ni plazo (sin seguimiento)'
                          : <> a {f.destinatario || 'sin dato'} · límite {fechaCalendario(f.fecha_limite) || 'sin dato'}{f.dias_habiles_restantes !== null && f.dias_habiles_restantes !== undefined ? ` · ${f.dias_habiles_restantes} ${f.dias_habiles_restantes === 1 ? 'día hábil' : 'días hábiles'}` : ''}</>}
                    </p>
                  </li>
                ))}
              </ul>
              {filas4.length > VISTA_PREVIA && <p className="rp-nota">Vista previa de {VISTA_PREVIA}; el archivo lleva las {fmtN(filas4.length)}.</p>}
            </>
          )}
          <div className="rp-formatos">
            <Boton codigo="R4" formato="pdf" pri deshabilitado={!listo4} />
            <Boton codigo="R4" formato="xlsx" deshabilitado={!listo4} />
            <Boton codigo="R4" formato="csv" deshabilitado={!listo4} />
            <button type="button" className="rp-btn" onClick={leer4} disabled={dev.estado === 'cargando' || fechas4Mal} title="Volver a leer las devoluciones del servidor"><RefreshCw size={15} aria-hidden="true" /> Releer</button>
          </div>
          {dev.leidoEn && <p className="rp-estado">Datos leídos del servidor a las {dev.leidoEn.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}</p>}
        </Tarjeta>
        <Tarjeta n="R5" titulo="Estado del seguimiento" texto="La vista Ejecutiva de lo publicado, con su semáforo, tal como está al descargar el archivo: cada indicador con su estado, avance y lo que le falta, y su lectura por municipio." chips={['PDF', 'XLSX', 'CSV']}>
          <div className="rp-form">
            <label className="rp-ancho">Estrategia<span className="rp-campo"><select value={filtros5.eje} onChange={cambiar5('eje')} aria-label="Estrategia (seguimiento)">
              <option value="">Todas</option>
              {(seg.datos?.eje_tematico ?? []).slice().sort((a, b) => a.numero_eje - b.numero_eje).map((e) => <option key={e.id} value={String(e.id)}>{`${e.numero_eje}. ${e.nombre}`}</option>)}
            </select></span></label>
          </div>
          <label className="rp-casilla"><input type="checkbox" checked={filtros5.municipios} onChange={cambiar5('municipios')} aria-label="Incluir la lectura por municipio" /> Incluir la lectura por municipio (una fila por municipio con lectura propia)</label>
          <div className="rp-cuenta" role="status" data-testid="rp-r5-cuenta">
            <Info size={15} aria-hidden="true" />
            <span>
              {seg.estado === 'cargando' && 'Leyendo el seguimiento del servidor…'}
              {seg.estado === 'error' && `No se pudo leer el seguimiento: ${seg.error}`}
              {seg.estado === 'listo' && !corte5 && 'No se pudo armar el corte con lo que entregó el servidor.'}
              {listo5 && <><b>{fmtN(corte5.conteo.total)} {corte5.conteo.total === 1 ? 'indicador' : 'indicadores'}</b> en el archivo{corte5.nFilasMunicipio > 0 ? <>, con <b>{fmtN(corte5.nFilasMunicipio)}</b> {corte5.nFilasMunicipio === 1 ? 'fila' : 'filas'} por municipio</> : ''}.</>}
            </span>
          </div>
          {listo5 && (
            <>
              <ul className="rp-resumen" aria-label="Indicadores por estado" data-testid="rp-r5-resumen">
                {corte5.resumen.map((r) => {
                  const Icono = ICONO_GRUPO[r.clave] ?? CircleDashed;
                  return <li key={r.clave} className={`rp-est sv-fam-${r.clave}`}><Icono size={14} aria-hidden="true" />{r.rotulo}: <b>{fmtN(r.n)}</b></li>;
                })}
              </ul>
              <p className="rp-nota" data-testid="rp-r5-alcance">
                {corte5.sinMediciones
                  ? 'Hoy el servidor no tiene mediciones publicadas: ningún indicador tiene valor ni semáforo. El archivo lo dice y no calcula ni rellena ninguna cifra.'
                  : `Mediciones publicadas: ${fmtN(corte5.nMediciones)} · último periodo con dato: ${corte5.ultimoPeriodo ?? 'sin dato'} · municipios con dato: ${corte5.municipiosConDato} de ${corte5.totalMunicipios}.`}
                {' '}{fmtN(corte5.conColor)} de {fmtN(corte5.seg.total)} {corte5.seg.total === 1 ? 'indicador tiene' : 'indicadores tienen'} color hoy.
              </p>
              <p className="rp-nota" data-testid="rp-r5-corte">El corte se toma al descargar: el archivo vuelve a leer el servidor (esta vista previa se leyó a las {seg.leidoEn.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}).</p>
            </>
          )}
          <div className="rp-formatos">
            <Boton codigo="R5" formato="pdf" pri deshabilitado={!listo5} />
            <Boton codigo="R5" formato="xlsx" deshabilitado={!listo5} />
            <Boton codigo="R5" formato="csv" deshabilitado={!listo5} />
            <button type="button" className="rp-btn" onClick={leer5} disabled={seg.estado === 'cargando'} title="Volver a leer el seguimiento del servidor"><RefreshCw size={15} aria-hidden="true" /> Releer</button>
          </div>
        </Tarjeta>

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
