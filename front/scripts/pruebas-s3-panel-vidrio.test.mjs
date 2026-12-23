// S3 · Panel «Seguimiento» de vidrio: pasos de preparación, filtro con/sin medición, cifras clave, corte por periodo, serie y ranking.
// Ejecutar (desde front/):  node --test scripts/pruebas-s3-panel-vidrio.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { modeloSeguimiento } from '../src/lib/sesim/seguimiento.js';
import { prepararCatalogo } from '../src/lib/sesim/tablero.js';
import {
  pasosPreparacion, siguientePaso, contarMedicion, filtrarMedicion, kpisDelPanel, catalogoAlPeriodo, modeloAlPeriodo,
  serieDeIndicador, rankingMunicipios, textoSentido, ejesDeIndicador,
  enlaceTecnico, GRUPOS_PANEL, grupoPanel, distribucionPanel, filtrarGrupo,
  GRUPOS_MUNICIPIO, grupoMunicipio, estadoEnMunicipio, distribucionMunicipio, distribucionDe, kpisDeMunicipio,
  leerAperturaSeguimiento, inicialValido,
} from '../src/lib/sesim/seguimientoVista.js';

// ———— Datos inventados para probar la lógica; no son datos del SESIM ————
const MUNIS = Array.from({ length: 13 }, (_, i) => ({ id: `04${String(i + 1).padStart(3, '0')}`, nivel: 'municipio', nom_mun: `Municipio ${i + 1}` }));
const ID_MUN = MUNIS.map((m) => m.id);
const P25 = { id: 1, anio: 2025, etiqueta: '2025', fecha_inicio: '2025-01-01', fecha_fin: '2025-12-31' };
const P26 = { id: 2, anio: 2026, etiqueta: '2026', fecha_inicio: '2026-01-01', fecha_fin: '2026-12-31' };
const ind = (id, extra = {}) => ({ id, nombre: `Indicador ${id}`, estatus_aprobado: true, activo: true, unidad_medida: 'porcentaje', nivel_estatal: false, linea_base: 42.8, anio_linea_base: 2021, valor_meta: 60, tendencia: 'Ascendente', ...extra });

function datos({ conMediciones = true } = {}) {
  return {
    periodo: [P25, P26],
    unidad_territorial: [{ id: '04', nivel: 'estado', nom_mun: 'Estado de Campeche' }, ...MUNIS],
    eje_tematico: [1, 2, 3].map((n) => ({ id: n, numero_eje: n, nombre: `Eje ${n}` })),
    fuente_informacion: [],
    indicador_eje: [{ id_indicador: 'Ee02', id_eje: 1 }, { id_indicador: 'Ee02', id_eje: 2 }],
    indicador: [
      ind('Ee02', { id_eje: 1 }),
      ind('Ee07', { id_eje: 1, unidad_medida: 'personas', linea_base: 452159, anio_linea_base: 2024, valor_meta: 542590.8 }),
      ind('Im05', { id_eje: 3, estatus_aprobado: false, tendencia: null, valor_meta: null, linea_base: null, unidad_medida: 'tasa' }),
      ind('Ee20', { id_eje: 2, tendencia: 'Descendente', linea_base: 20, valor_meta: 10 }),
    ],
    medicion_publica: conMediciones ? [
      ...ID_MUN.map((id, k) => ({ id: 100 + k, id_indicador: 'Ee02', id_unidad: id, id_periodo: 1, valor: 45 })),
      ...ID_MUN.map((id, k) => ({ id: 200 + k, id_indicador: 'Ee02', id_unidad: id, id_periodo: 2, valor: k < 4 ? 59 : 44 + k })),
      ...ID_MUN.slice(0, 3).map((id, k) => ({ id: 300 + k, id_indicador: 'Ee20', id_unidad: id, id_periodo: 2, valor: 18 - k * 4 })),
    ] : [],
    umbral_publico: [],
  };
}
const mundo = (op) => { const cat = prepararCatalogo(datos(op), null); return { cat, modelo: modeloSeguimiento(cat, { fecha: '2026-12-12' }) }; };

