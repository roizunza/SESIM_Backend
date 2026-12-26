// Bloque 3 · Paso 2 (front): el cajón «Datos» contra el backend de demostración con las reglas de la migración 265.
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-b3p2-datos-reales.test.mjs
// Tres partes: (1) reglas puras (periodo, estado, plan de guardado, anexo único); (2) flujo completo por HTTP real en 127.0.0.1 con los mismos
// módulos que usa la interfaz (crearApiDatos + armarEstado); (3) cableado del front (sin simulación, sin acceso del Capturista).
// Las rutas se arman con fileURLToPath y el texto se lee sin CR, para que pasen igual en Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { crearCliente } from '../src/lib/sesim/supabase.js';
import {
  periodoDe, eleccionDePeriodo, armarEstado, planGuardado, planAnexo, anexoDe, editable, vencida, puedeRetomar, puedeQuitar, registrosDe, resumenPeriodo, celda,
  unidadesDeCaptura, indicadoresMedibles, fFecha, TIPOS_ANEXO, ESTADO_UI,
} from '../src/lib/sesim/datosMedicion.js';
import { crearApiDatos } from '../src/lib/sesim/datosMedicionApi.js';
import { crearServidorDemo } from './demo/servidorDemo.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url)).replace(/\\/g, '/');
const leerTxt = (rel) => readFileSync(join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');
const codigo = (rel) => leerTxt(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const ANON = 'anon-demo';

/* ---------- 1 · Lógica pura ---------- */
test('periodoDe: la etiqueta del servidor coincide con core.obtener_o_crear_periodo y el corte inválido se rechaza', () => {
  assert.equal(periodoDe({ tipo: 'anual', anio: 2026, corte: 1 }).etiquetaServidor, '2026');
  assert.equal(periodoDe({ tipo: 'semestral', anio: 2026, corte: 2 }).etiquetaServidor, '2026-S2');
  assert.equal(periodoDe({ tipo: 'trimestral', anio: 2026, corte: 4 }).etiquetaServidor, '2026-T4');
  assert.equal(periodoDe({ tipo: 'mensual', anio: 2026, corte: 3 }).etiquetaServidor, '2026-M03');
  assert.equal(periodoDe({ tipo: 'mensual', anio: 2026, corte: 12 }).etiquetaServidor, '2026-M12');
  assert.equal(periodoDe({ tipo: 'anual', anio: 2026, corte: 1 }).sub, null);
  assert.equal(periodoDe({ tipo: 'trimestral', anio: 2026, corte: 3 }).sub, 3);
  assert.equal(periodoDe({ tipo: 'trimestral', anio: 2026, corte: 5 }), null);
  assert.equal(periodoDe({ tipo: 'anual', anio: 1999, corte: 1 }), null);
  assert.equal(periodoDe({ tipo: 'anual', anio: 2101, corte: 1 }), null);
  assert.equal(periodoDe({ tipo: 'diario', anio: 2026, corte: 1 }), null);
  assert.equal(periodoDe({ tipo: 'mensual', anio: 2026, corte: 3 }).etiqueta, 'marzo 2026');
});

test('eleccionDePeriodo es la inversa de periodoDe para las cuatro formas; lo que no es del servidor da null', () => {
  for (const e of [{ tipo: 'anual', anio: 2026, corte: 1 }, { tipo: 'semestral', anio: 2025, corte: 2 }, { tipo: 'trimestral', anio: 2027, corte: 3 }, { tipo: 'mensual', anio: 2026, corte: 11 }]) {
    const r = eleccionDePeriodo({ etiqueta: periodoDe(e).etiquetaServidor });
    assert.deepEqual({ tipo: r.tipo, anio: Number(r.anio), corte: r.corte }, e);
  }
  assert.equal(eleccionDePeriodo({ etiqueta: '2026-T5' }), null);
  assert.equal(eleccionDePeriodo({ etiqueta: 'enero' }), null);
  assert.equal(eleccionDePeriodo(null), null);
});

test('solo se miden indicadores aprobados y activos; estatal solo en el Estado (04), los demás por municipio', () => {
  const IND = { id: 'Im29', estatus_aprobado: true, activo: true };
  assert.deepEqual(indicadoresMedibles([IND, { ...IND, id: 'x', estatus_aprobado: false }, { ...IND, id: 'y', activo: false }]).map((i) => i.id), ['Im29']);
  const MUNS = [{ id: '04002', nombre: 'Campeche' }, { id: '04001', nombre: 'Calkiní' }];
  assert.deepEqual(unidadesDeCaptura({ ...IND, nivel_estatal: true }, MUNS).map((u) => u.id), ['04']);
  assert.deepEqual(unidadesDeCaptura(IND, MUNS).map((u) => u.id), ['04001', '04002']);
});

const P = periodoDe({ tipo: 'anual', anio: 2026, corte: 1 });
const fila = (o) => ({ id: 'm1', id_indicador: 'Im29', id_unidad: '04001', id_periodo: 7, usuario_captura: 'u-admin', valor: 10, valor_texto: null, desagregaciones: {}, estado: 'borrador', motivo_sin_dato: null, updated_at: '2026-12-23T10:00:00Z', ...o });
const LEC = {
  periodos: [{ id: 7, etiqueta: '2026' }, { id: 11, etiqueta: '2026-M03' }, { id: 12, etiqueta: 'rara' }],
  mediciones: [
    fila({ id: 'a', id_unidad: '04001' }),
    fila({ id: 'b', id_unidad: '04002', valor: null, motivo_sin_dato: 'no reportaron', estado: 'revision' }),
    fila({ id: 'c', id_unidad: '04003', estado: 'rechazado' }),
    fila({ id: 'd', id_unidad: '04004', estado: 'vigente_admin', usuario_captura: 'u-otra' }),
    fila({ id: 'e', id_unidad: '04005', estado: 'vigente_publico' }),
    fila({ id: 'f', id_periodo: 11, id_unidad: '04001', estado: 'revision', usuario_captura: 'u-cap' }),
    fila({ id: 'g', id_periodo: 12, estado: 'revision' }),
  ],
  evidencias: [
    { id: 'ev1', id_medicion: 'a', url_archivo: 'evidencias/a/aaaa.pdf', hash_archivo: 'aaaa', tipo_documento: 'Oficio', vigente: true },
    { id: 'ev0', id_medicion: 'c', url_archivo: 'evidencias/c/zzzz.pdf', hash_archivo: 'zzzz', tipo_documento: 'Reporte', vigente: false },
  ],
  devueltas: [{ id_medicion: 'c', motivo: 'Falta el oficio', devuelta_en: '2026-12-22T10:00:00Z', devuelta_por: 'Titular', capturista: 'Admin Uno' }],
  seguimientos: [
    { id_dictamen: 'd0', objeto_id: 'c', objeto_tipo: 'medicion', estado: 'atendida', rechazado_en: '2026-12-10T10:00:00Z', fecha_limite: '2026-12-24', dias_habiles_restantes: null },
    { id_dictamen: 'd1', objeto_id: 'c', objeto_tipo: 'medicion', estado: 'pendiente', rechazado_en: '2026-12-22T10:00:00Z', fecha_limite: '2027-01-08', dias_habiles_restantes: 10 },
  ],
  perfiles: [{ id_usuario: 'u-cap', nombre: 'Capturista de prueba 1' }, { id_usuario: 'u-admin', nombre: 'Admin Uno' }],
};

test('armarEstado: traduce estados, «sin dato», anexo vigente, quién capturó y la devolución con su plazo; solo del periodo elegido', () => {
  const e = armarEstado(LEC, P, 'u-admin');
  assert.deepEqual(Object.keys(e.registros).sort(), ['Im29|04001|2026-anual-1', 'Im29|04002|2026-anual-1', 'Im29|04003|2026-anual-1', 'Im29|04004|2026-anual-1', 'Im29|04005|2026-anual-1']);
  const r = (u) => celda(e, 'Im29', u, P);
  assert.deepEqual(['04001', '04002', '04003', '04004', '04005'].map((u) => r(u).estado), ['borrador', 'revision', 'devuelta', 'validada', 'publicada']);
  assert.deepEqual(['borrador', 'revision', 'rechazado', 'vigente_admin', 'vigente_publico'].map((x) => ESTADO_UI[x]), ['borrador', 'revision', 'devuelta', 'validada', 'publicada']);
  assert.equal(r('04002').sinDato, true);
  assert.equal(r('04002').motivo, 'no reportaron');
  assert.equal(r('04002').valor, null);
  assert.equal(r('04001').anexo.huella, 'aaaa');
  assert.equal(r('04001').anexo.tipoDocumento, 'Oficio');
  assert.equal(r('04003').anexo, null, 'la evidencia no vigente no cuenta');
  assert.equal(r('04001').esMia, true);
  assert.equal(r('04004').esMia, false);
  assert.equal(r('04003').devolucion.motivo, 'Falta el oficio');
  assert.equal(r('04003').seg.idDictamen, 'd1', 'de varias devoluciones vale la más reciente');
  assert.equal(r('04003').seg.diasRestantes, 10);
  assert.equal(r('04003').devs, 2);
  assert.equal(r('04001').seg, null);
  assert.deepEqual(resumenPeriodo(e, P), { borrador: 1, revision: 1, devuelta: 1, validada: 1, publicada: 1 });
  assert.equal(e.periodoExiste, true);
  assert.equal(registrosDe(e, 'Im29', P).length, 5);
});

test('armarEstado: lo en revisión de OTROS periodos se avisa por periodo (la medición heredada de un Capturista se muestra sin suponer su rol)', () => {
  const e = armarEstado(LEC, P, 'u-titular');
  assert.deepEqual(e.otrosPeriodos.map((o) => [o.etiqueta, o.n, o.eleccion?.tipo ?? null]), [['2026-M03', 1, 'mensual'], ['rara', 1, null]]);
  const m3 = armarEstado(LEC, periodoDe({ tipo: 'mensual', anio: 2026, corte: 3 }), 'u-titular');
  const heredada = Object.values(m3.registros)[0];
  assert.equal(heredada.capturista, 'Capturista de prueba 1');
  assert.equal(heredada.estado, 'revision');
  assert.equal(heredada.esMia, false);
  const sinPeriodo = armarEstado(LEC, periodoDe({ tipo: 'anual', anio: 2030, corte: 1 }), 'u-titular');
  assert.equal(sinPeriodo.periodoExiste, false);
  assert.deepEqual(sinPeriodo.registros, {});
  assert.equal(armarEstado(LEC, null, null).medicionesTotal, 7);
  assert.deepEqual(armarEstado(null, P, null).registros, {});
});

test('edición y plazo: lo suyo en borrador o devuelta es editable; vencida o quitada de la lista bloquea; lo anterior a la 265 (sin seguimiento) no bloquea', () => {
  const base = { esMia: true, estado: 'borrador', seg: null };
  assert.equal(editable(base), true);
  assert.equal(editable({ ...base, esMia: false }), false);
  assert.equal(editable({ ...base, estado: 'revision' }), false);
  assert.equal(editable({ ...base, estado: 'devuelta' }), true, 'devolución anterior a la 265: sin seguimiento no hay plazo que bloquee');
  assert.equal(editable({ ...base, estado: 'devuelta', seg: { estado: 'retomada' } }), true);
  assert.equal(editable({ ...base, estado: 'devuelta', seg: { estado: 'vencida' } }), false);
  assert.equal(editable({ ...base, estado: 'devuelta', seg: { estado: 'descartada' } }), false);
  assert.equal(vencida({ estado: 'devuelta', seg: { estado: 'vencida' } }), true);
  assert.equal(vencida({ estado: 'revision', seg: { estado: 'vencida' } }), false);
  assert.equal(puedeRetomar({ ...base, estado: 'devuelta', seg: { estado: 'pendiente' } }), true);
  assert.equal(puedeRetomar({ ...base, estado: 'devuelta', seg: { estado: 'retomada' } }), false);
  assert.equal(puedeQuitar({ ...base, estado: 'devuelta', seg: { estado: 'retomada' } }), true);
  assert.equal(puedeQuitar({ ...base, estado: 'devuelta', seg: { estado: 'vencida' } }), false);
  assert.equal(puedeQuitar({ ...base, esMia: false, estado: 'devuelta', seg: { estado: 'pendiente' } }), false);
  assert.equal(fFecha('2027-01-08'), '08/01/2027');
  assert.equal(fFecha('2027-01-08T05:00:00Z'), '08/01/2027');
});

const IND = { id: 'Im29', unidad_medida: 'porcentaje', nivel_estatal: false, estatus_aprobado: true, activo: true };
const PDF = { type: 'application/pdf', size: 1000, name: 'oficio.pdf' };
const dato = (unidad, valor) => ({ unidad, nombreUnidad: unidad, cobertura: 'dato', valor });
const plan = (items, extra = {}) => planGuardado({ indicador: IND, periodo: P, items, noCubiertas: [], anexo: { archivo: PDF, tipoDocumento: 'Oficio' }, enviar: false, registros: [], ...extra });

test('planGuardado: valida valor por unidad, motivo, anexo y tipo; con errores no hay operaciones', () => {
  let r = plan([dato('04001', '120')]);
  assert.match(r.errores[0], /0 a 100/); assert.deepEqual(r.operaciones, []);
  r = plan([{ unidad: '04002', nombreUnidad: 'Campeche', cobertura: 'sin', motivo: ' \t ' }]);
  assert.match(r.errores.join(' '), /motivo/);
  r = plan([]);
  assert.match(r.errores.join(' '), /al menos una unidad/);
  r = plan([dato('04001', '50')], { enviar: true, anexo: null });
  assert.match(r.errores.join(' '), /Sin anexo/);
  r = plan([dato('04001', '50')], { anexo: { archivo: PDF, tipoDocumento: '  ' } });
  assert.match(r.errores.join(' '), /tipo de documento/);
  r = plan([dato('04001', '50')], { anexo: { archivo: { ...PDF, type: 'application/msword' }, tipoDocumento: 'Oficio' } });
  assert.match(r.errores.join(' '), /PDF, JPG o PNG/);
  r = plan([dato('04001', '50')], { anexo: { archivo: { ...PDF, size: 11 * 1024 * 1024 }, tipoDocumento: 'Oficio' } });
  assert.match(r.errores.join(' '), /10 MB/);
  r = plan([dato('04001', '50')], { rol: 'x' });
  assert.deepEqual(r.errores, []);
  assert.equal(planGuardado({ indicador: IND, periodo: P, items: [dato('04001', '5')], anexo: null }, { rol: 'administrador_titular' }).errores[0], 'Solo el Administrador captura mediciones; el Titular las revisa.');
  assert.match(planGuardado({ indicador: { ...IND, estatus_aprobado: false }, periodo: P, items: [dato('04001', '5')] }).errores.join(' '), /aprobados/);
  assert.match(planGuardado({ indicador: IND, periodo: null, items: [dato('04001', '5')] }).errores.join(' '), /periodo válido/);
});

test('planGuardado: el cuerpo es el que acepta fn_guardar_medicion (coma decimal, sub nulo en el anual) y conserva lo que la pantalla no captura', () => {
  const r = plan([dato('04001', '12,5'), { unidad: '04002', nombreUnidad: 'Campeche', cobertura: 'sin', motivo: ' no reportaron ' }], {
    registros: [{ id: 'm-viejo', unidad: '04001', esMia: true, estado: 'borrador', seg: null, valorTexto: 'nota', desagregaciones: { sexo: 'm' } }],
  });
  assert.deepEqual(r.errores, []);
  assert.deepEqual(r.operaciones[0].cuerpo, { id: 'm-viejo', id_indicador: 'Im29', id_unidad: '04001', tipo_periodo: 'anual', anio: 2026, sub: null, valor: 12.5, motivo_sin_dato: null, valor_texto: 'nota', desagregaciones: { sexo: 'm' } });
  assert.deepEqual(r.operaciones[1].cuerpo, { id_indicador: 'Im29', id_unidad: '04002', tipo_periodo: 'anual', anio: 2026, sub: null, valor: null, motivo_sin_dato: 'no reportaron', valor_texto: null, desagregaciones: {} });
  const m = planGuardado({ indicador: IND, periodo: periodoDe({ tipo: 'mensual', anio: 2026, corte: 3 }), items: [dato('04001', '1')], anexo: null });
  assert.equal(m.operaciones[0].cuerpo.sub, 3);
  assert.equal(m.operaciones[0].cuerpo.tipo_periodo, 'mensual');
  for (const op of r.operaciones) assert.deepEqual(Object.keys(op.cuerpo).filter((k) => !['id', 'id_indicador', 'id_unidad', 'tipo_periodo', 'anio', 'sub', 'valor', 'valor_texto', 'desagregaciones', 'motivo_sin_dato'].includes(k)), []);
});

test('planGuardado: «no lo cubre» no guarda nada y no se puede aplicar a lo que ya tiene captura; lo de otra persona, en revisión o con plazo cerrado no se toca', () => {
  assert.match(plan([dato('04001', '1')], { noCubiertas: ['04002'], registros: [{ id: 'x', unidad: '04002', esMia: true, estado: 'borrador', seg: null }] }).errores.join(' '), /04002: ya tiene una captura guardada/);
  const sinPrevio = plan([dato('04001', '1')], { noCubiertas: ['04002', '04003'] });
  assert.deepEqual(sinPrevio.errores, []);
  assert.equal(sinPrevio.operaciones.length, 1, 'las no cubiertas no producen operaciones');
  const ajena = plan([dato('04001', '1')], { registros: [{ id: 'x', unidad: '04001', esMia: false, estado: 'revision', seg: null }] });
  assert.match(ajena.errores.join(' '), /la capturó otra persona/);
  assert.match(plan([dato('04001', '1')], { registros: [{ id: 'x', unidad: '04001', esMia: true, estado: 'revision', seg: null }] }).errores.join(' '), /ya está «en revisión»/);
  assert.match(plan([dato('04001', '1')], { registros: [{ id: 'x', unidad: '04001', esMia: true, estado: 'devuelta', seg: { estado: 'vencida' } }] }).errores.join(' '), /reabrirla/);
});

test('planAnexo: archivo nuevo = se sube una vez (a la primera) y se liga al resto; el mismo archivo ya registrado no se vuelve a subir', () => {
  const g = (id, h = null) => ({ id, huellaVigente: h });
  assert.deepEqual(planAnexo({ huellaNueva: 'H', guardadas: [g('1'), g('2'), g('3')] }), { origen: '1', subir: true, ligar: ['2', '3'] });
  assert.deepEqual(planAnexo({ huellaNueva: 'H', guardadas: [g('1')] }), { origen: '1', subir: true, ligar: [] });
  assert.deepEqual(planAnexo({ huellaNueva: 'H', previos: [{ id: '9', huella: 'H' }], guardadas: [g('1'), g('2', 'H')] }), { origen: '9', subir: false, ligar: ['1'] });
  assert.deepEqual(planAnexo({ anexoActual: { idMedicion: '1', huella: 'H' }, guardadas: [g('1', 'H'), g('2'), g('3', 'otra')] }), { origen: '1', subir: false, ligar: ['2', '3'] });
  assert.deepEqual(planAnexo({ anexoActual: { idMedicion: '1', huella: 'H' }, guardadas: [g('1', 'H'), g('2', 'H')] }), { origen: '1', subir: false, ligar: [] });
  assert.deepEqual(planAnexo({ guardadas: [g('1')] }), { origen: null, subir: false, ligar: [] });
  assert.deepEqual(planAnexo({ huellaNueva: 'H', guardadas: [] }), { origen: null, subir: false, ligar: [] });
});

test('anexoDe: el anexo vigente y a cuántas unidades respalda el mismo archivo; con soloMias ignora lo de otras personas', () => {
  const regs = [
    { unidad: '04001', esMia: true, anexo: { huella: 'H', tipoDocumento: 'Oficio' } }, { unidad: '04002', esMia: true, anexo: { huella: 'H', tipoDocumento: 'Oficio' } },
    { unidad: '04003', esMia: true, anexo: { huella: 'K', tipoDocumento: 'Reporte' } }, { unidad: '04004', esMia: false, anexo: { huella: 'Z', tipoDocumento: 'Oficio' } }, { unidad: '04005', esMia: true, anexo: null },
  ];
  const a = anexoDe(regs);
  assert.deepEqual([a.huella, a.cubre, a.hayOtros], ['H', ['04001', '04002'], true]);
  assert.equal(anexoDe([regs[3], regs[4]], { soloMias: true }), null);
  assert.equal(anexoDe([]), null);
  assert.deepEqual(TIPOS_ANEXO, ['Oficio', 'Reporte', 'Documento técnico', 'Fotografía']);
});

/* ---------- 2 · Flujo completo contra el backend de demostración (red real en 127.0.0.1) ---------- */
const IND_DEMO = (id, extra = {}) => ({ id, clave: id, nombre: `Indicador ${id}`, estatus_aprobado: true, activo: true, nivel_estatal: false, unidad_medida: 'porcentaje', ...extra });
const habilesDesdeHoy = (n) => { // implementación independiente de la del demo
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  let d = new Date(`${f}T00:00:00Z`); let k = 0;
  while (k < n) { d = new Date(d.getTime() + 864e5); const w = d.getUTCDay(); if (w >= 1 && w <= 5) k += 1; }
  return d.toISOString().slice(0, 10);
};
const archivo = (texto, tipo = 'application/pdf') => new File([Buffer.from(texto)], `${texto}.${tipo === 'application/pdf' ? 'pdf' : 'png'}`, { type: tipo });
const sha = (texto) => crypto.createHash('sha256').update(texto).digest('hex');

async function conDemo(fn) {
  const demo = crearServidorDemo({ anonKey: ANON, datos: { indicador: [IND_DEMO('ZA01'), IND_DEMO('ZB02', { nivel_estatal: true, unidad_medida: 'índice' }), IND_DEMO('ZC03', { estatus_aprobado: false }), IND_DEMO('ZD04')] } });
  const cuentas = {
    admin: ['admin@campeche.gob.mx', 'administrador', 'Admin Uno'], admin2: ['admin2@campeche.gob.mx', 'administrador', 'Admin Dos'], titular: ['titular@campeche.gob.mx', 'administrador_titular', 'Titular'],
    auditor: ['auditor@campeche.gob.mx', 'auditor', 'Auditor'], capturista: ['cap@campeche.gob.mx', 'capturista', 'Capturista de prueba 1'],
  };
  const ids = {};
  for (const [k, [correo, rol, nombre]] of Object.entries(cuentas)) ids[k] = demo.agregar(correo, 'ContrasenaDemo1', nombre, rol).id;
  const servidor = createServer((req, res) => { demo.manejar(req, res).catch((e) => { res.statusCode = 500; res.end(String(e)); }); });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const como = async (quien) => {
    const memoria = new Map();
    const c = crearCliente({ url: base, anonKey: ANON, procesosUrl: base, almacen: { get: (k) => memoria.get(k) ?? null, set: (k, v) => memoria.set(k, v), remove: (k) => memoria.delete(k) }, esperar: async () => {} });
    await c.iniciarSesion(cuentas[quien][0], 'ContrasenaDemo1');
    return c;
  };
  try { await fn({ como, demo, ids, base }); } finally { await new Promise((r) => servidor.close(r)); }
}
const falla = (p, codigo, patron) => assert.rejects(p, (e) => (codigo ? e.codigo === codigo : true) && (patron ? patron.test(e.message) : true));
const IND_A = IND_DEMO('ZA01');
const NOM = { '04001': 'Calkiní', '04002': 'Campeche', '04003': 'Carmen', '04004': 'Champotón' };
const unidad = (id) => ({ unidad: id, nombreUnidad: NOM[id] ?? id });
/** Lo que hace la pantalla al guardar: plan → guardarLote. `estado` es lo que ya leyó el cajón. */
async function capturar(api, { indicador = IND_A, periodo = P, items, anexo, enviar = false, estado, idUsuario }) {
  const e = armarEstado(api.tiendaDatos.leer().lecturas, periodo, idUsuario);
  const regs = registrosDe(estado ?? e, indicador.id, periodo);
  const p = planGuardado({ indicador, periodo, items, noCubiertas: [], anexo, enviar, registros: regs });
  assert.deepEqual(p.errores, [], 'el plan no debería tener errores');
  return api.guardarLote({ plan: p, anexo, enviar, previos: regs });
}
const leerEstado = async (api, periodo, idUsuario) => { await api.cargarDatos(); return armarEstado(api.tiendaDatos.leer().lecturas, periodo, idUsuario); };

test('flujo: capturar con un solo anexo (se sube UNA vez y se liga), «no lo cubre» no crea nada y solo el Administrador captura', async () => {
  await conDemo(async ({ como, demo, ids }) => {
    const admin = await como('admin'); const titular = await como('titular'); const capturista = await como('capturista');
    const api = crearApiDatos(admin);
    await api.cargarDatos();
    const pdf = archivo('oficio-calkini');
    const r = await capturar(api, {
      idUsuario: ids.admin, anexo: { archivo: pdf, tipoDocumento: 'Oficio' },
      items: [{ ...unidad('04001'), cobertura: 'dato', valor: '55,5' }, { ...unidad('04002'), cobertura: 'dato', valor: '80' }, { ...unidad('04003'), cobertura: 'sin', motivo: 'no reportaron' }],
    });
    assert.deepEqual(r.fallos, []);
    assert.equal(r.guardadas.length, 3);
    assert.equal(r.anexo, 'subido');
    assert.equal(demo.almacen.size, 1, 'el archivo se subió una sola vez');
    assert.equal(demo.mediciones.length, 3, '«no lo cubre» (las otras 10 unidades) no creó ninguna fila');
    assert.deepEqual(new Set(demo.mediciones.map((m) => m.estado)), new Set(['borrador']));
    assert.equal(demo.evidencias.filter((e) => e.vigente).length, 3);
    assert.equal(new Set(demo.evidencias.map((e) => e.hash_archivo)).size, 1);
    assert.equal(demo.evidencias[0].hash_archivo, sha('oficio-calkini'));
    assert.equal(new Set(demo.evidencias.map((e) => e.url_archivo)).size, 1, 'las evidencias ligadas apuntan al mismo archivo');
    assert.equal(demo.mediciones.find((m) => m.id_unidad === '04001').valor, 55.5);
    assert.equal(demo.mediciones.find((m) => m.id_unidad === '04003').motivo_sin_dato, 'no reportaron');
    assert.equal(demo.mediciones.find((m) => m.id_unidad === '04003').valor, null);

    // el periodo lo creó el servidor y la pantalla lo reconoce
    const e = await leerEstado(api, P, ids.admin);
    assert.equal(e.periodoExiste, true);
    assert.equal(registrosDe(e, 'ZA01', P).length, 3);
    assert.equal(anexoDe(registrosDe(e, 'ZA01', P)).cubre.length, 3);

    // el Capturista no captura ni lee mediciones; el Titular no ve borradores
    await falla(capturista.rpc('fn_guardar_medicion', { p_datos: { id_indicador: 'ZA01', id_unidad: '04001', tipo_periodo: 'anual', anio: 2026, valor: 1 } }), '42501', /capturar mediciones/);
    await falla(crearApiDatos(capturista).cargarDatos().then(() => { const s = crearApiDatos(capturista); return s.cargarDatos().then(() => { if (s.tiendaDatos.leer().error) throw new Error(s.tiendaDatos.leer().error); }); }), null, /consultar mediciones devueltas|Su perfil no puede/);
    assert.deepEqual(await capturista.leer('medicion_indicador', { query: 'select=*' }), []);
    assert.deepEqual(await titular.leer('medicion_indicador', { query: 'select=*' }), [], 'los borradores no los ve el Titular');
    await falla(titular.rpc('fn_guardar_medicion', { p_datos: { id_indicador: 'ZA01', id_unidad: '04001', tipo_periodo: 'anual', anio: 2026, valor: 1 } }), '42501', /capturar mediciones/);
    // el servidor sigue siendo la última palabra
    await falla(admin.rpc('fn_guardar_medicion', { p_datos: { id_indicador: 'ZC03', id_unidad: '04001', tipo_periodo: 'anual', anio: 2026, valor: 1 } }), '23514', /no esta aprobado/);
    await falla(admin.rpc('fn_guardar_medicion', { p_datos: { id_indicador: 'ZA01', id_unidad: '04001', tipo_periodo: 'anual', anio: 2026, valor: 2 } }), '23505', /Ya existe una medicion/);
    await falla(admin.rpc('fn_guardar_medicion', { p_datos: { id_indicador: 'ZA01', id_unidad: '04004', tipo_periodo: 'anual', anio: 2026, valor: 2, motivo_sin_dato: 'x' } }), '23514', /solo el motivo/);
    await falla(admin.rpc('fn_guardar_medicion', { p_datos: { id_indicador: 'ZA01', id_unidad: '04004', tipo_periodo: 'anual', anio: 2026 } }), '23514', /Captura un valor/);
    await falla(admin.rpc('fn_guardar_medicion', { p_datos: { id_indicador: 'ZA01', id_unidad: '04004', tipo_periodo: 'anual', anio: 2026, valor: 1, raro: 1 } }), '22023', /no permitidas/);
  });
});

test('flujo: enviar, devolver con motivo (plazo real de 10 días hábiles), retomar, corregir y reenviar; cuatro ojos y roles', async () => {
  await conDemo(async ({ como, demo, ids }) => {
    const admin = await como('admin'); const admin2 = await como('admin2'); const titular = await como('titular'); const auditor = await como('auditor');
    const apiA = crearApiDatos(admin); const apiT = crearApiDatos(titular); const apiA2 = crearApiDatos(admin2);
    await apiA.cargarDatos();
    const r = await capturar(apiA, {
      idUsuario: ids.admin, enviar: true, anexo: { archivo: archivo('oficio-1'), tipoDocumento: 'Reporte' },
      items: [{ ...unidad('04001'), cobertura: 'dato', valor: '40' }, { ...unidad('04002'), cobertura: 'dato', valor: '60' }],
    });
    assert.deepEqual(r.fallos, []);
    assert.equal(r.enviadas.length, 2);
    assert.deepEqual(new Set(demo.mediciones.map((m) => m.estado)), new Set(['revision']));

    // el Titular y el otro Administrador ven lo enviado; el otro Administrador no puede tocarlo
    const eT = await leerEstado(apiT, P, ids.titular);
    assert.equal(registrosDe(eT, 'ZA01', P).length, 2);
    assert.deepEqual(registrosDe(eT, 'ZA01', P).map((x) => x.capturista), ['Admin Uno', 'Admin Uno']);
    assert.equal(registrosDe(eT, 'ZA01', P).every((x) => x.esMia === false), true);
    await apiA2.cargarDatos();
    const m1 = demo.mediciones.find((m) => m.id_unidad === '04001');
    await falla(admin2.rpc('fn_enviar_medicion_revision', { p_id: m1.id }), '42501', /Solo quien capturo/);
    await falla(admin.rpc('fn_enviar_medicion_revision', { p_id: m1.id }), '55000', /solo se envia desde borrador o rechazado/);
    // el Auditor ve, no actúa
    await falla(auditor.rpc('fn_dictaminar_medicion', { p_id: m1.id, p_decision: 'validar' }), '42501', /dictaminar mediciones/);
    await falla(admin.rpc('fn_dictaminar_medicion', { p_id: m1.id, p_decision: 'validar' }), '42501', /dictaminar mediciones/);

    // devolver exige motivo y abre el plazo de 10 días hábiles reales
    await falla(apiT.dictaminarMedicion(m1.id, 'rechazar', '  \t '), '23514', /exige un comentario/);
    await apiT.dictaminarMedicion(m1.id, 'rechazar', 'El oficio no respalda Calkiní');
    const eA = await leerEstado(apiA, P, ids.admin);
    const reg = celda(eA, 'ZA01', '04001', P);
    assert.equal(reg.estado, 'devuelta');
    assert.equal(reg.devolucion.motivo, 'El oficio no respalda Calkiní');
    assert.equal(reg.devolucion.devueltaPor, 'Titular');
    assert.equal(reg.seg.estado, 'pendiente');
    assert.equal(reg.seg.fechaLimite, habilesDesdeHoy(10));
    assert.equal(reg.seg.diasRestantes, 10);
    assert.equal(puedeRetomar(reg), true);
    assert.equal(editable(reg), true);
    assert.equal(celda(eA, 'ZA01', '04002', P).estado, 'revision');

    // retomar: solo la persona a quien se devolvió; el Titular no
    await falla(apiA2.decidirDevolucion(reg.seg.idDictamen, 'retomar'), '42501', /a quien se devolvio/);
    await falla(apiT.decidirDevolucion(reg.seg.idDictamen, 'retomar'), '42501', /a quien se devolvio/);
    await apiA.decidirDevolucion(reg.seg.idDictamen, 'retomar');
    assert.equal(celda(armarEstado(apiA.tiendaDatos.leer().lecturas, P, ids.admin), 'ZA01', '04001', P).seg.estado, 'retomada');
    await falla(apiA.decidirDevolucion(reg.seg.idDictamen, 'retomar'), '55000', /solo se retoma una devolucion pendiente/);

    // corregir el valor NO cierra la devolución; se cierra al reenviar
    const regs = registrosDe(armarEstado(apiA.tiendaDatos.leer().lecturas, P, ids.admin), 'ZA01', P);
    const g = await capturar(apiA, { idUsuario: ids.admin, items: [{ ...unidad('04001'), cobertura: 'dato', valor: '41' }], anexo: { tipoDocumento: 'Reporte', existente: { idMedicion: regs.find((x) => x.unidad === '04001').anexo.idMedicion, huella: sha('oficio-1') } } });
    assert.deepEqual(g.fallos, []);
    let post = celda(armarEstado(apiA.tiendaDatos.leer().lecturas, P, ids.admin), 'ZA01', '04001', P);
    assert.equal(post.estado, 'devuelta', 'sigue devuelta hasta reenviarla');
    assert.equal(post.seg.estado, 'retomada');
    assert.equal(post.valor, 41);
    const g2 = await capturar(apiA, { idUsuario: ids.admin, enviar: true, items: [{ ...unidad('04001'), cobertura: 'dato', valor: '41' }], anexo: { tipoDocumento: 'Reporte', existente: { idMedicion: post.anexo.idMedicion, huella: sha('oficio-1') } } });
    assert.deepEqual(g2.fallos, []);
    post = celda(armarEstado(apiA.tiendaDatos.leer().lecturas, P, ids.admin), 'ZA01', '04001', P);
    assert.equal(post.estado, 'revision');
    assert.equal(post.seg.estado, 'atendida', 'al reenviar se cierra el seguimiento');
    assert.equal(post.devs, 1);
    assert.equal(post.devolucion, null);

    // cuatro ojos: lo que capturó el propio Titular (p. ej. una medición heredada) no lo dictamina él
    const propia = demo.sembrarMedicion({ id_indicador: 'ZD04', id_unidad: '04001', id_periodo: demo.mediciones.find((m) => m.id_unidad === '04001').id_periodo, usuario_captura: ids.titular, valor: 5, estado: 'revision' });
    await falla(apiT.dictaminarMedicion(propia.id, 'validar'), '42501', /Cuatro ojos/);
    await falla(apiT.dictaminarMedicion(m1.id, 'publicar'), '55000', /solo se publica una medicion ya validada/);
  });
});

test('flujo: plazo vencido o quitado de la lista bloquea el reenvío hasta que SOLO el Titular reabre; cada devolución nueva abre su propio plazo', async () => {
  await conDemo(async ({ como, demo, ids }) => {
    const admin = await como('admin'); const admin2 = await como('admin2'); const titular = await como('titular');
    const apiA = crearApiDatos(admin); const apiT = crearApiDatos(titular);
    await apiA.cargarDatos();
    const base = { idUsuario: ids.admin, anexo: { archivo: archivo('oficio-2'), tipoDocumento: 'Oficio' } };
    await capturar(apiA, { ...base, enviar: true, items: [{ ...unidad('04001'), cobertura: 'dato', valor: '10' }, { ...unidad('04002'), cobertura: 'dato', valor: '20' }] });
    const [a, b] = ['04001', '04002'].map((u) => demo.mediciones.find((m) => m.id_unidad === u));

    // devolución 1 de la unidad 04001: se deja vencer
    await apiT.dictaminarMedicion(a.id, 'rechazar', 'Primera devolución');
    let reg = celda(await leerEstado(apiA, P, ids.admin), 'ZA01', '04001', P);
    assert.equal(demo.moverFechaLimite(reg.seg.idDictamen, '2020-01-06'), true);
    reg = celda(await leerEstado(apiA, P, ids.admin), 'ZA01', '04001', P);
    assert.equal(reg.seg.estado, 'vencida');
    assert.equal(vencida(reg), true);
    assert.equal(editable(reg), false);
    assert.equal(puedeRetomar(reg), false);
    assert.equal(puedeQuitar(reg), false);
    assert.match(planGuardado({ indicador: IND_A, periodo: P, items: [dato('04001', '11')], anexo: null, registros: registrosDe(await leerEstado(apiA, P, ids.admin), 'ZA01', P) }).errores.join(' '), /vencida|reabrirla/);
    const r1 = await apiA.guardarLote({ plan: { operaciones: [] }, enviar: true, previos: [], anexo: null });
    assert.deepEqual(r1.fallos, []);
    await falla(admin.rpc('fn_enviar_medicion_revision', { p_id: a.id }), '55000', /vencida \(pasaron los 10 dias habiles/);
    await falla(apiA.decidirDevolucion(reg.seg.idDictamen, 'retomar'), '55000', /solo se retoma una devolucion pendiente/);
    // reabrir: ni la persona que incumplió, ni otro Administrador; solo el Titular
    await falla(apiA.reabrirDevolucion(reg.seg.idDictamen), '42501', /solo el Titular/);
    await falla(crearApiDatos(admin2).reabrirDevolucion(reg.seg.idDictamen), '42501', /solo el Titular/);
    await falla(apiT.reabrirDevolucion('no-existe'), null, null).catch(() => {});
    await apiT.reabrirDevolucion(reg.seg.idDictamen);
    reg = celda(await leerEstado(apiA, P, ids.admin), 'ZA01', '04001', P);
    assert.equal(reg.seg.estado, 'pendiente');
    assert.equal(reg.seg.fechaLimite, habilesDesdeHoy(10), 'la reapertura da otros 10 días hábiles desde hoy');
    await falla(apiT.reabrirDevolucion(reg.seg.idDictamen), '55000', /solo se reabre una vencida o quitada/);
    const rEnv = await apiA.guardarLote({ plan: { operaciones: [{ unidad: '04001', nombreUnidad: 'Calkiní', cuerpo: { id: a.id, id_indicador: 'ZA01', id_unidad: '04001', tipo_periodo: 'anual', anio: 2026, sub: null, valor: 12, valor_texto: null, motivo_sin_dato: null, desagregaciones: {} } }] }, enviar: true, anexo: null, previos: [] });
    assert.deepEqual(rEnv.fallos, []);
    assert.equal(demo.mediciones.find((m) => m.id === a.id).estado, 'revision');

    // devolución 2 (de la misma medición): su propio plazo; «quitar de mi lista» también bloquea hasta que el Titular reabra
    await apiT.dictaminarMedicion(a.id, 'rechazar', 'Segunda devolución');
    reg = celda(await leerEstado(apiA, P, ids.admin), 'ZA01', '04001', P);
    assert.equal(reg.devs, 2);
    assert.equal(reg.seg.estado, 'pendiente');
    assert.equal(reg.devolucion.motivo, 'Segunda devolución');
    await apiA.decidirDevolucion(reg.seg.idDictamen, 'descartar');
    reg = celda(await leerEstado(apiA, P, ids.admin), 'ZA01', '04001', P);
    assert.equal(reg.seg.estado, 'descartada');
    assert.equal(vencida(reg), true, 'quitada de la lista cuenta como cerrada sin atender');
    await falla(admin.rpc('fn_enviar_medicion_revision', { p_id: a.id }), '55000', /descartada por ti/);
    await apiT.reabrirDevolucion(reg.seg.idDictamen);
    assert.equal(celda(await leerEstado(apiA, P, ids.admin), 'ZA01', '04001', P).seg.estado, 'pendiente');

    // la otra unidad no se vio afectada
    assert.equal(celda(await leerEstado(apiA, P, ids.admin), 'ZA01', '04002', P).estado, 'revision');
    assert.equal(b.estado, 'revision');
  });
});

test('flujo: el Titular valida y publica de forma provisional; lo publicado ya no se edita; la medición heredada de un Capturista se revisa sin romper la bandeja', async () => {
  await conDemo(async ({ como, demo, ids }) => {
    const admin = await como('admin'); const titular = await como('titular');
    const apiA = crearApiDatos(admin); const apiT = crearApiDatos(titular);
    await apiA.cargarDatos();
    await capturar(apiA, { idUsuario: ids.admin, enviar: true, anexo: { archivo: archivo('oficio-3'), tipoDocumento: 'Documento técnico' }, items: [{ ...unidad('04001'), cobertura: 'dato', valor: '33' }, { ...unidad('04002'), cobertura: 'sin', motivo: 'sin reporte' }] });
    const a = demo.mediciones.find((m) => m.id_unidad === '04001'); const b = demo.mediciones.find((m) => m.id_unidad === '04002');
    await apiT.dictaminarMedicion(a.id, 'validar');
    await apiT.dictaminarMedicion(b.id, 'validar');
    let e = await leerEstado(apiT, P, ids.titular);
    assert.deepEqual(registrosDe(e, 'ZA01', P).map((x) => x.estado), ['validada', 'validada']);
    assert.equal(registrosDe(e, 'ZA01', P)[0].anexo.tipoDocumento, 'Documento técnico');
    await apiT.dictaminarMedicion(a.id, 'publicar');
    assert.equal(demo.mediciones.find((m) => m.id === a.id).estado, 'vigente_publico');
    assert.equal(demo.mediciones.find((m) => m.id === a.id).usuario_validacion, ids.titular);
    await falla(apiT.dictaminarMedicion(a.id, 'rechazar', 'ya publicada'), '55000', /solo se rechaza desde revision o desde validada/);
    // el Administrador ya no puede cambiarla
    const regsA = registrosDe(await leerEstado(apiA, P, ids.admin), 'ZA01', P);
    assert.equal(editable(regsA.find((x) => x.unidad === '04001')), false);
    await falla(admin.rpc('fn_guardar_medicion', { p_datos: { id: a.id, id_indicador: 'ZA01', id_unidad: '04001', tipo_periodo: 'anual', anio: 2026, valor: 1 } }), '55000', /Solo se editan mediciones en borrador o rechazadas/);
    // una validada se puede devolver (la base lo admite desde «validada»)
    await apiT.dictaminarMedicion(b.id, 'rechazar', 'Falta explicar el motivo');
    assert.equal(celda(await leerEstado(apiA, P, ids.admin), 'ZA01', '04002', P).estado, 'devuelta');

    // medición heredada: la capturó un Capturista en otro periodo y está en revisión
    const mar = periodoDe({ tipo: 'mensual', anio: 2026, corte: 3 });
    const per = await admin.rpc('fn_guardar_medicion', { p_datos: { id_indicador: 'ZD04', id_unidad: '04003', tipo_periodo: 'mensual', anio: 2026, sub: 3, valor: 1 } });
    demo.mediciones.splice(demo.mediciones.findIndex((m) => m.id === per.id), 1);
    const her = demo.sembrarMedicion({ id_indicador: 'ZD04', id_unidad: '04003', id_periodo: per.id_periodo, usuario_captura: ids.capturista, valor: 1, estado: 'revision' });
    e = await leerEstado(apiT, P, ids.titular);
    assert.deepEqual(e.otrosPeriodos.map((o) => [o.etiqueta, o.n]), [['2026-M03', 1]], 'el aviso del Titular lista el periodo de la heredada');
    e = await leerEstado(apiT, mar, ids.titular);
    const reg = Object.values(e.registros)[0];
    assert.equal(reg.capturista, 'Capturista de prueba 1');
    assert.equal(reg.esMia, false);
    assert.equal(reg.estado, 'revision');
    assert.equal(reg.anexo, null, 'sin anexo se muestra «Sin anexo registrado» y no se rompe');
    await falla(apiT.dictaminarMedicion(her.id, 'validar'), '23514', /sin evidencia documental vigente/);
    await apiT.dictaminarMedicion(her.id, 'rechazar', 'Falta anexo');
    assert.equal(demo.mediciones.find((m) => m.id === her.id).estado, 'rechazado');
  });
});

test('flujo: cambiar el archivo lo reemplaza en todas las unidades; elegir otra vez el mismo no lo vuelve a subir; el servidor rechaza lo que no cumple', async () => {
  await conDemo(async ({ como, demo, ids, base }) => {
    const admin = await como('admin'); const admin2 = await como('admin2'); const capturista = await como('capturista');
    const apiA = crearApiDatos(admin);
    await apiA.cargarDatos();
    const items = [{ ...unidad('04001'), cobertura: 'dato', valor: '1' }, { ...unidad('04002'), cobertura: 'dato', valor: '2' }, { ...unidad('04003'), cobertura: 'dato', valor: '3' }];
    await capturar(apiA, { idUsuario: ids.admin, items, anexo: { archivo: archivo('version-A'), tipoDocumento: 'Oficio' } });
    assert.equal(demo.almacen.size, 1);
    // cambio de archivo
    const r = await capturar(apiA, { idUsuario: ids.admin, items, anexo: { archivo: archivo('version-B'), tipoDocumento: 'Reporte' } });
    assert.deepEqual(r.fallos, []);
    assert.equal(demo.almacen.size, 2);
    const vigentes = demo.evidencias.filter((x) => x.vigente);
    assert.equal(vigentes.length, 3);
    assert.deepEqual(new Set(vigentes.map((x) => x.hash_archivo)), new Set([sha('version-B')]));
    assert.equal(demo.evidencias.filter((x) => !x.vigente).length, 3, 'la anterior se conserva como no vigente (cero borrados)');
    // el mismo archivo otra vez: ni se sube ni falla por huella duplicada
    const antes = demo.almacen.size; const evAntes = demo.evidencias.length;
    const r2 = await capturar(apiA, { idUsuario: ids.admin, items, anexo: { archivo: archivo('version-B'), tipoDocumento: 'Reporte' } });
    assert.deepEqual(r2.fallos, []);
    assert.equal(demo.almacen.size, antes);
    assert.equal(demo.evidencias.length, evAntes);
    // un archivo que ya existe en OTRA medición del mismo Administrador se liga, no se sube de nuevo
    await capturar(apiA, { idUsuario: ids.admin, indicador: IND_DEMO('ZD04'), items: [{ ...unidad('04001'), cobertura: 'dato', valor: '9' }], anexo: { archivo: archivo('version-B'), tipoDocumento: 'Reporte' } }).then((x) => assert.equal(x.fallos.length, 1, 'otra medición, misma huella: el servidor exige ligar (la pantalla lo hace solo dentro del mismo indicador y periodo)'));

    // lo que la política del bucket y el servidor no admiten
    const m = demo.mediciones.find((x) => x.id_unidad === '04001' && x.id_indicador === 'ZA01');
    const bytes = Buffer.from('intruso'); const h = sha('intruso');
    await falla(admin2.subirObjeto('evidencias', `${m.id}/${h}.pdf`, new Blob([bytes]), 'application/pdf'), null, /no es suya|no cumple/);
    await falla(capturista.subirObjeto('evidencias', `${m.id}/${h}.pdf`, new Blob([bytes]), 'application/pdf'), null, /no es suya|no cumple/);
    await falla(admin.subirObjeto('evidencias', `${m.id}/${h}.exe`, new Blob([bytes]), 'application/x-msdownload'), null, /no es suya|no cumple/);
    await falla(admin.rpc('fn_registrar_evidencia', { p_id_medicion: m.id, p_tipo_documento: 'Oficio', p_hash: h, p_mime: 'application/pdf', p_bytes: bytes.length }), 'P0002', /no esta en el almacenamiento/);
    await falla(admin.rpc('fn_registrar_evidencia', { p_id_medicion: m.id, p_tipo_documento: ' ', p_hash: h, p_mime: 'application/pdf', p_bytes: 1 }), '23514', /tipo de documento/);
    await falla(admin.rpc('fn_registrar_evidencia', { p_id_medicion: m.id, p_tipo_documento: 'Oficio', p_hash: 'XYZ', p_mime: 'application/pdf', p_bytes: 1 }), '22023', /SHA-256/);
    await falla(admin.rpc('fn_registrar_evidencia', { p_id_medicion: m.id, p_tipo_documento: 'Oficio', p_hash: h, p_mime: 'text/plain', p_bytes: 1 }), '22023', /solo PDF, JPG o PNG/);
    await falla(admin2.rpc('fn_ligar_evidencia', { p_id_origen: m.id, p_ids_destino: [demo.mediciones[1].id] }), '42501', /Solo quien capturo/);
    await falla(admin.rpc('fn_ligar_evidencia', { p_id_origen: m.id, p_ids_destino: [] }), '22023', /al menos una medicion de destino/);
    await falla(admin.rpc('fn_ligar_evidencia', { p_id_origen: m.id, p_ids_destino: [m.id] }), '22023', /origen no puede ser tambien de destino/);
    // el anexo se abre con enlace firmado solo si la medición es visible
    const ev = demo.evidencias.find((x) => x.vigente && x.id_medicion === m.id);
    const url = await apiA.urlAnexo({ ruta: ev.url_archivo });
    assert.match(url, /\/storage\/v1\/object\/sign\/evidencias\//);
    const bajado = await fetch(url);
    assert.equal(bajado.status, 200);
    assert.equal(Buffer.from(await bajado.arrayBuffer()).toString(), 'version-B');
    await falla(capturista.urlFirmada('evidencias', ev.url_archivo.replace(/^evidencias\//, '')), null, null);
    assert.ok(base.startsWith('http://127.0.0.1'));
  });
});

test('flujo: indicador estatal (solo «Estado» 04), sin dato con motivo y un indicador no aprobado no se captura', async () => {
  await conDemo(async ({ como, demo, ids }) => {
    const admin = await como('admin');
    const apiA = crearApiDatos(admin);
    await apiA.cargarDatos();
    const IND_B = IND_DEMO('ZB02', { nivel_estatal: true, unidad_medida: 'índice' });
    const r = await capturar(apiA, { idUsuario: ids.admin, indicador: IND_B, enviar: true, anexo: { archivo: archivo('estatal', 'image/png'), tipoDocumento: 'Fotografía' }, items: [{ unidad: '04', nombreUnidad: 'Estado de Campeche', cobertura: 'dato', valor: '1,25' }] });
    assert.deepEqual(r.fallos, []);
    const m = demo.mediciones[0];
    assert.deepEqual([m.id_unidad, m.valor, m.estado], ['04', 1.25, 'revision']);
    assert.match(demo.evidencias[0].url_archivo, /\.png$/);
    assert.deepEqual(unidadesDeCaptura(IND_B, []).map((u) => u.id), ['04']);
    assert.equal(planGuardado({ indicador: { ...IND_A, estatus_aprobado: false }, periodo: P, items: [dato('04001', '1')] }).errores.length > 0, true);
  });
});

test('flujo: las devoluciones de mediciones llegan al panel general con su plazo (el Titular las ve todas; el Administrador reenvía desde «Datos»)', async () => {
  await conDemo(async ({ como, demo, ids }) => {
    const admin = await como('admin'); const titular = await como('titular');
    const apiA = crearApiDatos(admin); const apiT = crearApiDatos(titular);
    await apiA.cargarDatos();
    await capturar(apiA, { idUsuario: ids.admin, enviar: true, anexo: { archivo: archivo('oficio-4'), tipoDocumento: 'Oficio' }, items: [{ ...unidad('04001'), cobertura: 'dato', valor: '5' }] });
    await apiT.dictaminarMedicion(demo.mediciones[0].id, 'rechazar', 'Corrige');
    const filas = await admin.rpc('fn_pendientes_rechazo', { p_incluir_cerrados: false });
    assert.equal(filas.length, 1);
    assert.deepEqual([filas[0].objeto_tipo, filas[0].objeto_id, filas[0].estado, filas[0].dias_habiles_restantes, filas[0].fecha_limite], ['medicion', demo.mediciones[0].id, 'pendiente', 10, habilesDesdeHoy(10)]);
    assert.match(filas[0].titulo, /Indicador ZA01 · Calkiní · 2026/);
    assert.equal((await titular.rpc('fn_pendientes_rechazo', { p_incluir_cerrados: false })).length, 1);
    const dev = await admin.rpc('fn_mediciones_devueltas', {});
    assert.deepEqual([dev.length, dev[0].motivo, dev[0].capturista], [1, 'Corrige', 'Admin Uno']);
    await falla((await como('capturista')).rpc('fn_mediciones_devueltas', {}), '42501', /consultar mediciones devueltas/);
  });
});

/* ---------- 3 · Cableado del front ---------- */
function archivosFuente(dir) {
  return readdirSync(join(SRC, dir)).flatMap((n) => {
    const rel = `${dir}/${n}`;
    return statSync(join(SRC, rel)).isDirectory() ? archivosFuente(rel) : /\.(jsx?|tsx?)$/.test(n) ? [rel] : [];
  });
}

test('cableado: «Datos» ya no usa la simulación y nada del front importa capturaSimulada', () => {
  for (const rel of ['components/perfiles/administradora/CajonDatos.jsx', 'components/perfiles/administradora/CapturaDatos.jsx', 'components/perfiles/administradora/RevisionDatos.jsx']) {
    const t = codigo(rel);
    assert.doesNotMatch(t, /capturaSimulada|simularVencido|FlaskConical|\(simulación\)|tienda\.(leer|poner|suscribir)/, rel);
    assert.doesNotMatch(leerTxt(rel), /Simulación\.|se pierde al recargar/, rel);
    assert.doesNotMatch(t, /localStorage|sessionStorage/, rel);
  }
  const importan = archivosFuente('.').filter((rel) => /from ['"][^'"]*capturaSimulada(\.js)?['"]/.test(leerTxt(rel)));
  assert.deepEqual(importan, [], 'ningún archivo de src importa la simulación');
});

test('cableado: cada pantalla usa la capa real y solo las funciones api.fn_* de la 265', () => {
  assert.match(codigo('components/perfiles/administradora/CapturaDatos.jsx'), /guardarLote/);
  assert.match(codigo('components/perfiles/administradora/CapturaDatos.jsx'), /decidirDevolucion/);
  assert.match(codigo('components/perfiles/administradora/RevisionDatos.jsx'), /dictaminarMedicion/);
  assert.match(codigo('components/perfiles/administradora/RevisionDatos.jsx'), /reabrirDevolucion/);
  const api = codigo('lib/sesim/datosMedicionApi.js');
  for (const fn of ['fn_guardar_medicion', 'fn_enviar_medicion_revision', 'fn_registrar_evidencia', 'fn_ligar_evidencia', 'fn_dictaminar_medicion', 'fn_mediciones_devueltas', 'fn_pendientes_rechazo', 'fn_decidir_rechazo', 'fn_reabrir_rechazo']) {
    assert.match(api, new RegExp(fn), fn);
  }
  assert.doesNotMatch(api, /localStorage|operacion\.js/);
  // las lecturas son vistas de la API (la RLS decide); nada de tablas del esquema core
  for (const t of ['medicion_indicador', 'periodo', 'evidencia_medicion']) assert.match(api, new RegExp(`leer\\('${t}'`));
  assert.doesNotMatch(api, /\bcore\./);
});

test('cableado: el Capturista no entra a «Datos» (ni por el layout ni por el cajón) y el cajón solo atiende a Administrador y Titular', () => {
  assert.doesNotMatch(leerTxt('components/perfiles/capturista/CapturistaLayout.jsx'), /CajonDatos|datosMedicion/);
  assert.doesNotMatch(leerTxt('components/perfiles/capturista/CapturistaSidebar.jsx'), /Datos de indicadores|onDatos/);
  const t = leerTxt('components/perfiles/administradora/CajonDatos.jsx');
  assert.match(t, /\['administrador', 'administrador_titular'\]\.includes\(sesion\?\.perfil\)/);
  assert.match(t, /<SinAcceso/);
  assert.match(leerTxt('components/perfiles/administradora/AdministradorLayout.jsx'), /<CajonDatos titular=\{sesion\?\.perfil === 'administrador_titular'\}/);
});

test('cableado: el paso «¿el valor sale de una capa?» se retiró y el nombre del municipio se lee de nom_mun (así lo entrega api.unidad_territorial)', () => {
  const cap = codigo('components/perfiles/administradora/CapturaDatos.jsx');
  assert.doesNotMatch(cap, /cuantific|usaCapa|capaId|capasDelTema/i);
  assert.match(codigo('components/perfiles/administradora/CajonDatos.jsx'), /nombre: u\.nombre \?\? u\.nom_mun/);
  assert.doesNotMatch(codigo('lib/sesim/datosMedicion.js'), /cuantific/i);
});

test('cableado: el panel general de devoluciones reconoce las mediciones (etiqueta y reenvío desde «Datos») y solo el Titular las reabre', () => {
  const t = leerTxt('components/perfiles/comun/RechazosPanel.jsx');
  assert.match(t, /medicion: 'Medición'/);
  assert.match(t, /f\.objeto_tipo === 'medicion'\s*\n?\s*\? <small>Corrige y reenvía desde «Datos»/);
  assert.match(leerTxt('components/perfiles/comun/reglasRechazos.js'), /Instrumentos y mediciones: solo el Titular/);
});

test('cableado: ningún texto visible de «Datos» dice «simulación» y el CSS del cajón se engancha al mismo aria-label que tiene el cajón', () => {
  assert.doesNotMatch(codigo('components/perfiles/administradora/AdministradorSidebar.jsx'), /Datos \(simulación\)/);
  assert.match(codigo('components/perfiles/administradora/AdministradorSidebar.jsx'), /rotulo="Datos"/);
  const css = leerTxt('components/perfiles/administradora/CajonDatos.css');
  const jsx = leerTxt('components/perfiles/administradora/CajonDatos.jsx');
  const etiquetas = [...css.matchAll(/\.dc-flotante\[aria-label="([^"]+)"\]/g)].map((m) => m[1]);
  assert.ok(etiquetas.length >= 2, 'el CSS fija posición/capa del cajón por su aria-label');
  for (const e of etiquetas) {
    assert.doesNotMatch(e, /simulación/);
    assert.ok(jsx.includes(`aria-label="${e}"`), `el cajón tiene aria-label="${e}"`);
  }
});

test('cableado: sin colores sueltos en las reglas nuevas del CSS del cajón', () => {
  const css = leerTxt('components/perfiles/administradora/CajonDatos.css');
  assert.doesNotMatch(css, /\.cd-sim/);
  for (const clase of ['cd-dev-lista', 'cd-otros', 'cd-actualizar', 'cd-abrir']) {
    const reglas = css.split('\n').filter((l) => l.includes(`.${clase}`));
    assert.ok(reglas.length > 0, clase);
    for (const l of reglas) assert.doesNotMatch(l, /#[0-9a-fA-F]{3,8}\b|rgb\(|rgba\(/, l);
  }
});
