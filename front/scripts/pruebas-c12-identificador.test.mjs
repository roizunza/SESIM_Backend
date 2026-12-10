// Pruebas del identificador de elementos (opción b de «__auto__»: si no hay columna de código, el front NO manda nada y el servicio usa la llave primaria).
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-c12-identificador.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IDENT_AUTO, IDENT_PREFERIDAS, elegirIdentificador, autoDisponible, identificadorOk, columnaParaServicio, columnaEfectiva,
} from '../src/components/perfiles/capturista/identificador.js';

const ok = { bien: true, texto: '' };
const mal = { bien: false, texto: 'repetidos' };
const rev = (columnas, identificadores, llavePrimaria = 'fid', valido = true) => ({ valido, columnas, identificadores, llavePrimaria });

test('con una columna habitual válida se usa esa columna, no la automática', () => {
  const r = rev(['fid', 'id', 'tipo'], { fid: ok, id: ok, tipo: mal });
  assert.equal(elegirIdentificador(r), 'id');
  assert.equal(columnaParaServicio('id'), 'id');
});

test('respeta el orden de preferencia y salta las columnas con repetidos', () => {
  const r = rev(['id_origen', 'id', 'fid'], { id_origen: mal, id: mal, fid: ok });
  assert.equal(elegirIdentificador(r), 'fid');
  assert.equal(IDENT_PREFERIDAS[0], 'id_origen');
});

test('sin columna habitual válida: automático, y al servicio NO se manda nada (null), nunca «__auto__»', () => {
  const r = rev(['objectid', 'tipo'], { objectid: ok, tipo: mal }, 'objectid');
  assert.equal(elegirIdentificador(r), IDENT_AUTO);
  assert.equal(columnaParaServicio(IDENT_AUTO), null);
  assert.notEqual(columnaParaServicio(IDENT_AUTO), '__auto__');
  assert.equal(columnaParaServicio(''), null);
  assert.equal(columnaParaServicio(null), null);
});

test('en automático la columna que queda en la ficha es la llave primaria del archivo; con columna elegida, esa', () => {
  const r = rev(['objectid'], { objectid: ok }, 'objectid');
  assert.equal(columnaEfectiva(r, IDENT_AUTO), 'objectid');
  assert.equal(columnaEfectiva(r, 'objectid'), 'objectid');
  assert.equal(columnaEfectiva(rev(['a'], { a: ok }, null), IDENT_AUTO), null);
});

test('autoDisponible: exige llave primaria que no repita ni tenga vacíos', () => {
  assert.equal(autoDisponible(rev(['pk'], { pk: ok }, 'pk')), true);
  assert.equal(autoDisponible(rev(['pk'], { pk: mal }, 'pk')), false);   // llave compuesta: su primera columna puede repetirse
  assert.equal(autoDisponible(rev(['a'], { a: ok }, null)), false);      // sin llave primaria
  assert.equal(autoDisponible(null), false);
});

test('identificadorOk: bloquea cuando no hay con qué identificar y deja pasar cuando sí', () => {
  const bueno = rev(['objectid'], { objectid: ok }, 'objectid');
  assert.equal(identificadorOk(bueno, IDENT_AUTO), true);
  assert.equal(identificadorOk(bueno, 'objectid'), true);
  assert.equal(identificadorOk(bueno, ''), false);
  assert.equal(identificadorOk(bueno, 'tipo'), false);                   // columna que no existe o no es única
  assert.equal(identificadorOk(rev(['a'], { a: ok }, null), IDENT_AUTO), false);
  assert.equal(identificadorOk(rev(['pk'], { pk: ok }, 'pk', false), IDENT_AUTO), false);   // el archivo no pasó la revisión
  assert.equal(identificadorOk(null, IDENT_AUTO), false);
});
