import { grupoDe } from '../../lib/sesim/ejecutiva';

const W = 700; const H = 500; const CX = W / 2; const CY = H / 2;
const activar = (fn) => (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fn(); } };

/**
 * Anillo de la vista Ejecutiva (mismo trazo que el del tablero público, sin tocarlo): afuera los municipios;
 * adentro, un punto por indicador de cada estrategia. El color del punto es el estado del indicador para el territorio
 * elegido (círculo vacío = sin lectura aún). Los puntos llegan ya resueltos: aquí no se calcula nada.
 *   puntos: [{ clave, eje, id, estado, rotulo, atenuado }]
 */
export default function AnilloEjecutivo({ municipios, ejes, puntos, municipio, eje, indicador, centro, alMunicipio, alEje, alIndicador }) {
  const total = Math.max(puntos.length, 1);
  const hueco = 0.15;
  const arco = 2 * Math.PI - ejes.length * hueco;
  let a0 = -Math.PI / 2;
  const dibujo = [];
  const insignias = [];
  ejes.forEach((e) => {
    const delEje = puntos.filter((p) => p.eje.id === e.id);
    const n = delEje.length;
    delEje.forEach((p, j) => {
      const an = a0 + ((j + 0.5) * arco) / total;
      const r = j % 2 ? 136 : 162;
      const x = CX + Math.cos(an) * r; const y = CY + Math.sin(an) * r;
      const g = grupoDe(p.estado);
      dibujo.push(
        <g key={p.clave} className={`ex-pt ex-fam-${g}${g === 'pendiente' ? ' ex-pt--hueco' : ''}${indicador === p.id ? ' ex-pt--sel' : ''}`} role="button" tabIndex={-1}
          aria-label={`${p.id}: ${p.rotulo}`} aria-pressed={indicador === p.id} opacity={p.atenuado ? 0.1 : (g === 'pendiente' ? 0.8 : 1)}
          onClick={() => alIndicador(p.id)}>
          <title>{`${p.id} · ${p.rotulo}`}</title>
          <circle className="ex-pt__toque" cx={x} cy={y} r="7.5" />
          <circle className="ex-pt__punto" cx={x} cy={y} r={g === 'pendiente' ? 3 : 3.4} />
        </g>,
      );
    });
    const am = a0 + ((n / 2) * arco) / total;
    const activo = !eje || String(eje) === String(e.id);
    const bx = CX + Math.cos(am) * 104; const by = CY + Math.sin(am) * 104;
    insignias.push(
      <g key={`b${e.id}`} className="ex-insignia" role="button" tabIndex={0} aria-label={`Estrategia ${e.numero_eje}`} aria-pressed={String(eje) === String(e.id)}
        onClick={() => alEje(e.id)} onKeyDown={activar(() => alEje(e.id))}>
        <circle cx={bx} cy={by} r="14" style={{ fill: `var(--ex-e${e.numero_eje})` }} opacity={activo ? 1 : 0.3} />
        <text x={bx} y={by + 5} textAnchor="middle">{e.numero_eje}</text>
      </g>,
    );
    a0 += (n * arco) / total + hueco;
  });

  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="group" aria-label="Municipios y estrategias">
      {[96, 150, 206].map((r) => <circle key={r} className="ex-guia" cx={CX} cy={CY} r={r} />)}
      {dibujo}{insignias}
      {municipios.map((m, i) => {
        const an = -Math.PI / 2 + (i * 2 * Math.PI) / municipios.length;
        const r = 11; const on = municipio === m.id;
        const x = CX + Math.cos(an) * 206; const y = CY + Math.sin(an) * 206;
        const lx = CX + Math.cos(an) * (206 + r + 10); const ly = CY + Math.sin(an) * (206 + r + 10);
        const anc = Math.abs(Math.cos(an)) < 0.2 ? 'middle' : Math.cos(an) > 0 ? 'start' : 'end';
        return (
          <g key={m.id} className={`ex-mun${on ? ' ex-mun--on' : ''}`} role="button" tabIndex={0} aria-pressed={on} aria-label={m.nom_mun}
            opacity={municipio ? (on ? 1 : 0.4) : 0.92} onClick={() => alMunicipio(on ? '' : m.id)} onKeyDown={activar(() => alMunicipio(on ? '' : m.id))}>
            <circle cx={x} cy={y} r={r} />
            <text x={lx} y={ly + 4} textAnchor={anc} fontSize={on ? 17 : 15}>{m.nom_mun}</text>
          </g>
        );
      })}
      <text x={CX} y={CY - 2} textAnchor="middle" className="ex-centro">{centro.n}</text>
      <text x={CX} y={CY + 24} textAnchor="middle" className="ex-centro-t">{centro.rotulo}</text>
    </svg>
  );
}
