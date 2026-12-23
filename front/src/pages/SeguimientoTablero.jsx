import { Outlet } from 'react-router-dom';
import '../components/seguimiento/Ejecutiva.css';

/**
 * `/seguimiento/tablero`: la vista Ejecutiva (lectura por territorio y estrategia, en una sola pantalla).
 * Los filtros viven en el estado global y en la URL. La vista «Técnica» se retiró: su ruta redirige aquí.
 */
export default function SeguimientoTablero() {
  return (
    <div className="seguimiento-tablero">
      <Outlet />
    </div>
  );
}
