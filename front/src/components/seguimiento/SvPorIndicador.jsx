import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Search, ArrowLeft, FileText, ChevronRight } from 'lucide-react';
import { ETIQUETA_FALTA, ESTADOS } from '../../lib/sesim/lecturaSemaforo';
import { filtrarLista, vistaDe } from '../../lib/sesim/seguimiento';
import { contarMedicion, filtrarMedicion, filtrarGrupo, rankingMunicipios, serieDeIndicador, estadoEnMunicipio, enlaceTecnico, textoSentido, ejesDeIndicador, siguientePaso } from '../../lib/sesim/seguimientoVista';
import ChipEstado from './ChipEstado';
import { Pasos, Chispa, GraficaEstados } from './SvPiezas';
import { textoValor, textoUmbral, unidadCorta } from './formatoSeguimiento';

const MEDICION = [['todos', 'Todos'], ['con', 'Con medición'], ['sin', 'Sin medición']];

/** Lista de indicadores: filtro segmentado con cuántos hay de cada tipo, estrategias, búsqueda y fila con su recorrido de preparación. */
export function ListaIndicadores({ modelo, cat, filtro, alFiltrar, alElegir, municipio = '' }) {
  const nombreMun = municipio ? cat.unidades.get(municipio)?.nom_mun ?? municipio : '';
  const base = useMemo(() => filtrarLista(modelo.lista, { eje: filtro.eje, texto: filtro.texto, cat }), [modelo.lista, filtro.eje, filtro.texto, cat]);
  const conteo = useMemo(() => contarMedicion(base), [base]);
  const visibles = useMemo(() => filtrarGrupo(municipio ? base : filtrarMedicion(base, filtro.medicion), filtro.grupo, municipio), [base, filtro.medicion, filtro.grupo, municipio]);
  const set = (cambio) => alFiltrar({ ...filtro, ...cambio });
  return (
    <div className="sv-lista-vista">
      <GraficaEstados lista={modelo.lista} activo={filtro.grupo} alElegir={(grupo) => set({ grupo })} municipio={municipio} nombreMunicipio={nombreMun} />
      {!municipio && <div className="sv-seg" role="group" aria-label="Filtrar por medición">
        {MEDICION.map(([v, t]) => (
          <button key={v} type="button" aria-pressed={filtro.medicion === v} onClick={() => set({ medicion: v })}>
            {t} <b>{conteo[v === 'todos' ? 'todos' : v]}</b>
          </button>
        ))}
      </div>}
      <div className="sv-ejes" role="group" aria-label="Estrategia">
        <button type="button" className="sv-eje-btn sv-eje-btn--todas" aria-pressed={!filtro.eje} onClick={() => set({ eje: '' })}>Todas</button>
        {cat.listaEjes.map((e) => (
          <button
            key={e.id}
            type="button"
            className="sv-eje-btn"
            data-eje={e.numero_eje}
            aria-pressed={String(filtro.eje) === String(e.id)}
            aria-label={`Estrategia ${e.numero_eje}: ${e.nombre}`}
            title={`${e.numero_eje}. ${e.nombre}`}
            onClick={() => set({ eje: String(filtro.eje) === String(e.id) ? '' : String(e.id) })}
          >{e.numero_eje}</button>
        ))}
      </div>
      <label className="sv-buscar">
        <Search size={16} aria-hidden="true" />
        <span className="sr-only">Buscar indicador</span>
        <input type="search" value={filtro.texto} placeholder="Buscar por clave o nombre" onChange={(e) => set({ texto: e.target.value })} />
      </label>
      <p className="sv-nota" aria-live="polite">{visibles.length} de {modelo.lista.length} indicadores</p>
      <ul className="sv-filas">
        {visibles.map((l) => {
          const sig = siguientePaso(l);
          const enMun = municipio ? estadoEnMunicipio(l, municipio) : null;
          const chip = enMun ? (ESTADOS[enMun]?.familia !== 'pendiente' ? enMun : null) : (l.tieneMedicion ? l.estado : null);
          return (
            <li key={l.id}>
              <button type="button" className="sv-fila" data-id={l.id} onClick={() => alElegir(l.id)}>
                <span className="sv-fila__txt">
                  <span className="sv-fila__nombre"><code>{l.id}</code> {l.indicador.nombre}</span>
                  <Pasos lectura={l} />
                  <small>{sig ? `Siguiente: ${sig.etiqueta.toLowerCase()}` : 'Completo para el semáforo'}</small>
                </span>
                {chip ? <ChipEstado estado={chip} sobreOscuro /> : null}
                <ChevronRight size={16} aria-hidden="true" className="sv-fila__ir" />
              </button>
            </li>
          );
        })}
      </ul>
      {visibles.length === 0 && <p className="sv-nota">Ningún indicador cumple el filtro.</p>}
    </div>
  );
}

