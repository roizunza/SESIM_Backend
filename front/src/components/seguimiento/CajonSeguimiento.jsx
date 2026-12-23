import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useCatalogo } from '../../lib/sesim/useCatalogo';
import { prepararCatalogo } from '../../lib/sesim/tablero';
import PanelSeguimiento from './PanelSeguimiento';
import './Seguimiento.css';
import '../perfiles/administradora/VisorCampos.css';
import './SeguimientoVidrio.css';

const TABLAS = ['indicador', 'periodo', 'unidad_territorial', 'eje_tematico', 'fuente_informacion', 'indicador_eje', 'medicion_publica', 'umbral_publico'];

/**
 * Panel «Seguimiento» del mapa (Administrador, Titular y Auditor; el Capturista no lo tiene).
 * Por ahora solo «Por indicador»; el detalle técnico vive en la página «Seguimiento técnico» (/seguimiento/indicadores).
 * Todo sale del servidor (solo lo publicado); aquí no se calcula ningún estado.
 */
export default function CajonSeguimiento({ onCerrar, onColores, onMunicipio, inicial = null }) {
  const { datos, error } = useCatalogo(TABLAS);
  const cat = useMemo(() => (datos ? prepararCatalogo(datos, null) : null), [datos]);
  const [alto, setAlto] = useState('media');
  const raiz = useRef(null);
  useEffect(() => { raiz.current?.focus(); }, []);
  // Escape cierra aunque el foco se haya perdido (al volver de un detalle el botón enfocado desaparece y el foco queda en la página).
  useEffect(() => {
    const alTeclear = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (raiz.current?.contains(e.target) || e.target === document.body) onCerrar?.();
    };
    document.addEventListener('keydown', alTeclear);
    return () => document.removeEventListener('keydown', alTeclear);
  }, [onCerrar]);

  return (
    <aside
      ref={raiz}
      tabIndex={-1}
      className="modal-drawer dc-drawer dc-flotante sg-cajon sv sv-cajon"
      data-alto={alto}
      aria-label="Seguimiento de indicadores"
    >
      {cat ? (
        <PanelSeguimiento cat={cat} onCerrar={onCerrar} onColores={onColores} onMunicipio={onMunicipio} alto={alto} onAlto={setAlto} inicial={inicial} />
      ) : (
        <div className="sv-cuerpo">
          {!error && <p className="sv-nota"><Loader2 size={14} className="spin" aria-hidden="true" /> Leyendo del servidor…</p>}
          {error && <div className="aviso aviso-error" role="alert">No se pudo leer del servidor: {error}</div>}
        </div>
      )}
    </aside>
  );
}
