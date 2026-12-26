import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { useSearchParams } from 'react-router-dom';
import { Layers, Eye } from 'lucide-react';
import { Catalogo } from '../capturista/CapturistaSidebar';
import { geojsonDeCapa } from '../../../lib/sesim/api';
import AdministradorSidebar from './AdministradorSidebar';
import DictamenCapa from './DictamenCapa';
import FichaInstrumento from './FichaInstrumento';
import FichaIndicador from './FichaIndicador';
import CajonSeguimiento from '../../seguimiento/CajonSeguimiento';
import CajonDatos from './CajonDatos';
import InvitacionesPanel from './InvitacionesPanel';
import RechazosPanel from '../comun/RechazosPanel';
import MapaCaptura from '../capturista/MapaCaptura';
import PanelFab from '../comun/PanelFab';
import { pendientesRechazo } from '../../../lib/sesim/catalogoApi';
import { cargarArbolCapas } from '../../../lib/sesim/capas';
import { CONFIG_INICIAL } from '../../../lib/sesim/estiloCapa';
import { usePanelLateral } from '../../../lib/sesim/usePanelLateral';
import { useSesion } from '../../../lib/sesim/sesion';
import RecorridoGeovisor from '../../geovisor/RecorridoGeovisor';
import { entradaPendiente, consumirEntrada } from '../../../lib/sesim/entradaSesion';
import { leerAperturaSeguimiento } from '../../../lib/sesim/seguimientoVista';
import '../capturista/Capturista.css';
import '../comun/Comun.css';
import './AdminPerfil.css';

/**
 * Perfil ADMINISTRADOR y ADMINISTRADOR TITULAR (paleta verde de perfiles-tema.css; mismo diseño que el capturista).
 *  · Dictamina capas: valida, publica o devuelve; aprueba o rechaza actualizaciones de capas vigentes.
 *  · Define la restricción de uso de cada capa (publicar exige «pública»).
 *  · Sigue las devoluciones y sus plazos de 10 días hábiles (lunes a viernes, sin los días inhábiles del calendario).
 *  · «Datos» (migración 265): el Administrador captura las mediciones y las envía; el Titular las valida, las devuelve con nota o las publica de forma provisional.
 *  · Solo el Titular: usuarios e invitaciones.
 * Todo viene del servidor (api.* con RLS); ninguna pantalla guarda datos por su cuenta.
 *
 * La guía (`pasosGuia`) cambia según el perfil: el Administrador y el Titular comparten pantallas pero no acciones.
 */
