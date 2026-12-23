import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { restablecerContrasena } from '../lib/sesim/sesion';
import { leerEnlaceRecuperacion, validarContrasenaNueva, MINIMO_CONTRASENA } from '../lib/sesim/recuperacion';
import { RUTAS } from '../lib/rutas';
import StreetLinesBackground from '../components/plataforma/StreetLinesBackground';
import './Administracion.css';

/**
 * Destino del enlace de recuperación que envía GoTrue (/restablecer-contrasena). Dentro de la plataforma (cabecera y pie).
 *  · Con un enlace válido pide la contraseña nueva y su confirmación (mismas reglas que /invitacion: mínimo 10 caracteres
 *    y que coincidan), la fija con PUT /auth/v1/user, revoca la sesión de recuperación y lleva a /admin con un aviso.
 *  · Con un enlace vencido, ya usado o ausente, explica el motivo y ofrece pedir uno nuevo o volver a /admin.
 * El token de recuperación vive solo en memoria: se quita de la dirección al llegar y nunca se guarda como sesión de SESIM.
 */
export default function RestablecerContrasena() {
  const location = useLocation();
  const navigate = useNavigate();
  const [enlace, setEnlace] = useState(() => leerEnlaceRecuperacion(location.hash, location.search));
  const [password, setPassword] = useState('');
  const [repite, setRepite] = useState('');
  const [mostrar, setMostrar] = useState(false);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);

  // El token viaja en el fragmento de la dirección: se quita enseguida para que no quede en el historial ni se comparta sin querer.
  useEffect(() => {
    if (location.hash || location.search) window.history.replaceState(window.history.state, '', location.pathname);
  }, [location.hash, location.search, location.pathname]);

  const enviar = async (e) => {
    e.preventDefault();
    setError('');
    const falla = validarContrasenaNueva(password, repite);
    if (falla) return setError(falla);
    setOcupado(true);
    try {
      await restablecerContrasena(enlace.accessToken, password);
      setPassword('');
      setRepite('');
      navigate(`${RUTAS.acceso}?restablecida=1`, { replace: true });
    } catch (err) {
      if (err.codigo === 'enlace') setEnlace({ estado: 'invalido', motivo: 'vencido' });
      else setError(err.message);
    } finally {
      setOcupado(false);
    }
  };

  const campo = (id, etiqueta, valor, cambiar) => (
    <div className="form-group">
      <label htmlFor={id}>{etiqueta}</label>
      <div className="password-input-wrapper">
        <input
          type={mostrar ? 'text' : 'password'}
          id={id}
          className="form-input"
          autoComplete="new-password"
          value={valor}
          onChange={(e) => cambiar(e.target.value)}
        />
        <button type="button" className="password-toggle-btn" onClick={() => setMostrar(!mostrar)} aria-label={mostrar ? 'Ocultar contraseñas' : 'Mostrar contraseñas'}>
          {mostrar ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
    </div>
  );

  return (
    <div className="admin-container admin-container--red">
      <div className="admin-red" aria-hidden="true">
        <StreetLinesBackground factorZoom={1.05} colorBase={[184, 186, 190]} colorPulso={[120, 124, 130]} alphaBase={0.45} grosor={1.5} origen={[-90.535, 19.845]} duracionOla={11} />
      </div>
      <div className="admin-login-card">
        {enlace.estado === 'valido' ? (
          <>
            <h1 className="admin-login-title">Nueva contraseña</h1>
            <form className="admin-login-form" onSubmit={enviar} noValidate>
              <p className="admin-login-ayuda admin-login-explica">Elija la contraseña con la que entrará al SESIM (mínimo {MINIMO_CONTRASENA} caracteres).</p>
              {campo('nueva-contrasena', 'Contraseña nueva', password, setPassword)}
              {campo('repite-contrasena', 'Repita la contraseña', repite, setRepite)}
              {error && <p className="admin-login-error" role="alert">{error}</p>}
              <button type="submit" className="admin-login-submit" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Cambiar contraseña'}</button>
              <Link to={RUTAS.acceso} className="admin-login-link">Cancelar y volver a iniciar sesión</Link>
            </form>
          </>
        ) : (
          <>
            <h1 className="admin-login-title">Enlace no válido</h1>
            <div className="admin-login-form">
              <p className="admin-login-error" role="alert">
                {enlace.motivo === 'sin_enlace'
                  ? 'Esta dirección no trae un enlace de recuperación. Abra el enlace del correo que le enviamos o solicite uno nuevo.'
                  : 'Este enlace ya no es válido: venció o ya se usó. Solicite uno nuevo para elegir su contraseña.'}
              </p>
              <Link to={`${RUTAS.acceso}?recuperar=1`} className="admin-login-submit admin-login-submit--enlace">Solicitar un enlace nuevo</Link>
              <Link to={RUTAS.acceso} className="admin-login-link">Volver a iniciar sesión</Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
