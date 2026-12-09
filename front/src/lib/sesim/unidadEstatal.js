/**
 * Unidad territorial «Estado de Campeche» (id '04', nivel 'estado').
 *
 * Regla de negocio (autorizada por Ismael el 2026-12-09):
 *   - Los indicadores con `nivel_estatal = true` se capturan en la unidad '04'.
 *   - Los demás indicadores se capturan en un municipio (5 dígitos) o en una localidad (9 dígitos);
 *     nunca en '04'.
 *   - Toda suma o promedio municipal debe filtrar nivel = 'municipio' (la unidad 04 no cuenta).
 *
 * Módulo puro (sin React, sin red). Lo que decida el servidor (RLS, restricciones) NO se reimplementa aquí:
 * si la base rechaza una combinación, el mensaje del servidor es el que manda.
 */
export const ID_UNIDAD_ESTADO = '04';

export const esUnidadEstado = (idUnidad) => String(idUnidad ?? '') === ID_UNIDAD_ESTADO;

export const esIndicadorEstatal = (indicador) => indicador?.nivel_estatal === true;

/** Unidad en la que se guarda la medición: '04' para indicadores estatales; localidad o municipio para el resto. */
export function idUnidadDeCaptura({ indicador, idMunicipio, idLocalidad }) {
  if (esIndicadorEstatal(indicador)) return ID_UNIDAD_ESTADO;
  return idLocalidad || idMunicipio || '';
}

/** Texto de error si la unidad elegida no corresponde al indicador; null si es válida o aún no hay unidad. */
export function motivoUnidadInvalida(indicador, idUnidad) {
  if (!indicador || !idUnidad) return null;
  if (esIndicadorEstatal(indicador) && !esUnidadEstado(idUnidad)) {
    return 'Este indicador es de nivel estatal: se captura en «Estado de Campeche» (04).';
  }
  if (!esIndicadorEstatal(indicador) && esUnidadEstado(idUnidad)) {
    return 'Este indicador no es de nivel estatal: elija un municipio o una localidad (la unidad 04 es solo para indicadores estatales).';
  }
  return null;
}

/** Municipio al que pertenece una unidad: el propio id si es municipio, id_padre si es localidad, null si es el estado. */
export function municipioDeUnidad(unidad) {
  if (!unidad) return null;
  if (unidad.nivel === 'estado') return null;
  return unidad.nivel === 'municipio' ? unidad.id : unidad.id_padre ?? null;
}