const pasosGuia = (titular) => [
  { id: 'riel', sel: '.adm-riel', titulo: 'Tu riel de trabajo', texto: 'La columna de íconos siempre está a la vista; pasa el cursor para ver el nombre de cada uno. Arriba, lo que trabajas; abajo, lo general. Las capas las sube el Capturista; la administración sube instrumentos e indicadores y el Titular los dictamina.', items: [
    { marca: '1', texto: 'Por dictaminar: lo que espera dictamen, de lo más urgente a lo menos. El Titular ve instrumentos, indicadores enviados a revisión y capas; el Administrador, las capas, y lo que ya entregó queda «esperando al Titular».' },
    { marca: '2', texto: 'Instrumentos: la administración los sube y envía a revisión; solo el Titular los valida, publica, devuelve y da de baja.' },
    { marca: '3', texto: 'Indicadores: el Administrador los sube y los edita mientras no estén aprobados ni enviados; con todos sus datos los envía a revisión y la ficha queda bloqueada. El Titular solo ve los enviados: los aprueba o los devuelve con un comentario obligatorio (el Administrador ve la nota, corrige y vuelve a enviar). Solo el Titular retira la aprobación, da de baja y reactiva.' },
    { marca: '4', texto: titular
      ? 'Datos: las mediciones de los indicadores aprobados. El Administrador las captura y las envía; tú las revisas: validas, devuelves con nota o publicas.'
      : 'Datos: las mediciones de los indicadores aprobados. Tú las capturas con su anexo y las envías a revisión del Titular.' },
    { marca: '5', texto: 'Devoluciones: todo lo que se devolvió, a quién, el motivo y los 10 días hábiles que le quedan. Lo que devolviste y lo que te devolvieron a ti. Trazabilidad: la vida de una capa, un instrumento o un indicador, de principio a fin. El Titular además administra usuarios e invitaciones.' }] },
  { id: 'mesa', sel: '.adm-mesa', selMovil: '.adm-movil', titulo: 'La mesa de trabajo', texto: 'Al elegir un ícono del riel se despliega aquí su lista. Si pulsas de nuevo el mismo ícono (o el botón de plegar), la mesa se pliega y el mapa queda completo. El detalle de cada elemento se abre en una ventana a la derecha, nunca aquí dentro.' },
  { id: 'capas', sel: '.adm-capas-btn', titulo: 'Capas del mapa', texto: 'Junto al zoom y la simbología (y también desde el riel). Abre el catálogo de capas (Mapa base, Diagnóstico e Indicadores) para encenderlas en el mapa y abrir su ficha. Al dictaminar, la capa se enciende y se centra sola: el mapa siempre queda a la vista.' },
  { id: 'dictaminar', sel: '.adm-grupo, .cap-mesa', titulo: 'Qué espera tu dictamen', texto: 'Se ordena de lo más urgente a lo menos: actualizaciones propuestas a capas vigentes, capas nuevas en revisión y capas validadas que faltan publicar. Toca una para abrir su ficha.' },
  { id: 'ficha', sel: '.cap-mesa', titulo: 'La ficha de cada capa', texto: 'Muestra a qué categoría pertenece (Mapa base, Diagnóstico o Indicadores), en qué estado va y si ya está aprobada, la justificación de quien la envió y el botón «Ver campos y registros»: una ventana que puedes mover, redimensionar y minimizar para no tapar el mapa.' },
  titular
    ? { id: 'datos', sel: '.adm-riel button[aria-label^="Datos"], .adm-riel--franja button[aria-label^="Datos"]', titulo: 'Datos: revisar las mediciones', texto: 'Aquí ves lo que el Administrador envió a revisión, con su anexo a la mano («Abrir el anexo») y lo que declaró por municipio.', items: [
      { marca: '1', texto: 'Validar: das por buena la medición. Publicar: queda publicada de forma provisional; quién publica en definitiva está pendiente de la Secretaría.' },
      { marca: '2', texto: 'Devolver con nota: la nota es obligatoria y abre 10 días hábiles reales (lunes a viernes, sin los días inhábiles del calendario) para que el Administrador corrija y reenvíe.' },
      { marca: '3', texto: 'Si el plazo vence o el Administrador quita la devolución de su lista, ya no puede reenviar: solo tú la reabres («Reabrir el plazo»), con 10 días hábiles nuevos.' },
      { marca: '4', texto: 'Cuatro ojos: lo que tú mismo capturaste no lo dictaminas. Tú además mantienes el calendario de días inhábiles, en «Devoluciones».' }] }
    : { id: 'datos', sel: '.adm-riel button[aria-label^="Datos"], .adm-riel--franja button[aria-label^="Datos"]', titulo: 'Datos: capturar mediciones', texto: 'Eliges el periodo y el indicador, y capturas por municipio (o una sola vez si el indicador es estatal). Lo capturado queda en el servidor: sobrevive a recargar y lo ve el Titular.', items: [
      { marca: '1', texto: 'Para cada municipio dices si el anexo trae el dato (con su valor), si no hay dato (con su motivo) o si ese anexo no lo cubre; «no lo cubre» no crea nada.' },
      { marca: '2', texto: 'Subes un solo anexo por captura: Oficio, Reporte, Documento técnico o Fotografía (el archivo es PDF, JPG o PNG de hasta 10 MB). Un mismo archivo puede respaldar uno, varios o todos los municipios.' },
      { marca: '3', texto: 'Guardas como borrador o envías a revisión. El Titular valida, publica o devuelve con una nota; si te devuelve, corriges y reenvías dentro de 10 días hábiles.' },
      { marca: '4', texto: 'Si el plazo vence o quitas la devolución de tu lista, ya no puedes reenviar: solo el Titular la reabre. Tú no validas ni publicas lo que capturas.' }] },
  { id: 'reglas', sel: '.adm-riel', titulo: 'Reglas que cuida el sistema', texto: 'Cuatro ojos: quien envió o capturó algo no lo valida ni lo publica. Para publicar una capa, su restricción de uso debe ser «pública». Devolver exige un motivo y abre 10 días hábiles (lunes a viernes, sin los días inhábiles del calendario) para quien debe corregir.' },
  { id: 'herramientas', sel: '.mc-grupo', titulo: 'Herramientas y simbología, juntas', texto: 'Capas del mapa, satélite o mapa claro, acercar, alejar, medir y esta guía van en una sola barra con la simbología debajo. Arrástrala desde el asa de la izquierda (o desde «Simbología») para moverla: viajan juntas.' },
  { id: 'modos', sel: '.adm-riel button[aria-label^="Seguimiento"], .adm-riel--franja button[aria-label^="Seguimiento"]', titulo: 'Seguimiento', texto: 'Este botón del riel abre un panel con tres vistas: Resumen (cómo va el catálogo y qué falta para encender el semáforo), Indicadores (cada uno con su estado y por qué) e Indicador (su tarjeta; al elegirlo, el mapa pinta los municipios según su regla). «Abrir ampliado» lo lleva a pantalla completa. Todo viene del servidor y solo cuenta lo publicado.' },
  { id: 'bitacora', sel: '.cap-bitacora', titulo: 'El Historial (bitácora)', texto: 'Todo lo que pasa en capas, instrumentos, catálogos y cuentas, por día, con filtros por tipo, estado y usuario. Se puede exportar a CSV. Solo se agrega, nunca se edita.' },
  { id: 'guia', sel: '.cap-guia-btn', titulo: 'Vuelve cuando quieras', texto: 'Con el botón «?» del riel abres de nuevo esta guía; también se abre sola cada vez que inicias sesión.' },
];

