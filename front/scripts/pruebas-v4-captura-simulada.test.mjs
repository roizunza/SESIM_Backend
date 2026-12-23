// Bloque V4-2 · Captura simulada: reglas puras (cobertura, anexo único, devolución con plazo de 10 días hábiles, roles).
// Ejecutar (desde front/):  node --test scripts/pruebas-v4-captura-simulada.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAZO_DIAS_HABILES, sumarHabiles, periodoDe, claveRegistro, indicadoresMedibles, unidadesDeCaptura, estadoInicial,
  guardarLote, decidir, vencida, simularVencido, celda, registrosDe, resumenPeriodo, crearTienda,
} from '../src/lib/sesim/capturaSimulada.js';

const IND = { id: 'Im29', unidad_medida: 'porcentaje', nivel_estatal: false, estatus_aprobado: true, activo: true };
const P = periodoDe({ tipo: 'anual', anio: 2026, corte: 1 });
const ANEXO = { nombre: 'oficio.pdf', huella: 'abc123', bytes: 1000, tipoMime: 'application/pdf' };
const MUNS = [{ id: '04002', nombre: 'Campeche', nivel: 'municipio' }, { id: '04001', nombre: 'Calkiní', nivel: 'municipio' }];
const lote = (items, extra = {}) => ({ indicador: IND, periodo: P, items, anexo: ANEXO, enviar: true, noCubiertas: [], ...extra });
const dato = (unidad, valor) => ({ unidad, nombreUnidad: unidad, cobertura: 'dato', valor });

test('periodo: tipos, cortes y años válidos', () => {
  assert.equal(periodoDe({ tipo: 'anual', anio: 2026, corte: 1 }).etiqueta, '2026');
  assert.equal(periodoDe({ tipo: 'trimestral', anio: 2026, corte: 4 }).etiqueta, '4.º trimestre 2026');
  assert.equal(periodoDe({ tipo: 'mensual', anio: 2026, corte: 3 }).etiqueta, 'marzo 2026');
  assert.equal(periodoDe({ tipo: 'trimestral', anio: 2026, corte: 5 }), null);
  assert.equal(periodoDe({ tipo: 'anual', anio: 1999, corte: 1 }), null);
  assert.equal(periodoDe({ tipo: 'diario', anio: 2026, corte: 1 }), null);
});

test('10 días hábiles saltan sábados y domingos (lunes 21-dic-2026 → lunes 4-ene-2027)', () => {
  const f = sumarHabiles(new Date(2026, 11, 21, 10), PLAZO_DIAS_HABILES);
  assert.equal(`${f.getFullYear()}-${f.getMonth() + 1}-${f.getDate()}`, '2027-1-4');
  assert.equal(sumarHabiles(new Date(2026, 11, 25, 9), 1).getDay(), 1); // viernes + 1 hábil = lunes
});

test('solo se miden indicadores aprobados y activos', () => {
  const l = indicadoresMedibles([IND, { ...IND, id: 'x', estatus_aprobado: false }, { ...IND, id: 'y', activo: false }]);
  assert.deepEqual(l.map((i) => i.id), ['Im29']);
});

test('unidades de captura: estatal solo el Estado (04); los demás solo municipios ordenados', () => {
  assert.deepEqual(unidadesDeCaptura({ ...IND, nivel_estatal: true }, MUNS).map((u) => u.id), ['04']);
  assert.deepEqual(unidadesDeCaptura(IND, MUNS).map((u) => u.id), ['04001', '04002']);
});

test('enviar exige anexo, valores válidos y motivo en «sin dato»; no cambia nada si hay errores', () => {
  const s0 = estadoInicial();
  let r = guardarLote(s0, lote([dato('04001', '120')]));
  assert.match(r.errores[0], /0 a 100/); assert.equal(r.estado, s0);
  r = guardarLote(s0, lote([dato('04001', '50')], { anexo: null }));
  assert.match(r.errores.join(' '), /Sin anexo/);
  r = guardarLote(s0, lote([{ unidad: '04002', cobertura: 'sin', motivo: ' ' }]));
  assert.match(r.errores.join(' '), /motivo/);
  r = guardarLote(s0, lote([]));
  assert.match(r.errores.join(' '), /al menos una unidad/);
  r = guardarLote(s0, lote([dato('04001', '50')], { anexo: { ...ANEXO, tipoMime: 'application/msword' } }));
  assert.match(r.errores.join(' '), /PDF, JPG o PNG/);
  r = guardarLote(s0, lote([dato('04001', '50')], { anexo: { ...ANEXO, bytes: 11 * 1024 * 1024 } }));
  assert.match(r.errores.join(' '), /10 MB/);
});

test('borrador sin anexo sí se guarda; un solo anexo respalda varias unidades; la cobertura queda declarada', () => {
  let r = guardarLote(estadoInicial(), lote([dato('04001', '50')], { anexo: null, enviar: false }));
  assert.deepEqual(r.errores, []);
  assert.equal(celda(r.estado, 'Im29', '04001', P).estado, 'borrador');
  r = guardarLote(r.estado, lote([dato('04001', '50'), { unidad: '04002', nombreUnidad: 'Campeche', cobertura: 'sin', motivo: 'No reportaron' }], { noCubiertas: ['04003'] }));
  assert.deepEqual(r.errores, []);
  const regs = registrosDe(r.estado, 'Im29', P);
  assert.equal(regs.length, 2);
  assert.ok(regs.every((x) => x.estado === 'revision' && x.anexo.huella === 'abc123'));
  assert.deepEqual(regs[0].cobertura, { con: ['04001'], sin: ['04002'], nc: ['04003'] });
  assert.equal(regs[1].sinDato, true); assert.equal(regs[1].valor, null);
  assert.deepEqual(resumenPeriodo(r.estado, P), { borrador: 0, revision: 2, devuelta: 0, validada: 0, publicada: 0 });
});

