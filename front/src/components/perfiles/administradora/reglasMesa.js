/**
 * Qué lista cada mesa de trabajo (decisión L4 de Rocío, 12-dic): solo lo que le toca atender a cada perfil, no el catálogo completo.
 * El catálogo se consulta en la parte pública; aquí, para encontrar uno concreto, el buscador sí recorre todo.
 * Funciones puras (se prueban sin navegador).
 */
import { datosCompletos } from './reglasFichaIndicador.js';

const vivo = (x) => x?.activo !== false;

/**
 * Instrumento que toca atender:
 *  · Administrador: los que están en borrador (por completar y enviar, o devueltos por el Titular).
 *  · Titular: los enviados a revisión (validar o devolver) y los validados que faltan por publicar.
 * Los publicados y los dados de baja no aparecen (se encuentran con el buscador).
 */
export function instrumentoPorAtender(i, titular) {
  if (!vivo(i)) return false;
  return titular ? ['revision', 'vigente_admin'].includes(i.estatus) : i.estatus === 'borrador';
}

/**
 * Indicador que toca atender (solo los no aprobados y vigentes):
 *  · Administrador: los que aún tienen datos por llenar (mínimo de la base y los cinco recomendados).
 *  · Titular: los que ya tienen todos sus datos y esperan su aprobación (aprobar o rechazar con nota; no los edita).
 * Los aprobados y los dados de baja no aparecen (se encuentran con el buscador).
 */
export function indicadorPorAtender(i, titular) {
  if (!vivo(i) || i.estatus_aprobado) return false;
  return titular ? datosCompletos(i) : !datosCompletos(i);
}

/** Filtra una lista: con texto en el buscador recorre TODO el catálogo; sin texto, solo lo que toca atender. */
export function filtrarMesa(filas, texto, porAtender, campos) {
  const t = String(texto ?? '').trim().toLowerCase();
  if (!t) return (filas ?? []).filter(porAtender);
  return (filas ?? []).filter((f) => campos(f).toLowerCase().includes(t));
}

/**
 * Bandeja «Por dictaminar» (Bloque 3, J1 + L4): reparte lo que hay en dos grupos.
 *  · `exige`: lo que pide una decisión de este perfil (cuenta en la insignia del riel).
 *  · `enCurso`: lo que está en manos de otro perfil o aún se prepara (se muestra plegado y no cuenta).
 * Administrador: nada de instrumentos ni de indicadores exige su dictamen; en curso están los que esperan al Titular.
 * Titular: exige los instrumentos en revisión o validados y los indicadores con todos sus datos; en curso, los indicadores
 * a los que aún les faltan datos y los instrumentos en borrador (en manos del Administrador).
 */
export function repartirBandeja(instrumentos, indicadores, titular) {
  const instVivos = (instrumentos ?? []).filter(vivo);
  const indSinAprobar = (indicadores ?? []).filter((i) => vivo(i) && !i.estatus_aprobado);
  const enRevision = instVivos.filter((i) => i.estatus === 'revision');
  const validados = instVivos.filter((i) => i.estatus === 'vigente_admin');
  const borradores = instVivos.filter((i) => i.estatus === 'borrador');
  const completos = indSinAprobar.filter(datosCompletos);
  const incompletos = indSinAprobar.filter((i) => !datosCompletos(i));
  return titular
    ? { exige: { enRevision, validados, indicadores: completos }, enCurso: { indicadores: incompletos, borradores } }
    : { exige: { enRevision: [], validados: [], indicadores: [] }, enCurso: { enRevision, validados, indicadores: completos } };
}
