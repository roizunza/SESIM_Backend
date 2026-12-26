// Bloque 3 · Paso 3 (23-dic-2026): cierre del front. R4 con mediciones (ver también pruebas-r4), motor de reportes (fecha de México, sin «Registros» duplicado,
// cortes de palabra), texto de la ficha del indicador según la 263, guías de los cuatro perfiles y limpieza D9 (nadie importa operacion.js).
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-b3p3-cierre-front.test.mjs
// Las rutas se arman con fileURLToPath y el texto se lee sin CR, para que pasen igual en Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { construirReporte, hojasXlsx, aCsvReporte, pdfDeReporte, envolver, anchosColumnas, nombreArchivo, fechaArchivo, TOPE_FILAS } from '../src/lib/sesim/reportes.js';
import { medidor, RECOMENDADOS, DATOS_PARA_TITULAR } from '../src/components/perfiles/administradora/reglasFichaIndicador.js';
import { TIPOS_DEVOLUCION, NOMBRE_TIPO, ESTADO_DEVOLUCION } from '../src/lib/sesim/reporteDevoluciones.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url)).replace(/\\/g, '/');
const leer = (rel) => readFileSync(join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');
const archivos = (dir = SRC, acc = []) => {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) archivos(p, acc);
    else if (/\.(jsx?|tsx?)$/.test(n)) acc.push(p);
  }
  return acc;
};

/* ---------- 1 · R4 con mediciones (lo demás está en pruebas-r4-reporte-devoluciones) ---------- */
test('R4: el tipo «Mediciones» está en el selector, en las etiquetas y la nota de «sin seguimiento» ya las incluye', () => {
  assert.deepEqual(TIPOS_DEVOLUCION.map((t) => t.id), ['', 'capa', 'instrumento', 'indicador', 'medicion']);
  assert.equal(TIPOS_DEVOLUCION.find((t) => t.id === 'medicion').titulo, 'Mediciones');
  assert.equal(NOMBRE_TIPO.medicion, 'Medición');
  assert.match(ESTADO_DEVOLUCION.sin_seguimiento.nota, /medición/);
  const t = leer('components/perfiles/auditora/CajonReportes.jsx');
  assert.doesNotMatch(t, /Las mediciones no entran/);
  assert.match(t, /indicadores y mediciones devueltos/);
  assert.doesNotMatch(leer('components/perfiles/auditora/reportesAuditor.js'), /Mediciones y los demás dictámenes \(no tienen plazo definido\)/);
});

/* ---------- 2 · Motor de reportes (R1–R5) ---------- */
const REP = async (extra = {}) => construirReporte({
  codigo: 'R4', titulo: 'Devoluciones y plazos', generadoPor: 'Auditor · Prueba', ahora: new Date('2026-12-24T03:30:00Z'), alcance: 'a', origen: 'o',
  columnas: ['Tipo', 'Destinatario'], filas: [['Medición', 'Administrador']], ...extra,
});

test('el nombre del archivo lleva la fecha de Ciudad de México, no la de UTC', async () => {
  // 23-dic 21:30 en México = 24-dic 03:30 UTC: el archivo debe decir 23.
  const rep = await REP();
  assert.equal(rep.generado.slice(0, 10), '2026-12-24');
  assert.equal(nombreArchivo(rep, 'pdf'), 'r4_devoluciones_y_plazos_2026-12-23.pdf');
  assert.equal(nombreArchivo(rep, 'csv'), 'r4_devoluciones_y_plazos_2026-12-23.csv');
  assert.equal(fechaArchivo('2026-12-23T18:00:00Z'), '2026-12-23');
  assert.equal(fechaArchivo('2026-12-23T05:59:59Z'), '2026-12-22', 'justo antes de la medianoche de México');
  assert.equal(fechaArchivo('2026-12-23T06:00:00Z'), '2026-12-23');
});

