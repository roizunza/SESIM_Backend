import { Navigate, Outlet } from 'react-router-dom';
import { useSesion } from '../../lib/sesim/sesion';

/**
 * Limita una ruta ya protegida por `RutaInstitucional` a ciertos perfiles (la sesión ya está verificada aquí).
 * Quien no tiene el perfil vuelve a su panel. La protección de los datos es la de la base (RLS); esto solo
 * evita mostrar pantallas que no le corresponden.
 */
export default function RutaPorPerfil({ perfiles, children, destino = '/admin-visor' }) {
  const sesion = useSesion();
  if (!sesion || !perfiles.includes(sesion.perfil)) return <Navigate to={destino} replace />;
  return children ?? <Outlet />;
}
