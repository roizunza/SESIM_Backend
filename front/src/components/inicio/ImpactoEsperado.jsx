import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import EnlaceInstitucional from '../plataforma/EnlaceInstitucional';
import { Layers, FileText, BarChart3, MapPin, ArrowRight, Users } from 'lucide-react';
import { useCatalogo } from '../../lib/sesim/useCatalogo';
import { useFiltros } from '../../lib/sesim/filtrosGlobales';
import { RUTAS, enlace } from '../../lib/rutas';
import { impactoTerritorial } from '../../lib/sesim/impactoTerritorial';
import EstadoCarga, { Esqueleto } from '../plataforma/EstadoCarga';
import { fmtNumero } from '../tablero/formato';
import './SeccionVision.css';

// Solo catálogo y territorio (decisión N3): sin medicion_publica ni umbral_publico.
const TABLAS = ['unidad_territorial', 'v_capa_por_municipio', 'instrumento_normativo', 'indicador', 'capa_indicador'];

/** Cobertura del catálogo por municipio: bloque «Impacto esperado» (antes en Visión), con su filtro, cifras e instrumentos locales. */
export default function ImpactoEsperado() {
  const { filtros, fijar } = useFiltros();
  const { datos, error } = useCatalogo(TABLAS);

  const impacto = useMemo(() => (datos ? impactoTerritorial(datos, filtros.municipio) : null), [datos, filtros.municipio]);
  const municipios = useMemo(() => (datos ? datos.unidad_territorial.filter((u) => u.nivel === 'municipio').sort((a, b) => a.nom_mun.localeCompare(b.nom_mun, 'es')) : []), [datos]);

  const nombreCorte = filtros.municipio ? municipios.find((m) => m.id === filtros.municipio)?.nom_mun : 'Estado de Campeche';

  return (
      <div className="vision__bloque" data-revelar>
        <div className="vision__impacto-cabecera">
          <div className="vision__bloque-cabecera">
            <h3>Impacto esperado · {nombreCorte}</h3>
            <p>Cobertura del sistema por municipio. El municipio que elija aquí se conserva en el catálogo y en el seguimiento.</p>
          </div>
          <label className="vision__selector">
            Municipio
            <select value={filtros.municipio} onChange={(e) => fijar('municipio', e.target.value)} disabled={!municipios.length}>
              <option value="">Todo el estado</option>
              {municipios.map((m) => <option key={m.id} value={m.id}>{m.nom_mun}</option>)}
            </select>
          </label>
        </div>

        {error && <EstadoCarga estado="error" titulo="No se pudo cargar el resumen territorial" mensaje={error} compacto />}
        {!error && !impacto && <Esqueleto alto={130} etiqueta="Cargando resumen territorial" />}
        {impacto && (
          <>
            <div className="impacto">
              {[
                { icono: Users, valor: impacto.poblacion, texto: 'habitantes en el territorio' },
                { icono: BarChart3, valor: impacto.indicadores, texto: 'indicadores del catálogo con capas en el territorio' },
                { icono: Layers, valor: impacto.capas, texto: 'capas geográficas con elementos' },
                { icono: FileText, valor: impacto.instrumentos, texto: 'instrumentos normativos aplicables' },
              ].map(({ icono: Icono, valor, texto }) => (
                <div key={texto} className="impacto__dato">
                  <Icono size={18} aria-hidden="true" />
                  <strong>{fmtNumero(valor)}</strong>
                  <span>{texto}</span>
                </div>
              ))}
            </div>
            <div className="impacto__pie">
              {impacto.locales.length > 0 && (
                <div>
                  <h4><MapPin size={14} aria-hidden="true" /> Instrumentos municipales</h4>
                  <ul className="impacto__chips">
                    {impacto.locales.map((d) => (
                      <li key={d.id}><Link to={enlace.fichaInstrumento(d.id)}>{d.nombre}</Link></li>
                    ))}
                  </ul>
                </div>
              )}
              <EnlaceInstitucional to={RUTAS.tablero} sinAcceso="ocultar" className="impacto__cta">
                Ver indicadores de {nombreCorte} <ArrowRight size={16} aria-hidden="true" />
              </EnlaceInstitucional>
            </div>
          </>
        )}
      </div>
  );
}
