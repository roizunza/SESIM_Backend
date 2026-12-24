/**
 * Quién puede REABRIR un rechazo vencido o quitado de la lista (regla de Rocío, 22-dic-2026):
 *  · Quien incumplió el plazo (o lo quitó) nunca lo reabre: si el pendiente es suyo, no tiene el botón.
 *  · Capas (las trabaja el Capturista): las reabre un Administrador o el Titular.
 *  · Instrumentos, indicadores y mediciones (las trabaja el Administrador): las reabre solo el Titular.
 * Mediciones: la base (api.fn_reabrir_rechazo, migración 265) ya exige al Titular. Para capas e instrumentos la base (migración 225) todavía deja
 * reabrir a Administrador y Titular sin comparar autor: ajustarla queda en la cola de backend. Esto solo decide qué botón se muestra; no es el candado.
 */
export function puedeReabrir({ rol, idUsuario, fila }) {
  if (!fila || !['vencida', 'descartada'].includes(fila.estado)) return false;
  if (idUsuario && fila.id_destinatario === idUsuario) return false;
  if (fila.objeto_tipo === 'capa') return rol === 'administrador' || rol === 'administrador_titular';
  return rol === 'administrador_titular';
}

/** Texto corto de quién reabre, según el tipo de objeto (para la ayuda de la pantalla). */
export const QUIEN_REABRE = 'Capas: un Administrador o el Titular. Instrumentos y mediciones: solo el Titular. Nunca quien incumplió el plazo.';
