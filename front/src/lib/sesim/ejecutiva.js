/**
 * Vista «Ejecutiva» de Seguimiento (módulo puro, sin React): ordena lo que ya calculó el motor único
 * (`modeloSeguimiento` → `lecturaIndicador`) para pintar el anillo, las tarjetas y la matriz.
 * Aquí NO se calcula ningún estado ni umbral: solo se elige qué lectura corresponde a cada territorio y se cuenta.
 *
 * Regla territorial que se respeta tal cual (lecturaSemaforo.js):
 *   · razón     → color por municipio; en el Estado se lee «Por municipio» (sin color)
 *   · conteo    → color a nivel Estado (suma de los 13); por municipio se lee «A nivel Estado»
 *   · estatal   → color a nivel Estado (unidad 04); por municipio se lee «A nivel Estado»
 */
import { ESTADOS, redactarLectura } from './lecturaSemaforo.js';
import { vistaDe } from './seguimiento.js';

/** Grupos de la vista: coinciden con las familias del motor (token `--sem-osc-<clave>`). El orden es el de lectura. */
export const GRUPOS = Object.freeze([
  { clave: 'en-meta', rotulo: 'En meta' },
  { clave: 'atencion', rotulo: 'Atención' },
  { clave: 'rezago', rotulo: 'Rezago' },
  { clave: 'comparativo', rotulo: 'Con tendencia, sin semáforo' },
  { clave: 'neutro', rotulo: 'Por municipio / Estado' },
  { clave: 'pendiente', rotulo: 'Sin lectura aún' },
]);
export const CLAVES_SEMAFORO = Object.freeze(['en-meta', 'atencion', 'rezago']);

export const grupoDe = (estado) => ESTADOS[estado]?.familia ?? 'pendiente';

const textoEstatalPorMunicipio = 'Indicador estatal: se mide una sola vez para el Estado (unidad 04), no por municipio.';

/**
 * Lo que dice un indicador para un territorio: el Estado (`idMunicipio` vacío) o un municipio.
 * Devuelve { estado, avance, valor, periodo, texto, aviso }.
 */
export function lecturaEn(lectura, idMunicipio = '') {
  if (!idMunicipio) {
    return { estado: lectura.estado, avance: lectura.avance, valor: lectura.valor, periodo: lectura.periodo, texto: lectura.texto, aviso: lectura.aviso };
  }
  if (lectura.regla.alcance === 'estatal') {
    return { estado: 'a nivel estado', avance: null, valor: null, periodo: null, texto: textoEstatalPorMunicipio, aviso: '' };
  }
  const v = vistaDe(lectura, idMunicipio);
  const propia = v.n > 0;
  return {
    estado: v.estado,
    avance: v.avance ?? null,
    valor: v.valor ?? null,
    periodo: v.periodo ?? null,
    // vistaDe conserva el texto del Estado cuando el municipio no tiene dato: aquí se redacta el del estado del municipio.
    texto: propia ? v.texto : redactarLectura(v.estado, { total: lectura.total }),
    aviso: v.avisoTerritorio ?? '',
  };
}

/** Indicadores (lecturas) de un eje; sin eje, todos. */
export function lecturasDeEje(seg, cat, idEje) {
  return idEje ? seg.lista.filter((l) => cat.ejesDe.get(l.id)?.has(Number(idEje))) : seg.lista;
}

/**
 * Puntos del anillo: uno por (eje, indicador), en el orden de los ejes; un indicador en dos ejes cuenta en cada uno
 * (igual que el anillo público). `id` es la clave de lista.
 */
export function puntosDelAnillo(seg, cat) {
  const puntos = [];
  for (const eje of cat.listaEjes) for (const lectura of lecturasDeEje(seg, cat, eje.id)) puntos.push({ clave: `${eje.id}|${lectura.id}`, eje, lectura });
  return puntos;
}

