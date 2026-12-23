// Bloque V4-1 · Validaciones por unidad: reglas puras de captura.
// Ejecutar (desde front/):  node --test scripts/pruebas-v4-validaciones-unidad.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { UNIDADES_MEDIDA } from '../src/components/perfiles/administradora/reglasFichaIndicador.js';
import { REGLAS_UNIDAD, reglaDe, aNumero, validarValor } from '../src/lib/sesim/validacionesUnidad.js';

test('hay una regla por cada una de las 19 unidades de la lista cerrada, y ninguna de más', () => {
  assert.equal(UNIDADES_MEDIDA.length, 19);
  assert.deepEqual(Object.keys(REGLAS_UNIDAD).sort(), [...UNIDADES_MEDIDA].sort());
});

test('solo el porcentaje está documentado en los criterios', () => {
  assert.deepEqual(UNIDADES_MEDIDA.filter((u) => reglaDe(u).documentada), ['porcentaje']);
});

test('porcentaje: de 0 a 100, con decimales y coma', () => {
  assert.equal(validarValor('porcentaje', '55.5').ok, true);
  assert.equal(validarValor('porcentaje', '55,5').ok, true);
  assert.equal(validarValor('porcentaje', '0').ok, true);
  assert.equal(validarValor('porcentaje', '100').ok, true);
  for (const mal of ['120', '-1', '100.01']) { const r = validarValor('porcentaje', mal); assert.equal(r.ok, false, mal); assert.match(r.mensaje, /0 a 100/); assert.notEqual(r.propuesta, true); }
});

test('conteos: enteros sin negativos; municipios de 0 a 13', () => {
  for (const u of ['personas', 'hogares', 'vehículos', 'siniestros', 'unidades', 'instrumentos', 'localidades', 'municipios']) {
    assert.equal(validarValor(u, '3').ok, true, u);
    assert.equal(validarValor(u, '3.5').ok, false, u);
    assert.equal(validarValor(u, '-2').ok, false, u);
    assert.equal(validarValor(u, '3.5').propuesta, true, u);
  }
  assert.equal(validarValor('municipios', '13').ok, true);
  assert.equal(validarValor('municipios', '14').ok, false);
  assert.match(validarValor('municipios', '14').mensaje, /13/);
});

test('medidas con decimales: sin negativos', () => {
  for (const u of ['kilómetros', 'metros cuadrados', 'minutos', 'años', 'toneladas', 'toneladas CO2e', 'tasa', 'índice']) {
    assert.equal(validarValor(u, '12.75').ok, true, u);
    assert.equal(validarValor(u, '0').ok, true, u);
    assert.equal(validarValor(u, '-0.1').ok, false, u);
  }
});

test('pesos: hasta 2 decimales; otra: cualquier número', () => {
  assert.equal(validarValor('pesos', '10.12').ok, true);
  assert.equal(validarValor('pesos', '10.123').ok, false);
  assert.match(validarValor('pesos', '10.123').mensaje, /2 decimales/);
  assert.equal(validarValor('pesos', '-1').ok, false);
  assert.equal(validarValor('otra', '-5.25').ok, true);
});

test('vacío y no numéricos', () => {
  assert.equal(validarValor('porcentaje', '').vacio, true);
  assert.equal(validarValor('porcentaje', '   ').vacio, true);
  assert.equal(validarValor('porcentaje', null).vacio, true);
  assert.equal(validarValor('porcentaje', 'abc').ok, false);
  assert.equal(validarValor('porcentaje', '1,2,3').ok, false);
  assert.equal(validarValor('siniestros', '1e3').ok, true); // notación científica es un número válido: 1000
  assert.ok(Number.isNaN(aNumero('')));
});

test('unidad desconocida o ausente: la regla más abierta, sin romper', () => {
  assert.equal(reglaDe(undefined).desconocida, true);
  assert.equal(validarValor('', '7').ok, true);
  assert.equal(validarValor('nueva', '-7').ok, true);
});
