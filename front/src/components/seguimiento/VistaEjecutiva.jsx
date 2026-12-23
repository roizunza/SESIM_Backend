import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCatalogo } from '../../lib/sesim/useCatalogo';
import { useFiltros } from '../../lib/sesim/filtrosGlobales';
import { useFiltrosEnUrl } from '../../lib/sesim/useFiltrosEnUrl';
import { prepararCatalogo } from '../../lib/sesim/tablero';
import { modeloSeguimiento } from '../../lib/sesim/seguimiento';
import { ETIQUETA_FALTA, rotuloDe } from '../../lib/sesim/lecturaSemaforo';
import { GRUPOS, grupoDe, lecturaEn, lecturasDeEje, puntosDelAnillo, conteoPorGrupo, pideAtencion, matrizMunicipioEje, pasosDeFalta, categoriasPorMedir } from '../../lib/sesim/ejecutiva';
import { SINOPSIS } from '../../lib/sesim/tableroTextos';
import { EJES_ESTRATEGICOS } from '../../lib/ejesEstrategicos';
import { enlace } from '../../lib/rutas';
import EstadoCarga, { Esqueleto } from '../plataforma/EstadoCarga';
import AnilloEjecutivo from './AnilloEjecutivo';
import ChipEstado from './ChipEstado';
import { textoValor, textoUmbral } from './formatoSeguimiento';
import './Ejecutiva.css';

const TABLAS = ['indicador', 'periodo', 'unidad_territorial', 'eje_tematico', 'fuente_informacion', 'indicador_eje', 'sector', 'medicion_publica', 'umbral_publico'];
const LIMITE_ATENCION = 12;
const ANCHO_UNA_PANTALLA = 1100;
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const nombreEje = (e) => (EJES_ESTRATEGICOS.find((x) => x.numero === e.numero_eje)?.tituloCorto ?? `${e.numero_eje}. ${e.nombre}`).replace(/^\d+\.\s*/, '');

/**
 * «Una sola pantalla»: en escritorio el lienzo ocupa exactamente lo que queda de la ventana debajo de la cabecera y cada
 * columna se desplaza por dentro, así la página no se mueve al leer. En pantallas angostas (apiladas) fluye normal.
 */
function useUnaPantalla(ref, listo) {
  const [activa, setActiva] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const ajustar = () => {
      const ancho = window.innerWidth >= ANCHO_UNA_PANTALLA;
      setActiva(ancho);
      if (!ancho) { el.style.removeProperty('--ex-alto'); return; }
      const arriba = el.getBoundingClientRect().top + window.scrollY;
      el.style.setProperty('--ex-alto', `${Math.max(560, Math.round(window.innerHeight - arriba - 14))}px`);
    };
    ajustar();
    const t = window.setTimeout(ajustar, 250); // tras acomodarse tipografías y cabecera
    window.addEventListener('resize', ajustar);
    return () => { window.clearTimeout(t); window.removeEventListener('resize', ajustar); };
  }, [ref, listo]);
  return activa;
}

/** Barra apilada por grupo (el color nunca va solo: lleva leyenda con palabra y número). */
function Apilada({ conteo, chica = false }) {
  const partes = GRUPOS.filter((g) => conteo.por[g.clave] > 0);
  return (
    <div className={`ex-apilada${chica ? ' ex-apilada--chica' : ''}`} role="img" aria-label={partes.map((g) => `${g.rotulo} ${conteo.por[g.clave]}`).join(', ')}>
      {partes.map((g) => <i key={g.clave} className={`ex-fam-${g.clave}`} style={{ flex: conteo.por[g.clave] }} />)}
    </div>
  );
}

/**
 * Vista «Ejecutiva» de `/seguimiento/tablero`: el mismo modelo del cajón y de la vista Técnica (modeloSeguimiento),
 * leído por territorio y estrategia con el lenguaje visual del tablero público. Elegir municipio, estrategia o indicador
 * usa los filtros globales: se conservan al pasar a la vista Técnica.
 */
