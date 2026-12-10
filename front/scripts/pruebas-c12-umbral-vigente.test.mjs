// Pruebas del umbral vigente en el detalle de la medición.
// Ejecutar: node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-c12-umbral-vigente.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fnSemaforo, umbralVigente, UMBRAL_BASE } from '../src/lib/sesim/semaforo.js';

const HOY = '2026-12-09';
const fila = (o) => ({ id_indicador: null, verde_desde: 90, amarillo_desde: 70, vigente_desde: '2026-01-01', vigente_hasta: null, ...o });
const ind = { linea_base: 0, valor_meta: 100, tendencia: 'Ascendente', anio_linea_base: 2024 };

test('sin filas de umbral (vista vacía o sin leer): 90/70', () => {
  assert.deepEqual(umbralVigente([], 'EE02', HOY), UMBRAL_BASE);
  assert.deepEqual(umbralVigente(undefined, 'EE02', HOY), UMBRAL_BASE);
});

test('el umbral del indicador gana al global; el global gana al 90/70', () => {
  const umbrales = [fila({ verde_desde: 95, amarillo_desde: 80 }), fila({ id_indicador: 'EE02', verde_desde: 85, amarillo_desde: 60 })];
  assert.equal(umbralVigente(umbrales, 'EE02', HOY).verde_desde, 85);
  assert.equal(umbralVigente(umbrales, 'EE04', HOY).verde_desde, 95);
});

test('solo cuenta el umbral vigente a la fecha (ni vencido ni futuro)', () => {
  const umbrales = [
    fila({ id_indicador: 'EE02', verde_desde: 50, amarillo_desde: 30, vigente_desde: '2025-01-01', vigente_hasta: '2025-12-31' }),
    fila({ id_indicador: 'EE02', verde_desde: 99, amarillo_desde: 98, vigente_desde: '2027-01-01' }),
    fila({ id_indicador: 'EE02', verde_desde: 80, amarillo_desde: 55, vigente_desde: '2026-01-01' }),
  ];
  assert.equal(umbralVigente(umbrales, 'EE02', HOY).verde_desde, 80);
});

test('el mismo valor cambia de color según el umbral que se aplique (por eso el detalle debe usar el vigente)', () => {
  const umbral = umbralVigente([fila({ id_indicador: 'EE02', verde_desde: 80, amarillo_desde: 60 })], 'EE02', HOY);
  const caso = (valor, u) => fnSemaforo({ ...ind, valor, anio: 2026, umbral: u });
  assert.equal(caso(85, UMBRAL_BASE), 'amarillo');  // con 90/70
  assert.equal(caso(85, umbral), 'verde');          // con 80/60
  assert.equal(caso(65, UMBRAL_BASE), 'rojo');
  assert.equal(caso(65, umbral), 'amarillo');
});

test('DetalleMedicion aplica el umbral vigente y su catálogo trae umbral_publico', () => {
  const lee = (ruta) => readFileSync(new URL(ruta, import.meta.url), 'utf8');
  const detalle = lee('../src/components/perfiles/comun/DetalleMedicion.jsx');
  assert.match(detalle, /import \{[^}]*umbralVigente[^}]*\} from '\.\.\/\.\.\/\.\.\/lib\/sesim\/semaforo'/);
  assert.match(detalle, /umbralVigente\(catalogo\.umbral_publico, m\.id_indicador\)/);
  const llamada = detalle.match(/fnSemaforo\(\{[^}]*\}\)/);
  assert.ok(llamada && /\bumbral\b/.test(llamada[0]), 'fnSemaforo del detalle no recibe el umbral');
  assert.match(lee('../src/components/perfiles/comun/useCatalogoOperativo.js'), /'umbral_publico'/);
});
