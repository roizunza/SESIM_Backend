import React, { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import CapturistaLayout from '../perfiles/capturista/CapturistaLayout';
import AdministradorLayout from '../perfiles/administradora/AdministradorLayout';
import AuditorLayout from '../perfiles/auditora/AuditorLayout';
import { useSesion, destinoSinSesion } from '../../lib/sesim/sesion';
import { registrarAcceso } from '../../lib/sesim/operacion';

/**
 * Enruta al layout de cada perfil canónico (tabla `perfil`):
 *   capturista → CapturistaLayout (capas: subir, actualizar, devoluciones)
 *   administrador / administrador_titular → AdministradorLayout
 *     (el Titular ve además invitaciones y bajas)
 *   auditor → AuditorLayout (consulta, reportes y verificación de evidencias; no edita catálogos)
 * Sin sesión, regresa al inicio de sesión (o a la portada, si la persona acaba de salir).
 * Al montarse registra el acceso de la sesión (una sola vez por entrada o recarga).
 */
const AdminMapViewer = () => {
  const sesion = useSesion();
  useEffect(() => {
    if (sesion) registrarAcceso(sesion);
  }, [sesion]);

  if (!sesion) return <Navigate to={destinoSinSesion()} replace />;

  switch (sesion.perfil) {
    case 'administrador':
    case 'administrador_titular':
      return <AdministradorLayout />;
    case 'auditor':
      return <AuditorLayout />;
    case 'capturista':
    default:
      return <CapturistaLayout />;
  }
};

export default AdminMapViewer;
