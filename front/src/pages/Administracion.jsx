import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams, Navigate } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, User } from 'lucide-react';
import { autenticar, activarSesion, descartarCandidata, solicitarRecuperacion, useSesion, useVerificandoSesion } from '../lib/sesim/sesion';
import { MENSAJE_SOLICITUD_NEUTRO, correoValido } from '../lib/sesim/recuperacion';
import { RUTAS } from '../lib/rutas';
import { MODO_DEMOSTRACION } from '../lib/modo';
import StreetLinesBackground from '../components/plataforma/StreetLinesBackground';
import './Administracion.css';

/*
 * Inicio de sesión REAL: correo y contraseña se validan contra GoTrue
 * (Supabase Auth) y el rol sale de la base (`api.mi_perfil`), no de la
 * contraseña ni de lo que escriba el usuario. Las cuentas las da de alta el
 * Administrador Titular (invitación por enlace); nadie se auto-registra.
 * «¿Olvidaste tu contraseña?» pide a GoTrue el correo de recuperación (misma respuesta exista o no la cuenta);
 * el enlace del correo llega a /restablecer-contrasena.
 *
 * Orden: 1) se validan credenciales y perfil; 2) se muestran las políticas de
 * uso; 3) solo al ACEPTAR se activa la sesión. Cancelar revoca la sesión
 * recién creada. Al entrar se aterriza SIEMPRE en el mapa interno (/admin-visor):
 * no se guarda ni se regresa a la ruta que se pidió antes de iniciar sesión.
 */
