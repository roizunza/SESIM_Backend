import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Layers, Eye } from 'lucide-react';
import { Catalogo } from '../capturista/CapturistaSidebar';
import { geojsonDeCapa } from '../../../lib/sesim/api';
import AuditorSidebar from './AuditorSidebar';
import DictamenCapa from '../administradora/DictamenCapa';
import CajonSeguimiento from '../../seguimiento/CajonSeguimiento';
import CajonReportes from './CajonReportes';
import MapaCaptura from '../capturista/MapaCaptura';
import PanelFab from '../comun/PanelFab';
import { cargarArbolCapas } from '../../../lib/sesim/capas';
import { CONFIG_INICIAL } from '../../../lib/sesim/estiloCapa';
import { usePanelLateral } from '../../../lib/sesim/usePanelLateral';
import { useSesion } from '../../../lib/sesim/sesion';
import RecorridoGeovisor from '../../geovisor/RecorridoGeovisor';
import { entradaPendiente, consumirEntrada } from '../../../lib/sesim/entradaSesion';
import { leerAperturaSeguimiento } from '../../../lib/sesim/seguimientoVista';
import '../capturista/Capturista.css';
import '../comun/Comun.css';
import '../administradora/AdminPerfil.css';

/**
 * Perfil AUDITOR (paleta gris de perfiles-tema.css; mismo diseño que el capturista y la administración).
 * Solo observa: no sube, no dictamina, no aprueba ni da de baja nada, y no registra hallazgos a mano.
 *  · Mapa con todas las capas (también las que aún no son públicas), con la misma barra de herramientas y simbología.
 *  · Seguimiento (resumen, indicadores y semáforo) con los datos publicados.
 *  · Ficha de cada capa en consulta; devoluciones y plazos en consulta; bitácora completa.
 * Todo viene del servidor (api.* con RLS); nada se guarda en el navegador.
 */
const PASOS_GUIA = [
  { id: 'rol', sel: '.cap-pestanas', titulo: 'Tú observas, no decides', texto: 'Ves lo mismo que la administración, pero sin botones para aprobar, devolver, publicar ni dar de baja. Tu valor es que todo quede a la vista y registrado.', items: [
    { marca: '1', texto: 'Capas, Instrumentos e Indicadores en una sola lista cada una. Busca por nombre y filtra por «Estado»: Borrador, En revisión, Validada o Publicada.' },
    { marca: '2', texto: 'Las mediciones las captura el Administrador y las revisa el Titular; tú no las capturas ni las dictaminas. Las ves ya publicadas en Seguimiento y las devoluciones de mediciones en el reporte R4.' }] },
  { id: 'accesos', sel: '.adm-accesos', titulo: 'Trazabilidad', texto: 'La vida de una capa, un instrumento o un indicador, de principio a fin: quién lo subió, quién lo revisó, qué se devolvió y a qué está vinculado. Los eventos de devolución de capas e instrumentos están en la Bitácora, con el filtro «Devoluciones»; las devoluciones con sus plazos, en el reporte R4.' },
  { id: 'reportes', sel: '.adm-acceso--reportes', titulo: 'Reportes', texto: 'Cinco reportes, en PDF, XLSX o CSV. Cada archivo lleva cabecera y una huella SHA-256 para comprobar que no se alteró.', items: [
    { marca: 'R1', texto: 'Bitácora de auditoría, con filtros.' },
    { marca: 'R2', texto: 'Expediente de trazabilidad de un elemento (se pide desde Trazabilidad).' },
    { marca: 'R3', texto: 'Corte del catálogo: capas, instrumentos e indicadores tal como están al generarlo.' },
    { marca: 'R4', texto: 'Devoluciones y plazos de capas, instrumentos, indicadores y mediciones: motivo, a quién, fecha límite (10 días hábiles reales), días restantes y estado; las vencidas se calculan al consultar y no se modifica nada.' },
    { marca: 'R5', texto: 'Estado del seguimiento: la vista Ejecutiva de lo publicado, con su semáforo, tal como está en el momento de descargar el archivo.' }] },
  { id: 'abrir-panel', sel: '.cap-toggle', selMovil: '.panel-fab', titulo: 'Abre o pliega tu panel', texto: 'Muestra el panel completo o lo deja como barra de íconos para tener más mapa.' },
  { id: 'capas', sel: '.adm-capas-btn', titulo: 'Capas del mapa', texto: 'Junto al zoom y la simbología. Abre el catálogo para encender capas y abrir su ficha. Al abrir una capa se enciende y se centra sola.' },
  { id: 'herramientas', sel: '.mc-grupo', titulo: 'Herramientas y simbología, juntas', texto: 'Capas, satélite o mapa claro, acercar, alejar, medir y esta guía van en una sola barra con la simbología debajo. Arrástrala desde el asa de la izquierda: viajan juntas.' },
  { id: 'modos', sel: '.cap-barra button[aria-label^="Seguimiento"], .adm-acceso--seguimiento', titulo: 'Seguimiento', texto: 'Este botón abre un panel con el resumen del catálogo, la lista de indicadores con su estado y la tarjeta de cada uno; al elegir un indicador, el mapa pinta los municipios según su regla. «Abrir ampliado» lo lleva a pantalla completa. Solo cuenta lo publicado.' },
  { id: 'bitacora', sel: '.cap-bitacora', titulo: 'La bitácora completa', texto: 'Capas, instrumentos, catálogos, cuentas e invitaciones, por día, con filtros por tipo, estado y usuario. Puedes exportarla con filtros por fechas en PDF, XLSX o CSV. Solo se agrega, nunca se edita.' },
  { id: 'guia', sel: '.cap-guia-btn', titulo: 'Vuelve cuando quieras', texto: 'Con el botón «?» abres de nuevo esta guía.' },
];

