// Bloque 1 · Ficha del indicador: reglas puras (medidor, botones por perfil, validaciones, cargas, vínculos).
// Ejecutar (desde front/):  node --test scripts/pruebas-b1-ficha-indicador.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UNIDADES_MEDIDA, FRECUENCIAS, TIPOS_META, RECOMENDADOS, SECCIONES,
  cumpleMinimo, recomendadoCumplido, medidor, estadoIndicador, accionesFicha,
  formularioDe, validarFormulario, cargaGuardar, cargaAprobar, cargaRetirar, cargaBaja, cargaReactivar, vinculosDe,
} from '../src/components/perfiles/administradora/reglasFichaIndicador.js';

const ENVIO = '2026-12-23T10:00:00Z';
const TODO = { tendencia: 'Ascendente', unidad_medida: 'porcentaje', base_medicion: 'Por cada 100 mil habitantes', frecuencia_medicion: 'anual', tipo_meta: 'absoluta' };
const base = { id: 'Accgir01', nombre: 'Propiedad de vehículos', id_eje: 2, id_sector: 'SD-04', id_fuente: 7, nivel_mir: 'Propósito',
  tendencia: null, valor_meta: null, estatus_aprobado: false, activo: true, nivel_estatal: false };

test('mínimo para aprobar: tendencia o valor de la meta (el cero cuenta)', () => {
  assert.equal(cumpleMinimo(base), false);
  assert.equal(cumpleMinimo({ ...base, tendencia: 'Ascendente' }), true);
  assert.equal(cumpleMinimo({ ...base, valor_meta: 0 }), true);
  assert.equal(cumpleMinimo({ ...base, valor_meta: '' }), false);
  assert.equal(cumpleMinimo({ ...base, tendencia: '  ' }), false);
  assert.equal(cumpleMinimo(null), false);
});

test('recomendados: nivel_estatal solo cuenta si es true (K6); por_definir no cuenta (K7)', () => {
  assert.equal(recomendadoCumplido({ nivel_estatal: false }, 'nivel_estatal'), false);
  assert.equal(recomendadoCumplido({ nivel_estatal: true }, 'nivel_estatal'), true);
  assert.equal(recomendadoCumplido({ nivel_estatal: null }, 'nivel_estatal'), false);
  assert.equal(recomendadoCumplido({ tipo_meta: 'por_definir' }, 'tipo_meta'), false);
  assert.equal(recomendadoCumplido({ tipo_meta: 'absoluta' }, 'tipo_meta'), true);
  assert.equal(recomendadoCumplido({ tipo_meta: null }, 'tipo_meta'), false);
  assert.equal(recomendadoCumplido({ unidad_medida: 'porcentaje' }, 'unidad_medida'), true);
  assert.equal(recomendadoCumplido({ unidad_medida: ' ' }, 'unidad_medida'), false);
});

test('medidor: cuenta de 5 y dice qué falta', () => {
  const m0 = medidor(base);
  assert.equal(m0.minimo, false);
  assert.equal(m0.nRecomendados, 0);
  assert.equal(m0.totalRecomendados, 5);
  assert.deepEqual(m0.faltaMinimo.map((x) => x.clave), ['tendencia', 'valor_meta']);
  assert.equal(m0.faltanRecomendados.length, 5);
  const m1 = medidor({ ...base, tendencia: 'Descendente', unidad_medida: 'tasa', base_medicion: 'por 100 mil', frecuencia_medicion: 'anual', tipo_meta: 'por_definir', nivel_estatal: true });
  assert.equal(m1.minimo, true);
  assert.deepEqual(m1.faltaMinimo, []);
  assert.equal(m1.nRecomendados, 4); // tipo_meta por_definir no suma
  assert.deepEqual(m1.faltanRecomendados, ['Tipo de meta']);
  const m2 = medidor({ ...base, valor_meta: 90, unidad_medida: 'tasa', base_medicion: 'x', frecuencia_medicion: 'anual', tipo_meta: 'absoluta', nivel_estatal: true });
  assert.equal(m2.nRecomendados, 5);
});

