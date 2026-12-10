/**
 * Estilo que el Capturista elige al subir o actualizar una capa (módulo puro: sin React, sin red, sin DOM).
 *
 * Dos modos, los dos en el MISMO formato QGIS que ya traen los 88 estilos cargados en core.capa.simbologia, para que el mapa y la
 * leyenda los dibujen con el resolutor de siempre (lib/qgisSymbology.ts):
 *   · Un solo color  → { tipo: 'singleSymbol', simbolo_unico }
 *   · Por categorías → { tipo: 'ruleRenderer', reglas: [{ etiqueta, catch_all: false, campo: 'clasif', valor, simbolo }],
 *                        columna_origen, generado_por }  (una regla por valor; sin regla «todos los demás»)
 *
 * Regla de valor, IGUAL en la base (core.asignar_clasif_capa), en el servicio (ingesta.valor_categoria) y aquí:
 * se quitan espacio, tabulador, CR y LF de los extremos; vacío o nulo = «Sin categoría»; la comparación es exacta.
 * El tope de valores distintos lo fija la base (core.tope_categorias() = 15); aquí se repite el número y una prueba lo compara.
 *
 * Contorno, grosor y tamaño no los elige la persona: en una capa nueva son automáticos; al actualizar se heredan de la capa vigente
 * si se pueden leer (pesosDeEstilo) y, si no, son los automáticos.
 */
import { PALETA_CATEGORICA } from '../../../lib/sesim/paletas.js';

export const TOPE_CATEGORIAS = 15;
export const SIN_CATEGORIA = 'Sin categoría';
export const GRIS_SIN_CATEGORIA = '#9CA3AF';
export const GENERADO_POR = 'modal_capturista';
export const PALETA = PALETA_CATEGORICA;

const BLANCOS = /^[ \t\r\n]+|[ \t\r\n]+$/g;
/** Valor de categoría de un atributo (misma regla que la base y el servicio). */
export const valorCategoria = (v) => {
  if (v === null || v === undefined) return SIN_CATEGORIA;
  const t = String(v).replace(BLANCOS, '');
  return t === '' ? SIN_CATEGORIA : t;
};

/** Valores automáticos (mm). `relleno` = opacidad del relleno de un polígono, 0-255. Una sola fuente: se afina aquí. */
export const PESOS_AUTO = Object.freeze({
  Punto: Object.freeze({ tamano: 3, contorno: 0.3 }),
  Línea: Object.freeze({ ancho: 0.8 }),
  Polígono: Object.freeze({ contorno: 0.3, relleno: 178 }),
});
const FACTOR_CONTORNO = 0.6;
const CODIGO_GEOM = { Punto: '0', Línea: '1', Polígono: '2' };
const FAMILIA_DE_CODIGO = { 0: 'Punto', 1: 'Línea', 2: 'Polígono' };

