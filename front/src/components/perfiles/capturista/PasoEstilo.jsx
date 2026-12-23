import { CheckCircle2, XCircle, TriangleAlert, Info } from 'lucide-react';
import { PALETA, TOPE_CATEGORIAS, SIN_CATEGORIA, GRIS_SIN_CATEGORIA, coloresDeCategorias, coberturaCategorias, colorDeEstilo } from './estiloNuevo';
import { detalleColumna } from './categoriasArchivo';

/**
 * Paso «Estilo» del asistente de capas (maqueta v6). Solo pinta lo que `derivarEstilo` (estiloNuevo.js) ya decidió: aquí no hay reglas de negocio.
 *
 *   · Capa nueva: «Tipo de estilo» = un solo color (12 colores) o por categorías (una columna del archivo).
 *   · Actualización: «Conservar el estilo actual» (recomendado) o «Cambiar el estilo». Si el estilo vigente pinta por categorías, conservarlo
 *     exige una columna del archivo que lo cubra al 100 %.
 *
 * Contorno, grosor, tamaño y transparencia no se eligen: el contorno es el mismo color, más oscuro; lo demás es automático o heredado.
 */
const pct = (n, t) => (t ? `${((n / t) * 100).toFixed(n === t ? 0 : 1).replace(/\.0$/, '')} %` : '—');

