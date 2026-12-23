import { fmtNumero, tokenCss } from '../tablero/formato';

/** Unidad como se escribe junto al valor (la lista cerrada de la migración 255 trae «porcentaje» y «metros cuadrados»). */
export const unidadCorta = (u) => (u === 'porcentaje' ? '%' : u === 'metros cuadrados' ? 'm²' : u ?? '');

/** «59 %» · «598,000 personas» · «—» */
export function textoValor(valor, unidad) {
  if (valor === null || valor === undefined) return '—';
  const u = unidadCorta(unidad);
  return u === '%' ? `${fmtNumero(valor)} %` : u ? `${fmtNumero(valor)} ${u}` : fmtNumero(valor);
}

const ORIGEN_UMBRAL = { propio: 'propio del indicador', global: 'global vigente', 'por omisión': 'por omisión: no se leyó un umbral en la base' };
export const textoUmbral = (u) => `En meta desde ${u.verde_desde} % · Atención desde ${u.amarillo_desde} % (${ORIGEN_UMBRAL[u.origen] ?? u.origen})`;

/** Color de una familia leído de la hoja de estilos (para el mapa, que pinta en canvas/SVG fuera de CSS). */
export const colorDeFamilia = (familia, sobreOscuro = false) => tokenCss(`--sem-${sobreOscuro ? 'osc-' : ''}${familia}`, '#6E6E70');
