// Reportes del Auditor (R1 bitácora, R2 expediente, R3 corte): cabecera, huella SHA-256, tope de filas, 0 registros, CSV/XLSX/PDF.
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-r1-reportes-auditor.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { construirReporte, aCsvReporte, hojasXlsx, pdfDeReporte, sha256Hex, textoCanonico, envolver, anchosColumnas, TOPE_FILAS } from '../src/lib/sesim/reportes.js';
import { filtrarEventos, textoFiltros, reporteR1, reporteR2, reporteR3 } from '../src/components/perfiles/auditora/reportesAuditor.js';
import { deOperativa, deCatalogo } from '../src/components/perfiles/administradora/eventosBitacora.js';

// ———— Datos inventados para probar la lógica; no son datos del SESIM ————
const SESION = { nombre: 'Persona de prueba', perfil: 'auditor' };
const COLS = ['Fecha', 'Evento', 'Nota'];
const filas = (n) => Array.from({ length: n }, (_, i) => [`2026-01-${String((i % 28) + 1).padStart(2, '0')}`, `Evento ${i} con acentos áéíóú ñ «comillas» – y una frase larga para obligar al PDF a envolver la línea`, i % 3 ? '' : 'Nota, con coma y "comillas"']);
const base = (o = {}) => ({ codigo: 'RX', titulo: 'Reporte de prueba', generadoPor: 'Auditor · Prueba', ahora: new Date('2026-12-14T18:00:00Z'), alcance: 'a', origen: 'b', columnas: COLS, filas: filas(5), ...o });

test('la huella es determinista, no depende de la hora y cambia si cambia un dato', async () => {
  const a = await construirReporte(base()); const b = await construirReporte(base({ ahora: new Date('2027-01-01T00:00:00Z') }));
  assert.equal(a.huella, b.huella);
  assert.match(a.huella, /^[0-9a-f]{64}$/);
  const f = filas(5); f[2][1] = 'otro texto';
  assert.notEqual((await construirReporte(base({ filas: f }))).huella, a.huella);
  assert.equal(a.huella, await sha256Hex(textoCanonico(COLS, a.filas)));
});

test('CSV: cabecera arriba, datos al centro, control abajo, y la huella se puede recalcular desde el propio CSV', async () => {
  const rep = await construirReporte(base({ filas: filas(7) }));
  const csv = aCsvReporte(rep);
  const L = csv.split('\n');
  assert.ok(L[0].startsWith('Reporte,RX'));
  assert.ok(L.some((l) => l.startsWith('Generado por,')));
  assert.ok(L.at(-2).startsWith('CONTROL,SHA-256 de los datos,'));
  assert.equal(L.at(-2).split(',')[2], rep.huella);
  // Se recalcula la huella leyendo solo el bloque de datos del CSV
  const i = L.indexOf(COLS.join(','));
  const datos = [];
  for (let k = i + 1; L[k] !== ''; k += 1) {
    const celdas = []; let cur = ''; let q = false;
    const lin = L[k];
    for (let c = 0; c < lin.length; c += 1) {
      const ch = lin[c];
      if (ch === '"') { if (q && lin[c + 1] === '"') { cur += '"'; c += 1; } else q = !q; }
      else if (ch === ',' && !q) { celdas.push(cur); cur = ''; } else cur += ch;
    }
    celdas.push(cur); datos.push(celdas);
  }
  assert.equal(datos.length, 7);
  assert.equal(await sha256Hex(textoCanonico(COLS, datos)), rep.huella);
});