/** Conteo de indicadores por grupo para un territorio. `conLectura` = con semáforo o con tendencia. */
export function conteoPorGrupo(lecturas, idMunicipio = '') {
  const por = Object.fromEntries(GRUPOS.map((g) => [g.clave, 0]));
  for (const l of lecturas) por[grupoDe(lecturaEn(l, idMunicipio).estado)] += 1;
  const conSemaforo = CLAVES_SEMAFORO.reduce((a, k) => a + por[k], 0);
  return { total: lecturas.length, por, conSemaforo, conLectura: conSemaforo + por.comparativo };
}

/** «Qué pide atención»: Rezago primero, luego Atención; dentro de cada uno, el avance más bajo primero. */
export function pideAtencion(lecturas, idMunicipio = '') {
  const filas = [];
  for (const l of lecturas) {
    const v = lecturaEn(l, idMunicipio);
    if (v.estado === 'rojo' || v.estado === 'amarillo') filas.push({ lectura: l, ...v });
  }
  const peso = (f) => (f.estado === 'rojo' ? 0 : 1);
  return filas.sort((a, b) => peso(a) - peso(b) || (a.avance ?? Infinity) - (b.avance ?? Infinity) || String(a.lectura.id).localeCompare(String(b.lectura.id), 'es', { numeric: true }));
}

/** Matriz municipio × eje: por celda, cuántos indicadores En meta / Atención / Rezago (los demás no cuentan en la celda). */
export function matrizMunicipioEje(seg, cat) {
  const porEje = cat.listaEjes.map((eje) => ({ eje, lecturas: lecturasDeEje(seg, cat, eje.id) }));
  return cat.municipios.map((municipio) => ({
    municipio,
    celdas: porEje.map(({ eje, lecturas }) => {
      const c = conteoPorGrupo(lecturas, municipio.id);
      return { eje, enMeta: c.por['en-meta'], atencion: c.por.atencion, rezago: c.por.rezago, conSemaforo: c.conSemaforo };
    }),
  }));
}

/** Pasos del «qué falta» que se muestran en la Ejecutiva (todos salen de `modelo.embudo`). */
export const PASOS_FALTA = Object.freeze(['catalogo', 'aprobados', 'lb', 'meta', 'listos', 'medicion', 'color']);
export const pasosDeFalta = (seg) => PASOS_FALTA.map((k) => seg.embudo.find((e) => e.clave === k)).filter(Boolean);

/**
 * Categorías que se pretende medir, por estrategia: cuántos indicadores y de qué temas (sector del catálogo).
 * Sale solo del catálogo; no depende de que haya mediciones. `tipos` reparte los indicadores por regla territorial del motor
 * (cada uno cae en uno solo; suman `total`) y `conMeta` cuenta los que ya tienen meta numérica. Un indicador en dos estrategias cuenta en ambas.
 */
export function categoriasPorMedir(seg, cat, sectores = []) {
  const nombre = new Map(sectores.map((s) => [s.id, s.nombre]));
  return cat.listaEjes.map((eje) => {
    const lecturas = lecturasDeEje(seg, cat, eje.id);
    const porTema = new Map();
    for (const l of lecturas) {
      const k = l.indicador.id_sector ?? null;
      porTema.set(k, (porTema.get(k) ?? 0) + 1);
    }
    const temas = [...porTema].map(([id, n]) => ({ id, nombre: nombre.get(id) ?? 'Sin tema asignado', n }))
      .sort((a, b) => b.n - a.n || a.nombre.localeCompare(b.nombre, 'es'));
    // Tipo de indicador según la regla del motor (estatal / razón / conteo / sin clasificar) y cuántos ya tienen meta numérica.
    const tipos = { razon: 0, conteo: 0, estatal: 0, sinClasificar: 0 };
    for (const l of lecturas) {
      if (l.regla.alcance === 'estatal') tipos.estatal += 1;
      else if (l.regla.tipo === 'razon') tipos.razon += 1;
      else if (l.regla.tipo === 'conteo') tipos.conteo += 1;
      else tipos.sinClasificar += 1;
    }
    const conMeta = lecturas.filter((l) => !l.falta.includes('meta numérica')).length;
    return { eje, total: lecturas.length, temas, tipos, conMeta };
  });
}
