/**
 * Reglas puras del cajón «Datos» (Bloque 3 · Paso 2): captura del Administrador y revisión del Titular sobre mediciones REALES.
 *
 * Sustituyó a `capturaSimulada.js` (la simulación en memoria, ya retirada). Sin React ni red: aquí solo se traduce lo que devuelve el servidor
 * (api.medicion_indicador, api.periodo, api.evidencia_medicion y las devoluciones con plazo de la migración 265) a lo que pinta
 * la pantalla, y se arma el plan de lo que hay que guardar. El servidor vuelve a decidir cada permiso y cada regla: si rechaza algo,
 * su mensaje es el que manda (aquí solo se evita mandar lo que ya se sabe inválido).
 *
 * Decisiones de Rocío que recoge (20, 21 y 23-dic-2026):
 *  · Solo el Administrador captura, guarda y envía; el Titular valida, devuelve con motivo o publica. El Capturista no entra a «Datos».
 *  · Un solo anexo respalda lo declarado: se sube una vez, se registra en la primera medición y se liga a las demás.
 *  · «Con dato» crea una medición con valor; «sin dato» crea una con motivo; «no lo cubre» NO crea nada.
 *  · Cada devolución da 10 días hábiles reales del servidor; vencida o descartada bloquea el reenvío hasta que el Titular reabra.
 *  · El paso «¿el valor sale de una capa?» se retiró: la 265 no tiene dónde guardarlo (pendiente de decisión de Rocío).
 * Regla que sigue viviendo en el front (unidadEstatal.js; la 265 no la valida): un indicador estatal se captura solo en «Estado» (04);
 * los demás, nunca en el 04.
 */
import { validarValor } from './validacionesUnidad';

export const PLAZO_DIAS_HABILES = 10;
export const ID_ESTADO = '04';
export const TIPOS_PERIODO = ['anual', 'semestral', 'trimestral', 'mensual'];
export const CORTES = { anual: 1, semestral: 2, trimestral: 4, mensual: 12 };
export const TIPOS_ARCHIVO = ['application/pdf', 'image/jpeg', 'image/png'];
export const MAX_ARCHIVO = 10 * 1024 * 1024;
/** Tipos de documento del anexo (ejemplos del diccionario de la base: «oficio, reporte, base de datos, fotografía»). Decisión de Rocío, 23-dic-2026. */
// «Documento técnico» (antes «Base de datos», 25-dic-2026): el archivo solo puede ser PDF, JPG o PNG de hasta 10 MB (front, core.evidencia_extension y
// bucket `evidencias` coinciden), así que el rótulo no debe prometer .xlsx ni .csv. tipo_documento es texto libre en la base: los anexos ya guardados con el
// rótulo anterior se siguen mostrando tal cual (CapturaDatos agrega el valor guardado al selector).
export const TIPOS_ANEXO = ['Oficio', 'Reporte', 'Documento técnico', 'Fotografía'];

/** Estado de la base → estado que muestra la pantalla (los mismos cinco rótulos de la maqueta v4). */
export const ESTADO_UI = { borrador: 'borrador', revision: 'revision', rechazado: 'devuelta', vigente_admin: 'validada', vigente_publico: 'publicada' };
export const ROTULO_ESTADO = { borrador: 'Borrador', revision: 'En revisión', devuelta: 'Devuelta', validada: 'Validada', publicada: 'Publicada' };
export const ESTADOS_EDITABLES = ['borrador', 'devuelta'];
/** Seguimientos de una devolución que dejan reenviar (o no tienen seguimiento, como las anteriores a la 265). */
export const SEGUIMIENTO_ABIERTO = ['pendiente', 'retomada'];
export const SEGUIMIENTO_CERRADO_SIN_ATENDER = ['vencida', 'descartada'];

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export const nombreCorte = (tipo, c) => (tipo === 'anual' ? 'Año completo' : tipo === 'semestral' ? `${c}.º semestre` : tipo === 'trimestral' ? `${c}.º trimestre` : MESES[c - 1]);

/** Fecha sin hora (AAAA-MM-DD) tal como viene de la base, sin correrla por zona horaria. */
export function fFecha(d) {
  if (!d) return '—';
  const [a, m, dia] = String(d).slice(0, 10).split('-');
  return `${dia}/${m}/${a}`;
}