function Dato({ etiqueta, children }) {
  return <div className="sv-dato"><dt>{etiqueta}</dt><dd>{children}</dd></div>;
}

/** Detalle de un indicador: semáforo del territorio elegido, sinopsis y ranking por municipio. */
export function DetalleIndicador({ modelo, cat, id, municipio, alMunicipio, alVolver }) {
  const lectura = modelo.lecturas.get(id);
  const vista = useMemo(() => (lectura ? vistaDe(lectura, municipio) : null), [lectura, municipio]);
  const serie = useMemo(() => (lectura ? serieDeIndicador(cat, lectura) : []), [lectura, cat]);
  const ranking = useMemo(() => (lectura ? rankingMunicipios(lectura, cat) : []), [lectura, cat]);
  if (!lectura || !vista) return <p className="sv-nota">Este indicador ya no está en el catálogo publicado.</p>;
  const ind = lectura.indicador;
  const unidad = lectura.unidad;
  const territorio = municipio ? cat.unidades.get(municipio)?.nom_mun ?? municipio : 'Estado de Campeche';
  const nota = municipio ? vista.avisoTerritorio : lectura.aviso;
  const pct = vista.avance === null || vista.avance === undefined ? null : Math.max(0, Math.min(100, vista.avance));
  const ejes = ejesDeIndicador(cat, id);
  const faltaTexto = lectura.falta.map((f) => ETIQUETA_FALTA[f]).join(' · ');
  return (
    <div className="sv-detalle">
      <button type="button" className="sv-volver" onClick={alVolver}><ArrowLeft size={16} aria-hidden="true" /> Todos los indicadores</button>
      <h4 className="sv-detalle__tit"><code>{id}</code> {ind.nombre}</h4>

      <section className="sv-tarjeta sv-semaforo" aria-label="Semáforo" data-estado={vista.estado}>
        <div className="sv-semaforo__fila">
          <ChipEstado estado={vista.estado} sobreOscuro />
          {lectura.tieneMedicion && <Chispa serie={serie} />}
        </div>
        {lectura.tieneMedicion ? (
          <p className="sv-grande"><strong>{textoValor(vista.valor, unidad)}</strong></p>
        ) : (
          <p className="sv-grande sv-grande--vacio"><strong>Sin medición</strong></p>
        )}
        <p className="sv-corte">{vista.periodo ? `${vista.periodo.etiqueta} · ` : ''}{territorio}{lectura.tieneMedicion && serie.length === 1 ? ' · un solo periodo publicado' : ''}</p>
        {nota && <p className="sv-aviso">{nota}</p>}
        <p className="sv-texto">{vista.texto}</p>
        {vista.colorea && pct !== null && (
          <div className="sv-barra" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={`Avance a la meta de ${ind.nombre}`}>
            <i className={`sv-fam-${vista.estado === 'verde' ? 'en-meta' : vista.estado === 'amarillo' ? 'atencion' : 'rezago'}`} style={{ width: `${pct}%` }} />
          </div>
        )}
        {vista.colorea && vista.umbral && <p className="sv-umbral">{textoUmbral(vista.umbral)}</p>}
        {!lectura.tieneMedicion && (
          <>
            <Pasos lectura={lectura} />
            {lectura.falta.length > 0 && <p className="sv-falta">Falta: {faltaTexto}</p>}
          </>
        )}
        <dl className="sv-tres">
          <Dato etiqueta="Línea base">{ind.linea_base === null || ind.linea_base === undefined ? 'Sin línea base' : `${textoValor(Number(ind.linea_base), unidad)}${ind.anio_linea_base ? ` (${ind.anio_linea_base})` : ''}`}</Dato>
          <Dato etiqueta="Meta">{ind.valor_meta === null || ind.valor_meta === undefined ? 'Sin meta numérica' : textoValor(Number(ind.valor_meta), unidad)}</Dato>
          <Dato etiqueta="Sentido">{textoSentido(ind.tendencia)}</Dato>
        </dl>
        <Link className="sv-boton" to={enlaceTecnico(id)} target="_blank" rel="noopener noreferrer"><FileText size={16} aria-hidden="true" /> Ver ficha técnica</Link>
      </section>

      <label className="sv-campo">
        <span>Territorio</span>
        <select value={municipio} onChange={(e) => alMunicipio(e.target.value)}>
          <option value="">Estado de Campeche</option>
          {cat.municipios.map((m) => <option key={m.id} value={m.id}>{m.nom_mun}</option>)}
        </select>
      </label>

      <section className="sv-tarjeta" aria-label="Sinopsis">
        <h5>Sinopsis</h5>
        <dl className="sv-sinopsis">
          {ind.variable && <Dato etiqueta="Qué mide">{ind.variable}</Dato>}
          <Dato etiqueta={ejes.length > 1 ? 'Estrategias' : 'Estrategia'}>
            {ejes.length ? ejes.map((e) => <span key={e.id} className="sv-pill" data-eje={e.numero_eje}>{e.numero_eje}. {e.nombre}</span>) : '—'}
          </Dato>
          {ind.nivel_mir && <Dato etiqueta="Nivel MIR">{ind.nivel_mir}</Dato>}
          <Dato etiqueta="Unidad">{unidad ? `${unidad}${unidadCorta(unidad) && unidadCorta(unidad) !== unidad ? ` (${unidadCorta(unidad)})` : ''}` : 'Sin unidad clasificable'}</Dato>
          <Dato etiqueta="Dónde se evalúa">{lectura.regla.alcance === 'estatal' ? 'A nivel Estado (indicador estatal)' : lectura.regla.evalua === 'municipio' ? 'Por municipio, contra su meta' : lectura.regla.evalua === 'estado' ? 'A nivel Estado, con la suma de los municipios' : 'Pendiente: falta clasificar la unidad'}</Dato>
        </dl>
      </section>

      <section className="sv-tarjeta" aria-label="Ranking por municipio">
        <h5>Por municipio</h5>
        {ranking.length > 0 ? (
          <ol className="sv-ranking">
            {ranking.map((r, i) => (
              <li key={r.id}>
                <button type="button" aria-pressed={municipio === r.id} onClick={() => alMunicipio(municipio === r.id ? '' : r.id)}>
                  <span className="sv-pos">{i + 1}</span>
                  <span className="sv-rk-nom">{r.nombre}</span>
                  <b>{textoValor(r.valor, unidad)}</b>
                  {r.colorea ? <ChipEstado estado={r.estado} sobreOscuro /> : <span className="sv-sinchip" aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="sv-nota">{lectura.regla.alcance === 'estatal' ? 'Indicador estatal: no tiene lectura por municipio.' : 'Sin mediciones municipales publicadas: el mapa queda sin color.'}</p>
        )}
        {ranking.length > 0 && <p className="sv-nota">{lectura.regla.evalua === 'municipio' ? 'Cada municipio con el color de su propio avance.' : 'Este indicador no se colorea por municipio: se evalúa a nivel Estado.'}</p>}
      </section>
    </div>
  );
}
