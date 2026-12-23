import { useEffect, useMemo, useState } from 'react';
import { Info, Paperclip, Send, Save, CornerUpLeft, CircleAlert, CircleCheck } from 'lucide-react';
import {
  tienda, ROTULO_ESTADO, ESTADOS_EDITABLES, TIPOS_ARCHIVO, MAX_ARCHIVO, unidadesDeCaptura, registrosDe, guardarLote, simularVencido, vencida, fFecha, PLAZO_DIAS_HABILES,
} from '../../../lib/sesim/capturaSimulada';
import { reglaDe, validarValor } from '../../../lib/sesim/validacionesUnidad';

/**
 * Captura del Administrador (simulación): qué cubre el anexo, valor por unidad, ¿el valor sale de una capa?, un solo anexo.
 * Guardar borrador o enviar al Titular. Nada se escribe en la base.
 */
const sufijo = (u) => (u === 'porcentaje' ? '%' : u);
const tamano = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

async function huellaDe(archivo) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return '';
  const h = await subtle.digest('SHA-256', await archivo.arrayBuffer());
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export default function CapturaDatos({ cat, estado, periodo, indSel, onElegir, unidadSel }) {
  const ind = cat.indicadores.find((i) => i.id === indSel) ?? null;
  const unidades = useMemo(() => (ind ? unidadesDeCaptura(ind, cat.municipios) : []), [ind, cat.municipios]);
  const estatal = ind?.nivel_estatal === true;
  const regs = useMemo(() => (ind ? registrosDe(estado, ind.id, periodo) : []), [estado, ind, periodo]);
  const regDe = (id) => regs.find((r) => r.unidad === id) ?? null;
  const bloqueada = (id) => { const r = regDe(id); return !!r && !ESTADOS_EDITABLES.includes(r.estado); };

  const [filas, setFilas] = useState({});
  const [motivoSin, setMotivoSin] = useState('');
  const [anexo, setAnexo] = useState(null);
  const [usaCapa, setUsaCapa] = useState(false);
  const [capaId, setCapaId] = useState('');
  const [cuant, setCuant] = useState('');
  const [errores, setErrores] = useState([]);
  const [ok, setOk] = useState('');

  // Al cambiar de indicador o de periodo se cargan los registros que ya existan (borrador, devuelta…).
  const claveCarga = `${ind?.id ?? ''}|${periodo.clave}`;
  useEffect(() => {
    const f = {};
    unidades.forEach((u) => {
      const r = regs.find((x) => x.unidad === u.id);
      if (r) f[u.id] = { cobertura: r.sinDato ? 'sin' : 'dato', valor: r.valor === null ? '' : String(r.valor) };
      else f[u.id] = { cobertura: estatal || u.id === unidadSel ? 'dato' : 'nc', valor: '' };
    });
    setFilas(f);
    const conAnexo = regs.find((r) => r.anexo);
    setAnexo(conAnexo?.anexo ?? null);
    setMotivoSin(regs.find((r) => r.sinDato)?.motivo ?? '');
    const conCapa = regs.find((r) => r.capa);
    setUsaCapa(!!conCapa); setCapaId(conCapa?.capa?.idCapa ?? ''); setCuant(conCapa?.capa?.cuantificacion ?? '');
    setErrores([]); setOk('');
  }, [claveCarga]); // eslint-disable-line react-hooks/exhaustive-deps

  const capasDelTema = useMemo(() => (ind ? [...new Set(cat.capaInd.filter((c) => c.id_indicador === ind.id).map((c) => c.id_capa))].sort() : []), [cat.capaInd, ind]);
  const cuenta = useMemo(() => {
    const v = Object.entries(filas).filter(([id]) => unidades.some((u) => u.id === id)).map(([, x]) => x.cobertura);
    return { dato: v.filter((x) => x === 'dato').length, sin: v.filter((x) => x === 'sin').length, nc: v.filter((x) => x === 'nc').length };
  }, [filas, unidades]);

  const marcarTodos = (cobertura) => { setFilas((p) => { const n = { ...p }; unidades.forEach((u) => { if (!bloqueada(u.id) && (n[u.id]?.cobertura === 'nc' || cobertura === 'nc') && n[u.id]?.valor === '') n[u.id] = { ...n[u.id], cobertura }; }); return n; }); setOk(''); };
  const ponerFila = (id, cambio) => { setFilas((p) => ({ ...p, [id]: { ...p[id], ...cambio } })); setOk(''); };

  const elegirArchivo = async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    if (!TIPOS_ARCHIVO.includes(f.type)) { setErrores([`«${f.name}»: solo PDF, JPG o PNG.`]); return; }
    if (f.size > MAX_ARCHIVO) { setErrores([`«${f.name}»: supera 10 MB.`]); return; }
    setErrores([]); setOk('');
    setAnexo({ nombre: f.name, bytes: f.size, tipoMime: f.type, huella: await huellaDe(f) });
  };

  const enviar = (envia) => {
    if (!ind) return;
    const items = unidades.filter((u) => !bloqueada(u.id) && filas[u.id]?.cobertura && filas[u.id].cobertura !== 'nc')
      .map((u) => ({ unidad: u.id, nombreUnidad: u.nombre, cobertura: filas[u.id].cobertura, valor: filas[u.id].valor, motivo: motivoSin }));
    const noCubiertas = unidades.filter((u) => filas[u.id]?.cobertura === 'nc').map((u) => u.id);
    const r = guardarLote(tienda.leer(), { indicador: ind, periodo, items, anexo, capa: usaCapa ? { idCapa: capaId, cuantificacion: cuant } : null, enviar: envia, noCubiertas });
    if (r.errores.length) { setErrores(r.errores); setOk(''); return; }
    tienda.poner(r.estado); setErrores([]);
    setOk(envia ? `Enviado al Titular (simulación): ${items.length} unidad${items.length === 1 ? '' : 'es'} con un solo anexo.` : 'Guardado como borrador (simulación).');
  };

  const devueltas = regs.filter((r) => r.estado === 'devuelta');
  const sinCambiosPosibles = unidades.length > 0 && unidades.every((u) => bloqueada(u.id));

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
              <p><CornerUpLeft size={15} aria-hidden="true" /> <strong>Devuelta por el Titular</strong> · {devueltas.map((r) => r.nombreUnidad).join(', ')}</p>
              <p className="cd-cita">«{devueltas[0].nota}»</p>
              <p>Devoluciones hasta hoy: {Math.max(...devueltas.map((r) => r.devs))}. Plazo: {PLAZO_DIAS_HABILES} días hábiles; vence el {fFecha(devueltas[0].limite)}.
                {devueltas.some((r) => vencida(r)) ? <strong> El plazo venció: ya no puedes reenviarla; pide al Titular que reabra el plazo y te dará otros {PLAZO_DIAS_HABILES} días hábiles.</strong> : ' Si la corriges y la reenvías y el Titular la vuelve a devolver, tendrás otros 10 días hábiles.'}</p>
              <button type="button" className="btn-base btn-tertiary" onClick={() => devueltas.forEach((r) => tienda.poner(simularVencido(tienda.leer(), r.clave)))}>Simular que pasaron {PLAZO_DIAS_HABILES} días hábiles (solo simulación)</button>
            </div>
          )}

          <section className="cd-paso" aria-label="Qué cubre el anexo">
            <h5><span className="cd-num">1</span> Qué cubre el anexo</h5>
            {estatal ? (
              <p className="cd-nota">Este indicador es de nivel estatal: se captura una sola vez, para «Estado de Campeche».</p>
            ) : (
              <p className="cd-nota">Para cada municipio di si el anexo trae el dato, si no hay dato (con su motivo) o si este anexo no lo cubre. Un archivo puede respaldar uno, varios o los {unidades.length} municipios; el Titular revisa que sea así.</p>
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
                const f = filas[u.id] ?? { cobertura: 'nc', valor: '' };
                const r = regDe(u.id);
                const bloq = bloqueada(u.id);
                const v = f.cobertura === 'dato' && f.valor !== '' ? validarValor(ind.unidad_medida, f.valor) : null;
                return (
                  <li key={u.id} className={`cd-fila cd-fila--${f.cobertura}${bloq ? ' cd-fila--bloq' : ''}`}>
                    <span className="cd-fila__nom"><code>{u.id}</code><strong>{u.nombre}</strong>{r && <small>{ROTULO_ESTADO[r.estado]}</small>}</span>
                    <select className="form-input" aria-label={`Cobertura de ${u.nombre}`} value={f.cobertura} disabled={bloq} onChange={(e) => ponerFila(u.id, { cobertura: e.target.value })}>
                      {!estatal && <option value="nc">{`${u.nombre} · no lo cubre`}</option>}
                      <option value="dato">{`${u.nombre} · con dato`}</option>
                      <option value="sin">{`${u.nombre} · sin dato`}</option>
                    </select>
                    {f.cobertura === 'dato' && (
                      <span className="cd-valor">
                        <input className="form-input" inputMode="decimal" aria-label={`Valor de ${u.nombre}`} aria-invalid={v && !v.ok ? 'true' : undefined} value={f.valor} disabled={bloq} placeholder="Valor" onChange={(e) => ponerFila(u.id, { valor: e.target.value })} />
                        <small>{sufijo(ind.unidad_medida)}</small>
                      </span>
                    )}
                    {v && !v.ok && <span className="fi-error cd-fila__err" role="alert">{v.mensaje}</span>}
                  </li>
                );
              })}
            </ul>
            {cuenta.sin > 0 && (
              <label className="dc-campo"><span>Motivo de lo que no tiene dato (obligatorio)</span>
                <textarea className="form-input" rows={2} value={motivoSin} onChange={(e) => { setMotivoSin(e.target.value); setOk(''); }} placeholder="Ej.: no reportaron en el periodo" />
              </label>
            )}
          </section>

          <section className="cd-paso" aria-label="¿El valor sale de una capa?">
            <h5><span className="cd-num">2</span> ¿El valor sale de una capa? <span className="fi-marca">opcional</span></h5>
            <p className="cd-nota">Casi siempre el valor viene de una fuente oficial (por ejemplo INEGI) y el anexo la respalda: <strong>no marques nada</strong>. A veces el valor se <strong>calcula con una capa del sistema</strong> (por ejemplo, contando cuántos siniestros de la capa caen en cada municipio). Solo en ese caso marca la casilla, elige la capa y explica cómo lo calculaste; el anexo debe mostrar ese cálculo.</p>
            <label className="cd-check"><input type="checkbox" checked={usaCapa} onChange={(e) => { setUsaCapa(e.target.checked); setOk(''); }} /> Sí, el valor se calculó con una capa</label>
            {usaCapa && (
              <>
                <label className="dc-campo"><span>Capa de donde sale</span>
                  <select className="form-input" value={capaId} onChange={(e) => setCapaId(e.target.value)}>
                    <option value="">Elige…</option>
                    {capasDelTema.map((c) => <option key={c} value={c}>{c}{cat.titulosCapa.get(c) ? ` · ${cat.titulosCapa.get(c)}` : ''}</option>)}
                  </select>
                </label>
                {capasDelTema.length === 0 && <p className="cd-nota">Este indicador no tiene capas ligadas todavía.</p>}
                <label className="dc-campo"><span>Cuantificación: cómo sacaste el valor de la capa</span>
                  <textarea className="form-input" rows={3} value={cuant} onChange={(e) => { setCuant(e.target.value); setOk(''); }} placeholder="Ej.: conté los elementos de la capa dentro de cada municipio y dividí entre la población" />
                </label>
                <p className="cd-nota"><Info size={13} aria-hidden="true" /> La capa ya tiene que estar subida (las capas las sube el Capturista). Aquí solo la eliges y dejas constancia de cómo se calculó. Dónde se guardará este dato en la base está por decidir.</p>
              </>
            )}
          </section>

          <section className="cd-paso" aria-label="Anexo único">
            <h5><span className="cd-num">3</span> Anexo único</h5>
            <p className="cd-nota">PDF, JPG o PNG de hasta 10 MB. Es el mismo archivo para todo lo que declaraste arriba. Se calcula su huella SHA-256.</p>
            <label className="cd-archivo"><Paperclip size={15} aria-hidden="true" /> {anexo ? 'Cambiar el archivo' : 'Elegir el archivo'}
              <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={elegirArchivo} aria-label="Archivo del anexo" />
            </label>
            {anexo && <p className="cd-anexo" id="cd-anexo"><strong>{anexo.nombre}</strong> · {tamano(anexo.bytes)}{anexo.huella ? <> · SHA-256 <code>{anexo.huella.slice(0, 16)}…</code></> : ' · (esta conexión no permite calcular la huella)'}</p>}
          </section>

          {sinCambiosPosibles && <p className="cd-nota">Todo lo de este periodo ya está con el Titular o resuelto; no hay nada que cambiar.</p>}
          <div className="cd-barra">
            {errores.length > 0 && <div className="aviso aviso-error" role="alert"><CircleAlert size={14} aria-hidden="true" /> <ul className="cd-errores">{errores.map((t) => <li key={t}>{t}</li>)}</ul></div>}
            {ok && <div className="aviso aviso-ok" role="status"><CircleCheck size={14} aria-hidden="true" /> {ok}</div>}
            <p className="cd-barra__res" aria-live="polite"><strong>{ind.id}</strong> · {periodo.etiqueta} · {cuenta.dato} con dato · {cuenta.sin} sin dato{estatal ? '' : ` · ${cuenta.nc} no cubiertos`}{anexo ? ' · anexo listo' : ' · falta el anexo'}</p>
            <div className="cd-acciones">
              <button type="button" className="btn-base btn-secondary" disabled={sinCambiosPosibles} onClick={() => enviar(false)}><Save size={15} aria-hidden="true" /> Guardar borrador</button>
              <button type="button" className="btn-base btn-primary" disabled={sinCambiosPosibles} onClick={() => enviar(true)}><Send size={15} aria-hidden="true" /> Enviar al Titular</button>
            </div>
          </div>
          <p className="cd-nota">Quién publica en definitiva sigue pendiente de la Secretaría. Enviar no publica: el Titular valida o devuelve con una nota.</p>
        </>
      )}
    </section>
  );
}
