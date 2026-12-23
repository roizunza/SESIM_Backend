// S1 · Motor único de lectura del semáforo: regla territorial, estados y modelo de «Seguimiento».
// Ejecutar (desde front/):  node --test scripts/pruebas-s1-lectura-semaforo.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UNIDADES_RAZON, UNIDADES_CONTEO, ESTADOS, ORDEN_ESTADOS, tipoDeUnidad, reglaDeIndicador, umbralConOrigen, queFalta,
  lecturaIndicador, redactarLectura, rotuloDe,
} from '../src/lib/sesim/lecturaSemaforo.js';
import { modeloSeguimiento, filtrarLista, lecturasDeFilas } from '../src/lib/sesim/seguimiento.js';
import { prepararCatalogo } from '../src/lib/sesim/tablero.js';
import { fnSemaforo } from '../src/lib/sesim/semaforo.js';
import { UNIDADES_MEDIDA } from '../src/components/perfiles/administradora/reglasFichaIndicador.js';

// ———— Datos de prueba (inventados para probar la lógica; no son datos del SESIM) ————
const MUNIS = Array.from({ length: 13 }, (_, i) => ({ id: `04${String(i + 1).padStart(3, '0')}`, nivel: 'municipio', nom_mun: `Municipio ${i + 1}` }));
const ID_MUN = MUNIS.map((m) => m.id);
const P25 = { id: 1, anio: 2025, etiqueta: '2025', fecha_inicio: '2025-01-01', fecha_fin: '2025-12-31' };
const P26 = { id: 2, anio: 2026, etiqueta: '2026', fecha_inicio: '2026-01-01', fecha_fin: '2026-12-31' };
let seq = 0;
const med = (id_indicador, id_unidad, valor, periodo = P26) => ({ id: ++seq, id_indicador, id_unidad, id_periodo: periodo.id, periodo, valor, id_municipio: String(id_unidad).slice(0, 5) });
const ind = (id, extra = {}) => ({
  id, nombre: `Indicador ${id}`, estatus_aprobado: true, activo: true, unidad_medida: 'porcentaje', nivel_estatal: false,
  linea_base: 42.8, anio_linea_base: 2021, valor_meta: 60, tendencia: 'Ascendente', ...extra,
});
const lee = (i, ms, op = {}) => lecturaIndicador(i, ms, { municipios: MUNIS, ...op });

test('unidades · las 18 unidades de la migración 255 (menos «otra») caen en una sola lista; «otra» y vacía no se clasifican', () => {
  const todas = UNIDADES_MEDIDA.filter((u) => u !== 'otra');
  assert.equal(todas.length, 18);
  assert.equal(UNIDADES_RAZON.length + UNIDADES_CONTEO.length, 18);
  for (const u of todas) assert.ok(UNIDADES_RAZON.includes(u) !== UNIDADES_CONTEO.includes(u), `${u} en exactamente una lista`);
  assert.deepEqual(todas.filter((u) => tipoDeUnidad(u) === 'razon').sort(), [...UNIDADES_RAZON].sort());
  assert.deepEqual(todas.filter((u) => tipoDeUnidad(u) === 'conteo').sort(), [...UNIDADES_CONTEO].sort());
  for (const u of ['otra', null, undefined, '', 'metros']) assert.equal(tipoDeUnidad(u), 'sin_clasificar', String(u));
});

test('regla · razón se evalúa por municipio, conteo a nivel Estado, estatal en la unidad 04, sin clasificar en ninguna parte', () => {
  assert.deepEqual(reglaDeIndicador(ind('a', { unidad_medida: 'tasa' })), { alcance: 'municipal', tipo: 'razon', evalua: 'municipio' });
  assert.deepEqual(reglaDeIndicador(ind('b', { unidad_medida: 'personas' })), { alcance: 'municipal', tipo: 'conteo', evalua: 'estado' });
  assert.deepEqual(reglaDeIndicador(ind('c', { unidad_medida: 'instrumentos', nivel_estatal: true })), { alcance: 'estatal', tipo: 'conteo', evalua: 'estado' });
  assert.deepEqual(reglaDeIndicador(ind('d', { unidad_medida: 'porcentaje', nivel_estatal: true })), { alcance: 'estatal', tipo: 'razon', evalua: 'estado' });
  assert.equal(reglaDeIndicador(ind('e', { unidad_medida: 'otra' })).evalua, 'ninguno');
  assert.equal(reglaDeIndicador(ind('f', { unidad_medida: null })).evalua, 'ninguno');
});