const AdministradorLayout = () => {
  const sesion = useSesion();
  const [panelAbierto, setPanelAbierto, esMovil] = usePanelLateral();
  const [arbol, setArbol] = useState(null);
  const [errorArbol, setErrorArbol] = useState('');
  const [version, setVersion] = useState(0);
  const [activas, setActivas] = useState(() => new Set());
  const [configPorCapa, setConfigPorCapa] = useState({});
  const [dictamen, setDictamen] = useState(null); // id de la capa abierta
  const [ficha, setFicha] = useState(undefined); // undefined = cerrada · null = alta · objeto = indicador abierto
  const [instrumento, setInstrumento] = useState(undefined); // undefined = cerrada · null = alta · objeto = instrumento abierto
  const [versionInd, setVersionInd] = useState(0); // sube cuando una ficha (indicador o instrumento) guardó algo: las listas se releen
  const [datos, setDatos] = useState(false); // «Datos» (backend real, Bloque 3): matriz, captura y revisión
  const [rechazos, setRechazos] = useState(false);
  const [nRechazos, setNRechazos] = useState(0);
  const [invitaciones, setInvitaciones] = useState(false);
  const [mapa, setMapa] = useState(null);
  const [capasAbiertas, setCapasAbiertas] = useState(false);
  const [modo, setModo] = useState('mapa'); // 'mapa' | 'seguimiento'
  const [coloresUnidad, setColoresUnidad] = useState(null);
  const [unidadResaltada, setUnidadResaltada] = useState(null);
  const [params, setParams] = useSearchParams();
  const [aperturaSeg, setAperturaSeg] = useState(null); // indicador/municipio pedidos por un enlace (p. ej. «Ver en el mapa» de la vista Ejecutiva)
  const [guia, setGuia] = useState(entradaPendiente) // se abre en cada inicio de sesión;
  const cerrarGuia = () => { consumirEntrada(); setGuia(false); };

  const contarRechazos = useCallback(() => {
    pendientesRechazo().then((r) => { if (Array.isArray(r)) setNRechazos(r.length); }).catch(() => {});
  }, []);
  useEffect(() => { contarRechazos(); }, [contarRechazos]);

  useEffect(() => {
    let vivo = true;
    cargarArbolCapas({ incluirBorrador: true })
      .then((a) => { if (vivo) { setArbol(a); setErrorArbol(''); } })
      .catch((e) => { if (vivo) setErrorArbol(e.message); });
    return () => { vivo = false; };
  }, [version]);

  const capasTodas = useMemo(() => (arbol ? [...arbol.capasPorId.values()] : []), [arbol]);
  const capasEnMapa = useMemo(() => [...activas].map((id) => arbol?.capasPorId.get(id)).filter(Boolean), [activas, arbol]);
  const configDe = useCallback((id) => configPorCapa[id] ?? CONFIG_INICIAL, [configPorCapa]);
  const capaAbierta = dictamen ? arbol?.capasPorId.get(dictamen) ?? null : null;

  const alternarCapa = (id) => setActivas((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const alternarSimbologia = (id) => setConfigPorCapa((p) => ({ ...p, [id]: { ...configDe(id), simbologia: !configDe(id).simbologia } }));
  const alternarCategoria = (idCat, visible) => setConfigPorCapa((p) => {
    const n = { ...p };
    capasEnMapa.forEach((c) => { if (c.categoria === idCat) n[c.id] = { ...(p[c.id] ?? CONFIG_INICIAL), simbologia: visible }; });
    return n;
  });
  const cerrar = () => { if (esMovil) setPanelAbierto(false); };
  // K3: por debajo de 1600 px, al abrir un modal (ficha o dictamen) la mesa se pliega sola y se restaura al cerrarlo.
  const hayModal = Boolean(dictamen) || ficha !== undefined || instrumento !== undefined || datos;
  const plegadaPorModal = useRef(false);
  useEffect(() => {
    if (esMovil) return;
    // «Datos» es la ventana más ancha: pliega la mesa a cualquier ancho para no tapar el mapa; los demás modales, solo por debajo de 1600 px.
    if (hayModal && (datos || window.innerWidth < 1600) && panelAbierto) { plegadaPorModal.current = true; setPanelAbierto(false); }
    else if (!hayModal && plegadaPorModal.current) { plegadaPorModal.current = false; setPanelAbierto(true); }
  }, [hayModal, datos]); // eslint-disable-line react-hooks/exhaustive-deps

  // Al abrir una capa para dictaminar se enciende en el mapa y se centra, dejando libres el panel y la ficha.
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
  const abrirDictamen = (id) => { setDatos(false); setModo('mapa'); setFicha(undefined); setInstrumento(undefined); setDictamen(id); setCapasAbiertas(false); cerrar(); verEnMapa(id); };
  const abrirFicha = (ind) => { setDatos(false); setDictamen(null); setInstrumento(undefined); setCapasAbiertas(false); setFicha(ind); cerrar(); };
  const abrirInstrumento = (inst) => { setDatos(false); setDictamen(null); setFicha(undefined); setCapasAbiertas(false); setInstrumento(inst); cerrar(); };
  const cambiarModo = (m) => { setModo(m); if (m !== 'mapa') { setDatos(false); setDictamen(null); setCapasAbiertas(false); cerrar(); } };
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
  const nPendientes = useMemo(() => capasTodas.filter((c) => c.metadatos_extra?.actualizacion_pendiente?.estado === 'pendiente' || c.estatus === 'revision' || c.estatus === 'vigente_admin').length, [capasTodas]);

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
            <Catalogo arbol={arbol} activas={activas} onAlternarCapa={alternarCapa} onActualizarCapa={abrirDictamen}
              AccionIcono={Eye} accionTitulo={(id) => `Abrir la ficha y el dictamen de ${id}`} ayudaAccion="pulsa el ojo para abrir su ficha y dictaminarla" />
          </div>
        )}
        onGuia={() => setGuia(true)}
        rotuloGuia="la guía de la administración"
        textoVacio="Aquí aparecerán los colores de lo que veas en el mapa. Enciende una capa con el botón de capas de esta barra o ábrela desde «Dictaminar» y pulsa «Ver la capa en el mapa»."
      />

      <PanelFab abierto={panelAbierto} esMovil={esMovil} onAbrir={() => setPanelAbierto(true)} onCerrar={() => setPanelAbierto(false)} etiqueta="Mi panel" />

      <div className="floating-sidebar-wrapper">
        <AdministradorSidebar
          abierto={panelAbierto}
          setAbierto={setPanelAbierto}
          esMovil={esMovil}
          sesion={sesion}
          arbol={arbol}
          capasTodas={capasTodas}
          activas={activas}
          onAlternarCapa={alternarCapa}
          nRechazos={nRechazos}
          onDictaminar={abrirDictamen}
          onAbrirCapas={() => { setCapasAbiertas((v) => !v); cerrar(); }}
          capasAbiertas={capasAbiertas}
          seguimientoAbierto={modo === 'seguimiento'}
          onSeguimiento={() => cambiarModo(modo === 'seguimiento' ? 'mapa' : 'seguimiento')}
          datosAbierto={datos}
          onDatos={() => { if (datos) { setDatos(false); return; } setDictamen(null); setFicha(undefined); setInstrumento(undefined); setCapasAbiertas(false); setModo('mapa'); setDatos(true); cerrar(); }}
          onAbrirIndicador={abrirFicha}
          onAbrirInstrumento={abrirInstrumento}
          versionInd={versionInd}
          onRechazos={() => { setRechazos(true); cerrar(); }}
          onInvitaciones={() => { setInvitaciones(true); cerrar(); }}
          onGuia={() => setGuia(true)}
        />
      </div>

      {capaAbierta && (
        <DictamenCapa
          key={capaAbierta.id + capaAbierta.estatus}
          capa={capaAbierta}
          onClose={() => setDictamen(null)}
          onHecho={() => { setVersion((v) => v + 1); contarRechazos(); }}
          onVerEnMapa={verEnMapa}
        />
      )}

      {ficha !== undefined && (
        <FichaIndicador
          key={ficha?.id ?? 'nuevo'}
          ind={ficha}
          titular={sesion?.perfil === 'administrador_titular'}
          onClose={() => setFicha(undefined)}
          onCambio={() => setVersionInd((v) => v + 1)}
          onVerCapa={(id) => { setModo('mapa'); setCapasAbiertas(false); verEnMapa(id); }}
        />
      )}

      {instrumento !== undefined && (
        <FichaInstrumento
          key={instrumento?.id ?? 'nuevo'}
          inst={instrumento}
          titular={sesion?.perfil === 'administrador_titular'}
          onClose={() => setInstrumento(undefined)}
          onCambio={() => setVersionInd((v) => v + 1)}
        />
      )}

      {datos && <CajonDatos titular={sesion?.perfil === 'administrador_titular'} onClose={() => setDatos(false)} />}

      {modo === 'seguimiento' && <CajonSeguimiento inicial={aperturaSeg} capas={capasTodas} pendientes={nPendientes} onCerrar={() => cambiarModo('mapa')} onColores={setColoresUnidad} onMunicipio={setUnidadResaltada} />}

      {rechazos && <RechazosPanel sesion={sesion} onClose={() => { setRechazos(false); contarRechazos(); }} onCambio={setNRechazos} />}
      {invitaciones && sesion?.perfil === 'administrador_titular' && <InvitacionesPanel sesion={sesion} onClose={() => setInvitaciones(false)} />}

      <RecorridoGeovisor
        abierto={guia}
        onCerrar={cerrarGuia}
        pasos={pasosGuia(sesion?.perfil === 'administrador_titular')}
        titulo={sesion?.perfil === 'administrador_titular' ? 'Guía del Administrador Titular' : 'Guía del administrador'}
        etiqueta="Guía de la administración"
        encabezado="Dictamina, publica y mantén el catálogo"
        intro="Te mostramos cómo dictaminar capas, qué puedes dar de alta, cómo se capturan y revisan las mediciones, las reglas que cuida el sistema y dónde queda todo registrado, en {total} pasos."
        recordatorio={<>Siempre podrás volver con el botón <b>?</b> de tu panel o del mapa.</>}
      />

      {errorArbol && <div className="aviso aviso-error cap-aviso-flotante">No se pudo cargar el catálogo: {errorArbol}</div>}
    </div>
  );
};

export default AdministradorLayout;
