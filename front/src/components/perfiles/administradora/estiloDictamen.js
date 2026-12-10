import { resolveLegend } from '../../../lib/qgisSymbology';
import { esPorCategorias, coloresDeCategorias, colorDeEstilo } from '../capturista/estiloNuevo';

/**
 * Lógica pura del bloque «Estilo: antes y después» del dictamen (nivel 1: solo lo que ya trae la ficha de la capa).
 * No toca la red ni la base. Entradas: el estilo vigente (capa.estiloBase) y el propuesto (actualizacion_pendiente.simbologia).
 * Una marca solo se pone cuando AMBOS estilos son por categorías de la MISMA columna; en cualquier otro caso se explica con una nota.
 */

export const TIPO = Object.freeze({ SIN: 'sin_estilo', UNICO: 'unico', CATEGORIAS: 'categorias', OTRO: 'otro' });
export const MAX_FILAS = 15;

const esObjeto = (e) => !!e && typeof e === 'object' && !Array.isArray(e);

/** Clasifica un estilo: sin estilo propio, un solo color, por categorías (el del asistente) u otro (p. ej. importado de QGIS). */
export function tipoDeEstilo(e) {
  if (!esObjeto(e) || Object.keys(e).length === 0) return TIPO.SIN;
  if (esPorCategorias(e)) return TIPO.CATEGORIAS;
  if (e.tipo === 'singleSymbol') return TIPO.UNICO;
  return TIPO.OTRO;
}

const columnaDe = (e) => (typeof e?.columna_origen === 'string' && e.columna_origen.trim() ? e.columna_origen.trim() : null);
const nombreOtro = (e) => (typeof e?.tipo === 'string' && e.tipo ? e.tipo : 'sin tipo');

/** Texto corto que resume el estilo. */
export function resumenDeEstilo(e) {
  switch (tipoDeEstilo(e)) {
    case TIPO.CATEGORIAS: {
      const col = columnaDe(e);
      const n = coloresDeCategorias(e).length;
      return `Por categorías${col ? ` · columna «${col}»` : ''} · ${n} ${n === 1 ? 'categoría' : 'categorías'}`;
    }
    case TIPO.UNICO: {
      const hex = colorDeEstilo(e);
      return hex ? `Un solo color · ${hex.toUpperCase()}` : 'Un solo color';
    }
    case TIPO.OTRO: return `Estilo de QGIS · ${nombreOtro(e)}`;
    default: return 'Sin estilo propio';
  }
}

