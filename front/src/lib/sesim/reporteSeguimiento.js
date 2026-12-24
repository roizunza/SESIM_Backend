/**
 * R5 «Estado del seguimiento» (módulo puro salvo `leerSeguimiento`): el corte de la vista Ejecutiva, para el Auditor.
 *
 * No calcula ningún estado ni umbral: reutiliza el motor único de la Ejecutiva (`prepararCatalogo` → `modeloSeguimiento` →
 * `lecturaIndicador`, y `lecturaEn`/`conteoPorGrupo`/`pasosDeFalta` de ejecutiva.js). Aquí solo se leen las tablas en vivo,
 * se eligen las lecturas que entran en el reporte y se ordenan en filas. No crea tablas ni escribe nada en el servidor.
 *
 *   · Corte «al momento de generar»: las tablas se leen del servidor al descargar (`tablasVivas`, sin la memoria de `tabla`).
 *   · Una fila por indicador con la lectura del Estado; y, si se pide, una fila más por cada municipio con lectura propia
 *     (razones con color; conteos «A nivel Estado» con su valor). Los estatales no tienen lectura municipal.
 *   · Lo que no tiene medición publicada queda como «sin medición»: no se calcula ni se rellena ninguna cifra.
 */
import { tablasVivas } from './api.js';
import { prepararCatalogo } from './tablero.js';
import { modeloSeguimiento } from './seguimiento.js';
import { rotuloDe } from './lecturaSemaforo.js';
import { GRUPOS, grupoDe, lecturaEn, lecturasDeEje, conteoPorGrupo, pasosDeFalta, CLAVES_SEMAFORO } from './ejecutiva.js';

/** Tablas que lee la vista Ejecutiva (la misma lista; una prueba compara las dos). */
export const TABLAS_SEGUIMIENTO = Object.freeze(['indicador', 'periodo', 'unidad_territorial', 'eje_tematico', 'fuente_informacion', 'indicador_eje', 'sector', 'medicion_publica', 'umbral_publico']);

const ROTULO_GRUPO = Object.fromEntries(GRUPOS.map((g) => [g.clave, g.rotulo]));
export const rotuloGrupo = (estado) => ROTULO_GRUPO[grupoDe(estado)] ?? 'Sin lectura aún';

const esLocalidad = (idUnidad) => String(idUnidad ?? '').length > 5;
const hayNumero = (v) => v !== null && v !== undefined && v !== '' && !Number.isNaN(Number(v));

/** Cómo se lee un indicador según el motor (regla territorial del acuerdo v6). */
export function comoSeLee(regla) {
  if (regla.alcance === 'estatal') return 'Estatal (unidad 04)';
  if (regla.tipo === 'razon') return 'Razón (color por municipio)';
  if (regla.tipo === 'conteo') return 'Conteo (color en el Estado)';
  return 'Sin clasificar (no colorea)';
}

/**
 * Lee del servidor, en este momento, todo lo que necesita el corte.
 * @param {(nombres:string[])=>Promise<object>} [leerTablas] solo para pruebas; por omisión `tablasVivas`.
 * @returns {Promise<{datos:object, leidoEn:Date}>}
 */
export async function leerSeguimiento(leerTablas = tablasVivas) {
  const datos = await leerTablas([...TABLAS_SEGUIMIENTO]);
  return { datos, leidoEn: new Date() };
}

/**
 * Corte de seguimiento a partir de las tablas leídas.
 * @param {object} datos        tablas del servidor (TABLAS_SEGUIMIENTO)
 * @param {object} [o]
 * @param {Date}   [o.ahora]    momento del corte; de él sale la fecha de los umbrales vigentes (UTC, igual que la Ejecutiva)
 * @param {string} [o.idEje]    id de la estrategia (eje) o '' para todas
 * @param {boolean} [o.conMunicipios] incluye una fila por municipio con lectura propia
 */
