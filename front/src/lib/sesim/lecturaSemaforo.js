/**
 * Motor único de lectura del semáforo (módulo puro, sin React ni red).
 *
 * Lo usan el cajón «Seguimiento» del mapa y la página ampliada (`/seguimiento/tablero`): las dos pantallas
 * leen EXACTAMENTE esta lectura, así un indicador no puede decir una cosa en una y otra en la otra.
 * La fórmula del avance y los umbrales no cambian: se reutiliza `fnSemaforo` (lib/sesim/semaforo.js).
 *
 * Regla territorial (acuerdo v6 y criterios de semaforización del 9-dic):
 *   · RAZÓN municipal (porcentaje, tasa, índice, minutos, años): color por municipio contra la meta.
 *       Estado = promedio simple de los municipios con dato, rotulado y SIN color.
 *   · CONTEO o magnitud municipal (personas, hogares, vehículos, siniestros, unidades, instrumentos, municipios, localidades,
 *       kilómetros, metros cuadrados, toneladas, toneladas CO2e, pesos): sin color municipal.
 *       Color solo a nivel Estado, sobre la SUMA de los 13 municipios del mismo periodo; si falta alguno: «Incompleto».
 *   · ESTATAL (`nivel_estatal = true`): valor de la unidad 04 contra su propia meta; no se suma ni se promedia nada.
 *   · Unidad sin clasificar («otra» o vacía): nunca colorea.
 *
 * Qué NO hace (decisiones pendientes de Rocío, no se suponen):
 *   · Las mediciones de localidad no cuentan para el semáforo (se avisa cuántas se dejaron fuera).
 *   · Si un territorio trae varias mediciones del mismo periodo (desagregaciones), se usa su promedio y se avisa.
 */
import { fnSemaforo, avancePct, UMBRAL_BASE } from './semaforo.js';
import { ID_UNIDAD_ESTADO } from './unidadEstatal.js';

/** Listas cerradas de la migración 255 repartidas según el acuerdo (todas menos «otra»). */
export const UNIDADES_RAZON = Object.freeze(['porcentaje', 'tasa', 'índice', 'minutos', 'años']);
export const UNIDADES_CONTEO = Object.freeze([
  'personas', 'hogares', 'vehículos', 'siniestros', 'unidades', 'instrumentos', 'municipios', 'localidades', 'kilómetros',
  'metros cuadrados', 'toneladas', 'toneladas CO2e', 'pesos',
]);

/**
 * Estados que puede mostrar una tarjeta. `familia` decide el color (token `--sem-<familia>`); `colorea` es verdadero
 * solo en los tres del semáforo. El estado se muestra siempre con ícono + palabra + color, nunca solo color.
 */
export const ESTADOS = Object.freeze({
  verde: { rotulo: 'En meta', familia: 'en-meta', colorea: true, icono: 'CircleCheck' },
  amarillo: { rotulo: 'Atención', familia: 'atencion', colorea: true, icono: 'TriangleAlert' },
  rojo: { rotulo: 'Rezago', familia: 'rezago', colorea: true, icono: 'OctagonX' },
  mejora: { rotulo: 'Mejora', familia: 'comparativo', colorea: false, icono: 'TrendingUp' },
  estable: { rotulo: 'Estable', familia: 'comparativo', colorea: false, icono: 'Minus' },
  retrocede: { rotulo: 'Retrocede', familia: 'comparativo', colorea: false, icono: 'TrendingDown' },
  'sin dirección': { rotulo: 'Sin dirección', familia: 'comparativo', colorea: false, icono: 'MoveHorizontal' },
  'línea base': { rotulo: 'Línea base', familia: 'comparativo', colorea: false, icono: 'Flag' },
  'por definir': { rotulo: 'Por definir', familia: 'pendiente', colorea: false, icono: 'CircleDashed' },
  'en preparación': { rotulo: 'En preparación', familia: 'pendiente', colorea: false, icono: 'PencilLine' },
  'sin datos': { rotulo: 'Sin datos', familia: 'pendiente', colorea: false, icono: 'CircleSlash' },
  incompleto: { rotulo: 'Incompleto', familia: 'pendiente', colorea: false, icono: 'CircleDashed' },
  'por municipio': { rotulo: 'Por municipio', familia: 'neutro', colorea: false, icono: 'Map' },
  'a nivel estado': { rotulo: 'A nivel Estado', familia: 'neutro', colorea: false, icono: 'Landmark' },
});

