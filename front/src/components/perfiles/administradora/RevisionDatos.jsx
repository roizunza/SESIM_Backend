import { useState } from 'react';
import { Check, CornerUpLeft, BadgeCheck, RotateCcw, Info, FileText, ExternalLink, ArrowRightCircle } from 'lucide-react';
import { ROTULO_ESTADO, PLAZO_DIAS_HABILES, registrosDe, anexoDe, vencida, fFecha } from '../../../lib/sesim/datosMedicion';
import { dictaminarMedicion, reabrirDevolucion, urlAnexo } from '../../../lib/sesim/datosMedicionApi';

/**
 * Revisión del Titular contra el servidor (Bloque 3 · Paso 2): ve lo enviado, con su anexo y lo que se declaró.
 * Valida, devuelve con motivo obligatorio (abre un plazo real de 10 días hábiles), publica de forma provisional y reabre
 * las devoluciones vencidas o quitadas de la lista (api.fn_dictaminar_medicion y api.fn_reabrir_rechazo). No ve borradores (la RLS no los deja ver).
 * Cuatro ojos: quien capturó una medición no la dictamina; el servidor lo vuelve a exigir.
 * Muestra a quien capturó sin suponer su rol (una medición anterior a la 265 pudo capturarla un Capturista).
 */
const sufijo = (u) => (u === 'porcentaje' ? '%' : u);
const ACCION_DE = { validar: 'validar', devolver: 'rechazar', publicar: 'publicar' };

