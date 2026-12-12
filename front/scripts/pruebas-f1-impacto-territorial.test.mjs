// Pruebas del bloque F1 (Inicio › «Impacto esperado» sin medicion_publica; decisión N3).
// Ejecutar: node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-f1-impacto-territorial.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { impactoTerritorial } from '../src/lib/sesim/impactoTerritorial.js';

// Catálogo y territorio mínimos. NO lleva medicion_publica: es lo que ve el público tras la migración 261.
const datos = () => ({
  unidad_territorial: [
    { id: '04', nivel: 'estado', nom_ent: 'Campeche', pob_tot: 999999 },
    { id: '04001', nivel: 'municipio', nom_mun: 'Calkiní', pob_tot: 50000 },
    { id: '04002', nivel: 'municipio', nom_mun: 'Campeche', pob_tot: 300000 },
    { id: '04003', nivel: 'municipio', nom_mun: 'Carmen', pob_tot: 250000 },
    { id: '0400100001', nivel: 'localidad', pob_tot: 777 },
  ],
  v_capa_por_municipio: [
    { id_capa: 'A', id_unidad: '04001' }, { id_capa: 'A', id_unidad: '04002' },
    { id_capa: 'B', id_unidad: '04002' }, { id_capa: 'C', id_unidad: '04003' },
    { id_capa: 'D', id_unidad: null },
  ],
  capa_indicador: [
    { id_capa: 'A', id_indicador: 'I1' }, { id_capa: 'A', id_indicador: 'I2' },
    { id_capa: 'B', id_indicador: 'I2' }, { id_capa: 'C', id_indicador: 'I3' },
    { id_capa: 'D', id_indicador: 'I4' }, { id_capa: 'A', id_indicador: 'I5' }, { id_capa: 'B', id_indicador: 'I6' },
  ],
  indicador: [
    { id: 'I1', estatus_aprobado: true, activo: true }, { id: 'I2', estatus_aprobado: true, activo: true },
    { id: 'I3', estatus_aprobado: true, activo: true }, { id: 'I4', estatus_aprobado: true, activo: true },
    { id: 'I5', estatus_aprobado: false, activo: true },   // sin aprobar pero activo: cuenta (E-6)
    { id: 'I6', estatus_aprobado: true, activo: false },   // de baja: no cuenta
  ],
  instrumento_normativo: [
    { id: 'N1', escala: 'E', publicable: true }, { id: 'N2', escala: 'M', id_unidad: '04001', publicable: true },
    { id: 'N3', escala: 'M', id_unidad: '04002', publicable: true }, { id: 'N4', escala: 'E', publicable: false },
  ],
});

test('todo el estado: cifras de catálogo y territorio, sin mediciones', () => {
  const r = impactoTerritorial(datos(), '');
  assert.equal(r.poblacion, 600000);          // solo municipios (la fila de estado y la de localidad no suman)
  assert.equal(r.capas, 3);                   // A, B, C; D no tiene municipio
  assert.equal(r.indicadores, 4);             // I1, I2, I3 e I5 (sin aprobar, pero activo: E-6); I4 solo está en capa sin municipio; I6 está de baja
  assert.equal(r.instrumentos, 3);            // N1, N2, N3 (N4 no es publicable)
  assert.deepEqual(r.locales.map((d) => d.id), ['N2', 'N3']);
  assert.equal('mediciones' in r, false);
});

test('un municipio: solo sus capas, sus indicadores y sus instrumentos municipales', () => {
  const r = impactoTerritorial(datos(), '04001');
  assert.equal(r.poblacion, 50000);
  assert.equal(r.capas, 1);                   // A
  assert.equal(r.indicadores, 3);             // I1, I2 e I5 (A tiene I1, I2, I5)
  assert.equal(r.instrumentos, 2);            // N1 (estatal) + N2 (de ese municipio)
  assert.deepEqual(r.locales.map((d) => d.id), ['N2']);
  const c = impactoTerritorial(datos(), '04003');
  assert.deepEqual([c.poblacion, c.capas, c.indicadores, c.instrumentos, c.locales.length], [250000, 1, 1, 1, 0]);
});

test('catálogo vacío o sin vínculos: ceros, sin error', () => {
  const vacio = { unidad_territorial: [], v_capa_por_municipio: [], capa_indicador: [], indicador: [], instrumento_normativo: [] };
  assert.deepEqual(impactoTerritorial(vacio, ''), { poblacion: 0, capas: 0, indicadores: 0, instrumentos: 0, locales: [] });
  const sinVinculos = { ...datos(), capa_indicador: [] };
  assert.equal(impactoTerritorial(sinVinculos, '').indicadores, 0);
});

test('E-6: la aprobación de la ficha no filtra; un indicador de baja sí deja de contar', () => {
  const d = datos();
  assert.equal(impactoTerritorial(d, '').indicadores, 4);   // incluye I5, sin aprobar
  d.indicador = d.indicador.map((i) => (i.id === 'I1' ? { ...i, activo: false } : i));
  assert.equal(impactoTerritorial(d, '').indicadores, 3);
});

test('el módulo no lee medicion_publica aunque llegue en los datos', () => {
  const d = { ...datos(), medicion_publica: [{ id_indicador: 'I1', id_unidad: '04001' }] };
  assert.deepEqual(impactoTerritorial(d, ''), impactoTerritorial(datos(), ''));
});

test('N3 / 261: lo que el público lee en el Inicio y la Infografía no menciona medicion_publica ni umbral_publico', () => {
  const fuentes = [
    'src/components/inicio/ImpactoEsperado.jsx',
    'src/components/geovisor/Infografia.jsx',
    'src/lib/sesim/impactoTerritorial.js',
  ];
  for (const f of fuentes) {
    const texto = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');   // sin comentarios: pueden explicar la decisión
    assert.doesNotMatch(texto, /medicion_publica|umbral_publico/, f);
  }
});
