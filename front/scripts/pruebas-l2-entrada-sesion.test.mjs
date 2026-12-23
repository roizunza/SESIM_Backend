// Pruebas de la marca de «inicio de sesión» que abre la guía de cada perfil (decisión L2).
// Ejecutar (desde front/):  node --test scripts/pruebas-l2-entrada-sesion.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

function almacenFalso() {
  const d = new Map();
  return { getItem: (k) => (d.has(k) ? d.get(k) : null), setItem: (k, v) => d.set(k, String(v)), removeItem: (k) => d.delete(k) };
}
let n = 0;
async function cargar({ sessionStorage } = {}) {
  globalThis.window = sessionStorage === 'lanza'
    ? { get sessionStorage() { throw new Error('bloqueado'); } }
    : { sessionStorage: sessionStorage ?? almacenFalso() };
  return import(`../src/lib/sesim/entradaSesion.js?v=${++n}`);
}

test('sin inicio de sesión no hay guía pendiente (sesión restaurada al recargar)', async () => {
  const m = await cargar();
  assert.equal(m.entradaPendiente(), false);
});

test('iniciar sesión deja la guía pendiente y sigue pendiente hasta cerrarla', async () => {
  const m = await cargar();
  m.marcarEntrada();
  assert.equal(m.entradaPendiente(), true);
  assert.equal(m.entradaPendiente(), true); // recargar o volver al mapa antes de cerrarla: sigue abierta
});

test('cerrar la guía la consume: no vuelve hasta el siguiente inicio de sesión', async () => {
  const m = await cargar();
  m.marcarEntrada();
  m.consumirEntrada();
  assert.equal(m.entradaPendiente(), false);
  m.marcarEntrada(); // siguiente inicio de sesión
  assert.equal(m.entradaPendiente(), true);
});

test('la marca sobrevive a recargar la pestaña (sessionStorage) pero no a otra sesión del navegador', async () => {
  const almacen = almacenFalso();
  const a = await cargar({ sessionStorage: almacen });
  a.marcarEntrada();
  const b = await cargar({ sessionStorage: almacen }); // módulo nuevo = página recargada, misma pestaña
  assert.equal(b.entradaPendiente(), true);
  const c = await cargar({ sessionStorage: almacenFalso() }); // otra pestaña
  assert.equal(c.entradaPendiente(), false);
});

test('si el navegador bloquea el almacenamiento, funciona en memoria sin lanzar errores', async () => {
  const m = await cargar({ sessionStorage: 'lanza' });
  assert.equal(m.entradaPendiente(), false);
  m.marcarEntrada();
  assert.equal(m.entradaPendiente(), true);
  m.consumirEntrada();
  assert.equal(m.entradaPendiente(), false);
});
