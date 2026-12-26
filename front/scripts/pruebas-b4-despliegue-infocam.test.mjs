// Despliegue en INFOCAM (25-dic-2026): pruebas ESTÁTICAS (leen archivos del repositorio; no levantan Docker ni Nginx).
// Cubren: etiqueta «Documento técnico», contenedor web (Dockerfile, nginx), compose, ejemplo de .env de producción, verificación del bucket y primer Titular.
// La sintaxis real de Nginx y `docker compose config` se validan aparte (ver informe). Ejecutar (desde front/):
//   node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-b4-despliegue-infocam.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TIPOS_ANEXO } from '../src/lib/sesim/datosMedicion.js';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url)).replace(/\\/g, '/');
const leer = (rel) => readFileSync(RAIZ + rel, 'utf8').replace(/\r\n/g, '\n');
const sinComentarios = (t) => t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

/* ---------- 1 · Etiqueta «Documento técnico» ---------- */
test('el selector de anexos dice «Documento técnico» y ya no «Base de datos»', () => {
  assert.deepEqual(TIPOS_ANEXO, ['Oficio', 'Reporte', 'Documento técnico', 'Fotografía']);
  const g = leer('front/src/components/perfiles/administradora/AdministradorLayout.jsx');
  assert.match(g, /Oficio, Reporte, Documento técnico o Fotografía/);
  assert.doesNotMatch(g, /Oficio, Reporte, Base de datos/);
});

/* ---------- 2 · Contenedor web ---------- */
test('Dockerfile del front: compila con Node y sirve solo dist/ con Nginx; exige la llave anon', () => {
  const d = leer('front/Dockerfile');
  assert.match(d, /FROM node:[\w.-]+ AS compilar/);
  assert.match(d, /npm ci/);
  assert.match(d, /npm run build/);
  assert.match(d, /ARG VITE_SUPABASE_URL=\/supabase/);
  assert.match(d, /ARG VITE_PROCESOS_URL=\/procesos/);
  assert.match(d, /ARG VITE_SUPABASE_ANON_KEY\n/, 'la llave anon no debe traer valor por omisión');
  assert.match(d, /FROM nginx:[\w.-]+/);
  assert.match(d, /COPY --from=compilar \/app\/dist \/usr\/share\/nginx\/html/);
  const final = d.split(/FROM nginx:/)[1];
  assert.doesNotMatch(final, /npm|node_modules|vite/i, 'la imagen final no lleva Node ni Vite');
});

test('.dockerignore del front: no mete secretos ni los 116 MB de datos, pero sí scripts/demo (vite.config lo importa)', () => {
  const i = leer('front/.dockerignore');
  assert.match(i, /^\.env$/m);
  assert.match(i, /^\.env\.\*$/m);
  assert.match(i, /^node_modules/m);
  assert.match(i, /scripts\/datos/);
  assert.doesNotMatch(i, /^scripts\/demo\s*$/m);
});

