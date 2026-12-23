// Pruebas de qué columnas de un GeoPackage sirven para categorías (sql.js real) y de que cuenten igual que el servicio (Python).
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-c12-categorias-archivo.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import initSqlJs from 'sql.js';
import { analizarColumnas, detalleColumna } from '../src/components/perfiles/capturista/categoriasArchivo.js';
import { TOPE_CATEGORIAS, SIN_CATEGORIA, valorCategoria } from '../src/components/perfiles/capturista/estiloNuevo.js';

const SQL = await initSqlJs();
const consulta = (db) => (sql, par = []) => { const r = db.exec(sql, par)[0]; return r ? r.values : []; };

/** Tabla `capa` con las columnas dadas; filas = arreglos en el mismo orden. */
function crear(columnas, filas) {
  const db = new SQL.Database();
  db.run(`CREATE TABLE capa (${columnas.map(([n, t]) => `"${n.replace(/"/g, '""')}" ${t}`).join(', ')})`);
  for (const f of filas) db.run(`INSERT INTO capa VALUES (${f.map(() => '?').join(',')})`, f);
  return db;
}
const mapa = (info) => Object.fromEntries(info.categorias.map((c) => [c.valor, c.n]));

test('columna de texto con 3 valores: elegible, con conteo y orden por frecuencia', () => {
  const db = crear([['nivel', 'TEXT']], ['Alta', 'Media', 'Media', 'Baja', 'Alta', 'Alta', 'Media', 'Media'].map((v) => [v]));
  const r = analizarColumnas(consulta(db), 'capa', ['nivel']).nivel;
  assert.equal(r.elegible, true); assert.equal(r.nValores, 3);
  assert.deepEqual(r.categorias, [{ valor: 'Media', n: 4 }, { valor: 'Alta', n: 3 }, { valor: 'Baja', n: 1 }]);
  assert.equal(detalleColumna(r), '3 categorías');
});

test('vacíos, nulos y solo espacios son «Sin categoría» y se juntan; el tab/CRLF de los extremos se recorta; el espacio duro no', () => {
  const v = ['Alta', ' Alta ', '\tAlta\r\n', '', null, '   ', '\r\n', 'Alta ', SIN_CATEGORIA, 'alta'];
  const db = crear([['c', 'TEXT']], v.map((x) => [x]));
  const r = analizarColumnas(consulta(db), 'capa', ['c']).c;
  assert.equal(r.elegible, true);
  assert.deepEqual(mapa(r), { Alta: 3, [SIN_CATEGORIA]: 5, 'Alta ': 1, alta: 1 });
  assert.equal(detalleColumna(r), '4 categorías (con vacíos)');
});

test('enteros: sirven y se cuentan como texto', () => {
  const db = crear([['cod', 'INTEGER']], [1, 2, 3, 1, 2, 3, 1].map((v) => [v]));
  const r = analizarColumnas(consulta(db), 'capa', ['cod']).cod;
  assert.equal(r.elegible, true); assert.deepEqual(mapa(r), { 1: 3, 2: 2, 3: 2 });
});

test('decimales, aunque la columna se llame INTEGER, no sirven; tampoco los binarios', () => {
  const db = crear([['d', 'REAL'], ['mixta', 'INTEGER'], ['b', 'BLOB']], [[1.5, 1, new Uint8Array([1])], [2.5, 2, new Uint8Array([2])], [1.5, 2.5, new Uint8Array([1])]]);
  const r = analizarColumnas(consulta(db), 'capa', ['d', 'mixta', 'b']);
  assert.equal(r.d.elegible, false); assert.match(r.d.motivo, /decimales/);
  assert.equal(r.mixta.elegible, false); assert.match(r.mixta.motivo, /decimales/);
  assert.equal(r.b.elegible, false); assert.match(r.b.motivo, /texto ni de enteros/);
});

test('tope: 15 valores sirven, 16 no (con el conteo exacto en el motivo), y «Sin categoría» cuenta', () => {
  const k = (n, extra = []) => [...Array.from({ length: n }, (_, i) => `V${i}`), ...extra].map((x) => [x]);
  let r = analizarColumnas(consulta(crear([['c', 'TEXT']], k(15))), 'capa', ['c']).c;
  assert.equal(r.elegible, true); assert.equal(r.nValores, 15);
  r = analizarColumnas(consulta(crear([['c', 'TEXT']], k(16))), 'capa', ['c']).c;
  assert.equal(r.elegible, false); assert.equal(r.nValores, 16); assert.equal(r.motivo, `16 valores distintos · el máximo es ${TOPE_CATEGORIAS}`);
  r = analizarColumnas(consulta(crear([['c', 'TEXT']], k(15, ['']))), 'capa', ['c']).c;
  assert.equal(r.elegible, false); assert.equal(r.nValores, 16, '15 valores + un vacío = 16 con «Sin categoría»');
  r = analizarColumnas(consulta(crear([['c', 'TEXT']], k(14, [null]))), 'capa', ['c']).c;
  assert.equal(r.elegible, true); assert.equal(r.nValores, 15);
  r = analizarColumnas(consulta(crear([['c', 'TEXT']], k(500))), 'capa', ['c']).c;
  assert.equal(r.elegible, false); assert.match(r.motivo, /^500 valores distintos/);
});

