// Pruebas de la unidad «Estado de Campeche» (04). Ejecutar: node --test scripts/pruebas-c12-unidad-estado.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { ID_UNIDAD_ESTADO, esUnidadEstado, esIndicadorEstatal, idUnidadDeCaptura, motivoUnidadInvalida, municipioDeUnidad } from '../src/lib/sesim/unidadEstatal.js';
import { nombreUnidad } from '../src/components/perfiles/comun/formato.js';
import { filasTabla } from '../src/lib/sesim/tablero.js';

const ESTADO = { id: '04', nivel: 'estado', nom_mun: 'Estado de Campeche', nom_loc: 'Estado de Campeche', id_padre: null };
const MUN = { id: '04002', nivel: 'municipio', nom_mun: 'Campeche', nom_loc: 'Campeche', id_padre: '04' };
const LOC = { id: '040020001', nivel: 'localidad', nom_mun: 'Campeche', nom_loc: 'San Francisco', id_padre: '04002' };
const unidades = new Map([ESTADO, MUN, LOC].map((u) => [u.id, u]));
const estatal = { id: 'E1', nivel_estatal: true };
const municipal = { id: 'M1', nivel_estatal: false };
const sinCampo = { id: 'M2' };

test('esUnidadEstado / esIndicadorEstatal', () => {
  assert.equal(ID_UNIDAD_ESTADO, '04');
  assert.equal(esUnidadEstado('04'), true);
  assert.equal(esUnidadEstado('04002'), false);
  assert.equal(esUnidadEstado(null), false);
  assert.equal(esIndicadorEstatal(estatal), true);
  assert.equal(esIndicadorEstatal(municipal), false);
  assert.equal(esIndicadorEstatal(sinCampo), false);
  assert.equal(esIndicadorEstatal(undefined), false);
});

test('idUnidadDeCaptura', () => {
  assert.equal(idUnidadDeCaptura({ indicador: estatal, idMunicipio: '04002', idLocalidad: '040020001' }), '04');
  assert.equal(idUnidadDeCaptura({ indicador: municipal, idMunicipio: '04002', idLocalidad: '' }), '04002');
  assert.equal(idUnidadDeCaptura({ indicador: municipal, idMunicipio: '04002', idLocalidad: '040020001' }), '040020001');
  assert.equal(idUnidadDeCaptura({ indicador: municipal, idMunicipio: '', idLocalidad: '' }), '');
});

test('motivoUnidadInvalida', () => {
  assert.equal(motivoUnidadInvalida(estatal, '04'), null);
  assert.match(motivoUnidadInvalida(estatal, '04002'), /nivel estatal/);
  assert.match(motivoUnidadInvalida(municipal, '04'), /no es de nivel estatal/);
  assert.equal(motivoUnidadInvalida(municipal, '04002'), null);
  assert.equal(motivoUnidadInvalida(municipal, '040020001'), null);
  assert.equal(motivoUnidadInvalida(estatal, ''), null);
  assert.equal(motivoUnidadInvalida(null, '04'), null);
});

test('municipioDeUnidad', () => {
  assert.equal(municipioDeUnidad(ESTADO), null);
  assert.equal(municipioDeUnidad(MUN), '04002');
  assert.equal(municipioDeUnidad(LOC), '04002');
  assert.equal(municipioDeUnidad(undefined), null);
  assert.equal(municipioDeUnidad(null), null);
});

test('nombreUnidad', () => {
  assert.equal(nombreUnidad(unidades, '04'), 'Estado de Campeche');
  assert.equal(nombreUnidad(unidades, '04002'), 'Campeche');
  assert.equal(nombreUnidad(unidades, '040020001'), 'San Francisco, Campeche');
  assert.equal(nombreUnidad(unidades, '99'), '99');
  assert.equal(nombreUnidad(unidades, undefined), '—');
});

test('filasTabla: la unidad 04 no pone «localidad»', () => {
  const periodo = { etiqueta: '2026', fecha_inicio: '2026-01-01', fecha_fin: '2026-12-31', anio: 2026 };
  const cat = { indicadorPorId: new Map([['E1', { nombre: 'Ind E', nivel_estatal: true }]]), unidades, umbrales: [] };
  const mediciones = [
    { id: 1, id_indicador: 'E1', id_unidad: '04', id_municipio: '04', periodo, valor: 5 },
    { id: 2, id_indicador: 'E1', id_unidad: '04002', id_municipio: '04002', periodo, valor: 6 },
    { id: 3, id_indicador: 'E1', id_unidad: '040020001', id_municipio: '04002', periodo, valor: 7 },
  ];
  const filas = filasTabla(cat, mediciones);
  const por = Object.fromEntries(filas.map((f) => [f.id_unidad, f]));
  assert.equal(por['04'].localidad, '');
  assert.equal(por['04'].municipio, 'Estado de Campeche');
  assert.equal(por['04002'].localidad, '');
  assert.equal(por['040020001'].localidad, 'San Francisco');
  assert.equal(filas.length, 3);
});