test('la hoja Control del XLSX trae «Registros» una sola vez (también con tope) y el CSV conserva su línea de control', async () => {
  const filasControl = (rep) => hojasXlsx(rep).find((h) => h.nombre === 'Control').filas;
  const normal = await REP();
  assert.equal(filasControl(normal).filter((f) => f[0] === 'Registros').length, 1);
  assert.deepEqual(filasControl(normal).find((f) => f[0] === 'Registros'), ['Registros', '1']);
  const cero = await REP({ filas: [] });
  assert.equal(filasControl(cero).filter((f) => f[0] === 'Registros').length, 1);
  const tope = await REP({ filas: [['Capa', 'x']], topes: ['hay más'] });
  assert.deepEqual(filasControl(tope).filter((f) => f[0] === 'Registros'), [['Registros', '1 (tope)']]);
  assert.equal(filasControl(normal).filter((f) => f[0] === 'SHA-256 de los datos').length, 1);
  assert.ok(aCsvReporte(cero).includes('CONTROL,Registros,0'));
  assert.ok(TOPE_FILAS > 0);
});

test('envolver: una palabra larga se parte con guion en trozos parejos y ningún trozo pasa del ancho ni queda una letra suelta', () => {
  for (const [palabra, ancho] of [['Administrador', 9], ['instrumentos', 8], ['Administrador', 12], ['Infraestructura', 10]]) {
    const ls = envolver(palabra, ancho);
    assert.ok(ls.length > 1, `${palabra}/${ancho} se parte`);
    ls.forEach((l) => assert.ok(l.length <= ancho, `${palabra}/${ancho}: «${l}» mide ${l.length}`));
    assert.equal(ls.join('').replaceAll('-', ''), palabra.replaceAll('-', ''), 'no se pierde ni se inventa ninguna letra');
    assert.ok(ls.every((l) => l.replace('-', '').length >= 3), `${palabra}/${ancho}: sin fragmentos de 1-2 letras (${ls.join(' | ')})`);
    ls.slice(0, -1).forEach((l) => assert.ok(l.endsWith('-'), 'cada trozo menos el último termina en guion'));
  }
  assert.deepEqual(envolver('Administrador', 9), ['Adminis-', 'trador']);
  assert.deepEqual(envolver('una frase corta', 30), ['una frase corta']);
  assert.deepEqual(envolver('', 10), ['']);
  // el texto antes y después de la palabra partida se conserva
  assert.equal(envolver('el Administrador del instrumento', 9).join(' ').replace(/- /g, ''), 'el Administrador del instrumento'.replace(/ (?=[a-z])/g, ' '));
});

test('envolver: un UUID o una clave con separadores se corta después de un separador, sin guiones dobles y sin trozos sueltos', () => {
  const id = '86820eb2-38aa-4864-abe8-b7b65f8922f9';
  assert.deepEqual(envolver(id, 20), ['86820eb2-38aa-4864-', 'abe8-b7b65f8922f9']);
  for (const ancho of [8, 10, 12, 16, 20, 30]) {
    const ls = envolver(id, ancho);
    ls.forEach((l) => assert.ok(l.length <= ancho, `ancho ${ancho}: «${l}»`));
    assert.equal(ls.join(''), id.length <= ancho ? id : ls.join(''));
    assert.equal(ls.join('').replaceAll('-', ''), id.replaceAll('-', ''), `ancho ${ancho}: no se pierde ni se inventa nada`);
    assert.doesNotMatch(ls.join('|'), /--/, `ancho ${ancho}: sin guion doble`);
  }
  assert.deepEqual(envolver('CAP-2026/A-1', 40), ['CAP-2026/A-1']);
  const larga = envolver('extremadamente_larga_sin_espacios', 12);
  larga.forEach((l) => assert.ok(l.length <= 12 && l.replace(/[-_]/g, '').length >= 3, `«${l}»`));
  assert.equal(larga.join('').replaceAll('-', ''), 'extremadamente_larga_sin_espacios');
});

test('anchosColumnas: antes de partir una palabra normal le quita espacio a las columnas con texto corrido', () => {
  const cols = ['Tipo', 'ID', 'Título u objeto', 'Motivo de la devolución', 'Destinatario', 'Estado'];
  const filas = [['Medición', 'abc-123', 'Indicador de movilidad · Calkiní · 2026-T1', 'x '.repeat(90).trim(), 'Administrador', 'Sin seguimiento']];
  const w = anchosColumnas(cols, filas);
  assert.ok(w[4] >= 'Administrador'.length, `Destinatario conserva su palabra entera (ancho ${w[4]})`);
  assert.ok(w[5] >= 'seguimiento'.length);
  assert.ok(w.reduce((s, x) => s + x, 0) + 2 * (cols.length - 1) <= 160, 'la tabla sigue cabiendo en la página');
});

