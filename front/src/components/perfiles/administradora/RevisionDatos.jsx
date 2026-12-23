import { useState } from 'react';
import { Check, CornerUpLeft, BadgeCheck, RotateCcw, Info, FileText } from 'lucide-react';
import { tienda, ROTULO_ESTADO, registrosDe, decidir, vencida, fFecha, PLAZO_DIAS_HABILES } from '../../../lib/sesim/capturaSimulada';

/**
 * Revisión del Titular (simulación): ve lo enviado, con el anexo y lo que el Administrador declaró que cubre.
 * Valida, devuelve con nota obligatoria, publica o reabre un plazo vencido. No ve borradores. Nada se escribe en la base.
 */
const sufijo = (u) => (u === 'porcentaje' ? '%' : u);

export default function RevisionDatos({ cat, estado, periodo, indSel, onElegir }) {
  const [notas, setNotas] = useState({});
  const [msg, setMsg] = useState({});
  const grupos = cat.indicadores
    .map((i) => ({ ind: i, regs: registrosDe(estado, i.id, periodo).filter((r) => r.estado !== 'borrador') }))
    .filter((g) => g.regs.length > 0);

  const accion = (idInd, clave, acc) => {
    const r = decidir(tienda.leer(), clave, acc, { rol: 'titular', nota: notas[idInd] ?? '' });
    if (r.errores.length) { setMsg((m) => ({ ...m, [idInd]: { mal: true, t: r.errores[0] } })); return; }
    tienda.poner(r.estado);
    if (acc === 'devolver') setNotas((n) => ({ ...n, [idInd]: '' }));
    setMsg((m) => ({ ...m, [idInd]: { mal: false, t: acc === 'devolver' ? `Devuelto con nota (simulación). El Administrador tiene ${PLAZO_DIAS_HABILES} días hábiles.` : acc === 'reabrir' ? `Plazo reabierto: ${PLAZO_DIAS_HABILES} días hábiles nuevos.` : acc === 'validar' ? 'Validado (simulación).' : 'Publicado (simulación).' } }));
  };

  return (
    <section className="dc-bloque" aria-label="Revisar">
      <h4>Revisar · {periodo.etiqueta}</h4>
      <p className="cd-nota">Lo que el Administrador envió. Revisa que el anexo respalde lo que declaró: si solo cubre una parte, devuélvelo con una nota. Los borradores no se ven.</p>
      {grupos.length === 0 && <p className="fi-vacio">No hay nada enviado en este periodo.</p>}
      {grupos.map(({ ind, regs }) => {
        const primero = regs[0];
        const cobertura = primero.cobertura;
        const nombre = (id) => regs.find((r) => r.unidad === id)?.nombreUnidad ?? id;
        const m = msg[ind.id];
        return (
          <details key={ind.id} className="cd-grupo" open={indSel === ind.id || grupos.length === 1 || regs.some((r) => r.estado === 'revision' || vencida(r))} onToggle={(e) => { if (e.currentTarget.open) onElegir(ind.id); }}>
            <summary><code>{ind.id}</code> {ind.nombre} <small>· {regs.filter((r) => r.estado === 'revision').length} en revisión</small></summary>
            <div className="cd-grupo__cuerpo">
              <dl className="cd-ficha">
                <div><dt>Anexo</dt><dd><FileText size={13} aria-hidden="true" /> {primero.anexo?.nombre} {primero.anexo?.huella && <small>SHA-256 <code>{primero.anexo.huella.slice(0, 16)}…</code></small>}</dd></div>
                <div><dt>Cobertura declarada</dt><dd>
                  Con dato: {cobertura.con.length ? cobertura.con.map(nombre).join(', ') : '—'}. Sin dato: {cobertura.sin.length ? cobertura.sin.map(nombre).join(', ') : '—'}.{cobertura.nc.length > 0 && ` No cubiertas por este anexo: ${cobertura.nc.length}.`}
                </dd></div>
                {primero.capa && <div><dt>El valor sale de la capa</dt><dd><code>{primero.capa.idCapa}</code> · {primero.capa.cuantificacion}</dd></div>}
              </dl>
              <ul className="cd-filas">
                {regs.map((r) => (
                  <li key={r.clave} className="cd-fila cd-fila--rev">
                    <span className="cd-fila__nom">{r.nombreUnidad}<small>{ROTULO_ESTADO[r.estado]}{r.devs > 0 ? ` · ${r.devs} devolución${r.devs === 1 ? '' : 'es'}` : ''}</small></span>
                    <span className="cd-rev-valor">{r.sinDato ? <>Sin dato: {r.motivo}</> : <strong>{r.valor} {sufijo(ind.unidad_medida)}</strong>}</span>
                    {r.estado === 'devuelta' && <span className="cd-nota cd-fila__err">Devuelta: «{r.nota}». Plazo hasta el {fFecha(r.limite)}{vencida(r) ? ' (vencido)' : ''}.</span>}
                    <span className="cd-rev-acc">
                      {r.estado === 'revision' && <button type="button" className="btn-base btn-secondary" onClick={() => accion(ind.id, r.clave, 'validar')}><Check size={14} aria-hidden="true" /> Validar</button>}
                      {r.estado === 'revision' && <button type="button" className="btn-base btn-tertiary" onClick={() => accion(ind.id, r.clave, 'devolver')}><CornerUpLeft size={14} aria-hidden="true" /> Devolver con nota</button>}
                      {r.estado === 'validada' && <button type="button" className="btn-base btn-primary" onClick={() => accion(ind.id, r.clave, 'publicar')}><BadgeCheck size={14} aria-hidden="true" /> Publicar</button>}
                      {vencida(r) && <button type="button" className="btn-base btn-secondary" onClick={() => accion(ind.id, r.clave, 'reabrir')}><RotateCcw size={14} aria-hidden="true" /> Reabrir el plazo</button>}
                    </span>
                  </li>
                ))}
              </ul>
              <label className="dc-campo"><span>Nota (obligatoria si devuelves)</span>
                <textarea className="form-input" rows={2} value={notas[ind.id] ?? ''} onChange={(e) => setNotas((n) => ({ ...n, [ind.id]: e.target.value }))} placeholder="Ej.: el anexo solo respalda Campeche" />
              </label>
              {m && <div className={`aviso ${m.mal ? 'aviso-error' : 'aviso-ok'}`} role={m.mal ? 'alert' : 'status'}>{m.t}</div>}
              <p className="cd-nota"><Info size={13} aria-hidden="true" /> Quién publica en definitiva: <strong>pendiente de la Secretaría</strong>. Por ahora «Publicar» queda aquí solo para probar el flujo.</p>
            </div>
          </details>
        );
      })}
    </section>
  );
}
