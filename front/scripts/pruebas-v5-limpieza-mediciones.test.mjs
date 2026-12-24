// Limpieza de la capa local de mediciones (22-dic-2026, cerrada el 23-dic-2026 con el Paso 3 del Bloque 3): nadie importa operacion.js (localStorage),
// y «Devoluciones y plazos» muestra «Reabrir» según la regla de roles.
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-v5-limpieza-mediciones.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { puedeReabrir } from '../src/components/perfiles/comun/reglasRechazos.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const leer = (rel) => readFileSync(join(SRC, rel), 'utf8');
const f = (extra = {}) => ({ objeto_tipo: 'capa', estado: 'vencida', id_destinatario: 'capturista-1', ...extra });

test('reabrir: quien incumplió el plazo nunca lo reabre', () => {
  for (const rol of ['capturista', 'administrador', 'administrador_titular', 'auditor']) {
    assert.equal(puedeReabrir({ rol, idUsuario: 'yo', fila: f({ id_destinatario: 'yo' }) }), false, `${rol} sobre lo suyo`);
    assert.equal(puedeReabrir({ rol, idUsuario: 'yo', fila: f({ objeto_tipo: 'instrumento', id_destinatario: 'yo' }) }), false, `${rol} sobre su instrumento`);
  }
});

test('reabrir capas: Administrador o Titular; Capturista y Auditor no', () => {
  assert.equal(puedeReabrir({ rol: 'administrador', idUsuario: 'a1', fila: f() }), true);
  assert.equal(puedeReabrir({ rol: 'administrador_titular', idUsuario: 't1', fila: f() }), true);
  assert.equal(puedeReabrir({ rol: 'capturista', idUsuario: 'c2', fila: f() }), false);
  assert.equal(puedeReabrir({ rol: 'auditor', idUsuario: 'u1', fila: f() }), false);
});

test('reabrir instrumentos (y lo que trabaja el Administrador): solo el Titular', () => {
  for (const objeto_tipo of ['instrumento', 'indicador', 'medicion']) {
    const fila = f({ objeto_tipo, id_destinatario: 'admin-1' });
    assert.equal(puedeReabrir({ rol: 'administrador_titular', idUsuario: 't1', fila }), true, objeto_tipo);
    assert.equal(puedeReabrir({ rol: 'administrador', idUsuario: 'admin-2', fila }), false, `${objeto_tipo}: otro Administrador tampoco`);
    assert.equal(puedeReabrir({ rol: 'auditor', idUsuario: 'u1', fila }), false, objeto_tipo);
  }
});

test('reabrir: solo vencidas o quitadas de la lista', () => {
  for (const estado of ['pendiente', 'retomada', 'atendida']) {
    assert.equal(puedeReabrir({ rol: 'administrador_titular', idUsuario: 't1', fila: f({ estado }) }), false, estado);
  }
  for (const estado of ['vencida', 'descartada']) {
    assert.equal(puedeReabrir({ rol: 'administrador_titular', idUsuario: 't1', fila: f({ estado }) }), true, estado);
  }
  assert.equal(puedeReabrir({ rol: 'administrador_titular', idUsuario: 't1', fila: null }), false);
});

// Código local retirado (D9, Bloque 3 · Paso 3): estos archivos ya no los usa ninguna pantalla. Pueden seguir en disco hasta que se borren a mano
// (`git rm`); lo que importa es que NADIE más los importe. Si algún día se borran, la prueba sigue pasando.
const RETIRADOS = ['lib/sesim/operacion.js', 'lib/sesim/estadosMedicion.js', 'lib/sesim/bitacoraOperativa.js', 'lib/sesim/capturaSimulada.js', 'lib/sesim/medicionesApi.js',
  'components/perfiles/administradora/DashboardKPIs.jsx', 'components/perfiles/administradora/PanelDictamen.jsx', 'components/perfiles/comun/BandejaMediciones.jsx',
  'components/perfiles/comun/DetalleMedicion.jsx', 'components/perfiles/comun/BitacoraCuentas.jsx', 'components/bitacora/BitacoraLogs.tsx',
  'components/bitacora/DictamenModal.tsx', 'components/bitacora/bitacora-logs.css'];
const base = (rel) => rel.replace(/^.*\//, '').replace(/\.[a-z]+$/, '');

test('nadie importa operacion.js ni el resto del código local retirado (solo ellos mismos se citan entre sí)', () => {
  const hallados = [];
  const recorrer = (dir) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) { recorrer(p); continue; }
      const rel = p.slice(SRC.length).replaceAll('\\', '/');
      if (!/\.(jsx?|tsx?|css)$/.test(n) || RETIRADOS.includes(rel)) continue;
      const t = readFileSync(p, 'utf8');
      for (const r of RETIRADOS) {
        const b = base(r);
        if (new RegExp(`(?:from\\s+|import\\(\\s*|@import\\s+(?:url\\()?)['"][^'"]*/${b}(?:\\.[a-z]+)?['"]`).test(t)) hallados.push(`${rel} → ${r}`);
      }
    }
  };
  recorrer(SRC);
  assert.deepEqual(hallados, []);
});

test('las pantallas vivas de mediciones son las del cajón «Datos» (datosMedicion y datosMedicionApi), sin localStorage', () => {
  for (const rel of ['lib/sesim/datosMedicion.js', 'lib/sesim/datosMedicionApi.js', 'components/perfiles/administradora/CajonDatos.jsx', 'components/perfiles/administradora/CapturaDatos.jsx', 'components/perfiles/administradora/RevisionDatos.jsx']) {
    assert.doesNotMatch(leer(rel), /localStorage|sessionStorage/, rel);
  }
  assert.doesNotMatch(leer('lib/sesim/useCatalogo.js'), /sesim\/operacion['"]/);
});
