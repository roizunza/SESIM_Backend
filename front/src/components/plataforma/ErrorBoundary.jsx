import { Component } from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import './ErrorBoundary.css';

/**
 * Red de seguridad global: si una pantalla lanza un error al dibujarse, la persona ve un aviso claro con dos salidas
 * (Reintentar · Ir al inicio) en vez de una pantalla en blanco. También atrapa los fallos al cargar un módulo diferido
 * (por ejemplo, si se cae la conexión justo al abrir «Seguimiento»). No envía nada a ningún servidor: solo registra el
 * error en la consola del navegador para quien dé soporte.
 */
const FALLO_DE_MODULO = /dynamically imported module|importing a module script failed|loading (css )?chunk|ChunkLoadError/i;

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { fallo: null };
    this.reintentar = this.reintentar.bind(this);
    this.irAlInicio = this.irAlInicio.bind(this);
  }

  static getDerivedStateFromError(fallo) {
    return { fallo };
  }

  componentDidCatch(fallo, info) {
    // eslint-disable-next-line no-console
    console.error('[SESIM] Error al dibujar la pantalla:', fallo, info?.componentStack);
  }

  reintentar() {
    // Si falló la descarga de un módulo diferido (red caída, versión nueva publicada), React recuerda el fallo y volvería
    // a mostrarlo: en ese caso se recarga la página para pedir el módulo otra vez. En cualquier otro error basta con volver a dibujar.
    if (FALLO_DE_MODULO.test(String(this.state.fallo?.message || this.state.fallo))) { window.location.reload(); return; }
    this.setState({ fallo: null });
  }

  irAlInicio() {
    // Recarga completa en la portada: es la salida más segura cuando el estado de la pantalla quedó roto.
    window.location.assign('/');
  }

  render() {
    const { fallo } = this.state;
    if (!fallo) return this.props.children;
    return (
      <div className="error-global" role="alert">
        <div className="error-global__tarjeta">
          <span className="error-global__icono" aria-hidden="true"><AlertTriangle size={30} /></span>
          <h1>Algo salió mal</h1>
          <p>Esta pantalla tuvo un problema y no pudo mostrarse. Puedes volver a intentarlo o regresar al inicio.</p>
          <div className="error-global__acciones">
            <button type="button" className="error-global__btn error-global__btn--principal" onClick={this.reintentar}><RotateCcw size={16} aria-hidden="true" /> Reintentar</button>
            <button type="button" className="error-global__btn" onClick={this.irAlInicio}><Home size={16} aria-hidden="true" /> Ir al inicio</button>
          </div>
          <details className="error-global__detalle">
            <summary>Detalle técnico (para soporte)</summary>
            <code>{String(fallo?.message || fallo)}</code>
          </details>
        </div>
      </div>
    );
  }
}