const Administracion = () => {
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [candidata, setCandidata] = useState(null);
  const [error, setError] = useState('');

  const [params, setParams] = useSearchParams();
  const [vista, setVista] = useState(() => (params.get('recuperar') ? 'recuperar' : 'acceso')); // acceso | recuperar | enviada
  const [aviso, setAviso] = useState('');

  const navigate = useNavigate();
  const sesion = useSesion();
  const verificando = useVerificandoSesion();

  // Llegada desde /restablecer-contrasena (?restablecida=1: contraseña ya cambiada; ?recuperar=1: pedir un enlace nuevo):
  // se avisa o se abre el formulario una sola vez y se limpia la dirección.
  useEffect(() => {
    if (params.get('restablecida')) setAviso('Su contraseña se cambió correctamente. Inicie sesión con la contraseña nueva.');
    if (params.get('restablecida') || params.get('recuperar')) setParams({}, { replace: true });
  }, [params, setParams]);

  if (verificando) return <p role="status" style={{ padding: 24 }}>Verificando sesión…</p>;
  // Ya hay sesión válida: no se vuelve a mostrar el formulario.
  if (sesion && !candidata) return <Navigate to="/admin-visor" replace />;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setEnviando(true);
    try {
      setCandidata(await autenticar(email, password));
    } catch (err) {
      setError(err.message);
    } finally {
      setEnviando(false);
    }
  };

  const abrirRecuperar = () => { setError(''); setAviso(''); setVista('recuperar'); };
  const volverAlAcceso = () => { setError(''); setVista('acceso'); };

  const enviarRecuperacion = async (e) => {
    e.preventDefault();
    setError('');
    if (!correoValido(email)) return setError('Escriba un correo electrónico válido.');
    setEnviando(true);
    try {
      await solicitarRecuperacion(email);
      setVista('enviada'); // mensaje neutro: no dice si el correo existe
    } catch (err) {
      setError(err.message);
    } finally {
      setEnviando(false);
    }
  };

  const handleAcceptPolicies = () => {
    activarSesion(candidata);
    setCandidata(null);
    setPassword('');
    navigate('/admin-visor', { replace: true }); // siempre el mapa interno; el registro de acceso lo hace AdminMapViewer al montarse
  };

  const handleCancelPolicies = async () => {
    /* La sesión recién creada se revoca: el usuario permanece en el login */
    await descartarCandidata(candidata);
    setCandidata(null);
    setPassword('');
  };

  const showPoliciesModal = !!candidata;

  return (
    <div className="admin-container admin-container--red">
      <div className="admin-red" aria-hidden="true">
        <StreetLinesBackground factorZoom={1.05} colorBase={[184, 186, 190]} colorPulso={[120, 124, 130]} alphaBase={0.45} grosor={1.5} origen={[-90.535, 19.845]} duracionOla={11} />
      </div>
      <div className="admin-login-card">
        {vista === 'recuperar' && (
          <>
            <h1 className="admin-login-title">Recuperar contraseña</h1>
            <form className="admin-login-form" onSubmit={enviarRecuperacion} noValidate>
              <p className="admin-login-ayuda admin-login-explica">Escriba el correo de su cuenta y le enviaremos un enlace para elegir una contraseña nueva.</p>
              <div className="form-group">
                <label htmlFor="correo-recuperacion">Correo electrónico</label>
                <div className="password-input-wrapper">
                  <input
                    type="email"
                    id="correo-recuperacion"
                    className="form-input"
                    placeholder="nombre@campeche.gob.mx"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                  <span className="admin-icono-campo" aria-hidden="true"><User size={18} /></span>
                </div>
              </div>
              {error && <p className="admin-login-error" role="alert">{error}</p>}
              <button type="submit" className="admin-login-submit" disabled={enviando}>{enviando ? 'Enviando…' : 'Enviar enlace'}</button>
              <button type="button" className="admin-login-link" onClick={volverAlAcceso}><ArrowLeft size={14} aria-hidden="true" /> Regresar a iniciar sesión</button>
            </form>
          </>
        )}

        {vista === 'enviada' && (
          <>
            <h1 className="admin-login-title">Revise su correo</h1>
            <div className="admin-login-form">
              <p className="admin-login-exito" role="status">{MENSAJE_SOLICITUD_NEUTRO}</p>
              <button type="button" className="admin-login-submit" onClick={volverAlAcceso}>Regresar a iniciar sesión</button>
              <button type="button" className="admin-login-link" onClick={abrirRecuperar}>Usar otro correo</button>
            </div>
          </>
        )}

        {vista === 'acceso' && (<>
        <h1 className="admin-login-title">Inicio de sesión</h1>
        {aviso && <p className="admin-login-exito" role="status">{aviso}</p>}

        <form className="admin-login-form" onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="email">Correo electrónico</label>
            <div className="password-input-wrapper">
            <input
              type="email"
              id="email"
              className="form-input"
              placeholder="nombre@campeche.gob.mx"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <span className="admin-icono-campo" aria-hidden="true"><User size={18} /></span>
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="password">Contraseña</label>
            <div className="password-input-wrapper">
              <input
                type={showPassword ? 'text' : 'password'}
                id="password"
                className="form-input"
                placeholder="contraseña"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                className="password-toggle-btn"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <button type="button" className="admin-login-link admin-login-olvido" onClick={abrirRecuperar}>¿Olvidaste tu contraseña?</button>

          {error && <p className="admin-login-error" role="alert">{error}</p>}

          <button type="submit" className="admin-login-submit" disabled={enviando}>
            {enviando ? 'Verificando…' : 'Entrar'}
          </button>
          {MODO_DEMOSTRACION && (
            <p className="admin-login-ayuda admin-login-demo">
              Entorno de demostración: los registros se conservan mientras el servidor del portal esté en marcha.
            </p>
          )}
        </form>
        </>)}
      </div>

      {/* Renderizado condicional del modal de politicas */}
      {showPoliciesModal && (
        <div className="modal-overlay">
          <div className="modal-content">
            <h2 className="modal-title">SESIM - Sistema Estatal de Seguimiento a indicadores de Movilidad y Seguridad vial</h2>
            <h3 className="modal-subtitle">Políticas de uso del sitio</h3>
            
            <div className="modal-text">
              <p>
                La información geoespacial y estadística gestionada en este módulo de la plataforma del Gobierno del Estado de Campeche se encuentra en actualización continua por parte de las unidades administrativas competentes. Debido a la naturaleza dinámica del sistema, los datos pueden contener diferencias en relación al tema o característica que representa.
              </p>
              <p>
               Para fines de estandarización, todas las capas espaciales han sido reproyectadas al sistema EPSG 4326. Es responsabilidad estricta del usuario verificar la exactitud, integridad y vigencia de la información antes de realizar cualquier análisis o alteración en el sistema.
              </p>
              <p>
                Si selecciona la opción <strong>Aceptar</strong> ingresará al SESIM. Si selecciona <strong>Cancelar</strong> permanecerá en la página de inicio de sesión.
              </p>
            </div>

            <div className="modal-actions">
              <button className="modal-btn modal-btn-accept" onClick={handleAcceptPolicies}>
                Aceptar
              </button>
              <button className="modal-btn modal-btn-cancel" onClick={handleCancelPolicies}>
                Cancelar
              </button>
            
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Administracion;