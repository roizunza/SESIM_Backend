/**
 * F04 · fn_semaforo — misma lógica que la función SQL del documento (7.2).
 *
 *   sin dato         → no hay medición vigente_publico para ese corte
 *   sin línea base   → el indicador todavía no tiene línea base
 *   línea base establecida → la medición ES la línea base: mismo valor y mismo año que
 *        (linea_base, anio_linea_base). Aún no hay contra qué comparar, así que no se
 *        califica como mejora, rezago ni estable. Requiere que lleguen `anio` y `anio_linea_base`;
 *        si falta alguno, se calcula como antes (compatibilidad).
 *   con meta numérica (valor_meta ≠ linea_base):
 *        avance = (valor − linea_base) / (valor_meta − linea_base)
 *        verde ≥ verde_desde · amarillo ≥ amarillo_desde · rojo debajo
 *        (umbral vigente de api.umbral_publico: el del indicador o el global; 90/70 si no hay)
 *   sin meta numérica: compara contra la línea base según la tendencia
 *        mejora · estable · retrocede
 *        Si el indicador no tiene tendencia (vacía), no hay dirección con qué calificar el
 *        cambio: «sin dirección» (acuerdo de semaforización, decisión 13). Con meta numérica la
 *        fórmula del avance no depende de la tendencia, así que el color se calcula igual.
 *
 * Módulo puro.
 */
const GRIS_NEUTRO = '#9CA3AF';

export const COLORES_SEMAFORO = {
  verde: '#10B981',
  amarillo: '#F59E0B',
  rojo: '#EF4444',
  mejora: '#10B981',
  estable: GRIS_NEUTRO,
  retrocede: '#EF4444',
  // Mismo gris que «estable» mientras se aprueba la propuesta de rótulos y colores de la tarjeta.
  'sin dirección': GRIS_NEUTRO,
  'sin línea base': '#BCA986',
  'línea base establecida': '#6B8FB5',
  'sin dato': '#D1D5DB',
};

/** Umbral por omisión: mismo default que core.umbral_semaforo (verde_desde 90, amarillo_desde 70). */
export const UMBRAL_BASE = Object.freeze({ verde_desde: 90, amarillo_desde: 70 });

/**
 * Umbral vigente a una fecha para un indicador: primero el suyo, luego el global (id_indicador null).
 * `umbrales` son filas de api.umbral_publico.
 */
export function umbralVigente(umbrales, idIndicador, fecha = new Date().toISOString().slice(0, 10)) {
  const vigentes = (umbrales ?? []).filter((u) => String(u.vigente_desde) <= fecha && (!u.vigente_hasta || String(u.vigente_hasta) >= fecha));
  return vigentes.find((u) => u.id_indicador === idIndicador) ?? vigentes.find((u) => u.id_indicador == null) ?? UMBRAL_BASE;
}

/** La medición es la propia línea base: mismo valor y mismo año (ambos años deben venir). */
function esLineaBase({ valor, linea_base, anio, anio_linea_base }) {
  const vacio = (x) => x === null || x === undefined || x === '';
  if (vacio(anio) || vacio(anio_linea_base)) return false;
  return Number(valor) === Number(linea_base) && Number(anio) === Number(anio_linea_base);
}

export function fnSemaforo({ valor, linea_base, valor_meta, tendencia, umbral = UMBRAL_BASE, anio, anio_linea_base }) {
  if (valor === null || valor === undefined || valor === '' || Number.isNaN(Number(valor))) return 'sin dato';
  if (linea_base === null || linea_base === undefined || linea_base === '') return 'sin línea base';
  const v = Number(valor);
  const lb = Number(linea_base);
  if (esLineaBase({ valor: v, linea_base: lb, anio, anio_linea_base })) return 'línea base establecida';
  if (valor_meta !== null && valor_meta !== undefined && valor_meta !== '' && Number(valor_meta) !== lb) {
    const avance = (v - lb) / (Number(valor_meta) - lb);
    if (avance * 100 >= Number(umbral.verde_desde)) return 'verde';
    if (avance * 100 >= Number(umbral.amarillo_desde)) return 'amarillo';
    return 'rojo';
  }
  // Sin meta numérica la dirección sale de la tendencia; si no la hay, no se inventa una.
  const s = tendencia === 'Descendente' ? -1 : tendencia === 'Ascendente' ? 1 : 0;
  if (s === 0) return 'sin dirección';
  if (s * (v - lb) > 0) return 'mejora';
  if (s * (v - lb) < 0) return 'retrocede';
  return 'estable';
}

export function avancePct({ valor, linea_base, valor_meta }) {
  if ([valor, linea_base, valor_meta].some((x) => x === null || x === undefined || x === '')) return null;
  const den = Number(valor_meta) - Number(linea_base);
  if (!den) return null;
  return ((Number(valor) - Number(linea_base)) / den) * 100;
}
