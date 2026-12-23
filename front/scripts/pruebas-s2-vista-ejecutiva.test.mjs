// S2 · Vista «Ejecutiva» de Seguimiento: selección de lectura por territorio, conteos, atención y matriz.
// Ejecutar (desde front/):  node --test scripts/pruebas-s2-vista-ejecutiva.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { modeloSeguimiento } from '../src/lib/sesim/seguimiento.js';
import { prepararCatalogo } from '../src/lib/sesim/tablero.js';
import { ESTADOS } from '../src/lib/sesim/lecturaSemaforo.js';
import { GRUPOS, grupoDe, lecturaEn, lecturasDeEje, puntosDelAnillo, conteoPorGrupo, pideAtencion, matrizMunicipioEje, pasosDeFalta, categoriasPorMedir } from '../src/lib/sesim/ejecutiva.js';

// ———— Datos inventados para probar la lógica; no son datos del SESIM ————
const MUNIS = Array.from({ length: 13 }, (_, i) => ({ id: `04${String(i + 1).padStart(3, '0')}`, nivel: 'municipio', nom_mun: `Municipio ${i + 1}` }));
const ID_MUN = MUNIS.map((m) => m.id);
const P26 = { id: 2, anio: 2026, etiqueta: '2026', fecha_inicio: '2026-01-01', fecha_fin: '2026-12-31' };
const ind = (id, extra = {}) => ({ id, nombre: `Indicador ${id}`, estatus_aprobado: true, activo: true, unidad_medida: 'porcentaje', nivel_estatal: false, linea_base: 42.8, anio_linea_base: 2021, valor_meta: 60, tendencia: 'Ascendente', ...extra });

function mundo() {
  const cat = prepararCatalogo({
    periodo: [P26],
    unidad_territorial: [{ id: '04', nivel: 'estado', nom_mun: 'Estado de Campeche' }, ...MUNIS],
    eje_tematico: [1, 2, 3].map((n) => ({ id: n, numero_eje: n, nombre: `Eje ${n}` })),
    fuente_informacion: [],
    indicador_eje: [{ id_indicador: 'Ee02', id_eje: 1 }, { id_indicador: 'Ee02', id_eje: 2 }, { id_indicador: 'Ee07', id_eje: 1 }],
    indicador: [
      ind('Ee02', { id_eje: 1, id_sector: 7 }),
      ind('Ee07', { id_eje: 1, id_sector: 7, unidad_medida: 'personas', linea_base: 452159, anio_linea_base: 2024, valor_meta: 542590.8 }),
      ind('Ee10', { id_eje: 2, id_sector: 9, unidad_medida: 'instrumentos', nivel_estatal: true, linea_base: null, anio_linea_base: null, valor_meta: null }),
      ind('Im05', { id_eje: 3, estatus_aprobado: false, tendencia: null, valor_meta: null, linea_base: null, unidad_medida: 'tasa' }),
      ind('Im06', { id_eje: 3, estatus_aprobado: false, unidad_medida: null }),
    ],
    medicion_publica: [
      ...ID_MUN.map((id, k) => ({ id: 100 + k, id_indicador: 'Ee02', id_unidad: id, id_periodo: 2, valor: k < 4 ? 59 : 44 })),
      ...ID_MUN.map((id, k) => ({ id: 200 + k, id_indicador: 'Ee07', id_unidad: id, id_periodo: 2, valor: k === 0 ? 600000 : 0 })),
      { id: 300, id_indicador: 'Ee10', id_unidad: '04', id_periodo: 2, valor: 2 },
    ],
    umbral_publico: [],
  }, null);
  return { cat, seg: modeloSeguimiento(cat, { fecha: '2026-12-12' }) };
}

