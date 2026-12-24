/**
 * Ficha del indicador (panel de la administración) — reglas puras, sin React ni red.
 *
 * Qué decide este módulo:
 *  · qué campos tiene la ficha y en qué secciones (Identidad · Cómo se mide · Meta y semáforo);
 *  · el medidor «para aprobar»: el MÍNIMO lo exige la base (tendencia o valor de la meta, compuerta de la 203) y los
 *    CINCO DATOS DE CÓMO SE MIDE (decisión J2 + K6/K7 de Rocío). Desde la migración 263 CUATRO de ellos (unidad, base, frecuencia y tipo de meta
 *    definido) SÍ bloquean el envío a revisión (`DATOS_PARA_TITULAR`); solo «Nivel estatal» es opcional;
 *  · qué botones tiene cada perfil (I2: el Titular solo revisa en pantalla; el Administrador propone y edita mientras no esté aprobado);
 *  · las cargas que se mandan a `api.fn_guardar_indicador`.
 *
 * Nada de esto es una barrera de seguridad: la base vuelve a comprobar rol, compuerta y listas cerradas.
 * La función de la base mezcla lo que se envía con la fila actual (`to_jsonb(fila) || p_datos`), por eso los cambios de estado
 * (aprobar, retirar, baja, reactivar) mandan SOLO `{ id, <campo> }` y no reescriben el resto de la ficha.
 */

/** Listas cerradas de la migración 255 (mismos valores y orden que sus CHECK). */
export const UNIDADES_MEDIDA = [
  'personas', 'hogares', 'vehículos', 'siniestros', 'unidades', 'instrumentos', 'municipios', 'localidades', 'kilómetros',
  'metros cuadrados', 'minutos', 'años', 'toneladas', 'toneladas CO2e', 'pesos', 'porcentaje', 'tasa', 'índice', 'otra',
];
export const FRECUENCIAS = ['mensual', 'trimestral', 'semestral', 'anual', 'multianual'];
export const TIPOS_META = [
  { id: 'absoluta', texto: 'Absoluta (valor final fijo)' },
  { id: 'relativa', texto: 'Relativa (se convierte a valor final con una línea base)' },
  { id: 'por_definir', texto: 'Por definir' },
  { id: 'monitoreo', texto: 'Monitoreo (se mide sin meta)' },
];
export const NIVELES_MIR = ['Fin', 'Propósito', 'Componentes', 'Actividades'];
export const TENDENCIAS = ['Ascendente', 'Descendente'];

/** Los cinco datos de cómo se mide que muestra el medidor (J2). Cuatro bloquean el envío a revisión (`DATOS_PARA_TITULAR`); `nivel_estatal` es opcional. */
export const RECOMENDADOS = [
  { clave: 'unidad_medida', etiqueta: 'Unidad de medida' },
  { clave: 'base_medicion', etiqueta: 'Base de medición' },
  { clave: 'frecuencia_medicion', etiqueta: 'Frecuencia de medición' },
  { clave: 'tipo_meta', etiqueta: 'Tipo de meta' },
  { clave: 'nivel_estatal', etiqueta: 'Nivel estatal' },
];

/**
 * Secciones de la ficha. `nivel`: 0 = informativo, 1 = parte del mínimo (uno de dos), 2 = recomendado.
 * `tipo`: cómo se captura (texto, area, numero, lista, eje, sector, fuente, tendencia, tipo_meta, booleano).
 */
export const SECCIONES = [
  { id: 'identidad', titulo: 'Identidad', campos: [
    { clave: 'id', etiqueta: 'Código', tipo: 'texto', nivel: 0 },
    { clave: 'nombre', etiqueta: 'Nombre', tipo: 'area', nivel: 0 },
    { clave: 'id_eje', etiqueta: 'Eje', tipo: 'eje', nivel: 0 },
    { clave: 'id_sector', etiqueta: 'Sector', tipo: 'sector', nivel: 0 },
    { clave: 'id_fuente', etiqueta: 'Fuente de información', tipo: 'fuente', nivel: 0 },
    { clave: 'nivel_mir', etiqueta: 'Nivel MIR', tipo: 'mir', nivel: 0 },
    { clave: 'responsable', etiqueta: 'Responsable', tipo: 'texto', nivel: 0 },
  ] },
  { id: 'como_se_mide', titulo: 'Cómo se mide', campos: [
    { clave: 'variable', etiqueta: 'Variable que mide', tipo: 'area', nivel: 0 },
    { clave: 'unidad_medida', etiqueta: 'Unidad de medida', tipo: 'unidad', nivel: 2 },
    { clave: 'base_medicion', etiqueta: 'Base de medición', tipo: 'area', nivel: 2 },
    { clave: 'frecuencia_medicion', etiqueta: 'Frecuencia de medición', tipo: 'frecuencia', nivel: 2 },
    { clave: 'nivel_estatal', etiqueta: 'Nivel estatal', tipo: 'booleano', nivel: 2 },
  ] },
  { id: 'meta', titulo: 'Meta y semáforo', campos: [
    { clave: 'tipo_meta', etiqueta: 'Tipo de meta', tipo: 'tipo_meta', nivel: 2 },
    { clave: 'tendencia', etiqueta: 'Tendencia', tipo: 'tendencia', nivel: 1 },
    { clave: 'linea_base', etiqueta: 'Línea base', tipo: 'numero', nivel: 0 },
    { clave: 'anio_linea_base', etiqueta: 'Año de la línea base', tipo: 'entero', nivel: 0 },
    { clave: 'meta', etiqueta: 'Meta (texto)', tipo: 'texto', nivel: 0 },
    { clave: 'valor_meta', etiqueta: 'Valor de la meta', tipo: 'numero', nivel: 1 },
  ] },
];

