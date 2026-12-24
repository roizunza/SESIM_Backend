import { useEffect, useMemo, useState } from 'react';
import {
  X, Info, Loader2, BadgeCheck, CornerUpLeft, Trash2, RotateCcw, CircleCheck, CircleDashed, Check, Circle, Link2, MapPin, EyeOff, Lock, Ban, Send, MessageSquareWarning,
} from 'lucide-react';
import { backend } from '../../../lib/sesim/supabase';
import { tablas } from '../../../lib/sesim/api';
import { guardarIndicador, enviarIndicadorARevision, rechazarIndicador } from '../../../lib/sesim/catalogoApi';
import { leerIndicador } from '../../../lib/sesim/indicadoresEnvio';
import {
  SECCIONES, UNIDADES_MEDIDA, FRECUENCIAS, TIPOS_META, NIVELES_MIR, TENDENCIAS, ROTULO_ESTADO, ROTULO_CORRESPONDENCIA,
  lleno, medidor, accionesFicha, formularioDe, validarFormulario, cargaGuardar, cargaAprobar, cargaRetirar, cargaBaja, cargaReactivar,
  vinculosDe, recomendadoCumplido, faltanDatos, DATOS_PARA_TITULAR, comentarioDevolucion, fechaHora,
} from './reglasFichaIndicador';
import ValidacionesUnidad from './ValidacionesUnidad';
import './FichaIndicador.css';

/**
 * Ficha del indicador (Bloque 1 y Bloque 2): el detalle se abre a la derecha, con el diseño del cajón del Capturista.
 *  · Administrador: da de alta y edita mientras el indicador no esté aprobado NI enviado; ve el medidor «para aprobar» en vivo.
 *    Con todos los datos lo envía a revisión (`api.fn_enviar_indicador_revision`); enviado, la ficha queda bloqueada y NO hay «retirar envío».
 *    Si el Titular lo devolvió, ve su nota de forma visible y corrige.
 *  · Titular: solo revisa en pantalla (I2). De un indicador ENVIADO solo aprueba o devuelve con comentario obligatorio
 *    (`api.fn_rechazar_indicador`); retira la aprobación, da de baja y reactiva como antes.
 * Se guarda con `api.fn_guardar_indicador`; la base decide por rol y vuelve a exigir las compuertas (envío, bloqueo y aprobación).
 */

const esMovil = () => globalThis.matchMedia?.('(max-width: 820px)').matches ?? false;


function Marca({ ind, c }) {
  if (c.nivel === 0) return null;
  const hecho = c.tipo === 'booleano' || c.clave === 'tipo_meta' ? recomendadoCumplido(ind, c.clave) : lleno(ind?.[c.clave]);
  if (hecho) return <span className="fi-marca fi-marca--lleno">lleno</span>;
  if (c.nivel === 1) return <span className="fi-marca fi-marca--req">necesario (uno de dos)</span>;
  // Desde la 263 cuatro de estos datos bloquean el envío a revisión; solo «Nivel estatal» es opcional.
  return DATOS_PARA_TITULAR.includes(c.clave)
    ? <span className="fi-marca fi-marca--req">necesario para enviar</span>
    : <span className="fi-marca fi-marca--reco">opcional</span>;
}

function Medidor({ m }) {
  return (
    <div className="fi-med" aria-label="Medidor para aprobar">
      <div className={`fi-med__min${m.minimo ? ' fi-med__min--ok' : ''}`} role="status">
        {m.minimo ? <CircleCheck size={20} aria-hidden="true" /> : <CircleDashed size={20} aria-hidden="true" />}
        <div>
          <strong>{m.minimo ? 'Mínimo cumplido' : 'Falta lo mínimo para aprobar'}</strong>
          <small>La base exige <em>tendencia o valor de la meta</em>. {m.minimo ? '' : 'Mientras no se llene uno de los dos, no se puede aprobar.'}</small>
        </div>
      </div>
      <div>
        <div className="fi-med__tit"><strong>Datos para enviar a revisión · {m.nParaEnviar} de {m.totalParaEnviar}</strong> <small>(los {m.totalParaEnviar} bloquean el envío; «Nivel estatal» es opcional)</small></div>
        <div className="fi-med__celdas" aria-hidden="true">{m.recomendados.map((r) => <i key={r.clave} className={r.cumplido ? 'on' : ''} />)}</div>
      </div>
      <ul className="fi-med__recos">
        {m.recomendados.map((r) => (
          <li key={r.clave} className={`fi-reco${r.cumplido ? ' on' : ''}`}>{r.cumplido ? <Check size={12} aria-hidden="true" /> : <Circle size={12} aria-hidden="true" />} {r.etiqueta}{r.bloquea ? '' : ' (opcional)'}</li>
        ))}
      </ul>
    </div>
  );
}

