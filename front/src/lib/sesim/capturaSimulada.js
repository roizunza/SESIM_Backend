/**
 * Captura de mediciones por el Administrador y revisión del Titular — SIMULACIÓN de pantalla (Bloque 2 de la maqueta v4).
 *
 * Reglas puras, sin React ni red. NADA de esto se guarda en la base: el estado vive en memoria y se pierde al recargar.
 * Existe para cerrar el diseño y el flujo del front antes del backend; cuando el backend exista (anexo único, funciones de
 * medición para el Administrador, plazo de 10 días para mediciones) se sustituye `tienda` por llamadas al servidor.
 *
 * Decisiones de Rocío que recoge (20 y 21-dic-2026):
 *  · El Administrador captura y envía; el Titular valida, devuelve con nota (obligatoria) o publica. Quien captura no valida.
 *  · Un solo anexo respalda todo lo declarado; quien captura dice qué cubre: «con dato», «sin dato» (con motivo) o «no lo cubre».
 *  · Una devolución da 10 días hábiles; si se reenvía y se vuelve a devolver, otros 10.
 *  · El periodo lo elige quien captura.
 *  · Quién publica en definitiva sigue PENDIENTE de la Secretaría: aquí «Publicar» es solo del Titular de forma provisional.
 * Regla ya vigente en el código (unidadEstatal.js): un indicador estatal se captura solo en «Estado» (04); los demás, nunca en el 04.
 * No se aplica el calendario de días inhábiles (core.dia_inhabil): solo se saltan sábados y domingos.
 */
import { validarValor } from './validacionesUnidad';

export const PLAZO_DIAS_HABILES = 10;
export const ID_ESTADO = '04';
export const TIPOS_PERIODO = ['anual', 'semestral', 'trimestral', 'mensual'];
export const CORTES = { anual: 1, semestral: 2, trimestral: 4, mensual: 12 };
export const ROTULO_ESTADO = { borrador: 'Borrador', revision: 'En revisión', devuelta: 'Devuelta', validada: 'Validada', publicada: 'Publicada' };
export const TIPOS_ARCHIVO = ['application/pdf', 'image/jpeg', 'image/png'];
export const MAX_ARCHIVO = 10 * 1024 * 1024;
export const ESTADOS_EDITABLES = ['borrador', 'devuelta'];

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export function sumarHabiles(desde, n) {
  const d = new Date(desde);
  let falta = n;
  while (falta > 0) { d.setDate(d.getDate() + 1); const s = d.getDay(); if (s !== 0 && s !== 6) falta -= 1; }
  return d;
}

export const fFecha = (iso) => { const d = new Date(iso); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };

/** Periodo elegido por quien captura. Devuelve null si no es válido (la base admite años 2000–2100). */
export function periodoDe({ tipo, anio, corte }) {
  const a = Number(anio); const c = Number(corte);
  if (!TIPOS_PERIODO.includes(tipo) || !Number.isInteger(a) || a < 2000 || a > 2100) return null;
  if (!Number.isInteger(c) || c < 1 || c > CORTES[tipo]) return null;
  const clave = `${a}-${tipo}-${c}`;
  const etiqueta = tipo === 'anual' ? `${a}` : tipo === 'semestral' ? `${c}.º semestre ${a}` : tipo === 'trimestral' ? `${c}.º trimestre ${a}` : `${MESES[c - 1]} ${a}`;
  return { tipo, anio: a, corte: c, clave, etiqueta };
}

export const claveRegistro = (idIndicador, idUnidad, periodo) => `${idIndicador}|${idUnidad}|${periodo.clave}`;

/** Indicadores que admiten captura: aprobados y activos (la base solo deja medir los aprobados). */
export const indicadoresMedibles = (indicadores) => (indicadores ?? []).filter((i) => i.estatus_aprobado === true && i.activo !== false);