/** Compara dos estilos sin importar el orden de las claves. */
const canon = (v) => {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (esObjeto(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
};
export const mismoEstilo = (a, b) => canon(a ?? null) === canon(b ?? null);

/** Filas de leyenda de un estilo: [{ clave, etiqueta, symbol, hex, marca }]. `symbol` es lo que dibuja toSwatchSvg. */
export function filasDeEstilo(e) {
  const tipo = tipoDeEstilo(e);
  if (tipo === TIPO.SIN) return [];
  if (tipo === TIPO.CATEGORIAS) {
    const colores = new Map(coloresDeCategorias(e).map((c) => [c.valor, c.hex]));
    return (e.reglas ?? []).filter((r) => r && r.campo === 'clasif' && !r.catch_all).map((r) => {
      const valor = String(r.valor);
      const un = resolveLegend({ ...e, reglas: [r] })[0] ?? null;
      return { clave: valor, etiqueta: r.etiqueta ?? valor, symbol: un?.symbol ?? null, hex: colores.get(valor) ?? null, marca: null };
    });
  }
  return resolveLegend(e).map((m, i) => ({
    clave: `${i}`, etiqueta: m.label ?? 'Todos los elementos', symbol: m.symbol ?? null, hex: null, marca: null,
  }));
}

const MARCAS = Object.freeze({ igual: 'igual', nueva: 'nueva', quita: 'se quita', color: 'color distinto' });

/**
 * Resultado de comparar vigente → propuesto.
 * { identico, antes:{resumen,tipo,filas}, despues:{…}, nota }  — `filas[].marca` ∈ igual|nueva|se quita|color distinto|null.
 */
export function compararEstilos(antes, despues) {
  const ta = tipoDeEstilo(antes); const td = tipoDeEstilo(despues);
  const A = { tipo: ta, resumen: resumenDeEstilo(antes), filas: filasDeEstilo(antes) };
  const D = { tipo: td, resumen: resumenDeEstilo(despues), filas: filasDeEstilo(despues) };
  const salida = { identico: ta !== TIPO.SIN && mismoEstilo(antes, despues), antes: A, despues: D, nota: null };
  if (salida.identico) { salida.nota = 'El estilo propuesto es idéntico al vigente: la capa se verá igual.'; return salida; }

  const ca = columnaDe(antes); const cd = columnaDe(despues);
  if (ta === TIPO.CATEGORIAS && td === TIPO.CATEGORIAS) {
    if (ca && cd && ca === cd) {
      const prev = new Map(A.filas.map((f) => [f.clave, f]));
      const nuevos = new Map(D.filas.map((f) => [f.clave, f]));
      D.filas.forEach((f) => {
        const p = prev.get(f.clave);
        f.marca = !p ? MARCAS.nueva : (p.hex && f.hex && p.hex.toLowerCase() !== f.hex.toLowerCase() ? MARCAS.color : MARCAS.igual);
      });
      A.filas.forEach((f) => { if (!nuevos.has(f.clave)) f.marca = MARCAS.quita; });
      const nN = D.filas.filter((f) => f.marca === MARCAS.nueva).length;
      const nQ = A.filas.filter((f) => f.marca === MARCAS.quita).length;
      const nC = D.filas.filter((f) => f.marca === MARCAS.color).length;
      const partes = [];
      if (nN) partes.push(`${nN} ${nN === 1 ? 'categoría nueva' : 'categorías nuevas'}`);
      if (nQ) partes.push(`${nQ} que ${nQ === 1 ? 'se quita' : 'se quitan'}`);
      if (nC) partes.push(`${nC} con color distinto`);
      salida.nota = partes.length
        ? `Cambios en las categorías de la columna «${cd}»: ${partes.join(', ')}. El asistente reparte los colores según cuántos elementos tiene cada categoría, por eso un color puede cambiar aunque la categoría ya existiera.`
        : `Las mismas categorías de la columna «${cd}», con los mismos colores (el estilo cambia solo en detalles como el grosor).`;
    } else if (ca && cd) {
      salida.nota = `Cambia la columna que da las categorías: de «${ca}» a «${cd}». Las categorías no se comparan una por una.`;
    } else {
      salida.nota = 'Los dos estilos son por categorías, pero alguno no indica de qué columna salen: no se comparan una por una.';
    }
    return salida;
  }
  if (ta === TIPO.UNICO && td === TIPO.CATEGORIAS) salida.nota = `La capa pasa de verse de un solo color a verse por categorías${cd ? ` de la columna «${cd}»` : ''}.`;
  else if (ta === TIPO.CATEGORIAS && td === TIPO.UNICO) salida.nota = `La capa deja de verse por categorías${ca ? ` de la columna «${ca}»` : ''} y pasa a un solo color.`;
  else if (ta === TIPO.SIN) salida.nota = 'La capa vigente no tiene estilo propio (se ve con un color automático): el propuesto sería su primer estilo.';
  else if (ta === TIPO.UNICO && td === TIPO.UNICO) salida.nota = 'Cambia el color o el aspecto del símbolo.';
  else salida.nota = 'El tipo de estilo cambia; compara las dos leyendas.';
  return salida;
}

/**
 * Qué mostrar en el dictamen de una capa. Devuelve null si el bloque no aplica.
 *  A/B  propuesta con estilo      → { situacion:'cambia', … compararEstilos }
 *  C    propuesta sin estilo      → { situacion:'sin_cambio', actual }
 *  D    capa nueva en revisión    → { situacion:'nueva', actual }
 * `actual` = { resumen, tipo, filas }.
 */
export function bloqueEstilo({ capa, prop }) {
  const vigente = capa?.estiloBase ?? null;
  if (prop) {
    const propuesto = esObjeto(prop.simbologia) && Object.keys(prop.simbologia).length ? prop.simbologia : null;
    if (propuesto) return { situacion: 'cambia', ...compararEstilos(vigente, propuesto) };
    return { situacion: 'sin_cambio', actual: { tipo: tipoDeEstilo(vigente), resumen: resumenDeEstilo(vigente), filas: filasDeEstilo(vigente) } };
  }
  if (capa?.estatus === 'revision') {
    return { situacion: 'nueva', actual: { tipo: tipoDeEstilo(vigente), resumen: resumenDeEstilo(vigente), filas: filasDeEstilo(vigente) } };
  }
  return null;
}
