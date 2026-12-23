import { Navigate, Outlet } from 'react-router-dom';
import { useSesion, useVerificandoSesion, destinoSinSesion } from '../../lib/sesim/sesion';
import EstadoCarga from './EstadoCarga';

/**
 * Guardia de los módulos institucionales dentro del portal: sin sesión activa se envía al
 * inicio de sesión (o a la portada, si la persona acaba de cerrar su sesión). Al entrar, el
 * acceso aterriza siempre en el mapa interno (/admin-visor): no se recuerda la ruta pedida.
 */
export default function RutaInstitucional({ children }) {
  const sesion = useSesion();
  const verificando = useVerificandoSesion();
  if (verificando) return <EstadoCarga estado="cargando" mensaje="Verificando sesión…" />;
  if (!sesion) return <Navigate to={destinoSinSesion()} replace />;
  return children ?? <Outlet />;
}
