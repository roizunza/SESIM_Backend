// Pruebas del estilo que elige el Capturista (punto 2): un solo color y por categorías, en el formato QGIS que dibuja el mapa.
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-c12-estilo-capturista.test.mjs
// (la bandera deja importar el resolutor del mapa, que está en TypeScript; en Node 23.6 o posterior ya no hace falta)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSymbolResolver, resolveSymbol, resolveLegend } from '../src/lib/qgisSymbology.ts';
import { construirSimbologia } from '../src/lib/sesim/simbologia.js';
import { estiloValido } from '../src/lib/sesim/estiloQgis.js';
import { PALETA_CATEGORICA } from '../src/lib/sesim/paletas.js';
import {
  TOPE_CATEGORIAS, SIN_CATEGORIA, GRIS_SIN_CATEGORIA, GENERADO_POR, PESOS_AUTO, valorCategoria, oscurecer, colorQgis, hexDeQgis,
  estiloColorUnico, estiloCategorias, esPorCategorias, coberturaCategorias, colorDeEstilo, coloresDeCategorias, pesosDeEstilo, conClasif, ordenarCategorias, derivarEstilo,
} from '../src/components/perfiles/capturista/estiloNuevo.js';

const GEOMS = ['Punto', 'Línea', 'Polígono'];
const KIND = { Punto: 'shapeMarker', Línea: 'line', Polígono: 'fill' };
const CODIGO = { Punto: 'point', Línea: 'line', Polígono: 'polygon' };
const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',')})`;
const cats = (n, base = 100) => Array.from({ length: n }, (_, i) => ({ valor: `V${String(i).padStart(2, '0')}`, n: base - i }));

test('constantes: tope 15 igual al de la migración 258, paleta de 12 colores', () => {
  assert.equal(TOPE_CATEGORIAS, 15);
  const sql = fs.readFileSync(new URL('../../db/migrations/258_c12_clasif_desde_columna.sql', import.meta.url), 'utf8');
  assert.equal(Number(sql.match(/tope_categorias\(\) returns integer\s+language sql immutable as \$\$ select (\d+) \$\$/)[1]), TOPE_CATEGORIAS);
  assert.equal(PALETA_CATEGORICA.length, 12);
  assert.equal(new Set(PALETA_CATEGORICA).size, 12);
  assert.equal(SIN_CATEGORIA, 'Sin categoría');
});

test('el mensaje de «Sin categoría» y el gris del servicio/base coinciden con los del front', () => {
  const py = fs.readFileSync(new URL('../../servicio-procesos/ingesta.py', import.meta.url), 'utf8');
  assert.ok(py.includes(`SIN_CATEGORIA = "${SIN_CATEGORIA}"`));
  const sql = fs.readFileSync(new URL('../../db/migrations/258_c12_clasif_desde_columna.sql', import.meta.url), 'utf8');
  assert.ok(sql.includes(`'${SIN_CATEGORIA}'`));
  assert.equal(GRIS_SIN_CATEGORIA, '#9CA3AF');
});

test('valorCategoria: mismo criterio que la base y el servicio', () => {
  assert.equal(valorCategoria(null), SIN_CATEGORIA);
  assert.equal(valorCategoria(undefined), SIN_CATEGORIA);
  assert.equal(valorCategoria(''), SIN_CATEGORIA);
  assert.equal(valorCategoria('  \t\r\n '), SIN_CATEGORIA);
  assert.equal(valorCategoria(' Alta '), 'Alta');
  assert.equal(valorCategoria('\tAlta\r\n'), 'Alta');
  assert.equal(valorCategoria('Alta '), 'Alta ');      // el espacio duro NO se recorta (igual que la base y el servicio)
  assert.equal(valorCategoria('Zona  norte'), 'Zona  norte');
  assert.equal(valorCategoria(7), '7');
  assert.equal(valorCategoria(0), '0');
  assert.equal(new Set(['Álamo', 'alamo', 'Alamo', 'ÁLAMO'].map(valorCategoria)).size, 4);
});

test('color: oscurecer al 60 %, formato QGIS y ida y vuelta', () => {
  assert.equal(oscurecer('#9F2241'), '#5F1427');
  assert.equal(oscurecer('#FFFFFF'), '#999999');
  assert.equal(colorQgis('#9F2241').split(',').slice(0, 4).join(','), '159,34,65,255');
  assert.equal(hexDeQgis(colorQgis('#235B4E')), '#235B4E');
  assert.equal(hexDeQgis('basura'), null);
  assert.match(colorQgis('#9F2241', 178), /^159,34,65,178,rgb:/);
});

test('un solo color: 12 colores × 3 geometrías = 36 estilos válidos que el resolutor dibuja con ese color', () => {
  let n = 0;
  for (const geom of GEOMS) {
    for (const color of PALETA_CATEGORICA) {
      const e = estiloColorUnico({ color, geom });
      assert.equal(estiloValido(e), true);
      assert.equal(e.tipo, 'singleSymbol');
      assert.equal(e.generado_por, GENERADO_POR);
      assert.equal(esPorCategorias(e), false);
      const s = resolveSymbol(e, {});
      assert.ok(s, `${geom} ${color}`);
      assert.equal(s.geometry, CODIGO[geom]);
      assert.equal(s.layers.length, 1);
      assert.equal(s.layers[0].kind, KIND[geom]);
      if (geom === 'Línea') {
        assert.equal(s.layers[0].stroke.color.css, rgb(color));
      } else {
        assert.equal(s.layers[0].color.css, rgb(color));
        assert.equal(s.layers[0].outline.color.css, rgb(oscurecer(color)));
      }
      assert.equal(colorDeEstilo(e), color);
      assert.deepEqual(JSON.parse(JSON.stringify(e)), e);          // serializable como JSON (va a core.capa.simbologia)
      n += 1;
    }
  }
  assert.equal(n, 36);
});

test('un solo color: tamaños automáticos (punto 3 mm, línea 0.8 mm, contorno 0.3 mm) y relleno de polígono con 70 %', () => {
  const MM = 96 / 25.4;
  const p = resolveSymbol(estiloColorUnico({ color: '#9F2241', geom: 'Punto' }), {}).layers[0];
  assert.ok(Math.abs(p.size - 3 * MM) < 1e-9);
  assert.equal(p.shape, 'circle');
  assert.ok(Math.abs(p.outline.width - 0.3 * MM) < 1e-9);
  const l = resolveSymbol(estiloColorUnico({ color: '#9F2241', geom: 'Línea' }), {}).layers[0];
  assert.ok(Math.abs(l.stroke.width - 0.8 * MM) < 1e-9);
  const g = resolveSymbol(estiloColorUnico({ color: '#9F2241', geom: 'Polígono' }), {}).layers[0];
  assert.ok(Math.abs(g.outline.width - 0.3 * MM) < 1e-9);
  assert.ok(Math.abs(g.color.alpha - PESOS_AUTO.Polígono.relleno / 255) < 1e-9);
  assert.throws(() => estiloColorUnico({ color: 'rojo', geom: 'Punto' }));
  assert.throws(() => estiloColorUnico({ color: '#9F2241', geom: 'Esfera' }));
});

test('por categorías: una regla por valor sobre «clasif», sin catch_all; el resolutor pinta cada valor con su color', () => {
  const lista = [{ valor: 'Pavimentado', n: 70 }, { valor: 'Revestido', n: 38 }, { valor: 'Terracería', n: 14 }, { valor: SIN_CATEGORIA, n: 6 }];
  for (const geom of GEOMS) {
    const e = estiloCategorias({ columna: 'ESTATUS', categorias: lista, geom });
    assert.equal(estiloValido(e), true);
    assert.equal(e.tipo, 'ruleRenderer');
    assert.equal(e.columna_origen, 'ESTATUS');
    assert.equal(e.generado_por, GENERADO_POR);
    assert.equal(e.cobertura_exacta, 1);
    assert.equal(esPorCategorias(e), true);
    assert.equal(e.reglas.length, 4);
    assert.ok(e.reglas.every((r) => r.campo === 'clasif' && r.catch_all === false && r.etiqueta === r.valor));
    const colores = Object.fromEntries(coloresDeCategorias(e).map((c) => [c.valor, c.hex]));
    assert.deepEqual(colores, { Pavimentado: PALETA_CATEGORICA[0], Revestido: PALETA_CATEGORICA[1], Terracería: PALETA_CATEGORICA[2], [SIN_CATEGORIA]: GRIS_SIN_CATEGORIA });
    const resolver = createSymbolResolver(e);
    for (const [valor, hex] of Object.entries(colores)) {
      const s = resolver({ clasif: valor, nombre: 'x' });
      assert.ok(s, valor);
      assert.equal(s.geometry, CODIGO[geom]);
      const capa = s.layers[0];
      assert.equal((geom === 'Línea' ? capa.stroke.color : capa.color).css, rgb(hex), `${geom} ${valor}`);
    }
    assert.equal(resolver({ clasif: 'Otro valor' }), null, 'sin regla «todos los demás»: un valor ajeno no se dibuja');
    assert.equal(resolver({ clasif: null }), null);
    const leyenda = resolveLegend(e);
    assert.deepEqual(leyenda.map((x) => x.label), ['Pavimentado', 'Revestido', 'Terracería', SIN_CATEGORIA]);
  }
});

test('verificación pedida: el resolutor dibuja un ruleRenderer CON «columna_origen» y «generado_por» igual que sin ellos', () => {
  const e = estiloCategorias({ columna: 'NIVEL', categorias: cats(5), geom: 'Punto' });
  const sin = { ...e }; delete sin.columna_origen; delete sin.generado_por;
  const a = createSymbolResolver(e); const b = createSymbolResolver(sin);
  for (const c of cats(5)) assert.deepEqual(a({ clasif: c.valor }), b({ clasif: c.valor }));
  assert.deepEqual(resolveLegend(e), resolveLegend(sin));
  assert.ok(e.columna_origen && e.generado_por);
});

test('la simbología del mapa usa el estilo tal cual (modo «qgis») con 1, 4, 12, 13 y 15 categorías', () => {
  const u = construirSimbologia({ titulo: 'T', clases: [] }, estiloColorUnico({ color: '#1F77B4', geom: 'Polígono' }), '#9F2241');
  assert.equal(u.modo, 'qgis');
  assert.equal(u.leyenda.length, 1);
  for (const k of [2, 4, 12, 13, 15]) {
    const e = estiloCategorias({ columna: 'C', categorias: cats(k), geom: 'Línea' });
    const clases = cats(k).map((c) => c.valor);
    const s = construirSimbologia({ titulo: 'T', clases }, e, '#9F2241');
    assert.equal(s.modo, 'qgis', `${k} categorías`);
    assert.equal(s.leyenda.length, k);
    for (const c of clases) assert.ok(s.simboloDe({ clasif: c }), `${k} · ${c}`);
  }
});

test('de 13 a 15 categorías los colores se repiten (la paleta tiene 12) y el 1.º se repite en el 13.º', () => {
  const e = estiloCategorias({ columna: 'C', categorias: cats(15), geom: 'Punto' });
  const col = coloresDeCategorias(e).map((c) => c.hex);
  assert.equal(col.length, 15);
  assert.equal(new Set(col).size, 12);
  assert.equal(col[12], col[0]); assert.equal(col[14], col[2]);
});

test('«Sin categoría» va en gris y no gasta un color de la paleta', () => {
  const lista = [{ valor: SIN_CATEGORIA, n: 90 }, { valor: 'A', n: 5 }, { valor: 'B', n: 3 }];
  const col = Object.fromEntries(coloresDeCategorias(estiloCategorias({ columna: 'C', categorias: lista, geom: 'Punto' })).map((c) => [c.valor, c.hex]));
  assert.equal(col[SIN_CATEGORIA], GRIS_SIN_CATEGORIA);
  assert.equal(col.A, PALETA_CATEGORICA[0]); assert.equal(col.B, PALETA_CATEGORICA[1]);
});

test('el orden es por frecuencia y, a igual cantidad, por nombre', () => {
  assert.deepEqual(ordenarCategorias([{ valor: 'b', n: 2 }, { valor: 'a', n: 2 }, { valor: 'c', n: 9 }]).map((c) => c.valor), ['c', 'a', 'b']);
});

test('candados del generador: 1 categoría, 16 categorías, repetidas y sin columna se rechazan', () => {
  assert.throws(() => estiloCategorias({ columna: 'C', categorias: cats(1), geom: 'Punto' }), /un solo valor/);
  assert.throws(() => estiloCategorias({ columna: 'C', categorias: cats(16), geom: 'Punto' }), /máximo es 15/);
  assert.doesNotThrow(() => estiloCategorias({ columna: 'C', categorias: cats(15), geom: 'Punto' }));
  assert.throws(() => estiloCategorias({ columna: 'C', categorias: [{ valor: 'A', n: 1 }, { valor: 'A', n: 2 }], geom: 'Punto' }), /repetidas/);
  assert.throws(() => estiloCategorias({ columna: '', categorias: cats(3), geom: 'Punto' }), /columna/);
});

test('cobertura exacta: cuenta los elementos con valor sin regla (la regla catch_all no cubre)', () => {
  const e = estiloCategorias({ columna: 'C', categorias: [{ valor: 'A', n: 5 }, { valor: 'B', n: 5 }], geom: 'Punto' });
  assert.deepEqual(coberturaCategorias(e, [{ valor: 'A', n: 6 }, { valor: 'B', n: 3 }]), { total: 9, cubiertos: 9, fraccion: 1, sinRegla: [] });
  const c = coberturaCategorias(e, [{ valor: 'A', n: 6 }, { valor: 'Z', n: 3 }, { valor: SIN_CATEGORIA, n: 1 }]);
  assert.equal(c.total, 10); assert.equal(c.cubiertos, 6); assert.equal(c.fraccion, 0.6); assert.deepEqual(c.sinRegla, [SIN_CATEGORIA, 'Z'].sort());
  const conCatchAll = { ...e, reglas: [...e.reglas, { etiqueta: 'Otros', catch_all: true, simbolo: e.reglas[0].simbolo }] };
  assert.deepEqual(coberturaCategorias(conCatchAll, [{ valor: 'Z', n: 1 }]).sinRegla, ['Z']);
  assert.equal(coberturaCategorias(e, []).fraccion, 0);
});

test('esPorCategorias: igual criterio que el servicio', () => {
  assert.equal(esPorCategorias({ tipo: 'singleSymbol' }), false);
  assert.equal(esPorCategorias({ tipo: 'ruleRenderer', reglas: [{ campo: 'otro', valor: 'a' }] }), false);
  assert.equal(esPorCategorias({ tipo: 'ruleRenderer' }), false);
  for (const x of [{}, null, undefined, [], 'x']) assert.equal(esPorCategorias(x), false);
});

test('vista previa: conClasif pone el valor de la columna en cada elemento sin tocar el original', () => {
  const g = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: null }, { type: 'Feature', properties: { x: 1 }, geometry: null }] };
  const r = conClasif(g, ['A', SIN_CATEGORIA]);
  assert.deepEqual(r.features.map((f) => f.properties), [{ clasif: 'A' }, { x: 1, clasif: SIN_CATEGORIA }]);
  assert.deepEqual(g.features[0].properties, {});
  assert.equal(conClasif(null, []), null);
});

// ---- contra los 88 estilos reales cargados en la base ----
const D = JSON.parse(fs.readFileSync(new URL('../../db/cargador/datos/simbologia_2026-12-07.json', import.meta.url), 'utf8'));
const familiaDe = (e) => ({ 0: 'Punto', 1: 'Línea', 2: 'Polígono' }[(e.tipo === 'ruleRenderer' ? e.reglas[0].simbolo : e.simbolo_unico).tipo_geometria]);

test('los 88 estilos cargados: 38 ruleRenderer por «clasif» son «por categorías» y los 50 singleSymbol no', () => {
  const ids = Object.keys(D);
  assert.equal(ids.length, 88);
  assert.equal(ids.filter((k) => esPorCategorias(D[k])).length, 38);
  assert.equal(ids.filter((k) => D[k].tipo === 'singleSymbol' && !esPorCategorias(D[k])).length, 50);
});

test('heredar el grosor de la capa vigente: se lee de los 88 estilos reales o se cae a los automáticos, y el resultado siempre se dibuja', () => {
  let leidos = 0; let sinLeer = 0;
  for (const [id, e] of Object.entries(D)) {
    const geom = familiaDe(e);
    assert.ok(GEOMS.includes(geom), id);
    const pesos = pesosDeEstilo(e, geom);
    if (pesos) leidos += 1; else sinLeer += 1;
    const nuevo = estiloColorUnico({ color: '#235B4E', geom, pesos });
    const s = resolveSymbol(nuevo, {});
    assert.ok(s, id);
    assert.equal(s.geometry, CODIGO[geom], id);
    if (pesos) for (const v of Object.values(pesos)) assert.ok(Number.isFinite(v) && v >= 0, `${id} ${JSON.stringify(pesos)}`);
  }
  assert.equal(leidos + sinLeer, 88);
  console.log(`  pesos leídos de la capa vigente: ${leidos} de 88; sin poder leerse (valores automáticos): ${sinLeer}`);
  assert.ok(leidos > 0);
});

test('pesosDeEstilo: unidades, geometría distinta y estilos ilegibles', () => {
  const pt = estiloColorUnico({ color: '#9F2241', geom: 'Punto', pesos: { tamano: 5, contorno: 0.6 } });
  assert.deepEqual(pesosDeEstilo(pt, 'Punto'), { tamano: 5, contorno: 0.6 });
  assert.equal(pesosDeEstilo(pt, 'Línea'), null, 'la geometría de la capa no coincide con la del estilo');
  const enPuntos = JSON.parse(JSON.stringify(pt));
  Object.assign(enPuntos.simbolo_unico.capas_simbolo[0].props, { size: '10', size_unit: 'Point', outline_width: '1', outline_width_unit: 'Point' });
  assert.deepEqual(pesosDeEstilo(enPuntos, 'Punto'), { tamano: 3.528, contorno: 0.353 });
  const raro = JSON.parse(JSON.stringify(pt)); raro.simbolo_unico.capas_simbolo[0].props.size_unit = 'MapUnit';
  assert.equal(pesosDeEstilo(raro, 'Punto'), null);
  for (const x of [null, {}, { tipo: 'singleSymbol' }, { tipo: 'ruleRenderer', reglas: [] }]) assert.equal(pesosDeEstilo(x, 'Punto'), null);
  const heredado = estiloColorUnico({ color: '#1F77B4', geom: 'Punto', pesos: pesosDeEstilo(pt, 'Punto') });
  assert.equal(heredado.simbolo_unico.capas_simbolo[0].props.size, '5');
});

test('cambiar de categorías a un color único y al revés conserva el grosor heredado', () => {
  const cat = estiloCategorias({ columna: 'C', categorias: cats(3), geom: 'Línea', pesos: { ancho: 1.6 } });
  const pesos = pesosDeEstilo(cat, 'Línea');
  assert.deepEqual(pesos, { ancho: 1.6 });
  const uno = estiloColorUnico({ color: '#6F4E9C', geom: 'Línea', pesos });
  assert.equal(uno.simbolo_unico.capas_simbolo[0].props.line_width, '1.6');
});

// ---- derivarEstilo: lo que elige la persona en el paso «Estilo» ----
const col = (valores) => ({ elegible: true, motivo: '', nValores: valores.length, categorias: valores.map(([valor, n]) => ({ valor, n })) });
const COLUMNAS = {
  tipo: col([['Alta', 50], ['Media', 30], ['Baja', 20]]),
  zona: col([['Norte', 60], ['Sur', 40]]),
  nombre: { elegible: false, motivo: '41 valores distintos · el máximo es 15', nValores: 41, categorias: [] },
};
const vigenteCat = estiloCategorias({ columna: 'tipo', categorias: [{ valor: 'Alta', n: 1 }, { valor: 'Media', n: 1 }, { valor: 'Baja', n: 1 }], geom: 'Polígono', pesos: { contorno: 0.5 } });

test('derivarEstilo · capa nueva: un solo color (por defecto el primero de la paleta) y sin columna', () => {
  for (const geom of GEOMS) {
    const r = derivarEstilo({ geom, categorias: COLUMNAS, sel: { tipo: 'color' } });
    assert.equal(r.accion, 'cambiar'); assert.equal(r.enviaEstilo, true); assert.equal(r.columnaClasif, null); assert.equal(r.falta, null);
    assert.equal(r.estilo.tipo, 'singleSymbol'); assert.equal(colorDeEstilo(r.estilo), PALETA_CATEGORICA[0]);
  }
  const r = derivarEstilo({ geom: 'Línea', categorias: COLUMNAS, sel: { tipo: 'color', color: '#235B4E' } });
  assert.equal(colorDeEstilo(r.estilo), '#235B4E');
  // un color que no es #RRGGBB no se inventa: vale el primero de la paleta
  assert.equal(colorDeEstilo(derivarEstilo({ geom: 'Línea', sel: { tipo: 'color', color: 'rojo' } }).estilo), PALETA_CATEGORICA[0]);
});

test('derivarEstilo · capa nueva: por categorías pide columna y solo acepta columnas elegibles', () => {
  const sinCol = derivarEstilo({ geom: 'Punto', categorias: COLUMNAS, sel: { tipo: 'categorias' } });
  assert.equal(sinCol.estilo, null); assert.match(sinCol.falta, /Elige la columna/); assert.equal(sinCol.columnaClasif, null);
  const mala = derivarEstilo({ geom: 'Punto', categorias: COLUMNAS, sel: { tipo: 'categorias', columna: 'nombre' } });
  assert.equal(mala.estilo, null); assert.match(mala.falta, /41 valores distintos/); assert.equal(mala.columnaClasif, null);
  const inexistente = derivarEstilo({ geom: 'Punto', categorias: COLUMNAS, sel: { tipo: 'categorias', columna: 'zzz' } });
  assert.match(inexistente.falta, /no está en el archivo/);
  const ok = derivarEstilo({ geom: 'Punto', categorias: COLUMNAS, sel: { tipo: 'categorias', columna: 'tipo' } });
  assert.equal(ok.falta, null); assert.equal(ok.columnaClasif, 'tipo'); assert.equal(ok.enviaEstilo, true);
  assert.equal(ok.estilo.columna_origen, 'tipo'); assert.equal(ok.estilo.generado_por, GENERADO_POR);
  assert.deepEqual(ok.estilo.reglas.map((x) => x.valor), ['Alta', 'Media', 'Baja']);
});

test('derivarEstilo · capa nueva nunca ofrece «conservar», aunque se pida', () => {
  const r = derivarEstilo({ actualizar: false, estiloBase: vigenteCat, geom: 'Polígono', categorias: COLUMNAS, sel: { accion: 'conservar', tipo: 'color' } });
  assert.equal(r.puedeConservar, false); assert.equal(r.accion, 'cambiar'); assert.equal(r.enviaEstilo, true);
});

test('derivarEstilo · actualizar con estilo de un solo color: conservar no pide columna ni envía estilo', () => {
  const unico = estiloColorUnico({ color: '#235B4E', geom: 'Línea' });
  const r = derivarEstilo({ actualizar: true, estiloBase: unico, geom: 'Línea', categorias: COLUMNAS, sel: { accion: 'conservar' } });
  assert.equal(r.accion, 'conservar'); assert.equal(r.enviaEstilo, false); assert.equal(r.columnaClasif, null); assert.equal(r.falta, null);
  assert.equal(r.estilo, unico); assert.equal(r.vigenteCat, false);
});

test('derivarEstilo · actualizar sin estilo en la base: solo se puede cambiar', () => {
  for (const base of [null, {}, { tipo: '' }, { tipo: 5 }]) {
    const r = derivarEstilo({ actualizar: true, estiloBase: base, geom: 'Punto', categorias: COLUMNAS, sel: { accion: 'conservar', tipo: 'color' } });
    assert.equal(r.puedeConservar, false); assert.equal(r.accion, 'cambiar'); assert.equal(r.enviaEstilo, true); assert.equal(r.pesos, null);
  }
});

test('derivarEstilo · conservar un estilo por categorías: exige columna con cobertura del 100 % (candados b y b2)', () => {
  // la columna sugerida es la columna_origen del estilo
  const sug = derivarEstilo({ actualizar: true, estiloBase: vigenteCat, geom: 'Polígono', categorias: COLUMNAS, sel: { accion: 'conservar' } });
  assert.equal(sug.vigenteCat, true); assert.equal(sug.columnaUsada, 'tipo'); assert.equal(sug.columnaClasif, 'tipo'); assert.equal(sug.falta, null);
  assert.equal(sug.enviaEstilo, false); assert.equal(sug.cobertura.cubiertos, 100); assert.equal(sug.cobertura.total, 100);
  // otra columna que no tiene los mismos valores: sin cobertura → falta y no se manda columna
  const otra = derivarEstilo({ actualizar: true, estiloBase: vigenteCat, geom: 'Polígono', categorias: COLUMNAS, sel: { accion: 'conservar', columna: 'zona' } });
  assert.match(otra.falta, /No se puede conservar el estilo con la columna «zona»: «Norte», «Sur» no tienen color/);
  assert.equal(otra.columnaClasif, null); assert.equal(otra.cobertura.cubiertos, 0);
  // el archivo trae un valor nuevo (Crítica) que el estilo no conoce: cobertura < 100 %
  const nuevo = { ...COLUMNAS, tipo: col([['Alta', 50], ['Media', 30], ['Baja', 15], ['Crítica', 5]]) };
  const parcial = derivarEstilo({ actualizar: true, estiloBase: vigenteCat, geom: 'Polígono', categorias: nuevo, sel: { accion: 'conservar' } });
  assert.match(parcial.falta, /«Crítica» no tiene color/); assert.equal(parcial.columnaClasif, null); assert.equal(parcial.cobertura.cubiertos, 95);
  // columna que no sirve, o que no existe en el archivo
  const nosirve = derivarEstilo({ actualizar: true, estiloBase: vigenteCat, geom: 'Polígono', categorias: COLUMNAS, sel: { accion: 'conservar', columna: 'nombre' } });
  assert.match(nosirve.falta, /^El estilo actual pinta por categorías: la columna «nombre» no sirve/);
  const sinColumna = derivarEstilo({ actualizar: true, estiloBase: vigenteCat, geom: 'Polígono', categorias: { zona: COLUMNAS.zona }, sel: { accion: 'conservar' } });
  assert.match(sinColumna.falta, /elige la columna/i); assert.equal(sinColumna.columnaClasif, null);
});

test('derivarEstilo · «Sin categoría» y más de cinco valores sin color se listan sin desbordar el mensaje', () => {
  const muchos = col(Array.from({ length: 8 }, (_, i) => [`X${i}`, 10 - i]));
  const r = derivarEstilo({ actualizar: true, estiloBase: vigenteCat, geom: 'Polígono', categorias: { c: muchos }, sel: { accion: 'conservar', columna: 'c' } });
  assert.match(r.falta, /«X0», «X1», «X2», «X3», «X4» y 3 más no tienen color/);
  const sc = col([['Alta', 5], [SIN_CATEGORIA, 5]]);
  const r2 = derivarEstilo({ actualizar: true, estiloBase: vigenteCat, geom: 'Polígono', categorias: { tipo: sc }, sel: { accion: 'conservar' } });
  assert.match(r2.falta, /«Sin categoría» no tiene color/);
});

test('derivarEstilo · cambiar en una actualización hereda grosor y tamaño de la capa vigente', () => {
  const r = derivarEstilo({ actualizar: true, estiloBase: vigenteCat, geom: 'Polígono', categorias: COLUMNAS, sel: { accion: 'cambiar', tipo: 'color', color: '#235B4E' } });
  assert.deepEqual(r.pesos, { contorno: 0.5 });
  assert.equal(r.estilo.simbolo_unico.capas_simbolo[0].props.outline_width, '0.5');
  assert.equal(r.enviaEstilo, true); assert.equal(r.columnaClasif, null);
  const pt = estiloColorUnico({ color: '#235B4E', geom: 'Punto', pesos: { tamano: 5, contorno: 0.6 } });
  const r2 = derivarEstilo({ actualizar: true, estiloBase: pt, geom: 'Punto', categorias: COLUMNAS, sel: { accion: 'cambiar', tipo: 'categorias', columna: 'zona' } });
  assert.equal(r2.estilo.reglas[0].simbolo.capas_simbolo[0].props.size, '5');
  // un estilo de otra geometría no se hereda
  const r3 = derivarEstilo({ actualizar: true, estiloBase: pt, geom: 'Línea', categorias: COLUMNAS, sel: { accion: 'cambiar', tipo: 'color' } });
  assert.equal(r3.pesos, null); assert.equal(r3.estilo.simbolo_unico.capas_simbolo[0].props.line_width, String(PESOS_AUTO.Línea.ancho));
});

test('derivarEstilo · lo que se arma lo dibuja el resolutor real (ruleRenderer con columna_origen y generado_por)', () => {
  const ok = derivarEstilo({ geom: 'Polígono', categorias: COLUMNAS, sel: { tipo: 'categorias', columna: 'tipo' } });
  const simb = construirSimbologia({ titulo: 'En edición', clases: [] }, ok.estilo, '#9F2241');
  assert.equal(simb.modo, 'qgis');
  const alta = simb.simboloDe({ clasif: 'Alta' }); const baja = simb.simboloDe({ clasif: 'Baja' });
  assert.ok(alta && baja); assert.notDeepEqual(alta, baja);
  assert.equal(simb.simboloDe({ clasif: 'Otra' }), null);
  assert.equal(simb.leyenda.length, 3);
  const fc = conClasif({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { a: 1 }, geometry: null }, { type: 'Feature', properties: {}, geometry: null }] }, ['Alta', undefined]);
  assert.deepEqual(fc.features.map((f) => f.properties.clasif), ['Alta', SIN_CATEGORIA]);
  assert.ok(simb.simboloDe(fc.features[0].properties));
});
