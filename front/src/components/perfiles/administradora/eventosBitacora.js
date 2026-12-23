import { FilePlus2, Send, ShieldCheck, Globe2, CornerUpLeft, RefreshCw, PencilLine, UserRound, BookMarked, FileText, KeyRound, Link2, Trash2 } from 'lucide-react';
import { backend } from '../../../lib/sesim/supabase';

/**
 * Eventos de la bitácora (capas e instrumentos, catálogos, cuentas) traducidos a frases. Los usa la pantalla de la Bitácora y el reporte R1 del Auditor.
 * Es lectura: las tres fuentes son vistas del servidor y la RLS decide qué trae cada perfil.
 */
export const TIPOS = [
  { id: 'todo', titulo: 'Todo' },
  { id: 'capas', titulo: 'Capas' },
  { id: 'actualizaciones', titulo: 'Actualizaciones' },
  { id: 'devoluciones', titulo: 'Devoluciones' },
  { id: 'instrumentos', titulo: 'Instrumentos' },
  { id: 'catalogos', titulo: 'Catálogos y vínculos' },
  { id: 'cuentas', titulo: 'Cuentas e invitaciones' },
];
export const ESTADOS = { borrador: 'Sin enviar', revision: 'En revisión', aprobada: 'Aprobada', devuelta: 'Devuelta' };
export const ROL = { capturista: 'Capturista', administrador: 'Administrador', administrador_titular: 'Administrador Titular', auditor: 'Auditor' };
/** [tercera persona, segunda persona (cuando lo hizo quien mira)] */
export const CUENTA = { alta: ['creó la cuenta de', 'Creaste la cuenta de'], cambio_rol: ['cambió el rol de la cuenta de', 'Cambiaste el rol de la cuenta de'], cambio_ambito: ['cambió el ámbito de la cuenta de', 'Cambiaste el ámbito de la cuenta de'], baja: ['dio de baja la cuenta de', 'Diste de baja la cuenta de'], reactivacion: ['reactivó la cuenta de', 'Reactivaste la cuenta de'] };
export const TABLA = {
  eje_tematico: ['el eje temático', BookMarked], sector: ['el sector', BookMarked], fuente_informacion: ['la fuente de información', BookMarked],
  matriz_instrumento: ['la matriz del instrumento', FileText], indicador_instrumento: ['el vínculo indicador–instrumento', Link2], indicador_eje: ['el vínculo indicador–eje', Link2],
  capa_indicador: ['el vínculo capa–indicador', Link2], invitacion: ['la invitación', KeyRound], indicador: ['el indicador', BookMarked],
};
export const VERBO = { INSERT: ['creó', 'Creaste'], UPDATE: ['modificó', 'Modificaste'], DELETE: ['quitó', 'Quitaste'], CAMBIO_ESTADO: ['cambió el estado de', 'Cambiaste el estado de'] };

/** Quién hizo el evento. Si es la persona que mira, la frase va en segunda persona («Creaste…»). */
const quienDe = (id, nombre, rol, yo) => ({ id: id ?? null, yo: !!id && id === yo, nombre: nombre || 'Sistema', rol: ROL[rol] ?? null });
const dice = (q, tercera, segunda) => (q.yo ? segunda : `${q.nombre} ${tercera}`);

