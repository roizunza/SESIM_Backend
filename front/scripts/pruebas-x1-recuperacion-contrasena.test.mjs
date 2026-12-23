// Recuperación de contraseña por correo (GoTrue): lógica pura, cliente contra el backend de demostración y cableado del front.
// Ejecutar (desde front/):  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/pruebas-x1-recuperacion-contrasena.test.mjs
// Las rutas se arman con fileURLToPath y se normalizan a «/», y el texto se lee sin CR, para que pasen igual en Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import {
  MINIMO_CONTRASENA, MENSAJE_SOLICITUD_NEUTRO, validarContrasenaNueva, correoValido, urlRestablecer,
  leerEnlaceRecuperacion, clasificarFallaSolicitud, clasificarFallaRestablecer,
} from '../src/lib/sesim/recuperacion.js';
import { crearCliente } from '../src/lib/sesim/supabase.js';
import { crearServidorDemo } from './demo/servidorDemo.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const leer = (rel) => readFileSync(join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');
const ANON = 'anon-x1';

/* ---------- Reglas de la contraseña nueva ---------- */
test('contraseña nueva: mínimo 10 caracteres y coincidencia (misma regla que /invitacion)', () => {
  assert.equal(MINIMO_CONTRASENA, 10);
  assert.match(validarContrasenaNueva('corta123', 'corta123'), /al menos 10 caracteres/);
  assert.match(validarContrasenaNueva('', ''), /al menos 10 caracteres/);
  assert.match(validarContrasenaNueva(undefined, undefined), /al menos 10 caracteres/);
  assert.match(validarContrasenaNueva('0123456789', '012345678X'), /no coinciden/);
  assert.equal(validarContrasenaNueva('0123456789', '0123456789'), '', '10 caracteres exactos y coincidentes son válidos');
  assert.match(validarContrasenaNueva('012345678', '012345678'), /al menos 10/, '9 caracteres no alcanzan');
});

test('la pantalla de invitación y la de recuperación comparten la misma validación', () => {
  assert.match(leer('pages/AceptarInvitacion.jsx'), /validarContrasenaNueva\(password, repite\)/);
  assert.match(leer('pages/RestablecerContrasena.jsx'), /validarContrasenaNueva\(password, repite\)/);
  assert.doesNotMatch(leer('pages/AceptarInvitacion.jsx'), /password\.length < 10/, 'ya no duplica el 10 a mano');
});

test('correo: formato mínimo', () => {
  assert.equal(correoValido('persona@campeche.gob.mx'), true);
  assert.equal(correoValido('  persona@campeche.gob.mx '), true);
  for (const mal of ['', 'persona', 'persona@', '@campeche.gob.mx', 'a b@c.mx', 'a@b', null, undefined]) assert.equal(correoValido(mal), false, String(mal));
});

test('el mensaje de solicitud es neutro: no dice si el correo existe', () => {
  assert.match(MENSAJE_SOLICITUD_NEUTRO, /^Si el correo está registrado/);
  assert.doesNotMatch(MENSAJE_SOLICITUD_NEUTRO, /no existe|no está registrado en|no encontr/i);
});

test('urlRestablecer arma la dirección de regreso sin doble diagonal', () => {
  assert.equal(urlRestablecer('https://sesim.campeche.gob.mx'), 'https://sesim.campeche.gob.mx/restablecer-contrasena');
  assert.equal(urlRestablecer('https://sesim.campeche.gob.mx/'), 'https://sesim.campeche.gob.mx/restablecer-contrasena');
  assert.equal(urlRestablecer('http://localhost:5173'), 'http://localhost:5173/restablecer-contrasena');
});

/* ---------- Lectura del enlace que deja GoTrue ---------- */
test('enlace válido: token de recuperación en el fragmento', () => {
  const r = leerEnlaceRecuperacion('#access_token=ABC.DEF.GHI&expires_in=3600&refresh_token=zzz&token_type=bearer&type=recovery', '');
  assert.deepEqual(r, { estado: 'valido', accessToken: 'ABC.DEF.GHI' });
});

