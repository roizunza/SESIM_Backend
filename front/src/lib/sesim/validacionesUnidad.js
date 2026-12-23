/**
 * Validaciones de captura por unidad de medida — reglas puras, sin React ni red.
 *
 * Qué decide este módulo: qué se acepta al capturar un valor de una medición, según la `unidad_medida` del indicador
 * (las 19 de la migración 255). Solo el porcentaje de 0 a 100 está escrito en los criterios de semaforización;
 * las demás reglas son PROPUESTA de la maqueta v4 (21-dic-2026) y siguen por confirmar por Rocío (`documentada: false`).
 *
 * No es una barrera de seguridad: cuando la captura se conecte a la base, el servidor vuelve a decidir y su mensaje manda.
 */

const CONTEOS = ['personas', 'hogares', 'vehículos', 'siniestros', 'unidades', 'instrumentos', 'localidades'];

const entero = { min: 0, max: null, entero: true, decimales: null, texto: 'número entero, sin negativos' };
const conDecimales = { min: 0, max: null, entero: false, decimales: null, texto: 'número sin negativos, con decimales' };

/** Una regla por cada unidad de la lista cerrada. `documentada`: true solo si está escrita en los criterios oficiales. */
export const REGLAS_UNIDAD = {
  ...Object.fromEntries(CONTEOS.map((u) => [u, { ...entero, documentada: false }])),
  municipios: { ...entero, max: 13, texto: 'número entero de 0 a 13', documentada: false },
  kilómetros: { ...conDecimales, documentada: false },
  'metros cuadrados': { ...conDecimales, documentada: false },
  minutos: { ...conDecimales, documentada: false },
  años: { ...conDecimales, documentada: false },
  toneladas: { ...conDecimales, documentada: false },
  'toneladas CO2e': { ...conDecimales, documentada: false },
  pesos: { min: 0, max: null, entero: false, decimales: 2, texto: 'número sin negativos, hasta 2 decimales', documentada: false },
  porcentaje: { min: 0, max: 100, entero: false, decimales: null, texto: 'número de 0 a 100', documentada: true },
  tasa: { ...conDecimales, documentada: false },
  índice: { ...conDecimales, documentada: false },
  otra: { min: null, max: null, entero: false, decimales: null, texto: 'número; la base de medición explica la unidad', documentada: false },
};

/** Regla de una unidad; si no se conoce (o falta), la más abierta: cualquier número. */
export function reglaDe(unidad) {
  return REGLAS_UNIDAD[unidad] ?? { min: null, max: null, entero: false, decimales: null, texto: 'número', documentada: false, desconocida: true };
}

/** Acepta coma o punto decimal («12,5» = 12.5). Devuelve NaN si no es un número limpio. */
export function aNumero(valor) {
  if (valor === null || valor === undefined) return NaN;
  const t = String(valor).trim();
  if (t === '') return NaN;
  return Number(t.replace(',', '.'));
}

/**
 * Valida un valor escrito para una unidad.
 * → { ok, vacio, n, mensaje, propuesta }   (`propuesta`: el rechazo viene de una regla aún por confirmar)
 */
export function validarValor(unidad, valor) {
  const r = reglaDe(unidad);
  if (valor === null || valor === undefined || String(valor).trim() === '') return { ok: false, vacio: true, mensaje: 'Escribe el valor.' };
  const n = aNumero(valor);
  if (!Number.isFinite(n)) return { ok: false, mensaje: 'Debe ser un número.' };
  const prop = !r.documentada;
  const aviso = prop ? ' (regla propuesta, por confirmar)' : '';
  if (unidad === 'porcentaje' && (n < 0 || n > 100)) return { ok: false, n, mensaje: 'Un porcentaje va de 0 a 100.' };
  if (r.min !== null && n < r.min) return { ok: false, n, mensaje: `No puede ser negativo${aviso}.`, propuesta: prop };
  if (r.max !== null && n > r.max) return { ok: false, n, mensaje: `El máximo para esta unidad es ${r.max}${aviso}.`, propuesta: prop };
  if (r.entero && !Number.isInteger(n)) return { ok: false, n, mensaje: `En «${unidad}» se cuentan números enteros${aviso}.`, propuesta: prop };
  if (r.decimales !== null) {
    const f = 10 ** r.decimales;
    if (Math.round(n * f) / f !== n) return { ok: false, n, mensaje: `Hasta ${r.decimales} decimales${aviso}.`, propuesta: prop };
  }
  return { ok: true, n };
}
