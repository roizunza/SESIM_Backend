// Pruebas del texto del veredicto cuando un archivo no pasa la revisión (ya no sale el aviso genérico de EPSG:4326 si el problema es otro).
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-c12-veredicto-archivo.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { textoVeredicto, MENSAJE_FORMATO } from '../src/components/perfiles/capturista/veredicto.js';

const f = (que, encontrado, bien = false) => ({ que, encontrado, bien, ayuda: 'x' });
const rev = (filas, extra = {}) => ({ filas, valido: filas.every((x) => x.bien) && (extra.n ?? 1) > 0, n: 1, ...extra });

test('archivo válido: no hay texto de error', () => {
  assert.equal(textoVeredicto(rev([f('Formato', 'GeoPackage', true)])), '');
  assert.equal(textoVeredicto(null), '');
});

test('archivo 12 (mezcla de puntos y polígonos): dice «Tipo de geometría (Polígono + Punto)» y no el mensaje de EPSG', () => {
  const t = textoVeredicto(rev([f('Formato', 'GeoPackage', true), f('Sistema de coordenadas', 'EPSG:4326', true), f('Tipo de geometría', 'Polígono + Punto')], { tipo: null }));
  assert.match(t, /Qué falló: Tipo de geometría \(Polígono \+ Punto\)\./);
  assert.doesNotMatch(t, /EPSG:4326 \(WGS 84\)/);
});

test('archivo 15 (vacío): dice «Elementos (0)» y lo mismo para el tipo', () => {
  const t = textoVeredicto(rev([f('Elementos', '0'), f('Tipo de geometría', 'Sin geometrías · el archivo declara POINT')], { tipo: null, n: 0 }));
  assert.match(t, /Elementos \(0\); Tipo de geometría \(Sin geometrías · el archivo declara POINT\)/);
  assert.doesNotMatch(t, /EPSG:4326 \(WGS 84\)/);
});

test('archivo 14 (UTM): menciona el sistema de coordenadas y la ubicación', () => {
  const t = textoVeredicto(rev([f('Sistema de coordenadas', 'EPSG:32615'), f('Ubicación (península de Yucatán)', '12 de 12 elementos fuera del territorio')]));
  assert.match(t, /Sistema de coordenadas \(EPSG:32615\); Ubicación \(península de Yucatán\) \(12 de 12/);
});

test('archivo 16 (no es GeoPackage) y fallos de lectura: se conserva el mensaje de formato', () => {
  assert.equal(textoVeredicto(rev([f('Formato', 'No es un GeoPackage')])), MENSAJE_FORMATO);
  assert.equal(textoVeredicto(rev([f('Lectura del archivo', 'No se pudo leer')])), MENSAJE_FORMATO);
  assert.equal(textoVeredicto(rev([f('Formato', '.shp')])), MENSAJE_FORMATO);
});

test('tamaño excedido y varias capas: ya no se culpa al sistema de coordenadas', () => {
  assert.match(textoVeredicto(rev([f('Tamaño', '80 MB')])), /Qué falló: Tamaño \(80 MB\)/);
  assert.match(textoVeredicto(rev([f('Formato', 'GeoPackage', true), f('Capas dentro del archivo', '3 capas')])), /Capas dentro del archivo \(3 capas\)/);
});

test('con muchas filas con error se listan 3 y se cuenta el resto', () => {
  const t = textoVeredicto(rev([f('A', '1'), f('B', '2'), f('C', '3'), f('D', '4'), f('E', '5')]));
  assert.match(t, /A \(1\); B \(2\); C \(3\) y 2 más\./);
});

test('polígonos abiertos sobre un archivo que sí se pudo leer: texto específico', () => {
  assert.match(textoVeredicto(rev([f('Polígonos cerrados', '12 elementos con anillos abiertos')], { tipo: 'Polígono' })), /Polígonos cerrados \(12 elementos con anillos abiertos\)/);
});