test('grupos · cada estado del motor cae en un grupo de la vista y los grupos coinciden con las familias', () => {
  const claves = new Set(GRUPOS.map((g) => g.clave));
  for (const [estado, e] of Object.entries(ESTADOS)) assert.ok(claves.has(grupoDe(estado)), `${estado} → ${e.familia}`);
  assert.equal(grupoDe('verde'), 'en-meta');
  assert.equal(grupoDe('en preparación'), 'pendiente');
  assert.equal(grupoDe('por municipio'), 'neutro');
  assert.equal(grupoDe('mejora'), 'comparativo');
  assert.equal(grupoDe('algo raro'), 'pendiente', 'un estado desconocido no se pinta con color');
});

test('lecturaEn · razón: Estado sin color, municipio con su color; conteo y estatal: color solo en el Estado', () => {
  const { seg } = mundo();
  const razon = seg.lecturas.get('Ee02'); const conteo = seg.lecturas.get('Ee07'); const estatal = seg.lecturas.get('Ee10');
  assert.equal(lecturaEn(razon).estado, 'por municipio');
  assert.equal(lecturaEn(razon, ID_MUN[0]).estado, 'verde');
  assert.equal(lecturaEn(razon, ID_MUN[9]).estado, 'rojo');
  assert.equal(lecturaEn(conteo).estado, 'verde', '600000 contra meta 542590.8');
  assert.equal(lecturaEn(conteo, ID_MUN[0]).estado, 'a nivel estado');
  assert.equal(lecturaEn(estatal).estado, 'por definir', 'sin línea base');
  assert.equal(lecturaEn(estatal, ID_MUN[3]).estado, 'a nivel estado');
  assert.match(lecturaEn(estatal, ID_MUN[3]).texto, /Indicador estatal/);
});

test('lecturaEn · un indicador sin aprobar o sin dato en el municipio redacta SU estado, no el del Estado', () => {
  const { seg } = mundo();
  const prep = lecturaEn(seg.lecturas.get('Im05'), ID_MUN[2]);
  assert.equal(prep.estado, 'en preparación');
  assert.match(prep.texto, /no está aprobado/);
  assert.equal(prep.avance, null);
});

test('puntos · uno por (eje, indicador); un indicador en dos ejes cuenta en cada uno', () => {
  const { seg, cat } = mundo();
  const p = puntosDelAnillo(seg, cat);
  assert.equal(p.length, 6);
  assert.deepEqual(p.map((x) => x.clave), ['1|Ee02', '1|Ee07', '2|Ee02', '2|Ee10', '3|Im05', '3|Im06']);
  assert.equal(new Set(p.map((x) => x.lectura.id)).size, 5);
  assert.equal(lecturasDeEje(seg, cat, 3).length, 2);
  assert.equal(lecturasDeEje(seg, cat, '').length, 5);
});

test('conteo · Estado y municipio por grupo; «con lectura» = semáforo + tendencia', () => {
  const { seg } = mundo();
  const estado = conteoPorGrupo(seg.lista);
  assert.deepEqual(estado.por, { 'en-meta': 1, atencion: 0, rezago: 0, comparativo: 0, neutro: 1, pendiente: 3 });
  assert.equal(estado.total, 5); assert.equal(estado.conSemaforo, 1); assert.equal(estado.conLectura, 1);
  const m1 = conteoPorGrupo(seg.lista, ID_MUN[0]);
  assert.deepEqual(m1.por, { 'en-meta': 1, atencion: 0, rezago: 0, comparativo: 0, neutro: 2, pendiente: 2 });
  const m10 = conteoPorGrupo(seg.lista, ID_MUN[9]);
  assert.equal(m10.por.rezago, 1); assert.equal(m10.conSemaforo, 1);
  assert.equal(Object.values(m10.por).reduce((a, b) => a + b, 0), m10.total, 'los grupos suman el total');
});

test('atención · Rezago antes que Atención, menor avance primero; vacía si nadie lo está', () => {
  const { seg } = mundo();
  assert.deepEqual(pideAtencion(seg.lista), []);
  const l = pideAtencion(seg.lista, ID_MUN[9]);
  assert.deepEqual(l.map((f) => [f.lectura.id, f.estado]), [['Ee02', 'rojo']]);
  assert.ok(l[0].avance < 20);
});

