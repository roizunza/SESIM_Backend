/**
 * Ayudas puras del panel «Seguimiento» (v6, vidrio): pasos de preparación de cada indicador, conteos del filtro
 * «con / sin medición», cifras clave, corte por periodo, serie y ranking por municipio.
 *
 * No calcula ningún estado: todo estado sale de `lecturaIndicador` (motor único). Aquí solo se ordena y se cuenta.
 */
import { modeloSeguimiento } from './seguimiento.js';
import { lecturaIndicador, ESTADOS } from './lecturaSemaforo.js';
import { RUTAS, enlace } from '../rutas.js';
import { lecturaEn } from './ejecutiva.js';

/**
 * Los cuatro pasos que le faltan a un indicador para encender el semáforo, en el orden en que se atienden.
 * «Aprobado» sale de `lectura.falta` (aprobación), igual que las demás pantallas.
 */
export function pasosPreparacion(lectura) {
  const falta = lectura.falta ?? [];
  return [
    { clave: 'aprobacion', etiqueta: 'Aprobado', listo: !falta.includes('aprobación') },
    { clave: 'linea-base', etiqueta: 'Línea base', listo: !falta.includes('línea base') },
    { clave: 'meta', etiqueta: 'Meta', listo: !falta.includes('meta numérica') },
    { clave: 'medicion', etiqueta: 'Medición', listo: lectura.tieneMedicion === true },
  ];
}

/** Primer paso pendiente (para decir «Siguiente: …») o null si ya están los cuatro. */
export const siguientePaso = (lectura) => pasosPreparacion(lectura).find((p) => !p.listo) ?? null;

/** Conteos del filtro segmentado: Todos · Con medición · Sin medición. */
export function contarMedicion(lista) {
  const con = lista.filter((l) => l.tieneMedicion).length;
  return { todos: lista.length, con, sin: lista.length - con };
}

export function filtrarMedicion(lista, modo) {
  if (modo === 'con') return lista.filter((l) => l.tieneMedicion);
  if (modo === 'sin') return lista.filter((l) => !l.tieneMedicion);
  return lista;
}

/**
 * Gráfica de estados del panel: cada indicador cae en UN solo grupo (la suma da el total del catálogo).
 *   · con medición: En meta / Atención / Rezago si el motor le da color a nivel Estado; si no (razones que se colorean por
 *     municipio, tendencias, suma incompleta, falta de meta o de línea base) → «Medido, sin semáforo».
 *   · sin medición: «Sin meta» si le falta la meta numérica; «Con meta, sin medir» si ya tiene meta numérica y aún no hay
 *     medición. Ese grupo NO dice que esté aprobado ni que esté completo: puede faltarle aprobación o línea base
 *     (los dos grupos juntos son los «Sin medición» de las cifras clave).
 * El estado sale del motor único; aquí solo se agrupa.
 */
export const GRUPOS_PANEL = Object.freeze([
  { clave: 'en-meta', rotulo: 'En meta', familia: 'en-meta' },
  { clave: 'atencion', rotulo: 'Atención', familia: 'atencion' },
  { clave: 'rezago', rotulo: 'Rezago', familia: 'rezago' },
  { clave: 'medido', rotulo: 'Medido, sin semáforo', familia: 'comparativo', ayuda: 'Tiene medición, pero no lleva color a nivel Estado: falta meta o línea base, o se lee por municipio' },
  { clave: 'por-medir', rotulo: 'Con meta, sin medir', familia: 'neutro', ayuda: 'Tiene meta numérica y aún no hay medición publicada. Puede faltarle aprobación o línea base' },
  { clave: 'sin-meta', rotulo: 'Sin meta', familia: 'pendiente', ayuda: 'Todavía no tiene meta numérica, por eso no puede llevar semáforo' },
]);

export function grupoPanel(lectura) {
  if (lectura.tieneMedicion) {
    const f = ESTADOS[lectura.estado]?.familia;
    return f === 'en-meta' || f === 'atencion' || f === 'rezago' ? f : 'medido';
  }
  return (lectura.falta ?? []).includes('meta numérica') ? 'sin-meta' : 'por-medir';
}

/** [{ clave, rotulo, familia, n }] en el orden de GRUPOS_PANEL (incluye los que tienen 0). */
export function distribucionPanel(lista) {
  const n = Object.fromEntries(GRUPOS_PANEL.map((g) => [g.clave, 0]));
  for (const l of lista) n[grupoPanel(l)] += 1;
  return GRUPOS_PANEL.map((g) => ({ ...g, n: n[g.clave] }));
}

/**
 * Lectura POR MUNICIPIO (el panel con un municipio elegido). Cada indicador cae en un solo grupo según lo que dice para ese
 * municipio (`lecturaEn`, mismas reglas que la Ejecutiva):
 *   En meta / Atención / Rezago → su propio color en ese municipio (razones)
 *   Con lectura sin color      → tendencia o línea base, sin semáforo
 *   A nivel Estado             → conteos e indicadores estatales: por regla se leen solo a nivel Estado, tengan o no medición
 *   Sin lectura aquí           → razón municipal sin lectura publicada en ese municipio (falta aprobar, medir o definir meta)
 */
