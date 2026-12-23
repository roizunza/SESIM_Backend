import { Link } from 'react-router-dom';
import { useSesion } from '../../lib/sesim/sesion';
import { RUTAS } from '../../lib/rutas';

/**
 * Enlace a un módulo institucional. Con sesión activa es un enlace normal; sin ella:
 *  · sinAcceso="texto"  → el mismo contenido, sin enlace;
 *  · sinAcceso="acceso" → enlace al inicio de sesión (al entrar se aterriza siempre en el mapa interno, no en `to`);
 *  · sinAcceso="ocultar" → no se muestra.
 * Con `perfiles`, la sesión además debe ser de uno de esos perfiles; quien ya tiene sesión pero otro perfil ve el texto
 * (o nada con "ocultar"), nunca un enlace al inicio de sesión ni un enlace que lo regresaría a su panel.
 */
export default function EnlaceInstitucional({ to, sinAcceso = 'texto', perfiles, className, children, ...resto }) {
  const sesion = useSesion();
  const acceso = !!sesion;
  if (acceso && perfiles && !perfiles.includes(sesion.perfil)) {
    if (sinAcceso === 'ocultar') return null;
    return <span className={className ? `${className} enlace-sin-acceso` : undefined}>{children}</span>;
  }
  if (acceso) return <Link to={to} className={className} {...resto}>{children}</Link>;
  if (sinAcceso === 'ocultar') return null;
  if (sinAcceso === 'acceso') {
    return (
      <Link to={RUTAS.acceso} className={className} {...resto}>
        {children}
        <span className="sr-only"> (requiere acceso institucional)</span>
      </Link>
    );
  }
  return <span className={className ? `${className} enlace-sin-acceso` : undefined}>{children}</span>;
}