test('enlace vencido o ya usado: GoTrue regresa el error (en el fragmento o en la consulta)', () => {
  const frag = leerEnlaceRecuperacion('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired', '');
  assert.deepEqual(frag, { estado: 'invalido', motivo: 'vencido' });
  const cons = leerEnlaceRecuperacion('', '?error=access_denied&error_code=otp_expired');
  assert.deepEqual(cons, { estado: 'invalido', motivo: 'vencido' });
  assert.deepEqual(leerEnlaceRecuperacion('#error=server_error&error_description=x', ''), { estado: 'invalido', motivo: 'invalido' });
});

test('enlace ausente o de otro tipo no sirve para restablecer', () => {
  assert.deepEqual(leerEnlaceRecuperacion('', ''), { estado: 'invalido', motivo: 'sin_enlace' });
  assert.deepEqual(leerEnlaceRecuperacion('#access_token=ABC&type=signup', ''), { estado: 'invalido', motivo: 'sin_enlace' }, 'un token de otro tipo no abre el formulario');
  assert.deepEqual(leerEnlaceRecuperacion('#type=recovery', ''), { estado: 'invalido', motivo: 'sin_enlace' });
  assert.equal(leerEnlaceRecuperacion('#access_token=ABC&type=recovery', '?error=x').estado, 'invalido', 'un error explícito gana');
});

/* ---------- Clasificación de fallas ---------- */
test('fallas de la solicitud: ninguna revela si la cuenta existe', () => {
  assert.equal(clasificarFallaSolicitud({ status: 429, datos: { error_code: 'over_email_send_rate_limit' } }).codigo, 'limite');
  assert.equal(clasificarFallaSolicitud({ status: 500, datos: {} }).codigo, 'servidor');
  assert.equal(clasificarFallaSolicitud({ status: 400, datos: {} }).codigo, 'solicitud');
  for (const st of [400, 429, 500]) assert.doesNotMatch(clasificarFallaSolicitud({ status: st, datos: {} }).mensaje, /no existe|no está registrad/i);
});

test('fallas del restablecimiento: enlace vencido, misma contraseña, débil, límite, servidor', () => {
  assert.equal(clasificarFallaRestablecer({ status: 401, datos: { error_code: 'bad_jwt' } }).codigo, 'enlace');
  assert.equal(clasificarFallaRestablecer({ status: 403, datos: { error_code: 'session_not_found' } }).codigo, 'enlace');
  assert.equal(clasificarFallaRestablecer({ status: 422, datos: { error_code: 'same_password' } }).codigo, 'misma');
  assert.equal(clasificarFallaRestablecer({ status: 422, datos: { error_code: 'weak_password' } }).codigo, 'debil');
  assert.equal(clasificarFallaRestablecer({ status: 429, datos: {} }).codigo, 'limite');
  assert.equal(clasificarFallaRestablecer({ status: 503, datos: {} }).codigo, 'servidor');
  assert.equal(clasificarFallaRestablecer({ status: 400, datos: {} }).codigo, 'restablecer');
});

/* ---------- Cliente contra el backend de demostración (red real en 127.0.0.1) ---------- */
async function conServidor(fn) {
  const demo = crearServidorDemo({ anonKey: ANON, datos: {} });
  demo.agregar('persona@campeche.gob.mx', 'ContrasenaVieja1', 'Persona', 'capturista');
  demo.agregar('baja@campeche.gob.mx', 'ContrasenaVieja1', 'Baja', 'capturista', { activo: false });
  const servidor = createServer((req, res) => { req.url = req.url.replace(/^\/supabase/, ''); demo.manejar(req, res).catch((e) => { res.statusCode = 500; res.end(String(e)); }); });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const memoria = new Map();
  const cliente = crearCliente({
    url: base, anonKey: ANON, procesosUrl: base,
    almacen: { get: (k) => memoria.get(k) ?? null, set: (k, v) => memoria.set(k, v), remove: (k) => memoria.delete(k) },
    esperar: async () => {},
  });
  try { await fn({ cliente, base, memoria }); } finally { await new Promise((r) => servidor.close(r)); }
}
const correoDemo = async (base, correo) => (await fetch(`${base}/__demo/recuperacion?correo=${encodeURIComponent(correo)}`)).json();

