import { useEffect, useMemo, useState } from 'react';
import { Paperclip, Send, Save, CornerUpLeft, CircleAlert, CircleCheck, Loader2 } from 'lucide-react';
import {
  ROTULO_ESTADO, TIPOS_ANEXO, PLAZO_DIAS_HABILES, unidadesDeCaptura, registrosDe, planGuardado, anexoDe, editable, vencida, puedeRetomar, puedeQuitar, fFecha,
} from '../../../lib/sesim/datosMedicion';
import { guardarLote, decidirDevolucion } from '../../../lib/sesim/datosMedicionApi';
import { huellaSha256, validarArchivoEvidencia } from '../../../lib/sesim/catalogoApi';
import { reglaDe, validarValor } from '../../../lib/sesim/validacionesUnidad';

/**
 * Captura del Administrador contra el servidor (Bloque 3 · Paso 2): qué cubre el anexo, valor por unidad y un solo anexo.
 * «Con dato» y «sin dato» crean o corrigen una medición real (api.fn_guardar_medicion); «no lo cubre» no crea nada.
 * El anexo se sube una vez y se liga a todas las unidades declaradas. Guardar deja borrador; «Enviar al Titular» lo manda a revisión.
 * Las devoluciones muestran el plazo real del servidor (10 días hábiles) y se retoman o se quitan de la lista aquí mismo.
 * El paso «¿el valor sale de una capa?» se retiró: la base no tiene dónde guardarlo (pendiente de decisión).
 */
const sufijo = (u) => (u === 'porcentaje' ? '%' : u);
const tamano = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const bloqueaPorTexto = (r) => !!r && r.valor === null && !r.sinDato && !!r.valorTexto; // valor cualitativo: no se edita desde esta pantalla
const filaDe = (r) => ({ cobertura: r.sinDato ? 'sin' : 'dato', valor: r.valor === null ? '' : String(r.valor), motivo: r.motivo ?? '' });

