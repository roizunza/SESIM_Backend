/**
 * Sesión y perfiles institucionales (bloque TRANSVERSAL · perfil / usuario).
 *
 * Perfiles canónicos = filas de la tabla `perfil` (id 1..4). El front usa la
 * clave en minúsculas como identificador de código; `id_perfil` es la llave
 * real que tendrá `usuario.id_perfil`.
 *
 * La sesión es REAL (sin simulación): sale de un inicio de sesión contra GoTrue
 * y el perfil de `api.mi_perfil` (ver supabase.js). El front NO guarda una matriz de
 * permisos por perfil: la autorización real la hacen las políticas RLS y las funciones
 * `api.fn_*` (`core.exigir_rol`) del backend; cada módulo del front solo decide qué muestra
 * según `sesion.perfil` (por ejemplo `PERFILES_SEMAFORO`, `reglasMesa.js`).
 */
import { useSyncExternalStore } from 'react';
import { marcarEntrada, consumirEntrada } from './entradaSesion';
import { backend } from './supabase';
import { urlRestablecer } from './recuperacion.js';
import { RUTAS } from '../rutas';

export const PERFILES = {
  capturista: { id_perfil: 1, clave: 'capturista', nombre: 'Capturista' },
  auditor: { id_perfil: 2, clave: 'auditor', nombre: 'Auditor' },
  administrador: { id_perfil: 3, clave: 'administrador', nombre: 'Administrador' },
  administrador_titular: { id_perfil: 4, clave: 'administrador_titular', nombre: 'Administrador Titular' },
};

/** Normaliza nombres heredados (administradora, auditora). */
export function perfilCanonico(valor) {
  const v = String(valor || '').toLowerCase().trim();
  if (v === 'administradora') return 'administrador';
  if (v === 'auditora') return 'auditor';
  if (v === 'titular' || v === 'administrador titular') return 'administrador_titular';
  return PERFILES[v] ? v : null;
}

const oyentes = new Set();

// Restos de la sesión simulada anterior: se eliminan para que NADIE entre con ellos.
try {
  ['sesim_sesion', 'sim_role', 'sim_user_id'].forEach((k) => globalThis.localStorage?.removeItem(k));
} catch {
  /* almacenamiento no disponible */
}

/** Proyección de la sesión del backend a lo que consume la interfaz. */
function proyectar(s) {
  if (!s) return null;
  const p = s.perfil;
  const perfil = perfilCanonico(p.rol);
  if (!perfil) return null;
  return {
    id: s.usuario.id, // = auth.users.id = core.perfil.id_usuario
    correo: s.usuario.correo,
    nombre: p.nombre,
    perfil,
    id_perfil: PERFILES[perfil].id_perfil,
    // Ámbito del capturista: municipal -> '04'+cve_mun; estatal -> null (hoy todo es estatal).
    id_unidad: p.ambito === 'municipal' && p.cve_mun ? `04${p.cve_mun}` : null,
    dependencia: p.dependencia ?? null,
    inicio: s.inicio,
  };
}

// La sesión guardada NO se confía: hasta que el servidor la revalida (token y perfil
// actuales) `actual` es null y `verificando` es true (las rutas internas esperan).
let actual = null;
let verificando = !!backend.sesionGuardada();

function verificar() {
  verificando = !!backend.sesionGuardada();
  oyentes.forEach((fn) => fn());
  if (!verificando) return Promise.resolve();
  return backend.restaurar().finally(() => {
    verificando = false;
    actual = proyectar(backend.sesionGuardada());
    oyentes.forEach((fn) => fn());
  });
}

backend.suscribir(() => {
  if (verificando) return;
  actual = proyectar(backend.sesionGuardada());
  oyentes.forEach((fn) => fn());
});

verificar();

// Cierre/inicio de sesión en otra pestaña: se relee y se revalida.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== 'sesim_auth') return;
    actual = null;
    backend.releer();
    verificar();
  });
}

/** UUID v4 (crypto.randomUUID con respaldo). */
export function uuid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Paso 1 del acceso: valida correo y contraseña contra GoTrue y el perfil contra la base. No activa la sesión. */
export const autenticar = (correo, password) => backend.autenticar(correo, password);

/**
 * Recuperación de contraseña por correo (GoTrue). La respuesta es la misma exista o no la cuenta, para no revelarlo;
 * el enlace del correo regresa a /restablecer-contrasena (esa dirección debe estar permitida en GoTrue).
 */
export const solicitarRecuperacion = (correo) => backend.solicitarRecuperacion(correo, urlRestablecer(globalThis.location?.origin));

/** Fija la contraseña nueva con el token del enlace de recuperación. No inicia sesión ni guarda ese token. */
export const restablecerContrasena = (accessToken, password) => backend.restablecerContrasena(accessToken, password);

/** Paso 2: activa la sesión ya validada (tras aceptar las políticas de uso). */
export function activarSesion(candidata) {
  salidaVoluntaria = false;
  backend.activar(candidata);
  marcarEntrada(); // la guía de cada perfil se abre en cada inicio de sesión
  return actual;
}

/** Descarta y revoca una sesión validada pero no aceptada. */
export async function descartarCandidata(candidata) {
  try {
    await backend.cerrarToken?.(candidata.access_token);
  } catch {
    /* nada */
  }
}

/**
 * true entre que la persona cierra su sesión y la siguiente página del portal. Las guardas
 * de las rutas internas lo leen para mandar a la portada (y no al inicio de sesión) a quien
 * acaba de salir; quien pide una ruta interna sin haber tenido sesión sigue yendo a /admin.
 */
let salidaVoluntaria = false;

export function cerrarSesion() {
  salidaVoluntaria = true; // antes de avisar a las guardas: ellas deciden a dónde mandar
  consumirEntrada();
  return backend.cerrarSesion();
}

/** A dónde mandan las guardas a quien no tiene sesión: portada si salió por su cuenta, inicio de sesión si no. */
export function destinoSinSesion() {
  return salidaVoluntaria ? RUTAS.inicio : RUTAS.acceso;
}

/** Se llama al llegar a cualquier página del portal: la salida voluntaria ya cumplió su efecto. */
export function olvidarSalidaVoluntaria() {
  salidaVoluntaria = false;
}

export function sesionActual() {
  return actual;
}

/** true mientras el servidor revalida la sesión guardada (al abrir o recargar la página). */
export function useVerificandoSesion() {
  return useSyncExternalStore(
    (fn) => {
      oyentes.add(fn);
      return () => oyentes.delete(fn);
    },
    () => verificando,
  );
}

export function useSesion() {
  return useSyncExternalStore(
    (fn) => {
      oyentes.add(fn);
      return () => oyentes.delete(fn);
    },
    () => actual,
  );
}

/** Perfiles que ven la semaforización (cajón del mapa, Ejecutiva, Técnica y la tabla de indicadores). El Capturista no (decisión de la Secretaría, 10-dic). */
export const PERFILES_SEMAFORO = Object.freeze(['administrador', 'administrador_titular', 'auditor']);

/** Acceso a los módulos institucionales (seguimiento de indicadores): requiere sesión activa. */
export function useAccesoInstitucional() {
  return !!useSesion();
}
