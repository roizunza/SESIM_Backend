import { Info, Palette } from 'lucide-react';
import { toSwatchSvg } from '../../../lib/leafletSymbology';
import { bloqueEstilo, TIPO, MAX_FILAS } from './estiloDictamen';

/**
 * Bloque «Estilo» del dictamen (Administrador, Titular y Auditor en solo lectura). Solo muestra lo que la ficha ya trae:
 * el estilo vigente de la capa y el estilo propuesto por quien actualiza (o el de una capa nueva en revisión).
 * No hay mapa «después»: las geometrías propuestas siguen en el archivo y no están en la base hasta aprobar.
 */
const CLASE_MARCA = { igual: 'm-igual', nueva: 'm-nueva', 'se quita': 'm-quita', 'color distinto': 'm-color' };

function Muestra({ fila }) {
  const svg = fila.symbol ? toSwatchSvg(fila.symbol) : null;
  if (svg) return <span className="dc-mu" dangerouslySetInnerHTML={{ __html: svg }} />;
  if (fila.color) return <i className="dc-mu dc-mu--plano" style={{ background: fila.color }} />;
  return <i className="dc-mu dc-mu--plano dc-mu--vacio" />;
}

/** Sin estilo propio la capa se ve con el color automático: se muestra su leyenda tal como sale en el mapa. */
const filasAutomaticas = (capa) => {
  const ley = capa?.simbologia?.leyenda ?? [];
  return ley.map((m, i) => ({
    clave: `auto${i}`,
    // con una sola clase la leyenda automática repite el título de la capa: aquí se lee mejor «Todos los elementos»
    etiqueta: ley.length === 1 && m.etiqueta === capa.titulo ? 'Todos los elementos' : m.etiqueta,
    symbol: m.simbolo ?? null, color: m.color ?? null, marca: null,
  }));
};

function Tarjeta({ titulo, resumen, filas, destacada = false }) {
  const corta = filas.slice(0, MAX_FILAS);
  return (
    <div className={`dc-tarjeta${destacada ? ' dc-tarjeta--des' : ''}`}>
      <h5>{titulo}</h5>
      <p className="dc-resumen">{resumen}</p>
      <ul className="dc-ley">
        {corta.map((f) => (
          <li key={f.clave}>
            <Muestra fila={f} />
            <span className="dc-ley-txt">{f.etiqueta}</span>
            {f.marca && <span className={`dc-marca ${CLASE_MARCA[f.marca] ?? ''}`}>{f.marca}</span>}
          </li>
        ))}
      </ul>
      {filas.length > MAX_FILAS && <p className="dc-leve">… {filas.length - MAX_FILAS} más</p>}
    </div>
  );
}

const conAutomatico = (actual, capa) => (actual.tipo === TIPO.SIN
  ? { resumen: 'Sin estilo propio · se ve con un color automático', filas: filasAutomaticas(capa) }
  : { resumen: actual.resumen, filas: actual.filas });

export default function EstiloAntesDespues({ capa, prop }) {
  const b = bloqueEstilo({ capa, prop });
  if (!b) return null;

  if (b.situacion === 'cambia') {
    const antes = conAutomatico(b.antes, capa);
    return (
      <section className="dc-bloque" aria-label="Estilo: antes y después">
        <h4><Palette size={16} aria-hidden="true" /> Estilo: antes y después</h4>
        <div className="dc-ae">
          <Tarjeta titulo="Antes (vigente)" resumen={antes.resumen} filas={antes.filas} />
          <Tarjeta titulo="Después (propuesto)" resumen={b.despues.resumen} filas={b.despues.filas} destacada />
        </div>
        {b.nota && <p className="dc-nota dc-nota--info"><Info size={14} aria-hidden="true" /> <span>{b.nota}</span></p>}
        <p className="dc-leve">Al aprobar, el estilo propuesto reemplaza al vigente y el anterior queda guardado en el historial de versiones de la capa.</p>
      </section>
    );
  }
  const a = conAutomatico(b.actual, capa);
  if (b.situacion === 'sin_cambio') {
    return (
      <section className="dc-bloque" aria-label="Estilo">
        <h4><Palette size={16} aria-hidden="true" /> Estilo</h4>
        <Tarjeta titulo="Sin cambio" resumen={a.resumen} filas={a.filas} />
        <p className="dc-nota dc-nota--info"><Info size={14} aria-hidden="true" /> <span>Quien actualiza conservó el estilo actual: la capa se verá igual que ahora.</span></p>
      </section>
    );
  }
  return (
    <section className="dc-bloque" aria-label="Estilo propuesto por quien capturó">
      <h4><Palette size={16} aria-hidden="true" /> Estilo propuesto por quien capturó</h4>
      <Tarjeta titulo="Así se verá la capa" resumen={a.resumen} filas={a.filas} destacada />
    </section>
  );
}