export const GRUPOS_MUNICIPIO = Object.freeze([
  { clave: 'en-meta', rotulo: 'En meta', familia: 'en-meta' },
  { clave: 'atencion', rotulo: 'Atención', familia: 'atencion' },
  { clave: 'rezago', rotulo: 'Rezago', familia: 'rezago' },
  { clave: 'medido', rotulo: 'Con lectura sin color', familia: 'comparativo', ayuda: 'Tendencia o línea base, sin semáforo' },
  { clave: 'a-estado', rotulo: 'A nivel Estado', familia: 'neutro', ayuda: 'Conteos e indicadores estatales: por regla se leen solo a nivel Estado, tengan o no medición' },
  { clave: 'sin-lectura', rotulo: 'Sin lectura aquí', familia: 'pendiente', ayuda: 'Aún no hay lectura publicada de este municipio: falta aprobar, medir o definir su meta' },
]);

/**
 * Qué dice un indicador en un municipio, para el panel. Los conteos y los indicadores estatales se leen solo a nivel Estado
 * POR REGLA (`regla.evalua === 'estado'`), no porque ya tengan dato: así «A nivel Estado» no depende de que haya mediciones
 * y no mezcla indicadores iguales en dos grupos distintos. Lo demás lo decide `lecturaEn` (motor único).
 */
export const estadoEnMunicipio = (lectura, idMunicipio) => (lectura.regla?.evalua === 'estado' ? 'a nivel estado' : lecturaEn(lectura, idMunicipio).estado);

export function grupoMunicipio(lectura, idMunicipio) {
  const estado = estadoEnMunicipio(lectura, idMunicipio);
  const f = ESTADOS[estado]?.familia;
  if (f === 'en-meta' || f === 'atencion' || f === 'rezago') return f;
  if (f === 'comparativo') return 'medido';
  if (f === 'neutro') return 'a-estado';
  return 'sin-lectura';
}

export function distribucionMunicipio(lista, idMunicipio) {
  const n = Object.fromEntries(GRUPOS_MUNICIPIO.map((g) => [g.clave, 0]));
  for (const l of lista) n[grupoMunicipio(l, idMunicipio)] += 1;
  return GRUPOS_MUNICIPIO.map((g) => ({ ...g, n: n[g.clave] }));
}

/** Grupos que se dibujan: los del Estado o, con un municipio elegido, los de ese municipio. */
export const distribucionDe = (lista, idMunicipio = '') => (idMunicipio ? distribucionMunicipio(lista, idMunicipio) : distribucionPanel(lista));

export const filtrarGrupo = (lista, clave, idMunicipio = '') => {
  if (!clave) return lista;
  return lista.filter((l) => (idMunicipio ? grupoMunicipio(l, idMunicipio) : grupoPanel(l)) === clave);
};

/** Cifras clave de un municipio: indicadores En meta, Atención, Rezago y sin lectura allí. */
export function kpisDeMunicipio(lista, idMunicipio) {
  const d = Object.fromEntries(distribucionMunicipio(lista, idMunicipio).map((g) => [g.clave, g.n]));
  return {
    conColor: true,
    nota: 'Cuenta indicadores en este municipio. Los conteos y los indicadores estatales se leen a nivel Estado.',
    items: [
      { clave: 'verde', etiqueta: 'En meta', n: d['en-meta'], familia: 'en-meta' },
      { clave: 'amarillo', etiqueta: 'Atención', n: d.atencion, familia: 'atencion' },
      { clave: 'rojo', etiqueta: 'Rezago', n: d.rezago, familia: 'rezago' },
      { clave: 'sin', etiqueta: 'Sin lectura aquí', n: d['sin-lectura'], familia: 'pendiente' },
    ],
  };
}

/**
 * Cifras clave del panel. «Día uno» (nada con color): lo que sí se sabe de la captura.
 * Con color: cuántas LECTURAS están en meta, en atención y en rezago (cada municipio en las razones; el Estado en los conteos
 * y en los indicadores estatales) y cuántos indicadores siguen sin medición. Una razón no tiene color propia a nivel Estado.
 */
export function kpisDelPanel(modelo) {
  const lecturasDe = (estado) => modelo.lista.filter((l) => l.estado === estado && l.colorea).length + (modelo.municipales.porEstado.get(estado) ?? 0);
  const verde = lecturasDe('verde');
  const amarillo = lecturasDe('amarillo');
  const rojo = lecturasDe('rojo');
  if (verde + amarillo + rojo === 0) {
    const n = (clave) => modelo.embudo.find((e) => e.clave === clave)?.n ?? 0;
    return {
      conColor: false,
      nota: '',
      items: [
        { clave: 'total', etiqueta: 'Indicadores', n: modelo.total },
        { clave: 'aprobados', etiqueta: 'Aprobados', n: n('aprobados') },
        { clave: 'lb', etiqueta: 'Con línea base', n: n('lb') },
        { clave: 'medicion', etiqueta: 'Con medición', n: n('medicion') },
      ],
    };
  }
  return {
    conColor: true,
    nota: 'Cuenta lecturas: cada municipio en las razones y el Estado en los conteos. «Sin medición» cuenta indicadores.',
    items: [
      { clave: 'verde', etiqueta: 'En meta', n: verde, familia: 'en-meta' },
      { clave: 'amarillo', etiqueta: 'Atención', n: amarillo, familia: 'atencion' },
      { clave: 'rojo', etiqueta: 'Rezago', n: rojo, familia: 'rezago' },
      { clave: 'sin', etiqueta: 'Sin medición', n: modelo.lista.filter((l) => !l.tieneMedicion).length, familia: 'pendiente' },
    ],
  };
}