export default function CapturaDatos({ cat, estado, periodo, indSel, onElegir, unidadSel }) {
  const ind = cat.indicadores.find((i) => i.id === indSel) ?? null;
  const unidades = useMemo(() => (ind ? unidadesDeCaptura(ind, cat.municipios) : []), [ind, cat.municipios]);
  const estatal = ind?.nivel_estatal === true;
  const regs = useMemo(() => (ind ? registrosDe(estado, ind.id, periodo) : []), [estado, ind, periodo]);
  const regDe = (id) => regs.find((r) => r.unidad === id) ?? null;
  const bloqueada = (id) => { const r = regDe(id); return !!r && (!editable(r) || bloqueaPorTexto(r)); };
  const anexoActual = useMemo(() => anexoDe(regs, { soloMias: true }), [regs]);

  const [filas, setFilas] = useState({});
  const [nuevo, setNuevo] = useState(null); // { archivo, nombre, bytes, tipoMime, huella }
  const [tipoAnexo, setTipoAnexo] = useState('');
  const [errores, setErrores] = useState([]);
  const [ok, setOk] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [confirmaQuitar, setConfirmaQuitar] = useState('');

  // Al cambiar de indicador o de periodo se cargan los registros que ya existan (borrador, devuelta…).
  const claveCarga = `${ind?.id ?? ''}|${periodo.clave}`;
  useEffect(() => {
    const f = {};
    unidades.forEach((u) => {
      const r = regs.find((x) => x.unidad === u.id);
      f[u.id] = r ? filaDe(r) : { cobertura: estatal || u.id === unidadSel ? 'dato' : 'nc', valor: '', motivo: '' };
    });
    setFilas(f);
    setNuevo(null);
    setTipoAnexo(anexoDe(regs, { soloMias: true })?.tipoDocumento ?? '');
    setErrores([]); setOk(''); setConfirmaQuitar('');
  }, [claveCarga]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lo que aparece después de leer del servidor (o tras guardar) entra a la lista sin pisar lo que ya se escribió.
  useEffect(() => {
    setFilas((p) => {
      let cambio = false; const n = { ...p };
      regs.forEach((r) => {
        if (!n[r.unidad] || (bloqueada(r.unidad) && (n[r.unidad].cobertura === 'nc'))) { n[r.unidad] = filaDe(r); cambio = true; }
      });
      return cambio ? n : p;
    });
  }, [regs]); // eslint-disable-line react-hooks/exhaustive-deps

  const cuenta = useMemo(() => {
    const v = Object.entries(filas).filter(([id]) => unidades.some((u) => u.id === id)).map(([, x]) => x.cobertura);
    return { dato: v.filter((x) => x === 'dato').length, sin: v.filter((x) => x === 'sin').length, nc: v.filter((x) => x === 'nc').length };
  }, [filas, unidades]);

  const marcarTodos = (cobertura) => { setFilas((p) => { const n = { ...p }; unidades.forEach((u) => { if (!bloqueada(u.id) && !regDe(u.id) && (n[u.id]?.cobertura === 'nc' || cobertura === 'nc') && n[u.id]?.valor === '') n[u.id] = { ...n[u.id], cobertura }; }); return n; }); setOk(''); };
  const ponerFila = (id, cambio) => { setFilas((p) => ({ ...p, [id]: { ...p[id], ...cambio } })); setOk(''); };

  const elegirArchivo = async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    const falla = validarArchivoEvidencia(f);
    if (falla) { setErrores([`«${f.name}»: ${falla}`]); return; }
    setErrores([]); setOk('');
    let huella = '';
    try { huella = await huellaSha256(f); } catch { /* sin crypto.subtle: se avisa en pantalla y el servidor exige la huella */ }
    setNuevo({ archivo: f, nombre: f.name, bytes: f.size, tipoMime: f.type, huella });
  };

  const guardar = async (envia) => {
    if (!ind || ocupado) return;
    const items = unidades.filter((u) => !bloqueada(u.id) && filas[u.id]?.cobertura && filas[u.id].cobertura !== 'nc')
      .map((u) => ({ unidad: u.id, nombreUnidad: u.nombre, cobertura: filas[u.id].cobertura, valor: filas[u.id].valor, motivo: filas[u.id].motivo }));
    const noCubiertas = unidades.filter((u) => filas[u.id]?.cobertura === 'nc').map((u) => u.id);
    const anexo = nuevo || anexoActual
      ? { archivo: nuevo?.archivo, tipoDocumento: tipoAnexo, existente: anexoActual ? { idMedicion: anexoActual.idMedicion, huella: anexoActual.huella } : undefined }
      : null;
    const plan = planGuardado({ indicador: ind, periodo, items, noCubiertas, anexo, enviar: envia, registros: regs });
    if (plan.errores.length) { setErrores(plan.errores); setOk(''); return; }
    setErrores([]); setOk(''); setOcupado(true);
    let r;
    try { r = await guardarLote({ plan, anexo, enviar: envia, previos: regs }); } finally { setOcupado(false); }
    if (r.fallos.length) setErrores(r.fallos.map((f) => `${f.nombreUnidad ?? (f.etapa === 'anexo' ? 'Anexo' : 'Medición')}: ${f.mensaje}`));
    if (!r.fallos.some((f) => f.etapa === 'anexo')) setNuevo(null);
    const n = (envia ? r.enviadas : r.guardadas).length;
    const faltan = r.fallos.length ? ` Faltaron ${r.fallos.length}: revisa los avisos.` : '';
    if (n > 0) setOk(envia ? `Enviado al Titular: ${n} unidad${n === 1 ? '' : 'es'} con un solo anexo.${faltan}` : `Guardado como borrador: ${n} unidad${n === 1 ? '' : 'es'}.${faltan}`);
  };

  const nombreDe = (id) => unidades.find((u) => u.id === id)?.nombre ?? id;
  const decidir = async (reg, decision) => {
    setErrores([]); setOk(''); setOcupado(true); setConfirmaQuitar('');
    try {
      await decidirDevolucion(reg.seg.idDictamen, decision);
      setOk(decision === 'retomar'
        ? `Devolución retomada (${nombreDe(reg.unidad)}): corrige y reenvía antes del ${fFecha(reg.seg.fechaLimite)}.`
        : `Quitada de tu lista (${nombreDe(reg.unidad)}). Para reenviarla, el Titular tiene que reabrirla.`);
    } catch (e) { setErrores([e.message]); } finally { setOcupado(false); }
  };

  const devueltas = regs.filter((r) => r.estado === 'devuelta' && r.esMia);
  const sinCambiosPosibles = unidades.length > 0 && unidades.every((u) => bloqueada(u.id));
  const hayAnexo = !!(nuevo || anexoActual);

  return (
    <section className="dc-bloque" aria-label="Capturar">
      <h4>Capturar · {periodo.etiqueta}</h4>
      <label className="dc-campo"><span>Indicador (aprobados y activos)</span>
        <select className="form-input" value={ind?.id ?? ''} onChange={(e) => onElegir(e.target.value)} aria-label="Indicador a capturar">
          <option value="">Elige…</option>
          {cat.indicadores.map((i) => <option key={i.id} value={i.id}>{i.id} · {i.nombre}</option>)}
        </select>
      </label>

      {!ind && <p className="cd-nota">Elige un indicador, o toca una casilla de «Por capturar».</p>}
      {ind && (
        <>
          <dl className="cd-ficha">
            <div><dt>Se captura</dt><dd>{ind.unidad_medida ? `${ind.unidad_medida} (${reglaDe(ind.unidad_medida).texto})` : 'sin unidad definida en la ficha'}</dd></div>
            <div><dt>Dónde</dt><dd>{estatal ? 'Una sola vez para el Estado' : 'Por municipio'}</dd></div>
            {ind.frecuencia_medicion && <div><dt>Frecuencia</dt><dd>{ind.frecuencia_medicion}</dd></div>}
          </dl>

          {devueltas.length > 0 && (
            <div className="cd-devuelta" role="status">
              <p><CornerUpLeft size={15} aria-hidden="true" /> <strong>Devuelta por el Titular</strong> · {devueltas.map((r) => nombreDe(r.unidad)).join(', ')}</p>
              <ul className="cd-dev-lista">
                {devueltas.map((r) => (
                  <li key={r.id}>
                    <strong>{nombreDe(r.unidad)}</strong>: «{r.devolucion?.motivo || 'sin motivo registrado'}»
                    {r.devolucion?.devueltaPor ? <small> · {r.devolucion.devueltaPor}</small> : null}
                    <br />
                    {r.seg ? (
                      <small>
                        Plazo de {PLAZO_DIAS_HABILES} días hábiles; vence el {fFecha(r.seg.fechaLimite)}
                        {['pendiente', 'retomada'].includes(r.seg.estado) ? ` (quedan ${r.seg.diasRestantes} ${r.seg.diasRestantes === 1 ? 'día hábil' : 'días hábiles'})` : ''}
                        {' · '}{r.seg.estado === 'pendiente' ? 'sin retomar' : r.seg.estado === 'retomada' ? 'retomada' : r.seg.estado === 'vencida' ? 'plazo vencido' : r.seg.estado === 'descartada' ? 'quitada de tu lista' : r.seg.estado}
                        {r.devs > 1 ? ` · devoluciones con plazo: ${r.devs}` : ''}
                      </small>
                    ) : <small>Devolución anterior al plazo de {PLAZO_DIAS_HABILES} días hábiles: no tiene fecha límite.</small>}
                    {vencida(r) && <><br /><strong>Ya no puedes reenviarla: pide al Titular que reabra el plazo y te dará otros {PLAZO_DIAS_HABILES} días hábiles.</strong></>}
                    <span className="cd-rev-acc">
                      {puedeRetomar(r) && <button type="button" className="btn-base btn-secondary" disabled={ocupado} onClick={() => decidir(r, 'retomar')}>Retomar</button>}
                      {puedeQuitar(r) && confirmaQuitar !== r.id && <button type="button" className="btn-base btn-tertiary" disabled={ocupado} onClick={() => setConfirmaQuitar(r.id)}>Quitar de mi lista</button>}
                      {puedeQuitar(r) && confirmaQuitar === r.id && (
                        <>
                          <span className="cd-nota">Si la quitas, no podrás reenviarla hasta que el Titular la reabra.</span>
                          <button type="button" className="btn-base btn-secondary" disabled={ocupado} onClick={() => decidir(r, 'descartar')}>Sí, quitarla</button>
                          <button type="button" className="btn-base btn-tertiary" disabled={ocupado} onClick={() => setConfirmaQuitar('')}>Cancelar</button>
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="cd-nota">Corregir el valor no cierra la devolución: se cierra al reenviarla al Titular. Si el Titular la vuelve a devolver, tendrás otros {PLAZO_DIAS_HABILES} días hábiles.</p>
            </div>
          )}

          <section className="cd-paso" aria-label="Qué cubre el anexo">
            <h5><span className="cd-num">1</span> Qué cubre el anexo</h5>
            {estatal ? (
              <p className="cd-nota">Este indicador es de nivel estatal: se captura una sola vez, para «Estado de Campeche».</p>
            ) : (
              <p className="cd-nota">Para cada municipio di si el anexo trae el dato, si no hay dato (con su motivo) o si este anexo no lo cubre. Un archivo puede respaldar uno, varios o los {unidades.length} municipios; el Titular revisa que sea así. «No lo cubre» no guarda nada.</p>
            )}
            {!estatal && unidades.length > 1 && (
              <div className="cd-masivo" role="group" aria-label="Marcar varios municipios a la vez">
                <span>Marcar de golpe los que aún no tocas:</span>
                <button type="button" className="btn-base btn-tertiary" onClick={() => marcarTodos('dato')}>Todos con dato</button>
                <button type="button" className="btn-base btn-tertiary" onClick={() => marcarTodos('nc')}>Ninguno lo cubre</button>
              </div>
            )}
            <div className="cd-fila cd-fila--enc" aria-hidden="true"><span>{estatal ? 'Territorio' : 'Municipio'}</span><span>¿Qué trae el anexo?</span><span>Valor</span></div>
            <ul className="cd-filas">
              {unidades.map((u) => {
                const f = filas[u.id] ?? { cobertura: 'nc', valor: '', motivo: '' };
                const r = regDe(u.id);
                const bloq = bloqueada(u.id);
                const v = f.cobertura === 'dato' && f.valor !== '' ? validarValor(ind.unidad_medida, f.valor) : null;
                return (
                  <li key={u.id} className={`cd-fila cd-fila--${f.cobertura}${bloq ? ' cd-fila--bloq' : ''}`}>
                    <span className="cd-fila__nom"><code>{u.id}</code><strong>{u.nombre}</strong>
                      {r && <small>{ROTULO_ESTADO[r.estado]}{!r.esMia ? ` · la capturó ${r.capturista ?? 'otra persona'}` : ''}</small>}
                    </span>
                    <select className="form-input" aria-label={`Cobertura de ${u.nombre}`} value={f.cobertura} disabled={bloq} onChange={(e) => ponerFila(u.id, { cobertura: e.target.value })}>
                      {!estatal && <option value="nc" disabled={!!r}>{`${u.nombre} · no lo cubre${r ? ' (ya tiene captura)' : ''}`}</option>}
                      <option value="dato">{`${u.nombre} · con dato`}</option>
                      <option value="sin">{`${u.nombre} · sin dato`}</option>
                    </select>
                    {f.cobertura === 'dato' && (
                      <span className="cd-valor">
                        <input className="form-input" inputMode="decimal" aria-label={`Valor de ${u.nombre}`} aria-invalid={v && !v.ok ? 'true' : undefined} value={f.valor} disabled={bloq} placeholder="Valor" onChange={(e) => ponerFila(u.id, { valor: e.target.value })} />
                        <small>{sufijo(ind.unidad_medida)}</small>
                      </span>
                    )}
                    {f.cobertura === 'sin' && (
                      <span className="cd-valor">
                        <input className="form-input" aria-label={`Motivo de que ${u.nombre} no tenga dato`} value={f.motivo} disabled={bloq} placeholder="Motivo (obligatorio)" onChange={(e) => ponerFila(u.id, { motivo: e.target.value })} />
                      </span>
                    )}
                    {v && !v.ok && <span className="fi-error cd-fila__err" role="alert">{v.mensaje}</span>}
                    {bloq && r && bloqueaPorTexto(r) && <span className="cd-nota cd-fila__err">Tiene un valor cualitativo; no se edita desde esta pantalla.</span>}
                    {bloq && r && !bloqueaPorTexto(r) && vencida(r) && <span className="cd-nota cd-fila__err">La devolución está {r.seg.estado === 'descartada' ? 'quitada de tu lista' : 'vencida'}: el Titular debe reabrirla.</span>}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="cd-paso" aria-label="Anexo único">
            <h5><span className="cd-num">2</span> Anexo único</h5>
            <p className="cd-nota">PDF, JPG o PNG de hasta 10 MB. Es el mismo archivo para todo lo que declaraste arriba: se sube una vez y se liga a cada unidad. Se calcula su huella SHA-256.</p>
            <label className="dc-campo"><span>Tipo de documento</span>
              <select className="form-input" value={tipoAnexo} onChange={(e) => { setTipoAnexo(e.target.value); setOk(''); }} aria-label="Tipo de documento del anexo">
                <option value="">Elige…</option>
                {TIPOS_ANEXO.map((t) => <option key={t} value={t}>{t}</option>)}
                {tipoAnexo && !TIPOS_ANEXO.includes(tipoAnexo) && <option value={tipoAnexo}>{tipoAnexo}</option>}
              </select>
            </label>
            <label className="cd-archivo"><Paperclip size={15} aria-hidden="true" /> {hayAnexo ? 'Cambiar el archivo' : 'Elegir el archivo'}
              <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={elegirArchivo} aria-label="Archivo del anexo" />
            </label>
            {nuevo && <p className="cd-anexo" id="cd-anexo"><strong>{nuevo.nombre}</strong> · {tamano(nuevo.bytes)}{nuevo.huella ? <> · SHA-256 <code>{nuevo.huella.slice(0, 16)}…</code></> : ' · (esta conexión no permite calcular la huella)'} · <em>se subirá al guardar</em></p>}
            {!nuevo && anexoActual && (
              <p className="cd-anexo" id="cd-anexo">
                Anexo ya guardado: <strong>{anexoActual.tipoDocumento}</strong> · SHA-256 <code>{String(anexoActual.huella).slice(0, 16)}…</code> · respalda {anexoActual.cubre.length} unidad{anexoActual.cubre.length === 1 ? '' : 'es'}
                {anexoActual.hayOtros ? ' (hay unidades con otro archivo)' : ''}
              </p>
            )}
          </section>

          {sinCambiosPosibles && <p className="cd-nota">Todo lo de este periodo ya está con el Titular o resuelto; no hay nada que cambiar.</p>}
          <div className="cd-barra">
            {errores.length > 0 && <div className="aviso aviso-error" role="alert"><CircleAlert size={14} aria-hidden="true" /> <ul className="cd-errores">{errores.map((t) => <li key={t}>{t}</li>)}</ul></div>}
            {ok && <div className="aviso aviso-ok" role="status"><CircleCheck size={14} aria-hidden="true" /> {ok}</div>}
            <p className="cd-barra__res" aria-live="polite"><strong>{ind.id}</strong> · {periodo.etiqueta} · {cuenta.dato} con dato · {cuenta.sin} sin dato{estatal ? '' : ` · ${cuenta.nc} no cubiertos`}{hayAnexo ? ' · anexo listo' : ' · falta el anexo'}</p>
            <div className="cd-acciones">
              <button type="button" className="btn-base btn-secondary" disabled={sinCambiosPosibles || ocupado} onClick={() => guardar(false)}>{ocupado ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />} Guardar borrador</button>
              <button type="button" className="btn-base btn-primary" disabled={sinCambiosPosibles || ocupado} onClick={() => guardar(true)}>{ocupado ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />} Enviar al Titular</button>
            </div>
          </div>
          <p className="cd-nota">Quién publica en definitiva sigue pendiente de la Secretaría. Enviar no publica: el Titular valida o devuelve con una nota.</p>
        </>
      )}
    </section>
  );
}
