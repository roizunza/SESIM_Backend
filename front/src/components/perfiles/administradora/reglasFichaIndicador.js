/**
 * Ficha del indicador (panel de la administración) — reglas puras, sin React ni red.
 *
 * Qué decide este módulo:
 *  · qué campos tiene la ficha y en qué secciones (Identidad · Cómo se mide · Meta y semáforo);
 *  · el medidor «para aprobar»: el MÍNIMO lo exige la base (tendencia o valor de la meta, compuerta de la 203) y los
 *    CINCO RECOMENDADOS (decisión J2 + K6/K7 de Rocío) los pide el front pero no bloquean nada;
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

/** Los cinco recomendados del medidor (J2). */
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
  const recomendados = RECOMENDADOS.map((r) => ({ ...r, cumplido: recomendadoCumplido(ind, r.clave) }));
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
  };
}

/**
 * Datos que el Administrador debe terminar de llenar antes de que el indicador pase al Titular (regla provisional de pantalla, 12-dic):
 * el mínimo de la base (tendencia o valor de la meta) y los cuatro datos de cómo se mide (unidad, base, frecuencia y tipo de meta definido).
 * «Nivel estatal» NO cuenta: «No» es un valor legítimo (indicador por municipio) y exigirlo dejaría fuera para siempre a todos los municipales.
 */
export const DATOS_PARA_TITULAR = ['unidad_medida', 'base_medicion', 'frecuencia_medicion', 'tipo_meta'];

/** Etiquetas de lo que aún falta para pasar al Titular (vacío = completo). */
export function faltanDatos(ind) {
  const falta = [];
  if (!cumpleMinimo(ind)) falta.push('Tendencia o valor de la meta');
  for (const clave of DATOS_PARA_TITULAR) {
    if (!recomendadoCumplido(ind, clave)) falta.push(RECOMENDADOS.find((r) => r.clave === clave).etiqueta);
  }
  return falta;
}

/**
 * ¿Tiene todos sus datos? Regla de reparto entre perfiles (Rocío, 12-dic): si falta algún dato, el Administrador lo termina de llenar;
 * al Titular solo le llegan los indicadores completos, para aprobar o rechazar con nota.
 * Es PROVISIONAL: cuando exista el envío explícito a revisión (migración 262, pendiente de aprobación) lo reemplaza.
 */
export function datosCompletos(ind) {
  return faltanDatos(ind).length === 0;
}

/** Estado en pantalla del indicador: baja → aprobado → sin aprobar. */
export function estadoIndicador(ind) {
  if (!ind) return 'nuevo';
  if (ind.activo === false) return 'baja';
  return ind.estatus_aprobado ? 'aprobado' : 'sin_aprobar';
}
export const ROTULO_ESTADO = { nuevo: 'Nuevo', baja: 'De baja', aprobado: 'Aprobado', sin_aprobar: 'Sin aprobar' };

/**
 * Qué puede hacer cada perfil con la ficha (I2, K8, K9). `ind` = null → alta.
 *  · Administrador: da de alta y edita mientras NO esté aprobado (la base le impide tocar uno aprobado, aprobar o dar de baja).
 *  · Titular: solo revisa en pantalla; aprueba, retira la aprobación, da de baja y reactiva. «Devolver con nota» NO se muestra
 *    mientras la base no tenga la función nueva (migración 263, `api.fn_dictaminar_indicador`, aún sin aplicar): así no queda un botón muerto.
 *    Cuando se aplique la 263, basta cambiar `DEVOLVER_INDICADOR_DISPONIBLE` a true y conectar el botón.
 */
export const DEVOLVER_INDICADOR_DISPONIBLE = false;

export function accionesFicha({ titular, ind }) {
  const estado = estadoIndicador(ind);
  const alta = estado === 'nuevo';
  const aprobado = estado === 'aprobado';
  const baja = estado === 'baja';
  const sinAprobar = estado === 'sin_aprobar';
  const minimo = alta ? false : cumpleMinimo(ind);
  return {
    estado,
    editable: !titular && (alta || !aprobado),
    soloLectura: !!titular || (!alta && aprobado),
    puedeGuardar: !titular && (alta || !aprobado),
    puedeAprobar: !!titular && sinAprobar && minimo,
    motivoNoAprueba: titular && sinAprobar && !minimo ? 'Falta la tendencia o el valor de la meta.' : '',
    puedeRetirar: !!titular && aprobado,
    puedeBaja: !!titular && !alta && !baja,
    puedeReactivar: !!titular && baja,
    rechazarVisible: !!titular && sinAprobar && DEVOLVER_INDICADOR_DISPONIBLE,
    rechazarHabilitado: DEVOLVER_INDICADOR_DISPONIBLE,
    rechazarTexto: 'Aún no disponible: requiere una función nueva de la base de datos (migración 263), pendiente de aprobación.',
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