export default function RevisionDatos({ cat, estado, periodo, indSel, onElegir, sesion, onIrPeriodo }) {
  const [notas, setNotas] = useState({});
  const [msg, setMsg] = useState({});
  const [ocupado, setOcupado] = useState(false);
  const grupos = cat.indicadores
    .map((i) => ({ ind: i, regs: registrosDe(estado, i.id, periodo).filter((r) => r.estado !== 'borrador') }))
    .filter((g) => g.regs.length > 0);
  const nombreUnidad = (id) => (id === '04' ? 'Estado de Campeche' : cat.municipios.find((m) => m.id === id)?.nombre ?? id);

  const accion = async (idInd, r, acc, nombre) => {
    if (acc === 'devolver' && !String(notas[idInd] ?? '').trim()) { setMsg((m) => ({ ...m, [idInd]: { mal: true, t: 'Devolver exige una nota con el motivo.' } })); return; }
    setOcupado(true);
    try {
      if (acc === 'reabrir') await reabrirDevolucion(r.seg.idDictamen);
      else await dictaminarMedicion(r.id, ACCION_DE[acc], acc === 'devolver' ? String(notas[idInd]).trim() : null);
      if (acc === 'devolver') setNotas((n) => ({ ...n, [idInd]: '' }));
      setMsg((m) => ({ ...m, [idInd]: { mal: false, t: `${nombre}: ${acc === 'devolver' ? `devuelto con nota. El Administrador tiene ${PLAZO_DIAS_HABILES} días hábiles.` : acc === 'reabrir' ? `plazo reabierto: ${PLAZO_DIAS_HABILES} días hábiles nuevos.` : acc === 'validar' ? 'validado.' : 'publicado de forma provisional.'}` } }));
    } catch (e) {
      setMsg((m) => ({ ...m, [idInd]: { mal: true, t: `${nombre}: ${e.message}` } }));
    } finally { setOcupado(false); }
  };

  const abrirAnexo = async (idInd, anexo) => {
    const ventana = globalThis.open('', '_blank');
    try {
      const url = await urlAnexo(anexo);
      if (ventana) { ventana.opener = null; ventana.location.href = url; } else globalThis.location.assign(url);
    } catch (e) {
      ventana?.close();
      setMsg((m) => ({ ...m, [idInd]: { mal: true, t: `No se pudo abrir el anexo: ${e.message}` } }));
    }
  };

  return (
    <section className="dc-bloque" aria-label="Revisar">
      <h4>Revisar · {periodo.etiqueta}</h4>
      <p className="cd-nota">Lo que el Administrador envió. Revisa que el anexo respalde lo que declaró: si solo cubre una parte, devuélvelo con una nota. Los borradores no se ven.</p>
      {estado.otrosPeriodos.length > 0 && (
        <div className="aviso cd-otros" role="status">
          <p><Info size={14} aria-hidden="true" /> Hay mediciones en revisión en otros periodos:</p>
          <ul className="cd-otros__lista">
            {estado.otrosPeriodos.map((o) => (
              <li key={o.idPeriodo}>
                <strong>{o.etiqueta}</strong> · {o.n} en revisión
                {o.eleccion && <button type="button" className="btn-base btn-tertiary" onClick={() => onIrPeriodo(o.eleccion)}><ArrowRightCircle size={14} aria-hidden="true" /> Ir a este periodo</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {grupos.length === 0 && <p className="fi-vacio">No hay nada enviado en este periodo.</p>}
      {grupos.map(({ ind, regs }) => {
        const anexo = anexoDe(regs);
        const m = msg[ind.id];
        const sinCaptura = (ind.nivel_estatal === true ? 1 : cat.municipios.length) - regs.length;
        return (
          <details key={ind.id} className="cd-grupo" open={indSel === ind.id || grupos.length === 1 || regs.some((r) => r.estado === 'revision' || vencida(r))} onToggle={(e) => { if (e.currentTarget.open) onElegir(ind.id); }}>
            <summary><code>{ind.id}</code> {ind.nombre} <small>· {regs.filter((r) => r.estado === 'revision').length} en revisión</small></summary>
            <div className="cd-grupo__cuerpo">
              <dl className="cd-ficha">
                <div><dt>Anexo</dt><dd>
                  {anexo ? (
                    <>
                      <FileText size={13} aria-hidden="true" /> {anexo.tipoDocumento} · SHA-256 <code>{String(anexo.huella).slice(0, 16)}…</code>
                      {' '}<button type="button" className="btn-base btn-tertiary cd-abrir" onClick={() => abrirAnexo(ind.id, anexo)}><ExternalLink size={13} aria-hidden="true" /> Abrir el anexo</button>
                      <br /><small>Respalda: {anexo.cubre.map(nombreUnidad).join(', ')}.{anexo.hayOtros ? ' Hay unidades con otro archivo.' : ''}</small>
                    </>
                  ) : <strong>Sin anexo registrado</strong>}
                </dd></div>
                <div><dt>Cobertura declarada</dt><dd>
                  Con dato: {regs.filter((r) => !r.sinDato).map((r) => nombreUnidad(r.unidad)).join(', ') || '—'}.
                  {' '}Sin dato: {regs.filter((r) => r.sinDato).map((r) => nombreUnidad(r.unidad)).join(', ') || '—'}.
                  {sinCaptura > 0 && ` Sin captura en este periodo: ${sinCaptura} (no se distingue «no lo cubre» de lo no capturado).`}
                </dd></div>
              </dl>
              <ul className="cd-filas">
                {regs.map((r) => {
                  const mismoAutor = !!sesion?.id && r.idCapturista === sesion.id;
                  const nom = nombreUnidad(r.unidad);
                  return (
                    <li key={r.clave} className="cd-fila cd-fila--rev">
                      <span className="cd-fila__nom">{nom}<small>{ROTULO_ESTADO[r.estado]}{r.devs > 0 ? ` · ${r.devs} devolución${r.devs === 1 ? '' : 'es'} con plazo` : ''}{` · capturó ${r.capturista ?? 'una persona no identificada'}`}</small></span>
                      <span className="cd-rev-valor">{r.sinDato ? <>Sin dato: {r.motivo}</> : r.valor !== null ? <strong>{r.valor} {sufijo(ind.unidad_medida)}</strong> : <>{r.valorTexto ?? '—'}</>}</span>
                      {r.estado === 'devuelta' && (
                        <span className="cd-nota cd-fila__err">
                          Devuelta: «{r.devolucion?.motivo || 'sin motivo registrado'}».{' '}
                          {r.seg ? `Plazo hasta el ${fFecha(r.seg.fechaLimite)} · ${r.seg.estado === 'vencida' ? 'vencido' : r.seg.estado === 'descartada' ? 'quitada de la lista por el Administrador' : r.seg.estado === 'retomada' ? 'retomada' : r.seg.estado === 'atendida' ? 'reenviada' : 'sin retomar'}.` : 'Devolución anterior al plazo: sin fecha límite.'}
                        </span>
                      )}
                      <span className="cd-rev-acc">
                        {r.estado === 'revision' && <button type="button" className="btn-base btn-secondary" disabled={ocupado || mismoAutor} onClick={() => accion(ind.id, r, 'validar', nom)}><Check size={14} aria-hidden="true" /> Validar</button>}
                        {['revision', 'validada'].includes(r.estado) && <button type="button" className="btn-base btn-tertiary" disabled={ocupado || mismoAutor} onClick={() => accion(ind.id, r, 'devolver', nom)}><CornerUpLeft size={14} aria-hidden="true" /> Devolver con nota</button>}
                        {r.estado === 'validada' && <button type="button" className="btn-base btn-primary" disabled={ocupado || mismoAutor} onClick={() => accion(ind.id, r, 'publicar', nom)}><BadgeCheck size={14} aria-hidden="true" /> Publicar</button>}
                        {vencida(r) && <button type="button" className="btn-base btn-secondary" disabled={ocupado} onClick={() => accion(ind.id, r, 'reabrir', nom)}><RotateCcw size={14} aria-hidden="true" /> Reabrir el plazo</button>}
                      </span>
                      {mismoAutor && ['revision', 'validada'].includes(r.estado) && <span className="cd-nota cd-fila__err">La capturaste tú: otra persona debe dictaminarla (cuatro ojos).</span>}
                    </li>
                  );
                })}
              </ul>
              <label className="dc-campo"><span>Nota (obligatoria si devuelves)</span>
                <textarea className="form-input" rows={2} value={notas[ind.id] ?? ''} onChange={(e) => setNotas((n) => ({ ...n, [ind.id]: e.target.value }))} placeholder="Ej.: el anexo solo respalda Campeche" />
              </label>
              {m && <div className={`aviso ${m.mal ? 'aviso-error' : 'aviso-ok'}`} role={m.mal ? 'alert' : 'status'}>{m.t}</div>}
              <p className="cd-nota"><Info size={13} aria-hidden="true" /> Quién publica en definitiva: <strong>pendiente de la Secretaría</strong>. «Publicar» es provisional; al publicar la primera medición con valor de un indicador, el servidor fija su línea base.</p>
            </div>
          </details>
        );
      })}
    </section>
  );
}
