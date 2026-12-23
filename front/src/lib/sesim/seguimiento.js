/**
 * Modelo de «Seguimiento» (módulo puro): junta la lectura de cada indicador con el resumen del catálogo.
 * Es lo que consumen, sin cambiarlo, el cajón del mapa y la página ampliada (`/seguimiento/tablero`).
 *
 * Entrada: el catálogo preparado por `prepararCatalogo` (tablero.js). Todo sale de lo publicado en el servidor:
 * nada se simula ni se calcula a mano en la pantalla.
 */
import { lecturaIndicador, umbralConOrigen, queFalta, ORDEN_ESTADOS, tipoDeUnidad, rotuloDe } from './lecturaSemaforo.js';

const esMunicipal = (idUnidad) => String(idUnidad ?? '').length === 5;
const porId = (a, b) => String(a.id).localeCompare(String(b.id), 'es', { numeric: true });
const contar = (lista, clave) => lista.reduce((m, x) => m.set(clave(x), (m.get(clave(x)) ?? 0) + 1), new Map());

/**
 * @param cat      resultado de prepararCatalogo (indicadores, mediciones, municipios, umbrales, ejesDe, listaEjes, periodosConDato)
 * @param fecha    fecha de corte de los umbrales (por omisión, hoy)
 */
export function modeloSeguimiento(cat, { fecha } = {}) {
  const municipios = cat.municipios;
  const porIndicador = new Map();
  for (const m of cat.mediciones) {
    if (!porIndicador.has(m.id_indicador)) porIndicador.set(m.id_indicador, []);
    porIndicador.get(m.id_indicador).push(m);
  }
  const lista = [...cat.indicadores]
    .sort(porId)
    .map((ind) => lecturaIndicador(ind, porIndicador.get(ind.id) ?? [], { umbral: umbralConOrigen(cat.umbrales, ind.id, fecha), municipios }));
  const lecturas = new Map(lista.map((l) => [l.id, l]));

  const distribucion = contar(lista, (l) => l.estado);
  const orden = ORDEN_ESTADOS.filter((k) => distribucion.has(k)).map((k) => ({ estado: k, n: distribucion.get(k) }));

  // Lecturas municipales de las razones (cada municipio con su propio color) para decir «en N lecturas hay x en meta…».
  const municipales = { total: 0, porEstado: new Map() };
  for (const l of lista) {
    if (l.regla.evalua !== 'municipio') continue;
    for (const v of l.porMunicipio.values()) {
      municipales.total += 1;
      municipales.porEstado.set(v.estado, (municipales.porEstado.get(v.estado) ?? 0) + 1);
    }
  }

  const ids = new Set(lista.map((l) => l.id));
  const conMedicion = lista.filter((l) => l.tieneMedicion).length;
  const aprobados = lista.filter((l) => l.aprobado).length;
  const conLb = lista.filter((l) => !l.falta.includes('línea base')).length;
  const conMeta = lista.filter((l) => !l.falta.includes('meta numérica')).length;
  const embudo = [
    { clave: 'catalogo', etiqueta: 'Indicadores en el catálogo', n: lista.length },
    { clave: 'unidad', etiqueta: 'Con unidad de medida clasificable', n: lista.filter((l) => l.regla.alcance === 'estatal' || tipoDeUnidad(l.unidad) !== 'sin_clasificar').length },
    { clave: 'sentido', etiqueta: 'Con sentido (sube o baja)', n: lista.filter((l) => !l.falta.includes('sentido')).length },
    { clave: 'aprobados', etiqueta: 'Aprobados por el Titular', n: aprobados },
    { clave: 'lb', etiqueta: 'Con línea base', n: conLb },
    { clave: 'meta', etiqueta: 'Con meta numérica', n: conMeta },
    { clave: 'listos', etiqueta: 'Listos para color (aprobado, línea base y meta)', n: lista.filter((l) => l.aprobado && !l.falta.includes('línea base') && !l.falta.includes('meta numérica')).length },
    { clave: 'medicion', etiqueta: 'Con medición publicada', n: conMedicion },
    { clave: 'color', etiqueta: 'Con color hoy', n: lista.filter((l) => l.colorea).length },
  ];

  const faltaPorTipo = new Map();
  for (const l of lista) for (const f of l.falta) faltaPorTipo.set(f, (faltaPorTipo.get(f) ?? 0) + 1);
  const falta = ['aprobación', 'línea base', 'meta numérica', 'sentido', 'unidad'].map((clave) => ({ clave, n: faltaPorTipo.get(clave) ?? 0 }));

  const ejes = cat.listaEjes.map((eje) => {
    const delEje = lista.filter((l) => cat.ejesDe.get(l.id)?.has(eje.id));
    return {
      eje,
      total: delEje.length,
      aprobados: delEje.filter((l) => l.aprobado).length,
      conMeta: delEje.filter((l) => !l.falta.includes('meta numérica')).length,
      conColor: delEje.filter((l) => l.colorea).length,
      enMeta: delEje.filter((l) => l.estado === 'verde').length,
      distribucion: contar(delEje, (l) => l.estado),
    };
  });

  // Cobertura: solo unidades de nivel municipio (la unidad 04 «Estado de Campeche» no cuenta como municipio).
  const conDato = new Set(cat.mediciones.filter((m) => esMunicipal(m.id_unidad) && ids.has(m.id_indicador)).map((m) => String(m.id_unidad)));
  const idsMunicipios = new Set(municipios.map((u) => u.id));
  const nMunicipiosConDato = [...conDato].filter((id) => idsMunicipios.has(id)).length;

  const listosParaColor = embudo.find((e) => e.clave === 'listos').n;

  return {
    lista,
    lecturas,
    distribucion: orden,
    municipales: { total: municipales.total, porEstado: municipales.porEstado },
    embudo,
    falta,
    ejes,
    cobertura: { municipios: nMunicipiosConDato, totalMunicipios: municipios.length },
    ultimoPeriodo: cat.periodosConDato.length ? cat.periodosConDato[cat.periodosConDato.length - 1] : null,
    // «n de m», no porcentaje, mientras haya pocos con meta (decisión P7). m = indicadores que ya pueden dar color.
    enMeta: { n: lista.filter((l) => l.estado === 'verde').length, de: listosParaColor },
    listosParaColor,
    sinMediciones: cat.mediciones.length === 0,
    total: lista.length,
  };
}