test('los recomendados y las secciones cubren las cinco columnas de la 255', () => {
  const claves = SECCIONES.flatMap((s) => s.campos.map((c) => c.clave));
  RECOMENDADOS.forEach((r) => assert.ok(claves.includes(r.clave), r.clave));
  assert.equal(new Set(claves).size, claves.length);
  assert.equal(RECOMENDADOS.length, 5);
  assert.equal(UNIDADES_MEDIDA.length, 19);
  assert.equal(FRECUENCIAS.length, 5);
  assert.equal(TIPOS_META.length, 4);
});

test('estado en pantalla: baja manda sobre aprobado; sin aprobar se reparte en sin aprobar, en revisión y devuelto', () => {
  assert.equal(estadoIndicador(null), 'nuevo');
  assert.equal(estadoIndicador(base), 'sin_aprobar');
  assert.equal(estadoIndicador({ ...base, estatus_aprobado: true }), 'aprobado');
  assert.equal(estadoIndicador({ ...base, estatus_aprobado: true, activo: false }), 'baja');
  assert.equal(estadoIndicador({ ...base, enviado_revision_en: ENVIO }), 'en_revision');
  assert.equal(estadoIndicador({ ...base, ultima_devolucion: { comentario: 'Falta la base', fecha: ENVIO } }), 'devuelto');
  assert.equal(estadoIndicador({ ...base, enviado_revision_en: ENVIO, ultima_devolucion: { comentario: 'vieja', fecha: ENVIO } }), 'en_revision', 'reenviado: manda el envío, no la nota vieja');
  assert.equal(estadoIndicador({ ...base, activo: false, enviado_revision_en: ENVIO }), 'baja');
});

test('Administrador: edita y guarda mientras no esté aprobado ni enviado; no aprueba ni da de baja ni devuelve', () => {
  const a = accionesFicha({ titular: false, ind: base });
  assert.equal(a.editable, true);
  assert.equal(a.puedeGuardar, true);
  assert.equal(a.puedeAprobar, false);
  assert.equal(a.puedeBaja, false);
  assert.equal(a.rechazarVisible, false);
  assert.equal(a.puedeEnviar, false, 'incompleto: no se puede enviar');
  const al = accionesFicha({ titular: false, ind: null });
  assert.equal(al.editable, true);
  assert.equal(al.puedeGuardar, true);
  assert.equal(al.puedeEnviar, false, 'un alta aún no existe en la base');
  const ap = accionesFicha({ titular: false, ind: { ...base, estatus_aprobado: true } });
  assert.equal(ap.editable, false);
  assert.equal(ap.soloLectura, true);
  assert.equal(ap.puedeGuardar, false);
  assert.equal(ap.puedeEnviar, false);
});

test('Administrador: «Enviar a revisión» solo con todos los datos y sin enviar; enviado, la ficha se bloquea y no hay retiro del envío', () => {
  const completo = { ...base, ...TODO };
  const listo = accionesFicha({ titular: false, ind: completo });
  assert.equal(listo.puedeEnviar, true);
  assert.equal(listo.editable, true);
  const devuelto = accionesFicha({ titular: false, ind: { ...completo, ultima_devolucion: { comentario: 'x', fecha: ENVIO } } });
  assert.equal(devuelto.puedeEnviar, true, 'devuelto y corregido: puede volver a enviar');
  assert.equal(devuelto.editable, true);
  const enviado = accionesFicha({ titular: false, ind: { ...completo, enviado_revision_en: ENVIO } });
  assert.equal(enviado.estado, 'en_revision');
  assert.equal(enviado.enviado, true);
  assert.equal(enviado.editable, false);
  assert.equal(enviado.soloLectura, true);
  assert.equal(enviado.puedeGuardar, false);
  assert.equal(enviado.puedeEnviar, false);
  assert.deepEqual(Object.keys(enviado).filter((k) => /retir.*envio|retirarEnvio|desenviar/i.test(k)), [], 'no existe acción para retirar el envío');
  assert.equal(accionesFicha({ titular: false, ind: { ...completo, activo: false } }).puedeEnviar, false, 'de baja no se envía');
  assert.equal(accionesFicha({ titular: false, ind: { ...completo, tipo_meta: 'por_definir' } }).puedeEnviar, false);
});

