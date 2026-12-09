// Pruebas de la elección del estilo QGIS (el estilo sale solo de la base; sin respaldo estático).
// Ejecutar: node --test scripts/pruebas-c12-estilo-qgis.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { estiloValido, elegirEstiloQgis } from '../src/lib/sesim/estiloQgis.js';

const UNICO = { tipo: 'singleSymbol', campo: null, simbolo_unico: { tipo_geometria: '2', capas_simbolo: [] } };

test('estiloValido: objeto con «tipo» de texto no vacío', () => {
  assert.equal(estiloValido(UNICO), true);
  for (const malo of [undefined, null, {}, [], 'x', 5, { tipo: '' }, { tipo: '  ' }, { tipo: 3 }, { campo: 'a' }]) {
    assert.equal(estiloValido(malo), false, JSON.stringify(malo));
  }
});

test('el estilo sale solo de la base; sin estilo válido no hay estilo', () => {
  assert.deepEqual(elegirEstiloQgis({ simbologia: UNICO }), { qgis: UNICO, fuente: 'base' });
  assert.deepEqual(elegirEstiloQgis({ simbologia: {} }), { qgis: null, fuente: 'ninguna' });
  assert.deepEqual(elegirEstiloQgis({}), { qgis: null, fuente: 'ninguna' });
  assert.deepEqual(elegirEstiloQgis({ simbologia: null }), { qgis: null, fuente: 'ninguna' });
  assert.deepEqual(elegirEstiloQgis({ simbologia: { x: 1 } }), { qgis: null, fuente: 'ninguna' });
  assert.deepEqual(elegirEstiloQgis(undefined), { qgis: null, fuente: 'ninguna' });
});

test('el front ya no lee ni trae simbologia.json', () => {
  assert.equal(fs.existsSync(new URL('../public/sesim/simbologia.json', import.meta.url)), false);
  for (const f of ['api.js', 'capas.js']) {
    const t = fs.readFileSync(new URL(`../src/lib/sesim/${f}`, import.meta.url), 'utf8');
    assert.equal(/simbologia\.json|simbologias\s*\(/.test(t), false, f);
  }
});

test('el JSON de carga (db/cargador/datos): 88 entradas y todas son estilos válidos', () => {
  const d = JSON.parse(fs.readFileSync(new URL('../../db/cargador/datos/simbologia_2026-12-07.json', import.meta.url), 'utf8'));
  const ids = Object.keys(d);
  assert.equal(ids.length, 88);
  assert.equal(ids.filter((k) => !estiloValido(d[k])).length, 0);
});