export default function VistaEjecutiva() {
  useFiltrosEnUrl();
  const { filtros, fijar } = useFiltros();
  const { datos, error } = useCatalogo(TABLAS);
  const navigate = useNavigate();
  const [grupo, setGrupo] = useState('');
  const [panelDer, setPanelDer] = useState('');
  const lienzo = useRef(null);
  

  const cat = useMemo(() => (datos ? prepararCatalogo(datos, null) : null), [datos]);
  const seg = useMemo(() => (cat ? modeloSeguimiento(cat) : null), [cat]);

  const idMun = filtros.municipio || '';
  const idEje = filtros.eje ? String(filtros.eje) : '';
  const sel = filtros.indicador || '';

  const calculo = useMemo(() => {
    if (!seg || !cat) return null;
    const puntos = puntosDelAnillo(seg, cat).map((p) => {
      const v = lecturaEn(p.lectura, idMun);
      return { clave: p.clave, eje: p.eje, id: p.lectura.id, estado: v.estado, rotulo: rotuloDe(v.estado) };
    });
    return { puntos, matriz: matrizMunicipioEje(seg, cat), pasos: pasosDeFalta(seg), categorias: categoriasPorMedir(seg, cat, datos?.sector ?? []) };
  }, [seg, cat, idMun, datos]);

  const unaPantalla = useUnaPantalla(lienzo, Boolean(seg && cat && calculo));

  if (error) return <EstadoCarga estado="error" titulo="No se pudo cargar el seguimiento" mensaje={error} accion={{ etiqueta: 'Reintentar', onClick: () => window.location.reload() }} />;
  if (!cat || !seg || !calculo) return <div aria-busy="true"><Esqueleto alto={520} etiqueta="Cargando la vista ejecutiva" /></div>;

  const eje = cat.listaEjes.find((e) => String(e.id) === idEje) ?? null;
  const municipio = idMun ? cat.unidades.get(idMun) : null;
  const territorio = municipio ? municipio.nom_mun : 'Estado de Campeche';
  const enAlcance = lecturasDeEje(seg, cat, idEje);
  const conteo = conteoPorGrupo(enAlcance, idMun);
  const atencion = pideAtencion(enAlcance, idMun);
  const lecturaSel = sel ? seg.lecturas.get(sel) ?? null : null;
  const vSel = lecturaSel ? lecturaEn(lecturaSel, idMun) : null;
  const sinColor = seg.embudo.find((e) => e.clave === 'color').n === 0;

  const puntos = calculo.puntos.map((p) => ({ ...p, atenuado: (idEje && String(p.eje.id) !== idEje) || (grupo && grupoDe(p.estado) !== grupo) }));
  const nVisibles = puntos.filter((p) => !p.atenuado).length;

  const alEje = (id) => { setGrupo(''); fijar('eje', idEje === String(id) ? '' : String(id)); };
  const alMunicipio = (id) => fijar('municipio', id);
  const alIndicador = (id) => fijar('indicador', sel === id ? '' : id);
  const celda = (idM, idE) => { if (idMun === idM && idEje === String(idE)) { fijar('municipio', ''); fijar('eje', ''); } else { fijar('municipio', idM); fijar('eje', String(idE)); } };
  const limpiar = () => { setGrupo(''); fijar('municipio', ''); fijar('eje', ''); fijar('indicador', ''); };

  const filtrado = Boolean(idMun || idEje || grupo || sel);
  const leyenda = GRUPOS.filter((g) => g.clave !== 'neutro' || conteo.por.neutro > 0);
  const verPanel = sinColor ? 'medir' : (panelDer || 'matriz');
  const categorias = calculo.categorias.filter((c) => !idEje || String(c.eje.id) === idEje);

  return (
    <div className={`ex-lienzo${unaPantalla ? ' ex-una' : ''}`} ref={lienzo}>
      <div className="ex">
        {/* Columna A: lectura general, por estrategia, qué falta */}
        <div className="ex-col">
          <section className="ex-tarjeta" aria-labelledby="ex-lectura">
            <div className="ex-lbl" id="ex-lectura">Lectura general · {territorio}{eje ? ` · Estrategia ${eje.numero_eje}` : ''}</div>
            <p className="ex-grande">{conteo.conLectura}<small>de {conteo.total} indicadores con lectura</small></p>
            <Apilada conteo={conteo} />
            <div className="ex-leyenda" role="group" aria-label="Filtrar por estado">
              {leyenda.map((g) => (
                <button key={g.clave} type="button" className={`ex-fam-${g.clave}${g.clave === 'pendiente' ? ' ex-hueco' : ''}${grupo && grupo !== g.clave ? ' ex-tenue' : ''}`} aria-pressed={grupo === g.clave} onClick={() => setGrupo(grupo === g.clave ? '' : g.clave)}>
                  <i aria-hidden="true" />{g.rotulo} <b>{conteo.por[g.clave]}</b>
                </button>
              ))}
            </div>
            <p className="ex-nota">
              {sinColor
                ? 'Hoy ningún indicador tiene color: el semáforo se enciende con aprobación, línea base, meta y medición publicada.'
                : 'Cuenta cada indicador una vez. «Sin semáforo» = tiene tendencia contra su línea base, pero no meta numérica.'}
            </p>
          </section>

          <section className="ex-tarjeta" aria-labelledby="ex-estr">
            <h2 className="ex-h2" id="ex-estr">Por estrategia</h2>
            <div className="ex-estr">
              {cat.listaEjes.map((e) => {
                const c = conteoPorGrupo(lecturasDeEje(seg, cat, e.id), idMun);
                const on = idEje === String(e.id);
                return (
                  <button key={e.id} type="button" style={{ '--ec': `var(--ex-e${e.numero_eje})` }} aria-pressed={on} className={idEje && !on ? 'ex-dim' : ''} onClick={() => alEje(e.id)}>
                    <span className="ex-estr__n">{e.numero_eje}</span>
                    <span className="ex-estr__t">{nombreEje(e)}</span>
                    <span className="ex-estr__v">{c.conLectura}<small> / {c.total}</small></span>
                    <Apilada conteo={c} chica />
                  </button>
                );
              })}
            </div>
          </section>

          <section className="ex-tarjeta" aria-labelledby="ex-falta">
            <h2 className="ex-h2" id="ex-falta">Qué falta para encender el semáforo</h2>
            <ul className="ex-falta">
              {calculo.pasos.map((p) => (
                <li key={p.clave}>
                  <span>{p.etiqueta}</span><b>{p.n}</b>
                  <span className="ex-falta__barra"><i style={{ width: `${seg.total ? (p.n / seg.total) * 100 : 0}%` }} /></span>
                </li>
              ))}
            </ul>
            <p className="ex-nota">Cada barra cuenta por separado: un indicador puede estar en varias.{seg.sinMediciones ? ' El servidor no tiene mediciones publicadas que mostrar.' : ''}</p>
          </section>
        </div>

        {/* Columna B: anillo (fijo: no se mueve al leer un indicador) */}
        <div className="ex-col ex-col--anillo">
          <section className="ex-tarjeta ex-medio" aria-labelledby="ex-titulo">
            <div className="ex-cab">
              <div className="ex-cab__tit">
                <div className="ex-lbl">Seguimiento · datos publicados</div>
                <h2 className="ex-h1" id="ex-titulo">{territorio}</h2>
                <p className="ex-sub">{municipio ? 'Municipio' : `${cat.municipios.length} municipios`}{eje ? ` · Estrategia ${eje.numero_eje} · ${nombreEje(eje)}` : ''}{grupo ? ` · ${GRUPOS.find((g) => g.clave === grupo).rotulo}` : ''}</p>
              </div>
              <div className="ex-acc">
                <select aria-label="Municipio" value={idMun} onChange={(ev) => alMunicipio(ev.target.value)}>
                  <option value="">Todo el estado</option>
                  {cat.municipios.map((m) => <option key={m.id} value={m.id}>{m.nom_mun}</option>)}
                </select>
                <button type="button" className="ex-enlace" onClick={limpiar} disabled={!filtrado}>Ver todo</button>
              </div>
            </div>
            <p className="ex-nota ex-nota--anillo">Afuera, los {cat.municipios.length} municipios; adentro, un punto por indicador de cada estrategia (algunos cuentan en dos). El color es su estado para lo que elijas. Toca un punto para leerlo.</p>
            <div className="ex-anillo">
              <AnilloEjecutivo municipios={cat.municipios} ejes={cat.listaEjes} puntos={puntos} municipio={idMun} eje={idEje} indicador={sel}
                centro={{ n: nVisibles, rotulo: `PUNTOS · ${municipio ? municipio.nom_mun.toUpperCase() : 'ESTADO'}` }} alMunicipio={alMunicipio} alEje={alEje} alIndicador={alIndicador} />
            </div>

            <div className="ex-info" aria-live="polite">
              {lecturaSel && vSel ? (
                <>
                  <div className="ex-info__cuerpo">
                    <div className="ex-lbl">Indicador · {lecturaSel.id} · {[...(cat.ejesDe.get(lecturaSel.id) ?? [])].map((n) => `Estrategia ${cat.ejes.get(n)?.numero_eje ?? n}`).join(' y ')}</div>
                    <h3>{lecturaSel.indicador.nombre}</h3>
                    <div className="ex-fila"><ChipEstado estado={vSel.estado} sobreOscuro /><span className="ex-sub">{territorio}{vSel.periodo ? ` · ${vSel.periodo.etiqueta}` : ''}{vSel.valor !== null && vSel.valor !== undefined ? ` · ${textoValor(vSel.valor, lecturaSel.unidad)}` : ''}</span></div>
                    <p>{vSel.texto}</p>
                    {vSel.aviso && <p className="ex-nota">{vSel.aviso}</p>}
                    {(vSel.estado === 'en preparación' || vSel.estado === 'por definir') && lecturaSel.falta.length > 0 && <p className="ex-nota">Falta: {lecturaSel.falta.map((f) => ETIQUETA_FALTA[f]?.replace(/^Sin /, '').toLowerCase() ?? f).join(' · ')}</p>}
                  </div>
                  <div className="ex-fila ex-info__acc">
                    <button type="button" className="ex-boton" onClick={() => navigate(enlace.seguimientoEnMapa(lecturaSel.id, idMun))}>Ver en el mapa</button>
                    <button type="button" className="ex-enlace" onClick={() => fijar('indicador', '')}>Quitar selección</button>
                  </div>
                </>
              ) : municipio ? (
                <div className="ex-info__cuerpo">
                  <div className="ex-lbl">Municipio</div>
                  <h3>{municipio.nom_mun}</h3>
                  <p>{sinColor
                    ? 'Sin lecturas todavía: ningún indicador tiene medición publicada con aprobación, línea base y meta.'
                    : `${conteo.por['en-meta']} en meta, ${conteo.por.atencion} en atención y ${conteo.por.rezago} en rezago, de ${conteo.total} indicadores${eje ? ` de la estrategia ${eje.numero_eje}` : ''}. ${conteo.por.neutro} se leen a nivel Estado.`}</p>
                  <p className="ex-nota">Toca un punto para leer un indicador, o «Ver todo» para volver al Estado.</p>
                </div>
              ) : (
                <div className="ex-info__cuerpo">
                  <div className="ex-lbl">Cómo se lee</div>
                  <h3>Estado de Campeche · {cat.municipios.length} municipios · {seg.total} indicadores</h3>
                  <p>Hay {puntos.length} puntos porque {puntos.length - seg.total} indicadores cuentan en dos estrategias. Un círculo vacío es un indicador sin lectura aún; uno lleno tiene estado. El color nunca va solo: cada estado trae su palabra.</p>
                  <p className="ex-nota">En el Estado, las razones se leen «Por municipio»: elige un municipio para ver su color.</p>
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Columna C: atención y, debajo, qué se va a medir / matriz */}
        <div className="ex-col ex-col--der">
          <section className="ex-tarjeta ex-tarjeta--atencion" aria-labelledby="ex-atencion">
            <h2 className="ex-h2" id="ex-atencion">Qué pide atención</h2>
            <p className="ex-sub">Primero Rezago, luego Atención · {territorio}{eje ? ` · Estrategia ${eje.numero_eje}` : ''}</p>
            {atencion.length === 0 ? (
              <div className="ex-vacio">
                {sinColor
                  ? <><b>Aún no hay indicadores con semáforo.</b> Se necesita: aprobación del Titular, línea base con fuente, meta numérica y al menos una medición publicada. La lista queda vacía a propósito: no se pinta un color sin sustento.</>
                  : 'Ningún indicador en Rezago ni en Atención para esta selección.'}
              </div>
            ) : (
              <ul className="ex-atencion">
                {atencion.slice(0, LIMITE_ATENCION).map((f) => (
                  <li key={f.lectura.id}>
                    <button type="button" className={`ex-fam-${grupoDe(f.estado)}`} onClick={() => fijar('indicador', f.lectura.id)}>
                      <span><code>{f.lectura.id}</code><span className="ex-atencion__t">{f.lectura.indicador.nombre}</span></span>
                      <span className="ex-atencion__v">{f.avance === null ? '—' : `${Math.round(f.avance)} %`}</span>
                      <span className="ex-atencion__c"><ChipEstado estado={f.estado} sobreOscuro /></span>
                      {f.lectura.umbral && <small className="ex-atencion__u">{textoUmbral(f.lectura.umbral)}</small>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {atencion.length > LIMITE_ATENCION && <p className="ex-nota">+ {atencion.length - LIMITE_ATENCION} más con esta selección: elige un municipio o una estrategia para afinar.</p>}
          </section>

          <section className="ex-tarjeta ex-tarjeta--panel" aria-label="Qué se va a medir y municipio por estrategia">
            {sinColor ? (
              <h2 className="ex-h2" id="ex-medir">Qué se va a medir</h2>
            ) : (
              <div className="ex-tabs" role="tablist" aria-label="Vista de la tarjeta">
                <button type="button" role="tab" id="ex-tab-matriz" aria-selected={verPanel === 'matriz'} aria-controls="ex-panel" onClick={() => setPanelDer('matriz')}>Municipio × estrategia</button>
                <button type="button" role="tab" id="ex-tab-medir" aria-selected={verPanel === 'medir'} aria-controls="ex-panel" onClick={() => setPanelDer('medir')}>Qué se va a medir</button>
              </div>
            )}
            <div className="ex-panel" id="ex-panel" role={sinColor ? undefined : 'tabpanel'} aria-labelledby={sinColor ? undefined : `ex-tab-${verPanel}`}>
              {verPanel === 'medir' ? (
                <>
                  <p className="ex-sub">Categorías del catálogo{eje ? ` · Estrategia ${eje.numero_eje}` : ''}. {sinColor ? 'Cuando haya mediciones publicadas, aquí se mostrarán las estadísticas y el semáforo por estrategia y municipio.' : 'Lo que cada estrategia se propone medir, con o sin semáforo todavía.'}</p>
                  <ul className="ex-medir">
                    {categorias.map((c) => (
                      <li key={c.eje.id} style={{ '--ec': `var(--ex-e${c.eje.numero_eje})` }}>
                        <div className="ex-medir__cab"><span className="ex-estr__n">{c.eje.numero_eje}</span><b>{nombreEje(c.eje)}</b><span className="ex-medir__n">{c.total} indicadores</span></div>
                        {SINOPSIS[c.eje.numero_eje - 1] && <p>{SINOPSIS[c.eje.numero_eje - 1]}</p>}
                        <p className="ex-medir__tipos">
                          {[plural(c.tipos.razon, 'razón', 'razones'), plural(c.tipos.conteo, 'conteo', 'conteos'), plural(c.tipos.estatal, 'estatal', 'estatales'), c.tipos.sinClasificar > 0 && `${c.tipos.sinClasificar} sin clasificar`].filter(Boolean).join(' · ')}
                          {' · '}<b>{c.conMeta}</b> con meta numérica
                        </p>
                        <details className="ex-medir__temas">
                          <summary>Temas · {c.temas.length}</summary>
                          <ul>
                            {c.temas.map((t) => <li key={t.id ?? 'sin'}><span>{t.nombre}</span><b>{t.n}</b></li>)}
                          </ul>
                        </details>
                      </li>
                    ))}
                  </ul>
                  <p className="ex-nota">Los temas son los sectores del catálogo. Un indicador que pertenece a dos estrategias se cuenta en ambas. Las razones se colorean por municipio; los conteos y los estatales, a nivel Estado.</p>
                </>
              ) : (
                <>
                  <p className="ex-sub">Cada celda reparte los indicadores con semáforo: En meta · Atención · Rezago.</p>
                  <table className="ex-matriz">
                    <thead><tr><th scope="col">Municipio</th>{cat.listaEjes.map((e) => <th scope="col" key={e.id} title={nombreEje(e)}>E{e.numero_eje}</th>)}</tr></thead>
                    <tbody>
                      {calculo.matriz.map((f) => (
                        <tr key={f.municipio.id} className={idMun === f.municipio.id ? 'ex-matriz--on' : ''}>
                          <th scope="row">{f.municipio.nom_mun}</th>
                          {f.celdas.map((c) => {
                            const on = idMun === f.municipio.id && idEje === String(c.eje.id);
                            const texto = `${f.municipio.nom_mun}, estrategia ${c.eje.numero_eje}: ${c.conSemaforo ? `${c.enMeta} en meta, ${c.atencion} en atención, ${c.rezago} en rezago` : 'sin semáforo'}`;
                            return (
                              <td key={c.eje.id}>
                                <button type="button" className={`${c.conSemaforo ? '' : 'ex-nada'}${on ? ' ex-sel' : ''}`} aria-label={texto} aria-pressed={on} title={texto} onClick={() => celda(f.municipio.id, c.eje.id)}>
                                  {c.conSemaforo ? (
                                    <>
                                      {c.enMeta > 0 && <i className="ex-fam-en-meta" style={{ flex: c.enMeta }} />}
                                      {c.atencion > 0 && <i className="ex-fam-atencion" style={{ flex: c.atencion }} />}
                                      {c.rezago > 0 && <i className="ex-fam-rezago" style={{ flex: c.rezago }} />}
                                    </>
                                  ) : '·'}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="ex-nota">«·» = ninguno de los indicadores de esa estrategia tiene semáforo en ese municipio.</p>
                </>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
