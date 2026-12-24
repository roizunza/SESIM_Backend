import { construirReporte, fechaHora, TOPE_FILAS } from '../../../lib/sesim/reportes';
import { TIPOS, ESTADOS } from '../administradora/eventosBitacora';
import { estadoDe, recorridoDe, vinculosDe } from '../../trazabilidad/datos';
import { NOMBRE_TIPO as NOMBRE_TIPO_DEV, TIPOS_DEVOLUCION, textoEstado, etiquetaEstado, fechaCalendario, resumenPorEstado, vencidaSinAnotar } from '../../../lib/sesim/reporteDevoluciones';
import { TABLAS_SEGUIMIENTO } from '../../../lib/sesim/reporteSeguimiento';
import { ETIQUETA_FALTA } from '../../../lib/sesim/lecturaSemaforo';
import { textoUmbral } from '../../seguimiento/formatoSeguimiento';

/**
 * Reportes del Auditor: arman las filas a partir de lo que el front ya lee (solo lectura; no se escribe nada en el servidor).
 *   R1  Bitácora de auditoría      (eventos de capas, instrumentos, catálogos y cuentas, con filtros)
 *   R2  Expediente de trazabilidad (recorrido y vínculos de una capa, instrumento o indicador)
 *   R3  Corte del catálogo         (capas, instrumentos e indicadores con su estado, quién y cuándo)
 *   R4  Devoluciones y plazos      (api.fn_reporte_devoluciones, migraciones 264 y 265: capas, instrumentos, indicadores y mediciones devueltos, a quién y con qué plazo)
 *   R5  Estado del seguimiento     (corte de la vista Ejecutiva, con semáforo, leído del servidor al generar)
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

/** Filtros del R4: { desde, hasta (YYYY-MM-DD, incluyentes; la fecha de la devolución en hora de Ciudad de México), tipo ('' | capa | instrumento | indicador | medicion) }. */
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
    origen: 'Función de solo lectura api.fn_reporte_devoluciones (migraciones 264 y 265): dictámenes de devolución de capas, instrumentos, indicadores y mediciones, y su seguimiento',
    extra: [
      ...(leidoEn ? [['Datos leídos del servidor', fechaHora(leidoEn)]] : []),
      ['Resumen por estado', resumen.length ? resumen.map((r) => `${textoEstado(r.estado)}: ${r.n}`).join(' · ') : 'sin registros'],
      ...(sinAnotar ? [['Vencidas calculadas al consultar', `${sinAnotar} (la tabla de seguimiento aún no las anota como vencidas; la columna «Estado en la tabla» muestra lo que dice hoy)`]] : []),
      ['Cómo se calcula el estado', 'El plazo vencido se calcula al generar el reporte con la fecha de Ciudad de México. Consultar este reporte no modifica ningún registro.'],
      ['Fuera del reporte', 'Las validaciones y publicaciones: solo se listan las devoluciones. Las mediciones devueltas antes de la migración 265 salen «Sin seguimiento» (no tienen destinatario ni plazo).'],
    ],
    columnas: COLUMNAS_R4, filas: filas.map(filaR4), topes: tope ? [`devoluciones (${TOPE_FILAS} filas)`] : [],
  });
}

/* ───────── R5 ───────── */
// Columnas que imprime el PDF (la tabla de 15 columnas no cabe legible en una hoja): territorio, ID, indicador, estado, valor, unidad, avance, línea base y meta.
const PDF_COLUMNAS_R5 = [1, 3, 4, 7, 9, 10, 11, 12, 13];
const COLUMNAS_R5 = ['Nivel', 'Territorio', 'Estrategia', 'ID', 'Indicador', 'Cómo se lee', 'Grupo', 'Estado', 'Periodo', 'Valor', 'Unidad', 'Avance (%)', 'Línea base', 'Meta', 'Lectura'];
const SIN_MEDICION = 'Sin medición'; // el servidor no tiene medición publicada para ese indicador y territorio (la cabecera lo explica)
/** Número como texto, sin ceros de más y sin separador de miles (el archivo se lee en una hoja de cálculo). */
const num = (v) => String(Math.round(Number(v) * 10000) / 10000);
const pct = (v) => String(Math.round(Number(v) * 10) / 10);

/** Texto de una línea de «Lectura»: lo que dice el motor, el aviso del territorio, lo que falta en la ficha y el umbral que dio el color. */
function lecturaR5(f) {
  const falta = f.nivel === 'Estado' && f.falta.length ? `Pendiente en la ficha: ${f.falta.map((k) => (ETIQUETA_FALTA[k] ?? k).toLowerCase()).join(' · ')}.` : '';
  return [f.texto, f.aviso, f.nivel === 'Estado' ? f.avisos.join(' ') : '', falta, f.conSemaforo ? `Umbral: ${textoUmbral(f.umbral)}.` : ''].filter(Boolean).join(' ');
}