test('razón municipal · cada municipio con su color; la tarjeta del Estado es el promedio simple, rotulada y SIN color', () => {
  const i = ind('Ee02');
  const valores = [59, 56, 48, 59, 59, 59, 59, 59, 59, 59, 59, 59, 59];
  const l = lee(i, ID_MUN.map((id, k) => med('Ee02', id, valores[k])));
  assert.equal(l.estado, 'por municipio');
  assert.equal(l.colorea, false);
  assert.equal(l.n, 13);
  assert.ok(Math.abs(l.valor - valores.reduce((a, b) => a + b, 0) / 13) < 1e-9);
  assert.match(l.aviso, /Promedio simple de 13 de 13 municipios · sin semáforo/);
  const est = (k) => l.porMunicipio.get(ID_MUN[k]);
  assert.deepEqual([est(0), est(1), est(2)].map((v) => v.estado), ['verde', 'amarillo', 'rojo'], '59→94 %, 56→77 %, 48→30 %');
  assert.deepEqual([est(0), est(1), est(2)].map((v) => v.colorea), [true, true, true]);
  assert.equal(est(0).rotulo, 'En meta');
  assert.equal(l.porMunicipio.size, 13);
});

test('conteo municipal · color solo a nivel Estado sobre la SUMA de los 13 (el caso Ee07: con promedio saldría Rezago, con suma En meta)', () => {
  const i = ind('Ee07', { unidad_medida: 'personas', linea_base: 452159, anio_linea_base: 2024, valor_meta: 542590.8 });
  const reparto = [210000, 0, 0, 0, 305000, 0, 0, 0, 0, 0, 83000, 0, 0]; // suma 598000
  const l = lee(i, ID_MUN.map((id, k) => med('Ee07', id, reparto[k])));
  assert.equal(l.valor, 598000);
  assert.equal(l.estado, 'verde');
  assert.equal(l.colorea, true);
  assert.ok(Math.abs(l.avance - 161.2) < 0.1, `avance ${l.avance}`);
  assert.match(l.texto, /Meta superada/);
  // Regresión del hallazgo H2: el promedio simple (lo que hace hoy el front) daba otra cosa.
  const promedio = 598000 / 13;
  assert.equal(fnSemaforo({ valor: promedio, linea_base: 452159, valor_meta: 542590.8, tendencia: 'Ascendente', anio: 2026, anio_linea_base: 2024 }), 'rojo');
  // En un municipio el conteo se ve sin color.
  const m0 = l.porMunicipio.get(ID_MUN[0]);
  assert.equal(m0.estado, 'a nivel estado');
  assert.equal(m0.colorea, false);
});

test('conteo municipal · si falta algún municipio del último periodo: «Incompleto», sin color, con la lista de los que faltan (no se regresa a un periodo anterior)', () => {
  const i = ind('Ee07', { unidad_medida: 'personas', linea_base: 452159, anio_linea_base: 2024, valor_meta: 542590.8 });
  const completo25 = ID_MUN.map((id) => med('Ee07', id, 40000, P25));
  const incompleto26 = ID_MUN.slice(0, 11).map((id) => med('Ee07', id, 50000, P26));
  const l = lee(i, [...completo25, ...incompleto26]);
  assert.equal(l.estado, 'incompleto');
  assert.equal(l.colorea, false);
  assert.equal(l.parcial, true);
  assert.equal(l.n, 11);
  assert.equal(l.periodo.id, P26.id, 'sigue en el último periodo, no se inventa una lectura con 2025');
  assert.deepEqual(l.faltantes, [ID_MUN[11], ID_MUN[12]]);
  assert.match(l.aviso, /Suma parcial de 11 de 13 municipios/);
  assert.match(l.aviso, /Municipio 12, Municipio 13/);
  assert.match(l.texto, /Faltan 2 de 13 municipios/);
});