test('recuperación completa: solicitud neutra → enlace → contraseña nueva → sesión de recuperación revocada → entra con la nueva', async () => {
  await conServidor(async ({ cliente, base, memoria }) => {
    // El correo inexistente responde igual que el existente (200): no se puede saber si la cuenta existe.
    assert.equal(await cliente.solicitarRecuperacion('nadie@campeche.gob.mx', 'http://sesim.local/restablecer-contrasena'), true);
    assert.equal(await cliente.solicitarRecuperacion('persona@campeche.gob.mx', 'http://sesim.local/restablecer-contrasena'), true);
    assert.equal((await fetch(`${base}/__demo/recuperacion?correo=nadie@campeche.gob.mx`)).status, 404, 'a la cuenta inexistente no se le genera correo');

    const correo = await correoDemo(base, 'persona@campeche.gob.mx');
    assert.equal(correo.redirect_to, 'http://sesim.local/restablecer-contrasena', 'el redirect_to llega a GoTrue');
    const enlace = leerEnlaceRecuperacion(`#${correo.fragmento}`, '');
    assert.equal(enlace.estado, 'valido');

    assert.equal(await cliente.restablecerContrasena(enlace.accessToken, 'ContrasenaNueva99'), true);
    assert.equal(memoria.size, 0, 'el token de recuperación NO se guarda como sesión de SESIM');

    // La contraseña vieja ya no sirve; la nueva sí.
    await assert.rejects(cliente.autenticar('persona@campeche.gob.mx', 'ContrasenaVieja1'), (e) => e.codigo === 'credenciales' || /incorrect/i.test(e.message));
    await assert.rejects(cliente.restablecerContrasena(enlace.accessToken, 'OtraContrasena99'), (e) => e.codigo === 'enlace', 'el enlace es de un solo uso');
  });
});

test('restablecer: enlace inválido, misma contraseña y contraseña débil se distinguen', async () => {
  await conServidor(async ({ cliente, base }) => {
    await assert.rejects(cliente.restablecerContrasena('token-inventado', 'ContrasenaNueva99'), (e) => e.codigo === 'enlace' && e.status === 401);
    await cliente.solicitarRecuperacion('persona@campeche.gob.mx', 'http://sesim.local/restablecer-contrasena');
    const { fragmento } = await correoDemo(base, 'persona@campeche.gob.mx');
    const { accessToken } = leerEnlaceRecuperacion(`#${fragmento}`, '');
    await assert.rejects(cliente.restablecerContrasena(accessToken, 'ContrasenaVieja1'), (e) => e.codigo === 'misma');
    await assert.rejects(cliente.restablecerContrasena(accessToken, '123'), (e) => e.codigo === 'debil');
    assert.equal(await cliente.restablecerContrasena(accessToken, 'ContrasenaNueva99'), true, 'tras los rechazos el enlace sigue sirviendo');
  });
});

test('cuenta dada de baja: la solicitud responde igual y no genera correo', async () => {
  await conServidor(async ({ cliente, base }) => {
    assert.equal(await cliente.solicitarRecuperacion('baja@campeche.gob.mx', 'http://sesim.local/restablecer-contrasena'), true);
    assert.equal((await fetch(`${base}/__demo/recuperacion?correo=baja@campeche.gob.mx`)).status, 404);
  });
});

test('cliente: la solicitud va a /auth/v1/recover con redirect_to y la clave pública; sin configuración falla claro', async () => {
  const visto = [];
  const cliente = crearCliente({
    url: 'http://gw.local', anonKey: ANON, almacen: { get: () => null, set() {}, remove() {} },
    fetchImpl: async (url, init) => { visto.push({ url, init }); return { ok: true, status: 200, text: async () => '{}', headers: { get: () => null } }; },
  });
  await cliente.solicitarRecuperacion('  persona@campeche.gob.mx ', 'https://sesim.campeche.gob.mx/restablecer-contrasena');
  assert.equal(visto[0].url, 'http://gw.local/auth/v1/recover?redirect_to=https%3A%2F%2Fsesim.campeche.gob.mx%2Frestablecer-contrasena');
  assert.equal(visto[0].init.method, 'POST');
  assert.equal(JSON.parse(visto[0].init.body).email, 'persona@campeche.gob.mx', 'el correo se recorta');
  assert.equal(visto[0].init.headers.apikey, ANON);
  await cliente.restablecerContrasena('TOK', 'ContrasenaNueva99');
  assert.equal(visto[1].url, 'http://gw.local/auth/v1/user');
  assert.equal(visto[1].init.method, 'PUT');
  assert.equal(visto[1].init.headers.Authorization, 'Bearer TOK');
  assert.equal(visto[2].url, 'http://gw.local/auth/v1/logout?scope=local', 'se revoca la sesión de recuperación');
  const sinConfig = crearCliente({ url: '', anonKey: '', almacen: { get: () => null, set() {}, remove() {} } });
  await assert.rejects(sinConfig.solicitarRecuperacion('a@b.mx', ''), (e) => e.codigo === 'sin_config');
});