const vacio = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

/** ¿El campo tiene algo escrito? (el booleano `nivel_estatal` se trata aparte, ver `recomendadoCumplido`). */
export const lleno = (v) => !vacio(v);

/** Mínimo que exige la base para aprobar: tendencia o valor de la meta (el cero es un valor válido). */
export function cumpleMinimo(ind) {
  return lleno(ind?.tendencia) || lleno(ind?.valor_meta);
}

/**
 * ¿Cuenta este recomendado como cumplido? (K6 y K7 de Rocío)
 *  · `nivel_estatal` es sí/no y nunca queda vacío («No» es el valor por omisión): solo cuenta cuando es «Sí».
 *  · `tipo_meta = 'por_definir'` significa justo que falta definirlo: no cuenta.
 */
export function recomendadoCumplido(ind, clave) {
  const v = ind?.[clave];
  if (clave === 'nivel_estatal') return v === true;
  if (clave === 'tipo_meta') return lleno(v) && v !== 'por_definir';
  return lleno(v);
}

/** Estado del medidor «para aprobar». */
export function medidor(ind) {
  const minimo = cumpleMinimo(ind);
  const recomendados = RECOMENDADOS.map((r) => ({ ...r, cumplido: recomendadoCumplido(ind, r.clave), bloquea: DATOS_PARA_TITULAR.includes(r.clave) }));
  const paraEnviar = recomendados.filter((r) => r.bloquea);
  return {
    minimo,
    faltaMinimo: minimo ? [] : [
      { clave: 'tendencia', etiqueta: 'Tendencia' },
      { clave: 'valor_meta', etiqueta: 'Valor de la meta' },
    ],
    recomendados,
    nRecomendados: recomendados.filter((r) => r.cumplido).length,
    totalRecomendados: recomendados.length,
    faltanRecomendados: recomendados.filter((r) => !r.cumplido).map((r) => r.etiqueta),
    /** Los que bloquean el envío a revisión (263): cuántos van y cuántos son. */
    nParaEnviar: paraEnviar.filter((r) => r.cumplido).length,
    totalParaEnviar: paraEnviar.length,
  };
}

/**
 * Datos que el Administrador debe tener completos antes de poder ENVIAR el indicador a revisión del Titular:
 * el mínimo de la base (tendencia o valor de la meta) y los cuatro datos de cómo se mide (unidad, base, frecuencia y tipo de meta definido).
 * «Nivel estatal» NO cuenta: «No» es un valor legítimo (indicador por municipio) y exigirlo dejaría fuera para siempre a todos los municipales.
 * Es la misma regla que aplica la base en `api.fn_enviar_indicador_revision` (migración 263, `core.indicador_faltantes_envio`).
 */
export const DATOS_PARA_TITULAR = ['unidad_medida', 'base_medicion', 'frecuencia_medicion', 'tipo_meta'];

/** Etiquetas de lo que aún falta para poder enviarlo a revisión (vacío = completo). */
export function faltanDatos(ind) {
  const falta = [];
  if (!cumpleMinimo(ind)) falta.push('Tendencia o valor de la meta');
  for (const clave of DATOS_PARA_TITULAR) {
    if (!recomendadoCumplido(ind, clave)) falta.push(RECOMENDADOS.find((r) => r.clave === clave).etiqueta);
  }
  return falta;
}

/**
 * ¿Tiene todos sus datos? Es la comprobación previa del botón «Enviar a revisión» (la base la vuelve a exigir al enviar).
 * Ya NO reparte los indicadores entre perfiles: eso lo decide el envío real (`enviado_revision_en`, migración 263).
 */
export function datosCompletos(ind) {
  return faltanDatos(ind).length === 0;
}

/** ¿El Administrador ya lo envió a revisión y el Titular aún no lo aprueba ni lo devuelve? (`enviado_revision_en` viene de `api.indicador_envio`). */
export const estaEnviado = (ind) => !!ind?.enviado_revision_en;