/** Una fila del R5 (lectura de un indicador en el Estado o en un municipio). Lo que no existe se dice con palabras, no con blancos ni con ceros. */
export function filaR5(f) {
  const valor = f.valor === null ? SIN_MEDICION : f.estado === 'incompleto' ? `${num(f.valor)} (suma parcial)` : num(f.valor);
  return [
    f.nivel, f.territorio, f.estrategias.length ? f.estrategias.map((n) => `E${n}`).join(', ') : 'Sin estrategia',
    f.id, f.nombre, f.comoSeLee, f.rotuloGrupo, f.rotulo,
    f.periodo ?? SIN_MEDICION, valor, f.unidad ?? 'Sin unidad',
    f.avance === null ? '—' : pct(f.avance),
    f.lineaBase ? `${num(f.lineaBase.valor)}${f.lineaBase.anio ? ` (${f.lineaBase.anio})` : ''}` : 'Sin línea base',
    f.meta === null ? 'Sin meta numérica' : num(f.meta),
    lecturaR5(f),
  ];
}

export function textoFiltrosR5(corte) {
  return [
    `Estrategia: ${corte.eje ? `${corte.eje.numero_eje}. ${corte.eje.nombre}` : 'todas'}`,
    `Lectura por municipio: ${corte.conMunicipios ? 'incluida' : 'no incluida (solo la lectura del Estado)'}`,
  ];
}

/**
 * @param {{corte:object, sesion:object, leidoEn?:Date}} p  (`corte` sale de corteSeguimiento; su `ahora` es el momento del corte)
 */
export async function reporteR5({ corte, sesion, leidoEn = null }) {
  // Con más filas que el tope se conservan todas las del Estado y se recortan las municipales; nunca en silencio.
  let filas = corte.filas;
  const tope = filas.length > TOPE_FILAS;
  if (tope) {
    let lugar = TOPE_FILAS - filas.filter((f) => f.nivel === 'Estado').length;
    filas = filas.filter((f) => f.nivel === 'Estado' || (lugar-- > 0));
  }
  const resumen = corte.resumen.length ? corte.resumen.map((r) => `${r.rotulo}: ${r.n}`).join(' · ') : 'sin indicadores';
  const c = corte.conteo;
  return construirReporte({
    codigo: 'R5', titulo: 'Estado del seguimiento', generadoPor: quienGenera(sesion), ahora: corte.ahora, filtros: textoFiltrosR5(corte),
    alcance: 'Indicadores del catálogo que puede ver el perfil Auditor y mediciones publicadas al público (estado vigente_publico). Reporte interno: muestra el semáforo.',
    origen: `Tablas del servidor leídas al generar (${TABLAS_SEGUIMIENTO.join(', ')}) y el mismo motor de lectura de la vista Ejecutiva; no se calcula nada aparte`,
    extra: [
      ['Corte', `Al momento de generar el reporte (${fechaHora(corte.ahora)}); no reconstruye una fecha pasada`],
      ...(leidoEn ? [['Datos leídos del servidor', fechaHora(leidoEn)]] : []),
      ['Indicadores en el reporte', `${c.total} · ${corte.aprobados} aprobados por el Titular · ${corte.conMedicion} con medición publicada · ${corte.conColor} con color hoy (${c.conSemaforo} con semáforo: En meta, Atención o Rezago)`],
      ['Resumen por estado', `${resumen} (cada indicador cuenta una vez, con la lectura del Estado)`],
      ['Mediciones publicadas', corte.sinMediciones
        ? 'Ninguna: el servidor no tiene mediciones publicadas. Ningún indicador tiene valor ni semáforo y el reporte no calcula ni rellena ninguna cifra.'
        : `${corte.nMediciones} · último periodo con dato: ${corte.ultimoPeriodo ?? 'sin dato'} · municipios con dato: ${corte.municipiosConDato} de ${corte.totalMunicipios}`],
      ['Qué falta para encender el semáforo (todo el catálogo)', corte.pasos.map((p) => `${p.etiqueta}: ${p.n}`).join(' · ')],
      ['Umbrales vigentes al', `${corte.fechaUmbral} (fecha UTC; la misma regla que usa la vista Ejecutiva)`],
      ['Cómo se lee', 'Razón: color por municipio; el Estado se lee «Por municipio», sin color. Conteo: color solo en el Estado, sobre la suma de los municipios. Estatal: valor de la unidad 04. Sin clasificar: nunca colorea.'],
      ['Filas por municipio', corte.conMunicipios ? `${corte.nFilasMunicipio} (solo municipios con lectura propia; los indicadores estatales no tienen)` : 'No incluidas'],
      ['Fuera del reporte', `Mediciones no publicadas (borrador o en revisión) y mediciones de localidad${corte.medicionesDeLocalidad ? ` (${corte.medicionesDeLocalidad} leídas; no cuentan para el semáforo, regla pendiente)` : ' (regla pendiente)'}.`],
    ],
    columnas: COLUMNAS_R5, filas: filas.map(filaR5), particion: 0, pdfColumnas: PDF_COLUMNAS_R5, topes: tope ? [`filas del reporte (${TOPE_FILAS}; se recortó la lectura por municipio)`] : [],
  });
}