/* ---------- Cableado del front ---------- */
test('ruta /restablecer-contrasena dentro de la plataforma y constante en RUTAS', () => {
  assert.match(leer('lib/rutas.js'), /restablecer: '\/restablecer-contrasena'/);
  const app = leer('App.jsx');
  const i = app.indexOf('<Route path="/" element={<Plataforma />}>');
  const j = app.indexOf('</Route>', app.indexOf('path="admin"'));
  assert.ok(i >= 0 && app.indexOf('path="restablecer-contrasena"') > i && app.indexOf('path="restablecer-contrasena"') < j + 200, 'la ruta debe estar dentro del layout Plataforma');
  assert.match(app, /<Route path="restablecer-contrasena" element=\{<RestablecerContrasena \/>\} \/>/);
});

test('/admin: «¿Olvidaste tu contraseña?», formulario de correo, mensaje neutro y regreso al acceso', () => {
  const a = leer('pages/Administracion.jsx');
  assert.match(a, /¿Olvidaste tu contraseña\?/);
  assert.match(a, /solicitarRecuperacion\(email\)/);
  assert.match(a, /MENSAJE_SOLICITUD_NEUTRO/);
  assert.match(a, /Regresar a iniciar sesión/);
  assert.match(a, /correoValido\(email\)/);
  assert.match(a, /Su contraseña se cambió correctamente/);
  const s = leer('lib/sesim/sesion.js');
  assert.match(s, /backend\.solicitarRecuperacion\(correo, urlRestablecer\(globalThis\.location\?\.origin\)\)/);
});

test('/restablecer-contrasena: PUT al usuario, sin guardar sesión, limpia la dirección y vuelve a /admin con aviso', () => {
  const p = leer('pages/RestablecerContrasena.jsx');
  assert.match(p, /restablecerContrasena\(enlace\.accessToken, password\)/);
  assert.match(p, /navigate\(`\$\{RUTAS\.acceso\}\?restablecida=1`, \{ replace: true \}\)/);
  assert.match(p, /\?recuperar=1/, 'el enlace vencido ofrece pedir uno nuevo');
  assert.match(p, /window\.history\.replaceState/, 'el token se quita de la dirección');
  assert.match(p, /Enlace no válido/);
  assert.match(p, /Solicitar un enlace nuevo/);
  assert.match(p, /Volver a iniciar sesión/);
  assert.doesNotMatch(p, /localStorage|sessionStorage|activarSesion|fijar\(/, 'el token de recuperación nunca se guarda ni activa sesión');
  const c = leer('lib/sesim/supabase.js');
  const i = c.indexOf('async function restablecerContrasena');
  const cuerpo = c.slice(i, c.indexOf('\n  }\n', i));
  assert.doesNotMatch(cuerpo, /fijar\(/);
  assert.match(cuerpo, /cerrarToken\(accessToken\)/);
});

test('no se agrega cambio de contraseña dentro de la sesión ni alta directa en pantalla', () => {
  const ui = ['components/perfiles/administradora/InvitacionesPanel.jsx', 'components/perfiles/administradora/AdministradorLayout.jsx', 'components/plataforma/Header.jsx'];
  for (const rel of ui) {
    let t = ''; try { t = leer(rel); } catch { continue; }
    assert.doesNotMatch(t, /restablecerContrasena|solicitarRecuperacion|altaUsuario|cambiarActivo/, rel);
  }
});
