// Despliegue en INFOCAM, 2.º paquete (26-dic-2026): pruebas ESTÁTICAS de la Opción B (extracción y carga limpia de capas) y de las cuentas temporales.
// Leen archivos del repositorio; no abren Postgres ni Docker (eso se probó aparte en una base real emulada, ver informe). Ejecutar (desde front/):
//   node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-b4p2-opcion-b-cuentas.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url)).replace(/\\/g, '/');
const leer = (rel) => readFileSync(RAIZ + rel, 'utf8').replace(/\r\n/g, '\n');
// Código Python sin la docstring inicial ni los comentarios (para no confundir la explicación con lo que se ejecuta).
const codigoPy = (t) => t.replace(/"""[\s\S]*?"""/, '').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

/* ---------- migrar.sh --hasta y levantar.sh ---------- */
test('migrar.sh: opción --hasta N numérica que omite las migraciones con número mayor', () => {
  const m = leer('scripts/migrar.sh');
  assert.match(m, /--hasta\)/);
  assert.match(m, /\*\[!0-9\]\*/, 'valida que N sea numérico');
  assert.match(m, /HASTA/);
});

test('levantar.sh: MIGRAR_HASTA se pasa a migrar.sh --hasta y sin la variable migra todo', () => {
  const l = leer('scripts/levantar.sh');
  assert.match(l, /MIGRAR_HASTA/);
  assert.match(l, /migrar\.sh --hasta "\$MIGRAR_HASTA"/);
  assert.match(l, /else\s+\.\/scripts\/migrar\.sh;?\s+fi/);
});

/* ---------- lista de capas oficiales ---------- */
test('capas_oficiales.txt: 87 del catálogo (migración 212) + extra DSin01, DSin02 y Nat07; E1Det09 (prueba) no viaja', () => {
  const t = leer('db/cargador/capas_oficiales.txt');
  const secciones = {};
  let actual = null;
  for (const l of t.split('\n')) {
    const s = l.trim();
    if (!s || s.startsWith('#')) continue;
    const m = s.match(/^\[(\w+)\]$/);
    if (m) { actual = m[1]; secciones[actual] = []; continue; }
    secciones[actual].push(s);
  }
  assert.equal(secciones.catalogo.length, 87);
  assert.equal(new Set(secciones.catalogo).size, 87, 'sin claves repetidas');
  assert.deepEqual(secciones.extra, ['DSin01', 'DSin02', 'Nat07']);
  assert.ok(!secciones.catalogo.includes('E1Det09') && !secciones.extra.includes('E1Det09'));
  const m212 = readFileSync(RAIZ + 'db/migrations/' + leerNombre('212'), 'utf8');
  for (const id of secciones.catalogo) assert.ok(m212.includes(`'${id}'`), `la 212 no menciona ${id}`);
});
function leerNombre(num) {
  const { readdirSync } = globalThis.process.getBuiltinModule('node:fs');
  return readdirSync(RAIZ + 'db/migrations').find((f) => f.startsWith(num + '_') || f.startsWith(num + '-') || f.startsWith(num));
}