/**
 * Periodo elegido por quien captura. Devuelve null si no es válido (la base admite años 2000–2100).
 * `etiquetaServidor` es la que crea core.obtener_o_crear_periodo: «2026», «2026-S1», «2026-T1», «2026-M03».
 * `sub` es el corte tal como lo recibe fn_guardar_medicion (nulo en el anual).
 */
export function periodoDe({ tipo, anio, corte }) {
  const a = Number(anio); const c = Number(corte);
  if (!TIPOS_PERIODO.includes(tipo) || !Number.isInteger(a) || a < 2000 || a > 2100) return null;
  if (!Number.isInteger(c) || c < 1 || c > CORTES[tipo]) return null;
  const etiquetaServidor = tipo === 'anual' ? `${a}` : tipo === 'semestral' ? `${a}-S${c}` : tipo === 'trimestral' ? `${a}-T${c}` : `${a}-M${String(c).padStart(2, '0')}`;
  const etiqueta = tipo === 'anual' ? `${a}` : tipo === 'semestral' ? `${c}.º semestre ${a}` : tipo === 'trimestral' ? `${c}.º trimestre ${a}` : `${MESES[c - 1]} ${a}`;
  return { tipo, anio: a, corte: c, sub: tipo === 'anual' ? null : c, clave: `${a}-${tipo}-${c}`, etiqueta, etiquetaServidor };
}

/** Elección (tipo, año, corte) que corresponde a una fila de api.periodo; null si su etiqueta no es de las que crea el servidor. */
export function eleccionDePeriodo(fila) {
  const et = String(fila?.etiqueta ?? '');
  let m = /^(\d{4})$/.exec(et);
  if (m) return { tipo: 'anual', anio: m[1], corte: 1 };
  m = /^(\d{4})-S([12])$/.exec(et);
  if (m) return { tipo: 'semestral', anio: m[1], corte: Number(m[2]) };
  m = /^(\d{4})-T([1-4])$/.exec(et);
  if (m) return { tipo: 'trimestral', anio: m[1], corte: Number(m[2]) };
  m = /^(\d{4})-M(0[1-9]|1[0-2])$/.exec(et);
  if (m) return { tipo: 'mensual', anio: m[1], corte: Number(m[2]) };
  return null;
}

/** Indicadores que admiten captura: aprobados y activos (la base solo deja medir los aprobados). */
export const indicadoresMedibles = (indicadores) => (indicadores ?? []).filter((i) => i.estatus_aprobado === true && i.activo !== false);