test('nginx: SPA, 200 MB, y SOLO una lista permitida hacia Supabase y servicio-procesos (Studio y meta no se publican)', () => {
  const n = sinComentarios(leer('front/nginx/default.conf'));
  assert.match(n, /client_max_body_size 200m;/);
  assert.match(n, /try_files \$uri \/index\.html;/);
  assert.match(n, /location = \/healthz/);
  for (const r of ['auth/v1', 'rest/v1', 'storage/v1']) assert.ok(n.includes(`/supabase/${r}/`), `falta /supabase/${r}/`);
  assert.match(n, /location \^~ \/supabase\/auth\/v1\/admin \{\s*return 404;/);
  assert.match(n, /location \^~ \/supabase \{\s*return 404;/);
  assert.match(n, /location \^~ \/procesos \{\s*return 404;/);
  assert.match(n, /\/procesos\/invitacion\//);
  assert.match(n, /\/procesos\/capas\//);
  assert.doesNotMatch(n, /location\s+\/supabase\/\s*\{/, 'no debe haber un proxy genérico de /supabase/ (expondría Studio)');
  assert.match(n, /X-Forwarded-Proto/);
  assert.match(n, /proxy_set_header Host/);
  assert.match(n, /\/\\\.|\\\./, 'archivos ocultos bloqueados');
  assert.match(n, /server_tokens off;/);
});

test('nginx: el registro de accesos no guarda el token de invitación', () => {
  const n = leer('front/nginx/default.conf');
  assert.match(n, /log_format sesim/);
  assert.match(n, /access_log \/var\/log\/nginx\/access\.log sesim;/);
  assert.match(n, /invitacion\/\[token\]|\[token\]/);
  assert.doesNotMatch(sinComentarios(n), /\$request[^_]|"\$request"/, 'no registrar $request (lleva query string y token)');
});

/* ---------- 3 · Compose ---------- */
test('compose: servicio web con WEB_PORT, llave anon como argumento de construcción; el gateway queda solo en loopback', () => {
  const c = leer('docker-compose.sesim.yml');
  assert.match(c, /^ {2}web:/m);
  assert.match(c, /context: \.\/front/);
  assert.match(c, /VITE_SUPABASE_ANON_KEY: \$\{ANON_KEY\}/);
  assert.match(c, /\$\{WEB_PORT:-80\}:80/);
  assert.match(c, /api-gw/);
  assert.match(c, /servicio-procesos/);
  const o = leer('docker-compose.sesim.override.yml');
  assert.match(o, /ports: !override/);
  assert.match(o, /\$\{API_GW_BIND_ADDR:-0\.0\.0\.0\}:\$\{API_GW_HTTP_PORT:-8000\}:8000\/tcp/);
});

/* ---------- 4 · .env de producción ---------- */
test('env/produccion.env.example: dominio de INFOCAM, sin llaves de demostración, SMTP marcado como pendiente', () => {
  const e = leer('env/produccion.env.example');
  const v = Object.fromEntries(sinComentarios(e).split('\n').filter((l) => /^[A-Z_0-9]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1)]));
  assert.equal(v.APP_ENV, 'produccion');
  assert.equal(v.SUPABASE_PUBLIC_URL, 'https://sesim.campeche.gob.mx/supabase');
  assert.equal(v.API_EXTERNAL_URL, 'https://sesim.campeche.gob.mx/supabase/auth/v1');
  assert.equal(v.SITE_URL, 'https://sesim.campeche.gob.mx');
  assert.match(v.ADDITIONAL_REDIRECT_URLS, /^https:\/\/sesim\.campeche\.gob\.mx\/restablecer-contrasena$/);
  assert.equal(v.API_GW_BIND_ADDR, '127.0.0.1');
  assert.equal(v.GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION, 'false');
  assert.equal(v.DISABLE_SIGNUP, 'true');
  assert.match(v.SMTP_HOST, /\.invalid$/, 'el SMTP es un marcador reservado .invalid hasta que INFOCAM lo entregue');
  assert.doesNotMatch(e, /eyJ[A-Za-z0-9_-]{20,}/, 'ningún JWT real o de demostración en el ejemplo');
  for (const k of ['POSTGRES_PASSWORD', 'JWT_SECRET', 'ANON_KEY', 'SERVICE_ROLE_KEY', 'DASHBOARD_PASSWORD']) assert.match(v[k] ?? '', /cambia_esto/, `${k} debe quedar para generar-claves.sh`);
  assert.match(e, /TEMPORAL/);
});

/* ---------- 5 · Arranque limpio y bucket ---------- */
test('levantar.sh: comentario corregido, bucket verificado tras migrar, y producción exige gateway en loopback', () => {
  const l = leer('scripts/levantar.sh');
  assert.match(l, /verificar-bucket\.sh/);
  assert.match(l, /reparar-bucket-evidencias\.sh/);
  assert.ok(l.lastIndexOf('./scripts/migrar.sh') < l.lastIndexOf('verificar-bucket.sh'), 'el bucket se verifica después de migrar');
  assert.match(l, /API_GW_BIND_ADDR/);
  assert.doesNotMatch(l, /sin storage|no se levanta storage|no levanta storage/i, 'el comentario viejo sobre storage debe haberse corregido');
});

test('verificar-bucket.sh: revisa existencia, privacidad, límite, tipos MIME y políticas; la reparación no toca la migración', () => {
  const v = leer('scripts/verificar-bucket.sh');
  for (const x of ['storage.buckets', 'public', 'evidencia_max_bytes', 'application/pdf,image/jpeg,image/png', 'evidencias_leer', 'evidencias_subir']) assert.ok(v.includes(x), `falta ${x}`);
  const r = leer('scripts/reparar-bucket-evidencias.sh');
  assert.match(r, /226_\*\.sql/);
  assert.match(r, /verificar-bucket\.sh/);
  assert.doesNotMatch(r, /schema_migraciones/, 'no debe registrar ni borrar nada en el control de migraciones');
});

/* ---------- 6 · Primer Titular ---------- */
test('primer Titular: script con contraseña interactiva (nunca argumento ni variable), solo si no hay Titular, con compensación', () => {
  const p = leer('servicio-procesos/crear_primer_titular.py');
  assert.match(p, /getpass\.getpass/);
  assert.doesNotMatch(p, /--password|add_argument\(["']--clave/);
  assert.match(p, /administrador_titular/);
  assert.match(p, /email_confirm/);
  assert.match(p, /borrar\(/);
  assert.match(leer('servicio-procesos/Dockerfile'), /crear_primer_titular\.py/);
  const s = leer('scripts/crear-primer-titular.sh');
  assert.match(s, /compose[^\n]*exec[^\n]*servicio-procesos[^\n]*crear_primer_titular\.py/);
  assert.doesNotMatch(s, /exec[^\n]*\s-T\s/, 'sin -T: necesita terminal para pedir la contraseña');
  assert.ok(existsSync(RAIZ + 'servicio-procesos/pruebas/prueba_primer_titular.py'));
});
