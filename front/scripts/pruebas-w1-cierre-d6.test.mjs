// Cierre del front, bloque D6 (23-dic-2026): 404 y redirecciones, ErrorBoundary, «Regresar al mapa» en Seguimiento,
// «Aprobadas» del Capturista, «Retomar y corregir» que abre la edición, vocabulario «Devoluciones», «Devolver con nota»
// oculto hasta la migración 263 y Trazabilidad abierta al Administrador (con acceso directo en el riel).
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-w1-cierre-d6.test.mjs
// Las rutas se arman con fileURLToPath y se normalizan a «/», y el texto se lee sin CR, para que pasen igual en Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { idsDeMisCapas, capasAprobadasMias, ESTATUS_APROBADA } from '../src/components/perfiles/capturista/reglasAprobadas.js';
import { accionesFicha } from '../src/components/perfiles/administradora/reglasFichaIndicador.js';
import { ROTULO_ESTADO, ESTADO_UI } from '../src/lib/sesim/datosMedicion.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const norm = (p) => p.replace(/\\/g, '/');
const leer = (rel) => readFileSync(join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');
const archivos = (dir = SRC, acc = []) => {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) archivos(p, acc);
    else if (/\.(jsx?|tsx?)$/.test(n)) acc.push(norm(p));
  }
  return acc;
};

/* ---------- G1 · 404 y redirecciones ---------- */
test('G1: ruta desconocida muestra la página 404 y, dentro de /seguimiento, redirige al módulo', () => {
  const app = leer('App.jsx');
  assert.match(app, /<Route path="\*" element=\{<PaginaNoEncontrada \/>\} \/>/, 'falta el comodín 404');
  // Comodín dentro de /seguimiento (a Indicadores) y dentro de /seguimiento/tablero (al Tablero).
  assert.match(app, /<Route path="\*" element=\{<Redirigir a=\{RUTAS\.indicadores\} \/>\} \/>/);
  assert.match(app, /<Route path="\*" element=\{<Redirigir a=\{RUTAS\.tablero\} \/>\} \/>/);
  const pagina = leer('components/plataforma/PaginaNoEncontrada.jsx');
  assert.match(pagina, /No encontramos esa página/);
  assert.match(pagina, /to=\{RUTAS\.inicio\}/);
  assert.match(pagina, /Ir al inicio/);
});

test('G1: el 404 queda dentro de la plataforma (cabecera y pie), no como ruta suelta', () => {
  const app = leer('App.jsx');
  const i404 = app.indexOf('<PaginaNoEncontrada />');
  const iPlataforma = app.indexOf('<Route path="/" element={<Plataforma />}>');
  const iCierre = app.indexOf('</Route>', i404);
  assert.ok(iPlataforma >= 0 && i404 > iPlataforma && iCierre > i404, 'el comodín 404 debe ir dentro de la ruta «/» de Plataforma');
  // Entre el 404 y el cierre de Plataforma no hay otra ruta con elemento propio.
  assert.equal(app.slice(i404, iCierre).includes('<Route path="/'), false);
});

