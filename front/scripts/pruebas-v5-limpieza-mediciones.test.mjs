// Limpieza de la capa local de mediciones (22-dic-2026): DetalleMedicion y PanelDictamen ya no leen operacion.js (localStorage),
// y «Devoluciones y plazos» muestra «Reabrir» según la regla de roles.
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-v5-limpieza-mediciones.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { puedeReabrir } from '../src/components/perfiles/comun/reglasRechazos.js';
import { ESTADOS, ETIQUETA_ESTADO, COLOR_ESTADO } from '../src/lib/sesim/estadosMedicion.js';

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

test('las pantallas reales de medición y la lectura del catálogo no importan operacion.js', () => {
  for (const rel of ['components/perfiles/comun/DetalleMedicion.jsx', 'components/perfiles/administradora/PanelDictamen.jsx', 'components/perfiles/comun/BandejaMediciones.jsx', 'components/perfiles/administradora/DashboardKPIs.jsx', 'lib/sesim/useCatalogo.js']) {
    assert.doesNotMatch(leer(rel), /sesim\/operacion['"]/, rel);
  }
  assert.match(leer('components/perfiles/administradora/PanelDictamen.jsx'), /dictaminarMedicionApi/);
  assert.match(leer('components/perfiles/comun/DetalleMedicion.jsx'), /useMediciones/);
  assert.doesNotMatch(leer('components/perfiles/comun/DetalleMedicion.jsx'), /\breal\b/, 'ya no hay modo local/real');
});

test('quién todavía importa operacion.js: lista cerrada (si aparece otro, se nota)', () => {
  const hallados = [];
  const recorrer = (dir) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) recorrer(p);
      else if (/\.(jsx?|tsx?)$/.test(n) && /from ['"][./]+(?:[\w./]*\/)?operacion['"]/.test(readFileSync(p, 'utf8'))) hallados.push(p.slice(SRC.length).replaceAll('\\', '/'));
    }
  };
  recorrer(SRC);
  assert.deepEqual(hallados.sort(), [
    'components/geovisor/AdminMapViewer.jsx',
    'pages/BitacoraPagina.jsx',
  ]);
});

test('los estados de medición son los mismos desde operacion.js y desde estadosMedicion.js', async () => {
  const op = await import('../src/lib/sesim/operacion.js');
  assert.deepEqual(op.ESTADOS, ESTADOS);
  assert.equal(op.ETIQUETA_ESTADO, ETIQUETA_ESTADO);
  assert.equal(op.COLOR_ESTADO, COLOR_ESTADO);
  assert.equal(ESTADOS.length, 5);
});
