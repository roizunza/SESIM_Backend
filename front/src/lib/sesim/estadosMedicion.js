/**
 * Estados de una medición y su rótulo/color (los mismos cinco de core.medicion_indicador, D-04).
 * Antes vivían en operacion.js (sustituto local); se separan para que las pantallas reales no dependan de él.
 * operacion.js los re-exporta para no romper lo que todavía los importa.
 * Los colores son variables de la paleta (sin hexadecimales sueltos).
 */
export const ESTADOS = ['borrador', 'revision', 'rechazado', 'vigente_admin', 'vigente_publico'];
export const ETIQUETA_ESTADO = {
  borrador: 'Borrador',
  revision: 'En revisión',
  rechazado: 'Rechazado',
  vigente_admin: 'Validado (uso interno)',
  vigente_publico: 'Publicado',
};
// Colores solo de la paleta institucional (variables CSS; sirven también en style={{ background }}). Sin rojo/verde de semáforo:
// el estado se entiende por su ROTULO (ETIQUETA_ESTADO), el color solo ayuda a distinguirlos a primera vista.
export const COLOR_ESTADO = {
  borrador: 'var(--pal-gris-oscuro)',
  revision: 'var(--pal-est-5)',
  rechazado: 'var(--pal-guinda-inst)',
  vigente_admin: 'color-mix(in srgb, var(--pal-est-3) 75%, black)',
  vigente_publico: 'var(--pal-verde)',
};