/* ---------- G2 · ErrorBoundary global ---------- */
test('G2: ErrorBoundary global con «Algo salió mal · Reintentar · Ir al inicio»', () => {
  const eb = leer('components/plataforma/ErrorBoundary.jsx');
  assert.match(eb, /static getDerivedStateFromError/);
  assert.match(eb, /componentDidCatch/);
  assert.match(eb, /Algo salió mal/);
  assert.match(eb, /Reintentar/);
  assert.match(eb, /Ir al inicio/);
  assert.match(eb, /role="alert"/);
  assert.match(eb, /window\.location\.reload\(\)/, 'si falló la descarga de un módulo, Reintentar debe recargar (React recuerda el fallo del módulo diferido)');
  assert.doesNotMatch(eb, /fetch\(|XMLHttpRequest|sendBeacon/, 'el aviso no debe enviar nada a ningún servidor');
  const main = leer('main.jsx');
  assert.match(main, /import ErrorBoundary from '\.\/components\/plataforma\/ErrorBoundary\.jsx'/);
  // Envuelve a todo el enrutador (por fuera de BrowserRouter).
  assert.ok(main.indexOf('<ErrorBoundary>') < main.indexOf('<BrowserRouter>'));
  assert.ok(main.indexOf('</BrowserRouter>') < main.indexOf('</ErrorBoundary>'));
});

/* ---------- G3 · Regresar al mapa ---------- */
test('G3: Seguimiento tiene «← Regresar al mapa» hacia el mapa institucional', () => {
  const seg = leer('pages/Seguimiento.jsx');
  assert.match(seg, /to=\{RUTAS\.mapaInstitucional\}[^>]*>[\s\S]*?Regresar al mapa/);
  const rutas = leer('lib/rutas.js');
  assert.match(rutas, /mapaInstitucional: '\/admin-visor'/);
});

/* ---------- C1 · Mi mesa → Aprobadas ---------- */
test('C1: «Aprobadas» = mis capas (por mi bitácora) que hoy están validadas o publicadas', () => {
  assert.deepEqual([...ESTATUS_APROBADA], ['vigente_admin', 'vigente_publico']);
  const capas = [
    { id: 'Lim02', estatus: 'vigente_publico', titulo: 'Municipios' },
    { id: 'Loc01', estatus: 'vigente_admin', titulo: 'Localidades' },
    { id: 'Nat01', estatus: 'vigente_publico', titulo: 'Ajena a mí' },
    { id: 'DTp01', estatus: 'revision', titulo: 'En revisión' },
    { id: 'Inf03', estatus: 'borrador', titulo: 'Borrador' },
  ];
  const bitacora = [
    { recurso_id: 'Lim02', tabla: 'capa', operacion: 'nuevo' },
    { recurso_id: 'Lim02', tabla: 'capa', operacion: 'publicacion' },
    { recurso_id: 'Loc01', tabla: 'capa', operacion: 'aprobacion' },
    { recurso_id: 'DTp01', tabla: 'capa', operacion: 'envio' },
    { recurso_id: 'Inf03', tabla: 'capa', operacion: 'nuevo' },
    { recurso_id: 'INS-01', tabla: 'instrumento_origen', operacion: 'nuevo' },
    { recurso_id: null, tabla: 'capa', operacion: 'nuevo' },
  ];
  assert.deepEqual([...idsDeMisCapas(bitacora)].sort(), ['DTp01', 'Inf03', 'Lim02', 'Loc01']);
  const r = capasAprobadasMias(capas, bitacora);
  assert.deepEqual(r.map((c) => c.id), ['Lim02', 'Loc01'], 'solo las mías y solo validadas/publicadas; no la ajena ni las que siguen en proceso');
  assert.deepEqual(capasAprobadasMias(capas, []), [], 'sin bitácora no se inventa nada');
  assert.deepEqual(capasAprobadasMias(null, null), []);
});

test('C1: el layout lee la bitácora operativa y la barra llena «Aprobadas» con esas capas', () => {
  const lay = leer('components/perfiles/capturista/CapturistaLayout.jsx');
  assert.match(lay, /bitacora_operativa/);
  assert.match(lay, /capasAprobadasMias\(capasTodas, bitacoraMia\.filas\)/);
  assert.match(lay, /capasAprobadas=\{capasAprobadas\}/);
  const bar = leer('components/perfiles/capturista/CapturistaSidebar.jsx');
  assert.match(bar, /capasAprobadas\.forEach/);
  assert.match(bar, /L\.aprobada\.push/);
});

/* ---------- C2 · Retomar y corregir ---------- */
test('C2: «Retomar y corregir» abre directo la edición de la capa devuelta', () => {
  const rc = leer('components/perfiles/capturista/RechazosCaptura.jsx');
  assert.match(rc, /onClick=\{\(\) => retomar\(f\)\}[^>]*>[\s\S]*?Retomar y corregir/);
  assert.match(rc, /await decidirRechazo\(f\.id_dictamen, 'retomar'\)/);
  assert.match(rc, /if \(f\.objeto_tipo === 'capa'\) onCorregir\?\.\(f\.objeto_id\)/);
  assert.match(rc, /Abrir para corregir/, 'una capa ya retomada también se puede reabrir para corregir');
  const lay = leer('components/perfiles/capturista/CapturistaLayout.jsx');
  assert.match(lay, /onCorregir=\{\(id\) => \{ setRechazos\(false\); abrirCapa\('actualizar', id\); \}\}/);
});

/* ---------- A3 · Vocabulario ---------- */
test('A3: el vocabulario es «Devoluciones»: ya no hay «Rechazos y plazos» ni «Mis rechazos» a la vista', () => {
  const panel = leer('components/perfiles/comun/RechazosPanel.jsx');
  assert.match(panel, /'Mis devoluciones por atender' : 'Devoluciones'/);
  assert.doesNotMatch(panel, /Rechazos y plazos|Mis rechazos|Motivo del rechazo|<th>Rechazó<\/th>|No hay rechazos/);
  const riel = leer('components/perfiles/administradora/AdministradorSidebar.jsx');
  assert.match(riel, /rotulo="Devoluciones"/);
  assert.doesNotMatch(riel, /rotulo="Devoluciones y plazos"/);
  assert.equal(ROTULO_ESTADO[ESTADO_UI.rechazado], 'Devuelta');
  // En toda la interfaz viva no queda el botón «Rechazar» (las pantallas viejas de bitacora/ ya no se alcanzan desde ningún perfil).
  const vivos = archivos().filter((p) => !p.includes('/components/bitacora/'));
  const conRechazar = vivos.filter((p) => /<[^>]*>\s*(?:<[^>]+\/>\s*)?Rechazar\s*<\/button>/.test(readFileSync(p, 'utf8')));
  assert.deepEqual(conRechazar, [], 'queda un botón «Rechazar»');
});

/* ---------- A1 · Devolver con nota (activo desde la migración 263) ---------- */
test('A1: «Devolver» existe solo para el Titular y solo sobre un indicador enviado a revisión (migración 263)', () => {
  const base = { id: 'Accgir01', nombre: 'X', tendencia: 'Ascendente', valor_meta: null, estatus_aprobado: false, activo: true };
  const enviado = { ...base, enviado_revision_en: '2026-12-23T10:00:00Z' };
  assert.equal(accionesFicha({ titular: true, ind: base }).rechazarVisible, false);
  assert.equal(accionesFicha({ titular: true, ind: enviado }).rechazarVisible, true);
  assert.equal(accionesFicha({ titular: true, ind: enviado }).rechazarHabilitado, true);
  assert.equal(accionesFicha({ titular: false, ind: enviado }).rechazarVisible, false);
  const ficha = leer('components/perfiles/administradora/FichaIndicador.jsx');
  assert.doesNotMatch(ficha, /Rechazar con nota|Aún no disponible|DEVOLVER_INDICADOR_DISPONIBLE/);
  assert.match(ficha, /rechazarIndicador\(ind\.id, comentarioLimpio\)/);
});

/* ---------- D2 · Trazabilidad para el Administrador ---------- */
test('D2: /trazabilidad abre al Auditor, al Administrador y al Titular; el Capturista no entra', () => {
  const t = leer('components/trazabilidad/Trazabilidad.jsx');
  assert.match(t, /\['auditor', 'administrador', 'administrador_titular'\]\.includes\(sesion\.perfil\)\) return <Navigate to="\/bitacora"/);
  // El expediente R2 sigue siendo solo del Auditor.
  assert.match(t, /sesion\?\.perfil === 'auditor' && \(\s*<div className="trz-exp"/);
});

test('D2: el riel de Administrador y Titular tiene el acceso directo «Trazabilidad» (sin condición de perfil)', () => {
  const riel = leer('components/perfiles/administradora/AdministradorSidebar.jsx');
  const linea = riel.split('\n').find((l) => l.includes('rotulo="Trazabilidad"'));
  assert.ok(linea, 'falta el botón Trazabilidad en el riel');
  assert.match(linea, /navigate\('\/trazabilidad'\)/);
  assert.doesNotMatch(linea, /titular &&/, 'el acceso es para los dos perfiles');
  const b = leer('components/perfiles/administradora/BitacoraAdmin.jsx');
  assert.match(b, /\['auditor', 'administrador', 'administrador_titular'\]\.includes\(sesion\?\.perfil\) && <button[\s\S]{0,120}?navigate\('\/trazabilidad'\)/);
});

/* ---------- P2 · la portada no se toca ---------- */
test('P2: no se agregó nada a la portada (Inicio) en este bloque', () => {
  const inicio = leer('pages/Inicio.jsx');
  assert.doesNotMatch(inicio, /PaginaNoEncontrada|ErrorBoundary/);
});
