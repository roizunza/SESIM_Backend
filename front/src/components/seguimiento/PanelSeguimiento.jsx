import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { X, LayoutDashboard, ChevronsUp, ChevronsDown } from 'lucide-react';
import { modeloSeguimiento } from '../../lib/sesim/seguimiento';
import { ESTADOS } from '../../lib/sesim/lecturaSemaforo';
import { catalogoAlPeriodo, kpisDelPanel, kpisDeMunicipio, enlaceTecnico, inicialValido } from '../../lib/sesim/seguimientoVista';
import { ListaIndicadores, DetalleIndicador } from './SvPorIndicador';
import { Kpis, SelectorPeriodo, SelectorTerritorio } from './SvPiezas';
import { colorDeFamilia, textoValor } from './formatoSeguimiento';

const FILTRO_VACIO = { medicion: 'todos', eje: '', texto: '', grupo: '' };

/**
 * Cuerpo del panel «Seguimiento» (versión de vidrio). Por ahora solo «Por indicador»: cifras clave, gráfica de estados,
 * filtros y lista; al elegir un indicador, su semáforo y el ranking por municipio. «Seguimiento técnico» abre la página con
 * la tabla de indicadores y su ficha. Todo sale del mismo modelo que esa página; aquí no se calcula ningún estado.
 * Al ver un indicador pinta el mapa real con la regla de su unidad (`onColores`).
 */
export default function PanelSeguimiento({ cat, onCerrar, onColores, onMunicipio, alto = 'media', onAlto, inicial = null }) {
  // `inicial` ({ indicador, municipio }) viene de un enlace: se usa solo si el indicador y el municipio existen en el catálogo.
  const [parada] = useState(() => inicialValido(cat, modeloSeguimiento(cat), inicial));
  const [sel, setSel] = useState(parada.indicador ?? '');
  const [municipio, setMunicipio] = useState(parada.municipio ?? '');
  const [filtro, setFiltro] = useState({ ...FILTRO_VACIO, eje: '' });
  const [idPeriodo, setIdPeriodo] = useState('');

  const catP = useMemo(() => catalogoAlPeriodo(cat, idPeriodo), [cat, idPeriodo]);
  const modelo = useMemo(() => modeloSeguimiento(catP), [catP]);
  const kpis = useMemo(() => (municipio ? kpisDeMunicipio(modelo.lista, municipio) : kpisDelPanel(modelo)), [modelo, municipio]);
  const lectura = sel ? modelo.lecturas.get(sel) ?? null : null;

  // Pintar el mapa: razón con color por municipio; conteo y estatal, sin color municipal.
  useEffect(() => {
    if (!lectura || lectura.porMunicipio.size === 0) { onColores?.(null); return undefined; }
    onColores?.(new Map([...lectura.porMunicipio].map(([id, v]) => [id, { color: colorDeFamilia(ESTADOS[v.estado].familia), texto: `${v.rotulo} · ${textoValor(v.valor, lectura.unidad)}` }])));
    return () => onColores?.(null);
  }, [lectura]); // eslint-disable-line react-hooks/exhaustive-deps

  // El municipio elegido se resalta en el mapa (lo pinta el layout con su `resaltarUnidad`).
  useEffect(() => {
    onMunicipio?.(municipio || null);
    return () => onMunicipio?.(null);
  }, [municipio]); // eslint-disable-line react-hooks/exhaustive-deps

  // Al cambiar de territorio los grupos de la gráfica cambian de nombre: se limpia el filtro por grupo.
  const cambiarTerritorio = (id) => { setMunicipio(id); setFiltro((f) => ({ ...f, grupo: '' })); };
  const elegir = (id) => { setSel(id); onAlto?.('media'); };
  const nombreCorto = lectura ? lectura.indicador.nombre : '';
  const titulo = sel || 'Seguimiento';

  return (
    <>
      <div className="sv-cab">
        <button type="button" className="sv-asa" onClick={() => onAlto?.(alto === 'media' ? 'completa' : 'media')} aria-label={alto === 'media' ? 'Ver el panel completo' : 'Ver menos del panel'}>
          {alto === 'media' ? <ChevronsUp size={18} aria-hidden="true" /> : <ChevronsDown size={18} aria-hidden="true" />}
        </button>
        <div className="sv-cab__tit">
          <p className="sv-rotulo">Datos publicados</p>
          <h3 className="sv-titulo" title={nombreCorto || undefined}>{titulo}{sel && nombreCorto ? <span> · {nombreCorto}</span> : null}</h3>
        </div>
        <Link className="sv-ampliar" to={enlaceTecnico()} target="_blank" rel="noopener noreferrer" aria-label="Seguimiento técnico (se abre en otra pestaña)">
          <LayoutDashboard size={16} aria-hidden="true" /> <span>Seguimiento técnico</span>
        </Link>
        <button type="button" className="sv-cerrar" onClick={onCerrar} aria-label="Cerrar y volver al mapa"><X size={22} /></button>
      </div>

      <div className="sv-cuerpo" id="sv-panel">
        <SelectorPeriodo cat={cat} valor={idPeriodo} alCambiar={setIdPeriodo} />
        {!sel && <SelectorTerritorio cat={catP} valor={municipio} alCambiar={cambiarTerritorio} />}
        {!sel && <Kpis kpis={kpis} />}
        {!sel && <ListaIndicadores modelo={modelo} cat={catP} filtro={filtro} alFiltrar={setFiltro} alElegir={elegir} municipio={municipio} />}
        {sel && <DetalleIndicador modelo={modelo} cat={catP} id={sel} municipio={municipio} alMunicipio={cambiarTerritorio} alVolver={() => setSel('')} />}
      </div>
    </>
  );
}
