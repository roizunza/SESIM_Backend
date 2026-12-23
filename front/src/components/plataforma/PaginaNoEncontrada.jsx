import { Link, useLocation } from 'react-router-dom';
import { Compass, Home } from 'lucide-react';
import { RUTAS } from '../../lib/rutas';
import './PaginaNoEncontrada.css';

/**
 * Página 404 del portal: cualquier dirección que no existe llega aquí (en vez de una pantalla en blanco).
 * Vive dentro de la plataforma, así que conserva la cabecera y el pie; ofrece un solo camino claro: volver al inicio.
 */
export default function PaginaNoEncontrada() {
  const { pathname } = useLocation();
  return (
    <section className="no-encontrada" aria-labelledby="no-encontrada-titulo">
      <div className="no-encontrada__tarjeta">
        <span className="no-encontrada__icono" aria-hidden="true"><Compass size={30} /></span>
        <p className="no-encontrada__codigo">Error 404</p>
        <h1 id="no-encontrada-titulo">No encontramos esa página</h1>
        <p className="no-encontrada__texto">
          La dirección <code>{pathname}</code> no existe o cambió de lugar. Puede que el enlace esté incompleto o que la página ya no esté disponible.
        </p>
        <Link to={RUTAS.inicio} className="btn-base btn-primary no-encontrada__accion"><Home size={16} aria-hidden="true" /> Ir al inicio</Link>
      </div>
    </section>
  );
}