test('Titular: solo revisa (I2); de un indicador ENVIADO solo aprueba o devuelve; retira, da de baja y reactiva', () => {
  const enviadoBase = { ...base, tendencia: 'Ascendente', enviado_revision_en: ENVIO };
  const sinEnviar = accionesFicha({ titular: true, ind: { ...base, tendencia: 'Ascendente' } });
  assert.equal(sinEnviar.editable, false);
  assert.equal(sinEnviar.soloLectura, true);
  assert.equal(sinEnviar.puedeGuardar, false);
  assert.equal(sinEnviar.puedeAprobar, false, 'sin envío no aprueba');
  assert.equal(sinEnviar.rechazarVisible, false, 'sin envío no devuelve');
  assert.match(sinEnviar.motivoNoAprueba, /aún no lo envía a revisión/);
  const ok = accionesFicha({ titular: true, ind: enviadoBase });
  assert.equal(ok.editable, false);
  assert.equal(ok.puedeGuardar, false);
  assert.equal(ok.puedeAprobar, true);
  assert.equal(ok.motivoNoAprueba, '');
  assert.equal(ok.rechazarVisible, true);
  assert.equal(ok.rechazarHabilitado, true);
  assert.equal(ok.puedeEnviar, false, 'el Titular no envía');
  const ap = accionesFicha({ titular: true, ind: { ...base, estatus_aprobado: true, tendencia: 'Ascendente' } });
  assert.equal(ap.puedeRetirar, true);
  assert.equal(ap.puedeAprobar, false);
  assert.equal(ap.rechazarVisible, false);
  assert.equal(ap.puedeBaja, true);
  assert.equal(ap.editable, false, 'la ficha sigue sin editarse en pantalla (la regla de la base para el Titular no cambia)');
  const baja = accionesFicha({ titular: true, ind: { ...base, activo: false, tendencia: 'Ascendente' } });
  assert.equal(baja.puedeReactivar, true);
  assert.equal(baja.puedeBaja, false);
  assert.equal(baja.puedeAprobar, false);
  assert.equal(baja.rechazarVisible, false);
  const alta = accionesFicha({ titular: true, ind: null });
  assert.equal(alta.puedeGuardar, false);
  assert.equal(alta.puedeBaja, false);
});

test('formulario: sector queda como texto y el nivel estatal como booleano', () => {
  const f = formularioDe({ ...base, linea_base: 12.5, anio_linea_base: 2024, nivel_estatal: true, unidad_medida: 'tasa' });
  assert.equal(f.id_sector, 'SD-04');
  assert.equal(f.id_eje, '2');
  assert.equal(f.linea_base, '12.5');
  assert.equal(f.nivel_estatal, true);
  assert.equal(f.tendencia, '');
  assert.equal(formularioDe(null).nivel_mir, 'Actividades');
  assert.equal(formularioDe(null).nivel_estatal, false);
});

test('REGRESIÓN: el id de sector («SD-04») no se convierte en número (antes salía null)', () => {
  const c = cargaGuardar(formularioDe(base));
  assert.equal(c.id_sector, 'SD-04');
  assert.equal(c.id_eje, 2);
  assert.equal(c.id_fuente, 7);
  // lo que hacía la pantalla anterior, como evidencia del defecto
  const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
  assert.equal(JSON.stringify({ s: num('SD-04') }), '{"s":null}');
});

