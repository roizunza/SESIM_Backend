// L4 · Qué lista cada mesa de trabajo: solo lo que toca atender (el buscador recorre todo el catálogo).
// Ejecutar (desde front/):  node --test scripts/pruebas-l4-mesas.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { instrumentoPorAtender, indicadorPorAtender, filtrarMesa, repartirBandeja } from '../src/components/perfiles/administradora/reglasMesa.js';

const inst = (estatus, extra = {}) => ({ id: `I-${estatus}`, clave: estatus, nombre: `Instrumento ${estatus}`, estatus, activo: true, ...extra });
// Todos los datos: el mínimo de la base (tendencia) y los cinco recomendados (regla provisional de reparto, 12-dic)
const TODO = { tendencia: 'Ascendente', unidad_medida: 'porcentaje', base_medicion: 'Por cada 100 mil habitantes', frecuencia_medicion: 'anual', tipo_meta: 'absoluta', nivel_estatal: true };
const ind = (id, extra = {}) => ({ id, nombre: `Indicador ${id}`, estatus_aprobado: false, activo: true, tendencia: null, valor_meta: null, ...extra });

test('instrumentos · Administrador: solo borradores vivos', () => {
  const ok = ['borrador'].map((e) => instrumentoPorAtender(inst(e), false));
  assert.deepEqual(ok, [true]);
  for (const e of ['revision', 'vigente_admin', 'vigente_publico']) assert.equal(instrumentoPorAtender(inst(e), false), false, e);
  assert.equal(instrumentoPorAtender(inst('borrador', { activo: false }), false), false, 'de baja no cuenta');
});

test('instrumentos · Titular: enviados a revisión y validados por publicar', () => {
  for (const e of ['revision', 'vigente_admin']) assert.equal(instrumentoPorAtender(inst(e), true), true, e);
  for (const e of ['borrador', 'vigente_publico']) assert.equal(instrumentoPorAtender(inst(e), true), false, e);
  assert.equal(instrumentoPorAtender(inst('revision', { activo: false }), true), false);
});

test('indicadores · si falta algún dato es del Administrador; al Titular solo le llegan los completos; ninguno de los aprobados ni de baja', () => {
  const faltan = ind('A'); const soloMinimo = ind('B', { tendencia: 'Ascendente' }); const completo = ind('C', { ...TODO });
  const completoConMeta = ind('F', { ...TODO, tendencia: null, valor_meta: 10 });
  const aprobado = ind('D', { ...TODO, estatus_aprobado: true }); const baja = ind('E', { activo: false });
  const lote = [faltan, soloMinimo, completo, completoConMeta, aprobado, baja];
  assert.deepEqual(lote.map((i) => indicadorPorAtender(i, false)), [true, true, false, false, false, false], 'Administrador: los incompletos, incluido el que solo tiene el mínimo');
  assert.deepEqual(lote.map((i) => indicadorPorAtender(i, true)), [false, false, true, true, false, false], 'Titular: solo los completos');
});

test('indicadores · un indicador municipal (nivel estatal = No) con sus datos completos SÍ llega al Titular; «por definir» y sin frecuencia, no', () => {
  const municipal = ind('M', { ...TODO, nivel_estatal: false });
  const porDefinir = ind('P', { ...TODO, tipo_meta: 'por_definir' });
  const sinFrecuencia = ind('F', { ...TODO, frecuencia_medicion: null });
  const sinBase = ind('S', { ...TODO, base_medicion: '  ' });
  assert.deepEqual([municipal, porDefinir, sinFrecuencia, sinBase].map((i) => indicadorPorAtender(i, true)), [true, false, false, false]);
  assert.deepEqual([municipal, porDefinir, sinFrecuencia, sinBase].map((i) => indicadorPorAtender(i, false)), [false, true, true, true]);
});

test('faltanDatos dice qué le falta a un indicador para pasar al Titular', async () => {
  const { faltanDatos } = await import('../src/components/perfiles/administradora/reglasFichaIndicador.js');
  assert.deepEqual(faltanDatos(ind('A')), ['Tendencia o valor de la meta', 'Unidad de medida', 'Base de medición', 'Frecuencia de medición', 'Tipo de meta']);
  assert.deepEqual(faltanDatos(ind('B', { ...TODO, tipo_meta: 'por_definir', frecuencia_medicion: '' })), ['Frecuencia de medición', 'Tipo de meta']);
  assert.deepEqual(faltanDatos(ind('C', { ...TODO, nivel_estatal: false })), []);
});

