import { CircleCheck, TriangleAlert, OctagonX, TrendingUp, TrendingDown, Minus, MoveHorizontal, Flag, CircleDashed, PencilLine, CircleSlash, Map as MapIcon, Landmark } from 'lucide-react';
import { ESTADOS } from '../../lib/sesim/lecturaSemaforo';

const ICONOS = { CircleCheck, TriangleAlert, OctagonX, TrendingUp, TrendingDown, Minus, MoveHorizontal, Flag, CircleDashed, PencilLine, CircleSlash, Map: MapIcon, Landmark };

/** Estado = ícono + palabra + color, nunca solo color. El texto va en el color de texto de la paleta (contraste), el color solo en el ícono y el borde. */
export default function ChipEstado({ estado, sobreOscuro = false }) {
  const e = ESTADOS[estado];
  if (!e) return null;
  const Icono = ICONOS[e.icono] ?? CircleDashed;
  return (
    <span className={`sg-chip sg-fam-${e.familia}${sobreOscuro ? ' sg-osc' : ''}`} data-estado={estado}>
      <Icono size={15} aria-hidden="true" />
      {e.rotulo}
    </span>
  );
}