test('validaciones: obligatorios, «otra» exige base, línea base exige año', () => {
  const ok = formularioDe(base);
  assert.deepEqual(validarFormulario(ok), {});
  const mal = { ...ok, nombre: 'abc', id_eje: '', id_sector: '', id_fuente: '' };
  assert.deepEqual(Object.keys(validarFormulario(mal)).sort(), ['id_eje', 'id_fuente', 'id_sector', 'nombre']);
  assert.ok(validarFormulario({ ...ok, unidad_medida: 'otra', base_medicion: '' }).base_medicion);
  assert.deepEqual(validarFormulario({ ...ok, unidad_medida: 'otra', base_medicion: 'localidades con acceso' }), {});
  assert.ok(validarFormulario({ ...ok, linea_base: '10', anio_linea_base: '' }).anio_linea_base);
  assert.ok(validarFormulario({ ...ok, anio_linea_base: '1999' }).anio_linea_base);
  assert.ok(validarFormulario({ ...ok, anio_linea_base: '2024.5' }).anio_linea_base);
  assert.ok(validarFormulario({ ...ok, valor_meta: 'abc' }).valor_meta);
  assert.deepEqual(validarFormulario({ ...ok, valor_meta: '0' }), {});
  assert.ok(validarFormulario({ ...ok, id: '' }, { alta: true }).id);
  assert.ok(validarFormulario({ ...ok, id: 'ABCDEFGHIJK' }, { alta: true }).id);
  assert.equal(validarFormulario({ ...ok, id: '' }).id, undefined); // en edición el código no se valida
});

test('carga de guardado: vacíos → null, números como número, sin estatus ni activo', () => {
  const f = { ...formularioDe(base), variable: '  ', meta: 'Reducir', tendencia: 'Descendente', valor_meta: '0', linea_base: '10', anio_linea_base: '2024',
    unidad_medida: 'tasa', base_medicion: ' por 100 mil ', frecuencia_medicion: 'anual', tipo_meta: 'relativa', nivel_estatal: true, responsable: '' };
  const c = cargaGuardar(f);
  assert.equal(c.variable, null);
  assert.equal(c.responsable, null);
  assert.equal(c.valor_meta, 0);
  assert.equal(c.linea_base, 10);
  assert.equal(c.anio_linea_base, 2024);
  assert.equal(c.base_medicion, 'por 100 mil');
  assert.equal(c.nivel_estatal, true);
  assert.equal('estatus_aprobado' in c, false);
  assert.equal('activo' in c, false);
  // solo claves de la lista cerrada de la función de la base (255)
  const permitidas = new Set(['id','id_eje','id_sector','id_fuente','clave','nombre','variable','meta','tendencia','valor_meta','linea_base','anio_linea_base',
    'nivel_mir','smart_medible','smart_alcanzable','smart_temporal','estatus_aprobado','responsable','activo','unidad_medida','base_medicion','frecuencia_medicion','tipo_meta','nivel_estatal']);
  Object.keys(c).forEach((k) => assert.ok(permitidas.has(k), `clave fuera de la lista: ${k}`));
  assert.equal(JSON.stringify(cargaGuardar(formularioDe(base))).includes('NaN'), false);
});

test('cambios de estado: cargas mínimas (la base conserva el resto de la ficha)', () => {
  assert.deepEqual(cargaAprobar('Accgir01'), { id: 'Accgir01', estatus_aprobado: true });
  assert.deepEqual(cargaRetirar('Accgir01'), { id: 'Accgir01', estatus_aprobado: false });
  assert.deepEqual(cargaBaja('Accgir01'), { id: 'Accgir01', activo: false });
  assert.deepEqual(cargaReactivar('Accgir01'), { id: 'Accgir01', activo: true });
});

