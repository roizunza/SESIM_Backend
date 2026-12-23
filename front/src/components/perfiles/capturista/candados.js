/**
 * Candados del flujo de captura de capas.
 *
 * MODO_REVISION_DISENO se lee de VITE_MODO_REVISION_DISENO y está APAGADO por defecto (candados activos):
 *   · apagado (por defecto) → el botón «Siguiente» del asistente de capas se bloquea hasta que el paso esté completo.
 *   · 'true'                → «Siguiente» queda abierto para recorrer todos los pasos sin cumplir los requisitos
 *                             (guardar y enviar siguen exigiendo todo). Solo para revisar el diseño; nunca en producción.
 */
export const MODO_REVISION_DISENO = import.meta.env?.VITE_MODO_REVISION_DISENO === 'true';
