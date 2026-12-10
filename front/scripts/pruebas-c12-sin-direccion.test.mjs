// Pruebas de «sin dirección» (tendencia vacía; acuerdo de semaforización, decisión 13).
// Ejecutar: node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-c12-sin-direccion.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fnSemaforo, COLORES_SEMAFORO } from '../src/lib/sesim/semaforo.js';
import { resumenIndicador, valoresPorMunicipio } from '../src/lib/sesim/tablero.js';

const sinMeta = { linea_base: 50, valor_meta: null, anio_linea_base: 2024 };
const VACIAS = [undefined, null, '', 'Ninguna'];

test('sin meta numérica y sin tendencia → sin dirección, suba, baje o se quede igual', () => {
  for (const tendencia of VACIAS) {
    for (const valor of [60, 40, 50]) {
      assert.equal(fnSemaforo({ ...sinMeta, valor, anio: 2025, tendencia }), 'sin dirección', `tendencia=${JSON.stringify(tendencia)} valor=${valor}`);
    }
  }
});

test('meta igual a la línea base cuenta como sin meta: sin tendencia → sin dirección', () => {
  assert.equal(fnSemaforo({ ...sinMeta, valor_meta: 50, valor: 60, anio: 2025 }), 'sin dirección');
  assert.equal(fnSemaforo({ ...sinMeta, valor_meta: '', valor: 60, anio: 2025 }), 'sin dirección');
});

test('con tendencia, mejora / estable / retrocede siguen igual', () => {
  assert.equal(fnSemaforo({ ...sinMeta, tendencia: 'Ascendente', valor: 60, anio: 2025 }), 'mejora');
  assert.equal(fnSemaforo({ ...sinMeta, tendencia: 'Ascendente', valor: 40, anio: 2025 }), 'retrocede');
  assert.equal(fnSemaforo({ ...sinMeta, tendencia: 'Ascendente', valor: 50, anio: 2025 }), 'estable');
  assert.equal(fnSemaforo({ ...sinMeta, tendencia: 'Descendente', valor: 40, anio: 2025 }), 'mejora');
  assert.equal(fnSemaforo({ ...sinMeta, tendencia: 'Descendente', valor: 60, anio: 2025 }), 'retrocede');
  assert.equal(fnSemaforo({ ...sinMeta, tendencia: 'Descendente', valor: 50, anio: 2025 }), 'estable');
});

test('con meta numérica el color no depende de la tendencia (la fórmula ya trae la dirección)', () => {
  const asc = { linea_base: 10, valor_meta: 20, anio_linea_base: 2024 };   // sube de 10 a 20
  const desc = { linea_base: 20, valor_meta: 10, anio_linea_base: 2024 };  // baja de 20 a 10
  for (const tendencia of [...VACIAS, 'Ascendente', 'Descendente']) {
    assert.equal(fnSemaforo({ ...asc, valor: 19, anio: 2025, tendencia }), 'verde', `asc ${tendencia}`);   // 90 %
    assert.equal(fnSemaforo({ ...asc, valor: 17, anio: 2025, tendencia }), 'amarillo', `asc ${tendencia}`); // 70 %
    assert.equal(fnSemaforo({ ...asc, valor: 12, anio: 2025, tendencia }), 'rojo', `asc ${tendencia}`);
    assert.equal(fnSemaforo({ ...desc, valor: 11, anio: 2025, tendencia }), 'verde', `desc ${tendencia}`);
    assert.equal(fnSemaforo({ ...desc, valor: 13, anio: 2025, tendencia }), 'amarillo', `desc ${tendencia}`);
    assert.equal(fnSemaforo({ ...desc, valor: 18, anio: 2025, tendencia }), 'rojo', `desc ${tendencia}`);
  }
});

