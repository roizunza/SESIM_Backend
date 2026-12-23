/**
 * Marca de «acaba de iniciar sesión»: la guía de cada perfil se abre en CADA inicio de sesión (decisión L2 de Rocío, 12-dic).
 *
 *  · `activarSesion` (el paso 2 del acceso, tras aceptar las políticas) llama a `marcarEntrada()`.
 *  · Cada layout de perfil abre su guía mientras `entradaPendiente()` sea verdadero y llama a `consumirEntrada()` al cerrarla
 *    (con «Omitir», Esc o al terminar). Recargar la página con la guía abierta la vuelve a abrir; una vez cerrada, no vuelve
 *    hasta el siguiente inicio de sesión.
 *  · Restaurar una sesión ya guardada (abrir o recargar la página) NO marca nada: solo cuenta el inicio de sesión.
 *  · Se guarda en `sessionStorage` (por pestaña); si el navegador lo impide, queda en memoria.
 */
const CLAVE = 'sesim.sesion.guia-pendiente.v1';
let enMemoria = false;

const almacen = () => { try { return window.sessionStorage; } catch { return null; } };

export function marcarEntrada() {
  enMemoria = true;
  try { almacen()?.setItem(CLAVE, '1'); } catch { /* sin almacenamiento: basta la memoria */ }
}

export function entradaPendiente() {
  if (enMemoria) return true;
  try { return almacen()?.getItem(CLAVE) === '1'; } catch { return false; }
}

export function consumirEntrada() {
  enMemoria = false;
  try { almacen()?.removeItem(CLAVE); } catch { /* nada */ }
}
