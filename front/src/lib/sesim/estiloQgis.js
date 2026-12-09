/**
 * Qué estilo QGIS usa el mapa para una capa (módulo puro, sin React ni red).
 *
 *   1. El de la base: `core.capa.simbologia` (api.capa.simbologia), si es un objeto con `tipo` de texto no vacío.
 *   2. Si la base lo trae vacío (`{}`) o no lo trae: null (el resolutor cae a categórica por `clasif` o a color único,
 *      como con cualquier capa sin estilo). Ya no hay archivo estático de respaldo.
 *
 * Devuelve también de dónde salió ('base' | 'ninguna') para poder comprobarlo en pantalla y en el sondeo.
 */
export function estiloValido(s) {
  return !!s && typeof s === 'object' && !Array.isArray(s) && typeof s.tipo === 'string' && s.tipo.trim() !== '';
}

export function elegirEstiloQgis(capa) {
  if (estiloValido(capa?.simbologia)) return { qgis: capa.simbologia, fuente: 'base' };
  return { qgis: null, fuente: 'ninguna' };
}
