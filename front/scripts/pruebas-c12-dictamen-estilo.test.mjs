// Pruebas del bloque «Estilo: antes y después» del dictamen (nivel 1: lógica pura).
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-c12-dictamen-estilo.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { estiloCategorias, estiloColorUnico, PALETA } from '../src/components/perfiles/capturista/estiloNuevo.js';
import { tipoDeEstilo, resumenDeEstilo, compararEstilos, bloqueEstilo, mismoEstilo, filasDeEstilo, TIPO } from '../src/components/perfiles/administradora/estiloDictamen.js';

const cats = (...pares) => pares.map(([valor, n]) => ({ valor, n }));
const porCat = (columna, c, geom = 'Polígono') => estiloCategorias({ columna, categorias: c, geom });
const unico = (color, geom = 'Polígono') => estiloColorUnico({ color, geom });
const marcas = (filas) => Object.fromEntries(filas.map((f) => [f.etiqueta, f.marca]));

test('tipo y resumen de cada clase de estilo', () => {
  assert.equal(tipoDeEstilo(null), TIPO.SIN);
  assert.equal(tipoDeEstilo({}), TIPO.SIN);
  assert.equal(tipoDeEstilo(undefined), TIPO.SIN);
  assert.equal(tipoDeEstilo('texto'), TIPO.SIN);
  assert.equal(tipoDeEstilo(unico('#1F77B4')), TIPO.UNICO);
  assert.equal(tipoDeEstilo(porCat('tipo', cats(['A', 3], ['B', 2]))), TIPO.CATEGORIAS);
  assert.equal(tipoDeEstilo({ tipo: 'categorizedSymbol', categorias: [] }), TIPO.OTRO);
  assert.equal(resumenDeEstilo(unico('#1f77b4')), 'Un solo color · #1F77B4');
  assert.equal(resumenDeEstilo(porCat('tipo', cats(['A', 3], ['B', 2], ['C', 1]))), 'Por categorías · columna «tipo» · 3 categorías');
  assert.equal(resumenDeEstilo(null), 'Sin estilo propio');
  assert.equal(resumenDeEstilo({ tipo: 'graduatedSymbol' }), 'Estilo de QGIS · graduatedSymbol');
});

test('categorías → categorías de la misma columna: nueva, color distinto, igual y se quita', () => {
  // antes: Alta, Media, Baja (3,2,1) → colores 1.º, 2.º, 3.º de la paleta
  const antes = porCat('tipo', cats(['Alta', 3], ['Media', 2], ['Baja', 1]));
  // después: Crítica (5) pasa a primera; Alta, Media se recorren; Baja igual no sigue 3.º → 4.º
  const despues = porCat('tipo', cats(['Crítica', 5], ['Alta', 3], ['Media', 2]));
  const r = compararEstilos(antes, despues);
  assert.equal(r.identico, false);
  const m = marcas(r.despues.filas);
  assert.equal(m['Crítica'], 'nueva');
  assert.equal(m['Alta'], 'color distinto');
  assert.equal(m['Media'], 'color distinto');
  assert.equal(marcas(r.antes.filas)['Baja'], 'se quita');
  assert.match(r.nota, /1 categoría nueva, 1 que se quita, 2 con color distinto/);
});

test('una categoría con el mismo color queda «igual»', () => {
  const antes = porCat('tipo', cats(['A', 5], ['B', 4]));
  const despues = porCat('tipo', cats(['A', 6], ['B', 4], ['C', 1]));
  const r = compararEstilos(antes, despues);
  const m = marcas(r.despues.filas);
  assert.equal(m.A, 'igual'); assert.equal(m.B, 'igual'); assert.equal(m.C, 'nueva');
  assert.equal(r.antes.filas.every((f) => f.marca === null), true);
});

test('estilo idéntico: se avisa y no se marca nada', () => {
  const e = porCat('tipo', cats(['A', 5], ['B', 4]));
  const copia = JSON.parse(JSON.stringify(e));
  const r = compararEstilos(e, copia);
  assert.equal(r.identico, true);
  assert.match(r.nota, /idéntico/);
  assert.equal(mismoEstilo({ a: 1, b: { c: 2 } }, { b: { c: 2 }, a: 1 }), true);
  assert.equal(mismoEstilo(null, undefined), true);
});

test('un solo color → categorías, y al revés: nota y sin marcas por fila', () => {
  const u = unico('#235B4E', 'Punto');
  const c = porCat('tipo', cats(['Alta', 8], ['Baja', 8], ['Media', 8]), 'Punto');
  const r = compararEstilos(u, c);
  assert.match(r.nota, /de un solo color a verse por categorías de la columna «tipo»/);
  assert.equal(r.despues.filas.every((f) => f.marca === null), true);
  assert.equal(r.despues.filas.length, 3);
  const r2 = compararEstilos(c, u);
  assert.match(r2.nota, /deja de verse por categorías de la columna «tipo» y pasa a un solo color/);
});