test('coma decimal se acepta y se guarda como número', () => {
  const r = guardarLote(estadoInicial(), lote([dato('04001', '55,5')]));
  assert.equal(celda(r.estado, 'Im29', '04001', P).valor, 55.5);
});

test('capa: si el valor sale de una capa, exige capa y cuantificación', () => {
  const s0 = estadoInicial();
  assert.match(guardarLote(s0, lote([dato('04001', '5')], { capa: { idCapa: 'DSin02', cuantificacion: '' } })).errores.join(' '), /cuantificación/);
  assert.match(guardarLote(s0, lote([dato('04001', '5')], { capa: { idCapa: '', cuantificacion: 'conté' } })).errores.join(' '), /Elige la capa/);
  const r = guardarLote(s0, lote([dato('04001', '5')], { capa: { idCapa: 'DSin02', cuantificacion: 'conté elementos por municipio' } }));
  assert.equal(celda(r.estado, 'Im29', '04001', P).capa.idCapa, 'DSin02');
});

test('roles: el Titular no captura; el Administrador no decide', () => {
  assert.match(guardarLote(estadoInicial(), lote([dato('04001', '5')]), { rol: 'titular' }).errores[0], /Solo el Administrador/);
  const s = guardarLote(estadoInicial(), lote([dato('04001', '5')])).estado;
  const k = claveRegistro('Im29', '04001', P);
  assert.match(decidir(s, k, 'validar', { rol: 'administrador' }).errores[0], /Solo el Titular/);
});

test('flujo: validar → publicar; no se salta pasos ni se edita lo validado', () => {
  let s = guardarLote(estadoInicial(), lote([dato('04001', '5')])).estado;
  const k = claveRegistro('Im29', '04001', P);
  assert.match(decidir(s, k, 'publicar').errores[0], /ya está validado/);
  s = decidir(s, k, 'validar').estado; assert.equal(s.registros[k].estado, 'validada');
  assert.match(guardarLote(s, lote([dato('04001', '6')])).errores.join(' '), /ya está «validada»/);
  assert.match(decidir(s, k, 'devolver', { nota: 'x' }).errores[0], /en revisión/);
  s = decidir(s, k, 'publicar').estado; assert.equal(s.registros[k].estado, 'publicada');
});

test('devolver exige nota, abre 10 días hábiles; reenviar vuelve a revisión; segunda devolución abre otros 10', () => {
  const t0 = new Date(2026, 11, 21, 10);
  let s = guardarLote(estadoInicial(), lote([dato('04001', '5')])).estado;
  const k = claveRegistro('Im29', '04001', P);
  assert.match(decidir(s, k, 'devolver', { nota: '  ', ahora: t0 }).errores[0], /nota/);
  s = decidir(s, k, 'devolver', { nota: 'El anexo solo respalda Campeche', ahora: t0 }).estado;
  let r = s.registros[k];
  assert.equal(r.estado, 'devuelta'); assert.equal(r.devs, 1);
  assert.equal(new Date(r.limite).getDate(), 4);
  assert.equal(vencida(r, new Date(2027, 0, 3)), false);
  s = guardarLote(s, lote([dato('04001', '6')]), { ahora: new Date(2026, 11, 28) }).estado;
  assert.equal(s.registros[k].estado, 'revision'); assert.equal(s.registros[k].devs, 1); assert.equal(s.registros[k].valor, 6);
  s = decidir(s, k, 'devolver', { nota: 'falta la fuente', ahora: new Date(2026, 11, 29, 9) }).estado;
  assert.equal(s.registros[k].devs, 2);
  assert.equal(new Date(s.registros[k].limite).getMonth(), 0); assert.equal(new Date(s.registros[k].limite).getDate(), 12);
});

test('plazo vencido: bloquea el reenvío hasta que el Titular reabre (otros 10 días)', () => {
  const t0 = new Date(2026, 11, 21, 10);
  let s = guardarLote(estadoInicial(), lote([dato('04001', '5')])).estado;
  const k = claveRegistro('Im29', '04001', P);
  s = decidir(s, k, 'devolver', { nota: 'corrige', ahora: t0 }).estado;
  assert.match(decidir(s, k, 'reabrir', { ahora: t0 }).errores[0], /vencido/);
  s = simularVencido(s, k, t0);
  assert.equal(vencida(s.registros[k], t0), true);
  assert.match(guardarLote(s, lote([dato('04001', '6')]), { ahora: t0 }).errores.join(' '), /venció/);
  // guardar borrador también queda bloqueado (la regla es sobre el registro vencido)
  s = decidir(s, k, 'reabrir', { ahora: t0 }).estado;
  assert.equal(vencida(s.registros[k], t0), false);
  assert.equal(guardarLote(s, lote([dato('04001', '6')]), { ahora: t0 }).errores.length, 0);
});

test('tienda en memoria: avisa a quien escucha y se reinicia', () => {
  const t = crearTienda(); let n = 0; const off = t.suscribir(() => { n += 1; });
  t.poner(guardarLote(t.leer(), lote([dato('04001', '5')])).estado);
  assert.equal(n, 1); assert.equal(Object.keys(t.leer().registros).length, 1);
  t.reiniciar(); assert.equal(Object.keys(t.leer().registros).length, 0); assert.equal(n, 2);
  off(); t.reiniciar(); assert.equal(n, 2);
});
