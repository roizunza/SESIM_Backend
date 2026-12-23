import React, { useRef } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import Header from './Header';
import { useTablasApilables } from '../../lib/sesim/useTablasApilables';
import { useSesion, useVerificandoSesion, destinoSinSesion } from '../../lib/sesim/sesion';
import '../../styles/perfiles-tema.css';

/**
 * Layout de las rutas internas. GUARDIA: sin sesión real (token vigente y
 * perfil activo) no se entra; se manda al inicio de sesión (o a la portada, si la
 * persona acaba de cerrar su sesión). Al entrar, el acceso aterriza siempre en
 * /admin-visor: no se recuerda la ruta pedida. El rol que decide la pantalla viene
 * de la sesión (api.mi_perfil), nunca de algo que el usuario pueda escribir.
 */
const AdminLayout = () => {
  const sesion = useSesion();
  const verificando = useVerificandoSesion();
  const raiz = useRef(null);
  useTablasApilables(raiz);
  if (verificando) return <p role="status" style={{ padding: 24 }}>Verificando sesión…</p>;
  if (!sesion) return <Navigate to={destinoSinSesion()} replace />;

  return (
    <div className="app-shell" ref={raiz} data-rol={sesion.perfil} style={{ display: 'flex', flexDirection: 'column', height: '100dvh', overflow: 'hidden' }}>
      <Header isAdmin={true} />
      <main style={{ flex: 1, display: 'flex', position: 'relative', overflow: 'hidden', minHeight: 0 }}>
        <Outlet />
      </main>
    </div>
  );
};

export default AdminLayout;
