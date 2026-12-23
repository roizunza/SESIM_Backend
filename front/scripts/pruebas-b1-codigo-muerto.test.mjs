// Bloque 1 (B1, 23-dic-2026): las cuentas se crean SOLO por invitación. Se retiró el alta directa y su código muerto.
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-b1-codigo-muerto.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/');
const leer = (rel) => readFileSync(`${raiz}/${rel}`, 'utf8').replace(/\r\n/g, '\n');

test('supabase.js ya no trae altaUsuario ni cambiarActivo ni llama a /admin/alta-usuario', () => {
  const t = leer('src/lib/sesim/supabase.js');
  assert.doesNotMatch(t, /altaUsuario|cambiarActivo|alta-usuario/);
  assert.doesNotMatch(t, /metodo:\s*'PATCH'/, 'nadie edita api.perfil directo (H1)');
});

test('operacion.js ya no trae el canjearInvitacion simulado; el canje real sigue en catalogoApi.js', () => {
  assert.doesNotMatch(leer('src/lib/sesim/operacion.js'), /canjearInvitacion/);
  assert.match(leer('src/lib/sesim/catalogoApi.js'), /export const canjearInvitacion/);
  assert.match(leer('src/pages/AceptarInvitacion.jsx'), /canjearInvitacion/);
});

test('ninguna pantalla ni librería del front menciona el alta directa', () => {
  for (const rel of ['src/lib/sesim/sesion.js', 'src/lib/sesim/catalogoApi.js', 'src/pages/Administracion.jsx', 'src/pages/AceptarInvitacion.jsx',
    'src/components/perfiles/administradora/InvitacionesPanel.jsx']) {
    assert.doesNotMatch(leer(rel), /alta-usuario|altaUsuario/, rel);
  }
});

test('el servidor de demostración no ofrece alta directa y rechaza el PATCH directo a perfil como lo hará la 262', async () => {
  const t = leer('scripts/demo/servidorDemo.mjs');
  assert.doesNotMatch(t, /\/admin\/alta-usuario/);
  assert.match(t, /permission denied for view perfil/);
});

test('el canje de invitación no manda ámbito, municipio ni dependencia desde la pantalla (H4)', () => {
  const t = leer('src/pages/AceptarInvitacion.jsx');
  assert.match(t, /canjearInvitacion\(\{ token, password, nombre: nombre\.trim\(\) \}\)/);
});

test('operacion.js sigue cargando sin el código retirado', async () => {
  const op = await import('../src/lib/sesim/operacion.js');
  assert.equal(typeof op.estadoInvitacion, 'function');
  assert.equal(op.canjearInvitacion, undefined);
});