/* ---------- extractor: solo lectura y sin tablas de personas ---------- */
test('extraer_capas_geoportal01.py: sesión de solo lectura, comprobada, y nunca lee personas ni dictámenes', () => {
  const e = leer('db/cargador/extraer_capas_geoportal01.py');
  assert.match(e, /default_transaction_read_only=on/);
  assert.match(e, /ABORTADO: la sesion no es de solo lectura/);
  assert.match(e, /SHA256SUMS/);
  assert.match(e, /manifest\.json/);
  assert.match(e, /FORMATO = 2/);
  assert.match(e, /04_ficha_catalogo/);
  assert.match(e, /08_capa_indicador_extra/);
  const codigo = codigoPy(e);
  assert.doesNotMatch(codigo, /\b(insert\s+into|update\s+\w+\s+set|delete\s+from|drop\s+table|alter\s+table|truncate)\b/i, 'no escribe');
  // Las tablas de personas solo pueden aparecer dentro de un count(*) (se cuentan, no se leen).
  for (const tabla of ['auth.users', 'core.perfil', 'core.invitacion', 'core.dictamen', 'core.medicion_indicador', 'core.evidencia_medicion']) {
    const usos = codigo.split('\n').filter((l) => l.includes(tabla));
    for (const l of usos) assert.match(l, /count\(\*\)|filas_dejadas|'core\.|"core\./, `${tabla} solo para contar: ${l.trim()}`);
  }
  assert.doesNotMatch(codigo, /select[^;]*id_usuario[^;]*from core\.capa_version/i, 'no extrae id_usuario');
});

/* ---------- cargador: ensayo por omisión, todo o nada, precondiciones ---------- */
test('cargar_capas_extraidas.py: ensayo por omisión (rollback), --aplicar guarda, exige la 250 y tablas vacías', () => {
  const c = leer('db/cargador/cargar_capas_extraidas.py');
  assert.match(c, /--aplicar/);
  assert.match(c, /'commit;[\s\S]*else 'rollback;/);
  assert.match(c, /ENSAYO/);
  assert.match(c, /sha256/i);
  assert.match(c, /250/);
  assert.match(c, /capa_vector ya tiene filas/);
  assert.match(c, /capas_oficiales\.txt/);
  // formato 2: ficha completa del catálogo y vínculos de las capas extra; alineación de los 5 campos autorizados con constancia en capa_version
  assert.match(c, /man\.get\('formato'\) != 2/);
  assert.match(c, /04_ficha_catalogo/);
  assert.match(c, /08_capa_indicador_extra/);
  assert.match(c, /create temp table _cambios/);
  assert.match(c, /set n_elementos = f\.n_elementos::int, estatus = f\.estatus, activo = f\.activo::boolean, metadatos_extra = f\.metadatos_extra::jsonb/);
  assert.match(c, /core\.registrar_version_capa/);
  // 27-dic-2026: titulo y proposito también se alinean (autorizado por Rocío tras el ensayo real)
  assert.match(c, /titulo = f\.titulo, proposito = f\.proposito/);
  assert.match(c, /then 'titulo' end/);
  assert.match(c, /then 'proposito' end/);
  assert.match(c, /tipo_geometria o srid_origen distintos/);
  // cada comprobación de la sección 2 revisa su propio resultado: ningún `select ... into mal` seguido de otro `select ... into mal` sin su `if`
  const bloque = c.split('== 2. Comprobaciones')[1].split('end $$;')[0];
  const sel = [...bloque.matchAll(/into mal\b/g)].length;
  const ifs = [...bloque.matchAll(/if mal is not null then raise exception/g)].length;
  assert.equal(sel, ifs, 'cada select ... into mal debe tener su if ... raise');
  assert.doesNotMatch(codigoPy(c), /insert into auth\.|insert into core\.perfil|insert into core\.dictamen/i);
});

/* ---------- cuentas temporales ---------- */
test('crear_cuentas_temporales.py: 6 cuentas (1/1/2/2), clave por teclado sin eco, no imprime ni guarda la clave', () => {
  const s = leer('servicio-procesos/crear_cuentas_temporales.py');
  assert.match(s, /getpass/);
  assert.match(s, /administrador_titular/);
  const roles = [...s.matchAll(/,\s*"(administrador_titular|administrador|auditor|capturista)"\)/g)].map((m) => m[1]);
  assert.equal(roles.length, 6);
  assert.equal(roles.filter((r) => r === 'administrador_titular').length, 1);
  assert.equal(roles.filter((r) => r === 'administrador').length, 1);
  assert.equal(roles.filter((r) => r === 'auditor').length, 2);
  assert.equal(roles.filter((r) => r === 'capturista').length, 2);
  const codigo = codigoPy(s);
  for (const l of codigo.split('\n').filter((x) => /print\(/.test(x))) {
    assert.doesNotMatch(l, /\{\s*base|contrasena\(|password|getpass/i, `print con la clave: ${l.trim()}`);
  }
  assert.doesNotMatch(codigo, /open\(|\.write\(|sys\.argv|logging/, 'no escribe archivos ni lee la clave de argumentos');
});

test('crear-cuentas-temporales.sh: exige terminal interactiva, sin -T, no recibe la clave por argumentos', () => {
  const sh = leer('scripts/crear-cuentas-temporales.sh');
  assert.match(sh, /\[ -t 0 \]/);
  assert.match(sh, /compose exec servicio-procesos python crear_cuentas_temporales\.py\s*$/m);
  assert.doesNotMatch(sh, /exec -T|\$1|\$\{1|\$@|read -s/);
});

test('servicio-procesos/Dockerfile copia el script de cuentas temporales; la guía documenta Opción B y la baja', () => {
  assert.match(leer('servicio-procesos/Dockerfile'), /crear_cuentas_temporales\.py/);
  const g = leer('docs/despliegue-infocam.md');
  for (const frag of ['MIGRAR_HASTA=250', 'extraer_capas_geoportal01.py', 'cargar_capas_extraidas.py', '--aplicar', 'sha256sum -c SHA256SUMS',
    'scripts/migrar.sh', 'verificar-bucket.sh', 'crear-cuentas-temporales.sh', 'Dar de baja', '<clave_base>',
    'scp -3', 'cmd /c', 'Nat07', 'E1Det09', 'MANIFIESTO_SHA256.csv', 'rasters_sesim', 'login.microsoftonline.com']) {
    assert.ok(g.includes(frag), `la guía no menciona ${frag}`);
  }
  const iExtraer = g.indexOf('extraer_capas_geoportal01.py --salida');
  const iCargar = g.indexOf('cargar_capas_extraidas.py --entrada');
  const iMigrar = g.indexOf('bash scripts/migrar.sh              # aplica la 251');
  assert.ok(iExtraer > 0 && iCargar > iExtraer && iMigrar > iCargar, 'orden: extraer → cargar → migrar 251→265');
});
