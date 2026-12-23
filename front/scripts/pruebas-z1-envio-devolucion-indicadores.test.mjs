// Bloque 2 · Paso 2 (front): envío de indicadores a revisión y devolución con nota (migración 263).
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-z1-envio-devolucion-indicadores.test.mjs
// Tres partes: (1) lógica pura del cliente; (2) flujo completo contra el backend de demostración, que imita las reglas de la 263,
// leyendo y escribiendo con el mismo cliente que usa la interfaz; (3) cableado del front (sin botones muertos ni retiro del envío).
// Las rutas se arman con fileURLToPath y el texto se lee sin CR, para que pasen igual en Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { crearCliente } from '../src/lib/sesim/supabase.js';
import { fusionarEnvio, leerIndicadores, leerIndicador } from '../src/lib/sesim/indicadoresEnvio.js';
import { comentarioDevolucion, estadoIndicador, accionesFicha, faltanDatos, cargaGuardar, formularioDe } from '../src/components/perfiles/administradora/reglasFichaIndicador.js';
import { indicadorPorAtender, repartirBandeja } from '../src/components/perfiles/administradora/reglasMesa.js';
import { estadoDe, recorridoDe } from '../src/components/trazabilidad/datos.js';
import { crearServidorDemo } from './demo/servidorDemo.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url)).replace(/\\/g, '/');
const leer = (rel) => readFileSync(join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');
/** El código sin comentarios (los comentarios explican la regla y pueden nombrar lo que NO existe). */
const codigo = (rel) => leer(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const ANON = 'anon-demo';
const COMPLETO = { id_eje: 2, id_sector: 'SD-04', id_fuente: 7, nivel_mir: 'Propósito', tendencia: 'Ascendente', unidad_medida: 'porcentaje', base_medicion: 'Por cada 100 mil habitantes', frecuencia_medicion: 'anual', tipo_meta: 'absoluta' };

/* ---------- 1 · Lógica pura ---------- */
test('fusionarEnvio: une el envío y la devolución MÁS RECIENTE de cada indicador, sin tocar las entradas', () => {
  const inds = [{ id: 'A', nombre: 'a' }, { id: 'B', nombre: 'b' }, { id: 'C', nombre: 'c' }];
  const envios = [{ id_indicador: 'B', enviado_revision_en: '2026-12-23T10:00:00Z', enviado_revision_por: 'u1' }];
  const dic = [
    { id: 'd1', objeto_tipo: 'indicador', objeto_id: 'A', decision: 'rechazar', comentario: 'vieja', fecha: '2026-12-20T10:00:00Z' },
    { id: 'd2', objeto_tipo: 'indicador', objeto_id: 'A', decision: 'rechazar', comentario: 'nueva', fecha: '2026-12-22T10:00:00Z' },
    { id: 'd3', objeto_tipo: 'medicion', objeto_id: 'C', decision: 'rechazar', comentario: 'de una medición', fecha: '2026-12-22T10:00:00Z' },
    { id: 'd4', objeto_tipo: 'indicador', objeto_id: 'C', decision: 'validar', comentario: 'no es devolución', fecha: '2026-12-22T10:00:00Z' },
  ];
  const copia = JSON.stringify([inds, envios, dic]);
  const r = fusionarEnvio(inds, envios, dic);
  assert.equal(JSON.stringify([inds, envios, dic]), copia);
  assert.equal(r[0].enviado_revision_en, null);
  assert.equal(r[0].ultima_devolucion.comentario, 'nueva');
  assert.equal(r[1].enviado_revision_en, '2026-12-23T10:00:00Z');
  assert.equal(r[1].enviado_revision_por, 'u1');
  assert.equal(r[1].ultima_devolucion, null);
  assert.equal(r[2].ultima_devolucion, null, 'ni la devolución de una medición ni un dictamen que no es «rechazar» cuentan');
  assert.deepEqual(fusionarEnvio(null, null, null), []);
});

test('comentarioDevolucion recorta como la base (espacio, tabulador, CR y LF); solo blancos = vacío', () => {
  assert.equal(comentarioDevolucion('  Falta la base \t\r\n'), 'Falta la base');
  assert.equal(comentarioDevolucion(' \t\r\n '), '');
  assert.equal(comentarioDevolucion(null), '');
  assert.equal(comentarioDevolucion('a  b'), 'a  b');
});

test('estado y reparto por perfil con envío y devolución', () => {
  const sinAprobar = { id: 'X', activo: true, estatus_aprobado: false, ...COMPLETO };
  const enviado = { ...sinAprobar, enviado_revision_en: '2026-12-23T10:00:00Z' };
  const devuelto = { ...sinAprobar, ultima_devolucion: { comentario: 'Falta', fecha: '2026-12-23T11:00:00Z' } };
  assert.deepEqual([sinAprobar, enviado, devuelto].map(estadoIndicador), ['sin_aprobar', 'en_revision', 'devuelto']);
  const b = repartirBandeja([], [sinAprobar, enviado, devuelto], true);
  assert.deepEqual(b.exige.indicadores.map((i) => i.id), ['X']);
  assert.equal(b.exige.indicadores[0], enviado);
  assert.equal(b.enCurso.indicadores.length, 2);
  const a = repartirBandeja([], [sinAprobar, enviado, devuelto], false);
  assert.equal(a.exige.indicadores.length, 0);
  assert.deepEqual(a.enCurso.indicadores, [enviado]);
  assert.deepEqual([sinAprobar, enviado, devuelto].map((i) => indicadorPorAtender(i, false)), [true, false, true]);
});

test('Trazabilidad: el indicador enviado va en «En revisión» y la devolución aparece con su nota (de api.dictamen)', () => {
  const base = { id: 'X', activo: true, estatus_aprobado: false };
  assert.deepEqual([estadoDe('indicador', base).estacion, estadoDe('indicador', { ...base, enviado_revision_en: 't' }).estacion, estadoDe('indicador', { ...base, estatus_aprobado: true }).estacion], [0, 1, 2]);
  assert.equal(estadoDe('indicador', { ...base, enviado_revision_en: 't' }).etiqueta, 'En revisión del Titular');
  assert.equal(estadoDe('indicador', { ...base, ultima_devolucion: { comentario: 'x' } }).etiqueta, 'Devuelto');
  const sin = { activo: true };
  const catalogos = [
    { id: 1, tabla: 'indicador', recurso_id: 'X', accion: 'INSERT', creado_en: '2026-12-23T09:00:00Z', datos_previos: null, datos_nuevos: { ...sin, estatus_aprobado: false } },
    { id: 2, tabla: 'indicador', recurso_id: 'X', accion: 'UPDATE', creado_en: '2026-12-23T10:00:00Z', actor_nombre: 'Admin', rol: 'administrador', datos_previos: { ...sin, estatus_aprobado: false, enviado_revision_en: null }, datos_nuevos: { ...sin, estatus_aprobado: false, enviado_revision_en: '2026-12-23T10:00:00Z' } },
    { id: 3, tabla: 'indicador', recurso_id: 'X', accion: 'UPDATE', creado_en: '2026-12-23T11:00:00Z', actor_nombre: 'Titular', rol: 'administrador_titular', datos_previos: { ...sin, estatus_aprobado: false, enviado_revision_en: '2026-12-23T10:00:00Z' }, datos_nuevos: { ...sin, estatus_aprobado: false, enviado_revision_en: null } },
  ];
  const devoluciones = [{ id: 'dd', objeto_tipo: 'indicador', objeto_id: 'X', decision: 'rechazar', comentario: 'Falta la base de medición', fecha: '2026-12-23T11:00:00Z' }];
  const pasos = recorridoDe('indicador', 'X', { catalogos, devoluciones });
  assert.deepEqual(pasos.map((p) => p.clave), ['nuevo', 'envio', 'devuelta'], 'el limpiar-envío de la devolución no duplica el paso: la nota sale de api.dictamen');
  assert.equal(pasos[2].nota, 'Falta la base de medición');
  assert.equal(pasos[2].retorno, true);
});

/* ---------- 2 · Flujo completo contra el backend de demostración (red real en 127.0.0.1) ---------- */
async function conDemo(fn, indicadores = [{ id: 'ZA01', clave: 'ZA01', nombre: 'Indicador de prueba A', id_eje: 2, id_sector: 'SD-04', id_fuente: 7, nivel_mir: 'Propósito', tendencia: null, valor_meta: null, estatus_aprobado: false, activo: true }]) {
  const demo = crearServidorDemo({ anonKey: ANON, datos: { indicador: indicadores } });
  const cuentas = {
    admin: ['admin@campeche.gob.mx', 'administrador'], titular: ['titular@campeche.gob.mx', 'administrador_titular'],
    auditor: ['auditor@campeche.gob.mx', 'auditor'], capturista: ['cap@campeche.gob.mx', 'capturista'],
  };
  for (const [correo, rol] of Object.values(cuentas)) demo.agregar(correo, 'ContrasenaDemo1', rol, rol);
  const servidor = createServer((req, res) => { demo.manejar(req, res).catch((e) => { res.statusCode = 500; res.end(String(e)); }); });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const como = async (quien) => {
    const memoria = new Map();
    const c = crearCliente({ url: base, anonKey: ANON, procesosUrl: base, almacen: { get: (k) => memoria.get(k) ?? null, set: (k, v) => memoria.set(k, v), remove: (k) => memoria.delete(k) }, esperar: async () => {} });
    await c.iniciarSesion(cuentas[quien][0], 'ContrasenaDemo1');
    return c;
  };
  try { await fn({ como, base }); } finally { await new Promise((r) => servidor.close(r)); }
}
const falla = (p, codigo, patron) => assert.rejects(p, (e) => (codigo ? e.codigo === codigo : true) && (patron ? patron.test(e.message) : true));
const guardar = (c, datos) => c.rpc('fn_guardar_indicador', { p_datos: datos });
const enviar = (c, id) => c.rpc('fn_enviar_indicador_revision', { p_id: id });
const devolver = (c, id, comentario) => c.rpc('fn_rechazar_indicador', { p_id: id, p_comentario: comentario });

test('flujo: el envío exige todos los datos, bloquea la ficha y solo lo envía el Administrador', async () => {
  await conDemo(async ({ como }) => {
    const admin = await como('admin'); const titular = await como('titular');
    await falla(enviar(admin, 'ZA01'), '23514', /falta tendencia o valor de la meta, unidad de medida, base de medicion, frecuencia de medicion, tipo de meta definido/);
    await guardar(admin, { id: 'ZA01', ...COMPLETO, tipo_meta: 'por_definir' });
    await falla(enviar(admin, 'ZA01'), '23514', /falta tipo de meta definido/);
    await guardar(admin, { id: 'ZA01', ...COMPLETO, base_medicion: ' \t\r\n ' });
    await falla(enviar(admin, 'ZA01'), '23514', /falta base de medicion/);
    await guardar(admin, { id: 'ZA01', ...COMPLETO, tendencia: null, valor_meta: 0, tipo_meta: 'monitoreo' });
    await falla(enviar(titular, 'ZA01'), '42501', /enviar indicadores a revision/);
    assert.equal((await leerIndicador('ZA01', admin)).enviado_revision_en, null);

    const r = await enviar(admin, 'ZA01');
    assert.equal(r.id_indicador, 'ZA01');
    const ya = await leerIndicador('ZA01', admin);
    assert.ok(ya.enviado_revision_en);
    assert.equal(estadoIndicador(ya), 'en_revision');
    assert.equal(accionesFicha({ titular: false, ind: ya }).editable, false);
    await falla(enviar(admin, 'ZA01'), '55000', /ya esta enviado a revision/);
    // Bloqueado para todos mientras está enviado: ningún campo de la ficha se edita.
    await falla(guardar(admin, { id: 'ZA01', nombre: 'Nombre cambiado' }), '55000', /esta enviado a revision: no se puede editar/);
    await falla(guardar(titular, { id: 'ZA01', nombre: 'Nombre cambiado' }), '55000', /esta enviado a revision: no se puede editar/);
    assert.equal((await leerIndicador('ZA01', admin)).nombre, 'Indicador de prueba A');
    // Guardar lo MISMO no es un cambio: no falla ni libera el envío.
    await guardar(admin, { id: 'ZA01', nombre: 'Indicador de prueba A' });
    assert.ok((await leerIndicador('ZA01', admin)).enviado_revision_en);
  });
});

test('flujo: aprobar exige envío; el Titular aprueba lo enviado y el envío se limpia; el Administrador no aprueba', async () => {
  await conDemo(async ({ como }) => {
    const admin = await como('admin'); const titular = await como('titular');
    await guardar(admin, { id: 'ZA01', ...COMPLETO });
    await falla(guardar(titular, { id: 'ZA01', estatus_aprobado: true }), '55000', /el Administrador debe enviarlo a revision primero/);
    await falla(guardar(admin, { id: 'ZA01', estatus_aprobado: true }), '42501', /Solo el Administrador Titular aprueba/);
    await falla(guardar(titular, { id: 'ZNUEVO', nombre: 'Nuevo ya aprobado', ...COMPLETO, estatus_aprobado: true }), '55000', /debe enviarlo a revision primero/);
    await enviar(admin, 'ZA01');
    await guardar(titular, { id: 'ZA01', estatus_aprobado: true });
    const ap = await leerIndicador('ZA01', admin);
    assert.equal(ap.estatus_aprobado, true);
    assert.equal(ap.enviado_revision_en, null, 'aprobar limpia el envío');
    await falla(enviar(admin, 'ZA01'), '55000', /ya esta aprobado/);
    await falla(guardar(admin, { id: 'ZA01', nombre: 'Otro' }), '42501', /ya esta aprobado/);
    // Retirar la aprobación, dar de baja y reactivar dejan el envío en nulo y el indicador vuelve a la lista del Administrador.
    await guardar(titular, { id: 'ZA01', estatus_aprobado: false });
    const sin = await leerIndicador('ZA01', admin);
    assert.equal(sin.enviado_revision_en, null);
    assert.equal(indicadorPorAtender(sin, false), true);
    assert.equal(indicadorPorAtender(sin, true), false);
    await enviar(admin, 'ZA01');
    await guardar(titular, { id: 'ZA01', activo: false });
    assert.equal((await leerIndicador('ZA01', admin)).enviado_revision_en, null, 'la baja limpia el envío');
    await falla(enviar(admin, 'ZA01'), '55000', /dado de baja/);
    await guardar(titular, { id: 'ZA01', activo: true });
    assert.equal((await leerIndicador('ZA01', admin)).enviado_revision_en, null);
  });
});

test('flujo: la devolución exige comentario, deja la nota en dictamen, limpia el envío y el Administrador corrige y reenvía', async () => {
  await conDemo(async ({ como }) => {
    const admin = await como('admin'); const titular = await como('titular');
    await guardar(admin, { id: 'ZA01', ...COMPLETO });
    await falla(devolver(titular, 'ZA01', 'Falta algo'), '55000', /no esta enviado a revision/);
    await enviar(admin, 'ZA01');
    await falla(devolver(admin, 'ZA01', 'Intento del Administrador'), '42501', /devolver indicadores \(solo el Administrador Titular\)/);
    for (const vacio of ['', '   ', ' \t\r\n ', null]) await falla(devolver(titular, 'ZA01', vacio), '23514', /exige un comentario/);
    assert.ok((await leerIndicador('ZA01', titular)).enviado_revision_en, 'los intentos sin comentario no devuelven nada');

    const r = await devolver(titular, 'ZA01', '  Falta citar la fuente de la base de medición \n');
    assert.equal(r.decision, 'rechazar');
    assert.equal(r.comentario, 'Falta citar la fuente de la base de medición');
    const d = await leerIndicador('ZA01', admin);
    assert.equal(d.enviado_revision_en, null);
    assert.equal(d.ultima_devolucion.comentario, 'Falta citar la fuente de la base de medición');
    assert.equal(estadoIndicador(d), 'devuelto');
    assert.equal(accionesFicha({ titular: false, ind: d }).editable, true);
    assert.equal(accionesFicha({ titular: false, ind: d }).puedeEnviar, true);
    assert.equal(indicadorPorAtender(d, false), true);
    assert.equal(indicadorPorAtender(d, true), false);
    await falla(devolver(titular, 'ZA01', 'Otra vez'), '55000', /no esta enviado a revision/);

    // Corrige, reenvía; el Titular lo devuelve de nuevo: la nota que se muestra es la MÁS RECIENTE.
    await guardar(admin, { id: 'ZA01', base_medicion: 'Por cada 100 mil habitantes, según INEGI' });
    await enviar(admin, 'ZA01');
    assert.equal(estadoIndicador(await leerIndicador('ZA01', admin)), 'en_revision');
    await devolver(titular, 'ZA01', 'Segunda nota');
    assert.equal((await leerIndicador('ZA01', admin)).ultima_devolucion.comentario, 'Segunda nota');
    // Tercer envío y aprobación: sale de la lista de ambos.
    await enviar(admin, 'ZA01');
    await guardar(titular, { id: 'ZA01', estatus_aprobado: true });
    const fin = (await leerIndicadores(admin)).find((i) => i.id === 'ZA01');
    assert.equal(indicadorPorAtender(fin, false) || indicadorPorAtender(fin, true), false);
  });
});

test('flujo: quién puede leer el envío y las notas (Administrador, Titular y Auditor; el Capturista y anon, no)', async () => {
  await conDemo(async ({ como, base }) => {
    const admin = await como('admin'); const titular = await como('titular'); const auditor = await como('auditor'); const cap = await como('capturista');
    await guardar(admin, { id: 'ZA01', ...COMPLETO });
    await enviar(admin, 'ZA01');
    for (const c of [admin, titular, auditor]) assert.equal((await c.leer('indicador_envio', { query: 'select=*' })).length, 1);
    assert.deepEqual(await cap.leer('indicador_envio', { query: 'select=*' }), []);
    assert.deepEqual(await cap.leer('dictamen', { query: 'select=*' }), []);
    const anon = await fetch(`${base}/rest/v1/indicador_envio?select=*`, { headers: { apikey: ANON, authorization: `Bearer ${ANON}`, 'accept-profile': 'api' } });
    assert.ok([401, 403].includes(anon.status), `anon: ${anon.status}`);
    const lista = await leerIndicadores(auditor);
    assert.equal(lista.find((i) => i.id === 'ZA01').enviado_revision_por !== null, true);
  });
});

test('si no se puede leer el envío, la lectura FALLA (no se supone «no enviado»)', async () => {
  const roto = { leer: async (tabla) => { if (tabla === 'indicador_envio') throw new Error('no existe api.indicador_envio'); return []; } };
  await assert.rejects(leerIndicadores(roto), /indicador_envio/);
  await assert.rejects(leerIndicador('X', roto), /indicador_envio/);
});

test('el Capturista no puede enviar ni devolver ni guardar indicadores', async () => {
  await conDemo(async ({ como }) => {
    const cap = await como('capturista');
    await falla(enviar(cap, 'ZA01'), '42501');
    await falla(devolver(cap, 'ZA01', 'x'), '42501');
    await falla(guardar(cap, { id: 'ZA01', nombre: 'x' }), '42501');
  });
});

/* ---------- 3 · Cableado del front ---------- */
test('cableado: la ficha usa las funciones reales; el Administrador no tiene «retirar envío»; el Titular devuelve con comentario obligatorio', () => {
  const api = leer('lib/sesim/catalogoApi.js');
  assert.match(api, /enviarIndicadorARevision = \(id\) => rpc\('fn_enviar_indicador_revision', \{ p_id: id \}\)/);
  assert.match(api, /rechazarIndicador = \(id, comentario\) => rpc\('fn_rechazar_indicador', \{ p_id: id, p_comentario: comentario \}\)/);
  const ficha = leer('components/perfiles/administradora/FichaIndicador.jsx');
  assert.match(ficha, /enviarIndicadorARevision\(ind\.id\)/);
  assert.match(ficha, /rechazarIndicador\(ind\.id, comentarioLimpio\)/);
  assert.match(ficha, /Enviar a revisión/);
  assert.match(ficha, /disabled=\{ocupado \|\| !comentarioLimpio\}/, 'el botón de devolver no se habilita sin comentario');
  assert.doesNotMatch(codigo('components/perfiles/administradora/FichaIndicador.jsx'), /> *Retirar (el )?env[ií]o|retirarEnv|desenviar/);
  assert.doesNotMatch(codigo('lib/sesim/catalogoApi.js') + codigo('lib/sesim/indicadoresEnvio.js'), /retirar.{0,12}env[ií]o|desenviar/i);
  assert.match(ficha, /Devuelto por el Titular/);
  assert.match(ficha, /aside className="fi-devuelto"/);
  assert.doesNotMatch(ficha, /fn_dictaminar_indicador/);
});

test('cableado: la mesa, el riel y la Trazabilidad leen el envío real; no queda la regla provisional por datos completos', () => {
  for (const f of ['components/perfiles/administradora/PanelIndicadores.jsx', 'components/perfiles/administradora/AdministradorSidebar.jsx']) {
    assert.match(leer(f), /leerIndicadores/, f);
    assert.doesNotMatch(leer(f), /leer\('indicador', \{ query: 'select=\*&order=id' \}\)/, `${f} no debe leer api.indicador sin el envío`);
  }
  assert.match(leer('components/trazabilidad/datos.js'), /indicador_envio/);
  assert.doesNotMatch(leer('components/perfiles/administradora/reglasMesa.js'), /datosCompletos/);
  assert.doesNotMatch(leer('components/perfiles/administradora/reglasFichaIndicador.js'), /PROVISIONAL|migración 262, pendiente|fn_dictaminar_indicador/);
  const todo = ['components/perfiles/administradora/FichaIndicador.jsx', 'components/perfiles/administradora/PanelIndicadores.jsx', 'components/perfiles/administradora/AdministradorSidebar.jsx'].map(leer).join('\n');
  assert.doesNotMatch(todo, /fn_dictaminar_indicador/);
});

test('cableado: faltanDatos y la carga de guardado no mandan campos de envío (la base no los acepta por fn_guardar_indicador)', () => {
  const f = formularioDe({ id: 'X', nombre: 'Indicador X', ...COMPLETO, enviado_revision_en: 't', ultima_devolucion: { comentario: 'c' } });
  const carga = cargaGuardar(f);
  assert.deepEqual(Object.keys(carga).filter((k) => /enviado|devolucion|estatus_aprobado|activo/.test(k)), []);
  assert.deepEqual(faltanDatos({ ...COMPLETO }), []);
});
