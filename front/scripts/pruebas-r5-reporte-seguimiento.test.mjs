// Bloque 2 · Paso 4 (front): reporte R5 «Estado del seguimiento» del Auditor (corte de la vista Ejecutiva, con semáforo).
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-r5-reporte-seguimiento.test.mjs
// Cinco partes: (1) el corte usa el MISMO motor que la Ejecutiva (mismos conteos, mismos estados); (2) sin mediciones no se inventa nada;
// (3) archivo: columnas, cabecera con corte y alcance, CSV, XLSX por nivel, PDF, tope; (4) lectura en vivo (sin la memoria de `tabla`) y flujo contra el
// backend de demostración con el mismo cliente que usa la interfaz; (5) cableado del front. Todo con datos inventados; no son datos del SESIM.
// Las rutas se arman con fileURLToPath y el texto se lee sin CR, para que pasen igual en Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { crearCliente } from '../src/lib/sesim/supabase.js';
import { tabla, tablas, tablasVivas, _usarCliente } from '../src/lib/sesim/api.js';
import { TOPE_FILAS, aCsvReporte, hojasXlsx, pdfDeReporte } from '../src/lib/sesim/reportes.js';
import { prepararCatalogo } from '../src/lib/sesim/tablero.js';
import { modeloSeguimiento } from '../src/lib/sesim/seguimiento.js';
import { GRUPOS, grupoDe, lecturasDeEje, conteoPorGrupo, pasosDeFalta } from '../src/lib/sesim/ejecutiva.js';
import { corteSeguimiento, leerSeguimiento, TABLAS_SEGUIMIENTO, comoSeLee, rotuloGrupo } from '../src/lib/sesim/reporteSeguimiento.js';
import { filaR5, reporteR5, textoFiltrosR5 } from '../src/components/perfiles/auditora/reportesAuditor.js';
import { crearServidorDemo } from './demo/servidorDemo.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url)).replace(/\\/g, '/');
const leer = (rel) => readFileSync(join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');
const codigo = (rel) => leer(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const ANON = 'anon-demo';
const SESION = { nombre: 'Auditora de prueba' };
const AHORA = new Date('2026-12-23T18:30:00Z');

// ———— Datos inventados para probar la lógica ————
const MUNIS = Array.from({ length: 13 }, (_, i) => ({ id: `04${String(i + 1).padStart(3, '0')}`, nivel: 'municipio', nom_mun: `Municipio ${i + 1}` }));
const ID_MUN = MUNIS.map((m) => m.id);
const P26 = { id: 2, anio: 2026, etiqueta: '2026', fecha_inicio: '2026-01-01', fecha_fin: '2026-12-31' };
const EJES = [1, 2, 3].map((n) => ({ id: n, numero_eje: n, nombre: `Estrategia de prueba ${n}` }));
const ind = (id, extra = {}) => ({ id, nombre: `Indicador ${id}`, estatus_aprobado: true, activo: true, unidad_medida: 'porcentaje', nivel_estatal: false, linea_base: 42.8, anio_linea_base: 2021, valor_meta: 60, tendencia: 'Ascendente', ...extra });
const med = (id, id_indicador, id_unidad, valor, id_periodo = 2) => ({ id, id_indicador, id_unidad, id_periodo, valor, estado: 'vigente_publico' });

/** Tablas como las entrega el servidor. */
function tablasMundo({ conMediciones = true } = {}) {
  return {
    periodo: [P26],
    unidad_territorial: [{ id: '04', nivel: 'estado', nom_mun: 'Estado de Campeche' }, ...MUNIS],
    eje_tematico: EJES, fuente_informacion: [], sector: [],
    indicador_eje: [{ id_indicador: 'Ee02', id_eje: 1 }, { id_indicador: 'Ee02', id_eje: 2 }, { id_indicador: 'Ee07', id_eje: 1 }, { id_indicador: 'Ee10', id_eje: 2 }],
    indicador: [
      ind('Ee02', { id_eje: 1 }), // razón con las 13 mediciones
      ind('Ee07', { id_eje: 1, unidad_medida: 'personas', linea_base: 452159, anio_linea_base: 2024, valor_meta: 542590.8 }), // conteo completo
      ind('Ee10', { id_eje: 2, unidad_medida: 'instrumentos', nivel_estatal: true, linea_base: null, anio_linea_base: null, valor_meta: null }), // estatal sin línea base
      ind('Ee11', { id_eje: 3 }), // razón con 3 municipios
      ind('Ee13', { id_eje: 3, unidad_medida: 'personas', linea_base: 100, anio_linea_base: 2024, valor_meta: 200 }), // conteo incompleto (5 de 13)
      ind('Im05', { id_eje: 3, estatus_aprobado: false, tendencia: null, valor_meta: null, linea_base: null, unidad_medida: 'tasa' }), // sin aprobar
      ind('Im06', { id_eje: 3, unidad_medida: null }), // sin unidad clasificable
    ],
    medicion_publica: conMediciones ? [
      ...ID_MUN.map((id, k) => med(100 + k, 'Ee02', id, k < 4 ? 59 : 44)),
      med(150, 'Ee02', '04002001', 70), // localidad: no cuenta para el semáforo
      ...ID_MUN.map((id, k) => med(200 + k, 'Ee07', id, k === 0 ? 600000 : 0)),
      med(300, 'Ee10', '04', 2),
      ...ID_MUN.slice(0, 3).map((id, k) => med(400 + k, 'Ee11', id, 50 + k)),
      ...ID_MUN.slice(0, 5).map((id, k) => med(500 + k, 'Ee13', id, 10)),
    ] : [],
    umbral_publico: [],
  };
}
const catalogoDe = (datos) => { const cat = prepararCatalogo(datos, null); return { cat, seg: modeloSeguimiento(cat, { fecha: '2026-12-23' }) }; };
const columna = (rep, nombre) => rep.filas.map((f) => f[rep.columnas.indexOf(nombre)]);
const cab = (rep, clave) => rep.cabecera.find(([k]) => k === clave)?.[1];

/* ---------- 1 · Mismo motor que la Ejecutiva ---------- */
test('R5 · los conteos y los estados son los de la Ejecutiva (mismo motor, sin cálculo aparte)', () => {
  const datos = tablasMundo();
  const { cat, seg } = catalogoDe(datos);
  const corte = corteSeguimiento(datos, { ahora: AHORA });
  const esperado = conteoPorGrupo(lecturasDeEje(seg, cat, ''), '');
  assert.deepEqual(corte.conteo, esperado, 'los mismos conteos por grupo que la «Lectura general» de la Ejecutiva');
  assert.deepEqual(corte.pasos.map((p) => [p.clave, p.n]), pasosDeFalta(seg).map((p) => [p.clave, p.n]), 'el mismo «qué falta»');
  assert.equal(corte.conteo.total, 7);
  const delEstado = corte.filas.filter((f) => f.nivel === 'Estado');
  assert.equal(delEstado.length, 7, 'una fila del Estado por indicador, aunque uno cuente en dos estrategias');
  for (const g of GRUPOS) assert.equal(delEstado.filter((f) => f.grupo === g.clave).length, corte.conteo.por[g.clave], `grupo ${g.clave}`);
  // cada fila del Estado dice lo mismo que la lectura del motor
  for (const f of delEstado) {
    const l = seg.lecturas.get(f.id);
    assert.equal(f.estado, l.estado, f.id);
    assert.equal(f.rotulo, l.rotulo, f.id);
    assert.equal(f.grupo, grupoDe(l.estado), f.id);
    assert.equal(f.conSemaforo, ['verde', 'amarillo', 'rojo'].includes(l.estado), f.id);
  }
  const por = Object.fromEntries(delEstado.map((f) => [f.id, f]));
  assert.equal(por.Ee02.estado, 'por municipio', 'razón: el Estado se lee «Por municipio», sin color');
  assert.equal(por.Ee07.estado, 'verde', 'conteo: color a nivel Estado sobre la suma de los municipios');
  assert.equal(por.Ee10.estado, 'por definir', 'estatal sin línea base');
  assert.equal(por.Ee13.estado, 'incompleto', 'conteo con 5 de 13 municipios: no se colorea');
  assert.equal(por.Im05.estado, 'en preparación');
  assert.equal(por.Im06.estado, 'por definir', 'aprobado pero sin unidad clasificable: no se sabe cómo leerlo');
  assert.equal(corte.conColor, 1, 'hoy solo Ee07 tiene color');
});

test('R5 · lectura por municipio: solo municipios con lectura propia, con su color; el estatal no tiene filas municipales', () => {
  const corte = corteSeguimiento(tablasMundo(), { ahora: AHORA });
  const mun = corte.filas.filter((f) => f.nivel === 'Municipio');
  const deEe02 = mun.filter((f) => f.id === 'Ee02');
  assert.equal(deEe02.length, 13);
  assert.equal(deEe02.filter((f) => f.estado === 'verde').length, 4, '59 contra meta 60 (avance 94 %)');
  assert.equal(deEe02.filter((f) => f.estado === 'rojo').length, 9, '44: avance de 7 %');
  assert.ok(deEe02.every((f) => f.conSemaforo === (f.estado === 'verde' || f.estado === 'rojo')));
  assert.equal(mun.filter((f) => f.id === 'Ee11').length, 3, 'solo los 3 municipios con dato; no se rellenan los otros 10');
  assert.equal(mun.filter((f) => f.id === 'Ee10').length, 0, 'indicador estatal: se mide una sola vez en el Estado');
  assert.equal(mun.filter((f) => f.id === 'Im05').length, 0, 'sin mediciones, sin filas municipales');
  assert.equal(mun.filter((f) => f.id === 'Ee07').length, 13);
  assert.ok(mun.filter((f) => f.id === 'Ee07').every((f) => f.estado === 'a nivel estado' && f.conSemaforo === false), 'el conteo se ve sin color por municipio');
  assert.equal(corte.nFilasMunicipio, mun.length);
  // orden: por indicador, primero el Estado y luego sus municipios
  const ids = corte.filas.map((f) => f.id);
  assert.deepEqual([...new Set(ids)], ['Ee02', 'Ee07', 'Ee10', 'Ee11', 'Ee13', 'Im05', 'Im06']);
  assert.equal(corte.filas[0].nivel, 'Estado');
  assert.equal(corte.filas[1].nivel, 'Municipio');
  assert.equal(corte.filas[1].idTerritorio, '04001');
});

test('R5 · filtro por estrategia (un indicador en dos estrategias cuenta una vez) y sin lectura por municipio', () => {
  const datos = tablasMundo();
  const { cat, seg } = catalogoDe(datos);
  const e2 = corteSeguimiento(datos, { ahora: AHORA, idEje: '2', conMunicipios: false });
  assert.deepEqual(e2.filas.map((f) => f.id), ['Ee02', 'Ee10'], 'Ee02 está en las estrategias 1 y 2; Ee10 solo en la 2');
  assert.ok(e2.filas.every((f) => f.nivel === 'Estado'));
  assert.equal(e2.nFilasMunicipio, 0);
  assert.deepEqual(e2.conteo, conteoPorGrupo(lecturasDeEje(seg, cat, '2'), ''));
  assert.equal(e2.eje.numero_eje, 2);
  assert.deepEqual(e2.filas[0].estrategias, [1, 2]);
  const todas = corteSeguimiento(datos, { ahora: AHORA });
  assert.equal(todas.filas.filter((f) => f.id === 'Ee02' && f.nivel === 'Estado').length, 1);
  assert.deepEqual(textoFiltrosR5(e2), ['Estrategia: 2. Estrategia de prueba 2', 'Lectura por municipio: no incluida (solo la lectura del Estado)']);
  assert.deepEqual(textoFiltrosR5(todas), ['Estrategia: todas', 'Lectura por municipio: incluida']);
});

test('R5 · cómo se lee cada indicador y rótulo de grupo', () => {
  const { seg } = catalogoDe(tablasMundo());
  assert.equal(comoSeLee(seg.lecturas.get('Ee02').regla), 'Razón (color por municipio)');
  assert.equal(comoSeLee(seg.lecturas.get('Ee07').regla), 'Conteo (color en el Estado)');
  assert.equal(comoSeLee(seg.lecturas.get('Ee10').regla), 'Estatal (unidad 04)');
  assert.equal(comoSeLee(seg.lecturas.get('Im06').regla), 'Sin clasificar (no colorea)');
  assert.equal(rotuloGrupo('verde'), 'En meta');
  assert.equal(rotuloGrupo('amarillo'), 'Atención');
  assert.equal(rotuloGrupo('rojo'), 'Rezago');
  assert.equal(rotuloGrupo('mejora'), 'Con tendencia, sin semáforo');
  assert.equal(rotuloGrupo('en preparación'), 'Sin lectura aún');
});

/* ---------- 2 · Sin mediciones: no se inventa nada ---------- */
test('R5 · sin mediciones publicadas: ningún valor, periodo ni color; el archivo lo dice', async () => {
  const corte = corteSeguimiento(tablasMundo({ conMediciones: false }), { ahora: AHORA });
  assert.equal(corte.sinMediciones, true);
  assert.equal(corte.nMediciones, 0);
  assert.equal(corte.conColor, 0);
  assert.equal(corte.conteo.conSemaforo, 0);
  assert.equal(corte.nFilasMunicipio, 0);
  assert.ok(corte.filas.every((f) => f.valor === null && f.periodo === null && f.avance === null && f.conSemaforo === false));
  assert.ok(corte.filas.every((f) => ['en preparación', 'por definir', 'sin datos'].includes(f.estado)), 'solo estados sin lectura');
  const rep = await reporteR5({ corte, sesion: SESION, leidoEn: AHORA });
  assert.equal(rep.n, 7);
  assert.ok(columna(rep, 'Valor').every((v) => v === 'Sin medición'));
  assert.ok(columna(rep, 'Periodo').every((v) => v === 'Sin medición'));
  assert.ok(columna(rep, 'Avance (%)').every((v) => v === '—'));
  assert.ok(columna(rep, 'Grupo').every((v) => v === 'Sin lectura aún'));
  assert.ok(!columna(rep, 'Lectura').some((t) => /Umbral:/.test(t)), 'sin color no hay umbral que citar');
  assert.match(cab(rep, 'Mediciones publicadas'), /^Ninguna: el servidor no tiene mediciones publicadas/);
  assert.match(cab(rep, 'Indicadores en el reporte'), /^7 · 6 aprobados|^7 · \d+ aprobados/);
  assert.match(cab(rep, 'Indicadores en el reporte'), /0 con medición publicada · 0 con color hoy/);
  // lo que falta en la ficha se dice con palabras
  const im05 = rep.filas.find((f) => f[3] === 'Im05');
  assert.match(im05[14], /Pendiente en la ficha: sin aprobar · sin línea base · sin meta numérica · sin sentido/);
});

test('R5 · un catálogo vacío sale como 0 indicadores, con aviso, sin romperse', async () => {
  const vacio = { ...tablasMundo({ conMediciones: false }), indicador: [], indicador_eje: [] };
  const corte = corteSeguimiento(vacio, { ahora: AHORA });
  assert.equal(corte.filas.length, 0);
  const rep = await reporteR5({ corte, sesion: SESION });
  assert.equal(rep.n, 0);
  assert.match(rep.avisos[0], /^0 registros/);
  assert.deepEqual(hojasXlsx(rep).map((h) => h.nombre), ['Datos', 'Control']);
});

/* ---------- 3 · El archivo ---------- */
test('R5 · filas: 15 columnas, nada en blanco que parezca un dato perdido, número sin separador de miles', async () => {
  const corte = corteSeguimiento(tablasMundo(), { ahora: AHORA });
  const rep = await reporteR5({ corte, sesion: SESION, leidoEn: AHORA });
  assert.equal(rep.columnas.length, 15);
  assert.deepEqual(rep.columnas.slice(0, 4), ['Nivel', 'Territorio', 'Estrategia', 'ID']);
  assert.ok(rep.filas.every((f) => f.length === 15));
  const nombresSinBlanco = ['Nivel', 'Territorio', 'Estrategia', 'ID', 'Indicador', 'Cómo se lee', 'Grupo', 'Estado', 'Periodo', 'Valor', 'Unidad', 'Avance (%)', 'Línea base', 'Meta'];
  for (const n of nombresSinBlanco) assert.ok(columna(rep, n).every((v) => v !== ''), `«${n}» nunca queda vacía`);
  const f = (id, nivel, terr) => rep.filas.find((x) => x[3] === id && x[0] === nivel && (!terr || x[1] === terr));
  const ee07 = f('Ee07', 'Estado');
  assert.equal(ee07[9], '600000', 'sin separador de miles');
  assert.equal(ee07[7], 'En meta');
  assert.equal(ee07[6], 'En meta', 'el grupo de la Ejecutiva');
  assert.equal(ee07[11], '163.5', 'avance contra la meta (600000 − 452159) / (542590.8 − 452159), con un decimal');
  assert.equal(ee07[12], '452159 (2024)');
  assert.equal(ee07[13], '542590.8');
  assert.equal(ee07[10], 'personas');
  assert.match(ee07[14], /Umbral: En meta desde 90 % · Atención desde 70 % \(por omisión/);
  const ee02 = f('Ee02', 'Estado');
  assert.equal(ee02[7], 'Por municipio');
  assert.equal(ee02[2], 'E1, E2', 'un indicador en dos estrategias lo dice');
  assert.match(ee02[14], /Promedio simple de 13 de 13 municipios · sin semáforo/);
  assert.match(ee02[14], /1 medición\(es\) de localidad no cuentan para el semáforo/);
  assert.equal(f('Ee02', 'Municipio', 'Municipio 1')[7], 'En meta');
  assert.equal(f('Ee02', 'Municipio', 'Municipio 10')[7], 'Rezago');
  assert.equal(f('Ee13', 'Estado')[9].endsWith('(suma parcial)'), true, 'una suma parcial nunca se presenta como el valor del Estado');
  assert.match(f('Ee13', 'Estado')[14], /Faltan 8 de 13 municipios/);
  const ee10 = f('Ee10', 'Estado');
  assert.equal(ee10[12], 'Sin línea base');
  assert.equal(ee10[13], 'Sin meta numérica');
  assert.equal(f('Im06', 'Estado')[10], 'Sin unidad');
  assert.equal(filaR5(corte.filas[0]).length, 15);
});

test('R5 · cabecera: corte, lectura del servidor, alcance, resumen, umbrales, qué falta y qué queda fuera', async () => {
  const corte = corteSeguimiento(tablasMundo(), { ahora: AHORA });
  const rep = await reporteR5({ corte, sesion: SESION, leidoEn: new Date('2026-12-23T18:29:00Z') });
  assert.equal(rep.codigo, 'R5');
  assert.equal(rep.titulo, 'Estado del seguimiento');
  assert.match(cab(rep, 'Reporte'), /^R5 · Estado del seguimiento$/);
  assert.match(cab(rep, 'Generado por'), /^Auditor · Auditora de prueba$/);
  assert.match(cab(rep, 'Fecha y hora'), /2026-12-23T18:30:00\.000Z \(UTC\)/);
  assert.match(cab(rep, 'Corte'), /^Al momento de generar el reporte \(.+\); no reconstruye una fecha pasada$/);
  assert.ok(cab(rep, 'Datos leídos del servidor'));
  assert.match(cab(rep, 'Alcance'), /Reporte interno: muestra el semáforo/);
  assert.match(cab(rep, 'Origen de los datos'), /indicador, periodo, unidad_territorial.*medicion_publica, umbral_publico.*mismo motor de lectura de la vista Ejecutiva/);
  assert.match(cab(rep, 'Resumen por estado'), /^En meta: 1 · Por municipio \/ Estado: 2 · Sin lectura aún: 4 \(cada indicador cuenta una vez/);
  assert.match(cab(rep, 'Indicadores en el reporte'), /^7 · 6 aprobados por el Titular · 5 con medición publicada · 1 con color hoy \(1 con semáforo/);
  assert.match(cab(rep, 'Mediciones publicadas'), /^\d+ · último periodo con dato: 2026 · municipios con dato: 13 de 13$/);
  assert.match(cab(rep, 'Qué falta para encender el semáforo (todo el catálogo)'), /Indicadores en el catálogo: 7/);
  assert.equal(cab(rep, 'Umbrales vigentes al'), '2026-12-23 (fecha UTC; la misma regla que usa la vista Ejecutiva)');
  assert.match(cab(rep, 'Cómo se lee'), /Razón: color por municipio/);
  assert.match(cab(rep, 'Filas por municipio'), /^\d+ \(solo municipios con lectura propia/);
  assert.match(cab(rep, 'Fuera del reporte'), /localidad \(1 leídas; no cuentan para el semáforo, regla pendiente\)/);
  assert.equal(rep.huella.length, 64);
  assert.equal(rep.incompleto, false);
  assert.equal(rep.avisos.length, 0);
  // la huella cambia si cambia un solo dato
  const otro = corteSeguimiento({ ...tablasMundo(), medicion_publica: tablasMundo().medicion_publica.map((m) => (m.id === 300 ? { ...m, valor: 3 } : m)) }, { ahora: AHORA });
  assert.notEqual((await reporteR5({ corte: otro, sesion: SESION })).huella, rep.huella);
});

test('R5 · umbral propio o global: el archivo cita el que dio el color', async () => {
  const datos = { ...tablasMundo(), umbral_publico: [{ id: 1, id_indicador: null, verde_desde: 95, amarillo_desde: 80, vigente_desde: '2026-01-01', vigente_hasta: null }, { id: 2, id_indicador: 'Ee07', verde_desde: 100, amarillo_desde: 50, vigente_desde: '2026-01-01', vigente_hasta: null }] };
  const rep = await reporteR5({ corte: corteSeguimiento(datos, { ahora: AHORA }), sesion: SESION });
  const lect = (id, terr) => rep.filas.find((f) => f[3] === id && f[1] === terr)[14];
  assert.match(lect('Ee07', 'Estado de Campeche'), /Umbral: En meta desde 100 % · Atención desde 50 % \(propio del indicador\)/);
  assert.match(lect('Ee02', 'Municipio 1'), /Umbral: En meta desde 95 % · Atención desde 80 % \(global vigente\)/);
  assert.equal(rep.filas.find((f) => f[3] === 'Ee02' && f[1] === 'Municipio 1')[7], 'Atención', '94 % de avance con verde desde 95 %');
});

test('R5 · CSV, XLSX por nivel y PDF salen con cabecera, aviso y huella', async () => {
  const corte = corteSeguimiento(tablasMundo(), { ahora: AHORA });
  const rep = await reporteR5({ corte, sesion: SESION, leidoEn: AHORA });
  const csv = aCsvReporte(rep);
  assert.match(csv, /Reporte,R5 · Estado del seguimiento/);
  assert.match(csv, /Corte,"?Al momento de generar el reporte/);
  assert.ok(csv.includes(`CONTROL,SHA-256 de los datos,${rep.huella}`));
  assert.ok(csv.includes('Nivel,Territorio,Estrategia,ID,Indicador'));
  const hojas = hojasXlsx(rep);
  assert.deepEqual(hojas.map((h) => h.nombre), ['Estado', 'Municipio', 'Control'], 'una hoja por nivel, más el control');
  assert.equal(hojas[0].filas.length - 1, corte.nFilasEstado);
  assert.equal(hojas[1].filas.length - 1, corte.nFilasMunicipio);
  assert.ok(hojas[2].filas.some((f) => f[0] === 'SHA-256 de los datos' && f[1] === rep.huella));
  const sinMun = await reporteR5({ corte: corteSeguimiento(tablasMundo(), { ahora: AHORA, conMunicipios: false }), sesion: SESION });
  assert.deepEqual(hojasXlsx(sinMun).map((h) => h.nombre), ['Estado', 'Control']);
  assert.match(cab(sinMun, 'Filas por municipio'), /^No incluidas$/);
  const pdf = Buffer.from(pdfDeReporte(rep)).toString('latin1');
  assert.equal(pdf.slice(0, 5), '%PDF-');
  assert.ok(pdf.includes('Vista impresa: este PDF imprime 9 de las 15 columnas'), 'el PDF dice que no imprime todas las columnas');
  assert.ok(pdf.includes('No se imprimen: Nivel, Estrategia, C'), 'y cuáles');
  assert.ok(pdf.includes(rep.huella.slice(0, 32)), 'la huella es la de la tabla completa');
  assert.ok(/R5 . Estado del seguimiento/.test(pdf) && pdf.includes('Umbrales vigentes al'), 'cabecera completa');
  assert.ok((pdf.match(/\/Type \/Page /g) ?? []).length <= 4, 'con 41 filas el PDF cabe en pocas páginas');
});

test('PDF · un reporte sin `pdfColumnas` (R1–R4) imprime todas sus columnas y no dice «Vista impresa»', async () => {
  const { construirReporte } = await import('../src/lib/sesim/reportes.js');
  const rep = await construirReporte({ codigo: 'RX', titulo: 'Prueba', generadoPor: 'Auditor · X', alcance: 'a', origen: 'o', columnas: ['A', 'B', 'ÚltimaColumna'], filas: [['1', '2', '3']] });
  const pdf = Buffer.from(pdfDeReporte(rep)).toString('latin1');
  assert.equal(rep.pdfColumnas, null);
  assert.ok(!pdf.includes('Vista impresa'));
  assert.ok(pdf.includes('ltimaColumna'));
});

test('R5 · más filas que el tope: se conservan todas las del Estado, se recorta lo municipal y el archivo lo dice', async () => {
  const n = 400; // 400 razones con 13 municipios cada una = 5 200 filas municipales
  const indicadores = Array.from({ length: n }, (_, i) => ind(`Z${String(i).padStart(4, '0')}`, { id_eje: 1 }));
  const mediciones = indicadores.flatMap((x, i) => ID_MUN.map((id, k) => med(10000 + i * 20 + k, x.id, id, 50)));
  const datos = { ...tablasMundo(), indicador: indicadores, indicador_eje: [], medicion_publica: mediciones };
  const corte = corteSeguimiento(datos, { ahora: AHORA });
  assert.equal(corte.filas.length, n + n * 13);
  const rep = await reporteR5({ corte, sesion: SESION });
  assert.equal(rep.n, TOPE_FILAS);
  assert.equal(rep.incompleto, true);
  assert.match(rep.avisos[0], /^Reporte incompleto por tope de filas: filas del reporte \(5000; se recortó la lectura por municipio\)/);
  assert.equal(columna(rep, 'Nivel').filter((v) => v === 'Estado').length, n, 'ningún indicador se pierde');
  assert.equal(cab(rep, 'Registros'), `${TOPE_FILAS} (tope)`);
});

/* ---------- 4 · Lectura en vivo y flujo contra la demostración ---------- */
/** Cliente falso que cuenta las lecturas por tabla y puede cambiar lo que responde. */
function clienteFalso(respuestas) {
  const llamadas = [];
  return { llamadas, leer: async (nombre, { query } = {}) => { llamadas.push({ nombre, query }); return structuredClone(respuestas()[nombre] ?? []); }, suscribir: () => () => {}, urlPublica: null };
}

test('R5 · tablasVivas lee siempre del servidor y no toca la memoria de `tabla`', async () => {
  let version = 1;
  const falso = clienteFalso(() => ({ periodo: [{ id: version, anio: 2026, etiqueta: `v${version}`, fecha_inicio: '2026-01-01' }], medicion_publica: [{ id: version }] }));
  _usarCliente(falso);
  assert.equal((await tablasVivas(['periodo'])).periodo[0].etiqueta, 'v1');
  version = 2;
  assert.equal((await tablasVivas(['periodo'])).periodo[0].etiqueta, 'v2', 'la segunda lectura ve el cambio del servidor');
  assert.equal(falso.llamadas.filter((l) => l.nombre === 'periodo').length, 2);
  // `tabla` sigue memoizando y no fue llenada por tablasVivas
  assert.equal((await tabla('periodo')).periodo === undefined ? (await tabla('periodo'))[0].etiqueta : '', 'v2');
  version = 3;
  assert.equal((await tabla('periodo'))[0].etiqueta, 'v2', 'la memoria de `tabla` no cambió de comportamiento');
  assert.equal((await tablas(['periodo'])).periodo[0].etiqueta, 'v2');
  assert.equal((await tablasVivas(['periodo'])).periodo[0].etiqueta, 'v3');
  // las consultas son las mismas que las de `tabla`
  await tablasVivas(['medicion_publica']);
  assert.equal(falso.llamadas.find((l) => l.nombre === 'medicion_publica').query, 'select=*&estado=eq.vigente_publico&order=id');
  await assert.rejects(tablasVivas(['no_existe']), /Tabla desconocida: no_existe/);
});

test('R5 · leerSeguimiento pide las mismas tablas que la vista Ejecutiva, ya leídas «ahora»', async () => {
  let pedidas = null;
  const antes = Date.now();
  const r = await leerSeguimiento(async (nombres) => { pedidas = nombres; return tablasMundo(); });
  assert.deepEqual(pedidas, [...TABLAS_SEGUIMIENTO]);
  assert.ok(r.leidoEn instanceof Date && r.leidoEn.getTime() >= antes);
  assert.equal(r.datos.indicador.length, 7);
  const ejecutiva = codigo('components/seguimiento/VistaEjecutiva.jsx');
  const lista = /const TABLAS = \[([^\]]+)\]/.exec(ejecutiva)[1].split(',').map((x) => x.trim().replace(/'/g, ''));
  assert.deepEqual([...TABLAS_SEGUIMIENTO], lista, 'si la Ejecutiva lee otra tabla, R5 también debe leerla');
  await assert.rejects(leerSeguimiento(async () => { throw new Error('servidor caído'); }), /servidor caído/);
});

test('R5 · un cambio en el servidor entre dos descargas se ve en la segunda (corte al generar)', async () => {
  let hay = true;
  const falso = clienteFalso(() => ({ ...tablasMundo({ conMediciones: hay }) }));
  _usarCliente(falso);
  const primera = corteSeguimiento((await leerSeguimiento()).datos, { ahora: AHORA });
  assert.equal(primera.sinMediciones, false);
  hay = false; // se retiran las mediciones publicadas
  const segunda = corteSeguimiento((await leerSeguimiento()).datos, { ahora: AHORA });
  assert.equal(segunda.sinMediciones, true, 'la segunda descarga no arrastra la lectura anterior');
  assert.equal(segunda.conColor, 0);
});

test('R5 · flujo contra el backend de demostración con el mismo cliente de la interfaz (Auditor)', async () => {
  const datos = tablasMundo();
  const demo = crearServidorDemo({ anonKey: ANON, datos });
  for (const [correo, rol] of [['auditor@campeche.gob.mx', 'auditor'], ['cap@campeche.gob.mx', 'capturista']]) demo.agregar(correo, 'ContrasenaDemo1', rol, rol);
  const servidor = createServer((req, res) => { demo.manejar(req, res).catch((e) => { res.statusCode = 500; res.end(String(e)); }); });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  try {
    const memoria = new Map();
    const c = crearCliente({ url: base, anonKey: ANON, procesosUrl: base, almacen: { get: (k) => memoria.get(k) ?? null, set: (k, v) => memoria.set(k, v), remove: (k) => memoria.delete(k) }, esperar: async () => {} });
    await c.iniciarSesion('auditor@campeche.gob.mx', 'ContrasenaDemo1');
    _usarCliente(c);
    const { datos: leidos } = await leerSeguimiento();
    assert.equal(leidos.indicador.length, 7);
    assert.equal(leidos.medicion_publica.length, datos.medicion_publica.length);
    const desdeServidor = corteSeguimiento(leidos, { ahora: AHORA });
    const directo = corteSeguimiento(datos, { ahora: AHORA });
    assert.deepEqual(desdeServidor.filas, directo.filas, 'leer por HTTP no cambia ni una fila');
    const rep = await reporteR5({ corte: desdeServidor, sesion: { nombre: 'Auditor' } });
    assert.equal(rep.n, directo.filas.length);
    assert.equal(rep.huella, (await reporteR5({ corte: directo, sesion: { nombre: 'Auditor' } })).huella);
    // el reporte no escribe: ninguna de las peticiones de R5 es distinta de un GET
    assert.equal(demo.bitacora.filter((b) => /reporte|r5/i.test(b.accion)).length, 0);
  } finally { await new Promise((r) => servidor.close(r)); }
});

/* ---------- 5 · Cableado ---------- */
test('R5 · cableado: la tarjeta está activa, lee en vivo, descarga los tres formatos y no escribe', () => {
  const cajon = codigo('components/perfiles/auditora/CajonReportes.jsx');
  const textoCajon = leer('components/perfiles/auditora/CajonReportes.jsx');
  assert.match(cajon, /<Tarjeta n="R5" titulo="Estado del seguimiento"[^>]*chips=\{\['PDF', 'XLSX', 'CSV'\]\}>/);
  assert.ok(!/<Tarjeta n="R5"[^>]* off[ />]/.test(cajon), 'R5 ya no es «Siguiente entrega»');
  assert.equal((textoCajon.match(/Siguiente entrega/g) ?? []).length, 0, 'ya no queda ninguna etiqueta «Siguiente entrega» (se retiró el soporte de tarjetas apagadas)');
  assert.ok(!/R5 en la siguiente entrega/.test(textoCajon));
  for (const f of ['pdf', 'xlsx', 'csv']) assert.ok(cajon.includes(`<Boton codigo="R5" formato="${f}"`), `botón ${f}`);
  assert.match(cajon, /codigo === 'R5'[\s\S]*await leerSeguimiento\(\)[\s\S]*reporteR5\(/, 'el archivo vuelve a leer el servidor al descargar');
  assert.ok(!/\btabla\(|\btablas\(/.test(cajon), 'no usa la lectura memoizada');
  for (const prohibido of [/\.escribir\(/, /\.rpc\(/, /method:\s*'(POST|PATCH|PUT|DELETE)'/]) assert.ok(!prohibido.test(codigo('lib/sesim/reporteSeguimiento.js')), `el módulo de R5 no escribe: ${prohibido}`);
  const modulo = codigo('lib/sesim/reporteSeguimiento.js');
  assert.ok(/from '\.\/seguimiento\.js'/.test(modulo) && /from '\.\/ejecutiva\.js'/.test(modulo), 'usa el motor de la Ejecutiva');
  assert.ok(!/fnSemaforo|avancePct|umbralConOrigen/.test(modulo), 'no vuelve a calcular estados, avances ni umbrales');
  assert.ok(/--sem-osc-/.test(leer('components/seguimiento/SeguimientoVidrio.css')) && /sv-fam-/.test(textoCajon), 'los colores salen de los tokens del semáforo');
  const css = leer('components/perfiles/auditora/Reportes.css');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css.slice(css.indexOf('R5 «Estado del seguimiento»'))), 'sin colores escritos a mano en lo nuevo');
});
