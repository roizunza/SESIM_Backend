import { publicables } from './normativo.js';

/**
 * Cifras del bloque «Impacto esperado» del Inicio: cobertura del CATÁLOGO en el TERRITORIO.
 * Decisión N3: ante el público no se muestran mediciones, semaforización ni contadores de medición; por eso este módulo
 * solo lee catálogo y territorio (unidad_territorial, v_capa_por_municipio, capa_indicador, indicador, instrumento_normativo)
 * y NO depende de medicion_publica ni de umbral_publico.
 *
 * `idMunicipio` vacío = todo el estado. Módulo puro (sin React).
 */
export function impactoTerritorial(datos, idMunicipio = '') {
  const municipios = datos.unidad_territorial.filter((u) => u.nivel === 'municipio');
  const delCorte = (id) => !idMunicipio || id === idMunicipio;
  const normativo = publicables(datos.instrumento_normativo);
  const capas = new Set(datos.v_capa_por_municipio.filter((r) => r.id_unidad && delCorte(r.id_unidad)).map((r) => r.id_capa));
  // Indicadores del catálogo vinculados, en capa_indicador, a las capas con elementos en el corte. El catálogo público es el completo de
  // indicadores activos (decisión E-6, migración 217): la aprobación de la ficha es un dato, no un filtro.
  const catalogados = new Set(datos.indicador.filter((i) => i.activo !== false).map((i) => i.id));
  const indicadores = new Set(datos.capa_indicador.filter((v) => capas.has(v.id_capa) && catalogados.has(v.id_indicador)).map((v) => v.id_indicador));
  return {
    poblacion: municipios.filter((m) => delCorte(m.id)).reduce((s, m) => s + (Number(m.pob_tot) || 0), 0),
    capas: capas.size,
    indicadores: indicadores.size,
    instrumentos: normativo.filter((d) => !idMunicipio || d.escala !== 'M' || d.id_unidad === idMunicipio).length,
    locales: normativo.filter((d) => d.escala === 'M' && delCorte(d.id_unidad)),
  };
}
