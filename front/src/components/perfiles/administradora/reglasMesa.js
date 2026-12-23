/**
 * Qué lista cada mesa de trabajo (decisión L4 de Rocío, 12-dic): solo lo que le toca atender a cada perfil, no el catálogo completo.
 * El catálogo se consulta en la parte pública; aquí, para encontrar uno concreto, el buscador sí recorre todo.
 * Funciones puras (se prueban sin navegador).
 */
import { estaEnviado } from './reglasFichaIndicador.js';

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
 * Indicador que toca atender (solo los no aprobados y vigentes), según el ENVÍO REAL a revisión (`enviado_revision_en`, migración 263):
 *  · Administrador: los que NO están enviados (por completar, por enviar o devueltos por el Titular con su nota).
 *  · Titular: solo los enviados a revisión (aprobar o devolver con comentario; no los edita).
 * Los aprobados y los dados de baja no aparecen (se encuentran con el buscador).
 */
export function indicadorPorAtender(i, titular) {
  if (!vivo(i) || i.estatus_aprobado) return false;
  return titular ? estaEnviado(i) : !estaEnviado(i);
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
 * Administrador: nada de instrumentos ni de indicadores exige su dictamen; en curso están los que esperan al Titular
 * (instrumentos en revisión o validados e indicadores ya ENVIADOS a revisión).
 * Titular: exige los instrumentos en revisión o validados y los indicadores enviados; en curso, los indicadores
 * que el Administrador aún no envía (por completar o devueltos) y los instrumentos en borrador.
 */
export function repartirBandeja(instrumentos, indicadores, titular) {
  const instVivos = (instrumentos ?? []).filter(vivo);
  const indSinAprobar = (indicadores ?? []).filter((i) => vivo(i) && !i.estatus_aprobado);
  const enRevision = instVivos.filter((i) => i.estatus === 'revision');
  const validados = instVivos.filter((i) => i.estatus === 'vigente_admin');
  const borradores = instVivos.filter((i) => i.estatus === 'borrador');
  const enviados = indSinAprobar.filter(estaEnviado);
  const sinEnviar = indSinAprobar.filter((i) => !estaEnviado(i));
  return titular
    ? { exige: { enRevision, validados, indicadores: enviados }, enCurso: { indicadores: sinEnviar, borradores } }
    : { exige: { enRevision: [], validados: [], indicadores: [] }, enCurso: { enRevision, validados, indicadores: enviados } };
}