export default function FichaIndicador({ ind: inicial, titular, onClose, onCambio, onVerCapa }) {
  const [cat, setCat] = useState({ ejes: [], sectores: [], fuentes: [] });
  const [catError, setCatError] = useState('');
  const [ind, setInd] = useState(inicial ?? null);
  const alta = !ind;
  const [f, setF] = useState(() => formularioDe(inicial));
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const [hecho, setHecho] = useState('');
  const [intento, setIntento] = useState(false);
  const [devolviendo, setDevolviendo] = useState(false);
  const [comentario, setComentario] = useState('');
  const [vin, setVin] = useState({ cargando: !!inicial, datos: null, error: '' });
  const acc = accionesFicha({ titular, ind });
  const errores = useMemo(() => (acc.editable ? validarFormulario(f, { alta }) : {}), [f, acc.editable, alta]);
  // El medidor refleja lo que se está capturando (Administrador) o lo guardado (Titular, solo lectura).
  const vista = useMemo(() => (acc.editable ? { ...ind, ...cargaGuardar(f) } : ind), [acc.editable, ind, f]);
  const m = useMemo(() => medidor(vista), [vista]);

  useEffect(() => {
    let vivo = true;
    tablas(['eje_tematico', 'sector', 'fuente_informacion'])
      .then((t) => { if (vivo) setCat({ ejes: t.eje_tematico, sectores: t.sector, fuentes: t.fuente_informacion }); })
      .catch((e) => { if (vivo) setCatError(e.message || 'No se pudieron leer los catálogos.'); });
    return () => { vivo = false; };
  }, []);

  const set = (k) => (e) => { const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value; setF((p) => ({ ...p, [k]: v })); setHecho(''); };

  const idVinculos = ind?.id;
  useEffect(() => {
    if (!idVinculos) return undefined;
    let vivo = true;
    setVin((v) => ({ ...v, cargando: true }));
    const id = encodeURIComponent(idVinculos);
    const q = (extra = '') => `select=*&id_indicador=eq.${id}${extra}`;
    Promise.all([
      backend.leer('capa_indicador', { query: q() }),
      backend.leer('indicador_instrumento', { query: q() }),
      backend.leer('indicador_eje', { query: q() }),
    ]).then(async ([ci, ii, ie]) => {
      const lista = (xs) => [...new Set(xs)].map((x) => `"${String(x).replaceAll('"', '')}"`).join(',');
      const [capa, instrumento_origen] = await Promise.all([
        ci.length ? backend.leer('capa', { query: `select=id,titulo,estatus,activo&id=in.(${lista(ci.map((x) => x.id_capa))})` }) : [],
        ii.length ? backend.leer('instrumento_origen', { query: `select=id,clave,nombre&id=in.(${lista(ii.map((x) => x.id_instrumento))})` }) : [],
      ]);
      if (vivo) setVin({ cargando: false, datos: vinculosDe(idVinculos, { eje_tematico: cat.ejes, indicador_eje: ie, capa, capa_indicador: ci, instrumento_origen, indicador_instrumento: ii }), error: '' });
    }).catch((e) => { if (vivo) setVin({ cargando: false, datos: null, error: e.message || 'No se pudieron leer los vínculos.' }); });
    return () => { vivo = false; };
  }, [idVinculos, cat.ejes]);

  /** Ejecuta una escritura de la base (`operacion`), relee la ficha con su envío y su devolución y avisa al panel para que recargue su lista. */
  const ejecutar = async (operacion, texto, id) => {
    setError(''); setHecho(''); setOcupado(true);
    try {
      await operacion();
      const nueva = await leerIndicador(id);
      if (nueva) { setInd(nueva); setF(formularioDe(nueva)); }
      setHecho(texto); setIntento(false); setDevolviendo(false); setComentario(''); onCambio?.();
    } catch (e) { setError(e.message || 'No se pudo guardar.'); } finally { setOcupado(false); }
  };
  const escribir = (carga, texto) => ejecutar(() => guardarIndicador(carga), texto, carga.id);

  const guardar = () => {
    setIntento(true);
    if (Object.keys(errores).length) { setError('Revisa los campos marcados antes de guardar.'); return; }
    escribir(cargaGuardar(f), alta ? 'Indicador creado. Quedó en la bitácora; cuando tenga todos sus datos podrás enviarlo a revisión.' : 'Indicador guardado. Quedó en la bitácora.');
  };
  const enviar = () => ejecutar(() => enviarIndicadorARevision(ind.id), 'Indicador enviado a revisión del Titular. Queda bloqueado hasta que lo apruebe o lo devuelva.', ind.id);
  const comentarioLimpio = comentarioDevolucion(comentario);
  const devolver = () => {
    if (!comentarioLimpio) { setError('Escribe el motivo de la devolución: es obligatorio.'); return; }
    ejecutar(() => rechazarIndicador(ind.id, comentarioLimpio), 'Indicador devuelto con tu nota. El Administrador lo corrige y lo vuelve a enviar.', ind.id);
  };
  // Cambios sin guardar: el envío usa lo guardado en la base, no lo que está a medias en pantalla.
  const sinGuardar = !alta && acc.editable && JSON.stringify(cargaGuardar(f)) !== JSON.stringify(cargaGuardar(formularioDe(ind)));

  const nombreEje = (id) => { const e = cat.ejes.find((x) => String(x.id) === String(id)); return e ? `Eje ${e.numero_eje} · ${e.nombre}` : ''; };
  const nombreSector = (id) => cat.sectores.find((x) => String(x.id) === String(id))?.nombre ?? '';
  const nombreFuente = (id) => { const x = cat.fuentes.find((y) => String(y.id) === String(id)); return x ? `${x.siglas ? `${x.siglas} · ` : ''}${x.nombre}` : ''; };
  const textoLectura = (c) => {
    const v = ind?.[c.clave];
    if (c.tipo === 'booleano') return v === true ? 'Sí' : 'No';
    if (!lleno(v)) return '';
    if (c.tipo === 'eje') return nombreEje(v);
    if (c.tipo === 'sector') return `${v} · ${nombreSector(v)}`;
    if (c.tipo === 'fuente') return nombreFuente(v);
    if (c.tipo === 'tipo_meta') return TIPOS_META.find((t) => t.id === v)?.texto ?? String(v);
    return String(v);
  };

  const control = (c) => {
    const comun = { className: 'form-input', value: f[c.clave], onChange: set(c.clave), 'aria-invalid': errores[c.clave] ? 'true' : undefined };
    switch (c.tipo) {
      case 'area': return <textarea rows={2} {...comun} />;
      case 'numero': return <input type="number" step="any" {...comun} />;
      case 'entero': return <input type="number" step="1" min="2000" max="2100" {...comun} />;
      case 'eje': return <select {...comun}><option value="">Elige…</option>{cat.ejes.map((e) => <option key={e.id} value={e.id}>Eje {e.numero_eje} · {e.nombre}</option>)}</select>;
      case 'sector': return <select {...comun}><option value="">Elige…</option>{cat.sectores.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}</select>;
      case 'fuente': return <select {...comun}><option value="">Elige…</option>{cat.fuentes.map((e) => <option key={e.id} value={e.id}>{e.siglas ? `${e.siglas} · ` : ''}{e.nombre}</option>)}</select>;
      case 'mir': return <select {...comun}>{NIVELES_MIR.map((n) => <option key={n}>{n}</option>)}</select>;
      case 'tendencia': return <select {...comun}><option value="">Sin definir</option>{TENDENCIAS.map((n) => <option key={n}>{n}</option>)}</select>;
      case 'unidad': return <select {...comun}><option value="">Sin definir</option>{UNIDADES_MEDIDA.map((n) => <option key={n}>{n}</option>)}</select>;
      case 'frecuencia': return <select {...comun}><option value="">Sin definir</option>{FRECUENCIAS.map((n) => <option key={n}>{n}</option>)}</select>;
      case 'tipo_meta': return <select {...comun}><option value="">Sin definir</option>{TIPOS_META.map((t) => <option key={t.id} value={t.id}>{t.texto}</option>)}</select>;
      case 'booleano': return (
        <select className="form-input" value={f[c.clave] ? 'si' : 'no'} onChange={(e) => { setF((p) => ({ ...p, [c.clave]: e.target.value === 'si' })); setHecho(''); }}>
          <option value="no">No: se captura por municipio</option>
          <option value="si">Sí: se captura una vez para el Estado</option>
        </select>
      );
      default: return <input type="text" {...comun} disabled={c.clave === 'id' && !alta} />;
    }
  };

  useEffect(() => {
    const alTeclear = (e) => { if (e.key === 'Escape') onClose(); };
    globalThis.addEventListener('keydown', alTeclear);
    return () => globalThis.removeEventListener('keydown', alTeclear);
  }, [onClose]);

  const verCapa = (id) => { onVerCapa?.(id); if (esMovil()) onClose(); };
  const rotulo = ROTULO_ESTADO[acc.estado];
  const nuevaActual = vin.datos;

  return (
    <>
      {/* Panel flotante SIN velo (como el dictamen de capas): el mapa y la barra siguen visibles y operables. Se cierra con la X o con Esc. */}
      <div className="modal-drawer dc-drawer dc-flotante" role="dialog" aria-modal="false" aria-label="Ficha del indicador">
        <div className="modal-drawer-header">
          <div>
            <p className="dc-rotulo">{ind ? <code>{ind.id}</code> : 'Indicador nuevo'}</p>
            <h3 className="dc-titulo">{ind?.nombre ?? 'Alta de indicador'}</h3>
          </div>
          <button type="button" className="btn-close-drawer" onClick={onClose} aria-label="Cerrar"><X size={20} /></button>
        </div>

        <div className="modal-drawer-content dc-cuerpo">
          <div className="fi-estado">
            <span className={`fi-chip${acc.estado === 'aprobado' ? ' fi-chip--ok' : acc.estado === 'baja' ? ' fi-chip--baja' : ''}`}>{rotulo}</span>
          </div>

          {ind?.ultima_devolucion && !acc.enviado && acc.sinAprobar && (
            <aside className="fi-devuelto" role="note" aria-label="Nota de la última devolución">
              <MessageSquareWarning size={18} aria-hidden="true" />
              <div>
                <strong>{titular ? 'Tu última devolución' : 'Devuelto por el Titular'}{ind.ultima_devolucion.fecha ? ` · ${fechaHora(ind.ultima_devolucion.fecha)}` : ''}</strong>
                <p>{ind.ultima_devolucion.comentario}</p>
                {!titular && <small>Corrige la ficha, guárdala y envíala de nuevo a revisión.</small>}
              </div>
            </aside>
          )}
          {titular && (
            <div className="fi-solo"><EyeOff size={16} aria-hidden="true" /> <span>Revisas la ficha en pantalla; aquí no se edita. {acc.estado === 'aprobado' ? 'Si algo está mal, retira la aprobación y el Administrador la corrige.' : acc.enviado ? 'El Administrador la envió a revisión: solo la apruebas o la devuelves con un comentario.' : acc.sinAprobar ? 'El Administrador aún no la envía a revisión; hasta entonces no se aprueba ni se devuelve.' : 'Corregirla es tarea del Administrador.'}</span></div>
          )}
          {!titular && acc.enviado && (
            <div className="fi-solo"><Lock size={16} aria-hidden="true" /> <span>Enviado a revisión{ind.enviado_revision_en ? ` el ${fechaHora(ind.enviado_revision_en)}` : ''}: la ficha está bloqueada mientras el Titular lo aprueba o lo devuelve. Si lo devuelve, verás su nota y podrás corregirlo.</span></div>
          )}
          {!titular && !alta && acc.estado === 'aprobado' && (
            <div className="fi-solo"><Lock size={16} aria-hidden="true" /> <span>Indicador aprobado: solo el Administrador Titular retira la aprobación o lo da de baja. Cuando la retire, podrás corregir la ficha.</span></div>
          )}

          <section className="dc-bloque" aria-label="Para aprobar">
            <h4>Para aprobar</h4>
            <Medidor m={m} />
          </section>

          {SECCIONES.map((s) => (
            <section key={s.id} className={`dc-bloque${acc.soloLectura && !titular ? ' fi-bloqueado' : ''}`} aria-label={s.titulo}>
              <h4>{s.titulo}</h4>
              {acc.editable ? (
                <div className="fi-campos">
                  {s.campos.map((c) => (
                    <label key={c.clave} className={`dc-campo${intento && errores[c.clave] ? ' fi-campo--error' : ''}`}>
                      <span>{c.etiqueta}<Marca ind={vista} c={c} /></span>
                      {control(c)}
                      {c.clave === 'nivel_estatal' && <small>«Sí» si el indicador se mide una sola vez para todo el Estado (unidad territorial 04).</small>}
                      {intento && errores[c.clave] && <span className="fi-error" role="alert">{errores[c.clave]}</span>}
                    </label>
                  ))}
                </div>
              ) : (
                <dl className="dc-ficha">
                  {s.campos.map((c) => {
                    const t = textoLectura(c);
                    return (
                      <div key={c.clave} className="dc-fila">
                        <dt>{c.etiqueta}</dt>
                        <dd>{t || <span className="fi-falta">— falta</span>}<Marca ind={ind} c={c} /></dd>
                      </div>
                    );
                  })}
                </dl>
              )}
              {s.id === 'como_se_mide' && (
                <details className="fi-reglas">
                  <summary>Cómo se valida lo que se capture en esta unidad</summary>
                  <ValidacionesUnidad unidad={acc.editable ? f.unidad_medida : ind?.unidad_medida} />
                </details>
              )}
            </section>
          ))}

          {!alta && (
            <section className="dc-bloque" aria-label="Vínculos">
              <h4><Link2 size={15} aria-hidden="true" /> Vínculos</h4>
              {vin.cargando && <p className="fi-vacio"><Loader2 size={14} className="spin" aria-hidden="true" /> Leyendo los vínculos…</p>}
              {vin.error && <div className="aviso aviso-error" role="alert">No se pudieron leer los vínculos: {vin.error}</div>}
              {nuevaActual && (
                <>
                  <p className="fi-subtit">Ejes</p>
                  {nuevaActual.ejes.length ? (
                    <ul className="fi-lista">{nuevaActual.ejes.map((e) => <li key={e.id} className="fi-vinculo"><span>Eje {e.numero} · {e.nombre}{e.principal && <small>Eje principal</small>}</span></li>)}</ul>
                  ) : <p className="fi-vacio">Sin ejes registrados.</p>}

                  <p className="fi-subtit">Capas ligadas</p>
                  {nuevaActual.capas.length ? (
                    <ul className="fi-lista">
                      {nuevaActual.capas.map((c) => (
                        <li key={c.id} className="fi-vinculo">
                          <span><code>{c.id}</code>{c.titulo ? ` · ${c.titulo}` : ''}{!c.conocida && <small>No aparece en el catálogo que ve tu perfil.</small>}{c.conocida && c.activo === false && <small>Capa de baja.</small>}</span>
                          {onVerCapa && <button type="button" disabled={!c.conocida} onClick={() => verCapa(c.id)} aria-label={`Ver ${c.id} en el mapa`}><MapPin size={13} aria-hidden="true" /> Ver en el mapa</button>}
                        </li>
                      ))}
                    </ul>
                  ) : <p className="fi-vacio">Sin capas ligadas. Una capa solo se liga a un indicador aprobado y activo.</p>}

                  <p className="fi-subtit">Instrumentos</p>
                  {nuevaActual.instrumentos.length ? (
                    <ul className="fi-lista">{nuevaActual.instrumentos.map((i) => <li key={`${i.id}-${i.correspondencia}`} className="fi-vinculo"><span><code>{i.clave}</code>{i.nombre ? ` · ${i.nombre}` : ''}<small>{ROTULO_CORRESPONDENCIA[i.correspondencia] ?? i.correspondencia}</small></span></li>)}</ul>
                  ) : <p className="fi-vacio">Sin instrumentos ligados.</p>}
                </>
              )}
            </section>
          )}

          {catError && <div className="aviso aviso-error" role="alert">No se pudieron leer los catálogos (ejes, sectores, fuentes): {catError}</div>}
          {hecho && <div className="aviso aviso-ok" role="status">{hecho}</div>}
          {error && <div className="aviso aviso-error" role="alert">{error}</div>}
        </div>

        <div className="modal-drawer-footer fi-pie">
          {acc.puedeGuardar && (
            <>
              <button type="button" className="btn-base btn-primary" disabled={ocupado} onClick={guardar}>{ocupado ? <Loader2 size={15} className="spin" aria-hidden="true" /> : null} {alta ? 'Crear indicador' : 'Guardar ficha'}</button>
              {acc.puedeEnviar && (
                <button type="button" className="btn-base btn-secondary" disabled={ocupado || sinGuardar} onClick={enviar} title={sinGuardar ? 'Guarda la ficha antes de enviarla: el envío usa lo que está guardado.' : undefined}><Send size={15} aria-hidden="true" /> Enviar a revisión</button>
              )}
              <p className="fi-pie__ayuda">{faltanDatos(vista).length
                ? `Faltan datos para poder enviarlo a revisión: ${faltanDatos(vista).join(', ')}. Mientras falte alguno sigue en tu lista.`
                : sinGuardar ? 'Tiene todos sus datos. Guarda la ficha y después podrás enviarla a revisión del Titular.'
                  : acc.puedeEnviar ? 'Tiene todos sus datos: envíalo a revisión del Titular. Enviado, queda bloqueado hasta que lo apruebe o lo devuelva; no se puede retirar el envío.'
                    : 'Con todos los datos podrás enviarlo a revisión del Titular.'}</p>
            </>
          )}
          {titular && ind && (
            <>
              {acc.puedeAprobar && !devolviendo && <button type="button" className="btn-base btn-primary" disabled={ocupado} onClick={() => escribir(cargaAprobar(ind.id), 'Indicador aprobado. Ya se mide y se muestra.')}><BadgeCheck size={15} aria-hidden="true" /> Aprobar</button>}
              {acc.rechazarVisible && !devolviendo && <button type="button" className="btn-base btn-tertiary" disabled={ocupado || !acc.rechazarHabilitado} onClick={() => { setError(''); setHecho(''); setDevolviendo(true); }}><Ban size={15} aria-hidden="true" /> Devolver</button>}
              {acc.rechazarVisible && devolviendo && (
                <div className="fi-devolver">
                  <label className="dc-campo">
                    <span>Motivo de la devolución (obligatorio)</span>
                    <textarea className="form-input" rows={3} value={comentario} onChange={(e) => { setComentario(e.target.value); setError(''); }} aria-required="true" aria-invalid={!comentarioLimpio && !!error ? 'true' : undefined} placeholder="Explica qué debe corregir el Administrador." autoFocus />
                  </label>
                  <div className="fi-devolver__botones">
                    <button type="button" className="btn-base btn-primary" disabled={ocupado || !comentarioLimpio} onClick={devolver}>{ocupado ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Ban size={15} aria-hidden="true" />} Devolver al Administrador</button>
                    <button type="button" className="btn-base btn-secondary" disabled={ocupado} onClick={() => { setDevolviendo(false); setComentario(''); setError(''); }}>Cancelar</button>
                  </div>
                </div>
              )}
              {acc.puedeRetirar && <button type="button" className="btn-base btn-secondary" disabled={ocupado} onClick={() => escribir(cargaRetirar(ind.id), 'Aprobación retirada: el indicador volvió a «sin aprobar».')}><CornerUpLeft size={15} aria-hidden="true" /> Retirar aprobación</button>}
              {acc.puedeBaja && !devolviendo && <button type="button" className="btn-base btn-tertiary dc-devolver" disabled={ocupado} onClick={() => escribir(cargaBaja(ind.id), 'Indicador dado de baja.')}><Trash2 size={15} aria-hidden="true" /> Dar de baja</button>}
              {acc.puedeReactivar && <button type="button" className="btn-base btn-secondary" disabled={ocupado} onClick={() => escribir(cargaReactivar(ind.id), 'Indicador reactivado.')}><RotateCcw size={15} aria-hidden="true" /> Reactivar</button>}
              {acc.motivoNoAprueba && <p className="fi-pie__ayuda"><Info size={13} aria-hidden="true" /> {acc.motivoNoAprueba}</p>}
            </>
          )}
        </div>
      </div>
    </>
  );
}