test('tope de filas: el reporte lo dice en la cabecera, en los avisos y en el control (nunca se corta en silencio)', async () => {
  const rep = await construirReporte(base({ topes: [`capas e instrumentos (${TOPE_FILAS} filas)`] }));
  assert.equal(rep.incompleto, true);
  assert.match(rep.avisos[0], /Reporte incompleto por tope de filas/);
  assert.match(rep.cabecera.at(-1)[1], /\(tope\)/);
  assert.match(aCsvReporte(rep), /AVISO,"Reporte incompleto por tope/);
  assert.ok(hojasXlsx(rep).find((h) => h.nombre === 'Control').filas.some((f) => f[0] === 'Aviso'));
  const ok = await construirReporte(base());
  assert.equal(ok.incompleto, false); assert.equal(ok.avisos.length, 0);
});

test('una fuente que no se pudo leer también marca el reporte como incompleto', async () => {
  const rep = await construirReporte(base({ fallas: ['bitacora_catalogos: 500'] }));
  assert.equal(rep.incompleto, true); assert.match(rep.avisos[0], /no se pudo leer bitacora_catalogos/);
});

test('0 registros: se genera igual, con aviso, huella y los tres formatos', async () => {
  const rep = await construirReporte(base({ filas: [] }));
  assert.equal(rep.n, 0); assert.match(rep.avisos[0], /^0 registros/);
  assert.match(rep.huella, /^[0-9a-f]{64}$/);
  assert.ok(aCsvReporte(rep).includes('CONTROL,Registros,0'));
  assert.equal(hojasXlsx(rep)[0].filas.length, 1);
  const pdf = pdfDeReporte(rep);
  assert.equal(Buffer.from(pdf.slice(0, 5)).toString(), '%PDF-');
});

function validarPdf(bytes) {
  const t = Buffer.from(bytes).toString('latin1');
  assert.ok(t.startsWith('%PDF-1.4')); assert.ok(t.trimEnd().endsWith('%%EOF'));
  const x = Number(/startxref\n(\d+)/.exec(t)[1]);
  assert.equal(t.slice(x, x + 4), 'xref');
  const n = Number(/xref\n0 (\d+)/.exec(t.slice(x))[1]);
  const offs = [...t.slice(x).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
  assert.equal(offs.length, n - 1);
  offs.forEach((o, k) => assert.equal(t.slice(o, o + `${k + 1} 0 obj`.length), `${k + 1} 0 obj`, `el objeto ${k + 1} está en su desplazamiento`));
  return { paginas: Number(/\/Count (\d+)/.exec(t)[1]) };
}

test('PDF: estructura válida, varias páginas, y (si hay poppler) el texto con acentos y todas las filas', async () => {
  const rep = await construirReporte(base({ filas: filas(120), topes: ['x'] }));
  const bytes = pdfDeReporte(rep);
  const { paginas } = validarPdf(bytes);
  assert.ok(paginas > 1);
  const dir = mkdtempSync(join(tmpdir(), 'pdf-')); const f = join(dir, 'r.pdf'); writeFileSync(f, bytes);
  let texto = null;
  try { texto = execFileSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' }); } catch { /* sin poppler: solo estructura */ }
  if (texto) {
    assert.ok(texto.includes('áéíóú ñ «comillas» – y'));
    assert.equal((texto.match(/Evento \d+ con acentos/g) ?? []).length, 120);
    assert.ok(texto.includes(rep.huella.slice(0, 32)) && texto.includes(rep.huella.slice(32)));
    assert.match(texto, /Reporte incompleto por tope de filas/);
    assert.ok(texto.includes(`Página ${paginas} de ${paginas}`));
  }
});

test('envolver y anchos: nada excede el ancho de la página', () => {
  envolver('una palabra extremadamente_larga_sin_espacios_que_hay_que_cortar y otra', 12).forEach((l) => assert.ok(l.length <= 12));
  const w = anchosColumnas(Array.from({ length: 9 }, (_, i) => `Columna ${i}`), [Array.from({ length: 9 }, () => 'x'.repeat(80))]);
  assert.ok(w.reduce((s, x) => s + x, 0) + 2 * 8 <= 160);
});

// ———— R1 ————
const op = (id, operacion, cuando, extra = {}) => ({ id, tabla: 'capa', recurso_id: 'CAPA-T1', titulo: 'Capa de prueba', operacion, creado_en: cuando, actor_id_usuario: 'u-cap', actor_nombre: 'Cap Uno', rol: 'capturista', ...extra });
const OPERATIVA = [
  op(1, 'nuevo', '2026-03-01T15:00:00Z'), op(2, 'envio', '2026-03-02T15:00:00Z'),
  op(3, 'rechazo', '2026-03-03T15:00:00Z', { actor_id_usuario: 'u-adm', actor_nombre: 'Adm Uno', rol: 'administrador', comentario_admin: 'Falta la ficha' }),
  op(4, 'envio', '2026-03-10T15:00:00Z'),
  op(5, 'aprobacion', '2026-03-11T15:00:00Z', { actor_id_usuario: 'u-adm', actor_nombre: 'Adm Uno', rol: 'administrador' }),
  op(6, 'publicacion', '2026-03-12T15:00:00Z', { actor_id_usuario: 'u-tit', actor_nombre: 'Tit Uno', rol: 'administrador_titular' }),
  { ...op(7, 'nuevo', '2026-03-05T15:00:00Z'), tabla: 'instrumento_origen', recurso_id: 'INS-T1', titulo: 'Instrumento de prueba' },
];
const CATALOGOS = [
  { id: 1, tabla: 'indicador', recurso_id: 'IND-T1', accion: 'INSERT', creado_en: '2026-03-01T16:00:00Z', actor_id_usuario: 'u-adm', actor_nombre: 'Adm Uno', rol: 'administrador', datos_previos: null, datos_nuevos: { estatus_aprobado: false } },
  { id: 2, tabla: 'indicador', recurso_id: 'IND-T1', accion: 'UPDATE', creado_en: '2026-03-04T16:00:00Z', actor_id_usuario: 'u-tit', actor_nombre: 'Tit Uno', rol: 'administrador_titular', datos_previos: { estatus_aprobado: false }, datos_nuevos: { estatus_aprobado: true } },
  { id: 3, tabla: 'capa_indicador', recurso_id: 'CAPA-T1|IND-T1', accion: 'INSERT', creado_en: '2026-03-06T16:00:00Z', actor_id_usuario: 'u-adm', actor_nombre: 'Adm Uno', rol: 'administrador' },
];
const EVENTOS = [...OPERATIVA.map((r) => deOperativa(r, null)), ...CATALOGOS.map((r) => deCatalogo(r, null))].sort((a, b) => String(b.cuando).localeCompare(String(a.cuando)));

test('R1: las frases salen siempre en tercera persona (aunque quien lee sea quien hizo el evento)', () => {
  assert.ok(EVENTOS.every((e) => !/^(Creaste|Enviaste|Validaste|Publicaste|Devolviste)/.test(e.frase)));
  assert.ok(EVENTOS.some((e) => /^Cap Uno creó la capa CAPA-T1/.test(e.frase)));
});

test('R1: filtros de fecha (incluyentes), tipo, perfil y estado', () => {
  assert.equal(filtrarEventos(EVENTOS, {}).length, EVENTOS.length);
  const marzo = filtrarEventos(EVENTOS, { desde: '2026-03-02', hasta: '2026-03-04' });
  assert.ok(marzo.length > 0 && marzo.every((e) => { const d = new Date(e.cuando); const s = `2026-03-${String(d.getDate()).padStart(2, '0')}`; return s >= '2026-03-02' && s <= '2026-03-04'; }));
  assert.equal(filtrarEventos(EVENTOS, { tipo: 'instrumentos' }).length, 1);
  assert.ok(filtrarEventos(EVENTOS, { perfil: 'Capturista' }).every((e) => e.quien.rol === 'Capturista'));
  assert.equal(filtrarEventos(EVENTOS, { estado: 'devuelta' }).length, 1);
  assert.deepEqual(textoFiltros({}), ['Fechas: sin acotar', 'Tipo: todos', 'Perfil: todos', 'Estado: todos']);
});

test('R1: el reporte trae solo lo filtrado, deja constancia de los filtros, del tope y de las fuentes caídas', async () => {
  const filtros = { estado: 'devuelta' };
  const rep = await reporteR1({ eventos: EVENTOS, filtros, topes: ['capas e instrumentos (5000 filas)'], fallas: ['cuentas (500)'], sesion: SESION, leidoEn: new Date('2026-12-14T18:00:00Z') });
  assert.equal(rep.n, 1);
  assert.match(rep.filas[0][5], /^Adm Uno devolvió la capa CAPA-T1/);
  assert.match(rep.filas[0][7], /Motivo: Falta la ficha/);
  assert.ok(rep.cabecera.some(([k, v]) => k === 'Filtros' && v.includes('Estado: Devuelta')));
  assert.ok(rep.cabecera.some(([k]) => k === 'Datos leídos del servidor'));
  assert.equal(rep.avisos.length, 2);
  const vacio = await reporteR1({ eventos: EVENTOS, filtros: { desde: '2030-01-01' }, sesion: SESION });
  assert.equal(vacio.n, 0); assert.match(vacio.avisos[0], /^0 registros/);
});

// ———— R2 y R3 ————
const D = {
  capas: [{ id: 'CAPA-T1', titulo: 'Capa de prueba', estatus: 'vigente_publico' }, { id: 'CAPA-T2', titulo: 'Capa en borrador', estatus: 'borrador' }],
  instrumentos: [{ id: 'INS-T1', clave: 'CLV-T1', nombre: 'Instrumento de prueba', estatus: 'revision', activo: true }],
  indicadores: [{ id: 'IND-T1', nombre: 'Indicador de prueba', estatus_aprobado: true, activo: true }, { id: 'IND-T2', nombre: 'Indicador sin aprobar', estatus_aprobado: false, activo: true }],
  ejes: [{ id: 1, nombre: 'Eje de prueba' }], capaInd: [{ id_capa: 'CAPA-T1', id_indicador: 'IND-T1' }], indInst: [{ id_indicador: 'IND-T1', id_instrumento: 'INS-T1' }], indEje: [{ id_indicador: 'IND-T1', id_eje: 1 }],
  operativa: OPERATIVA, catalogos: CATALOGOS, fallas: [],
};

test('R2: recorrido y vínculos de una capa, con devoluciones, y sin tope', async () => {
  const rep = await reporteR2({ tipo: 'capa', id: 'CAPA-T1', d: D, sesion: SESION });
  const rec = rep.filas.filter((f) => f[0] === 'Recorrido'); const vin = rep.filas.filter((f) => f[0] === 'Vinculado a');
  assert.ok(rec.length >= 6);
  assert.deepEqual(rec.map((f) => f[2]).slice(0, 3), ['Subida', 'Enviada a revisión', 'Devuelta']);
  assert.ok(rec.some((f) => f[2] === 'Devuelta' && f[5].includes('Falta la ficha')));
  assert.ok(vin.some((f) => f[2] === 'Indicador IND-T1') && vin.some((f) => f[2] === 'Instrumento CLV-T1'));
  assert.ok(rep.cabecera.some(([k, v]) => k === 'Estado actual' && v.startsWith('Publicada')));
  assert.ok(rep.cabecera.some(([k, v]) => k === 'Pasos principales / devoluciones' && /\/ 1$/.test(v)));
  assert.equal(rep.incompleto, false);
  const tope = await reporteR2({ tipo: 'capa', id: 'CAPA-T1', d: { ...D, operativa: Array.from({ length: TOPE_FILAS }, (_, i) => ({ id: i, tabla: 'x', recurso_id: 'x' })) }, sesion: SESION });
  assert.equal(tope.incompleto, true);
  const sin = await reporteR2({ tipo: 'capa', id: 'CAPA-T2', d: D, sesion: SESION });
  assert.equal(sin.n, 0); assert.match(sin.avisos[0], /^0 registros/);
});

test('R3: una fila por capa, instrumento e indicador; quién y cuándo; XLSX con una hoja por tipo', async () => {
  const rep = await reporteR3({ d: D, sesion: SESION });
  assert.equal(rep.n, 2 + 1 + 2);
  const c = rep.filas.find((f) => f[1] === 'CAPA-T1');
  assert.equal(c[3], 'Publicada'); assert.equal(c[4], 'Sí'); assert.equal(c[5], 'Cap Uno'); assert.equal(c[7], 'Adm Uno'); assert.equal(c[9], 'Tit Uno'); assert.equal(c[11], '1'); assert.equal(c[12], '1'); assert.equal(c[14], '');
  const i = rep.filas.find((f) => f[1] === 'IND-T1');
  assert.equal(i[3], 'Aprobado'); assert.equal(i[5], 'Adm Uno'); assert.equal(i[7], 'Tit Uno'); assert.equal(i[12], ''); assert.equal(i[14], '1');
  assert.equal(rep.filas.find((f) => f[1] === 'CLV-T1')[3], 'En revisión');
  const hojas = hojasXlsx(rep);
  assert.deepEqual(hojas.map((h) => h.nombre), ['Capa', 'Instrumento', 'Indicador', 'Control']);
  assert.equal(hojas.slice(0, 3).reduce((s, h) => s + h.filas.length - 1, 0), rep.n);
  assert.match(rep.cabecera.find(([k]) => k === 'Corte')[1], /no es una reconstrucción/);
});