test('un solo valor, o todo vacío, no distingue categorías', () => {
  const db = crear([['u', 'TEXT'], ['v', 'TEXT']], [['X', null], ['X', ''], ['X', '  ']]);
  const r = analizarColumnas(consulta(db), 'capa', ['u', 'v']);
  assert.equal(r.u.elegible, false); assert.match(r.u.motivo, /un solo valor/);
  assert.equal(r.v.elegible, false); assert.match(r.v.motivo, /un solo valor/);
});

test('nombres de columna con comillas, espacios y acentos', () => {
  const db = crear([['Año "corte"', 'TEXT'], ['zona norte', 'TEXT']], [['2020', 'a'], ['2021', 'b'], ['2020', 'a']]);
  const r = analizarColumnas(consulta(db), 'capa', ['Año "corte"', 'zona norte']);
  assert.equal(r['Año "corte"'].elegible, true); assert.equal(r['zona norte'].elegible, true);
});

test('el valor que calcula SQLite es el mismo que valorCategoria de JavaScript, caso por caso', () => {
  const casos = ['Alta', ' Alta ', '\tx\r\n', '', null, '   ', 'Zona  norte', 'Álamo', 'alamo', ' ', 'a\tb', 7, 0, -3];
  const db = crear([['c', 'TEXT']], casos.map((x) => [x]));
  const r = analizarColumnas(consulta(db), 'capa', ['c'], 999).c;
  const esperado = {};
  for (const x of casos) esperado[valorCategoria(x)] = (esperado[valorCategoria(x)] ?? 0) + 1;
  assert.deepEqual(mapa(r), esperado);
});

// ---- el servicio (Python) cuenta igual que el navegador ----
const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const PY = `
import sys, json, sqlite3
sys.path.insert(0, sys.argv[2])
import ingesta as g
con = sqlite3.connect(sys.argv[1])
cols = [r[1] for r in con.execute('pragma table_info(capa)')]
out = {}
for c in cols:
    vals = [r[0] for r in con.execute('select "%s" from capa' % c.replace('"','""'))]
    if any(isinstance(v, (float, bytes)) for v in vals):
        out[c] = None; continue
    cuenta = {}
    for v in vals:
        k = g.valor_categoria(v); cuenta[k] = cuenta.get(k, 0) + 1
    out[c] = cuenta
print(json.dumps(out, ensure_ascii=False))
`;
const hayPython = spawnSync('python3', ['-c', 'import sys, fastapi, psycopg2, jwt'], { env: { ...process.env, DATABASE_URL: 'x', JWT_SECRET: 'x' } }).status === 0;

test('paridad navegador ↔ servicio: mismas columnas elegibles y mismos conteos (Python real)', { skip: hayPython ? false : 'sin python3 con fastapi/psycopg2/jwt' }, () => {
  const textos = ['Alta', ' Alta ', '\tAlta\r\n', '', null, '   ', 'Alta ', SIN_CATEGORIA, 'alta', 'Álamo', 'alamo', 'Zona  norte', 'ß', 'İ', '日本', 'á'];
  const columnas = [['txt', 'TEXT'], ['ent', 'INTEGER'], ['dec', 'REAL'], ['id', 'INTEGER'], ['uno', 'TEXT'], ['poco', 'TEXT']];
  const filas = textos.map((t, i) => [t, i % 4, i + 0.5, i, 'X', i % 3 === 0 ? 'a' : i % 3 === 1 ? null : 'b']);
  const db = crear(columnas, filas);
  const js = analizarColumnas(consulta(db), 'capa', columnas.map((c) => c[0]));
  const archivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'paridad_')), 'capa.sqlite');
  fs.writeFileSync(archivo, db.export());
  const r = spawnSync('python3', ['-I', '-c', PY, archivo, path.join(RAIZ, 'servicio-procesos')], { env: { ...process.env, DATABASE_URL: 'x', JWT_SECRET: 'x', PYTHONPATH: '' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const py = JSON.parse(r.stdout);
  for (const [c] of columnas) {
    const pyElegible = py[c] !== null && Object.keys(py[c]).length >= 2 && Object.keys(py[c]).length <= TOPE_CATEGORIAS;
    assert.equal(js[c].elegible, pyElegible, `${c}: elegible`);
    if (pyElegible) assert.deepEqual(mapa(js[c]), py[c], `${c}: conteos`);
  }
  assert.equal(js.txt.nValores, 11, 'Alta, Sin categoría, Alta+NBSP, alta, Álamo, alamo, «Zona  norte», ß, İ, 日本, a+acento combinado');
  assert.equal(js.dec.elegible, false); assert.equal(py.dec, null);
  assert.equal(js.id.elegible, false); assert.equal(js.id.nValores, 16);          // un identificador (16 valores) no sirve; Python lo cuenta igual
  assert.equal(Object.keys(py.id).length, 16);
  assert.equal(js.uno.elegible, false); assert.equal(Object.keys(py.uno).length, 1);
});