test('estatal · el valor de la unidad 04 contra su propia meta; nada de los municipios se suma ni se promedia', () => {
  const i = ind('Ee10', { unidad_medida: 'instrumentos', nivel_estatal: true, linea_base: 0, anio_linea_base: 2024, valor_meta: 4 });
  const ms = [med('Ee10', '04', 3), ...ID_MUN.map((id) => med('Ee10', id, 999))];
  const l = lee(i, ms);
  assert.equal(l.valor, 3);
  assert.equal(l.estado, 'amarillo', '75 % de avance');
  assert.equal(l.n, 1);
  assert.match(l.aviso, /Dato estatal/);
  assert.equal(l.porMunicipio.size, 0, 'los estatales no pintan municipios');
});

test('no aprobado → «En preparación» aunque tenga datos y meta; el valor se muestra pero no hay color', () => {
  const i = ind('X', { estatus_aprobado: false });
  const l = lee(i, ID_MUN.map((id) => med('X', id, 59)));
  assert.equal(l.estado, 'en preparación');
  assert.equal(l.colorea, false);
  assert.equal(l.valor, 59);
  assert.deepEqual([...l.porMunicipio.values()].map((v) => v.estado), Array(13).fill('en preparación'));
  assert.ok(l.falta.includes('aprobación'));
  const sinDatos = lee(i, []);
  assert.equal(sinDatos.estado, 'en preparación');
  assert.equal(sinDatos.tieneMedicion, false);
});

test('aprobado sin línea base → «Por definir»; con línea base y sin mediciones → «Sin datos»', () => {
  const sinLb = lee(ind('A', { linea_base: null, anio_linea_base: null }), ID_MUN.map((id) => med('A', id, 50)));
  assert.equal(sinLb.estado, 'por definir');
  assert.ok(sinLb.falta.includes('línea base'));
  assert.deepEqual([...sinLb.porMunicipio.values()].map((v) => v.estado), Array(13).fill('por definir'));
  const sinDatos = lee(ind('B'), []);
  assert.equal(sinDatos.estado, 'sin datos');
  assert.equal(sinDatos.colorea, false);
});

test('sin meta numérica: compara con la línea base según la tendencia, sin color de semáforo; sin tendencia → «Sin dirección»', () => {
  const base = { valor_meta: null, linea_base: 347, anio_linea_base: 2020, unidad_medida: 'tasa', tendencia: 'Descendente' };
  const por = (v, extra = {}) => lee(ind('Ee24', { ...base, ...extra }), ID_MUN.map((id) => med('Ee24', id, v)));
  // la tarjeta del Estado de una razón es «por municipio»; la lectura comparativa está en cada municipio
  const est = (v, extra) => por(v, extra).porMunicipio.get(ID_MUN[0]).estado;
  assert.equal(est(330), 'mejora');
  assert.equal(est(347), 'estable');
  assert.equal(est(361), 'retrocede');
  assert.equal(est(361, { tendencia: null }), 'sin dirección');
  for (const k of ['mejora', 'estable', 'retrocede', 'sin dirección']) assert.equal(ESTADOS[k].colorea, false, `${k} no es color de semáforo`);
  assert.equal(por(330).colorea, false);
});

test('estatal sin meta: la lectura comparativa va en la tarjeta; la medición que es la propia línea base → «Línea base»', () => {
  const e = ind('E1', { unidad_medida: 'instrumentos', nivel_estatal: true, valor_meta: null, linea_base: 2, anio_linea_base: 2025, tendencia: 'Ascendente' });
  assert.equal(lee(e, [med('E1', '04', 3, P26)]).estado, 'mejora');
  assert.equal(lee(e, [med('E1', '04', 2, P25)]).estado, 'línea base');
});

test('unidad «otra» o vacía nunca colorea y lo dice', () => {
  for (const u of ['otra', null]) {
    const l = lee(ind('U', { unidad_medida: u }), ID_MUN.map((id) => med('U', id, 59)));
    assert.equal(l.estado, 'por definir', String(u));
    assert.equal(l.colorea, false);
    assert.match(l.texto, /unidad de medida/);
    assert.ok(l.falta.includes('unidad'));
  }
});

