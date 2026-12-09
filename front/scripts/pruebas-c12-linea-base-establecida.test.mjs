// Pruebas del estado «línea base establecida». Ejecutar: node --test scripts/pruebas-c12-linea-base-establecida.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { fnSemaforo, COLORES_SEMAFORO } from '../src/lib/sesim/semaforo.js';
import { valoresPorMunicipio, filasTabla } from '../src/lib/sesim/tablero.js';

const base = { linea_base: 100, valor_meta: 200, tendencia: 'Ascendente', anio_linea_base: 2024 };

test('misma cifra y mismo año que la línea base → línea base establecida', () => {
  assert.equal(fnSemaforo({ ...base, valor: 100, anio: 2024 }), 'línea base establecida');
  assert.equal(fnSemaforo({ ...base, valor: '100', anio: '2024' }), 'línea base establecida');
  assert.equal(fnSemaforo({ ...base, valor: 100, anio: 2024, valor_meta: null }), 'línea base establecida');
});

test('otro año, otro valor o falta de año: se calcula como antes', () => {
  assert.equal(fnSemaforo({ ...base, valor: 100, anio: 2025 }), 'rojo');            // avance 0 %
  assert.equal(fnSemaforo({ ...base, valor: 100 }), 'rojo');                         // sin anio: compatibilidad
  assert.equal(fnSemaforo({ ...base, valor: 100, anio: 2024, anio_linea_base: null }), 'rojo');
  assert.equal(fnSemaforo({ ...base, valor: 190, anio: 2024 }), 'verde');            // avance 90 %
  assert.equal(fnSemaforo({ ...base, valor: 170, anio: 2024 }), 'amarillo');         // 70 %
  assert.equal(fnSemaforo({ ...base, valor: 120, anio: 2024 }), 'rojo');             // 20 %
});

test('sin meta numérica: mejora / estable / retrocede no cambian fuera del año base', () => {
  const b = { linea_base: 50, valor_meta: null, tendencia: 'Ascendente', anio_linea_base: 2024 };
  assert.equal(fnSemaforo({ ...b, valor: 60, anio: 2025 }), 'mejora');
  assert.equal(fnSemaforo({ ...b, valor: 40, anio: 2025 }), 'retrocede');
  assert.equal(fnSemaforo({ ...b, valor: 50, anio: 2025 }), 'estable');
  assert.equal(fnSemaforo({ ...b, valor: 50, anio: 2024 }), 'línea base establecida');
  assert.equal(fnSemaforo({ ...b, valor: 40, anio: 2024, tendencia: 'Descendente' }), 'mejora'); // mismo año, otro valor
});

test('«sin dato» y «sin línea base» tienen prioridad', () => {
  assert.equal(fnSemaforo({ ...base, valor: null, anio: 2024 }), 'sin dato');
  assert.equal(fnSemaforo({ ...base, valor: 100, anio: 2024, linea_base: null }), 'sin línea base');
  assert.equal(fnSemaforo({ ...base, valor: 100, anio: 2024, linea_base: '' }), 'sin línea base');
});

test('el color existe', () => {
  assert.match(COLORES_SEMAFORO['línea base establecida'], /^#[0-9A-F]{6}$/i);
});

const periodo = (anio) => ({ anio, etiqueta: String(anio), fecha_inicio: `${anio}-01-01`, fecha_fin: `${anio}-12-31` });
const ind = { id: 'I1', nombre: 'Ind', linea_base: 100, anio_linea_base: 2024, valor_meta: 200, tendencia: 'Ascendente' };

test('tablero.js entrega anio y anio_linea_base al semáforo (mapa y tabla)', () => {
  const mediciones = [
    { id: 1, id_indicador: 'I1', id_unidad: '04002', id_municipio: '04002', periodo: periodo(2024), valor: 100 },
    { id: 2, id_indicador: 'I1', id_unidad: '04003', id_municipio: '04003', periodo: periodo(2025), valor: 100 },
  ];
  const mapa = valoresPorMunicipio('I1', mediciones, ind);
  assert.equal(mapa.get('04002').semaforo, 'línea base establecida');
  assert.equal(mapa.get('04003').semaforo, 'rojo');
  const cat = { indicadorPorId: new Map([['I1', ind]]), unidades: new Map(), umbrales: [] };
  const filas = filasTabla(cat, mediciones);
  assert.deepEqual(filas.map((f) => [f.id_unidad, f.semaforo]), [['04002', 'línea base establecida'], ['04003', 'rojo']]);
});