test('pasos · Aprobado, Línea base, Meta y Medición salen de lo que le falta al indicador', () => {
  const { modelo } = mundo();
  const completo = pasosPreparacion(modelo.lecturas.get('Ee02'));
  assert.deepEqual(completo.map((p) => p.etiqueta), ['Aprobado', 'Línea base', 'Meta', 'Medición']);
  assert.ok(completo.every((p) => p.listo));
  const vacio = pasosPreparacion(modelo.lecturas.get('Im05'));
  assert.deepEqual(vacio.map((p) => p.listo), [false, false, false, false]);
  assert.equal(siguientePaso(modelo.lecturas.get('Im05')).etiqueta, 'Aprobado');
  assert.equal(siguientePaso(modelo.lecturas.get('Ee02')), null);
});

test('pasos · sin mediciones el cuarto paso queda pendiente aunque el indicador esté completo', () => {
  const { modelo } = mundo({ conMediciones: false });
  const p = pasosPreparacion(modelo.lecturas.get('Ee02'));
  assert.deepEqual(p.map((x) => x.listo), [true, true, true, false]);
  assert.equal(siguientePaso(modelo.lecturas.get('Ee02')).etiqueta, 'Medición');
});

test('filtro · con y sin medición suman el total y el filtro devuelve cada grupo', () => {
  const { modelo } = mundo();
  const c = contarMedicion(modelo.lista);
  assert.deepEqual(c, { todos: 4, con: 2, sin: 2 });
  assert.equal(filtrarMedicion(modelo.lista, 'con').length, 2);
  assert.equal(filtrarMedicion(modelo.lista, 'sin').length, 2);
  assert.equal(filtrarMedicion(modelo.lista, 'todos').length, 4);
  assert.ok(filtrarMedicion(modelo.lista, 'con').every((l) => l.tieneMedicion));
});

test('cifras clave · día uno cuenta captura; con color cuenta estados', () => {
  const dia1 = mundo({ conMediciones: false }).modelo;
  const k1 = kpisDelPanel(dia1);
  assert.equal(k1.conColor, false);
  assert.deepEqual(k1.items.map((i) => i.etiqueta), ['Indicadores', 'Aprobados', 'Con línea base', 'Con medición']);
  assert.deepEqual(k1.items.map((i) => i.n), [4, 3, 3, 0]);
  const k2 = kpisDelPanel(mundo().modelo);
  assert.equal(k2.conColor, true);
  assert.deepEqual(k2.items.map((i) => i.etiqueta), ['En meta', 'Atención', 'Rezago', 'Sin medición']);
  assert.equal(k2.items.find((i) => i.clave === 'sin').n, 2);
  assert.ok(k2.nota.includes('lecturas'));
  // Ee02: 4 municipios en 59 (≥ meta 60? no: avance) y 9 con 53-56; Ee20 (descendente) 3 municipios. Total de lecturas = 13 + 3.
  const coloreadas = k2.items.slice(0, 3).reduce((a, i) => a + i.n, 0);
  assert.equal(coloreadas, 16, 'cuenta lecturas municipales (13 + 3), no inventa ninguna');
});

test('periodo · el corte solo trae mediciones hasta ese periodo y no toca el catálogo original', () => {
  const { cat } = mundo();
  const antes = catalogoAlPeriodo(cat, 1);
  assert.equal(antes.mediciones.length, 13);
  assert.deepEqual(antes.periodosConDato.map((p) => p.id), [1]);
  assert.equal(cat.mediciones.length, 13 + 13 + 3, 'el original no se modifica');
  assert.equal(catalogoAlPeriodo(cat, ''), cat);
  assert.equal(catalogoAlPeriodo(cat, '1').mediciones.length, 13, 'acepta el id como texto del select');
  const m1 = modeloAlPeriodo(cat, 1);
  assert.equal(m1.lecturas.get('Ee02').periodo.id, 1);
  assert.equal(m1.lecturas.get('Ee20').tieneMedicion, false, 'en 2025 ese indicador aún no tenía mediciones');
  const m2 = modeloAlPeriodo(cat, 2);
  assert.equal(m2.lecturas.get('Ee02').porMunicipio.get('04001').periodo.id, 2);
});

