import { useMemo } from 'react';
import { CalendarRange, Check, MapPin } from 'lucide-react';
import { pasosPreparacion, distribucionDe } from '../../lib/sesim/seguimientoVista';
import { fmtNumero } from '../tablero/formato';

/** Recorrido de preparación de un indicador: Aprobado → Línea base → Meta → Medición. Estado = punto + palabra, nunca solo color. */
export function Pasos({ lectura }) {
  const pasos = pasosPreparacion(lectura);
  return (
    <ul className="sv-pasos" aria-label="Preparación del indicador">
      {pasos.map((p) => (
        <li key={p.clave} className={`sv-paso${p.listo ? ' sv-paso--ok' : ''}`}>
          <i aria-hidden="true">{p.listo && <Check size={9} strokeWidth={4} />}</i>
          <span>{p.etiqueta}</span>
          <span className="sr-only">{p.listo ? ': listo' : ': falta'}</span>
        </li>
      ))}
    </ul>
  );
}

/** Cifras clave: en «día uno» lo que se sabe de la captura; con color, el estado de los indicadores. */
export function Kpis({ kpis }) {
  return (
    <>
      <ul className="sv-kpis" aria-label="Cifras clave">
        {kpis.items.map((k) => (
          <li key={k.clave} className={k.familia ? `sv-fam-${k.familia}` : ''} data-kpi={k.clave}>
            <b>{fmtNumero(k.n)}</b>
            <span>{k.etiqueta}</span>
          </li>
        ))}
      </ul>
      {kpis.nota && <p className="sv-nota sv-nota--kpi">{kpis.nota}</p>}
    </>
  );
}

/** Línea pequeña de la serie (valor por periodo). Es decorativa: el dato va escrito al lado. */
export function Chispa({ serie }) {
  if (serie.length < 2) return null;
  const vs = serie.map((p) => p.valor);
  const min = Math.min(...vs);
  const max = Math.max(...vs);
  const span = max - min || 1;
  const x = (i) => 4 + (i * 112) / (serie.length - 1);
  const y = (v) => 30 - ((v - min) / span) * 24;
  const puntos = serie.map((p, i) => `${x(i).toFixed(1)},${y(p.valor).toFixed(1)}`).join(' ');
  return (
    <svg className="sv-chispa" viewBox="0 0 120 36" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <polyline points={puntos} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {serie.map((p, i) => <circle key={p.periodo.id} cx={x(i)} cy={y(p.valor)} r={i === serie.length - 1 ? 3 : 2} fill="currentColor" />)}
    </svg>
  );
}

/** Corte por periodo: «Último publicado» o uno de los periodos que sí tienen mediciones. Sin periodos, queda desactivado y lo dice. */
export function SelectorPeriodo({ cat, valor, alCambiar }) {
  const periodos = [...cat.periodosConDato].reverse();
  const vacio = periodos.length === 0;
  return (
    <label className="sv-periodo">
      <CalendarRange size={16} aria-hidden="true" />
      <span>Periodo</span>
      <select value={vacio ? '' : valor} onChange={(e) => alCambiar(e.target.value)} disabled={vacio} aria-label="Periodo de las mediciones">
        {vacio ? <option value="">Sin periodos con mediciones publicadas</option> : <option value="">Último publicado</option>}
        {periodos.map((p) => <option key={p.id} value={p.id}>{p.etiqueta}</option>)}
      </select>
    </label>
  );
}

/** Territorio de lectura: el Estado o un municipio. Con municipio, cifras, gráfica y lista leen lo que dice cada indicador allí. */
export function SelectorTerritorio({ cat, valor, alCambiar }) {
  const municipios = [...cat.municipios].sort((a, b) => String(a.nom_mun).localeCompare(String(b.nom_mun), 'es'));
  return (
    <label className="sv-territorio" data-activo={valor ? 'true' : 'false'}>
      <MapPin size={16} aria-hidden="true" />
      <span>Territorio</span>
      <select value={valor} onChange={(e) => alCambiar(e.target.value)} aria-label="Territorio de lectura">
        <option value="">Estado de Campeche</option>
        {municipios.map((m) => <option key={m.id} value={m.id}>{m.nom_mun}</option>)}
      </select>
    </label>
  );
}

/**
 * Gráfica de estados: una barra apilada (cada indicador en un solo grupo) y debajo la leyenda, que son los botones del filtro.
 * La barra es solo dibujo; el estado se lee en las palabras y los números de la leyenda, nunca solo por el color.
 */
export function GraficaEstados({ lista, activo, alElegir, municipio = '', nombreMunicipio = '' }) {
  const dist = useMemo(() => distribucionDe(lista, municipio), [lista, municipio]);
  const total = lista.length;
  const resumen = dist.filter((d) => d.n > 0).map((d) => `${d.rotulo}: ${d.n}`).join(', ');
  return (
    <section className="sv-grafica" aria-label="Estado de los indicadores">
      <p className="sv-grafica__tit">Indicadores por estado <span>· {municipio ? `en ${nombreMunicipio}` : 'uno en cada grupo'}</span></p>
      <div className="sv-grafica__barra" role="img" aria-label={`${total} indicadores${municipio ? ` en ${nombreMunicipio}` : ''}. ${resumen}`}>
        {dist.filter((d) => d.n > 0).map((d) => (
          <i key={d.clave} className={`sv-fam-${d.familia} sv-g-${d.clave}`} style={{ flexGrow: d.n }} title={d.ayuda ? `${d.rotulo}: ${d.n} · ${d.ayuda}` : `${d.rotulo}: ${d.n}`} />
        ))}
      </div>
      <div className="sv-grafica__ley" role="group" aria-label="Filtrar por estado">
        {dist.map((d) => (
          <button key={d.clave} type="button" className={`sv-grafica__op sv-fam-${d.familia} sv-g-${d.clave}`} data-grupo={d.clave} title={d.ayuda} disabled={d.n === 0 && activo !== d.clave}
            aria-pressed={activo === d.clave} onClick={() => alElegir(activo === d.clave ? '' : d.clave)}>
            <i aria-hidden="true" />
            <span>{d.rotulo}</span>
            <b>{fmtNumero(d.n)}</b>
          </button>
        ))}
      </div>
    </section>
  );
}
