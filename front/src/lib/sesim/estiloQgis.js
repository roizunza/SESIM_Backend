/**
 * Qué estilo QGIS usa el mapa para una capa (módulo puro, sin React ni red).
 *
 *   1. El de la base: `core.capa.simbologia` (api.capa.simbologia), si es un objeto con `tipo` de texto no vacío.
 *   2. Si la base lo trae vacío (`{}`) o no lo trae (demo, capas sin estilo): el del archivo estático
 *      `public/sesim/simbologia.json`, solo como respaldo mientras se termina el cambio.
 *   3. Si tampoco hay: null (el resolutor cae a categórica o única, como siempre).
 *
 * Devuelve también de dónde salió ('base' | 'archivo' | 'ninguna') para poder comprobarlo en pantalla y en el sondeo.
 */
export function estiloValido(s) {
  return !!s && typeof s === 'object' && !Array.isArray(s) && typeof s.tipo === 'string' && s.tipo.trim() !== '';
}

export function elegirEstiloQgis(capa, respaldo) {
  if (estiloValido(capa?.simbologia)) return { qgis: capa.simbologia, fuente: 'base' };
  if (estiloValido(respaldo)) return { qgis: respaldo, fuente: 'archivo' };
  return { qgis: null, fuente: 'ninguna' };
}