test('umbral · propio, global o «por omisión», respetando vigencia; cambia el color', () => {
  const filas = [
    { id_indicador: null, verde_desde: 85, amarillo_desde: 60, vigente_desde: '2026-01-01', vigente_hasta: null },
    { id_indicador: 'Ee02', verde_desde: 95, amarillo_desde: 80, vigente_desde: '2026-01-01', vigente_hasta: null },
    { id_indicador: 'Viejo', verde_desde: 50, amarillo_desde: 40, vigente_desde: '2020-01-01', vigente_hasta: '2021-01-01' },
  ];
  assert.deepEqual(umbralConOrigen(filas, 'Ee02', '2026-12-12'), { verde_desde: 95, amarillo_desde: 80, origen: 'propio' });
  assert.deepEqual(umbralConOrigen(filas, 'Otro', '2026-12-12'), { verde_desde: 85, amarillo_desde: 60, origen: 'global' });
  assert.equal(umbralConOrigen(filas, 'Viejo', '2026-12-12').origen, 'global', 'el vencido no cuenta');
  assert.deepEqual(umbralConOrigen([], 'Ee02', '2026-12-12'), { verde_desde: 90, amarillo_desde: 70, origen: 'por omisión' });
  assert.deepEqual(umbralConOrigen(null, 'Ee02', '2026-12-12'), { verde_desde: 90, amarillo_desde: 70, origen: 'por omisión' });
  // 56 de 60 con línea base 42.8: avance 76.7 %. Con 90/70 es Atención; con 95/80 es Rezago.
  const m = ID_MUN.map((id) => med('Ee02', id, 56));
  assert.equal(lee(ind('Ee02'), m, { umbral: umbralConOrigen([], 'Ee02') }).porMunicipio.get(ID_MUN[0]).estado, 'amarillo');
  assert.equal(lee(ind('Ee02'), m, { umbral: umbralConOrigen(filas, 'Ee02', '2026-12-12') }).porMunicipio.get(ID_MUN[0]).estado, 'rojo');
});

test('las mediciones de localidad no cuentan para el semáforo y se avisa; varias mediciones del mismo periodo se promedian', () => {
  const i = ind('L', { unidad_medida: 'personas', valor_meta: 100, linea_base: 10 });
  const l = lee(i, [...ID_MUN.map((id) => med('L', id, 5)), med('L', '040010001', 9999), med('L', '040010002', 9999)]);
  assert.equal(l.valor, 65, 'solo los 13 municipios');
  assert.match(l.avisos[0], /2 medición\(es\) de localidad/);
  const r = lee(ind('R'), [med('R', ID_MUN[0], 50), med('R', ID_MUN[0], 60)]);
  assert.equal(r.porMunicipio.get(ID_MUN[0]).valor, 55);
});

test('rótulos: los decididos (En meta · Atención · Rezago · Por definir) y todos los estados tienen ícono, familia y orden', () => {
  assert.deepEqual(['verde', 'amarillo', 'rojo', 'por definir', 'en preparación'].map(rotuloDe), ['En meta', 'Atención', 'Rezago', 'Por definir', 'En preparación']);
  for (const k of Object.keys(ESTADOS)) { assert.ok(ESTADOS[k].icono && ESTADOS[k].familia && ESTADOS[k].rotulo, k); assert.ok(ORDEN_ESTADOS.includes(k), `${k} en el orden`); }
  assert.deepEqual(Object.keys(ESTADOS).filter((k) => ESTADOS[k].colorea), ['verde', 'amarillo', 'rojo']);
  assert.equal(redactarLectura('rojo', { avance: -20, valor_meta: 60 }), 'El valor se alejó de la meta.');
  assert.match(redactarLectura('amarillo', { avance: 80, valor_meta: 60, umbral: { verde_desde: 90, amarillo_desde: 70 } }), /entre 70 % y menos de 90 %/);
});