/** Comentario de devolución como lo recorta la base (`btrim(..., E' \t\r\n')`): vacío = no vale. */
export const comentarioDevolucion = (texto) => String(texto ?? '').replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');

/** Fecha y hora legibles en la zona de Campeche. */
export function fechaHora(iso) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  try { return d.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Merida' }); } catch { return d.toISOString(); }
}

/**
 * Estado en pantalla del indicador: baja → aprobado → en revisión → devuelto → sin aprobar.
 *  · en_revision: sin aprobar y enviado por el Administrador (espera al Titular).
 *  · devuelto: sin aprobar, NO enviado y con una nota de devolución (`ultima_devolucion`, de `api.dictamen`). No es un estado guardado.
 */
export function estadoIndicador(ind) {
  if (!ind) return 'nuevo';
  if (ind.activo === false) return 'baja';
  if (ind.estatus_aprobado) return 'aprobado';
  if (estaEnviado(ind)) return 'en_revision';
  return ind.ultima_devolucion ? 'devuelto' : 'sin_aprobar';
}
export const ROTULO_ESTADO = { nuevo: 'Nuevo', baja: 'De baja', aprobado: 'Aprobado', en_revision: 'En revisión del Titular', devuelto: 'Devuelto', sin_aprobar: 'Sin aprobar' };

/**
 * Qué puede hacer cada perfil con la ficha (I2, K8, K9, Bloque 2). `ind` = null → alta.
 *  · Administrador: da de alta y edita mientras NO esté aprobado ni enviado a revisión. Con todos los datos, lo envía a revisión
 *    («Enviar a revisión»); una vez enviado la ficha queda bloqueada y no hay forma de retirar el envío (solo el Titular lo resuelve).
 *  · Titular: solo revisa en pantalla. De un indicador enviado solo puede aprobar o devolver con comentario obligatorio; uno sin enviar
 *    no se aprueba. Retira la aprobación, da de baja y reactiva como antes.
 */
export function accionesFicha({ titular, ind }) {
  const estado = estadoIndicador(ind);
  const alta = estado === 'nuevo';
  const aprobado = estado === 'aprobado';
  const baja = estado === 'baja';
  const enviado = estado === 'en_revision';
  const sinAprobar = ['sin_aprobar', 'devuelto', 'en_revision'].includes(estado);
  const minimo = alta ? false : cumpleMinimo(ind);
  const editable = !titular && (alta || (!aprobado && !enviado));
  return {
    estado,
    sinAprobar,
    enviado,
    editable,
    soloLectura: !!titular || (!alta && (aprobado || enviado)),
    puedeGuardar: editable,
    puedeEnviar: !titular && !alta && (estado === 'sin_aprobar' || estado === 'devuelto') && datosCompletos(ind),
    puedeAprobar: !!titular && enviado && minimo,
    motivoNoAprueba: !titular || !sinAprobar ? '' : !enviado ? 'El Administrador aún no lo envía a revisión: el Titular solo aprueba o devuelve lo que se le envía.' : !minimo ? 'Falta la tendencia o el valor de la meta.' : '',
    puedeRetirar: !!titular && aprobado,
    puedeBaja: !!titular && !alta && !baja,
    puedeReactivar: !!titular && baja,
    rechazarVisible: !!titular && enviado,
    rechazarHabilitado: !!titular && enviado,
  };
}

/** Valores iniciales del formulario (todo como texto, salvo el sí/no). */
export function formularioDe(ind) {
  const f = {};
  SECCIONES.forEach((s) => s.campos.forEach((c) => {
    const v = ind?.[c.clave];
    if (c.tipo === 'booleano') f[c.clave] = v === true;
    else f[c.clave] = v === null || v === undefined ? '' : String(v);
  }));
  if (!ind) f.nivel_mir = 'Actividades';
  return f;
}

const aNumero = (v) => (vacio(v) ? null : Number(v));
const aTexto = (v) => (vacio(v) ? null : String(v).trim());

/**
 * Errores que impide guardar (la base los vuelve a exigir). Devuelve { clave: mensaje }.
 *  · `unidad_medida = 'otra'` exige explicarla en `base_medicion` (CHECK de la 255).
 *  · `linea_base` exige su año (CHECK de la 203).
 */
