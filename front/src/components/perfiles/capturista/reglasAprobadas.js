/**
 * «Mi mesa → Aprobadas» del Capturista (regla pura, sin red).
 *
 * La tabla de capas no guarda quién la subió, y un Capturista ve TODAS las capas validadas o publicadas (no solo las suyas).
 * Por eso «las suyas» se reconoce por su propia bitácora operativa: la base ya limita ese registro a lo que él hizo
 * o a lo que la administración decidió sobre lo suyo. Una capa es suya si aparece en esa bitácora; es «aprobada» si su
 * estatus actual es validada (uso interno) o publicada.
 */
export const ESTATUS_APROBADA = Object.freeze(['vigente_admin', 'vigente_publico']);

/** Ids de capa que aparecen en las filas de la bitácora operativa de la persona (se ignoran las de instrumentos). */
export function idsDeMisCapas(filasBitacora) {
  const ids = new Set();
  for (const f of Array.isArray(filasBitacora) ? filasBitacora : []) {
    if (!f?.recurso_id) continue;
    if (f.tabla && f.tabla !== 'capa') continue;
    ids.add(String(f.recurso_id));
  }
  return ids;
}

/** Capas suyas que ya están validadas (uso interno) o publicadas, ordenadas por clave. */
export function capasAprobadasMias(capas, filasBitacora) {
  const mias = idsDeMisCapas(filasBitacora);
  return (Array.isArray(capas) ? capas : [])
    .filter((c) => c && ESTATUS_APROBADA.includes(c.estatus) && mias.has(String(c.id)))
    .sort((a, b) => String(a.id).localeCompare(String(b.id), 'es', { numeric: true }));
}