test('sin dato, sin línea base y línea base establecida tienen prioridad sobre sin dirección', () => {
  assert.equal(fnSemaforo({ ...sinMeta, valor: null, anio: 2025 }), 'sin dato');
  assert.equal(fnSemaforo({ ...sinMeta, linea_base: null, valor: 60, anio: 2025 }), 'sin línea base');
  assert.equal(fnSemaforo({ ...sinMeta, valor: 50, anio: 2024 }), 'línea base establecida');
});

test('toda salida posible tiene color', () => {
  const salidas = new Set();
  const casos = [
    { valor: null }, { valor: 5, linea_base: null }, { valor: 50, anio: 2024 },
    { valor: 60, tendencia: 'Ascendente' }, { valor: 40, tendencia: 'Ascendente' }, { valor: 50, tendencia: 'Ascendente' },
    { valor: 60 }, { valor: 19, valor_meta: 20, linea_base: 10 }, { valor: 17, valor_meta: 20, linea_base: 10 }, { valor: 12, valor_meta: 20, linea_base: 10 },
  ];
  for (const c of casos) salidas.add(fnSemaforo({ ...sinMeta, anio: 2025, ...c }));
  for (const s of ['sin dato', 'sin línea base', 'línea base establecida', 'mejora', 'retrocede', 'estable', 'sin dirección', 'verde', 'amarillo', 'rojo']) {
    assert.ok(salidas.has(s), `el caso de prueba no produjo «${s}»`);
  }
  for (const s of salidas) assert.match(COLORES_SEMAFORO[s] ?? '', /^#[0-9A-F]{6}$/i, `sin color para «${s}»`);
});

test('las listas de estados de las pantallas incluyen «sin dirección» (si no, se pierde en leyendas y conteos)', () => {
  const lee = (ruta) => readFileSync(new URL(ruta, import.meta.url), 'utf8');
  const listas = [
    ['../src/components/tablero/MapCanvas.jsx', /const ESTADOS_LEYENDA = \[[^\]]*\]/],
    ['../src/components/tablero/ResumenEjecutivo.jsx', /const ORDEN_SEMAFORO = \[[^\]]*\]/],
    ['../src/components/perfiles/administradora/TableroTerritorial.jsx', /const ORDEN = \[[^\]]*\]/],
  ];
  for (const [ruta, re] of listas) {
    const m = lee(ruta).match(re);
    assert.ok(m, `no se encontró la lista en ${ruta}`);
    assert.ok(m[0].includes("'sin dirección'"), `falta «sin dirección» en ${ruta}`);
  }
  assert.match(lee('../src/components/perfiles/administradora/TableroTerritorial.jsx'), /'sin dirección': 'Sin dirección'/);
});

test('resumenIndicador: indicador sin tendencia → sin dirección, sin juicio de favorable', () => {
  const ind = { id: 'G03', tendencia: null, linea_base: 50, valor_meta: null, anio_linea_base: 2024 };
  const serie = [
    { periodo: { anio: 2025, fecha_inicio: '2025-01-01' }, valor: 55 },
    { periodo: { anio: 2026, fecha_inicio: '2026-01-01' }, valor: 62 },
  ];
  const r = resumenIndicador(ind, serie, { verde_desde: 90, amarillo_desde: 70 });
  assert.equal(r.semaforo, 'sin dirección');
  assert.equal(r.favorable, null);
});

test('valoresPorMunicipio: cada municipio de un indicador sin tendencia sale sin dirección', () => {
  const ind = { id: 'G03', tendencia: '', linea_base: 50, valor_meta: null, anio_linea_base: 2024 };
  const med = (id, valor) => ({ id_indicador: 'G03', id_unidad: id, id_municipio: id, valor, periodo: { anio: 2026, fecha_inicio: '2026-01-01' } });
  const r = valoresPorMunicipio('G03', [med('04001', 70), med('04002', 30)], ind, { verde_desde: 90, amarillo_desde: 70 });
  assert.deepEqual([...r.values()].map((d) => d.semaforo), ['sin dirección', 'sin dirección']);
});