test('queFalta · las cinco cosas que apagan el semáforo; el estatal no necesita unidad', () => {
  assert.deepEqual(queFalta({ estatus_aprobado: false, linea_base: null, valor_meta: null, tendencia: null, unidad_medida: null }), ['aprobación', 'línea base', 'meta numérica', 'sentido', 'unidad']);
  assert.deepEqual(queFalta({ estatus_aprobado: true, linea_base: 0, valor_meta: 0, tendencia: 'Ascendente', unidad_medida: 'tasa' }), [], 'el cero es un valor');
  assert.ok(!queFalta({ nivel_estatal: true, unidad_medida: null, estatus_aprobado: true, linea_base: 1, valor_meta: 2, tendencia: 'Ascendente' }).includes('unidad'));
});

// ———— Modelo del Resumen (el que comparten el cajón y la página ampliada) ————
function catalogoDePrueba() {
  const indicadores = [
    ind('Ee02', { id_eje: 1 }),                                                                                       // razón con meta, aprobado
    ind('Ee07', { id_eje: 1, unidad_medida: 'personas', linea_base: 452159, anio_linea_base: 2024, valor_meta: 542590.8 }), // conteo
    ind('Ee10', { id_eje: 2, unidad_medida: 'instrumentos', nivel_estatal: true, linea_base: null, anio_linea_base: null, valor_meta: null }), // estatal por definir
    ind('Im05', { id_eje: 3, estatus_aprobado: false, tendencia: null, valor_meta: null, linea_base: null, unidad_medida: 'tasa' }), // en preparación, sin sentido
    ind('Im06', { id_eje: 3, estatus_aprobado: false, unidad_medida: null }),
  ];
  const medicion_publica = [
    ...ID_MUN.map((id, k) => ({ id: 100 + k, id_indicador: 'Ee02', id_unidad: id, id_periodo: 2, valor: k < 4 ? 59 : 44, vigente: true })),
    ...ID_MUN.map((id, k) => ({ id: 200 + k, id_indicador: 'Ee07', id_unidad: id, id_periodo: 2, valor: k === 0 ? 600000 : 0 })),
    { id: 300, id_indicador: 'Ee10', id_unidad: '04', id_periodo: 2, valor: 2 },
    { id: 301, id_indicador: 'Ee02', id_unidad: '04', id_periodo: 2, valor: 1 }, // una unidad 04 NO es un municipio
  ];
  return prepararCatalogo({
    periodo: [P25, P26],
    unidad_territorial: [{ id: '04', nivel: 'estado', nom_mun: 'Estado de Campeche' }, ...MUNIS],
    eje_tematico: [1, 2, 3].map((n) => ({ id: n, numero_eje: n, nombre: `Eje ${n}` })),
    fuente_informacion: [],
    indicador_eje: [{ id_indicador: 'Ee02', id_eje: 1 }, { id_indicador: 'Ee02', id_eje: 2 }, { id_indicador: 'Ee07', id_eje: 1 }],
    indicador: indicadores,
    medicion_publica,
    umbral_publico: [],
  }, null);
}

test('modelo · distribución, embudo, cobertura (la unidad 04 no cuenta como municipio) y «n de m»', () => {
  const m = modeloSeguimiento(catalogoDePrueba(), { fecha: '2026-12-12' });
  assert.equal(m.total, 5);
  const dist = Object.fromEntries(m.distribucion.map((d) => [d.estado, d.n]));
  assert.deepEqual(dist, { verde: 1, 'por municipio': 1, 'por definir': 1, 'en preparación': 2 });
  assert.equal(m.lecturas.get('Ee07').estado, 'verde', '600000 de suma contra meta 542590.8');
  assert.equal(m.cobertura.municipios, 13);
  assert.equal(m.cobertura.totalMunicipios, 13);
  assert.deepEqual(m.enMeta, { n: 1, de: 2 }, 'listos para color: Ee02 y Ee07');
  const e = Object.fromEntries(m.embudo.map((x) => [x.clave, x.n]));
  assert.deepEqual(e, { catalogo: 5, unidad: 4, sentido: 4, aprobados: 3, lb: 3, meta: 3, listos: 2, medicion: 3, color: 1 });
  const f = Object.fromEntries(m.falta.map((x) => [x.clave, x.n]));
  assert.deepEqual(f, { aprobación: 2, 'línea base': 2, 'meta numérica': 2, sentido: 1, unidad: 1 });
  assert.equal(m.municipales.total, 13);
  assert.equal(m.municipales.porEstado.get('verde'), 4);
  assert.equal(m.municipales.porEstado.get('rojo'), 9);
});