/** Orden de lectura de los estados en distribuciones y leyendas. */
export const ORDEN_ESTADOS = Object.freeze([
  'verde', 'amarillo', 'rojo', 'mejora', 'estable', 'retrocede', 'sin dirección', 'línea base',
  'por municipio', 'a nivel estado', 'incompleto', 'sin datos', 'por definir', 'en preparación',
]);

/** Las claves de `fnSemaforo` y las del motor no son las mismas: este es el puente. */
const DESDE_FN = Object.freeze({
  verde: 'verde', amarillo: 'amarillo', rojo: 'rojo', mejora: 'mejora', estable: 'estable', retrocede: 'retrocede',
  'sin dirección': 'sin dirección', 'línea base establecida': 'línea base', 'sin línea base': 'por definir', 'sin dato': 'sin datos',
});

const vacio = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
const numero = (v) => (vacio(v) || Number.isNaN(Number(v)) ? null : Number(v));
const esMunicipal = (idUnidad) => String(idUnidad ?? '').length === 5;
const fmt = (v, d = 2) => new Intl.NumberFormat('es-MX', { maximumFractionDigits: d }).format(v);

export const rotuloDe = (estado) => ESTADOS[estado]?.rotulo ?? String(estado);

/** 'razon' | 'conteo' | 'sin_clasificar' según la unidad de medida. */
export function tipoDeUnidad(unidad) {
  if (UNIDADES_RAZON.includes(unidad)) return 'razon';
  if (UNIDADES_CONTEO.includes(unidad)) return 'conteo';
  return 'sin_clasificar';
}

/** Dónde se evalúa el indicador: 'estado' (estatales y conteos), 'municipio' (razones) o 'ninguno' (unidad sin clasificar). */
export function reglaDeIndicador(ind) {
  const estatal = ind?.nivel_estatal === true;
  const tipo = tipoDeUnidad(ind?.unidad_medida);
  if (estatal) return { alcance: 'estatal', tipo, evalua: 'estado' };
  if (tipo === 'razon') return { alcance: 'municipal', tipo, evalua: 'municipio' };
  if (tipo === 'conteo') return { alcance: 'municipal', tipo, evalua: 'estado' };
  return { alcance: 'municipal', tipo, evalua: 'ninguno' };
}

/** Umbral vigente con su origen (propio · global · por omisión) para rotularlo junto al color. */
export function umbralConOrigen(umbrales, idIndicador, fecha = new Date().toISOString().slice(0, 10)) {
  const vigentes = (umbrales ?? []).filter((u) => String(u.vigente_desde) <= fecha && (!u.vigente_hasta || String(u.vigente_hasta) >= fecha));
  const propio = vigentes.find((u) => u.id_indicador === idIndicador);
  if (propio) return { verde_desde: Number(propio.verde_desde), amarillo_desde: Number(propio.amarillo_desde), origen: 'propio' };
  const global = vigentes.find((u) => u.id_indicador == null);
  if (global) return { verde_desde: Number(global.verde_desde), amarillo_desde: Number(global.amarillo_desde), origen: 'global' };
  return { ...UMBRAL_BASE, origen: 'por omisión' };
}

/**
 * Lo que le falta a un indicador para poder encender el semáforo (llaves estables; las etiquetas las pone la pantalla).
 * `sentido` y `meta` se reportan por separado: con meta numérica el color se calcula sin tendencia.
 */