/** Unidades en las que se captura un indicador: solo el Estado si es estatal; los municipios si no (regla de unidadEstatal.js). */
export function unidadesDeCaptura(indicador, municipios) {
  if (indicador?.nivel_estatal === true) return [{ id: ID_ESTADO, nombre: 'Estado de Campeche', nivel: 'estado' }];
  return [...(municipios ?? [])].sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

/** Estado vacío de la simulación. */
export const estadoInicial = () => ({ registros: {} });

/**
 * Guarda como borrador o envía al Titular lo que el Administrador declaró.
 * `datos`: { indicador, periodo, items: [{ unidad, nombreUnidad, cobertura: 'dato'|'sin', valor, motivo }], anexo: { nombre, huella, bytes, tipoMime }, capa: { idCapa, cuantificacion } | null, enviar }
 * Devuelve { estado, errores: [texto] } (con errores no cambia nada).
 */
export function guardarLote(estado, datos, { ahora = new Date(), rol = 'administrador' } = {}) {
  const errores = [];
  const { indicador, periodo, items = [], anexo = null, capa = null, enviar = false } = datos;
  if (rol !== 'administrador') errores.push('Solo el Administrador captura mediciones; el Titular las revisa.');
  if (!indicador || indicador.estatus_aprobado !== true) errores.push('Solo se miden indicadores aprobados.');
  if (!periodo) errores.push('Elige un periodo válido.');
  if (!items.length) errores.push('Marca al menos una unidad con dato o sin dato.');
  if (errores.length) return { estado, errores };
  items.forEach((it) => {
    if (it.cobertura === 'dato') {
      const v = validarValor(indicador.unidad_medida, it.valor);
      if (!v.ok) errores.push(`${it.nombreUnidad ?? it.unidad}: ${v.mensaje}`);
    } else if (it.cobertura === 'sin') {
      if (!String(it.motivo ?? '').trim()) errores.push(`${it.nombreUnidad ?? it.unidad}: explica el motivo por el que no hay dato.`);
    } else errores.push(`${it.nombreUnidad ?? it.unidad}: elige «con dato» o «sin dato».`);
    const previo = estado.registros[claveRegistro(indicador.id, it.unidad, periodo)];
    if (previo && !ESTADOS_EDITABLES.includes(previo.estado)) errores.push(`${it.nombreUnidad ?? it.unidad}: ya está «${ROTULO_ESTADO[previo.estado].toLowerCase()}» y no se puede cambiar.`);
    if (previo?.estado === 'devuelta' && vencida(previo, ahora)) errores.push(`${it.nombreUnidad ?? it.unidad}: el plazo de la devolución venció el ${fFecha(previo.limite)}; el Titular debe reabrirlo para poder reenviar.`);
  });
  if (anexo && (!TIPOS_ARCHIVO.includes(anexo.tipoMime) || anexo.bytes > MAX_ARCHIVO)) errores.push('El anexo debe ser PDF, JPG o PNG de hasta 10 MB.');
  if (enviar && !anexo) errores.push('Sin anexo no se puede enviar al Titular: sube el archivo que respalda los datos.');
  if (capa && !String(capa.cuantificacion ?? '').trim()) errores.push('Si el valor sale de una capa, explica la cuantificación: cómo se obtuvo.');
  if (capa && !capa.idCapa) errores.push('Elige la capa de donde sale el valor.');
  if (errores.length) return { estado, errores };
  const cobertura = {
    con: items.filter((i) => i.cobertura === 'dato').map((i) => i.unidad),
    sin: items.filter((i) => i.cobertura === 'sin').map((i) => i.unidad),
    nc: (datos.noCubiertas ?? []),
  };
  const registros = { ...estado.registros };
  items.forEach((it) => {
    const k = claveRegistro(indicador.id, it.unidad, periodo);
    const previo = registros[k];
    registros[k] = {
      clave: k, idIndicador: indicador.id, unidad: it.unidad, nombreUnidad: it.nombreUnidad ?? it.unidad, periodo,
      estado: enviar ? 'revision' : (previo?.estado === 'devuelta' ? 'devuelta' : 'borrador'),
      valor: it.cobertura === 'dato' ? Number(String(it.valor).replace(',', '.')) : null,
      sinDato: it.cobertura === 'sin', motivo: it.cobertura === 'sin' ? String(it.motivo).trim() : '',
      anexo, capa, cobertura,
      nota: previo?.nota ?? '', devs: previo?.devs ?? 0, limite: enviar ? null : (previo?.limite ?? null),
      actualizado: new Date(ahora).toISOString(),
    };
  });
  return { estado: { ...estado, registros }, errores: [] };
}

export const vencida = (reg, ahora = new Date()) => reg?.estado === 'devuelta' && !!reg.limite && new Date(ahora) > new Date(reg.limite);

/**
 * Decisiones del Titular sobre un registro. acciones: 'validar' | 'devolver' | 'publicar' | 'reabrir'.
 * Devolver exige nota. Reabrir solo si el plazo está vencido.
 */
export function decidir(estado, clave, accion, { rol = 'titular', nota = '', ahora = new Date() } = {}) {
  const reg = estado.registros[clave];
  if (rol !== 'titular') return { estado, errores: ['Solo el Titular valida, devuelve, publica o reabre plazos.'] };
  if (!reg) return { estado, errores: ['No se encontró el registro.'] };
  let nuevo;
  if (accion === 'validar') {
    if (reg.estado !== 'revision') return { estado, errores: ['Solo se valida lo que está en revisión.'] };
    nuevo = { ...reg, estado: 'validada' };
  } else if (accion === 'devolver') {
    if (reg.estado !== 'revision') return { estado, errores: ['Solo se devuelve lo que está en revisión.'] };
    if (!String(nota).trim()) return { estado, errores: ['Devolver exige una nota con el motivo.'] };
    nuevo = { ...reg, estado: 'devuelta', nota: String(nota).trim(), devs: reg.devs + 1, limite: sumarHabiles(ahora, PLAZO_DIAS_HABILES).toISOString() };
  } else if (accion === 'publicar') {
    if (reg.estado !== 'validada') return { estado, errores: ['Solo se publica lo que ya está validado.'] };
    nuevo = { ...reg, estado: 'publicada' };
  } else if (accion === 'reabrir') {
    if (!vencida(reg, ahora)) return { estado, errores: ['Solo se reabre un plazo vencido.'] };
    nuevo = { ...reg, limite: sumarHabiles(ahora, PLAZO_DIAS_HABILES).toISOString() };
  } else return { estado, errores: ['Acción desconocida.'] };
  return { estado: { ...estado, registros: { ...estado.registros, [clave]: nuevo } }, errores: [] };
}

/** Solo para la simulación: hace que el plazo de una devolución ya haya vencido. */
export function simularVencido(estado, clave, ahora = new Date()) {
  const reg = estado.registros[clave];
  if (!reg || reg.estado !== 'devuelta') return estado;
  const ayer = new Date(ahora); ayer.setDate(ayer.getDate() - 1);
  return { ...estado, registros: { ...estado.registros, [clave]: { ...reg, limite: ayer.toISOString() } } };
}

/** Estado de una celda de la matriz (indicador × unidad × periodo); `null` si aún no hay nada capturado. */
export const celda = (estado, idIndicador, idUnidad, periodo) => estado.registros[claveRegistro(idIndicador, idUnidad, periodo)] ?? null;

/** Registros de un indicador en un periodo, en orden de unidad. */
export const registrosDe = (estado, idIndicador, periodo) => Object.values(estado.registros)
  .filter((r) => r.idIndicador === idIndicador && r.periodo.clave === periodo.clave)
  .sort((a, b) => String(a.unidad).localeCompare(String(b.unidad)));

/** Conteo por estado de los registros de un periodo (para la cabecera de la matriz). */
export function resumenPeriodo(estado, periodo) {
  const r = { borrador: 0, revision: 0, devuelta: 0, validada: 0, publicada: 0 };
  Object.values(estado.registros).filter((x) => x.periodo.clave === periodo.clave).forEach((x) => { r[x.estado] += 1; });
  return r;
}

/** Tienda mínima en memoria (patrón suscribir/leer, compatible con useSyncExternalStore). */
export function crearTienda() {
  let estado = estadoInicial();
  const oyentes = new Set();
  return {
    leer: () => estado,
    suscribir: (fn) => { oyentes.add(fn); return () => oyentes.delete(fn); },
    poner: (nuevo) => { if (nuevo !== estado) { estado = nuevo; oyentes.forEach((f) => f()); } },
    reiniciar: () => { estado = estadoInicial(); oyentes.forEach((f) => f()); },
  };
}
export const tienda = crearTienda();
