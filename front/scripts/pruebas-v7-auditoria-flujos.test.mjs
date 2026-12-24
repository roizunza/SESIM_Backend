// Parche de la segunda auditoría (22-dic-2026): enlace público de la portada, inicio de sesión que ya no guarda la ruta
// pedida, cierre de sesión hacia la portada, matriz de permisos muerta retirada, un solo registro de acceso y títulos.
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-v7-auditoria-flujos.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUTAS } from '../src/lib/rutas.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const leer = (rel) => readFileSync(join(SRC, rel), 'utf8');
const archivos = (dir = SRC, acc = []) => {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) archivos(p, acc);
    else if (/\.(jsx?|tsx?)$/.test(n)) acc.push(p);
  }
  return acc;
};
const sinComentarios = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

test('H1: la tarjeta «Tablero de seguimiento» de la portada lleva al tablero público, no al institucional', () => {
  const t = leer('components/inicio/SeccionMarcoJuridico.jsx');
  assert.match(t, /a: RUTAS\.tableroPublico, titulo: 'Tablero de seguimiento'/);
  assert.doesNotMatch(t, /a: RUTAS\.tablero,/);
  assert.equal(RUTAS.tableroPublico, '/tablero-de-seguimiento');
});

test('H1: ningún enlace de las páginas públicas (Inicio y sus secciones) apunta a rutas institucionales', () => {
  const institucionales = ['RUTAS.tablero', 'RUTAS.indicadores', 'RUTAS.seguimiento', 'RUTAS.tableroTecnico', 'RUTAS.mapaInstitucional'];
  for (const rel of ['pages/Inicio.jsx', ...readdirSync(join(SRC, 'components/inicio')).filter((n) => n.endsWith('.jsx')).map((n) => `components/inicio/${n}`)]) {
    const t = sinComentarios(leer(rel));
    for (const r of institucionales) {
      const re = new RegExp(`\\ba:\\s*${r.replace('.', '\\.')}\\b(?!\\w)`);
      assert.doesNotMatch(t, re, `${rel} enlaza ${r}`);
    }
  }
});

test('H2: nadie guarda ni lee la ruta pedida (state.desde); el inicio de sesión aterriza siempre en /admin-visor', () => {
  for (const p of archivos()) {
    const t = sinComentarios(readFileSync(p, 'utf8'));
    assert.doesNotMatch(t, /state=\{\{\s*desde/, p);
    assert.doesNotMatch(t, /location\.state|state\?\.desde|state\.desde/, p);
  }
  const a = leer('pages/Administracion.jsx');
  assert.match(a, /navigate\('\/admin-visor', \{ replace: true \}\)/);
  assert.match(a, /Al entrar se aterriza SIEMPRE/);
});

test('H3: las guardas mandan a la portada a quien acaba de cerrar sesión y a /admin a quien nunca tuvo sesión', () => {
  for (const rel of ['components/plataforma/AdminLayout.jsx', 'components/plataforma/RutaInstitucional.jsx', 'components/geovisor/AdminMapViewer.jsx']) {
    const t = sinComentarios(leer(rel));
    assert.match(t, /<Navigate to=\{destinoSinSesion\(\)\} replace \/>/, rel);
    assert.doesNotMatch(t, /<Navigate to="\/admin"/, rel);
  }
  const s = sinComentarios(leer('lib/sesim/sesion.js'));
  assert.match(s, /export function cerrarSesion\(\) \{\s*salidaVoluntaria = true;/);
  assert.match(s, /return salidaVoluntaria \? RUTAS\.inicio : RUTAS\.acceso;/);
  assert.match(s, /export function activarSesion\(candidata\) \{\s*salidaVoluntaria = false;/);
  assert.match(sinComentarios(leer('components/plataforma/Plataforma.jsx')), /olvidarSalidaVoluntaria\(\)/);
  assert.equal(RUTAS.inicio, '/');
  assert.equal(RUTAS.acceso, '/admin');
});

test('H5: la matriz PERMISOS y puede() ya no existen y el encabezado de sesion.js no describe permisos viejos', () => {
  const s = leer('lib/sesim/sesion.js');
  assert.doesNotMatch(s, /PERMISOS|export function puede|capturarMedicion|registrarHallazgo|validarMedicion|publicarMedicion/);
  assert.doesNotMatch(s, /Tabla 3/);
  assert.doesNotMatch(leer('components/geovisor/AdminMapViewer.jsx'), /captura de mediciones|hallazgos/);
  for (const p of archivos()) assert.doesNotMatch(readFileSync(p, 'utf8'), /\bpuede\(|\bPERMISOS\b/, p);
});

test('H6: registrarAcceso (registro local de la sesión simulada) ya no se llama desde ningún lado, ni al montar AdminMapViewer ni al aceptar las políticas', () => {
  const llamadas = archivos().filter((p) => /\bregistrarAcceso\(/.test(sinComentarios(readFileSync(p, 'utf8'))) && !p.endsWith('operacion.js'));
  assert.deepEqual(llamadas.map((p) => p.slice(SRC.length).replaceAll('\\', '/')), []);
  assert.doesNotMatch(leer('pages/Administracion.jsx'), /registrarAcceso/);
});

test('H7: el módulo /seguimiento se llama «Seguimiento de indicadores» (sin «proyectos») en su título', () => {
  assert.match(leer('pages/Seguimiento.jsx'), /<h1>Seguimiento de indicadores<\/h1>/);
  assert.doesNotMatch(sinComentarios(leer('pages/Seguimiento.jsx')), /Seguimiento de proyectos/);
});

test('menú de /admin: solo en esa ruta la cabecera se centra en la página (clase y regla de CSS acotadas)', () => {
  const j = leer('components/plataforma/Plataforma.jsx');
  assert.match(j, /app-container--acceso/);
  assert.match(j, /=== RUTAS\.acceso/);
  const css = leer('pages/Administracion.css');
  const bloque = css.slice(css.indexOf('Menú de la cabecera alineado'));
  assert.match(bloque, /@media \(min-width: 901px\)/);
  for (const sel of bloque.match(/^\s*\.[^{]+\{/gm) ?? []) assert.match(sel, /\.app-container--acceso/, sel);
  assert.doesNotMatch(bloque, /#[0-9a-f]{3,8}\b|rgb\(/i, 'sin colores sueltos');
});

test('menú de la portada: en «/» la cabecera también se centra en la página (clase y regla de CSS acotadas a «/»)', () => {
  const j = leer('components/plataforma/Plataforma.jsx');
  assert.match(j, /app-container--inicio/);
  assert.match(j, /=== RUTAS\.inicio/);
  const css = leer('components/plataforma/Plataforma.css');
  const bloque = css.slice(css.indexOf('Menú de la cabecera centrado en la portada'));
  assert.match(bloque, /@media \(min-width: 901px\)/);
  for (const sel of bloque.match(/^\s*\.[^{]+\{/gm) ?? []) assert.match(sel, /\.app-container--inicio/, sel);
  assert.doesNotMatch(bloque, /#[0-9a-f]{3,8}\b|rgb\(/i, 'sin colores sueltos');
});