export function queFalta(ind) {
  const falta = [];
  if (ind?.estatus_aprobado !== true) falta.push('aprobación');
  if (vacio(ind?.linea_base)) falta.push('línea base');
  if (vacio(ind?.valor_meta)) falta.push('meta numérica');
  if (vacio(ind?.tendencia)) falta.push('sentido');
  if (ind?.nivel_estatal !== true && tipoDeUnidad(ind?.unidad_medida) === 'sin_clasificar') falta.push('unidad');
  return falta;
}

export const ETIQUETA_FALTA = Object.freeze({
  aprobación: 'Sin aprobar',
  'línea base': 'Sin línea base',
  'meta numérica': 'Sin meta numérica',
  sentido: 'Sin sentido (sube o baja)',
  unidad: 'Sin unidad clasificable',
});

function fnEstado(ind, valor, periodo, umbral) {
  const k = fnSemaforo({
    valor, linea_base: ind.linea_base, valor_meta: ind.valor_meta, tendencia: ind.tendencia, umbral,
    anio: periodo?.anio, anio_linea_base: ind.anio_linea_base,
  });
  return DESDE_FN[k] ?? 'por definir';
}

/** Texto de una línea que explica el porqué del estado. */
export function redactarLectura(estado, ctx = {}) {
  const lb = numero(ctx.linea_base) !== null ? `${fmt(ctx.linea_base)}${ctx.anio_linea_base ? ` (${ctx.anio_linea_base})` : ''}` : '';
  const meta = numero(ctx.valor_meta) !== null ? fmt(ctx.valor_meta) : '';
  const av = ctx.avance;
  const u = ctx.umbral ?? UMBRAL_BASE;
  switch (estado) {
    case 'verde': return av > 100 ? `Meta superada (${Math.round(av)} %).` : `Avance de ${Math.round(av)} % hacia la meta (${meta}).`;
    case 'amarillo': return `Avance de ${Math.round(av)} %: entre ${u.amarillo_desde} % y menos de ${u.verde_desde} % de la meta (${meta}).`;
    case 'rojo': return av < 0 ? 'El valor se alejó de la meta.' : `Avance de ${Math.round(av)} %: menos de ${u.amarillo_desde} % de la meta (${meta}).`;
    case 'mejora': return `Sin meta numérica. Frente a la línea base (${lb}) el indicador mejoró.`;
    case 'estable': return `Sin meta numérica. Igual que la línea base (${lb}).`;
    case 'retrocede': return `Sin meta numérica. Frente a la línea base (${lb}) el indicador empeoró.`;
    case 'sin dirección': return 'El indicador aún no define si mejorar es subir o bajar: se muestra el cambio, no si es bueno o malo.';
    case 'línea base': return `Primera medición publicada (${ctx.anio}): fija la línea base. Aún no hay con qué comparar.`;
    case 'por definir': return ctx.sinUnidad ? 'Falta clasificar la unidad de medida: no se sabe si se lee por municipio o a nivel Estado.' : 'Falta la línea base con fuente: no se puede calcular el avance.';
    case 'sin datos': return 'No hay medición publicada para este periodo.';
    case 'en preparación': return 'Aún no está aprobado por el Titular: se completa y se revisa antes de calcular semáforo.';
    case 'incompleto': return `Faltan ${ctx.faltan} de ${ctx.total} municipios por publicar. No se colorea ni se completa una cifra parcial.`;
    case 'por municipio': return 'Este indicador es una razón: se evalúa por municipio (ver el mapa).';
    case 'a nivel estado': return `Se evalúa a nivel Estado: el color sale de la suma de los ${ctx.total ?? 13} municipios.`;
    default: return '';
  }
}

/** Último periodo (por fecha de inicio) de una lista de mediciones. */
function ultimoPeriodo(filas) {
  return filas.reduce((u, m) => (!u || String(m.periodo?.fecha_inicio) > String(u.fecha_inicio) ? m.periodo : u), null);
}

/** Valor de un territorio en un periodo: si hay varias mediciones del mismo periodo se promedian (y se avisa). */
function valorDeTerritorio(filas) {
  const vs = filas.map((m) => numero(m.valor)).filter((v) => v !== null);
  if (!vs.length) return null;
  return { valor: vs.reduce((a, b) => a + b, 0) / vs.length, repetidas: vs.length > 1 };
}

