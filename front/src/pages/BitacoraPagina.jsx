import React from 'react';
import { Navigate } from 'react-router-dom';
import { useSesion } from '../lib/sesim/sesion';
import MiHistorial from '../components/perfiles/capturista/MiHistorial';
import BitacoraAdmin from '../components/perfiles/administradora/BitacoraAdmin';

/**
 * Bitácora (ruta `/bitacora`). Todo se lee del servidor (sin datos locales):
 *   · el Capturista ve su propio historial (`MiHistorial`);
 *   · el Administrador, el Titular y el Auditor ven la bitácora completa (`BitacoraAdmin`; el Auditor, en consulta).
 * Sin sesión, o con un perfil que no existe, regresa al inicio de sesión.
 */
export default function BitacoraPagina() {
  const sesion = useSesion();
  if (sesion?.perfil === 'capturista') return <MiHistorial />;
  if (['administrador', 'administrador_titular', 'auditor'].includes(sesion?.perfil)) return <BitacoraAdmin />;
  return <Navigate to="/admin" replace />;
}
