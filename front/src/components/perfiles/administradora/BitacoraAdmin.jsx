import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Download, Search, History, ChevronDown, Quote, Route, FileDown, Loader2 } from 'lucide-react';
import { backend } from '../../../lib/sesim/supabase';
import { useSesion } from '../../../lib/sesim/sesion';
import { fechaCorta } from '../comun/formato';
import { TIPOS, ESTADOS, ROL, deOperativa, deCatalogo, deCuenta, cargarEventosAuditoria } from './eventosBitacora';
import { filtrarEventos, reporteR1 } from '../auditora/reportesAuditor';
import { descargarReporte } from '../../../lib/sesim/reportes';
import '../capturista/MiHistorial.css';
import './BitacoraAdmin.css';

/**
 * Bitácora de la administración (Administrador y Administrador Titular): el registro completo, en una sola línea de tiempo.
 * Es un registro: solo se agrega, nunca se edita. Tres fuentes reales del servidor; la RLS decide qué trae cada una:
 *   · api.bitacora_operativa → capas e instrumentos (altas, envíos, dictámenes, devoluciones, actualizaciones) de TODO el equipo.
 *   · api.bitacora_catalogos → catálogos, vínculos, umbrales e invitaciones. El Administrador no ve las invitaciones; el Titular sí.
 *   · api.bitacora           → cuentas: el Administrador, las de capturistas y la suya; el Titular, todas.
 */

const isoLocal = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
const dia = (iso) => isoLocal(new Date(iso));
const etiquetaDia = (d) => {
  if (d === isoLocal(new Date())) return 'Hoy';
  if (d === isoLocal(new Date(Date.now() - 864e5))) return 'Ayer';
  const [a, m, n] = d.split('-').map(Number);
  return new Date(a, m - 1, n).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
};
const hora = (iso) => new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });


