// Pruebas de la elección del estilo QGIS (base primero, archivo como respaldo).
// Ejecutar: node --test scripts/pruebas-c12-estilo-qgis.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { estiloValido, elegirEstiloQgis } from '../src/lib/sesim/estiloQgis.js';

const UNICO = { tipo: 'singleSymbol', campo: null, simbolo_unico: { tipo_geometria: '2', capas_simbolo: [] } };
const RESPALDO = { tipo: 'ruleRenderer', campo: 'clasif', reglas: [] };

test('estiloValido: objeto con «tipo» de texto no vacío', () => {
  assert.equal(estiloValido(UNICO), true);
  for (const malo of [undefined, null, {}, [], 'x', 5, { tipo: '' }, { tipo: '  ' }, { tipo: 3 }, { campo: 'a' }]) {
    assert.equal(estiloValido(malo), false, JSON.stringify(malo));
  }
});

test('la base manda; el archivo solo es respaldo', () => {
  assert.deepEqual(elegirEstiloQgis({ simbologia: UNICO }, RESPALDO), { qgis: UNICO, fuente: 'base' });
  assert.deepEqual(elegirEstiloQgis({ simbologia: {} }, RESPALDO), { qgis: RESPALDO, fuente: 'archivo' });
  assert.deepEqual(elegirEstiloQgis({}, RESPALDO), { qgis: RESPALDO, fuente: 'archivo' });
  assert.deepEqual(elegirEstiloQgis({ simbologia: {} }, undefined), { qgis: null, fuente: 'ninguna' });
  assert.deepEqual(elegirEstiloQgis({ simbologia: null }, null), { qgis: null, fuente: 'ninguna' });
  assert.deepEqual(elegirEstiloQgis(undefined, undefined), { qgis: null, fuente: 'ninguna' });
});

test('un estilo de la base inválido (sin tipo) no tapa al respaldo', () => {
  assert.deepEqual(elegirEstiloQgis({ simbologia: { x: 1 } }, RESPALDO), { qgis: RESPALDO, fuente: 'archivo' });
});

test('el JSON del repositorio: 88 entradas y todas son estilos válidos', () => {
  const d = JSON.parse(fs.readFileSync(new URL('../public/sesim/simbologia.json', import.meta.url), 'utf8'));
  const ids = Object.keys(d);
  assert.equal(ids.length, 88);
  assert.equal(ids.filter((k) => !estiloValido(d[k])).length, 0);
});