test('anchosColumnas con cuantil 0.9: una clave de 8 letras que aparece en pocas filas no se parte si cabe (R5: «Accgir01»)', () => {
  const filas = [...Array.from({ length: 95 }, () => ['Im29', 'Indicador corto']), ...Array.from({ length: 5 }, () => ['Accgir01', 'Indicador largo de ejemplo'])];
  const w = anchosColumnas(['ID', 'Indicador'], filas, 160, 0.9);
  assert.ok(w[0] >= 8, `ancho de ID ${w[0]}`);
  assert.equal(envolver('Accgir01', w[0]).length, 1);
  // si de plano no cabe, se baja (nunca se pasa del ancho de la página)
  const estrecho = anchosColumnas(['ID', 'Indicador'], filas, 12, 0.9);
  assert.ok(estrecho.reduce((s, x) => s + x, 0) + 2 <= 14 || estrecho.every((x) => x <= 6));
});

test('PDF de R4 y de R5: «Administrador» e «instrumentos» salen enteros cuando hay espacio, sin «Administrador / r»', async () => {
  const r4 = await REP({
    columnas: ['Tipo', 'ID', 'Título u objeto', 'Motivo de la devolución', 'Devuelta el', 'Devuelta por', 'Destinatario', 'Fecha límite', 'Días hábiles', 'Estado', 'Estado en la tabla', 'Decisión (quién y cuándo)'],
    filas: [['Medición', 'a1b2c3', 'Indicador de movilidad · Calkiní · 2026-T1', 'Falta el anexo que respalda el dato '.repeat(4), '2026-12-20', 'Administrador Titular', 'Administrador', '2027-01-06', '5', 'Pendiente', 'Pendiente', 'No aplica']],
  });
  const t = Buffer.from(pdfDeReporte(r4)).toString('latin1');
  assert.match(t, /Administrador/);
  assert.doesNotMatch(t, /Administrado\s*\)\s*Tj[\s\S]{0,40}\(\s*r\s*\)\s*Tj/, 'sin «Administrado» + «r» en dos líneas');
});

/* ---------- 3 · Ficha del indicador (263) ---------- */
test('ficha del indicador: el medidor dice que cuatro datos bloquean el envío y solo «Nivel estatal» es opcional', () => {
  assert.deepEqual(DATOS_PARA_TITULAR, ['unidad_medida', 'base_medicion', 'frecuencia_medicion', 'tipo_meta']);
  const m = medidor({});
  assert.equal(m.totalParaEnviar, 4);
  assert.equal(m.nParaEnviar, 0);
  assert.equal(m.recomendados.filter((r) => !r.bloquea).map((r) => r.clave).join(), 'nivel_estatal');
  assert.equal(RECOMENDADOS.length, 5);
  const lleno = medidor({ unidad_medida: 'porcentaje', base_medicion: 'x', frecuencia_medicion: 'anual', tipo_meta: 'absoluta', nivel_estatal: false });
  assert.equal(lleno.nParaEnviar, 4, '«Nivel estatal» en «No» no resta: es opcional');
  assert.equal(lleno.nRecomendados, 4);
  const j = leer('components/perfiles/administradora/FichaIndicador.jsx');
  assert.doesNotMatch(j, /se recomiendan; no bloquean|Recomendados ·/);
  assert.match(j, /Datos para enviar a revisión · \{m\.nParaEnviar\} de \{m\.totalParaEnviar\}/);
  assert.match(j, /necesario para enviar/);
  assert.match(j, /opcional/);
});

/* ---------- 4 · Guías de los cuatro perfiles ---------- */
const GUIAS = {
  administrador: leer('components/perfiles/administradora/AdministradorLayout.jsx'),
  capturista: leer('components/perfiles/capturista/CapturistaLayout.jsx'),
  auditor: leer('components/perfiles/auditora/AuditorLayout.jsx'),
};
const bloqueGuia = (t, desde) => t.slice(t.indexOf(desde), t.indexOf('\n];', t.indexOf(desde)));

test('guías: ninguna habla de simulaciones, de la cuenta vieja ni de «siguiente entrega»', () => {
  for (const [perfil, t] of Object.entries(GUIAS)) {
    assert.doesNotMatch(bloqueGuia(t, perfil === 'administrador' ? 'const pasosGuia' : 'const PASOS_GUIA'), /simulaci|sesimadminvip|siguiente entrega|siguiente bloque/i, perfil);
  }
});

