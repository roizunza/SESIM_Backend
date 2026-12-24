// Bloque 2 · Paso 3B (front): reporte R4 «Devoluciones y plazos» del Auditor (lee api.fn_reporte_devoluciones, migración 264).
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-r4-reporte-devoluciones.test.mjs
// Cuatro partes: (1) lógica pura de etiquetas y filas; (2) lectura paginada con un cliente falso (max-rows, tope, duplicados, errores);
// (3) flujo contra el backend de demostración (que imita la 264: solo Auditor, filtros, estados al vuelo) con el mismo cliente que usa la interfaz;
// (4) cableado del front. Todo con datos inventados; las fechas se calculan respecto de hoy (hora de Ciudad de México), así que la prueba no caduca.
// Las rutas se arman con fileURLToPath y el texto se lee sin CR, para que pasen igual en Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { crearCliente } from '../src/lib/sesim/supabase.js';
import { TOPE_FILAS, aCsvReporte, hojasXlsx, pdfDeReporte } from '../src/lib/sesim/reportes.js';
import { leerDevoluciones, TAM_PAGINA, etiquetaEstado, vencidaSinAnotar, fechaCalendario, resumenPorEstado, textoEstado, ESTADO_DEVOLUCION, ORDEN_ESTADOS } from '../src/lib/sesim/reporteDevoluciones.js';
import { filaR4, reporteR4, textoFiltrosR4 } from '../src/components/perfiles/auditora/reportesAuditor.js';
import { crearServidorDemo } from './demo/servidorDemo.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url)).replace(/\\/g, '/');
const leer = (rel) => readFileSync(join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');
const codigo = (rel) => leer(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const ANON = 'anon-demo';
const SESION = { nombre: 'Auditora de prueba' };

const hoyMx = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const sumarDia = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const esHabil = (iso) => { const d = new Date(`${iso}T00:00:00Z`).getUTCDay(); return d >= 1 && d <= 5; };
/** La fecha que queda `n` días hábiles después de hoy (sin días inhábiles registrados, como en la demostración vacía). */
const habilesDespues = (n) => { let f = hoyMx(); let k = 0; while (k < n) { f = sumarDia(f, 1); if (esHabil(f)) k += 1; } return f; };
const haceDias = (n) => new Date(Date.now() - n * 864e5).toISOString();

const fila = (o = {}) => ({
  id_dictamen: `d-${Math.random().toString(36).slice(2)}`, tipo: 'capa', objeto_id: 'CAP-1', titulo: 'Capa de prueba', motivo: 'Falta la fuente', devuelto_en: '2026-12-20T16:00:00Z', devuelto_por: 'Titular de prueba',
  id_destinatario: 'u1', destinatario: 'Capturista de prueba', fecha_limite: '2026-12-30', dias_habiles_restantes: 4, estado: 'pendiente', estado_guardado: 'pendiente', decidido_en: null, decidido_por: null, ...o,
});

/* ---------- 1 · Lógica pura ---------- */
test('estados: los siete que da la 264 tienen texto y nota; «vencida» se distingue de lo guardado y se dice con palabras', () => {
  for (const k of ['pendiente', 'retomada', 'atendida', 'descartada', 'vencida', 'sin_seguimiento', 'sin_plazo']) {
    assert.ok(ESTADO_DEVOLUCION[k].texto && ESTADO_DEVOLUCION[k].nota, k);
    assert.ok(ORDEN_ESTADOS.includes(k), `${k} está en el orden del resumen`);
  }
  assert.equal(textoEstado('algo_nuevo'), 'algo_nuevo', 'un estado que el front no conoce se muestra tal cual, no se esconde');
  const calculada = fila({ estado: 'vencida', estado_guardado: 'pendiente', dias_habiles_restantes: null });
  assert.equal(vencidaSinAnotar(calculada), true);
  assert.equal(etiquetaEstado(calculada), 'Vencida (en la tabla: Pendiente)');
  const guardada = fila({ estado: 'vencida', estado_guardado: 'vencida' });
  assert.equal(vencidaSinAnotar(guardada), false);
  assert.equal(etiquetaEstado(guardada), 'Vencida');
  assert.equal(etiquetaEstado(fila({ estado: 'sin_seguimiento', estado_guardado: null })), 'Sin seguimiento');
  assert.equal(etiquetaEstado(fila({ tipo: 'indicador', estado: 'sin_plazo', estado_guardado: null })), 'Sin plazo (indicador)');
  assert.notEqual(textoEstado('sin_seguimiento'), textoEstado('sin_plazo'), 'son casos distintos y se rotulan distinto');
});

test('fechaCalendario no pasa por Date (una fecha de calendario no se corre con la zona del navegador)', () => {
  assert.equal(fechaCalendario('2026-12-30'), '30/12/2026');
  assert.equal(fechaCalendario('2026-01-01'), '01/01/2026');
  assert.equal(fechaCalendario(null), '');
  assert.equal(fechaCalendario(''), '');
});

test('resumenPorEstado: cuenta, ordena lo que pide atención primero y conserva estados desconocidos', () => {
  const r = resumenPorEstado([fila({ estado: 'atendida' }), fila({ estado: 'vencida' }), fila({ estado: 'vencida' }), fila({ estado: 'pendiente' }), fila({ estado: 'rarita' })]);
  assert.deepEqual(r, [{ estado: 'vencida', n: 2 }, { estado: 'pendiente', n: 1 }, { estado: 'atendida', n: 1 }, { estado: 'rarita', n: 1 }]);
  assert.deepEqual(resumenPorEstado([]), []);
  assert.deepEqual(resumenPorEstado(null), []);
});

test('filaR4: lo que no aplica se dice con palabras, nunca en blanco', () => {
  const COLS = 12;
  const normal = filaR4(fila());
  assert.equal(normal.length, COLS);
  assert.deepEqual([normal[0], normal[1], normal[2], normal[3], normal[5], normal[6], normal[7], normal[8], normal[9], normal[10]],
    ['Capa', 'CAP-1', 'Capa de prueba', 'Falta la fuente', 'Titular de prueba', 'Capturista de prueba', '30/12/2026', '4', 'Pendiente', 'Pendiente']);
  const vencida = filaR4(fila({ estado: 'vencida', estado_guardado: 'pendiente', dias_habiles_restantes: null }));
  assert.equal(vencida[8], '—'); assert.equal(vencida[9], 'Vencida (en la tabla: Pendiente)'); assert.equal(vencida[10], 'Pendiente');
  const sin = filaR4(fila({ estado: 'sin_seguimiento', estado_guardado: null, id_destinatario: null, destinatario: null, fecha_limite: null, dias_habiles_restantes: null }));
  assert.deepEqual([sin[6], sin[7], sin[8], sin[9], sin[10]], ['Sin destinatario (sin seguimiento)', 'Sin plazo (sin seguimiento)', '—', 'Sin seguimiento', 'Sin seguimiento']);
  const ind = filaR4(fila({ tipo: 'indicador', objeto_id: 'IND-9', titulo: 'Indicador de prueba', estado: 'sin_plazo', estado_guardado: null, id_destinatario: null, destinatario: null, fecha_limite: null, dias_habiles_restantes: null }));
  assert.deepEqual([ind[0], ind[6], ind[7], ind[8], ind[9], ind[10]], ['Indicador', 'No aplica (indicador)', 'Sin plazo (indicador)', '—', 'Sin plazo (indicador)', 'No aplica (indicador)']);
  assert.equal(filaR4(fila({ titulo: null }))[2], '(sin título registrado)');
  const atendida = filaR4(fila({ estado: 'atendida', estado_guardado: 'atendida', dias_habiles_restantes: null, decidido_en: '2026-12-22T18:30:00Z', decidido_por: 'Quien atendió' }));
  assert.match(atendida[11], /^Quien atendió · \d{2}\/12\/2026/);
  // Solo «Decisión» (la última) puede ir en blanco, y es porque aún nadie decidió: el resto siempre dice algo.
  [normal, vencida, sin, ind].forEach((f) => {
    f.slice(0, 11).forEach((c, i) => assert.notEqual(String(c).trim(), '', `columna ${i} no queda vacía`));
    assert.equal(f[11], '');
  });
});

test('textoFiltrosR4 dice que las fechas son de la devolución y en hora de Ciudad de México', () => {
  assert.deepEqual(textoFiltrosR4({}), ['Fechas de la devolución: sin acotar', 'Tipo: Todos']);
  assert.deepEqual(textoFiltrosR4({ desde: '2026-12-01', hasta: '', tipo: 'indicador' }), ['Fechas de la devolución (hora de Ciudad de México): 2026-12-01 a sin límite', 'Tipo: Indicadores']);
});

test('reporteR4: cabecera, resumen por estado, vencidas sin anotar, huella y los tres formatos', async () => {
  const filas = [
    fila({ estado: 'vencida', estado_guardado: 'pendiente', dias_habiles_restantes: null, objeto_id: 'CAP-V' }),
    fila({ objeto_id: 'CAP-P' }),
    fila({ tipo: 'instrumento', objeto_id: 'INS-1', estado: 'sin_seguimiento', estado_guardado: null, destinatario: null, fecha_limite: null, dias_habiles_restantes: null }),
    fila({ tipo: 'indicador', objeto_id: 'IND-1', estado: 'sin_plazo', estado_guardado: null, destinatario: null, fecha_limite: null, dias_habiles_restantes: null, motivo: 'Nota con, coma y "comillas"' }),
  ];
  const rep = await reporteR4({ filas, filtros: { desde: '2026-12-01', hasta: '2026-12-31', tipo: '' }, sesion: SESION, leidoEn: new Date('2026-12-23T18:00:00Z') });
  assert.equal(rep.codigo, 'R4'); assert.equal(rep.n, 4); assert.equal(rep.incompleto, false); assert.equal(rep.avisos.length, 0);
  assert.match(rep.huella, /^[0-9a-f]{64}$/);
  const cab = Object.fromEntries(rep.cabecera);
  assert.equal(cab['Generado por'], 'Auditor · Auditora de prueba');
  assert.match(cab['Origen de los datos'], /api\.fn_reporte_devoluciones/);
  assert.equal(cab['Resumen por estado'], 'Vencida: 1 · Pendiente: 1 · Sin seguimiento: 1 · Sin plazo (indicador): 1');
  assert.match(cab['Vencidas calculadas al consultar'], /^1 /);
  assert.match(cab['Cómo se calcula el estado'], /no modifica ningún registro/);
  assert.match(cab['Origen de los datos'], /mediciones/);
  assert.match(cab['Fuera del reporte'], /validaciones y publicaciones/);
  assert.doesNotMatch(cab['Fuera del reporte'], /no tienen plazo/, 'ya no se dice que las mediciones queden fuera');
  assert.ok(cab['Datos leídos del servidor']);
  assert.equal(cab.Registros, '4');
  const csv = aCsvReporte(rep);
  assert.ok(csv.includes('Tipo,ID,Título u objeto,Motivo de la devolución,Devuelta el,Devuelta por,Destinatario,Fecha límite,Días hábiles,Estado,Estado en la tabla,Decisión (quién y cuándo)'));
  assert.ok(csv.includes('"Nota con, coma y ""comillas"""'));
  assert.ok(csv.includes(`CONTROL,SHA-256 de los datos,${rep.huella}`));
  const hojas = hojasXlsx(rep);
  assert.deepEqual(hojas.map((h) => h.nombre), ['Datos', 'Control']);
  assert.equal(hojas[0].filas.length, 5);
  const pdf = pdfDeReporte(rep);
  assert.equal(Buffer.from(pdf.slice(0, 5)).toString(), '%PDF-');
  assert.match(Buffer.from(pdf).toString('latin1'), /DEVOLUCIONES Y PLAZOS/);
  // sin vencidas por anotar, la cabecera no inventa la línea
  const sinV = Object.fromEntries((await reporteR4({ filas: [fila()], sesion: SESION })).cabecera);
  assert.equal(sinV['Vencidas calculadas al consultar'], undefined);
});

test('reporteR4: 0 registros se genera igual con aviso; el tope marca el reporte incompleto en cabecera, aviso y control', async () => {
  const cero = await reporteR4({ filas: [], sesion: SESION });
  assert.equal(cero.n, 0); assert.match(cero.avisos[0], /^0 registros/);
  assert.equal(Object.fromEntries(cero.cabecera)['Resumen por estado'], 'sin registros');
  const tope = await reporteR4({ filas: [fila()], tope: true, sesion: SESION });
  assert.equal(tope.incompleto, true);
  assert.match(tope.avisos[0], new RegExp(`Reporte incompleto por tope de filas: devoluciones \\(${TOPE_FILAS} filas\\)`));
  assert.match(tope.cabecera.at(-1)[1], /\(tope\)/);
  assert.match(aCsvReporte(tope), /AVISO,"Reporte incompleto por tope/);
  assert.ok(hojasXlsx(tope).find((h) => h.nombre === 'Control').filas.some((f) => f[0] === 'Aviso'));
});

/* ---------- 2 · Lectura paginada con un cliente falso ---------- */
const clienteFalso = (todas, { maxFilas = Infinity } = {}) => {
  const llamadas = [];
  return {
    llamadas,
    rpc: async (nombre, args, { query = '' } = {}) => {
      const q = new URLSearchParams(query);
      llamadas.push({ nombre, args, query });
      const off = Number(q.get('offset') ?? 0); const lim = Number(q.get('limit') ?? Infinity);
      return todas.slice(off, off + Math.min(lim, maxFilas));
    },
  };
};
const muchas = (n) => Array.from({ length: n }, (_, i) => fila({ id_dictamen: `id-${i}`, objeto_id: `CAP-${i}` }));

test('leerDevoluciones: sin filtros no manda parámetros; con filtros manda solo los puestos', async () => {
  const c1 = clienteFalso(muchas(3));
  await leerDevoluciones({}, c1);
  assert.deepEqual(c1.llamadas[0].args, {});
  const c2 = clienteFalso(muchas(3));
  await leerDevoluciones({ desde: '2026-12-01', hasta: '', tipo: 'capa' }, c2);
  assert.deepEqual(c2.llamadas[0].args, { p_desde: '2026-12-01', p_tipo: 'capa' });
  assert.equal(c2.llamadas[0].nombre, 'fn_reporte_devoluciones');
});

test('leerDevoluciones: trae TODO aunque el servidor entregue menos filas que las pedidas (max-rows), sin repetir ni saltar', async () => {
  for (const maxFilas of [1000, 300, 1]) {
    const todas = muchas(maxFilas === 1 ? 5 : 2150);
    const c = clienteFalso(todas, { maxFilas });
    const r = await leerDevoluciones({}, c);
    assert.equal(r.filas.length, todas.length, `max-rows ${maxFilas}`);
    assert.equal(r.tope, false);
    assert.deepEqual(r.filas.map((f) => f.id_dictamen), todas.map((f) => f.id_dictamen));
    assert.ok(c.llamadas.every((l) => Number(new URLSearchParams(l.query).get('limit')) <= TAM_PAGINA));
  }
  const vacio = await leerDevoluciones({}, clienteFalso([]));
  assert.deepEqual(vacio, { filas: [], tope: false });
});

test('leerDevoluciones: con más de TOPE_FILAS devuelve exactamente el tope y lo avisa; con exactamente el tope, no avisa', async () => {
  const justo = await leerDevoluciones({}, clienteFalso(muchas(TOPE_FILAS)));
  assert.equal(justo.filas.length, TOPE_FILAS); assert.equal(justo.tope, false);
  const mas = await leerDevoluciones({}, clienteFalso(muchas(TOPE_FILAS + 1)));
  assert.equal(mas.filas.length, TOPE_FILAS); assert.equal(mas.tope, true);
  const muchisimas = await leerDevoluciones({}, clienteFalso(muchas(TOPE_FILAS + 700), { maxFilas: 1000 }));
  assert.equal(muchisimas.filas.length, TOPE_FILAS); assert.equal(muchisimas.tope, true);
});

test('leerDevoluciones: falla (no entrega algo parcial) si el servidor no pagina, no da una lista o responde error', async () => {
  const todas = muchas(1500);
  const sinPaginar = { rpc: async () => todas.slice(0, 1000) }; // ignora offset: siempre las mismas 1000
  await assert.rejects(leerDevoluciones({}, sinPaginar), /repitió devoluciones al paginar/);
  await assert.rejects(leerDevoluciones({}, { rpc: async () => ({ mensaje: 'x' }) }), /no devolvió una lista/);
  await assert.rejects(leerDevoluciones({}, { rpc: async () => { throw new Error('Su perfil no puede consultar el reporte'); } }), /no puede consultar/);
});

/* ---------- 3 · Flujo contra el backend de demostración ---------- */
async function conDemo(fn, { maxFilas = 1000 } = {}) {
  const demo = crearServidorDemo({ anonKey: ANON, maxFilas, datos: { indicador: [{ id: 'ZR01', clave: 'ZR01', nombre: 'Indicador de prueba R4', id_eje: 2, id_sector: 'SD-04', id_fuente: 7, nivel_mir: 'Propósito', tendencia: 'Ascendente', valor_meta: 10, unidad_medida: 'unidades', base_medicion: 'Base', frecuencia_medicion: 'anual', tipo_meta: 'absoluta', estatus_aprobado: false, activo: true }] } });
  const cuentas = { admin: ['admin@campeche.gob.mx', 'administrador'], titular: ['titular@campeche.gob.mx', 'administrador_titular'], auditor: ['auditor@campeche.gob.mx', 'auditor'], capturista: ['cap@campeche.gob.mx', 'capturista'] };
  for (const [correo, rol] of Object.values(cuentas)) demo.agregar(correo, 'ContrasenaDemo1', rol === 'administrador_titular' ? 'Titular de prueba' : rol, rol);
  const servidor = createServer((req, res) => { demo.manejar(req, res).catch((e) => { res.statusCode = 500; res.end(String(e)); }); });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const como = async (quien) => {
    const memoria = new Map();
    const c = crearCliente({ url: base, anonKey: ANON, procesosUrl: base, almacen: { get: (k) => memoria.get(k) ?? null, set: (k, v) => memoria.set(k, v), remove: (k) => memoria.delete(k) }, esperar: async () => {} });
    await c.iniciarSesion(cuentas[quien][0], 'ContrasenaDemo1');
    return c;
  };
  const anonimo = () => crearCliente({ url: base, anonKey: ANON, procesosUrl: base, almacen: { get: () => null, set: () => {}, remove: () => {} }, esperar: async () => {} });
  try { await fn({ como, anonimo, demo, base }); } finally { await new Promise((r) => servidor.close(r)); }
}
const falla = (p, codigo, patron) => assert.rejects(p, (e) => (codigo ? e.codigo === codigo : true) && (patron ? patron.test(e.message) : true));
const SEMILLA = () => [
  { tipo: 'capa', objeto_id: 'CAP-P', titulo: 'Capa pendiente', motivo: 'Motivo P', devuelto_en: haceDias(2), devuelto_por: 'Titular de prueba', id_destinatario: 'u-cap', destinatario: 'Capturista', fecha_limite: habilesDespues(3), estado_guardado: 'pendiente' },
  { tipo: 'capa', objeto_id: 'CAP-V', titulo: 'Capa vence al vuelo', motivo: 'Motivo V', devuelto_en: haceDias(3), devuelto_por: 'Titular de prueba', id_destinatario: 'u-cap', destinatario: 'Capturista', fecha_limite: sumarDia(hoyMx(), -3), estado_guardado: 'pendiente' },
  { tipo: 'instrumento', objeto_id: 'INS-R', titulo: 'Instrumento retomado', motivo: 'Motivo R', devuelto_en: haceDias(4), devuelto_por: 'Titular de prueba', id_destinatario: 'u-adm', destinatario: 'Administrador', fecha_limite: hoyMx(), estado_guardado: 'retomada' },
  { tipo: 'capa', objeto_id: 'CAP-A', titulo: 'Capa atendida', motivo: 'Motivo A', devuelto_en: haceDias(5), devuelto_por: 'Titular de prueba', id_destinatario: 'u-cap', destinatario: 'Capturista', fecha_limite: habilesDespues(5), estado_guardado: 'atendida', decidido_en: haceDias(1), decidido_por: 'Capturista' },
  { tipo: 'instrumento', objeto_id: 'INS-D', titulo: 'Instrumento descartado', motivo: 'Motivo D', devuelto_en: haceDias(6), devuelto_por: 'Titular de prueba', id_destinatario: 'u-adm', destinatario: 'Administrador', fecha_limite: habilesDespues(2), estado_guardado: 'descartada', decidido_en: haceDias(1), decidido_por: 'Administrador' },
  { tipo: 'capa', objeto_id: 'CAP-VG', titulo: 'Capa vencida guardada', motivo: 'Motivo VG', devuelto_en: haceDias(30), devuelto_por: 'Titular de prueba', id_destinatario: 'u-cap', destinatario: 'Capturista', fecha_limite: sumarDia(hoyMx(), -10), estado_guardado: 'vencida', decidido_en: haceDias(20) },
  { tipo: 'capa', objeto_id: 'CAP-S', titulo: 'Capa sin seguimiento', motivo: 'Motivo S', devuelto_en: haceDias(7), devuelto_por: 'Titular de prueba', estado_guardado: null },
];

test('flujo R4: solo el Auditor la ejecuta; los demás reciben 42501 y sin sesión se pide iniciar sesión', async () => {
  await conDemo(async ({ como, anonimo, demo }) => {
    demo.sembrarDevoluciones(SEMILLA());
    const aud = await como('auditor');
    assert.equal((await leerDevoluciones({}, aud)).filas.length, 7);
    for (const quien of ['admin', 'titular', 'capturista']) {
      const c = await como(quien);
      await falla(leerDevoluciones({}, c), '42501', /consultar el reporte de devoluciones/);
    }
    await assert.rejects(leerDevoluciones({}, anonimo()), (e) => /sesión/i.test(e.message));
  });
});

test('flujo R4: estados al vuelo, días hábiles y casos «sin seguimiento» e indicador, con el mismo cliente de la interfaz', async () => {
  await conDemo(async ({ como, demo }) => {
    demo.sembrarDevoluciones(SEMILLA());
    // un indicador devuelto de verdad por el flujo de la 263 (Administrador crea y envía, Titular devuelve con nota)
    const admin = await como('admin'); const titular = await como('titular');
    await admin.rpc('fn_enviar_indicador_revision', { p_id: 'ZR01' });
    await titular.rpc('fn_rechazar_indicador', { p_id: 'ZR01', p_comentario: 'Falta justificar la meta' });
    const { filas, tope } = await leerDevoluciones({}, await como('auditor'));
    assert.equal(tope, false); assert.equal(filas.length, 8);
    const por = Object.fromEntries(filas.map((f) => [f.objeto_id, f]));
    assert.deepEqual([por['CAP-P'].estado, por['CAP-P'].dias_habiles_restantes], ['pendiente', 3]);
    assert.deepEqual([por['CAP-V'].estado, por['CAP-V'].estado_guardado, por['CAP-V'].dias_habiles_restantes], ['vencida', 'pendiente', null]);
    assert.equal(vencidaSinAnotar(por['CAP-V']), true);
    assert.deepEqual([por['INS-R'].estado, por['INS-R'].dias_habiles_restantes], ['retomada', 0]);
    assert.deepEqual([por['CAP-A'].estado, por['CAP-A'].dias_habiles_restantes, por['CAP-A'].decidido_por], ['atendida', null, 'Capturista']);
    assert.deepEqual([por['INS-D'].estado, por['INS-D'].dias_habiles_restantes], ['descartada', null]);
    assert.deepEqual([por['CAP-VG'].estado, por['CAP-VG'].estado_guardado], ['vencida', 'vencida']);
    assert.equal(vencidaSinAnotar(por['CAP-VG']), false);
    assert.deepEqual([por['CAP-S'].estado, por['CAP-S'].destinatario, por['CAP-S'].fecha_limite, por['CAP-S'].estado_guardado], ['sin_seguimiento', null, null, null]);
    const ind = por.ZR01;
    assert.deepEqual([ind.tipo, ind.estado, ind.titulo, ind.motivo, ind.devuelto_por, ind.destinatario, ind.fecha_limite], ['indicador', 'sin_plazo', 'Indicador de prueba R4', 'Falta justificar la meta', 'Titular de prueba', null, null]);
    // orden: la devolución más reciente primero
    assert.deepEqual(filas.map((f) => f.devuelto_en), filas.map((f) => f.devuelto_en).sort().reverse());
    // el estado «vencida» sin anotar llega al archivo con su aclaración
    const rep = await reporteR4({ filas, filtros: {}, sesion: SESION });
    assert.equal(rep.n, 8);
    assert.match(Object.fromEntries(rep.cabecera)['Resumen por estado'], /^Vencida: 2 · Pendiente: 1 · Retomada: 1 · Sin seguimiento: 1 · Sin plazo \(indicador\): 1 · Atendida: 1 · Descartada: 1$/);
    assert.ok(rep.filas.some((f) => f[9] === 'Vencida (en la tabla: Pendiente)'));
  });
});

test('flujo R4 · mediciones (265): vencida al vuelo, retomada, atendida, descartada y «sin seguimiento», con filtro de tipo y los tres formatos', async () => {
  await conDemo(async ({ como, demo }) => {
    const admin = await como('admin'); const titular = await como('titular'); const aud = await como('auditor');
    const idAdmin = demo.usuarios.get('admin@campeche.gob.mx').id;
    const sembrar = (unidad) => demo.sembrarMedicion({ id_indicador: 'ZR01', id_unidad: unidad, id_periodo: 1, usuario_captura: idAdmin, valor: 10, estado: 'revision' });
    const ms = ['04001', '04002', '04003', '04004', '04005', '04006'].map(sembrar);
    // el Titular devuelve las seis con nota, como en el flujo real (cada una abre su seguimiento de 10 días hábiles)
    for (const m of ms) await titular.rpc('fn_dictaminar_medicion', { p_id: m.id, p_decision: 'rechazar', p_comentario: `Falta el anexo ${m.id_unidad}` });
    const seg = (m) => demo.seguimientos.find((x) => x.objeto_id === m.id);
    // 0 pendiente · 1 vencida al vuelo · 2 retomada · 3 atendida · 4 descartada · 5 sin seguimiento (devuelta antes de la 265)
    await admin.rpc('fn_decidir_rechazo', { p_id_dictamen: seg(ms[2]).id_dictamen, p_decision: 'retomar' });
    Object.assign(seg(ms[3]), { estado: 'atendida', decidido_en: new Date().toISOString(), decidido_por: idAdmin });
    await admin.rpc('fn_decidir_rechazo', { p_id_dictamen: seg(ms[4]).id_dictamen, p_decision: 'descartar' });
    demo.seguimientos.splice(demo.seguimientos.indexOf(seg(ms[5])), 1);
    // al final: las demás funciones de la base sí anotan vencimientos (core.vencer_rechazos); el reporte no
    assert.equal(demo.moverFechaLimite(seg(ms[1]).id_dictamen, sumarDia(hoyMx(), -3)), true);

    const { filas } = await leerDevoluciones({ tipo: 'medicion' }, aud);
    assert.equal(filas.length, 6);
    assert.ok(filas.every((f) => f.tipo === 'medicion'));
    const por = Object.fromEntries(filas.map((f) => [f.objeto_id, f]));
    const de = (i) => por[ms[i].id];
    assert.deepEqual([de(0).estado, de(0).dias_habiles_restantes, de(0).destinatario], ['pendiente', 10, 'administrador']);
    assert.deepEqual([de(1).estado, de(1).estado_guardado, de(1).dias_habiles_restantes], ['vencida', 'pendiente', null], 'vencida al vuelo: la tabla sigue diciendo pendiente');
    assert.equal(vencidaSinAnotar(de(1)), true);
    assert.equal(de(2).estado, 'retomada');
    assert.deepEqual([de(3).estado, de(3).decidido_por], ['atendida', 'administrador']);
    assert.equal(de(4).estado, 'descartada');
    assert.deepEqual([de(5).estado, de(5).destinatario, de(5).fecha_limite, de(5).estado_guardado], ['sin_seguimiento', null, null, null]);
    assert.match(de(0).titulo, /^Indicador de prueba R4 · Calkiní · /, 'título: indicador · unidad · periodo');
    assert.equal(de(0).motivo, 'Falta el anexo 04001');
    assert.equal(de(0).devuelto_por, 'Titular de prueba');
    // la consulta no anotó nada: el vencimiento sigue sin guardarse
    assert.equal(seg(ms[1]).estado, 'pendiente');
    // «Todos» las trae junto con las demás; los otros tipos no las traen
    assert.equal((await leerDevoluciones({}, aud)).filas.length, 6);
    await titular.rpc('fn_rechazar_indicador', { p_id: 'ZR01', p_comentario: 'x' }).catch(() => null);
    assert.equal((await leerDevoluciones({ tipo: 'capa' }, aud)).filas.length, 0);
    // el archivo: etiqueta «Medición» y el resumen cuentan los seis estados
    const rep = await reporteR4({ filas, filtros: { tipo: 'medicion' }, sesion: SESION });
    assert.equal(rep.n, 6);
    const cab = Object.fromEntries(rep.cabecera);
    assert.match(cab.Filtros ?? cab['Filtros aplicados'] ?? '', /Medicion|Medición/i);
    assert.match(cab['Resumen por estado'], /Vencida: 1/); assert.match(cab['Resumen por estado'], /Sin seguimiento: 1/);
    assert.ok(rep.filas.every((f) => f[0] === 'Medición'));
    assert.ok(rep.filas.some((f) => f[9] === 'Vencida (en la tabla: Pendiente)'));
    assert.match(aCsvReporte(rep), /Medición,/);
    assert.equal(hojasXlsx(rep)[0].filas.length, 7);
    assert.equal(Buffer.from(pdfDeReporte(rep).slice(0, 5)).toString(), '%PDF-');
  });
});

test('flujo R4: los filtros de tipo y de fechas llegan al servidor; un tipo inválido o fechas al revés son error, no se ignoran', async () => {
  await conDemo(async ({ como, demo }) => {
    demo.sembrarDevoluciones(SEMILLA());
    const aud = await como('auditor');
    assert.equal((await leerDevoluciones({ tipo: 'capa' }, aud)).filas.length, 5);
    assert.equal((await leerDevoluciones({ tipo: 'instrumento' }, aud)).filas.length, 2);
    assert.equal((await leerDevoluciones({ tipo: 'indicador' }, aud)).filas.length, 0);
    assert.equal((await leerDevoluciones({ desde: sumarDia(hoyMx(), -3) }, aud)).filas.length, 2, 'las de hace 2 y 3 días');
    assert.equal((await leerDevoluciones({ hasta: sumarDia(hoyMx(), -30) }, aud)).filas.length, 1, 'la de hace 30 días (el día de la devolución se cuenta)');
    assert.equal((await leerDevoluciones({ desde: '2000-01-01', hasta: '2000-12-31' }, aud)).filas.length, 0);
    assert.equal((await leerDevoluciones({ tipo: 'medicion' }, aud)).filas.length, 0, 'tipo medicion es válido (265); sin mediciones devueltas, vacío');
    await falla(aud.rpc('fn_reporte_devoluciones', { p_tipo: 'foto' }), '22023', /no es valido/);
    await falla(aud.rpc('fn_reporte_devoluciones', { p_tipo: 'CAPA' }), '22023', /no es valido/);
    await falla(leerDevoluciones({ desde: '2026-12-31', hasta: '2026-12-01' }, aud), '22023', /posterior/);
  });
});

test('flujo R4: con max-rows del servidor (1000) y 2 350 devoluciones se leen todas; con más del tope se avisa; nada se corta en silencio', async () => {
  await conDemo(async ({ como, demo }) => {
    const base = SEMILLA()[0];
    demo.sembrarDevoluciones(Array.from({ length: 2350 }, (_, i) => ({ ...base, objeto_id: `CAP-${i}`, devuelto_en: new Date(Date.now() - i * 60000).toISOString() })));
    const r = await leerDevoluciones({}, await como('auditor'));
    assert.equal(r.filas.length, 2350); assert.equal(r.tope, false);
    assert.equal(new Set(r.filas.map((f) => f.id_dictamen)).size, 2350, 'sin repetidas');
    // se suben hasta pasar el tope
    demo.sembrarDevoluciones(Array.from({ length: TOPE_FILAS - 2350 + 5 }, (_, i) => ({ ...base, objeto_id: `CAP-X${i}` })));
    const t = await leerDevoluciones({}, await como('auditor'));
    assert.equal(t.filas.length, TOPE_FILAS); assert.equal(t.tope, true);
    const rep = await reporteR4({ filas: t.filas, tope: t.tope, sesion: SESION });
    assert.equal(rep.incompleto, true); assert.match(rep.avisos[0], /Reporte incompleto por tope de filas/);
  });
});

test('flujo R4: con otro max-rows (250) el cliente igual lee todo', async () => {
  await conDemo(async ({ como, demo }) => {
    const base = SEMILLA()[0];
    demo.sembrarDevoluciones(Array.from({ length: 1030 }, (_, i) => ({ ...base, objeto_id: `CAP-${i}` })));
    const r = await leerDevoluciones({}, await como('auditor'));
    assert.equal(r.filas.length, 1030);
  }, { maxFilas: 250 });
});

/* ---------- 4 · Cableado del front ---------- */
test('cableado: la tarjeta R4 está activa con filtros y los tres formatos (R5 se activó en el Paso 4)', () => {
  const j = codigo('components/perfiles/auditora/CajonReportes.jsx');
  const r4 = j.slice(j.indexOf('<Tarjeta n="R4"'), j.indexOf('<Tarjeta n="R5"'));
  assert.ok(r4.length > 500, 'la tarjeta R4 existe y tiene contenido');
  assert.ok(!/\boff\b/.test(r4.split('>')[0]) && !r4.includes('Siguiente entrega'), 'R4 ya no está apagada');
  for (const f of ['pdf', 'xlsx', 'csv']) assert.ok(r4.includes(`<Boton codigo="R4" formato="${f}"`), `R4 ofrece ${f}`);
  for (const c of ['filtros4.desde', 'filtros4.hasta', 'filtros4.tipo']) assert.ok(r4.includes(c), c);
  assert.ok(/TIPOS_DEVOLUCION\.map/.test(r4));
  assert.ok(!/<Tarjeta n="R5"[^>]*\boff\b/.test(j), 'R5 ya no está apagada (Paso 4)');
  assert.ok(j.includes("leerDevoluciones(filtros4)") && j.includes("codigo === 'R4'") && j.includes('reporteR4('));
  assert.ok(j.includes('data-testid="rp-r4-tope"'), 'el aviso del tope está en pantalla');
  assert.ok(/Boton codigo="R1"/.test(j) && /Boton codigo="R3"/.test(j), 'R1 y R3 siguen con sus botones');
});

test('cableado: el reporte solo LEE: llama a la función del reporte y a nada que escriba o que anote vencimientos', () => {
  const lib = codigo('lib/sesim/reporteDevoluciones.js');
  assert.ok(lib.includes("'fn_reporte_devoluciones'"));
  for (const prohibido of ['fn_pendientes_rechazo', 'fn_decidir_rechazo', 'fn_reabrir_rechazo', 'vencer_rechazos', 'fn_rechazar_indicador', 'fn_dictaminar', "metodo: 'PATCH'", "metodo: 'DELETE'"]) {
    assert.ok(!lib.includes(prohibido), `reporteDevoluciones.js no usa ${prohibido}`);
  }
  const caj = codigo('components/perfiles/auditora/CajonReportes.jsx');
  for (const prohibido of ['fn_decidir_rechazo', 'fn_reabrir_rechazo', 'fn_rechazar_indicador']) assert.ok(!caj.includes(prohibido), prohibido);
});

test('cableado: el cliente conserva el contrato de rpc (sin query no cambia la dirección) y la demostración respeta la 264', () => {
  const sb = codigo('lib/sesim/supabase.js');
  assert.ok(sb.includes("const rpc = (nombre, args = {}, { query = '' } = {}) =>"));
  assert.ok(sb.includes("`/rest/v1/rpc/${nombre}${query ? `?${query}` : ''}`"));
  const demo = readFileSync(fileURLToPath(new URL('./demo/servidorDemo.mjs', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(demo.includes("if (yo.rol !== 'auditor') return ERROR_ROL('consultar el reporte de devoluciones"));
  assert.ok(demo.includes('fn_reporte_devoluciones'));
});