/** Periodo por id, aunque el id llegue como texto desde un `<select>`. */
export function periodoPorId(cat, id) {
  if (id === '' || id === null || id === undefined) return null;
  return cat.periodos.get(id) ?? cat.periodos.get(Number(id)) ?? null;
}

/**
 * Catálogo «cortado» a un periodo: solo mediciones publicadas hasta ese periodo (por fecha de inicio).
 * Sin periodo elegido devuelve el catálogo tal cual (lo último publicado).
 */
export function catalogoAlPeriodo(cat, idPeriodo) {
  const corte = periodoPorId(cat, idPeriodo);
  if (!corte) return cat;
  const hasta = String(corte.fecha_inicio);
  return {
    ...cat,
    mediciones: cat.mediciones.filter((m) => String(m.periodo?.fecha_inicio) <= hasta),
    periodosConDato: cat.periodosConDato.filter((p) => String(p.fecha_inicio) <= hasta),
  };
}

export const modeloAlPeriodo = (cat, idPeriodo) => modeloSeguimiento(catalogoAlPeriodo(cat, idPeriodo));

/** Valor del indicador en cada periodo con dato (para la línea pequeña). Lo parcial no se grafica. */
export function serieDeIndicador(cat, lectura) {
  const propias = cat.mediciones.filter((m) => m.id_indicador === lectura.id);
  return cat.periodosConDato
    .map((periodo) => {
      const l = lecturaIndicador(lectura.indicador, propias.filter((m) => m.id_periodo === periodo.id), { umbral: lectura.umbral, municipios: cat.municipios });
      return { periodo, valor: l.valor, estado: l.estado, parcial: l.parcial };
    })
    .filter((p) => p.valor !== null && !p.parcial);
}

/**
 * Ranking por municipio de la lectura (mejor primero según el sentido del indicador).
 * Solo trae municipios con dato publicado; no inventa los que faltan.
 */
export function rankingMunicipios(lectura, cat) {
  const baja = lectura.indicador.tendencia === 'Descendente';
  return [...lectura.porMunicipio.values()]
    .map((v) => ({ id: v.id, nombre: cat.unidades.get(v.id)?.nom_mun ?? v.id, valor: v.valor, estado: v.estado, colorea: v.colorea, avance: v.avance, periodo: v.periodo }))
    .sort((a, b) => (baja ? a.valor - b.valor : b.valor - a.valor) || a.nombre.localeCompare(b.nombre, 'es'));
}

/** Texto del sentido del indicador para quien lee (sin jerga). */
export function textoSentido(tendencia) {
  if (tendencia === 'Ascendente') return 'Más alto = mejor';
  if (tendencia === 'Descendente') return 'Más bajo = mejor';
  return 'Sin definir';
}

/** Estrategias (ejes) del indicador, en orden. */
export function ejesDeIndicador(cat, id) {
  const set = cat.ejesDe.get(id) ?? new Set();
  return cat.listaEjes.filter((e) => set.has(e.id));
}

/** Página «Seguimiento técnico» (tabla de indicadores con su ficha). Con un indicador, abre directamente su ficha. */
export const enlaceTecnico = (indicador = '') => (indicador ? enlace.fichaIndicador(indicador) : RUTAS.indicadores);

/**
 * Apertura del cajón desde un enlace (`/admin?seguimiento=<indicador>&municipio=<unidad>`, ver `enlace.seguimientoEnMapa`).
 * Solo lee la forma de los parámetros (el indicador es un código corto; el municipio, una clave de 5 dígitos). Lo que no
 * tenga esa forma se ignora. Devuelve `null` si no hay indicador pedido. Que existan en el catálogo se valida aparte (`inicialValido`).
 */
export function leerAperturaSeguimiento(params) {
  const ind = (params.get('seguimiento') ?? '').trim();
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(ind)) return null;
  const mun = (params.get('municipio') ?? '').trim();
  return { indicador: ind, municipio: /^\d{5}$/.test(mun) ? mun : '' };
}

/** Deja solo lo que existe: el indicador en el modelo y el municipio entre los municipios del catálogo (nunca el Estado). */
export function inicialValido(cat, modelo, apertura) {
  if (!apertura || !modelo.lecturas.has(apertura.indicador)) return {};
  const municipio = cat.municipios.some((m) => m.id === apertura.municipio) ? apertura.municipio : '';
  return { indicador: apertura.indicador, municipio };
}