test('guía del Administrador y del Titular: «Datos» con lo que hace cada uno, plazo real de 10 días hábiles con calendario y reapertura solo del Titular', () => {
  const g = bloqueGuia(GUIAS.administrador, 'const pasosGuia');
  assert.match(GUIAS.administrador, /pasos=\{pasosGuia\(sesion\?\.perfil === 'administrador_titular'\)\}/);
  const [parteTitular, parteAdmin] = [g.slice(g.indexOf('titular\n    ? { id: \'datos\''), g.indexOf(': { id: \'datos\'')), g.slice(g.indexOf(': { id: \'datos\''), g.indexOf("{ id: 'reglas'"))];
  // Administrador: captura y envía
  for (const f of [/no lo cubre/, /Oficio, Reporte, Documento técnico o Fotografía/, /un solo anexo/, /borrador/, /10 días hábiles/, /solo el Titular la reabre/, /no validas ni publicas/]) assert.match(parteAdmin, f);
  // Titular: valida, devuelve con nota obligatoria, publica provisional, reabre
  for (const f of [/Validar/, /Devolver con nota/, /la nota es obligatoria/, /10 días hábiles reales/, /días inhábiles del calendario/, /de forma provisional/, /pendiente de la Secretaría/, /solo tú la reabres/, /Cuatro ojos/]) assert.match(parteTitular, f);
  assert.match(g, /Cuatro ojos: quien envió o capturó algo no lo valida ni lo publica/);
  assert.match(g, /sin los días inhábiles del calendario/);
});

test('guía del Capturista: solo capas (las mediciones las captura el Administrador) y plazo con días hábiles', () => {
  const g = bloqueGuia(GUIAS.capturista, 'const PASOS_GUIA_TODOS');
  assert.match(g, /las mediciones de los indicadores no pasan por ti, las captura el Administrador/);
  assert.match(g, /10 días hábiles \(lunes a viernes, sin los días inhábiles del calendario\)/);
  assert.doesNotMatch(g, /Datos/);
});

test('guía del Auditor: reportes R1 a R5 completos (R4 con mediciones, R5 al momento de descargar con semáforo) y aclara que no captura mediciones', () => {
  const g = bloqueGuia(GUIAS.auditor, 'const PASOS_GUIA');
  for (const r of ['R1', 'R2', 'R3', 'R4', 'R5']) assert.match(g, new RegExp(`marca: '${r}'`));
  assert.match(g, /R4[\s\S]*capas, instrumentos, indicadores y mediciones/);
  assert.match(g, /vencidas se calculan al consultar y no se modifica nada/);
  assert.match(g, /R5[\s\S]*semáforo[\s\S]*en el momento de descargar/);
  assert.match(g, /Las mediciones las captura el Administrador y las revisa el Titular/);
});

/* ---------- 5 · Limpieza D9 ---------- */
test('D9: AdminMapViewer ya no registra accesos locales y BitacoraPagina ya no trae la bitácora general simulada', () => {
  assert.doesNotMatch(leer('components/geovisor/AdminMapViewer.jsx'), /registrarAcceso|sesim\/operacion/);
  const b = leer('pages/BitacoraPagina.jsx');
  assert.doesNotMatch(b, /BitacoraGeneral|useOperacion|operacion/);
  assert.match(b, /<MiHistorial \/>/);
  assert.match(b, /<BitacoraAdmin \/>/);
  assert.match(b, /<Navigate to="\/admin" replace \/>/);
});

test('D9: ningún archivo de src ni de scripts (fuera del propio operacion.js) lo importa, ni por import estático ni dinámico', () => {
  const raizFront = join(SRC, '..').replace(/\\/g, '/');
  const todos = [...archivos(), ...readdirSync(join(raizFront, 'scripts')).filter((n) => /\.(mjs|js)$/.test(n)).map((n) => join(raizFront, 'scripts', n))];
  const malos = todos.filter((p) => !p.replace(/\\/g, '/').endsWith('lib/sesim/operacion.js')
    && !p.replace(/\\/g, '/').endsWith('scripts/pruebas-b3p3-cierre-front.test.mjs')
    && /(?:from\s+|import\(\s*|require\(\s*)['"][^'"]*\/operacion(?:\.js)?['"]/.test(readFileSync(p, 'utf8')));
  assert.deepEqual(malos.map((p) => p.replace(/\\/g, '/').slice(raizFront.length + 1)), []);
});
