/**
 * Reporte R4 «Devoluciones y plazos» del Auditor (Bloque 2, migración 264; con mediciones desde la 265): lectura de `api.fn_reporte_devoluciones` y etiquetas.
 *
 *  · La función es de SOLO LECTURA y solo la ejecuta el Auditor (los demás perfiles reciben 42501; el front no la ofrece a nadie más).
 *  · El estado ya viene calculado al vuelo: una devolución «pendiente» cuya fecha límite pasó llega como `vencida`, y `estado_guardado`
 *    conserva lo que dice la tabla. Aquí no se recalcula nada: lo que sale es lo que dijo el servidor.
 *  · La función no limita filas y PostgREST sí (max-rows). Por eso se lee por páginas (limit/offset) hasta que una página llega vacía,
 *    con un tope propio de TOPE_FILAS: si hay más, el reporte lo dice (nunca se corta en silencio).
 *
 * Módulo sin React. `leerDevoluciones` recibe el cliente (por defecto el real) para poder probarse sin red.
 */
import { backend } from './supabase';
import { TOPE_FILAS } from './reportes';

/** Filas que se piden por página (el tope por omisión de PostgREST es 1000; si el servidor entrega menos, se sigue leyendo). */
export const TAM_PAGINA = 1000;
export const TIPOS_DEVOLUCION = [
  { id: '', titulo: 'Todos' },
  { id: 'capa', titulo: 'Capas' },
  { id: 'instrumento', titulo: 'Instrumentos' },
  { id: 'indicador', titulo: 'Indicadores' },
  { id: 'medicion', titulo: 'Mediciones' },
];
export const NOMBRE_TIPO = { capa: 'Capa', instrumento: 'Instrumento', indicador: 'Indicador', medicion: 'Medición' };

/** Texto de cada estado. `sin_seguimiento` y `sin_plazo` son distintos: lo primero es una capa, instrumento o medición sin fila de seguimiento (no hay a quién avisar ni plazo; en mediciones son las devueltas antes de la migración 265); lo segundo, un indicador (nunca lleva plazo). */
export const ESTADO_DEVOLUCION = {
  pendiente: { texto: 'Pendiente', nota: 'Con plazo corriendo, sin atender.', tono: 'e3' },
  retomada: { texto: 'Retomada', nota: 'Quien recibió la devolución la retomó; el plazo sigue corriendo.', tono: 'e1' },
  atendida: { texto: 'Atendida', nota: 'Ya se atendió.', tono: 'e1' },
  descartada: { texto: 'Descartada', nota: 'Se decidió no atenderla.', tono: 'e4' },
  vencida: { texto: 'Vencida', nota: 'Pasó la fecha límite sin atenderse.', tono: 'e2' },
  sin_seguimiento: { texto: 'Sin seguimiento', nota: 'Capa, instrumento o medición devuelta sin registro de seguimiento: no tiene destinatario ni plazo.', tono: 'e4' },
  sin_plazo: { texto: 'Sin plazo (indicador)', nota: 'Los indicadores devueltos llevan la nota del Titular, sin destinatario ni plazo.', tono: 'e5' },
};
/** Orden en que se listan los estados en el resumen: lo que pide atención primero. */
export const ORDEN_ESTADOS = ['vencida', 'pendiente', 'retomada', 'sin_seguimiento', 'sin_plazo', 'atendida', 'descartada'];

export const textoEstado = (clave) => ESTADO_DEVOLUCION[clave]?.texto ?? String(clave ?? '');

/** La función calculó «vencida», pero la tabla todavía no lo anotó (se anota al abrir el panel «Devoluciones»). */
export const vencidaSinAnotar = (f) => f.estado === 'vencida' && !!f.estado_guardado && f.estado_guardado !== 'vencida';

/** Estado con la aclaración cuando difiere de lo guardado: «Vencida (en la tabla: Pendiente)». */
export function etiquetaEstado(f) {
  const base = textoEstado(f.estado);
  return vencidaSinAnotar(f) ? `${base} (en la tabla: ${textoEstado(f.estado_guardado)})` : base;
}

/** 'YYYY-MM-DD' → 'DD/MM/YYYY' sin pasar por Date (una fecha de calendario no cambia con la zona horaria del navegador). */
export function fechaCalendario(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Conteo por estado en el orden de ORDEN_ESTADOS (solo los que tienen filas) + los estados que el servidor mande y el front no conozca. */
export function resumenPorEstado(filas) {
  const cuenta = new Map();
  for (const f of filas ?? []) cuenta.set(f.estado, (cuenta.get(f.estado) ?? 0) + 1);
  const claves = [...ORDEN_ESTADOS.filter((k) => cuenta.has(k)), ...[...cuenta.keys()].filter((k) => !ORDEN_ESTADOS.includes(k))];
  return claves.map((k) => ({ estado: k, n: cuenta.get(k) }));
}

/**
 * Lee las devoluciones que cumplen los filtros. Filtros: { desde, hasta (YYYY-MM-DD, incluyentes, hora de Ciudad de México), tipo ('' | capa | instrumento | indicador | medicion) }.
 * Devuelve { filas, tope } (`tope`: hay más devoluciones de las que caben en TOPE_FILAS; `filas` trae exactamente TOPE_FILAS).
 * Falla (no devuelve algo parcial) si el servidor responde error, no entrega una lista, o no respeta la paginación.
 */
export async function leerDevoluciones({ desde = '', hasta = '', tipo = '' } = {}, cliente = backend) {
  const args = {};
  if (desde) args.p_desde = desde;
  if (hasta) args.p_hasta = hasta;
  if (tipo) args.p_tipo = tipo;
  const filas = []; const vistas = new Set();
  // Se pide una fila de más que el tope para saber si hay más; si la página llega vacía, ya no hay nada que leer.
  while (filas.length < TOPE_FILAS + 1) {
    const limite = Math.min(TAM_PAGINA, TOPE_FILAS + 1 - filas.length);
    const pagina = await cliente.rpc('fn_reporte_devoluciones', args, { query: `limit=${limite}&offset=${filas.length}` });
    if (!Array.isArray(pagina)) throw new Error('El servidor no devolvió una lista de devoluciones.');
    if (pagina.length === 0) break;
    for (const f of pagina) {
      if (vistas.has(f.id_dictamen)) throw new Error('El servidor repitió devoluciones al paginar: el reporte no se puede armar sin riesgo de duplicados.');
      vistas.add(f.id_dictamen); filas.push(f);
    }
  }
  const tope = filas.length > TOPE_FILAS;
  return { filas: tope ? filas.slice(0, TOPE_FILAS) : filas, tope };
}