test('vínculos: ejes (principal primero), capas e instrumentos del indicador, y nada de otros', () => {
  const t = {
    eje_tematico: [{ id: 1, numero_eje: 1, nombre: 'Uno' }, { id: 2, numero_eje: 2, nombre: 'Dos' }, { id: 3, numero_eje: 3, nombre: 'Tres' }],
    indicador_eje: [{ id_indicador: 'A', id_eje: 3, principal: false }, { id_indicador: 'A', id_eje: 2, principal: true }, { id_indicador: 'B', id_eje: 1, principal: true }],
    capa: [{ id: 'DIt02', titulo: 'Ciclovías', estatus: 'vigente_publico' }, { id: 'DTp01', titulo: 'Accesibilidad', estatus: 'borrador', activo: true }],
    capa_indicador: [{ id_capa: 'DTp01', id_indicador: 'A' }, { id_capa: 'DIt02', id_indicador: 'A' }, { id_capa: 'DIt02', id_indicador: 'B' }, { id_capa: 'XXX', id_indicador: 'A' }],
    instrumento_origen: [{ id: 'I1', clave: 'EEMSV', nombre: 'Estrategia' }],
    indicador_instrumento: [{ id: 1, id_indicador: 'A', id_instrumento: 'I1', correspondencia: 'origen' }, { id: 2, id_indicador: 'B', id_instrumento: 'I1', correspondencia: 'origen' }],
  };
  const v = vinculosDe('A', t);
  assert.deepEqual(v.ejes.map((e) => [e.numero, e.principal]), [[2, true], [3, false]]);
  assert.deepEqual(v.capas.map((c) => c.id), ['DIt02', 'DTp01', 'XXX']);
  assert.equal(v.capas.find((c) => c.id === 'XXX').conocida, false);
  assert.equal(v.capas.find((c) => c.id === 'DTp01').estatus, 'borrador');
  assert.deepEqual(v.instrumentos.map((i) => i.clave), ['EEMSV']);
  assert.deepEqual(vinculosDe('Z', t), { ejes: [], capas: [], instrumentos: [] });
  assert.deepEqual(vinculosDe('A', {}), { ejes: [], capas: [], instrumentos: [] });
});

// Regresión (12-dic): `fichaIndicador.js` y `FichaIndicador.jsx` solo se distinguían por mayúsculas. En Windows y macOS
// (sistemas de archivos que no distinguen mayúsculas) `import './FichaIndicador'` resolvía al .js y el front no cargaba.
// Esta prueba exige que ningún archivo de script de `src` pueda confundirse con otro por mayúsculas.
test('ningún archivo de src se confunde con otro por mayúsculas (Windows/macOS)', async () => {
  const { readdirSync, statSync } = await import('node:fs');
  const { join, extname } = await import('node:path');
  const raiz = new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const extScript = new Set(['.js', '.jsx', '.mjs', '.ts', '.tsx', '.json']);
  const vistos = new Map();
  const recorrer = (dir) => {
    for (const nombre of readdirSync(dir)) {
      const ruta = join(dir, nombre);
      if (statSync(ruta).isDirectory()) { recorrer(ruta); continue; }
      const ext = extname(nombre);
      if (!extScript.has(ext)) continue;
      const llave = join(dir, nombre.slice(0, -ext.length)).toLowerCase();
      vistos.set(llave, [...(vistos.get(llave) ?? []), ruta]);
    }
  };
  recorrer(raiz);
  const choques = [...vistos.values()].filter((v) => v.length > 1);
  assert.deepEqual(choques, [], `Archivos que chocan sin distinguir mayúsculas: ${JSON.stringify(choques)}`);
});

test('la ficha convive con el mapa: sin velo ni desenfoque', async () => {
  const { readFileSync } = await import('node:fs');
  const ruta = new URL('../src/components/perfiles/administradora/FichaIndicador.jsx', import.meta.url);
  const codigo = readFileSync(ruta, 'utf8');
  assert.ok(!codigo.includes('modal-drawer-overlay'), 'la ficha no debe pintar el velo desenfocado');
  assert.ok(codigo.includes('dc-flotante'), 'la ficha usa el panel flotante, como el dictamen');
  assert.ok(codigo.includes('aria-modal="false"'), 'la ficha no es modal');
});