/**
 * Lectura de UN indicador a partir de sus mediciones publicadas.
 *   mediciones: filas de api.medicion_publica de ese indicador, con `periodo` y `id_unidad` (como las prepara tablero.js).
 *   opciones.municipios: unidades de nivel municipio (para contar el total y nombrar los que faltan).
 *   opciones.umbral: resultado de umbralConOrigen.
 */
export function lecturaIndicador(ind, mediciones = [], { umbral = { ...UMBRAL_BASE, origen: 'por omisión' }, municipios = [] } = {}) {
  const regla = reglaDeIndicador(ind);
  const aprobado = ind.estatus_aprobado === true;
  const sinLb = vacio(ind.linea_base);
  const propias = mediciones.filter((m) => m.id_indicador === ind.id && numero(m.valor) !== null);
  const deEstado = propias.filter((m) => String(m.id_unidad) === ID_UNIDAD_ESTADO);
  const deMunicipio = propias.filter((m) => esMunicipal(m.id_unidad));
  const nLocalidad = propias.length - deEstado.length - deMunicipio.length;
  const total = municipios.length || 13;
  const nombre = (id) => municipios.find((u) => u.id === id)?.nom_mun ?? id;
  const avisos = [];
  if (nLocalidad > 0) avisos.push(`${nLocalidad} medición(es) de localidad no cuentan para el semáforo (regla pendiente).`);

  const lectura = {
    id: ind.id, indicador: ind, regla, aprobado, falta: queFalta(ind), unidad: ind.unidad_medida ?? null, umbral,
    estado: 'sin datos', rotulo: '', colorea: false, valor: null, parcial: false, periodo: null, avance: null,
    n: 0, total, faltantes: [], aviso: '', texto: '', avisos, porMunicipio: new Map(), tieneMedicion: propias.length > 0,
  };
  const cerrar = (estado, extra = {}) => {
    Object.assign(lectura, extra);
    lectura.estado = estado;
    lectura.rotulo = rotuloDe(estado);
    lectura.colorea = ESTADOS[estado].colorea;
    lectura.texto = redactarLectura(estado, {
      avance: lectura.avance, valor_meta: ind.valor_meta, linea_base: ind.linea_base, anio_linea_base: ind.anio_linea_base,
      umbral, anio: lectura.periodo?.anio, faltan: lectura.faltantes.length, total, sinUnidad: regla.evalua === 'ninguno',
    });
    return lectura;
  };

  // —— Lectura por municipio (mapa): solo las razones se colorean; el último dato de cada municipio. ——
  if (regla.alcance === 'municipal') {
    const ultimo = new Map();
    for (const m of deMunicipio) {
      const id = String(m.id_unidad);
      const previo = ultimo.get(id);
      if (!previo || String(m.periodo?.fecha_inicio) > String(previo.periodo?.fecha_inicio)) ultimo.set(id, m);
    }
    for (const [id, m] of ultimo) {
      const mismas = deMunicipio.filter((x) => String(x.id_unidad) === id && x.id_periodo === m.id_periodo);
      const t = valorDeTerritorio(mismas);
      if (!t) continue;
      let estado;
      if (!aprobado) estado = 'en preparación';
      else if (regla.evalua === 'ninguno') estado = 'por definir';
      else if (regla.evalua === 'estado') estado = 'a nivel estado';
      else if (sinLb) estado = 'por definir';
      else estado = fnEstado(ind, t.valor, m.periodo, umbral);
      const avance = regla.evalua === 'municipio' && !sinLb ? avancePct({ valor: t.valor, linea_base: ind.linea_base, valor_meta: ind.valor_meta }) : null;
      const texto = redactarLectura(estado, {
        avance, valor_meta: ind.valor_meta, linea_base: ind.linea_base, anio_linea_base: ind.anio_linea_base, umbral, anio: m.periodo?.anio, total, sinUnidad: regla.evalua === 'ninguno',
      });
      lectura.porMunicipio.set(id, { id, valor: t.valor, periodo: m.periodo, estado, rotulo: rotuloDe(estado), colorea: ESTADOS[estado].colorea, avance, texto });
    }
  }

  // —— Lectura del corte principal (la tarjeta del Estado o del indicador estatal). ——
  if (!aprobado) {
    const corte = valorDeCorte(regla, deEstado, deMunicipio, total);
    return cerrar('en preparación', corte.datos);
  }
  if (sinLb) {
    const corte = valorDeCorte(regla, deEstado, deMunicipio, total);
    return cerrar('por definir', corte.datos);
  }
  if (regla.evalua === 'ninguno') return cerrar('por definir');

  const corte = valorDeCorte(regla, deEstado, deMunicipio, total);
  if (corte.datos.valor === null) return cerrar('sin datos', corte.datos);
  if (corte.incompleto) {
    const presentes = new Set(corte.presentes);
    const faltantes = municipios.filter((u) => !presentes.has(u.id)).map((u) => u.id);
    return cerrar('incompleto', { ...corte.datos, faltantes, aviso: `Suma parcial de ${corte.datos.n} de ${total} municipios · no se colorea. Faltan: ${faltantes.map(nombre).join(', ') || '—'}.` });
  }
  if (regla.evalua === 'municipio') {
    return cerrar('por municipio', { ...corte.datos, aviso: `Promedio simple de ${corte.datos.n} de ${total} municipios · sin semáforo. El color se lee por municipio.` });
  }
  const estado = fnEstado(ind, corte.datos.valor, corte.datos.periodo, umbral);
  const avance = avancePct({ valor: corte.datos.valor, linea_base: ind.linea_base, valor_meta: ind.valor_meta });
  const aviso = regla.alcance === 'estatal' ? 'Dato estatal · no se suma ni se promedia nada de los municipios.' : `Suma de los ${total} municipios publicados.`;
  return cerrar(estado, { ...corte.datos, avance, aviso });
}