export default function BitacoraAdmin() {
  const navigate = useNavigate();
  const sesion = useSesion();
  const yo = sesion?.id;
  const auditor = sesion?.perfil === 'auditor';
  const titular = sesion?.perfil === 'administrador_titular' || auditor;
  const [eventos, setEventos] = useState(null);
  const [usuarios, setUsuarios] = useState([]);
  const [errores, setErrores] = useState([]);
  const [tipo, setTipo] = useState('todo');
  const [estado, setEstado] = useState('');
  const [persona, setPersona] = useState('');
  const [q, setQ] = useState('');
  const [desde, setDesde] = useState(''); // solo Auditor
  const [hasta, setHasta] = useState('');
  const [exportando, setExportando] = useState('');
  const [avisoExp, setAvisoExp] = useState(null);
  const [abierto, setAbierto] = useState(null);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const [op, cat, cta] = await Promise.allSettled([
        backend.leer('bitacora_operativa', { query: 'select=*&order=creado_en.desc&limit=800' }),
        backend.leer('bitacora_catalogos', { query: 'select=*&order=creado_en.desc&limit=800' }),
        backend.rest('bitacora', { query: 'order=creado_en.desc&limit=400' }),
      ]);
      if (!vivo) return;
      const lista = []; const fallas = [];
      if (op.status === 'fulfilled') lista.push(...op.value.map((r) => deOperativa(r, yo))); else fallas.push(`capas e instrumentos (${op.reason?.message})`);
      if (cat.status === 'fulfilled') lista.push(...cat.value.map((r) => deCatalogo(r, yo))); else fallas.push(`catálogos (${cat.reason?.message})`);
      if (cta.status === 'fulfilled') lista.push(...cta.value.map((r) => deCuenta(r, yo))); else fallas.push(`cuentas (${cta.reason?.message})`);
      setEventos(lista.sort((a, b) => String(b.cuando).localeCompare(String(a.cuando))));
      setErrores(fallas);
    })();
    // Lista de usuarios: la RLS decide quién se ve (el Titular ve todas las cuentas; el Administrador, capturistas y la suya).
    backend.leer('perfil', { query: 'select=*&order=nombre' })
      .then((r) => { if (vivo && Array.isArray(r)) setUsuarios(r); }).catch(() => {});
    return () => { vivo = false; };
  }, [yo]);

  const personas = useMemo(() => {
    const m = new Map();
    usuarios.forEach((u0) => { const u = { ...u0, id: u0.id_usuario ?? u0.id }; m.set(u.id, u.id === yo ? 'Yo' : `${u.nombre}${ROL[u.rol] ? ` · ${ROL[u.rol]}` : ''}${u.activo === false ? ' (baja)' : ''}`); });
    (eventos ?? []).forEach((e) => { if (e.quien.id) m.set(e.quien.id, e.quien.yo ? 'Yo' : `${e.quien.nombre}${e.quien.rol ? ` · ${e.quien.rol}` : ''}`); });
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'es'));
  }, [eventos, usuarios, yo]);

  const filtros = useMemo(() => ({ tipo, estado, persona, q, desde, hasta }), [tipo, estado, persona, q, desde, hasta]);
  const fechasMal = !!desde && !!hasta && desde > hasta;
  const visibles = useMemo(() => filtrarEventos(eventos ?? [], filtros), [eventos, filtros]);
  const cuenta = (id) => (eventos ?? []).filter((e) => id === 'todo' || e.tipo === id).length;
  const dias = useMemo(() => {
    const m = new Map();
    visibles.forEach((e) => { const d = dia(e.cuando); m.set(d, [...(m.get(d) ?? []), e]); });
    return [...m.entries()];
  }, [visibles]);

  const exportar = () => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = ['fecha,tipo,estado,quien,perfil,evento,referencia,nota', ...visibles.map((e) => [e.cuando, e.tipo, ESTADOS[e.estado] ?? '', e.quien.nombre, e.quien.rol, e.frase, e.ref, e.nota].map(esc).join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `bitacora_administracion_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };

  // Auditor: el archivo se lee otra vez del servidor (hasta 5 000 eventos por fuente) y aplica estos mismos filtros; lleva cabecera, aviso de tope y huella.
  const exportarReporte = async (formato) => {
    setAvisoExp(null); setExportando(formato);
    try {
      const leido = await cargarEventosAuditoria(null);
      const rep = await reporteR1({ eventos: leido.eventos, filtros, topes: leido.topes, fallas: leido.fallas, sesion, leidoEn: new Date() });
      await descargarReporte(rep, formato);
      setAvisoExp({ ok: true, texto: `R1 · ${formato.toUpperCase()} descargado: ${rep.n} ${rep.n === 1 ? 'registro' : 'registros'}. Huella SHA-256 ${rep.huella.slice(0, 16)}…${rep.avisos.length ? ` Aviso: ${rep.avisos[0]}` : ''}` });
    } catch (e) { setAvisoExp({ ok: false, texto: `No se pudo generar el reporte: ${e.message}` }); } finally { setExportando(''); }
  };

  return (
    <div className="mh mh--verde">
      <header className="mh-cab">
        <button type="button" className="mh-volver" onClick={() => navigate('/admin-visor')}><ArrowLeft size={16} /> Regresar al mapa</button>
        <div className="mh-tit">
          <h2><History size={22} aria-hidden="true" /> {auditor ? 'Bitácora de auditoría' : 'Bitácora de la administración'}</h2>
          <p>{titular ? 'Todo lo que pasa en el sistema.' : 'Todo lo que hace el equipo.'} Es un registro.</p>
        </div>
        {['auditor', 'administrador', 'administrador_titular'].includes(sesion?.perfil) && <button type="button" className="mh-volver" onClick={() => navigate('/trazabilidad')}><Route size={16} /> Ver la trazabilidad</button>}
      </header>

      <div className="mh-cuerpo">
        <aside className="mh-filtros" aria-label="Filtros de la bitácora">
          <div className="mh-chips" role="tablist" aria-label="Tipo de evento">
            {TIPOS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tipo === t.id} className={`mh-chip${tipo === t.id ? ' mh-chip--act' : ''}`} onClick={() => setTipo(t.id)}>
                {t.titulo} <span>{cuenta(t.id)}</span>
              </button>
            ))}
          </div>
          <label className="mh-buscar"><Search size={16} aria-hidden="true" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar…" aria-label="Buscar en la bitácora" /></label>
          <label className="mh-estado">Usuario
            <select value={persona} onChange={(e) => setPersona(e.target.value)}>
              <option value="">Todas</option>
              {personas.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
            </select>
          </label>
          <label className="mh-estado">Estado
            <select value={estado} onChange={(e) => setEstado(e.target.value)}>
              <option value="">Todos</option>
              {Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          {auditor && (
            <>
              <label className="mh-estado">Desde<input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} aria-label="Desde" /></label>
              <label className="mh-estado">Hasta<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} aria-label="Hasta" /></label>
              {fechasMal && <p className="mh-alcance" role="alert">La fecha «Desde» es posterior a «Hasta».</p>}
              <div className="mh-expmenu" role="group" aria-label="Exportar con estos filtros">
                {['pdf', 'xlsx', 'csv'].map((f) => (
                  <button key={f} type="button" className="mh-exportar" onClick={() => exportarReporte(f)} disabled={!!exportando || fechasMal || !eventos} aria-label={`Exportar en ${f.toUpperCase()}`}>
                    {exportando === f ? <Loader2 size={15} className="spin" /> : <FileDown size={15} />} {f.toUpperCase()}
                  </button>
                ))}
              </div>
              <p className="mh-alcance">El archivo vuelve a leer la bitácora del servidor (hasta 5 000 eventos por fuente), aplica estos filtros y lleva cabecera y huella SHA-256.</p>
              {avisoExp && <p className="mh-alcance" role={avisoExp.ok ? 'status' : 'alert'} data-testid="mh-exp-aviso">{avisoExp.texto}</p>}
            </>
          )}
          {!auditor && <button type="button" className="mh-exportar" onClick={exportar} disabled={!visibles.length}><Download size={15} /> Exportar CSV</button>}
          <p className="mh-alcance">{auditor ? 'Como Auditor ves todo, incluidas las invitaciones y las cuentas, solo para consulta: no modificas nada.' : titular ? 'Como Titular ves todo, incluidas las invitaciones y las cuentas de la administración.' : 'No incluye las invitaciones ni las cuentas de la administración: son del Titular.'}</p>
        </aside>

        <div className="mh-feed">
          {errores.length > 0 && <div className="aviso aviso-error" role="alert">No se pudo leer del servidor: {errores.join('; ')}.</div>}
          {!eventos && <p className="mh-vacio">Cargando la bitácora…</p>}
          {eventos && visibles.length === 0 && <p className="mh-vacio">{eventos.length === 0 ? 'Aún no hay movimientos registrados.' : 'Ningún movimiento coincide con el filtro.'}</p>}

          {dias.map(([d, lista]) => (
            <section key={d} className="mh-dia" aria-label={etiquetaDia(d)}>
              <h3>{etiquetaDia(d)}</h3>
              <ol>
                {lista.map((e) => {
                  const abre = abierto === e.id;
                  return (
                    <li key={e.id} className={`mh-ev${e.estado ? ` mh-ev--${e.estado}` : ''}`}>
                      <span className="mh-ico" aria-hidden="true"><e.Icono size={16} /></span>
                      <div className="mh-ev__cuerpo">
                        <p className="mh-frase">{e.frase}</p>
                        <p className="mh-meta">
                          {hora(e.cuando)}{e.quien.rol ? ` · ${e.quien.rol}` : ''}
                          {e.estado && <span className="mh-estado-pill">{ESTADOS[e.estado]}</span>}
                        </p>
                        {e.nota && <blockquote><Quote size={13} aria-hidden="true" /><p>{e.nota}</p><footer>{e.notaDe}</footer></blockquote>}
                        {e.detalle && <p className="mh-det">{e.detalle}</p>}
                        {e.ficha && (
                          <>
                            <button type="button" className="mh-mas" aria-expanded={abre} onClick={() => setAbierto(abre ? null : e.id)}>Ver ficha <ChevronDown size={14} style={{ transform: abre ? 'rotate(180deg)' : 'none' }} /></button>
                            {abre && (
                              <dl className="mh-ficha">
                                <dt>Fuente</dt><dd>{e.ficha.fuente}</dd>
                                <dt>Custodio</dt><dd>{e.ficha.responsable}</dd>
                                <dt>Periodicidad</dt><dd>{e.ficha.periodicidad ?? '—'}</dd>
                                <dt>Fecha de corte</dt><dd>{e.ficha.fecha ?? '—'}</dd>
                                <dt>Restricción de uso</dt><dd>{e.ficha.restriccionUso ?? '—'}</dd>
                                <dt>Archivo</dt><dd>{e.archivo ?? '—'}</dd>
                                <dt>Registrado</dt><dd>{fechaCorta(e.cuando)}</dd>
                              </dl>
                            )}
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