/** Unidades en las que se captura un indicador: solo el Estado si es estatal; los municipios si no (regla de unidadEstatal.js). */
export function unidadesDeCaptura(indicador, municipios) {
  if (indicador?.nivel_estatal === true) return [{ id: ID_ESTADO, nombre: 'Estado de Campeche', nivel: 'estado' }];
  return [...(municipios ?? [])].sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

export const claveRegistro = (idIndicador, idUnidad, periodo) => `${idIndicador}|${idUnidad}|${periodo.clave}`;

/**
 * Convierte lo leído del servidor en registros listos para pintar, SOLO del periodo elegido.
 * lecturas: { mediciones, periodos, evidencias, devueltas, seguimientos, perfiles }
 *  · mediciones     api.medicion_indicador (la RLS decide cuáles ve cada perfil).
 *  · periodos       api.periodo.
 *  · evidencias     api.evidencia_medicion (se usan solo las vigentes).
 *  · devueltas      api.fn_mediciones_devueltas(): motivo y quién devolvió, de cada medición hoy devuelta.
 *  · seguimientos   api.fn_pendientes_rechazo(true) filtrado a objeto_tipo = 'medicion': el plazo de cada devolución.
 *  · perfiles       api.perfil (opcional): nombre de quien capturó.
 * idUsuario: la cuenta en sesión (para saber qué mediciones son suyas).
 * No supone nada de lo que no venga: sin seguimiento (devoluciones anteriores a la 265) queda `seg: null`.
 */
export function armarEstado(lecturas, periodo, idUsuario = null) {
  const { mediciones = [], periodos = [], evidencias = [], devueltas = [], seguimientos = [], perfiles = [] } = lecturas ?? {};
  const periodoSel = periodo ? periodos.find((p) => p.etiqueta === periodo.etiquetaServidor) ?? null : null;
  const evPorMedicion = new Map(evidencias.filter((e) => e.vigente !== false).map((e) => [e.id_medicion, e]));
  const devPorMedicion = new Map(devueltas.map((d) => [d.id_medicion, d]));
  const segPorMedicion = new Map();
  [...seguimientos].sort((a, b) => String(a.rechazado_en).localeCompare(String(b.rechazado_en))).forEach((s) => {
    const lista = segPorMedicion.get(s.objeto_id) ?? [];
    lista.push(s);
    segPorMedicion.set(s.objeto_id, lista);
  });
  const nombrePerfil = new Map(perfiles.map((p) => [p.id_usuario, p.nombre]));
  const registros = {};
  if (periodo && periodoSel) {
    mediciones.filter((m) => m.id_periodo === periodoSel.id).forEach((m) => {
      const ev = evPorMedicion.get(m.id) ?? null;
      const dev = devPorMedicion.get(m.id) ?? null;
      const segs = segPorMedicion.get(m.id) ?? [];
      const seg = segs.length ? segs[segs.length - 1] : null;
      const estado = ESTADO_UI[m.estado] ?? m.estado;
      const clave = claveRegistro(m.id_indicador, m.id_unidad, periodo);
      registros[clave] = {
        clave, id: m.id, idIndicador: m.id_indicador, unidad: m.id_unidad, periodo, estadoBd: m.estado, estado,
        valor: m.valor === null || m.valor === undefined ? null : Number(m.valor), valorTexto: m.valor_texto ?? null, desagregaciones: m.desagregaciones ?? {},
        sinDato: !!m.motivo_sin_dato, motivo: m.motivo_sin_dato ?? '',
        idCapturista: m.usuario_captura ?? null, capturista: nombrePerfil.get(m.usuario_captura) ?? dev?.capturista ?? null,
        esMia: !!idUsuario && m.usuario_captura === idUsuario,
        anexo: ev ? { idEvidencia: ev.id, idMedicion: ev.id_medicion, nombre: ev.url_archivo?.split('/').pop() ?? '', huella: ev.hash_archivo, tipoDocumento: ev.tipo_documento, ruta: ev.url_archivo } : null,
        devolucion: estado === 'devuelta' ? { motivo: dev?.motivo ?? seg?.motivo ?? '', devueltaEn: dev?.devuelta_en ?? seg?.rechazado_en ?? null, devueltaPor: dev?.devuelta_por ?? seg?.rechazado_por ?? null } : null,
        seg: seg ? { idDictamen: seg.id_dictamen, estado: seg.estado, fechaLimite: seg.fecha_limite, diasRestantes: seg.dias_habiles_restantes } : null,
        devs: segs.length, actualizado: m.updated_at ?? null, fechaCaptura: m.fecha_captura ?? null,
      };
    });
  }
  // Mediciones en revisión de otros periodos (para el aviso del Titular).
  const periodoPorId = new Map(periodos.map((p) => [p.id, p]));
  const otros = new Map();
  mediciones.filter((m) => m.estado === 'revision' && (!periodoSel || m.id_periodo !== periodoSel.id)).forEach((m) => {
    const p = periodoPorId.get(m.id_periodo);
    if (!p) return;
    const e = otros.get(p.id) ?? { idPeriodo: p.id, etiqueta: p.etiqueta, eleccion: eleccionDePeriodo(p), n: 0 };
    e.n += 1;
    otros.set(p.id, e);
  });
  return {
    registros, medicionesTotal: mediciones.length,
    periodoExiste: !!periodoSel,
    otrosPeriodos: [...otros.values()].sort((a, b) => String(a.etiqueta).localeCompare(String(b.etiqueta))),
  };
}

/** Pasado el plazo (o quitada de la lista), la devolución ya no deja reenviar hasta que el Titular la reabra. */
export const vencida = (reg) => reg?.estado === 'devuelta' && SEGUIMIENTO_CERRADO_SIN_ATENDER.includes(reg.seg?.estado);
/** Una devolución puede retomarse mientras esté pendiente; quitarse mientras esté pendiente o retomada. */
export const puedeRetomar = (reg) => reg?.estado === 'devuelta' && reg.esMia && reg.seg?.estado === 'pendiente';
export const puedeQuitar = (reg) => reg?.estado === 'devuelta' && reg.esMia && SEGUIMIENTO_ABIERTO.includes(reg.seg?.estado);
/** Lo que el Administrador puede cambiar: lo suyo, en borrador o devuelta, y no bloqueado por un plazo cerrado. */
export const editable = (reg) => !!reg && reg.esMia && ESTADOS_EDITABLES.includes(reg.estado) && !vencida(reg);

/** Estado de una celda de la matriz (indicador × unidad × periodo); `null` si aún no hay nada capturado. */
export const celda = (estado, idIndicador, idUnidad, periodo) => estado.registros[claveRegistro(idIndicador, idUnidad, periodo)] ?? null;

/** Registros de un indicador en el periodo, en orden de unidad. */
export const registrosDe = (estado, idIndicador, periodo) => Object.values(estado.registros)
  .filter((r) => r.idIndicador === idIndicador && r.periodo.clave === periodo.clave)
  .sort((a, b) => String(a.unidad).localeCompare(String(b.unidad)));

/** Conteo por estado de los registros del periodo (para la cabecera de la matriz). */
export function resumenPeriodo(estado, periodo) {
  const r = { borrador: 0, revision: 0, devuelta: 0, validada: 0, publicada: 0 };
  Object.values(estado.registros).filter((x) => x.periodo.clave === periodo.clave).forEach((x) => { if (x.estado in r) r[x.estado] += 1; });
  return r;
}

/**
 * Plan de lo que hay que guardar. NO toca la red.
 * datos: { indicador, periodo, items: [{ unidad, nombreUnidad, cobertura: 'dato'|'sin', valor, motivo }], noCubiertas: [idUnidad],
 *          anexo: { archivo?: File, tipoDocumento, existente?: { idMedicion, huella } } | null, enviar, registros: [registro existente de este indicador y periodo] }
 * Devuelve { errores, operaciones: [{ unidad, nombreUnidad, id|null, cuerpo }] }.
 * Con errores no hay operaciones. Las unidades que el Administrador no puede cambiar (de otra persona, en revisión, plazo cerrado) no entran.
 */
export function planGuardado(datos, { rol = 'administrador' } = {}) {
  const errores = [];
  const { indicador, periodo, items = [], noCubiertas = [], anexo = null, enviar = false, registros = [] } = datos;
  if (rol !== 'administrador') errores.push('Solo el Administrador captura mediciones; el Titular las revisa.');
  if (!indicador || indicador.estatus_aprobado !== true) errores.push('Solo se miden indicadores aprobados.');
  if (!periodo) errores.push('Elige un periodo válido.');
  const previoDe = (unidad) => registros.find((r) => r.unidad === unidad) ?? null;
  const nombreDeUnidad = (id) => items.find((i) => i.unidad === id)?.nombreUnidad ?? id;
  noCubiertas.forEach((u) => {
    if (previoDe(u)) errores.push(`${nombreDeUnidad(u)}: ya tiene una captura guardada; no puede marcarse como «no lo cubre» (la base no permite quitarla).`);
  });
  if (!items.length) errores.push('Marca al menos una unidad con dato o sin dato.');
  if (errores.length) return { errores, operaciones: [] };
  const operaciones = [];
  items.forEach((it) => {
    const nom = it.nombreUnidad ?? it.unidad;
    const previo = previoDe(it.unidad);
    if (previo && !editable(previo)) {
      if (previo.esMia === false) errores.push(`${nom}: la capturó otra persona; solo quien la capturó puede cambiarla.`);
      else if (vencida(previo)) errores.push(`${nom}: la devolución está «${previo.seg.estado}»; el Titular debe reabrirla para poder reenviar.`);
      else errores.push(`${nom}: ya está «${ROTULO_ESTADO[previo.estado].toLowerCase()}» y no se puede cambiar.`);
      return;
    }
    let cuerpo;
    if (it.cobertura === 'dato') {
      const v = validarValor(indicador.unidad_medida, it.valor);
      if (!v.ok) { errores.push(`${nom}: ${v.mensaje}`); return; }
      cuerpo = { valor: Number(String(it.valor).trim().replace(',', '.')), motivo_sin_dato: null };
    } else if (it.cobertura === 'sin') {
      const motivo = String(it.motivo ?? '').trim();
      if (!motivo) { errores.push(`${nom}: explica el motivo por el que no hay dato.`); return; }
      cuerpo = { valor: null, motivo_sin_dato: motivo };
    } else { errores.push(`${nom}: elige «con dato» o «sin dato».`); return; }
    operaciones.push({
      unidad: it.unidad, nombreUnidad: nom, id: previo?.id ?? null,
      cuerpo: {
        ...(previo?.id ? { id: previo.id } : {}),
        id_indicador: indicador.id, id_unidad: it.unidad, tipo_periodo: periodo.tipo, anio: periodo.anio, sub: periodo.sub,
        // Lo que esta pantalla no captura se conserva tal cual estaba (el servidor reemplaza la fila completa en cada guardado).
        ...cuerpo, valor_texto: cuerpo.valor !== null ? (previo?.valorTexto ?? null) : null, desagregaciones: previo?.desagregaciones ?? {},
      },
    });
  });
  if (anexo?.archivo) {
    if (!TIPOS_ARCHIVO.includes(anexo.archivo.type)) errores.push('El anexo debe ser PDF, JPG o PNG.');
    else if (anexo.archivo.size < 1 || anexo.archivo.size > MAX_ARCHIVO) errores.push('El anexo debe pesar hasta 10 MB.');
  }
  if (anexo && !String(anexo.tipoDocumento ?? '').trim()) errores.push('Indica el tipo de documento del anexo.');
  if (enviar && !(anexo?.archivo || anexo?.existente)) errores.push('Sin anexo no se puede enviar al Titular: sube el archivo que respalda los datos.');
  if (!operaciones.length && !errores.length) errores.push('No hay nada que guardar: las unidades marcadas ya no se pueden cambiar.');
  return errores.length ? { errores, operaciones: [] } : { errores: [], operaciones };
}

/**
 * Qué hacer con el anexo una vez guardadas las mediciones. Devuelve { origen, subir, ligar: [idMedicion] }.
 *  · huellaNueva (archivo elegido ahora): si esa huella ya está registrada en una medición TUYA de este indicador y periodo (`previos`),
 *    esa es el origen y no se vuelve a subir; si no, se sube y registra en la PRIMERA medición guardada y se liga a las demás.
 *  · Sin archivo nuevo pero con anexo ya registrado (`anexoActual`: { idMedicion, huella }): el origen es la medición que lo tiene.
 *  · En ambos casos se liga solo a las guardadas que todavía no traen esa huella.
 * guardadas: [{ id, huellaVigente }] (huellaVigente = la del anexo vigente que ya tenía esa medición, o null).
 * previos:   [{ id, huella }] mediciones tuyas del indicador y periodo que ya tienen anexo vigente.
 */
export function planAnexo({ huellaNueva = null, anexoActual = null, previos = [], guardadas = [] }) {
  if (!guardadas.length) return { origen: null, subir: false, ligar: [] };
  const ligarA = (origen, huella) => guardadas.filter((g) => g.id !== origen && g.huellaVigente !== huella).map((g) => g.id);
  if (huellaNueva) {
    const ya = previos.find((p) => p.huella === huellaNueva);
    if (ya) return { origen: ya.id, subir: false, ligar: ligarA(ya.id, huellaNueva) };
    const [primera, ...resto] = guardadas;
    return { origen: primera.id, subir: true, ligar: resto.map((g) => g.id) };
  }
  if (anexoActual?.idMedicion) return { origen: anexoActual.idMedicion, subir: false, ligar: ligarA(anexoActual.idMedicion, anexoActual.huella) };
  return { origen: null, subir: false, ligar: [] };
}

/** Anexo único vigente de un conjunto de registros: el primero que tenga y a cuáles unidades respalda el mismo archivo (misma huella). */
export function anexoDe(regs, { soloMias = false } = {}) {
  const con = regs.filter((r) => r.anexo && (!soloMias || r.esMia));
  if (!con.length) return null;
  const primero = con[0].anexo;
  const cubre = con.filter((r) => r.anexo.huella === primero.huella).map((r) => r.unidad);
  return { ...primero, cubre, hayOtros: con.some((r) => r.anexo.huella !== primero.huella) };
}
