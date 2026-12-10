/**
 * Qué columnas de un GeoPackage sirven para una simbología por categorías, y cuántos elementos trae cada valor.
 * Módulo puro: recibe `q(sql, params)` → filas (arreglos), la misma función de consulta que usa gpkg.js sobre sql.js, y no importa nada del navegador.
 *
 * Una columna sirve si, en TODOS sus elementos, lo guardado es texto o entero (o nulo) y trae entre 2 y TOPE_CATEGORIAS valores distintos,
 * contando «Sin categoría» (vacío, solo espacios o nulo). Se excluyen las columnas con decimales: el mismo número se escribe distinto en
 * el navegador, en Python y en jsonb, y el candado de cobertura lo rechazaría por forma y no por dato.
 * El valor se calcula con la regla compartida con la base y el servicio: se quitan espacio, tab, CR y LF de los extremos; vacío = «Sin categoría».
 */
import { SIN_CATEGORIA, TOPE_CATEGORIAS, ordenarCategorias } from './estiloNuevo.js';

const comilla = (n) => `"${String(n).replace(/"/g, '""')}"`;
const lit = (t) => `'${t.replace(/'/g, "''")}'`;

/** Expresión SQL (SQLite) del valor de categoría de la columna `c`; igual que estiloNuevo.valorCategoria. */
export const sqlValorCategoria = (c) => {
  const x = `CASE WHEN ${comilla(c)} IS NULL THEN '' ELSE trim(CAST(${comilla(c)} AS TEXT), ' ' || char(9) || char(10) || char(13)) END`;
  return `CASE WHEN ${x} = '' THEN ${lit(SIN_CATEGORIA)} ELSE ${x} END`;
};

/**
 * @returns {Object<string, { elegible: boolean, motivo: string, nValores: number|null, categorias: {valor:string,n:number}[] }>}
 *   `categorias` solo viene si la columna es elegible (ya ordenada por frecuencia).
 */
export function analizarColumnas(q, tabla, columnas, tope = TOPE_CATEGORIAS) {
  const salida = {};
  for (const c of columnas) {
    const [decimales, otros, distintos] = q(
      `SELECT COALESCE(SUM(t = 'real'), 0), COALESCE(SUM(t NOT IN ('text','integer','null','real')), 0), COUNT(DISTINCT v) `
      + `FROM (SELECT typeof(${comilla(c)}) AS t, ${sqlValorCategoria(c)} AS v FROM ${comilla(tabla)})`,
    )[0].map(Number);
    if (decimales > 0) { salida[c] = { elegible: false, motivo: 'trae decimales: no sirve para categorías', nValores: null, categorias: [] }; continue; }
    if (otros > 0) { salida[c] = { elegible: false, motivo: 'no es de texto ni de enteros', nValores: null, categorias: [] }; continue; }
    if (distintos > tope) { salida[c] = { elegible: false, motivo: `${distintos} valores distintos · el máximo es ${tope}`, nValores: distintos, categorias: [] }; continue; }
    if (distintos < 2) { salida[c] = { elegible: false, motivo: 'trae un solo valor: no distingue categorías', nValores: distintos, categorias: [] }; continue; }
    const filas = q(`SELECT v, COUNT(*) FROM (SELECT ${sqlValorCategoria(c)} AS v FROM ${comilla(tabla)}) GROUP BY v`);
    salida[c] = { elegible: true, motivo: '', nValores: distintos, categorias: ordenarCategorias(filas.map(([valor, n]) => ({ valor: String(valor), n: Number(n) }))) };
  }
  return salida;
}

/** Texto corto para la lista de columnas del modal. */
export const detalleColumna = (info) => (info.elegible
  ? `${info.nValores} categorías${info.categorias.some((x) => x.valor === SIN_CATEGORIA) ? ' (con vacíos)' : ''}`
  : info.motivo);
