/**
 * Cliente del backend SESIM (GoTrue + PostgREST + servicio-procesos).
 *
 * SIN simulación: toda sesión sale de un inicio de sesión real contra GoTrue
 * (`/auth/v1/token`) y el perfil/rol de la cuenta se lee de `api.mi_perfil`
 * (RLS, fuente de verdad). El claim `rol` del JWT es solo conveniencia.
 * Sin dependencias (solo `fetch`), por eso también corre en Node para las
 * pruebas (`scripts/prueba-login.mjs`).
 *
 * Variables (ver .env.example):
 *   VITE_SUPABASE_URL       base del gateway ("/supabase" con el proxy de Vite)
 *   VITE_SUPABASE_ANON_KEY  ANON_KEY del backend (clave pública, no secreta)
 *   VITE_PROCESOS_URL       base de servicio-procesos ("/procesos")
 */

import { clasificarFallaSolicitud, clasificarFallaRestablecer } from './recuperacion.js';

export const ROLES = ['capturista', 'administrador', 'administrador_titular', 'auditor'];
const CLAVE = 'sesim_auth';
const MARGEN_SEG = 30;
/** Reintentos de lecturas ante una caída transitoria del gateway o de PostgREST (502/503/504). */
const ESTADOS_TRANSITORIOS = new Set([502, 503, 504]);
const ESPERAS_MS = [500, 1500];
const ESPERA_MAX_MS = 5000;

/** Mensaje claro para una respuesta 5xx según quién la emitió (gateway Envoy, PostgREST o GoTrue). */
export function describirFallaServidor(status, datos) {
  const texto = typeof datos === 'string' ? datos : '';
  const codigo = datos && typeof datos === 'object' ? datos.code : null;
  if (/no healthy upstream|upstream connect error|connection refused/i.test(texto)) {
    return `El gateway del backend no encuentra el servicio solicitado (${status}): el contenedor está detenido o reiniciándose.`;
  }
  if (codigo === 'PGRST001' || codigo === 'PGRST002') {
    return `La API no puede consultar la base de datos (${codigo}): la base está reiniciándose o falló la carga de su esquema.`;
  }
  if (status === 503) return 'El servicio no está disponible temporalmente (503). Intente de nuevo en unos segundos.';
  return null;
}

export class ErrorSesim extends Error {
  constructor(mensaje, { status = null, codigo = null } = {}) {
    super(mensaje);
    this.name = 'ErrorSesim';
    this.status = status;
    this.codigo = codigo;
  }
}

function almacenPorDefecto() {
  return {
    get: (k) => {
      try { return globalThis.localStorage?.getItem(k) ?? null; } catch { return null; }
    },
    set: (k, v) => {
      try { globalThis.localStorage?.setItem(k, v); } catch { /* sin almacenamiento: queda en memoria */ }
    },
    remove: (k) => {
      try { globalThis.localStorage?.removeItem(k); } catch { /* nada */ }
    },
  };
}