test('serie · un punto por periodo con dato, sin parciales', () => {
  const { cat, modelo } = mundo();
  const s = serieDeIndicador(cat, modelo.lecturas.get('Ee02'));
  assert.deepEqual(s.map((p) => p.periodo.id), [1, 2]);
  assert.equal(s[0].valor, 45);
  const sinDato = serieDeIndicador(cat, modelo.lecturas.get('Im05'));
  assert.equal(sinDato.length, 0);
  // Ee07 es conteo con 0 municipios con dato: ningún punto
  assert.equal(serieDeIndicador(cat, modelo.lecturas.get('Ee07')).length, 0);
});

test('ranking · mejor primero según el sentido y solo municipios con dato', () => {
  const { cat, modelo } = mundo();
  const alto = rankingMunicipios(modelo.lecturas.get('Ee02'), cat);
  assert.equal(alto.length, 13);
  assert.ok(alto.every((r, i, a) => i === 0 || a[i - 1].valor >= r.valor), 'ascendente: de mayor a menor');
  const bajo = rankingMunicipios(modelo.lecturas.get('Ee20'), cat);
  assert.equal(bajo.length, 3);
  assert.ok(bajo.every((r, i, a) => i === 0 || a[i - 1].valor <= r.valor), 'descendente: de menor a mayor');
  assert.equal(bajo[0].valor, 10);
  assert.equal(rankingMunicipios(modelo.lecturas.get('Im05'), cat).length, 0);
});

test('textos · sentido y estrategias del indicador', () => {
  const { cat } = mundo();
  assert.equal(textoSentido('Ascendente'), 'Más alto = mejor');
  assert.equal(textoSentido('Descendente'), 'Más bajo = mejor');
  assert.equal(textoSentido(null), 'Sin definir');
  assert.deepEqual(ejesDeIndicador(cat, 'Ee02').map((e) => e.numero_eje), [1, 2]);
  assert.deepEqual(ejesDeIndicador(cat, 'Ee07').map((e) => e.numero_eje), [1]);
});

test('gráfica de estados · cada indicador cae en un solo grupo y la suma es el total', () => {
  const { modelo } = mundo();
  const d = distribucionPanel(modelo.lista);
  assert.deepEqual(d.map((g) => g.clave), GRUPOS_PANEL.map((g) => g.clave));
  assert.equal(d.reduce((a, g) => a + g.n, 0), modelo.lista.length);
  const n = Object.fromEntries(d.map((g) => [g.clave, g.n]));
  assert.equal(grupoPanel(modelo.lecturas.get('Im05')), 'sin-meta', 'sin meta numérica');
  assert.equal(grupoPanel(modelo.lecturas.get('Ee07')), 'por-medir', 'con meta, sin medición');
  assert.equal(grupoPanel(modelo.lecturas.get('Ee02')), 'medido', 'razón: color por municipio, no del Estado');
  assert.equal(n['sin-meta'] + n['por-medir'], contarMedicion(modelo.lista).sin, '«Sin meta» + «Por medir» = «Sin medición» de las cifras clave');
});

test('gráfica de estados · sin mediciones todo es «Sin meta» o «Por medir»; filtrarGrupo respeta el conteo', () => {
  const { modelo } = mundo({ conMediciones: false });
  const d = distribucionPanel(modelo.lista);
  assert.equal(d.filter((g) => !['sin-meta', 'por-medir'].includes(g.clave)).reduce((a, g) => a + g.n, 0), 0);
  for (const g of d) assert.equal(filtrarGrupo(modelo.lista, g.clave).length, g.n);
  assert.equal(filtrarGrupo(modelo.lista, '').length, modelo.lista.length);
});