/** api.bitacora_operativa → evento. Capas e instrumentos de todo el equipo. */
export function deOperativa(r, yo) {
  const esInst = r.tabla === 'instrumento_origen';
  const q = quienDe(r.actor_id_usuario, r.actor_nombre, r.rol, yo);
  const obj = esInst ? 'el instrumento' : 'la capa';
  const t = r.titulo && r.titulo !== r.recurso_id ? ` · ${r.titulo}` : '';
  const nuevos = r.datos_nuevos?.metadatos_extra ?? {}; const previos = r.datos_previos?.metadatos_extra ?? {};
  const base = { id: `o-${r.id}`, cuando: r.creado_en, ref: r.recurso_id, titulo: r.titulo, ficha: r.ficha_tecnica, archivo: r.archivos?.principal, quien: q };
  const tipoBase = esInst ? 'instrumentos' : 'capas';
  const v = (tercera, segunda) => `${dice(q, tercera, segunda)} ${obj} ${r.recurso_id}${t}`;
  if (!esInst && nuevos.actualizacion_pendiente && !previos.actualizacion_pendiente) {
    const p = nuevos.actualizacion_pendiente;
    return { ...base, tipo: 'actualizaciones', Icono: RefreshCw, estado: 'revision', frase: `${dice(q, 'propuso', 'Propusiste')} actualizar ${r.recurso_id}${t}`, detalle: `${p.motivo} · ${p.n_elementos_antes ?? '—'} → ${p.n_elementos} elementos`, nota: p.justificacion, notaDe: 'Justificación' };
  }
  if (!esInst && nuevos.ultima_actualizacion_rechazada && !previos.ultima_actualizacion_rechazada) {
    const p = nuevos.ultima_actualizacion_rechazada;
    return { ...base, tipo: 'devoluciones', Icono: CornerUpLeft, estado: 'devuelta', frase: `${dice(q, 'devolvió', 'Devolviste')} la actualización de ${r.recurso_id}${t}`, nota: p.motivo_rechazo, notaDe: 'Motivo' };
  }
  if (!esInst && nuevos.ultima_actualizacion && JSON.stringify(nuevos.ultima_actualizacion) !== JSON.stringify(previos.ultima_actualizacion)) {
    return { ...base, tipo: 'actualizaciones', Icono: ShieldCheck, estado: 'aprobada', frase: `${dice(q, 'aprobó', 'Aprobaste')} la actualización de ${r.recurso_id}${t}`, detalle: `${nuevos.ultima_actualizacion.n_elementos} elementos · corte ${nuevos.ultima_actualizacion.fecha_corte}` };
  }
  switch (r.operacion) {
    case 'nuevo': return { ...base, tipo: tipoBase, Icono: FilePlus2, estado: 'borrador', frase: v('creó', 'Creaste') };
    case 'envio': return { ...base, tipo: tipoBase, Icono: Send, estado: 'revision', frase: `${v('envió', 'Enviaste')} a revisión` };
    case 'aprobacion': return { ...base, tipo: tipoBase, Icono: ShieldCheck, estado: 'aprobada', frase: v('validó', 'Validaste'), nota: r.comentario_admin, notaDe: 'Comentario' };
    case 'publicacion': return { ...base, tipo: tipoBase, Icono: Globe2, estado: 'aprobada', frase: v('publicó', 'Publicaste'), nota: r.comentario_admin, notaDe: 'Comentario' };
    case 'rechazo': return { ...base, tipo: 'devoluciones', Icono: CornerUpLeft, estado: 'devuelta', frase: v('devolvió', 'Devolviste'), nota: r.comentario_admin, notaDe: 'Motivo' };
    case 'despublicacion': return { ...base, tipo: tipoBase, Icono: PencilLine, estado: 'borrador', frase: `${dice(q, 'retiró', 'Retiraste')} del público ${obj} ${r.recurso_id}${t}`, nota: r.comentario_admin, notaDe: 'Motivo' };
    case 'baja': return { ...base, tipo: tipoBase, Icono: Trash2, estado: 'borrador', frase: v('dio de baja', 'Diste de baja') };
    default: return { ...base, tipo: tipoBase, Icono: PencilLine, estado: r.estatus === 'revision' ? 'revision' : r.estatus?.startsWith('vigente') ? 'aprobada' : 'borrador', frase: `${dice(q, 'editó', 'Editaste')} la ficha de ${r.recurso_id}${t}` };
  }
}