export function validarFormulario(f, { alta = false } = {}) {
  const e = {};
  if (alta && vacio(f.id)) e.id = 'Escribe el código del indicador.';
  if (alta && !vacio(f.id) && String(f.id).trim().length > 10) e.id = 'El código admite hasta 10 caracteres.';
  if (vacio(f.nombre) || String(f.nombre).trim().length < 5) e.nombre = 'El nombre necesita al menos 5 caracteres.';
  if (vacio(f.id_eje)) e.id_eje = 'Elige el eje.';
  if (vacio(f.id_sector)) e.id_sector = 'Elige el sector.';
  if (vacio(f.id_fuente)) e.id_fuente = 'Elige la fuente de información.';
  if (f.unidad_medida === 'otra' && vacio(f.base_medicion)) e.base_medicion = 'Si la unidad es «otra», explícala en la base de medición.';
  if (!vacio(f.linea_base) && vacio(f.anio_linea_base)) e.anio_linea_base = 'La línea base necesita su año.';
  if (!vacio(f.anio_linea_base)) {
    const a = Number(f.anio_linea_base);
    if (!Number.isInteger(a) || a < 2000 || a > 2100) e.anio_linea_base = 'El año va de 2000 a 2100.';
  }
  [['linea_base', 'Línea base'], ['valor_meta', 'Valor de la meta']].forEach(([k, t]) => {
    if (!vacio(f[k]) && !Number.isFinite(Number(f[k]))) e[k] = `${t} debe ser un número.`;
  });
  return e;
}

/**
 * Carga completa para `api.fn_guardar_indicador` (alta o edición del Administrador).
 * Los códigos de catálogo salen TAL CUAL (el sector es texto como «SD-01»; el eje y la fuente, enteros).
 * No manda `estatus_aprobado` ni `activo`: la base conserva los actuales (y en un alta usa «sin aprobar» y «activo»).
 */
export function cargaGuardar(f) {
  return {
    id: String(f.id).trim(),
    nombre: String(f.nombre).trim(),
    id_eje: aNumero(f.id_eje),
    id_sector: aTexto(f.id_sector),
    id_fuente: aNumero(f.id_fuente),
    variable: aTexto(f.variable),
    meta: aTexto(f.meta),
    tendencia: aTexto(f.tendencia),
    valor_meta: aNumero(f.valor_meta),
    linea_base: aNumero(f.linea_base),
    anio_linea_base: aNumero(f.anio_linea_base),
    nivel_mir: f.nivel_mir || 'Actividades',
    responsable: aTexto(f.responsable),
    unidad_medida: aTexto(f.unidad_medida),
    base_medicion: aTexto(f.base_medicion),
    frecuencia_medicion: aTexto(f.frecuencia_medicion),
    tipo_meta: aTexto(f.tipo_meta),
    nivel_estatal: f.nivel_estatal === true,
  };
}

/** Cargas mínimas de los cambios de estado: no reescriben el resto de la ficha. */
export const cargaAprobar = (id) => ({ id, estatus_aprobado: true });
export const cargaRetirar = (id) => ({ id, estatus_aprobado: false });
export const cargaBaja = (id) => ({ id, activo: false });
export const cargaReactivar = (id) => ({ id, activo: true });

/**
 * Vínculos del indicador, a partir de las tablas ya leídas (la RLS decide qué ve cada perfil).
 * Devuelve ejes (principal primero), capas e instrumentos ligados, ordenados por código.
 */
export function vinculosDe(id, t) {
  const porId = (filas) => new Map((filas ?? []).map((x) => [x.id, x]));
  const ejes = porId(t.eje_tematico);
  const capas = porId(t.capa);
  const instrumentos = porId(t.instrumento_origen);
  const orden = (a, b) => String(a).localeCompare(String(b), 'es', { numeric: true });
  return {
    ejes: (t.indicador_eje ?? []).filter((v) => v.id_indicador === id)
      .map((v) => ({ id: v.id_eje, principal: !!v.principal, numero: ejes.get(v.id_eje)?.numero_eje ?? null, nombre: ejes.get(v.id_eje)?.nombre ?? `Eje ${v.id_eje}` }))
      .sort((a, b) => Number(b.principal) - Number(a.principal) || (a.numero ?? 99) - (b.numero ?? 99)),
    capas: (t.capa_indicador ?? []).filter((v) => v.id_indicador === id)
      .map((v) => ({ id: v.id_capa, titulo: capas.get(v.id_capa)?.titulo ?? capas.get(v.id_capa)?.nombre ?? '', estatus: capas.get(v.id_capa)?.estatus ?? null, activo: capas.get(v.id_capa)?.activo !== false, conocida: capas.has(v.id_capa) }))
      .sort((a, b) => orden(a.id, b.id)),
    instrumentos: (t.indicador_instrumento ?? []).filter((v) => v.id_indicador === id)
      .map((v) => ({ id: v.id_instrumento, clave: instrumentos.get(v.id_instrumento)?.clave ?? v.id_instrumento, nombre: instrumentos.get(v.id_instrumento)?.nombre ?? '', correspondencia: v.correspondencia }))
      .sort((a, b) => orden(a.clave, b.clave)),
  };
}

export const ROTULO_CORRESPONDENCIA = { origen: 'Instrumento de origen', directa: 'Correspondencia directa', parcial: 'Correspondencia parcial' };