test('matriz · 13 municipios × ejes; cada celda cuenta solo lo que tiene semáforo', () => {
  const { seg, cat } = mundo();
  const mx = matrizMunicipioEje(seg, cat);
  assert.equal(mx.length, 13);
  assert.ok(mx.every((f) => f.celdas.length === 3));
  assert.deepEqual(mx[0].celdas.map((c) => c.enMeta), [1, 1, 0], 'Ee02 está en los ejes 1 y 2');
  assert.deepEqual(mx[9].celdas.map((c) => c.rezago), [1, 1, 0]);
  assert.deepEqual(mx[0].celdas.map((c) => c.conSemaforo), [1, 1, 0]);
  assert.ok(mx.flatMap((f) => f.celdas).every((c) => c.enMeta + c.atencion + c.rezago === c.conSemaforo));
});

test('qué falta · los pasos salen del embudo del modelo, sin recalcular', () => {
  const { seg } = mundo();
  const pasos = pasosDeFalta(seg);
  assert.deepEqual(pasos.map((p) => p.clave), ['catalogo', 'aprobados', 'lb', 'meta', 'listos', 'medicion', 'color']);
  for (const p of pasos) assert.equal(p.n, seg.embudo.find((e) => e.clave === p.clave).n);
  assert.equal(pasos[0].n, 5);
});

test('qué se va a medir · cuenta indicadores y temas por estrategia desde el catálogo, con o sin mediciones', () => {
  const { cat, seg } = mundo();
  const sectores = [{ id: 7, nombre: 'Seguridad Vial' }, { id: 9, nombre: 'Movilidad Activa' }];
  const c = categoriasPorMedir(seg, cat, sectores);
  assert.equal(c.length, 3);
  assert.deepEqual(c.map((x) => x.total), [2, 2, 2], 'Ee02 y Ee07 en el eje 1; Ee02 y Ee10 en el 2 (Ee02 cuenta en ambas); Im05 e Im06 en el 3');
  assert.deepEqual(c[1].temas.map((t) => [t.nombre, t.n]), [['Movilidad Activa', 1], ['Seguridad Vial', 1]]);
  assert.deepEqual(c[0].temas, [{ id: 7, nombre: 'Seguridad Vial', n: 2 }]);
  assert.deepEqual(c[2].temas, [{ id: null, nombre: 'Sin tema asignado', n: 2 }]);
  assert.equal(c.reduce((a, x) => a + x.temas.reduce((b, t) => b + t.n, 0), 0), c.reduce((a, x) => a + x.total, 0), 'los temas suman el total de cada estrategia');
});

test('qué se va a medir · tipos (razón / conteo / estatal) y metas numéricas por estrategia, sumando el total', () => {
  const { cat, seg } = mundo();
  const c = categoriasPorMedir(seg, cat, []);
  for (const x of c) assert.equal(x.tipos.razon + x.tipos.conteo + x.tipos.estatal + x.tipos.sinClasificar, x.total, `tipos suman el total de la estrategia ${x.eje.numero_eje}`);
  assert.deepEqual(c[0].tipos, { razon: 1, conteo: 1, estatal: 0, sinClasificar: 0 }, 'Ee02 es razón y Ee07 es conteo');
  assert.equal(c[0].conMeta, 2, 'Ee02 y Ee07 tienen meta numérica');
  assert.equal(c[1].tipos.estatal, 1, 'Ee10 es estatal');
  assert.equal(c[1].conMeta, 1, 'Ee10 no tiene meta; Ee02 sí');
  assert.equal(c[2].conMeta, 1, 'Im05 no tiene meta; Im06 sí (valor por defecto del ejemplo)');
  assert.equal(c[2].tipos.sinClasificar, 1, 'Im06 no tiene unidad: no se clasifica');
});