export function corteSeguimiento(datos, { ahora = new Date(), idEje = '', conMunicipios = true } = {}) {
  const cat = prepararCatalogo(datos, null);
  const fechaUmbral = ahora.toISOString().slice(0, 10);
  const seg = modeloSeguimiento(cat, { fecha: fechaUmbral });
  const lecturas = lecturasDeEje(seg, cat, idEje);
  const eje = idEje ? cat.listaEjes.find((e) => String(e.id) === String(idEje)) ?? null : null;

  const estrategiasDe = (id) => [...(cat.ejesDe.get(id) ?? [])].map((n) => cat.ejes.get(n)?.numero_eje ?? n).sort((a, b) => a - b);
  const filas = [];
  const nMunicipales = { total: 0 };
  for (const l of lecturas) {
    const base = {
      id: l.id, nombre: l.indicador.nombre, estrategias: estrategiasDe(l.id), comoSeLee: comoSeLee(l.regla), aprobado: l.aprobado,
      unidad: l.unidad, lineaBase: hayNumero(l.indicador.linea_base) ? { valor: Number(l.indicador.linea_base), anio: l.indicador.anio_linea_base ?? null } : null,
      meta: hayNumero(l.indicador.valor_meta) ? Number(l.indicador.valor_meta) : null, sentido: l.indicador.tendencia || null,
      umbral: l.umbral, falta: l.falta, avisos: l.avisos ?? [], tieneMedicion: l.tieneMedicion,
    };
    const lectura = (v, nivel, territorio, idTerritorio) => ({
      ...base, nivel, territorio, idTerritorio, estado: v.estado, rotulo: rotuloDe(v.estado), grupo: grupoDe(v.estado), rotuloGrupo: rotuloGrupo(v.estado),
      periodo: v.periodo?.etiqueta ?? null, valor: hayNumero(v.valor) ? Number(v.valor) : null, avance: hayNumero(v.avance) ? Number(v.avance) : null,
      texto: v.texto ?? '', aviso: v.aviso ?? '', conSemaforo: CLAVES_SEMAFORO.includes(grupoDe(v.estado)),
    });
    filas.push(lectura(lecturaEn(l, ''), 'Estado', 'Estado de Campeche', '04'));
    if (conMunicipios && l.regla.alcance === 'municipal') {
      for (const m of cat.municipios) {
        if (!l.porMunicipio.has(m.id)) continue; // solo municipios con lectura propia: no se rellenan los que no tienen medición
        filas.push(lectura(lecturaEn(l, m.id), 'Municipio', m.nom_mun, m.id));
        nMunicipales.total += 1;
      }
    }
  }

  const conteo = conteoPorGrupo(lecturas, '');
  const idsCatalogo = new Set(seg.lista.map((l) => l.id));
  const medicionesDelCatalogo = cat.mediciones.filter((m) => idsCatalogo.has(m.id_indicador));
  const localidades = medicionesDelCatalogo.filter((m) => esLocalidad(m.id_unidad) && hayNumero(m.valor)).length;
  return {
    cat, seg, eje, idEje: idEje ? String(idEje) : '', conMunicipios, ahora, fechaUmbral, lecturas, filas,
    nFilasEstado: lecturas.length, nFilasMunicipio: nMunicipales.total,
    conteo, resumen: GRUPOS.map((g) => ({ clave: g.clave, rotulo: g.rotulo, n: conteo.por[g.clave] })).filter((r) => r.n > 0),
    pasos: pasosDeFalta(seg),
    nMediciones: cat.mediciones.length, sinMediciones: seg.sinMediciones, ultimoPeriodo: seg.ultimoPeriodo?.etiqueta ?? null,
    municipiosConDato: seg.cobertura.municipios, totalMunicipios: seg.cobertura.totalMunicipios, medicionesDeLocalidad: localidades,
    conMedicion: lecturas.filter((l) => l.tieneMedicion).length,
    aprobados: lecturas.filter((l) => l.aprobado).length,
    conColor: lecturas.filter((l) => l.colorea).length,
  };
}