export default function PasoEstilo({ actualizar, vigente, sel, setSel, d, categorias, estiloBase, revision }) {
  if (!revision?.valido) {
    return <p className="cc-intro">Primero sube un archivo que pase la revisión: el estilo se elige sobre sus datos.</p>;
  }
  const columnas = Object.entries(categorias ?? {});
  const elegibles = columnas.filter(([, i]) => i.elegible).length;
  const cambiando = d.accion === 'cambiar';
  const porCategorias = d.vigenteCat && !cambiando ? true : cambiando && sel.tipo === 'categorias';
  const info = d.columnaUsada ? categorias?.[d.columnaUsada] : null;
  const total = info?.categorias?.reduce((s, c) => s + c.n, 0) ?? 0;
  const colores = d.estilo && porCategorias ? new Map(coloresDeCategorias(d.estilo).map((c) => [c.valor, c.hex])) : null;
  const filas = porCategorias && info?.elegible ? info.categorias : [];
  const elegirColumna = (c) => setSel((s) => ({ ...s, columna: c }));

  return (
    <>
      {actualizar && d.puedeConservar && (
        <fieldset className="cc-est-grupo">
          <legend>¿Qué pasa con el estilo de la capa?</legend>
          <label className={`cc-est-op${!cambiando ? ' cc-est-op--act' : ''}`}>
            <input type="radio" name="cc-est-accion" checked={!cambiando} onChange={() => setSel((s) => ({ ...s, accion: 'conservar' }))} />
            <span><span className="cc-est-tit"><b>Conservar el estilo actual</b> <em className="cc-est-reco">Recomendado</em></span><small>La capa se ve igual que ahora{d.vigenteCat ? '; sus categorías se asignan con una columna de tu archivo.' : '.'}</small></span>
          </label>
          <label className={`cc-est-op${cambiando ? ' cc-est-op--act' : ''}`}>
            <input type="radio" name="cc-est-accion" checked={cambiando} onChange={() => setSel((s) => ({ ...s, accion: 'cambiar' }))} />
            <span><b>Cambiar el estilo</b><small>Eliges uno nuevo; se aplica cuando la administración apruebe la actualización.</small></span>
          </label>
        </fieldset>
      )}
      {actualizar && !d.puedeConservar && (
        <div className="cc-aviso cc-aviso--info"><Info size={16} aria-hidden="true" /><span>Esta capa todavía no tiene un estilo guardado en la base, así que se elige uno ahora.</span></div>
      )}

      {cambiando && (
        <fieldset className="cc-est-grupo">
          <legend>Tipo de estilo</legend>
          <label className={`cc-est-op${sel.tipo !== 'categorias' ? ' cc-est-op--act' : ''}`}>
            <input type="radio" name="cc-est-tipo" checked={sel.tipo !== 'categorias'} onChange={() => setSel((s) => ({ ...s, tipo: 'color' }))} />
            <span><b>Un solo color</b><small>Todos los elementos se ven igual.</small></span>
          </label>
          <label className={`cc-est-op${sel.tipo === 'categorias' ? ' cc-est-op--act' : ''}`}>
            <input type="radio" name="cc-est-tipo" checked={sel.tipo === 'categorias'} onChange={() => setSel((s) => ({ ...s, tipo: 'categorias' }))} />
            <span><b>Por categorías</b><small>Un color por cada valor de una columna de tu archivo (de 2 a {TOPE_CATEGORIAS} valores).</small></span>
          </label>
        </fieldset>
      )}

      {cambiando && sel.tipo !== 'categorias' && (
        <fieldset className="cc-est-grupo">
          <legend>Color</legend>
          <div className="cc-est-colores" role="radiogroup" aria-label="Color de la capa">
            {PALETA.map((hex) => {
              const activo = (d.estilo && colorDeEstilo(d.estilo)) === hex;
              return (
                <button key={hex} type="button" role="radio" aria-checked={activo} aria-label={`Color ${hex}`} title={hex}
                  className={`cc-est-color${activo ? ' cc-est-color--act' : ''}`} style={{ background: hex }} onClick={() => setSel((s) => ({ ...s, color: hex }))} />
              );
            })}
          </div>
        </fieldset>
      )}

      {porCategorias && (
        <fieldset className="cc-est-grupo">
          <legend>{cambiando ? 'Columna que define las categorías' : 'Columna de tu archivo que asigna las categorías'}</legend>
          {columnas.length === 0 && <p className="cc-est-vacio">El archivo no trae columnas de atributos.</p>}
          {columnas.length > 0 && elegibles === 0 && <p className="cc-est-vacio">Ninguna columna del archivo sirve para categorías (se necesitan de 2 a {TOPE_CATEGORIAS} valores distintos, de texto o enteros).</p>}
          <ul className="cc-est-columnas">
            {columnas.map(([nombre, i]) => {
              const cob = !cambiando && i.elegible ? coberturaCategorias(estiloBase, i.categorias) : null;
              const bien = cob ? cob.sinRegla.length === 0 : null;
              return (
                <li key={nombre}>
                  <label className={`cc-est-col${d.columnaUsada === nombre ? ' cc-est-col--act' : ''}${i.elegible ? '' : ' cc-est-col--no'}`}>
                    <input type="radio" name="cc-est-columna" disabled={!i.elegible} checked={d.columnaUsada === nombre} onChange={() => elegirColumna(nombre)} />
                    <span className="cc-est-col__n">{nombre}</span>
                    <small>{detalleColumna(i)}</small>
                    {cob && <em className={`cc-est-chip ${bien ? 'cc-est-chip--ok' : 'cc-est-chip--mal'}`}>{bien ? 'cubre 100 %' : `cubre ${pct(cob.cubiertos, cob.total)}`}</em>}
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}

      {filas.length > 0 && colores && (
        <div className="cc-est-cats" aria-label="Categorías y colores">
          <ul>
            {filas.map((c) => (
              <li key={c.valor}>
                <i className="cc-est-muestra" style={{ background: colores.get(c.valor) ?? (c.valor === SIN_CATEGORIA ? GRIS_SIN_CATEGORIA : 'transparent') }} aria-hidden="true" />
                <span className="cc-est-cats__v">{c.valor}</span>
                <small>{c.n.toLocaleString('es-MX')} · {pct(c.n, total)}</small>
                {!colores.has(c.valor) && <em className="cc-est-chip cc-est-chip--mal">sin color</em>}
              </li>
            ))}
          </ul>
          {!d.falta && <p className="cc-est-ok"><CheckCircle2 size={15} aria-hidden="true" /> Cobertura exacta: {total.toLocaleString('es-MX')} de {total.toLocaleString('es-MX')} elementos (100 %).</p>}
          {cambiando && filas.length > 12 && (
            <p className="cc-est-aviso"><TriangleAlert size={15} aria-hidden="true" /> Más de 12 categorías: los colores se repiten a partir de la categoría 13.</p>
          )}
        </div>
      )}

      {d.falta && (
        <div className="cc-aviso cc-aviso--error" role="status">
          <XCircle size={16} aria-hidden="true" />
          <span>{d.falta}{!cambiando && d.vigenteCat && d.cobertura?.sinRegla?.length ? <> Elige otra columna o <button type="button" className="cc-enlace" onClick={() => setSel((s) => ({ ...s, accion: 'cambiar' }))}>cambia el estilo</button>.</> : null}</span>
        </div>
      )}

      <p className="cc-nota"><Info size={14} aria-hidden="true" /> El contorno es el mismo color, más oscuro. Grosor y tamaño: {actualizar && d.pesos ? 'los de la capa actual' : 'automáticos'}. La transparencia es automática.{actualizar && cambiando ? (vigente ? ' El estilo nuevo se aplica cuando la administración apruebe la actualización; si la devuelve, la capa conserva el actual.' : ' El estilo nuevo se guarda con la capa.') : ''}</p>
    </>
  );
}