/**
 * Lo que muestra una tarjeta para un territorio: el Estado (por omisión) o un municipio.
 * Una razón tiene lectura propia por municipio; un conteo se ve sin color; un estatal no tiene lectura municipal (se avisa).
 */
export function vistaDe(lectura, idMunicipio = '') {
  if (!idMunicipio) return { ...lectura, territorio: 'estado', idTerritorio: '04', avisoTerritorio: lectura.aviso };
  const m = lectura.porMunicipio.get(idMunicipio);
  if (!m) {
    const sin = lectura.regla.alcance === 'estatal';
    return {
      ...lectura, territorio: 'municipio', idTerritorio: idMunicipio, valor: null, periodo: null, avance: null, n: 0,
      estado: sin ? lectura.estado : (lectura.aprobado ? 'sin datos' : 'en preparación'), colorea: false,
      avisoTerritorio: sin ? 'Es un indicador estatal: se lee solo a nivel Estado.' : '',
    };
  }
  return { ...lectura, territorio: 'municipio', idTerritorio: idMunicipio, valor: m.valor, periodo: m.periodo, avance: m.avance, estado: m.estado, colorea: m.colorea, texto: m.texto, n: 1, parcial: false, avisoTerritorio: lectura.regla.evalua === 'estado' ? 'Se evalúa a nivel Estado: el color sale de la suma de los municipios.' : '' };
}

/**
 * Lectura de cada fila de la tabla y del CSV: la misma regla que el semáforo, evaluada en el periodo de la fila.
 * Devuelve Map(id_medicion → { estado, rotulo, colorea, unidad, umbral }). Las localidades no cuentan (regla pendiente).
 */
export function lecturasDeFilas(cat, mediciones, { fecha } = {}) {
  const grupos = new Map();
  for (const m of cat.mediciones) {
    const k = `${m.id_indicador}|${m.id_periodo}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(m);
  }
  const cacheLect = new Map();
  const salida = new Map();
  for (const m of mediciones) {
    const ind = cat.indicadorPorId.get(m.id_indicador);
    if (!ind) continue;
    const k = `${m.id_indicador}|${m.id_periodo}`;
    if (!cacheLect.has(k)) cacheLect.set(k, lecturaIndicador(ind, grupos.get(k) ?? [], { umbral: umbralConOrigen(cat.umbrales, ind.id, fecha), municipios: cat.municipios }));
    const lect = cacheLect.get(k);
    const idU = String(m.id_unidad);
    let v;
    if (idU.length === 5) v = vistaDe(lect, idU);
    else if (idU === '04') v = lect;
    else v = null;
    salida.set(m.id, v
      ? { estado: v.estado, rotulo: rotuloDe(v.estado), colorea: v.colorea, unidad: lect.unidad, umbral: lect.umbral }
      : { estado: 'neutro-localidad', rotulo: 'No cuenta (localidad)', colorea: false, unidad: lect.unidad, umbral: lect.umbral });
  }
  return salida;
}

/** Municipios que pinta el mapa para una lectura: solo razones con color; el resto se muestra sin color. */
export function coloresDeMapa(lectura) {
  if (!lectura) return null;
  return new Map([...lectura.porMunicipio].map(([id, v]) => [id, v]));
}

/** Filtros de la lista de indicadores del cajón y de la página ampliada. */
export function filtrarLista(lista, { eje = '', estado = '', falta = '', texto = '', cat } = {}) {
  const t = texto.trim().toLowerCase();
  return lista.filter((l) => {
    if (eje && !cat?.ejesDe.get(l.id)?.has(Number(eje))) return false;
    if (falta && !l.falta.includes(falta)) return false;
    if (estado === 'color' && !l.colorea) return false;
    if (estado === 'falta' && !(l.falta.length > 0)) return false;
    if (estado && !['color', 'falta'].includes(estado) && l.estado !== estado) return false;
    if (t && !`${l.id} ${l.indicador.nombre}`.toLowerCase().includes(t)) return false;
    return true;
  });
}

export { queFalta };
