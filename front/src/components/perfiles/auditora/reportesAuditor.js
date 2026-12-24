import { construirReporte, fechaHora, TOPE_FILAS } from '../../../lib/sesim/reportes';
import { TIPOS, ESTADOS } from '../administradora/eventosBitacora';
import { estadoDe, recorridoDe, vinculosDe } from '../../trazabilidad/datos';
import { NOMBRE_TIPO as NOMBRE_TIPO_DEV, TIPOS_DEVOLUCION, textoEstado, etiquetaEstado, fechaCalendario, resumenPorEstado, vencidaSinAnotar } from '../../../lib/sesim/reporteDevoluciones';

/**
 * Reportes del Auditor: arman las filas a partir de lo que el front ya lee (solo lectura; no se escribe nada en el servidor).
 *   R1  Bitácora de auditoría      (eventos de capas, instrumentos, catálogos y cuentas, con filtros)
 *   R2  Expediente de trazabilidad (recorrido y vínculos de una capa, instrumento o indicador)
 *   R3  Corte del catálogo         (capas, instrumentos e indicadores con su estado, quién y cuándo)
 *   R4  Devoluciones y plazos      (api.fn_reporte_devoluciones, migración 264: capas, instrumentos e indicadores devueltos, a quién y con qué plazo)
 */
export const ALCANCE = 'Lo que puede ver el perfil Auditor (lectura total; la RLS del servidor decide cada tabla)';
export const quienGenera = (sesion) => `Auditor · ${sesion?.nombre || 'Sin nombre registrado'}`;