test('enlaces · «Seguimiento técnico» y la ficha apuntan a la página de indicadores', () => {
  assert.equal(enlaceTecnico(), '/seguimiento/indicadores');
  assert.equal(enlaceTecnico('Ee02'), '/seguimiento/indicadores?indicador=Ee02');
});

test('lectura por municipio · cada indicador cae en un solo grupo del municipio y la suma es el total', () => {
  const { modelo } = mundo();
  for (const id of ['04001', '04010']) {
    const d = distribucionMunicipio(modelo.lista, id);
    assert.deepEqual(d.map((g) => g.clave), GRUPOS_MUNICIPIO.map((g) => g.clave));
    assert.equal(d.reduce((a, g) => a + g.n, 0), modelo.lista.length);
  }
});

test('lectura por municipio · la razón se lee con el color propio de cada municipio (59 en meta, 44+ rezago/atención)', () => {
  const { modelo } = mundo();
  const ee02 = modelo.lecturas.get('Ee02');
  assert.equal(grupoMunicipio(ee02, '04001'), 'en-meta');
  assert.notEqual(grupoMunicipio(ee02, '04013'), 'en-meta');
  assert.ok(['atencion', 'rezago'].includes(grupoMunicipio(ee02, '04013')));
});

test('lectura por municipio · el indicador sin aprobar ni meta queda «sin lectura aquí» y el conteo va a nivel Estado', () => {
  const { modelo } = mundo();
  assert.equal(grupoMunicipio(modelo.lecturas.get('Im05'), '04001'), 'sin-lectura');
  const ee07 = modelo.lecturas.get('Ee07');
  assert.equal(grupoMunicipio(ee07, '04001'), 'a-estado');
});

test('rótulos · «Con meta, sin medir» no promete aprobación ni línea base; «Medido, sin semáforo» dice por qué', () => {
  const g = Object.fromEntries(GRUPOS_PANEL.map((x) => [x.clave, x]));
  assert.equal(g['por-medir'].rotulo, 'Con meta, sin medir');
  assert.match(g['por-medir'].ayuda, /aprobación/);
  assert.doesNotMatch(g['por-medir'].ayuda, /falta su primera medición/);
  assert.equal(g.medido.rotulo, 'Medido, sin semáforo');
  assert.match(g.medido.ayuda, /meta o línea base/);
  assert.ok(g['sin-meta'].ayuda);
});

test('lectura por municipio · «A nivel Estado» no depende de que haya mediciones (conteo y estatal siempre ahí)', () => {
  for (const conMediciones of [false, true]) {
    const { modelo } = mundo({ conMediciones });
    const ee07 = modelo.lecturas.get('Ee07');
    for (const id of ['04001', '04013']) {
      assert.equal(estadoEnMunicipio(ee07, id), 'a nivel estado');
      assert.equal(grupoMunicipio(ee07, id), 'a-estado');
    }
    // una razón nunca cae en «A nivel Estado»
    assert.notEqual(grupoMunicipio(modelo.lecturas.get('Ee02'), '04001'), 'a-estado');
    assert.notEqual(grupoMunicipio(modelo.lecturas.get('Im05'), '04001'), 'a-estado');
  }
});

test('lectura por municipio · día uno: ninguno en color, todo «sin lectura aquí» o «a nivel Estado»', () => {
  const { modelo } = mundo({ conMediciones: false });
  const d = Object.fromEntries(distribucionMunicipio(modelo.lista, '04001').map((g) => [g.clave, g.n]));
  assert.equal(d['en-meta'] + d.atencion + d.rezago, 0);
  assert.equal(d['sin-lectura'] + d['a-estado'] + d.medido, modelo.lista.length);
  assert.equal(d['a-estado'], 1, 'solo el conteo (Ee07) se lee a nivel Estado, aunque no tenga mediciones');
});

