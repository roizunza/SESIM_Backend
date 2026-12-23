/**
 * Recuperación de contraseña por correo (GoTrue). Lógica pura, sin red ni DOM, para poder probarla sola.
 *
 * Flujo (el servidor es GoTrue; SESIM no escribe código propio de recuperación):
 *  1. /admin  → POST /auth/v1/recover?redirect_to=<origen>/restablecer-contrasena  {email}
 *  2. GoTrue manda el correo con un enlace a /auth/v1/verify; al verificarlo redirige a /restablecer-contrasena
 *     con la sesión de recuperación en el FRAGMENTO de la URL (#access_token=…&type=recovery) o, si el enlace
 *     no sirve, con el error (#error=access_denied&error_code=otp_expired…).
 *  3. /restablecer-contrasena → PUT /auth/v1/user {password} con ese token, y se revoca la sesión de recuperación.
 * La sesión de recuperación NUNCA se guarda como sesión de SESIM: vive en memoria solo mientras se llena el formulario.
 */
import { RUTAS } from '../rutas.js';

/** Misma regla que el canje de invitación (/invitacion) y que el servicio de procesos. */
export const MINIMO_CONTRASENA = 10;

export const MENSAJE_SOLICITUD_NEUTRO =
  'Si el correo está registrado en el SESIM, enviaremos un enlace para restablecer la contraseña. Revise su bandeja de entrada y la carpeta de correo no deseado.';

/** Devuelve el texto del error, o '' si la nueva contraseña cumple las reglas (mínimo 10 caracteres y coincidencia). */
export function validarContrasenaNueva(password, repite) {
  if (String(password ?? '').length < MINIMO_CONTRASENA) return `La contraseña debe tener al menos ${MINIMO_CONTRASENA} caracteres.`;
  if (password !== repite) return 'Las contraseñas no coinciden.';
  return '';
}

/** Validación mínima del formato; la existencia de la cuenta nunca se revela. */
export function correoValido(correo) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(correo ?? '').trim());
}

/** Dirección a la que GoTrue debe regresar a la persona tras verificar el enlace. */
export const urlRestablecer = (origen) => `${String(origen ?? '').replace(/\/$/, '')}${RUTAS.restablecer}`;

/**
 * Interpreta lo que GoTrue deja en la URL al regresar. Los datos llegan en el fragmento (#…); algunas versiones
 * ponen el error en la consulta (?…), así que se leen ambos y el fragmento manda.
 *  → { estado: 'valido', accessToken } | { estado: 'invalido', motivo: 'vencido' | 'invalido' | 'sin_enlace' }
 */
export function leerEnlaceRecuperacion(hash = '', search = '') {
  const p = new URLSearchParams(String(search).replace(/^\?/, ''));
  for (const [k, v] of new URLSearchParams(String(hash).replace(/^#/, ''))) p.set(k, v);
  if (p.get('error') || p.get('error_code') || p.get('error_description')) {
    return { estado: 'invalido', motivo: p.get('error_code') === 'otp_expired' ? 'vencido' : 'invalido' };
  }
  const token = p.get('access_token');
  if (token && p.get('type') === 'recovery') return { estado: 'valido', accessToken: token };
  return { estado: 'invalido', motivo: 'sin_enlace' };
}

const dato = (r) => (r?.datos && typeof r.datos === 'object' ? r.datos : {});
const codigoDe = (r) => String(dato(r).error_code ?? dato(r).code ?? '');

/** Clasifica la respuesta de /auth/v1/recover. El correo inexistente NO es un error: GoTrue responde 200 igual. */
export function clasificarFallaSolicitud(r) {
  if (r?.status === 429 || codigoDe(r) === 'over_email_send_rate_limit' || codigoDe(r) === 'over_request_rate_limit') {
    return { codigo: 'limite', mensaje: 'Se hicieron demasiadas solicitudes. Espere unos minutos e intente de nuevo.' };
  }
  if (!r || r.status >= 500) return { codigo: 'servidor', mensaje: 'El servicio de correo no está disponible en este momento. Intente más tarde.' };
  return { codigo: 'solicitud', mensaje: 'No se pudo enviar la solicitud. Intente de nuevo.' };
}

/** Clasifica la respuesta de PUT /auth/v1/user. `enlace` = el enlace ya no sirve (vencido o ya usado): hay que pedir otro. */
export function clasificarFallaRestablecer(r) {
  const c = codigoDe(r);
  if (r?.status === 401 || r?.status === 403 || ['bad_jwt', 'no_authorization', 'session_not_found', 'session_expired', 'refresh_token_not_found'].includes(c)) {
    return { codigo: 'enlace', mensaje: 'El enlace ya no es válido: venció o ya se usó. Solicite uno nuevo.' };
  }
  if (c === 'same_password') return { codigo: 'misma', mensaje: 'La nueva contraseña debe ser distinta de la actual.' };
  if (c === 'weak_password') return { codigo: 'debil', mensaje: 'La contraseña no cumple los requisitos de seguridad del servidor. Elija otra.' };
  if (r?.status === 429) return { codigo: 'limite', mensaje: 'Demasiados intentos. Espere un momento e intente de nuevo.' };
  if (!r || r.status >= 500) return { codigo: 'servidor', mensaje: 'El servicio de acceso no está disponible en este momento. Intente más tarde.' };
  return { codigo: 'restablecer', mensaje: 'No se pudo cambiar la contraseña. Intente de nuevo.' };
}