test('un solo color → otro color', () => {
  const r = compararEstilos(unico('#235B4E'), unico('#9F2241'));
  assert.equal(r.identico, false);
  assert.match(r.nota, /color o el aspecto/);
  assert.equal(r.antes.resumen, 'Un solo color · #235B4E');
  assert.equal(r.despues.resumen, 'Un solo color · #9F2241');
});

test('columnas distintas: nota y ninguna marca', () => {
  const r = compararEstilos(porCat('tipo', cats(['A', 2], ['B', 1])), porCat('zona', cats(['A', 2], ['B', 1])));
  assert.match(r.nota, /de «tipo» a «zona»/);
  assert.equal([...r.antes.filas, ...r.despues.filas].every((f) => f.marca === null), true);
});

test('vigente sin estilo propio: el propuesto es su primer estilo', () => {
  const r = compararEstilos(null, porCat('tipo', cats(['A', 2], ['B', 1])));
  assert.equal(r.antes.tipo, TIPO.SIN);
  assert.deepEqual(r.antes.filas, []);
  assert.match(r.nota, /no tiene estilo propio/);
  assert.equal(r.identico, false);
});

test('15 categorías (el tope): se listan las 15, todas «nueva» frente a una lista distinta', () => {
  const quince = Array.from({ length: 15 }, (_, i) => [`v${String(i).padStart(2, '0')}`, 20 - i]);
  const r = compararEstilos(porCat('c', cats(['x', 2], ['y', 1])), porCat('c', cats(...quince)));
  assert.equal(r.despues.filas.length, 15);
  assert.equal(r.despues.filas.filter((f) => f.marca === 'nueva').length, 15);
  assert.equal(r.antes.filas.filter((f) => f.marca === 'se quita').length, 2);
  // con más de 12 la paleta se repite: no se rompe
  assert.equal(PALETA.length, 12);
  assert.ok(r.despues.filas.every((f) => /^#[0-9A-Fa-f]{6}$/.test(f.hex)));
});

test('bloqueEstilo: situación A/B (propuesta con estilo)', () => {
  const capa = { id: 'DIt00', estatus: 'vigente_publico', estiloBase: unico('#235B4E') };
  const prop = { estado: 'pendiente', simbologia: porCat('tipo', cats(['A', 3], ['B', 2])) };
  const b = bloqueEstilo({ capa, prop });
  assert.equal(b.situacion, 'cambia');
  assert.equal(b.despues.filas.length, 2);
});

test('bloqueEstilo: situación C (propuesta sin estilo): sin cambio y con el estilo actual', () => {
  const capa = { id: 'DIt00', estatus: 'vigente_publico', estiloBase: unico('#1F77B4', 'Línea') };
  for (const simbologia of [undefined, null, {}]) {
    const b = bloqueEstilo({ capa, prop: { estado: 'pendiente', simbologia } });
    assert.equal(b.situacion, 'sin_cambio');
    assert.equal(b.actual.resumen, 'Un solo color · #1F77B4');
  }
});

test('bloqueEstilo: situación D (capa nueva en revisión) y casos donde no aplica', () => {
  const nueva = { id: 'DIt07', estatus: 'revision', estiloBase: porCat('estado', cats(['Activo', 8], ['Inactivo', 4])) };
  const d = bloqueEstilo({ capa: nueva, prop: null });
  assert.equal(d.situacion, 'nueva');
  assert.equal(d.actual.resumen, 'Por categorías · columna «estado» · 2 categorías');
  assert.equal(d.actual.filas.length, 2);
  assert.equal(bloqueEstilo({ capa: { estatus: 'vigente_publico', estiloBase: null }, prop: null }), null);
  assert.equal(bloqueEstilo({ capa: { estatus: 'borrador' }, prop: null }), null);
  assert.equal(bloqueEstilo({ capa: { estatus: 'vigente_admin' }, prop: null }), null);
  // capa nueva sin estilo propio: la tarjeta existe y la lista queda vacía (el componente usa la leyenda automática)
  const sin = bloqueEstilo({ capa: { estatus: 'revision', estiloBase: null }, prop: null });
  assert.equal(sin.actual.tipo, TIPO.SIN);
});

test('estilo de QGIS (importado): se listan sus clases con la leyenda de siempre', () => {
  const qgis = { tipo: 'singleSymbol', simbolo_unico: unico('#9F2241').simbolo_unico };
  const f = filasDeEstilo(qgis);
  assert.equal(f.length, 1);
  assert.equal(f[0].etiqueta, 'Todos los elementos');
});

test('los estilos de entrada no se modifican al comparar', () => {
  const a = porCat('tipo', cats(['A', 3], ['B', 2])); const b = porCat('tipo', cats(['A', 3], ['C', 2]));
  const a0 = JSON.stringify(a); const b0 = JSON.stringify(b);
  compararEstilos(a, b);
  assert.equal(JSON.stringify(a), a0); assert.equal(JSON.stringify(b), b0);
});
