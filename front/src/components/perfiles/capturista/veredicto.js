// Texto del veredicto de la revisión de un archivo (sin dependencias: se prueba en Node).
export const MENSAJE_FORMATO = 'Revisa que tu archivo sea GeoPackage (.gpkg) y que esté en el sistema de coordenadas EPSG:4326 (WGS 84).';

/** Filas de la revisión que dicen que el archivo en sí no es un GeoPackage legible (el mensaje de formato solo aplica a ellas). */
const QUE_ES_FORMATO = new Set(['Formato', 'Lectura del archivo']);

/**
 * Frase del veredicto cuando el archivo NO pasó la revisión. Pura: solo mira `revision.filas`.
 *  · el archivo no es un GeoPackage legible → el mensaje de formato de siempre;
 *  · cualquier otro fallo → dice cuáles filas fallaron y lo que se encontró (p. ej. «Tipo de geometría (Polígono + Punto)»),
 *    en vez del aviso genérico de EPSG:4326, que solo es cierto cuando el problema es el sistema de coordenadas.
 */
export function textoVeredicto(revision, maxFilas = 3) {
  if (!revision || revision.valido) return '';
  const malas = (revision.filas ?? []).filter((f) => f && f.bien === false);
  if (malas.some((f) => QUE_ES_FORMATO.has(f.que))) return MENSAJE_FORMATO;
  if (!malas.length) return 'Revisa las filas de la tabla.';
  const lista = malas.slice(0, maxFilas).map((f) => `${f.que} (${f.encontrado})`).join('; ');
  const mas = malas.length > maxFilas ? ` y ${malas.length - maxFilas} más` : '';
  return `Qué falló: ${lista}${mas}. Revisa las filas marcadas con ✕ y lo que dice debajo de cada una.`;
}