/**
 * Valor del corte principal del indicador.
 *   estatal → unidad 04, último periodo · conteo → suma de los municipios del último periodo · razón → promedio simple de los municipios.
 * Devuelve { datos, incompleto, presentes }. Con el último periodo incompleto NO se regresa a uno anterior completo (no se inventa una lectura).
 */
function valorDeCorte(regla, deEstado, deMunicipio, total) {
  const vacioDatos = { valor: null, periodo: null, n: 0, parcial: false };
  if (regla.alcance === 'estatal') {
    const periodo = ultimoPeriodo(deEstado);
    if (!periodo) return { datos: vacioDatos, incompleto: false, presentes: [] };
    const t = valorDeTerritorio(deEstado.filter((m) => m.id_periodo === periodo.id));
    return { datos: { valor: t.valor, periodo, n: 1, parcial: false }, incompleto: false, presentes: [ID_UNIDAD_ESTADO] };
  }
  if (regla.evalua === 'ninguno') return { datos: vacioDatos, incompleto: false, presentes: [] };
  const periodo = ultimoPeriodo(deMunicipio);
  if (!periodo) return { datos: vacioDatos, incompleto: false, presentes: [] };
  const delPeriodo = deMunicipio.filter((m) => m.id_periodo === periodo.id);
  const porMun = new Map();
  for (const m of delPeriodo) {
    const id = String(m.id_unidad);
    if (!porMun.has(id)) porMun.set(id, []);
    porMun.get(id).push(m);
  }
  const valores = [...porMun.values()].map(valorDeTerritorio).filter(Boolean);
  const n = valores.length;
  const suma = valores.reduce((a, t) => a + t.valor, 0);
  if (regla.evalua === 'municipio') return { datos: { valor: suma / n, periodo, n, parcial: false }, incompleto: false, presentes: [...porMun.keys()] };
  return { datos: { valor: suma, periodo, n, parcial: n < total }, incompleto: n < total, presentes: [...porMun.keys()] };
}