test('lectura por municipio · distribucionDe y filtrarGrupo usan los grupos del Estado sin municipio y los del municipio con él', () => {
  const { modelo } = mundo();
  assert.deepEqual(distribucionDe(modelo.lista, '').map((g) => g.clave), distribucionPanel(modelo.lista).map((g) => g.clave));
  assert.deepEqual(distribucionDe(modelo.lista, '04001').map((g) => g.clave), GRUPOS_MUNICIPIO.map((g) => g.clave));
  const enMeta = filtrarGrupo(modelo.lista, 'en-meta', '04001');
  assert.ok(enMeta.length >= 1 && enMeta.every((l) => grupoMunicipio(l, '04001') === 'en-meta'));
  assert.equal(filtrarGrupo(modelo.lista, '', '04001').length, modelo.lista.length);
});

test('lectura por municipio · las cifras clave suman los indicadores y llevan su nota', () => {
  const { modelo } = mundo();
  const k = kpisDeMunicipio(modelo.lista, '04001');
  assert.equal(k.items.reduce((a, x) => a + x.n, 0) + distribucionMunicipio(modelo.lista, '04001').filter((g) => ['medido', 'a-estado'].includes(g.clave)).reduce((a, g) => a + g.n, 0), modelo.lista.length);
  assert.deepEqual(k.items.map((x) => x.etiqueta), ['En meta', 'Atención', 'Rezago', 'Sin lectura aquí']);
  assert.match(k.nota, /nivel Estado/);
});

test('puente «Ver en el mapa» · el enlace se arma y se lee con la misma forma', async () => {
  const { enlace } = await import('../src/lib/rutas.js');
  assert.equal(enlace.seguimientoEnMapa('Ee02'), '/admin-visor?seguimiento=Ee02');
  assert.equal(enlace.seguimientoEnMapa('Ee02', '04003'), '/admin-visor?seguimiento=Ee02&municipio=04003');
  const params = new URLSearchParams(enlace.seguimientoEnMapa('Ee02', '04003').split('?')[1]);
  assert.deepEqual(leerAperturaSeguimiento(params), { indicador: 'Ee02', municipio: '04003' });
});

test('puente «Ver en el mapa» · lo que no tiene forma de indicador o de municipio se ignora', () => {
  const p = (q) => new URLSearchParams(q);
  assert.equal(leerAperturaSeguimiento(p('')), null);
  assert.equal(leerAperturaSeguimiento(p('seguimiento=')), null);
  assert.equal(leerAperturaSeguimiento(p('seguimiento=<img src=x onerror=alert(1)>')), null);
  assert.equal(leerAperturaSeguimiento(p('seguimiento=' + 'A'.repeat(40))), null);
  assert.deepEqual(leerAperturaSeguimiento(p('seguimiento=Ee02&municipio=abc')), { indicador: 'Ee02', municipio: '' });
  assert.deepEqual(leerAperturaSeguimiento(p('seguimiento=Ee02&municipio=04')), { indicador: 'Ee02', municipio: '' }, 'el Estado no es un municipio');
});

test('puente «Ver en el mapa» · solo se abre en indicadores y municipios que existen en el catálogo', () => {
  const { cat, modelo } = mundo();
  assert.deepEqual(inicialValido(cat, modelo, { indicador: 'Ee02', municipio: ID_MUN[2] }), { indicador: 'Ee02', municipio: ID_MUN[2] });
  assert.deepEqual(inicialValido(cat, modelo, { indicador: 'Ee02', municipio: '04999' }), { indicador: 'Ee02', municipio: '' });
  assert.deepEqual(inicialValido(cat, modelo, { indicador: 'Zz99', municipio: ID_MUN[2] }), {}, 'indicador inexistente: no se arrastra el municipio');
  assert.deepEqual(inicialValido(cat, modelo, null), {});
});