const AuditorLayout = () => {
  const sesion = useSesion();
  const navigate = useNavigate();
  const [panelAbierto, setPanelAbierto, esMovil] = usePanelLateral();
  const [arbol, setArbol] = useState(null);
  const [errorArbol, setErrorArbol] = useState('');
  const [activas, setActivas] = useState(() => new Set());
  const [configPorCapa, setConfigPorCapa] = useState({});
  const [ficha, setFicha] = useState(null);
  const [mapa, setMapa] = useState(null);
  const [capasAbiertas, setCapasAbiertas] = useState(false);
  const [modo, setModo] = useState('mapa');
  const [coloresUnidad, setColoresUnidad] = useState(null);
  const [unidadResaltada, setUnidadResaltada] = useState(null);
  const [params, setParams] = useSearchParams();
  const [aperturaSeg, setAperturaSeg] = useState(null); // indicador/municipio pedidos por un enlace (p. ej. «Ver en el mapa» de la vista Ejecutiva)
  const [guia, setGuia] = useState(entradaPendiente) // se abre en cada inicio de sesión;
  const cerrarGuia = () => { consumirEntrada(); setGuia(false); };

  useEffect(() => {
    let vivo = true;
    cargarArbolCapas({ incluirBorrador: true })
      .then((a) => { if (vivo) { setArbol(a); setErrorArbol(''); } })
      .catch((e) => { if (vivo) setErrorArbol(e.message); });
    return () => { vivo = false; };
  }, []);

  const capasTodas = useMemo(() => (arbol ? [...arbol.capasPorId.values()] : []), [arbol]);
  const capasEnMapa = useMemo(() => [...activas].map((id) => arbol?.capasPorId.get(id)).filter(Boolean), [activas, arbol]);
  const configDe = useCallback((id) => configPorCapa[id] ?? CONFIG_INICIAL, [configPorCapa]);
  const capaAbierta = ficha ? arbol?.capasPorId.get(ficha) ?? null : null;

  const alternarCapa = (id) => setActivas((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const alternarSimbologia = (id) => setConfigPorCapa((p) => ({ ...p, [id]: { ...configDe(id), simbologia: !configDe(id).simbologia } }));
  const alternarCategoria = (idCat, visible) => setConfigPorCapa((p) => {
    const n = { ...p };
    capasEnMapa.forEach((c) => { if (c.categoria === idCat) n[c.id] = { ...(p[c.id] ?? CONFIG_INICIAL), simbologia: visible }; });
    return n;
  });
  const cerrar = () => { if (esMovil) setPanelAbierto(false); };

  const verEnMapa = useCallback(async (id) => {
    setActivas((s) => new Set([...s, id]));
    const capa = arbol?.capasPorId.get(id);
    if (!capa || !mapa) return;
    try {
      const gj = await geojsonDeCapa(capa);
      const b = L.geoJSON(gj).getBounds();
      if (b.isValid()) mapa.flyToBounds(b, { paddingTopLeft: [esMovil ? 20 : (panelAbierto ? 480 : 110), 90], paddingBottomRight: [esMovil ? 20 : 520, 70], duration: 1, maxZoom: 14 });
    } catch { /* capa sin geometría cargada todavía: solo se enciende */ }
  }, [arbol, mapa, esMovil, panelAbierto]);
  const abrirFicha = (id) => { setModo('mapa'); setFicha(id); setCapasAbiertas(false); cerrar(); verEnMapa(id); };
  const cambiarModo = (m) => { setModo(m); if (m !== 'mapa') { setFicha(null); setCapasAbiertas(false); cerrar(); } };
  // Enlace «Ver en el mapa»: abre el cajón Seguimiento en el indicador pedido y limpia la dirección para que no se repita al recargar.
  useEffect(() => {
    const ap = leerAperturaSeguimiento(params);
    if (!params.has('seguimiento')) return;
    if (ap) { setAperturaSeg(ap); cambiarModo('seguimiento'); }
    const n = new URLSearchParams(params); n.delete('seguimiento'); n.delete('municipio');
    setParams(n, { replace: true });
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps
  const modoPrevio = useRef(modo);
  useEffect(() => { if (modoPrevio.current === 'seguimiento' && modo !== 'seguimiento') setAperturaSeg(null); modoPrevio.current = modo; }, [modo]);
  const nFlujo = useMemo(() => capasTodas.filter((c) => c.metadatos_extra?.actualizacion_pendiente?.estado === 'pendiente' || c.estatus === 'revision' || c.estatus === 'vigente_admin').length, [capasTodas]);

  return (
    <div className={`dashboard-fullscreen-container cap-contenedor adm-contenedor${!esMovil && !panelAbierto ? ' cap-contenedor--riel' : ''}${modo === 'seguimiento' ? ' adm-contenedor--seguimiento' : ''}`}>
      <MapaCaptura
        capas={capasEnMapa}
        capasDibujo={capasEnMapa}
        configDe={configDe}
        onAlternarCapa={alternarSimbologia}
        onAlternarCategoria={alternarCategoria}
        panelAbierto={panelAbierto && !esMovil}
        onMapa={setMapa}
        agrupar
        coloresUnidad={coloresUnidad}
        resaltarUnidad={unidadResaltada}
        extraHerramientas={(
          <button type="button" className="adm-capas-btn" aria-expanded={capasAbiertas} onClick={() => setCapasAbiertas((v) => !v)} title="Capas del mapa" aria-label="Capas del mapa">
            <Layers size={18} aria-hidden="true" />{activas.size > 0 && <span className="adm-n">{activas.size}</span>}
          </button>
        )}
        panelCapas={capasAbiertas && (
          <div className="cap-barra adm-capas-card" role="dialog" aria-label="Capas del mapa">
            <Catalogo arbol={arbol} activas={activas} onAlternarCapa={alternarCapa} onActualizarCapa={abrirFicha}
              AccionIcono={Eye} accionTitulo={(id) => `Abrir la ficha de ${id} (consulta)`} ayudaAccion="pulsa el ojo para abrir su ficha en consulta" />
          </div>
        )}
        onGuia={() => setGuia(true)}
        rotuloGuia="la guía de auditoría"
        textoVacio="Aquí aparecerán los colores de lo que veas en el mapa. Enciende una capa con el botón de capas de esta barra o ábrela desde el panel."
      />

      <PanelFab abierto={panelAbierto} esMovil={esMovil} onAbrir={() => setPanelAbierto(true)} onCerrar={() => setPanelAbierto(false)} etiqueta="Mi panel" />

      <div className="floating-sidebar-wrapper">
        <AuditorSidebar
          abierto={panelAbierto}
          setAbierto={setPanelAbierto}
          esMovil={esMovil}
          sesion={sesion}
          capasTodas={capasTodas}
          onVerCapa={abrirFicha}
          onAbrirCapas={() => { setCapasAbiertas(true); cerrar(); }}
          seguimientoAbierto={modo === 'seguimiento'}
          onSeguimiento={() => cambiarModo(modo === 'seguimiento' ? 'mapa' : 'seguimiento')}
          reportesAbierto={modo === 'reportes'}
          onReportes={() => cambiarModo(modo === 'reportes' ? 'mapa' : 'reportes')}
          onGuia={() => setGuia(true)}
        />
      </div>

      {capaAbierta && <DictamenCapa key={capaAbierta.id + capaAbierta.estatus} capa={capaAbierta} soloLectura onClose={() => setFicha(null)} onVerEnMapa={verEnMapa} />}

      {modo === 'seguimiento' && <CajonSeguimiento inicial={aperturaSeg} capas={capasTodas} pendientes={nFlujo} soloLectura onCerrar={() => cambiarModo('mapa')} onColores={setColoresUnidad} onMunicipio={setUnidadResaltada} />}

      {modo === 'reportes' && <CajonReportes sesion={sesion} onCerrar={() => cambiarModo('mapa')} onTrazabilidad={() => navigate('/trazabilidad')} />}

      <RecorridoGeovisor
        abierto={guia}
        onCerrar={cerrarGuia}
        pasos={PASOS_GUIA}
        titulo="Guía del Auditor"
        etiqueta="Guía de auditoría"
        encabezado="Observa todo, sin modificar nada"
        intro="Te mostramos qué puedes consultar, los cinco reportes que puedes descargar y dónde queda registrado todo lo que hace el equipo, en {total} pasos."
        recordatorio={<>Siempre podrás volver con el botón <b>?</b> de tu panel o del mapa.</>}
      />

      {errorArbol && <div className="aviso aviso-error cap-aviso-flotante">No se pudo cargar el catálogo: {errorArbol}</div>}
    </div>
  );
};

export default AuditorLayout;