// ---- color ----
export const hexValido = (h) => /^#[0-9a-fA-F]{6}$/.test(String(h ?? ''));
const canales = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const aHex = (rgb) => `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
/** Contorno: el mismo color al 60 % de brillo. */
export const oscurecer = (hex, factor = FACTOR_CONTORNO) => aHex(canales(hex).map((c) => c * factor));
/** '#9F2241' → '159,34,65,255,rgb:0.6235…,0.1333…,0.2549…,1' (como lo exporta QGIS). */
export const colorQgis = (hex, alfa = 255) => {
  const [r, g, b] = canales(hex);
  const n = (x) => Number((x / 255).toPrecision(17));
  return `${r},${g},${b},${alfa},rgb:${n(r)},${n(g)},${n(b)},${Number((alfa / 255).toPrecision(17))}`;
};
/** Lo contrario: primer color de un texto QGIS → '#RRGGBB' (o null). */
export const hexDeQgis = (txt) => {
  const m = String(txt ?? '').match(/^(\d+),(\d+),(\d+)/);
  return m ? aHex([Number(m[1]), Number(m[2]), Number(m[3])]) : null;
};

// ---- símbolos ----
const mm = (n) => String(n);
function simboloDe(geom, hex, pesos) {
  const p = { ...PESOS_AUTO[geom], ...pesos };
  const oscuro = oscurecer(hex);
  const codigo = CODIGO_GEOM[geom];
  if (codigo === undefined) throw new Error(`Tipo de geometría no válido: ${geom}`);
  let capa;
  if (geom === 'Punto') {
    capa = { clase: 'QgsSimpleMarkerSymbolLayer', enabled: true, props: {
      name: 'circle', color: colorQgis(hex), outline_color: colorQgis(oscuro), outline_style: 'solid',
      outline_width: mm(p.contorno), outline_width_unit: 'MM', size: mm(p.tamano), size_unit: 'MM', angle: '0', offset: '0,0', offset_unit: 'MM',
    } };
  } else if (geom === 'Línea') {
    capa = { clase: 'QgsSimpleLineSymbolLayer', enabled: true, props: {
      line_color: colorQgis(hex), line_style: 'solid', line_width: mm(p.ancho), line_width_unit: 'MM', capstyle: 'round', joinstyle: 'round', use_custom_dash: '0',
    } };
  } else {
    capa = { clase: 'QgsSimpleFillSymbolLayer', enabled: true, props: {
      color: colorQgis(hex, p.relleno), style: 'solid', outline_color: colorQgis(oscuro), outline_style: 'solid',
      outline_width: mm(p.contorno), outline_width_unit: 'MM', joinstyle: 'round',
    } };
  }
  return { tipo_geometria: codigo, opacidad: 1.0, capas_simbolo: [capa] };
}

/** Estilo de un solo color. `pesos` (opcional) = lo heredado de la capa vigente (pesosDeEstilo). */
export function estiloColorUnico({ color, geom, pesos = null }) {
  if (!hexValido(color)) throw new Error('El color debe ser #RRGGBB.');
  return { tipo: 'singleSymbol', campo: null, simbolo_unico: simboloDe(geom, color, pesos), cobertura_clasif: 1.0, cobertura_exacta: 1.0, generado_por: GENERADO_POR };
}

/** Colores de las categorías: paleta por orden (el de mayor frecuencia primero); «Sin categoría» en gris; con más de 12 la paleta se repite. */
export function colorDeCada(valores) {
  const m = new Map();
  let i = 0;
  for (const v of valores) m.set(v, v === SIN_CATEGORIA ? GRIS_SIN_CATEGORIA : PALETA[i++ % PALETA.length]);
  return m;
}

/** Ordena como se muestra y como se colorea: más frecuentes primero; a igual cantidad, por nombre. */
export const ordenarCategorias = (cats) => [...cats].sort((a, b) => b.n - a.n || (a.valor < b.valor ? -1 : a.valor > b.valor ? 1 : 0));

/**
 * Estilo por categorías. `categorias` = [{ valor, n }] ya normalizadas (valorCategoria). De 2 a TOPE_CATEGORIAS.
 * El orden de las reglas es el de frecuencia; los colores siguen ese orden.
 */
export function estiloCategorias({ columna, categorias, geom, pesos = null }) {
  const cats = ordenarCategorias(categorias);
  if (!columna) throw new Error('Falta la columna que define las categorías.');
  if (cats.length < 2) throw new Error('Una columna con un solo valor no distingue categorías.');
  if (cats.length > TOPE_CATEGORIAS) throw new Error(`El máximo es ${TOPE_CATEGORIAS} categorías (la columna trae ${cats.length}).`);
  if (new Set(cats.map((c) => c.valor)).size !== cats.length) throw new Error('Hay categorías repetidas.');
  const colores = colorDeCada(cats.map((c) => c.valor));
  return {
    tipo: 'ruleRenderer',
    reglas: cats.map((c) => ({ etiqueta: c.valor, catch_all: false, campo: 'clasif', valor: c.valor, simbolo: simboloDe(geom, colores.get(c.valor), pesos) })),
    cobertura_clasif: 1.0, cobertura_exacta: 1.0, columna_origen: columna, generado_por: GENERADO_POR,
  };
}

// ---- lectura de un estilo ----
/** ¿Pinta por `clasif`? (mismo criterio que servicio-procesos/ingesta.py: estilo_por_categorias). */
export const esPorCategorias = (e) => !!e && typeof e === 'object' && e.tipo === 'ruleRenderer'
  && Array.isArray(e.reglas) && e.reglas.some((r) => r && r.campo === 'clasif');

const valoresConRegla = (e) => new Set((e?.reglas ?? []).filter((r) => r && r.campo === 'clasif' && !r.catch_all && r.valor != null).map((r) => String(r.valor)));

/** Cobertura exacta de un estilo por categorías sobre las categorías de una columna: { total, cubiertos, fraccion, sinRegla:[valor] }. */
export function coberturaCategorias(estilo, categorias) {
  const conRegla = valoresConRegla(estilo);
  const total = categorias.reduce((s, c) => s + c.n, 0);
  const sinRegla = categorias.filter((c) => !conRegla.has(c.valor));
  const cubiertos = total - sinRegla.reduce((s, c) => s + c.n, 0);
  return { total, cubiertos, fraccion: total ? cubiertos / total : 0, sinRegla: sinRegla.map((c) => c.valor).sort() };
}

/** Primer símbolo de un estilo (el de un solo color o el de la primera regla). */
const primerSimbolo = (e) => (e?.tipo === 'ruleRenderer' ? e.reglas?.[0]?.simbolo : e?.simbolo_unico ?? e?.simbolo) ?? null;

/** Color (#RRGGBB) con el que se ve un estilo: el del símbolo o, por categorías, el de cada regla. */
export function colorDeSimbolo(simbolo) {
  const capas = simbolo?.capas_simbolo ?? [];
  for (const c of capas) {
    const p = c?.props ?? c?.propiedades ?? {};
    const h = hexDeQgis(p.line_color) ?? hexDeQgis(p.color);
    if (h && c?.enabled !== false) return h;
  }
  return null;
}
export const colorDeEstilo = (e) => colorDeSimbolo(primerSimbolo(e));
export const coloresDeCategorias = (e) => (e?.reglas ?? []).filter((r) => r?.campo === 'clasif' && !r.catch_all).map((r) => ({ valor: String(r.valor), etiqueta: r.etiqueta ?? String(r.valor), hex: colorDeSimbolo(r.simbolo) }));

const MEDIDAS = { MM: 1, Point: 25.4 / 72 };      // a milímetros; otra unidad = no legible
const aMm = (valor, unidad) => {
  const n = parseFloat(String(valor ?? ''));
  const f = MEDIDAS[unidad ?? 'MM'];
  return Number.isFinite(n) && n >= 0 && f ? Number((n * f).toFixed(3)) : null;
};

/**
 * Grosor y tamaño de la capa vigente, en mm, si se pueden leer; null si no (entonces valen los automáticos).
 * Solo se lee del primer símbolo simple de la geometría de la capa (marcador, línea o relleno).
 */
export function pesosDeEstilo(estilo, geom) {
  const simbolo = primerSimbolo(estilo);
  if (!simbolo || FAMILIA_DE_CODIGO[simbolo.tipo_geometria] !== geom) return null;
  const capa = (simbolo.capas_simbolo ?? []).find((c) => c?.enabled !== false && ['QgsSimpleMarkerSymbolLayer', 'QgsSimpleLineSymbolLayer', 'QgsSimpleFillSymbolLayer'].includes(c?.clase));
  const p = capa?.props;
  if (!p) return null;
  let r = null;
  if (geom === 'Punto' && capa.clase === 'QgsSimpleMarkerSymbolLayer') {
    const tamano = aMm(p.size, p.size_unit); const contorno = aMm(p.outline_width, p.outline_width_unit ?? p.size_unit);
    r = tamano > 0 && contorno !== null ? { tamano, contorno } : null;
  } else if (geom === 'Línea' && capa.clase === 'QgsSimpleLineSymbolLayer') {
    const ancho = aMm(p.line_width, p.line_width_unit);
    r = ancho !== null ? { ancho } : null;
  } else if (geom === 'Polígono' && capa.clase === 'QgsSimpleFillSymbolLayer') {
    const contorno = aMm(p.outline_width, p.outline_width_unit);
    r = contorno !== null ? { contorno } : null;
  }
  return r;
}

/** Vista previa: copia de los elementos con `clasif` = valor de la columna elegida (valores[i] corresponde al elemento i). */
export const conClasif = (geojson, valores) => (geojson ? {
  ...geojson,
  features: geojson.features.map((f, i) => ({ ...f, properties: { ...f.properties, clasif: valores?.[i] ?? SIN_CATEGORIA } })),
} : geojson);

// ---- lo que elige la persona en el paso «Estilo» ----
/**
 * Del estado del asistente al estilo que se dibuja y se envía (puro, sin React).
 *
 *   sel = { accion: 'conservar' | 'cambiar', tipo: 'color' | 'categorias', color: '#RRGGBB', columna: string }
 *
 *   · Capa nueva: siempre «cambiar» (no hay estilo que conservar): un color, o una columna con 2 a TOPE_CATEGORIAS valores.
 *   · Actualización: «conservar» solo si la capa trae un estilo válido en la base. Si ese estilo es por categorías (candado b2), conservarlo
 *     exige una columna del archivo que lo cubra al 100 % (candado b); la columna sugerida es la columna_origen del estilo si el archivo la trae.
 *   · Al cambiar, el grosor y el tamaño se heredan de la capa vigente (pesosDeEstilo) si se pueden leer.
 *
 * Devuelve:
 *   estilo        el que se dibuja en la vista previa (null si todavía no se puede armar)
 *   enviaEstilo   true = se manda a la base como estilo nuevo; false = se conserva el actual
 *   columnaClasif columna que el servicio convierte en categorías (null = sin categorías)
 *   columnaUsada  columna mostrada en la lista (la elegida o la sugerida), aunque no sirva
 *   cobertura     coberturaCategorias() al conservar un estilo por categorías (null si no aplica)
 *   falta         texto de lo que impide seguir (null = el paso está completo)
 *   puedeConservar, vigenteCat, pesos
 */
export function derivarEstilo({ actualizar = false, estiloBase = null, geom, categorias = {}, sel = {} }) {
  const baseValido = !!estiloBase && typeof estiloBase === 'object' && typeof estiloBase.tipo === 'string' && estiloBase.tipo.trim() !== '';
  const puedeConservar = !!actualizar && baseValido;
  const vigenteCat = puedeConservar && esPorCategorias(estiloBase);
  const pesos = actualizar && baseValido ? pesosDeEstilo(estiloBase, geom) : null;
  const accion = puedeConservar && sel.accion !== 'cambiar' ? 'conservar' : 'cambiar';
  const sugerida = vigenteCat && categorias?.[estiloBase.columna_origen]?.elegible ? estiloBase.columna_origen : '';
  const base = { puedeConservar, vigenteCat, pesos, accion, estilo: null, enviaEstilo: accion === 'cambiar', columnaClasif: null, columnaUsada: sel.columna || '', cobertura: null, falta: null };

  const conColumna = (col) => {
    const info = col ? categorias?.[col] : null;
    if (!col) return { info: null, falta: 'Elige la columna que define las categorías.' };
    if (!info) return { info: null, falta: `La columna «${col}» no está en el archivo.` };
    if (!info.elegible) return { info: null, falta: `La columna «${col}» no sirve: ${info.motivo}.` };
    return { info, falta: null };
  };

  if (accion === 'conservar') {
    if (!vigenteCat) return { ...base, estilo: estiloBase };
    const col = sel.columna || sugerida;
    const { info, falta } = conColumna(col);
    if (falta) return { ...base, estilo: estiloBase, columnaUsada: col, falta: `El estilo actual pinta por categorías: ${falta[0].toLowerCase()}${falta.slice(1)}` };
    const cobertura = coberturaCategorias(estiloBase, info.categorias);
    if (cobertura.sinRegla.length) {
      const lista = cobertura.sinRegla.slice(0, 5).map((v) => `«${v}»`).join(', ') + (cobertura.sinRegla.length > 5 ? ` y ${cobertura.sinRegla.length - 5} más` : '');
      const hay = cobertura.sinRegla.length;
      return { ...base, estilo: estiloBase, columnaUsada: col, cobertura, falta: `No se puede conservar el estilo con la columna «${col}»: ${lista} ${hay === 1 ? 'no tiene color' : 'no tienen color'} en el estilo actual.` };
    }
    return { ...base, estilo: estiloBase, columnaUsada: col, columnaClasif: col, cobertura };
  }

  if (sel.tipo === 'categorias') {
    const col = sel.columna || '';
    const { info, falta } = conColumna(col);
    if (falta) return { ...base, columnaUsada: col, falta };
    return { ...base, columnaUsada: col, columnaClasif: col, estilo: estiloCategorias({ columna: col, categorias: info.categorias, geom, pesos }) };
  }
  const color = hexValido(sel.color) ? sel.color : PALETA[0];
  return { ...base, estilo: estiloColorUnico({ color, geom, pesos }) };
}

/** Una línea para el resumen del asistente («Estilo: …»). `d` = lo que devuelve derivarEstilo. */
export function describirEstilo(d) {
  if (!d?.estilo) return '—';
  if (d.accion === 'conservar') return d.columnaClasif ? `Se conserva el actual · categorías por la columna «${d.columnaClasif}»` : 'Se conserva el actual';
  if (esPorCategorias(d.estilo)) return `Por categorías · columna «${d.estilo.columna_origen}» · ${d.estilo.reglas.length} categorías`;
  return `Un solo color · ${colorDeEstilo(d.estilo) ?? '—'}`;
}