test('un indicador no aparece a la vez para el Administrador y el Titular (no se duplica la atención)', () => {
  const lote = [ind('A'), ind('B', { tendencia: 'X' }), ind('C', { ...TODO }), ind('D', { estatus_aprobado: true })];
  for (const i of lote) assert.ok(!(indicadorPorAtender(i, true) && indicadorPorAtender(i, false)), i.id);
});

test('filtrarMesa: sin texto solo lo que toca atender; con texto recorre todo (aprobados y publicados incluidos)', () => {
  const filas = [ind('Accgir01'), ind('Im29', { ...TODO, estatus_aprobado: true }), ind('Accgir02', { ...TODO })];
  const campos = (i) => `${i.id} ${i.nombre}`;
  assert.deepEqual(filtrarMesa(filas, '', (i) => indicadorPorAtender(i, true), campos).map((i) => i.id), ['Accgir02']);
  assert.deepEqual(filtrarMesa(filas, '   ', (i) => indicadorPorAtender(i, false), campos).map((i) => i.id), ['Accgir01']);
  assert.deepEqual(filtrarMesa(filas, 'im29', (i) => indicadorPorAtender(i, true), campos).map((i) => i.id), ['Im29']);
  assert.deepEqual(filtrarMesa(null, 'x', () => true, campos), []);
});

test('la mesa de instrumentos ya no abre el formulario dentro de la barra', async () => {
  const { readFileSync } = await import('node:fs');
  const dir = new URL('../src/components/perfiles/administradora/', import.meta.url);
  const panel = readFileSync(new URL('PanelInstrumentos.jsx', dir), 'utf8');
  const ficha = readFileSync(new URL('FichaInstrumento.jsx', dir), 'utf8');
  assert.ok(!panel.includes('modal-drawer'), 'el panel solo lista; el formulario no vive en la barra');
  assert.ok(!ficha.includes('modal-drawer-overlay'), 'la ficha del instrumento no pinta velo');
  assert.ok(ficha.includes('dc-flotante') && ficha.includes('aria-modal="false"'), 'la ficha del instrumento flota sin velo');
});

test('bandeja «Por dictaminar»: el Titular decide lo que exige su acción; el Administrador solo ve «en curso»', () => {
  const instrumentos = [inst('revision', { id: 'R1' }), inst('vigente_admin', { id: 'V1' }), inst('borrador', { id: 'B1' }), inst('vigente_publico', { id: 'P1' }), inst('revision', { id: 'X', activo: false })];
  const indicadores = [ind('A'), ind('B', { tendencia: 'Ascendente' }), ind('C', { ...TODO }), ind('D', { ...TODO, estatus_aprobado: true }), ind('E', { activo: false }), ind('F', { ...TODO, tendencia: null, valor_meta: 5 })];
  const t = repartirBandeja(instrumentos, indicadores, true);
  assert.deepEqual(t.exige.enRevision.map((i) => i.id), ['R1']);
  assert.deepEqual(t.exige.validados.map((i) => i.id), ['V1']);
  assert.deepEqual(t.exige.indicadores.map((i) => i.id), ['C', 'F']);
  assert.deepEqual(t.enCurso.indicadores.map((i) => i.id), ['A', 'B']);
  assert.deepEqual(t.enCurso.borradores.map((i) => i.id), ['B1']);
  const a = repartirBandeja(instrumentos, indicadores, false);
  assert.equal(a.exige.enRevision.length + a.exige.validados.length + a.exige.indicadores.length, 0, 'al Administrador no le exige nada de esto');
  assert.deepEqual(a.enCurso.enRevision.map((i) => i.id), ['R1']);
  assert.deepEqual(a.enCurso.validados.map((i) => i.id), ['V1']);
  assert.deepEqual(a.enCurso.indicadores.map((i) => i.id), ['C', 'F']);
  assert.deepEqual(repartirBandeja(null, undefined, true), { exige: { enRevision: [], validados: [], indicadores: [] }, enCurso: { indicadores: [], borradores: [] } });
});