/* ───────── R1 ───────── */
const diaLocal = (iso) => { const x = new Date(iso); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const TITULO_TIPO = Object.fromEntries(TIPOS.map((t) => [t.id, t.titulo]));

/** Filtros del R1: { desde, hasta (YYYY-MM-DD, incluyentes), tipo, perfil (texto del perfil), estado (clave de evento), persona (id), q } */
export function filtrarEventos(eventos, f = {}) {
  const t = (f.q ?? '').trim().toLowerCase();
  return eventos.filter((e) => {
    const d = diaLocal(e.cuando);
    return (!f.desde || d >= f.desde) && (!f.hasta || d <= f.hasta)
      && (!f.tipo || f.tipo === 'todo' || e.tipo === f.tipo)
      && (!f.perfil || e.quien.rol === f.perfil)
      && (!f.estado || e.estado === f.estado)
      && (!f.persona || e.quien.id === f.persona)
      && (!t || [e.frase, e.ref, e.titulo, e.nota, e.quien.nombre].join(' ').toLowerCase().includes(t));
  });
}

export function textoFiltros(f = {}) {
  const out = [];
  out.push(f.desde || f.hasta ? `Fechas: ${f.desde || 'sin límite'} a ${f.hasta || 'sin límite'}` : 'Fechas: sin acotar');
  out.push(`Tipo: ${f.tipo && f.tipo !== 'todo' ? TITULO_TIPO[f.tipo] ?? f.tipo : 'todos'}`);
  out.push(`Perfil: ${f.perfil || 'todos'}`);
  out.push(`Estado: ${f.estado ? ESTADOS[f.estado] ?? f.estado : 'todos'}`);
  if (f.persona) out.push('Persona: una persona elegida');
  if (f.q?.trim()) out.push(`Texto: «${f.q.trim()}»`);
  return out;
}

const COLUMNAS_R1 = ['Fecha y hora', 'Tipo', 'Estado', 'Quién', 'Perfil', 'Evento', 'Referencia', 'Detalle y nota'];
export const filaR1 = (e) => [
  fechaHora(new Date(e.cuando)), TITULO_TIPO[e.tipo] ?? e.tipo, ESTADOS[e.estado] ?? '', e.quien.nombre, e.quien.rol ?? '', e.frase, e.ref ?? '',
  [e.detalle, e.nota ? `${e.notaDe ?? 'Nota'}: ${e.nota}` : ''].filter(Boolean).join(' · '),
];

/** @param {{eventos:object[], filtros:object, topes:string[], fallas:string[], sesion:object, leidoEn?:Date}} p */
export function reporteR1({ eventos, filtros, topes = [], fallas = [], sesion, leidoEn = null }) {
  const visibles = filtrarEventos(eventos, filtros);
  return construirReporte({
    codigo: 'R1', titulo: 'Bitácora de auditoría', generadoPor: quienGenera(sesion), filtros: textoFiltros(filtros), alcance: ALCANCE,
    origen: 'Vistas del servidor: bitácora operativa (capas e instrumentos), bitácora de catálogos y bitácora de cuentas',
    extra: leidoEn ? [['Datos leídos del servidor', fechaHora(leidoEn)]] : [],
    columnas: COLUMNAS_R1, filas: visibles.map(filaR1), topes, fallas,
  });
}

/* ───────── R2 ───────── */
const NOMBRE_TIPO = { capa: 'Capa', instrumento: 'Instrumento', indicador: 'Indicador' };
const COLUMNAS_R2 = ['Sección', 'Fecha y hora', 'Paso o elemento', 'Quién', 'Perfil', 'Detalle y nota', 'Estado'];
const topesDe = (d) => [
  d.operativa.length >= TOPE_FILAS && `capas e instrumentos (${TOPE_FILAS} filas)`,
  d.catalogos.length >= TOPE_FILAS && `catálogos y vínculos (${TOPE_FILAS} filas)`,
].filter(Boolean);

export function reporteR2({ tipo, id, d, sesion }) {
  const crudo = (tipo === 'capa' ? d.capas : tipo === 'instrumento' ? d.instrumentos : d.indicadores).find((e) => e.id === id);
  const estado = crudo ? estadoDe(tipo, crudo) : null;
  const titulo = crudo ? (tipo === 'capa' ? crudo.titulo : crudo.nombre) : '';
  const pasos = recorridoDe(tipo, id, d);
  const vinc = vinculosDe(tipo, id, d);
  const principales = pasos.filter((p) => !p.menor);
  const filas = [
    ...pasos.map((p) => ['Recorrido', fechaHora(new Date(p.cuando)), p.titulo, p.quien.nombre, p.quien.rol ?? '', [p.detalle, p.nota ? `${p.notaDe ?? 'Nota'}: ${p.nota}` : ''].filter(Boolean).join(' · '), p.menor ? 'Edición o vínculo' : '']),
    ...vinc.instrumentos.filter((x) => !(tipo === 'instrumento' && x.id === id)).map((x) => ['Vinculado a', '', `Instrumento ${x.clave ?? x.id}`, '', '', x.titulo, x.estado?.etiqueta ?? '']),
    ...vinc.indicadores.filter((x) => !(tipo === 'indicador' && x.id === id)).map((x) => ['Vinculado a', '', `Indicador ${x.id}`, '', '', x.titulo, x.estado?.etiqueta ?? '']),
    ...vinc.capas.filter((x) => !(tipo === 'capa' && x.id === id)).map((x) => ['Vinculado a', '', `Capa ${x.id}`, '', '', x.titulo, x.estado?.etiqueta ?? '']),
  ];
  const devoluciones = pasos.filter((p) => p.clave === 'devuelta' || p.clave === 'desaprobado').length;
  return construirReporte({
    codigo: 'R2', titulo: 'Expediente de trazabilidad', generadoPor: quienGenera(sesion), filtros: [`Elemento: ${NOMBRE_TIPO[tipo].toLowerCase()} ${id}`],
    alcance: ALCANCE, origen: 'Vistas del servidor: bitácora operativa, bitácora de catálogos y tablas de vínculos',
    extra: [
      ['Elemento', `${NOMBRE_TIPO[tipo]} ${id}${titulo ? ` · ${titulo}` : ''}`],
      ['Estado actual', estado ? `${estado.etiqueta}${estado.publico ? ' (visible al público)' : ''}` : 'no encontrado'],
      ['Pasos principales / devoluciones', `${principales.length} / ${devoluciones}`],
      ['Primera / última actividad', pasos.length ? `${fechaHora(new Date(pasos[0].cuando))} / ${fechaHora(new Date(pasos[pasos.length - 1].cuando))}` : 'sin actividad registrada'],
    ],
    columnas: COLUMNAS_R2, filas, topes: topesDe(d), fallas: d.fallas ?? [],
  });
}

/* ───────── R3 ───────── */
const COLUMNAS_R3 = ['Tipo', 'ID o clave', 'Nombre', 'Estado', 'Visible al público', 'Alta por', 'Fecha de alta', 'Validación o aprobación por', 'Fecha de validación o aprobación', 'Publicación por', 'Fecha de publicación', 'Devoluciones', 'Indicadores vinculados', 'Instrumentos vinculados', 'Capas vinculadas'];

export function reporteR3({ d, sesion }) {
  const filas = [];
  const agrega = (tipo, e, nombre, clave) => {
    const pasos = recorridoDe(tipo, e.id, d);
    const ultimo = (k) => [...pasos].reverse().find((p) => p.clave === k);
    const alta = pasos.find((p) => p.clave === 'nuevo');
    const val = ultimo('aprobacion'); const pub = ultimo('publicacion');
    const est = estadoDe(tipo, e); const v = vinculosDe(tipo, e.id, d);
    const f = (p) => (p ? fechaHora(new Date(p.cuando)) : '');
    filas.push([
      NOMBRE_TIPO[tipo], clave ?? e.id, nombre, est.etiqueta, est.publico ? 'Sí' : 'No',
      alta?.quien.nombre ?? '', f(alta), val?.quien.nombre ?? '', f(val), pub?.quien.nombre ?? '', f(pub),
      String(pasos.filter((p) => p.clave === 'devuelta' || p.clave === 'desaprobado').length),
      tipo === 'indicador' ? '' : String(v.indicadores.length), tipo === 'instrumento' ? '' : String(v.instrumentos.length), tipo === 'capa' ? '' : String(v.capas.length),
    ]);
  };
  [...d.capas].sort((a, b) => String(a.id).localeCompare(String(b.id), 'es', { numeric: true })).forEach((c) => agrega('capa', c, c.titulo));
  [...d.instrumentos].sort((a, b) => String(a.id).localeCompare(String(b.id), 'es', { numeric: true })).forEach((i) => agrega('instrumento', i, i.nombre, i.clave || i.id));
  [...d.indicadores].sort((a, b) => String(a.id).localeCompare(String(b.id), 'es', { numeric: true })).forEach((i) => agrega('indicador', i, i.nombre));
  return construirReporte({
    codigo: 'R3', titulo: 'Corte del catálogo', generadoPor: quienGenera(sesion), filtros: ['Catálogo completo (capas, instrumentos e indicadores)'],
    alcance: ALCANCE, origen: 'Vistas del servidor: capas, instrumentos, indicadores, vínculos y bitácoras',
    extra: [['Corte', 'Estado al momento de generar el reporte (no es una reconstrucción de una fecha pasada)']],
    columnas: COLUMNAS_R3, filas, particion: 0, topes: topesDe(d), fallas: d.fallas ?? [],
  });
}

/* ───────── R4 ───────── */
const TITULO_TIPO_DEV = Object.fromEntries(TIPOS_DEVOLUCION.map((t) => [t.id, t.titulo]));
const COLUMNAS_R4 = ['Tipo', 'ID', 'Título u objeto', 'Motivo de la devolución', 'Devuelta el', 'Devuelta por', 'Destinatario', 'Fecha límite', 'Días hábiles', 'Estado', 'Estado en la tabla', 'Decisión (quién y cuándo)'];

/** Filtros del R4: { desde, hasta (YYYY-MM-DD, incluyentes; la fecha de la devolución en hora de Ciudad de México), tipo ('' | capa | instrumento | indicador) }. */
export function textoFiltrosR4(f = {}) {
  return [
    f.desde || f.hasta ? `Fechas de la devolución (hora de Ciudad de México): ${f.desde || 'sin límite'} a ${f.hasta || 'sin límite'}` : 'Fechas de la devolución: sin acotar',
    `Tipo: ${TITULO_TIPO_DEV[f.tipo ?? ''] ?? f.tipo}`,
  ];
}

const sinSeguimiento = (f) => f.estado === 'sin_seguimiento';
const esIndicador = (f) => f.tipo === 'indicador';
/** Una fila del R4. Lo que no aplica se dice con palabras (no se deja en blanco: un blanco parece un dato perdido). */
export function filaR4(f) {
  const noAplica = sinSeguimiento(f) ? 'Sin seguimiento' : esIndicador(f) ? 'No aplica (indicador)' : 'Sin dato';
  return [
    NOMBRE_TIPO_DEV[f.tipo] ?? f.tipo, f.objeto_id, f.titulo || '(sin título registrado)', f.motivo ?? '',
    f.devuelto_en ? fechaHora(new Date(f.devuelto_en)) : '', f.devuelto_por ?? '',
    f.destinatario || (esIndicador(f) ? 'No aplica (indicador)' : sinSeguimiento(f) ? 'Sin destinatario (sin seguimiento)' : 'Sin dato'),
    fechaCalendario(f.fecha_limite) || (esIndicador(f) ? 'Sin plazo (indicador)' : sinSeguimiento(f) ? 'Sin plazo (sin seguimiento)' : 'Sin dato'),
    f.dias_habiles_restantes === null || f.dias_habiles_restantes === undefined ? '—' : String(f.dias_habiles_restantes),
    etiquetaEstado(f), f.estado_guardado ? textoEstado(f.estado_guardado) : noAplica,
    [f.decidido_por, f.decidido_en ? fechaHora(new Date(f.decidido_en)) : ''].filter(Boolean).join(' · '),
  ];
}

/** @param {{filas:object[], tope:boolean, filtros:object, sesion:object, leidoEn?:Date}} p  (`filas` y `tope` salen de leerDevoluciones) */
export function reporteR4({ filas, tope = false, filtros = {}, sesion, leidoEn = null }) {
  const resumen = resumenPorEstado(filas);
  const sinAnotar = filas.filter(vencidaSinAnotar).length;
  return construirReporte({
    codigo: 'R4', titulo: 'Devoluciones y plazos', generadoPor: quienGenera(sesion), filtros: textoFiltrosR4(filtros), alcance: ALCANCE,
    origen: 'Función de solo lectura api.fn_reporte_devoluciones (migración 264): dictámenes de devolución de capas, instrumentos e indicadores y su seguimiento',
    extra: [
      ...(leidoEn ? [['Datos leídos del servidor', fechaHora(leidoEn)]] : []),
      ['Resumen por estado', resumen.length ? resumen.map((r) => `${textoEstado(r.estado)}: ${r.n}`).join(' · ') : 'sin registros'],
      ...(sinAnotar ? [['Vencidas calculadas al consultar', `${sinAnotar} (la tabla de seguimiento aún no las anota como vencidas; la columna «Estado en la tabla» muestra lo que dice hoy)`]] : []),
      ['Cómo se calcula el estado', 'El plazo vencido se calcula al generar el reporte con la fecha de Ciudad de México. Consultar este reporte no modifica ningún registro.'],
      ['Fuera del reporte', 'Mediciones y los demás dictámenes (no tienen plazo definido).'],
    ],
    columnas: COLUMNAS_R4, filas: filas.map(filaR4), topes: tope ? [`devoluciones (${TOPE_FILAS} filas)`] : [],
  });
}