test('modelo · por eje respeta que un indicador esté en varios ejes; la lista se filtra por eje, estado y texto', () => {
  const cat = catalogoDePrueba();
  const m = modeloSeguimiento(cat, { fecha: '2026-12-12' });
  const eje = (n) => m.ejes.find((x) => x.eje.numero_eje === n);
  assert.equal(eje(1).total, 2); assert.equal(eje(2).total, 2); assert.equal(eje(3).total, 2);
  assert.equal(eje(1).conColor, 1); assert.equal(eje(1).enMeta, 1);
  assert.deepEqual(filtrarLista(m.lista, { eje: '1', cat }).map((l) => l.id), ['Ee02', 'Ee07']);
  assert.deepEqual(filtrarLista(m.lista, { estado: 'color', cat }).map((l) => l.id), ['Ee07']);
  assert.deepEqual(filtrarLista(m.lista, { estado: 'en preparación', cat }).map((l) => l.id), ['Im05', 'Im06']);
  assert.deepEqual(filtrarLista(m.lista, { texto: 'ee10', cat }).map((l) => l.id), ['Ee10']);
  assert.deepEqual(filtrarLista(m.lista, { estado: 'falta', cat }).map((l) => l.id), ['Ee10', 'Im05', 'Im06']);
});

test('modelo · primer día: sin mediciones nada tiene color y el resumen lo dice con números', () => {
  const cat = prepararCatalogo({
    periodo: [], unidad_territorial: MUNIS, eje_tematico: [{ id: 1, numero_eje: 1, nombre: 'Eje 1' }], fuente_informacion: [], indicador_eje: [],
    indicador: [ind('Im29', { id_eje: 1, linea_base: null, valor_meta: null }), ind('Im30', { id_eje: 1, linea_base: null, valor_meta: null }), ind('G03', { id_eje: 1, estatus_aprobado: false, tendencia: null })],
    medicion_publica: [], umbral_publico: [],
  }, null);
  const m = modeloSeguimiento(cat);
  assert.equal(m.sinMediciones, true);
  assert.deepEqual(m.distribucion.map((d) => [d.estado, d.n]), [['por definir', 2], ['en preparación', 1]]);
  assert.deepEqual(m.enMeta, { n: 0, de: 0 });
  assert.equal(m.cobertura.municipios, 0);
  assert.equal(m.embudo.find((x) => x.clave === 'color').n, 0);
  assert.equal(m.ultimoPeriodo, null);
});

test('filas de tabla/CSV · cada fila lleva la lectura del mismo motor, evaluada en el periodo de la fila', () => {
  const cat = catalogoDePrueba();
  const filas = lecturasDeFilas(cat, cat.mediciones, { fecha: '2026-12-12' });
  assert.equal(filas.size, cat.mediciones.length, 'una lectura por medición');
  const de = (id) => filas.get(id);
  // Razón municipal: 59 de meta 60 con línea base 42.8 → En meta; 44 → Rezago (mismos rótulos que el mapa)
  assert.equal(de(100).rotulo, 'En meta');
  assert.equal(de(100).unidad, 'porcentaje');
  assert.equal(de(100).colorea, true);
  assert.equal(de(110).rotulo, 'Rezago');
  // Conteo en un municipio: no se colorea por municipio → «A nivel Estado»
  assert.equal(de(200).rotulo, 'A nivel Estado');
  assert.equal(de(200).colorea, false);
  // Estatal en la unidad 04: se lee en el Estado, sin línea base → Por definir
  assert.equal(de(300).rotulo, 'Por definir');
  // La lectura de la tabla es la misma que la del modelo (una sola regla)
  const m = modeloSeguimiento(cat, { fecha: '2026-12-12' });
  assert.equal(de(100).rotulo, m.lecturas.get('Ee02').porMunicipio.get('04001').rotulo);
});