/** Decodifica el payload de un JWT (solo lectura: NO verifica la firma; eso lo hace el servidor). */
export function decodificarJwt(token) {
  try {
    const p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const bin = globalThis.atob(p + '='.repeat((4 - (p.length % 4)) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
}

export function crearCliente({
  url = '',
  anonKey = '',
  procesosUrl = '',
  almacen = almacenPorDefecto(),
  fetchImpl = (...a) => globalThis.fetch(...a),
  ahora = () => Math.floor(Date.now() / 1000),
  esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms)),
} = {}) {
  const base = url.replace(/\/$/, '');
  const baseProcesos = procesosUrl.replace(/\/$/, '');
  const oyentes = new Set();
  let sesion = null;
  let refrescando = null;

  const emitir = () => oyentes.forEach((fn) => fn());

  function leerAlmacen() {
    const crudo = almacen.get(CLAVE);
    if (!crudo) return null;
    try {
      const s = JSON.parse(crudo);
      if (s?.access_token && s?.refresh_token && s?.perfil?.rol && ROLES.includes(s.perfil.rol)) return s;
    } catch { /* corrupto */ }
    almacen.remove(CLAVE);
    return null;
  }
  sesion = leerAlmacen();

  function fijar(s) {
    sesion = s;
    if (s) almacen.set(CLAVE, JSON.stringify(s)); else almacen.remove(CLAVE);
    emitir();
  }

  const configurado = () => !!base && !!anonKey;
  function exigirConfig() {
    if (!configurado()) {
      throw new ErrorSesim(
        'El front no está conectado al backend: faltan VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY (ver .env.example).',
        { codigo: 'sin_config' },
      );
    }
  }

  async function pedir(ruta, { metodo = 'GET', cuerpo, token, esquema, extra = {}, raiz = base } = {}) {
    const h = { apikey: anonKey, ...extra };
    if (token) h.Authorization = `Bearer ${token}`;
    if (esquema) h[metodo === 'GET' || metodo === 'HEAD' ? 'Accept-Profile' : 'Content-Profile'] = esquema;
    if (cuerpo !== undefined) h['Content-Type'] = 'application/json';
    const idempotente = metodo === 'GET' || metodo === 'HEAD';
    let r;
    for (let intento = 0; ; intento++) {
      try {
        r = await fetchImpl(raiz + ruta, { method: metodo, headers: h, body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined });
      } catch {
        throw new ErrorSesim('No se pudo conectar con el servidor. Verifique que el backend esté en marcha.', { codigo: 'red' });
      }
      if (!idempotente || !ESTADOS_TRANSITORIOS.has(r.status) || intento >= ESPERAS_MS.length) break;
      const sugerida = Number(r.headers?.get?.('Retry-After')) * 1000;
      await esperar(Math.min(ESPERA_MAX_MS, Number.isFinite(sugerida) && sugerida > 0 ? sugerida : ESPERAS_MS[intento]));
    }
    const texto = await r.text();
    let datos = null;
    if (texto) { try { datos = JSON.parse(texto); } catch { datos = texto; } }
    return { ok: r.ok, status: r.status, datos };
  }

  function errorAuth(r) {
    const d = r.datos && typeof r.datos === 'object' ? r.datos : {};
    const codigo = d.error_code || d.code || '';
    const msg = String(d.msg || d.message || d.error_description || d.error || '');
    if (/banned/i.test(codigo) || /banned/i.test(msg)) return new ErrorSesim('Esta cuenta fue dada de baja por el Administrador Titular.', { status: r.status, codigo: 'baja' });
    if (codigo === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return new ErrorSesim('Correo o contraseña incorrectos.', { status: r.status, codigo: 'credenciales' });
    if (r.status === 429 || codigo === 'over_request_rate_limit') return new ErrorSesim('Demasiados intentos. Espere un momento e intente de nuevo.', { status: r.status, codigo: 'limite' });
    if (r.status >= 500) return new ErrorSesim(describirFallaServidor(r.status, r.datos) || 'El servicio de acceso no está disponible en este momento.', { status: r.status, codigo: 'servidor' });
    return new ErrorSesim(`No se pudo iniciar sesión (${r.status}).`, { status: r.status, codigo: 'auth' });
  }

  async function leerMiPerfil(token) {
    const r = await pedir('/rest/v1/mi_perfil?select=id,id_usuario,nombre,rol,ambito,cve_mun,dependencia,activo', { token, esquema: 'api' });
    if (!r.ok) {
      if (r.status === 404 || r.datos?.code === 'PGRST205') throw new ErrorSesim('El backend no tiene api.mi_perfil (falta aplicar la migración 127).', { status: r.status, codigo: 'sin_mi_perfil' });
      throw new ErrorSesim(`No se pudo leer el perfil de la cuenta (${r.status}).`, { status: r.status, codigo: 'perfil' });
    }
    const p = Array.isArray(r.datos) ? r.datos[0] : null;
    if (!p) throw new ErrorSesim('La cuenta no tiene un perfil asignado en SESIM. Solicite el alta al Administrador Titular.', { codigo: 'sin_perfil' });
    if (!p.activo) throw new ErrorSesim('Esta cuenta fue dada de baja por el Administrador Titular.', { codigo: 'baja' });
    if (!ROLES.includes(p.rol)) throw new ErrorSesim('La cuenta tiene un rol no reconocido.', { codigo: 'rol' });
    return p;
  }

  /** Valida credenciales y perfil SIN guardar la sesión (el front la activa al aceptar las políticas). */
  async function autenticar(correo, password) {
    exigirConfig();
    const r = await pedir('/auth/v1/token?grant_type=password', { metodo: 'POST', cuerpo: { email: String(correo).trim(), password } });
    if (!r.ok) throw errorAuth(r);
    const t = r.datos;
    const candidata = {
      access_token: t.access_token,
      refresh_token: t.refresh_token,
      expires_at: t.expires_at ?? ahora() + (t.expires_in ?? 3600),
      usuario: { id: t.user?.id, correo: t.user?.email ?? String(correo).trim().toLowerCase() },
      inicio: new Date().toISOString(),
    };
    try {
      candidata.perfil = await leerMiPerfil(candidata.access_token);
    } catch (e) {
      await cerrarToken(candidata.access_token);
      throw e;
    }
    return candidata;
  }

  const activar = (s) => { fijar(s); return s; };
  async function iniciarSesion(correo, password) { return activar(await autenticar(correo, password)); }

  async function cerrarToken(token) {
    try { await pedir('/auth/v1/logout?scope=local', { metodo: 'POST', token }); } catch { /* el token local ya se descartó */ }
  }

  /** Cierra la sesión: descarta lo local de inmediato y revoca el refresh token en GoTrue. */
  async function cerrarSesion() {
    const previa = sesion;
    fijar(null);
    if (previa) await cerrarToken(previa.access_token);
  }

  async function refrescar() {
    if (!sesion) throw new ErrorSesim('No hay sesión.', { codigo: 'sin_sesion' });
    if (refrescando) return refrescando;
    const rt = sesion.refresh_token;
    refrescando = (async () => {
      const r = await pedir('/auth/v1/token?grant_type=refresh_token', { metodo: 'POST', cuerpo: { refresh_token: rt } });
      if (!r.ok) {
        fijar(null);
        throw new ErrorSesim('Su sesión expiró. Inicie sesión de nuevo.', { status: r.status, codigo: 'sesion_expirada' });
      }
      const t = r.datos;
      fijar({ ...sesion, access_token: t.access_token, refresh_token: t.refresh_token, expires_at: t.expires_at ?? ahora() + (t.expires_in ?? 3600) });
      return sesion;
    })().finally(() => { refrescando = null; });
    return refrescando;
  }

  async function tokenVigente() {
    if (!sesion) throw new ErrorSesim('Inicie sesión para continuar.', { codigo: 'sin_sesion' });
    if (sesion.expires_at - ahora() < MARGEN_SEG) await refrescar();
    return sesion.access_token;
  }

  /**
   * Revalida una sesión guardada contra el servidor (token vigente + perfil actual).
   * Lo que haya en localStorage NO se confía: rol y estado salen de api.mi_perfil.
   * Devuelve la sesión o null; si el servidor la rechaza (expirada, baja, sin perfil) la descarta;
   * si no hay conexión, la conserva sin activarla.
   */
  async function restaurar() {
    if (!sesion) return null;
    try {
      const token = await tokenVigente();
      const perfil = await leerMiPerfil(token);
      fijar({ ...sesion, perfil });
      return sesion;
    } catch (e) {
      if (e.codigo !== 'red' && e.codigo !== 'sin_config') fijar(null);
      return null;
    }
  }

  async function llamar(ruta, { mensajeServidor = false, ...opts } = {}) {
    exigirConfig();
    let token = await tokenVigente();
    let r = await pedir(ruta, { ...opts, token });
    if (r.status === 401 && sesion) {
      token = (await refrescar()).access_token;
      r = await pedir(ruta, { ...opts, token });
      if (r.status === 401) {
        fijar(null);
        throw new ErrorSesim('Su sesión expiró. Inicie sesión de nuevo.', { status: 401, codigo: 'sesion_expirada' });
      }
    }
    if (!r.ok) {
      const d = r.datos && typeof r.datos === 'object' ? r.datos : {};
      const det = Array.isArray(d.detail) ? d.detail.map((x) => x?.msg ?? JSON.stringify(x)).join('; ') : d.detail;
      const msg = describirFallaServidor(r.status, r.datos) || d.message || det || (typeof r.datos === 'string' ? r.datos : '') || `Error ${r.status}`;
      throw new ErrorSesim(r.status === 403 && !mensajeServidor ? 'No tiene permiso para esta operación.' : msg, { status: r.status, codigo: d.code || (typeof d.detail === 'string' ? d.detail : null) });
    }
    return r.datos;
  }

  /** Lectura/escritura sobre las vistas del esquema `api` (RLS decide qué ve y qué puede). */
  const rest = (tabla, { query = '', metodo = 'GET', cuerpo, extra } = {}) =>
    llamar(`/rest/v1/${tabla}${query ? `?${query}` : ''}`, { metodo, cuerpo, esquema: 'api', extra });

  /**
   * Lectura de un catálogo del esquema `api` (PostgREST). Funciona CON o SIN sesión:
   *  - con sesión usa el token del usuario (la RLS decide qué rol ve qué);
   *  - sin sesión (o si expiró) lee como `anon`, que solo ve lo público (migración 215).
   * Pagina de a 1000 filas (tope por omisión de PostgREST) para no truncar en silencio.
   */
  const leer = async (tabla, { query = 'select=*' } = {}) => {
    exigirConfig();
    const TAM = 1000;
    const filas = [];
    for (let desde = 0; ; desde += TAM) {
      const ruta = `/rest/v1/${tabla}?${query}`;
      const extra = { Range: `${desde}-${desde + TAM - 1}`, 'Range-Unit': 'items' };
      let pagina;
      try {
        if (!sesion) throw new ErrorSesim('sin sesión', { codigo: 'sin_sesion' });
        pagina = await llamar(ruta, { esquema: 'api', extra });
      } catch (e) {
        if (e.codigo !== 'sin_sesion' && e.codigo !== 'sesion_expirada') throw e;
        const r = await pedir(ruta, { token: anonKey, esquema: 'api', extra });
        if (!r.ok) {
          const msg = describirFallaServidor(r.status, r.datos) || r.datos?.message || `Error ${r.status}`;
          throw new ErrorSesim(`No se pudo leer ${tabla}: ${msg}`, { status: r.status, codigo: r.datos?.code ?? null });
        }
        pagina = r.datos;
      }
      if (!Array.isArray(pagina)) throw new ErrorSesim(`Respuesta inesperada al leer ${tabla}.`, { codigo: 'respuesta' });
      filas.push(...pagina);
      if (pagina.length < TAM) return filas;
    }
  };

  /**
   * Llamada a una función de escritura del esquema `api` (Ciclo 4): POST /rest/v1/rpc/<nombre>.
   * La función decide por rol y devuelve un mensaje claro (permiso, compuerta, cuatro ojos); aquí se conserva tal cual.
   */
  const rpc = (nombre, args = {}) =>
    llamar(`/rest/v1/rpc/${nombre}`, { metodo: 'POST', cuerpo: args, esquema: 'api', mensajeServidor: true });

  /**
   * Lectura vía función del esquema `api` (POST /rest/v1/rpc/<nombre>) CON o SIN sesión, igual que `leer`:
   * con sesión usa el token del perfil (la RLS decide qué capas ve); sin sesión lee como `anon` (solo lo público).
   * Ciclo 9: api.geojson_capa(p_capa).
   */
  const leerRpc = async (nombre, args = {}) => {
    exigirConfig();
    const ruta = `/rest/v1/rpc/${nombre}`;
    try {
      if (!sesion) throw new ErrorSesim('sin sesión', { codigo: 'sin_sesion' });
      return await llamar(ruta, { metodo: 'POST', cuerpo: args, esquema: 'api', mensajeServidor: true });
    } catch (e) {
      if (e.codigo !== 'sin_sesion' && e.codigo !== 'sesion_expirada') throw e;
      const r = await pedir(ruta, { metodo: 'POST', cuerpo: args, token: anonKey, esquema: 'api' });
      if (!r.ok) {
        const msg = describirFallaServidor(r.status, r.datos) || r.datos?.message || `Error ${r.status}`;
        throw new ErrorSesim(`No se pudo leer ${nombre}: ${msg}`, { status: r.status, codigo: r.datos?.code ?? null });
      }
      return r.datos;
    }
  };

  /** Llamada a servicio-procesos SIN sesión (canje de invitación: la persona aún no tiene cuenta). */
  const procesosPublico = async (ruta, { metodo = 'GET', cuerpo } = {}) => {
    const r = await pedir(ruta, { metodo, cuerpo, raiz: baseProcesos });
    if (!r.ok) {
      const d = r.datos && typeof r.datos === 'object' ? r.datos : {};
      const det = Array.isArray(d.detail) ? d.detail.map((x) => x?.msg ?? JSON.stringify(x)).join('; ') : d.detail;
      throw new ErrorSesim(describirFallaServidor(r.status, r.datos) || (typeof det === 'string' ? det : `Error ${r.status}`), { status: r.status, codigo: typeof d.detail === 'string' ? d.detail : null });
    }
    return r.datos;
  };

  /** Llamada a servicio-procesos (alta de usuarios, cargas). `mensajeServidor`: conserva el texto del servidor también en un 403 (cuatro ojos, etc.). */
  const procesos = (ruta, { metodo = 'POST', cuerpo, mensajeServidor = false } = {}) => llamar(ruta, { metodo, cuerpo, raiz: baseProcesos, mensajeServidor });

  /**
   * Sube un archivo (multipart) a servicio-procesos con la sesión de la persona (Bloque A: ingesta de capas).
   * `campos` van como campos del formulario y `query` como parámetros de la URL. El servicio verifica el JWT y la base decide
   * quién puede; el texto de error que devuelve el servidor ya está en español y se conserva tal cual.
   */
  const procesosArchivo = async (ruta, archivo, { campos = {}, query = '' } = {}) => {
    exigirConfig();
    const fd = new FormData();
    fd.append('archivo', archivo, archivo.name);
    Object.entries(campos).forEach(([k, v]) => { if (v !== null && v !== undefined && v !== '') fd.append(k, v); });
    const enviar = async (token) => {
      try {
        return await fetchImpl(baseProcesos + ruta + query, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
      } catch {
        throw new ErrorSesim('No se pudo conectar con el servicio de procesos. Verifique que el backend esté en marcha.', { codigo: 'red' });
      }
    };
    let r = await enviar(await tokenVigente());
    if (r.status === 401 && sesion) r = await enviar((await refrescar()).access_token);
    const texto = await r.text();
    let datos = null;
    if (texto) { try { datos = JSON.parse(texto); } catch { datos = texto; } }
    if (!r.ok) {
      const d = datos && typeof datos === 'object' ? datos : {};
      const det = Array.isArray(d.detail) ? d.detail.map((x) => x?.msg ?? JSON.stringify(x)).join('; ') : d.detail;
      const msg = r.status === 413 ? 'El archivo es demasiado grande para el servidor.'
        : r.status === 401 ? 'Su sesión expiró. Inicie sesión de nuevo.'
        : (typeof det === 'string' && det ? det.replace(/^(archivo_no_valido|formato_no_soportado|archivo_demasiado_grande):\s*/, '') : `Error ${r.status}`);
      throw new ErrorSesim(msg, { status: r.status, codigo: typeof d.detail === 'string' ? d.detail.split(':')[0] : null });
    }
    return datos;
  };

  /** Alta DIRECTA de cuenta (solo Administrador Titular; la valida servicio-procesos). */
  const altaUsuario = ({ correo, password, nombre, rol, ambito = 'estatal', cve_mun = null, dependencia = null }) =>
    procesos('/admin/alta-usuario', { cuerpo: { correo, password, nombre, rol, ambito, cve_mun, dependencia } });

  /** Baja/reactivación lógica (UPDATE de api.perfil.activo; la RLS exige Administrador/Titular y el trigger bloquea la cuenta en GoTrue). */
  const cambiarActivo = async (idPerfil, activo) => {
    const filas = await rest('perfil', { query: `id=eq.${encodeURIComponent(idPerfil)}`, metodo: 'PATCH', cuerpo: { activo }, extra: { Prefer: 'return=representation' } });
    // PostgREST responde 200 con [] cuando la RLS filtra la fila: para el usuario eso es "sin permiso".
    if (!Array.isArray(filas) || filas.length === 0) {
      throw new ErrorSesim('No tiene permiso para esta operación (o el perfil no existe).', { status: 403, codigo: 'sin_filas' });
    }
    return filas;
  };

  /** Sube un archivo a Supabase Storage con la sesión de la persona (las políticas del bucket deciden). */
  async function subirObjeto(bucket, ruta, archivo, mime) {
    exigirConfig();
    const token = await tokenVigente();
    let r;
    try {
      r = await fetchImpl(`${base}/storage/v1/object/${bucket}/${ruta.split('/').map(encodeURIComponent).join('/')}`, {
        method: 'POST', headers: { apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': mime, 'x-upsert': 'false' }, body: archivo,
      });
    } catch {
      throw new ErrorSesim('No se pudo conectar con el servidor. Verifique que el backend esté en marcha.', { codigo: 'red' });
    }
    if (!r.ok) {
      let d = {}; try { d = await r.json(); } catch { /* sin cuerpo */ }
      const msg = r.status === 400 || r.status === 403
        ? 'No se pudo subir el archivo: la medición no es suya, no está en borrador o devuelta, o el archivo no cumple (PDF, JPG o PNG de hasta 10 MB).'
        : (d.message || d.error || `No se pudo subir el archivo (${r.status}).`);
      throw new ErrorSesim(msg, { status: r.status, codigo: d.error || 'subida' });
    }
    return true;
  }

  /** Enlace directo a un archivo de un bucket PÚBLICO (p. ej. `instrumentos`): no necesita sesión ni firma. */
  function urlPublica(bucket, ruta) {
    return `${base}/storage/v1/object/public/${bucket}/${ruta.split('/').map(encodeURIComponent).join('/')}`;
  }

  /** Enlace temporal para abrir un archivo privado (la política de lectura del bucket decide quién puede). */
  async function urlFirmada(bucket, ruta, segundos = 300) {
    const d = await llamar(`/storage/v1/object/sign/${bucket}/${ruta.split('/').map(encodeURIComponent).join('/')}`, { metodo: 'POST', cuerpo: { expiresIn: segundos } });
    const rel = d?.signedURL ?? d?.signedUrl;
    if (!rel) throw new ErrorSesim('No se pudo generar el enlace del archivo.', { codigo: 'firma' });
    return `${base}/storage/v1${rel.startsWith('/') ? '' : '/'}${rel}`;
  }


  /**
   * Recuperación de contraseña (GoTrue). Pide el correo de recuperación; `redirectTo` es la dirección a la que GoTrue
   * regresa a la persona (debe estar en su lista de redirecciones permitidas). Un correo que no existe responde 200
   * igual, así que aquí no hay forma de saber si la cuenta existe.
   */
  async function solicitarRecuperacion(correo, redirectTo) {
    exigirConfig();
    const q = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : '';
    const r = await pedir(`/auth/v1/recover${q}`, { metodo: 'POST', cuerpo: { email: String(correo).trim() } });
    if (r.ok) return true;
    const f = clasificarFallaSolicitud(r);
    throw new ErrorSesim(f.mensaje, { status: r.status, codigo: f.codigo });
  }

  /**
   * Fija la nueva contraseña con el token de la sesión de recuperación (PUT /auth/v1/user) y revoca esa sesión.
   * El token NO se guarda como sesión de SESIM: la persona vuelve a iniciar sesión con su contraseña nueva.
   */
  async function restablecerContrasena(accessToken, password) {
    exigirConfig();
    const r = await pedir('/auth/v1/user', { metodo: 'PUT', cuerpo: { password }, token: accessToken });
    if (!r.ok) {
      const f = clasificarFallaRestablecer(r);
      throw new ErrorSesim(f.mensaje, { status: r.status, codigo: f.codigo });
    }
    await cerrarToken(accessToken);
    return true;
  }

  return {
    configurado,
    autenticar,
    activar,
    iniciarSesion,
    cerrarSesion,
    cerrarToken,
    refrescar,
    restaurar,
    rest,
    leer,
    leerRpc,
    rpc,
    procesos,
    procesosArchivo,
    procesosPublico,
    solicitarRecuperacion,
    restablecerContrasena,
    altaUsuario,
    cambiarActivo,
    subirObjeto,
    urlFirmada,
    urlPublica,
    sesionGuardada: () => sesion,
    suscribir: (fn) => { oyentes.add(fn); return () => oyentes.delete(fn); },
    releer: () => { sesion = leerAlmacen(); },
  };
}

const env = import.meta.env ?? {};
export const backend = crearCliente({
  url: env.VITE_SUPABASE_URL ?? '',
  anonKey: env.VITE_SUPABASE_ANON_KEY ?? '',
  procesosUrl: env.VITE_PROCESOS_URL ?? '',
});
