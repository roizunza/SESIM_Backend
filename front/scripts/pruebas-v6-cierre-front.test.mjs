// Cierre del frente visual (22-dic-2026): el Capturista solo trabaja capas, los colores de estado salen de la paleta,
// el modo de revisión de diseño nace apagado y no queda código huérfano de /proyectos.
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-v6-cierre-front.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODO_REVISION_DISENO } from '../src/components/perfiles/capturista/candados.js';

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

test('modo de revisión de diseño: apagado por defecto (sin variable de entorno)', () => {
  assert.equal(MODO_REVISION_DISENO, false);
  const src = leer('components/perfiles/capturista/candados.js');
  assert.match(src, /VITE_MODO_REVISION_DISENO/);
  assert.doesNotMatch(src, /MODO_REVISION_DISENO\s*=\s*true/);
});

test('el Capturista ya no tiene código de mediciones', () => {
  const nombres = ['CapturistaLayout.jsx', 'CapturistaSidebar.jsx', 'RechazosCaptura.jsx', 'candados.js'];
  for (const n of nombres) {
    const s = leer(`components/perfiles/capturista/${n}`);
    assert.doesNotMatch(s, /CAPTURA_MEDICIONES/, `${n} aún usa CAPTURA_MEDICIONES`);
    assert.doesNotMatch(s, /MedicionModal/, `${n} aún usa MedicionModal`);
    assert.doesNotMatch(s, /medicionesDevueltas|onAbrirMedicion|useMediciones|enviarMedicionApi|DetalleMedicion/, `${n} aún toca mediciones`);
  }
});

test('nadie importa MedicionModal, SeguimientoProyectos ni components/proyectos', () => {
  for (const p of archivos()) {
    // Los propios huérfanos pueden seguir en disco hasta que se borren a mano; lo que importa es que nadie más los use.
    if (p.endsWith('/MedicionModal.jsx') || p.endsWith('/pages/SeguimientoProyectos.jsx') || p.includes('/components/proyectos/')) continue;
    const s = readFileSync(p, 'utf8');
    assert.doesNotMatch(s, /from ['"][^'"]*MedicionModal['"]/, `${p} importa MedicionModal`);
    assert.doesNotMatch(s, /from ['"][^'"]*SeguimientoProyectos['"]/, `${p} importa SeguimientoProyectos`);
    assert.doesNotMatch(s, /from ['"][^'"]*components\/proyectos\//, `${p} importa components/proyectos`);
  }
});