/** api.bitacora_catalogos → evento. */
export function deCatalogo(r, yo) {
  const q = quienDe(r.actor_id_usuario, r.actor_nombre, r.rol, yo);
  const [cosa, Icono] = TABLA[r.tabla] ?? [`un registro de ${r.tabla}`, BookMarked];
  const esInv = r.tabla === 'invitacion';
  const nombre = r.titulo && r.titulo !== r.recurso_id ? ` «${r.titulo}»` : ` ${String(r.recurso_id).replace('|', ' ↔ ')}`;
  const [tercera, segunda] = VERBO[r.accion] ?? VERBO.UPDATE;
  return { id: `k-${r.id}`, cuando: r.creado_en, tipo: esInv ? 'cuentas' : 'catalogos', Icono, estado: null, quien: q, ref: r.recurso_id, titulo: r.titulo, frase: `${dice(q, tercera, segunda)} ${cosa}${nombre}` };
}

/** api.bitacora → evento de cuenta. */
export function deCuenta(b, yo) {
  const q = quienDe(b.actor_id_usuario, b.actor_nombre, b.actor_rol, yo);
  const sobre = b.objetivo_id_usuario === yo ? 'tu cuenta' : (b.objetivo_nombre || 'una cuenta');
  const [tercera, segunda] = CUENTA[b.accion] ?? ['hizo un cambio en la cuenta de', 'Hiciste un cambio en la cuenta de'];
  const frase = b.accion === 'acceso' ? `${dice(q, 'inició', 'Iniciaste')} sesión` : `${dice(q, tercera, segunda)} ${sobre}`;
  return { id: `u-${b.id}`, cuando: b.creado_en, tipo: 'cuentas', Icono: UserRound, estado: null, quien: q, frase, ref: b.objetivo_nombre };
}


/** Tope de filas por fuente que pide el reporte R1 (coincide con TOPE_FILAS de lib/sesim/reportes.js). */
const TOPE = 5000;
/** PostgREST devuelve 1000 filas por omisión cuando no se le pide un `limit`: la lectura de cuentas llega a ese tope sin avisar. */
const TOPE_CUENTAS = 1000;

/**
 * Lee las tres fuentes con el tope del reporte y dice cuáles llegaron al tope (para no cortar en silencio).
 * @returns {{ eventos: object[], fallas: string[], topes: string[] }}
 */
export async function cargarEventosAuditoria(yo) {
  const [op, cat, cta] = await Promise.allSettled([
    backend.leer('bitacora_operativa', { query: `select=*&order=creado_en.desc&limit=${TOPE}` }),
    backend.leer('bitacora_catalogos', { query: `select=*&order=creado_en.desc&limit=${TOPE}` }),
    backend.rest('bitacora', { query: `order=creado_en.desc&limit=${TOPE}` }),
  ]);
  const eventos = []; const fallas = []; const topes = [];
  if (op.status === 'fulfilled') { eventos.push(...op.value.map((r) => deOperativa(r, yo))); if (op.value.length >= TOPE) topes.push(`capas e instrumentos (${TOPE} filas)`); } else fallas.push(`capas e instrumentos (${op.reason?.message})`);
  if (cat.status === 'fulfilled') { eventos.push(...cat.value.map((r) => deCatalogo(r, yo))); if (cat.value.length >= TOPE) topes.push(`catálogos y vínculos (${TOPE} filas)`); } else fallas.push(`catálogos (${cat.reason?.message})`);
  if (cta.status === 'fulfilled') { eventos.push(...cta.value.map((r) => deCuenta(r, yo))); if (cta.value.length >= TOPE_CUENTAS) topes.push(`cuentas (${cta.value.length} filas: el servidor entrega ${TOPE_CUENTAS} por omisión)`); } else fallas.push(`cuentas (${cta.reason?.message})`);
  eventos.sort((a, b) => String(b.cuando).localeCompare(String(a.cuando)));
  return { eventos, fallas, topes };
}
