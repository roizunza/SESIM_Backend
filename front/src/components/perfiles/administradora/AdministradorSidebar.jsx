import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  History, LogOut, PanelLeftClose, ShieldCheck, Library, ClipboardCheck, RefreshCw, Hourglass, BadgeCheck,
  CornerUpLeft, KeyRound, ArrowRight, CircleHelp, FileText, ChartColumn, Hourglass as Reloj, LayoutDashboard, Table2, Route,
} from 'lucide-react';
import { cerrarSesion } from '../../../lib/sesim/sesion';
import { backend } from '../../../lib/sesim/supabase';
import { leerIndicadores } from '../../../lib/sesim/indicadoresEnvio';
import { Fila } from '../capturista/CapturistaSidebar';
import '../capturista/Capturista.css';
import PanelInstrumentos from './PanelInstrumentos';
import PanelIndicadores from './PanelIndicadores';
import { repartirBandeja } from './reglasMesa';
import './AdminPerfil.css';
import './AdminRiel.css';

/**
 * Panel del Administrador y del Administrador Titular (mismo diseño que el del capturista, en la paleta verde).
 * Bloque 2: RIEL siempre visible (solo íconos con su nombre al pasar) + MESA DE TRABAJO que se despliega al lado con el objeto elegido.
 *  · Arriba (trabajo): Por dictaminar · Capas del mapa · Instrumentos · Indicadores · Usuarios (solo el Titular).
 *      «Por dictaminar» es la bandeja de hoy (capas, y para el Titular instrumentos e indicadores); en el Bloque 3 pasa a ser «Pendientes».
 *      Instrumentos e Indicadores abren su lista en la mesa; Capas abre el catálogo del mapa; Usuarios abre su ventana.
 *  · Abajo (transversal): Devoluciones · Trazabilidad · Historial · Guía · Salir.
 *  · Un clic en la entrada que ya está abierta pliega la mesa (queda solo el riel y el mapa completo).
 *  · El detalle (la ficha del indicador, el dictamen de una capa) nunca se abre aquí: es el modal de la derecha, montado por el layout.
 *  · Celular: el panel es un cajón con las entradas en una franja arriba y la mesa debajo.
 * Todo sale del servidor; el panel no guarda nada por su cuenta.
 */
const GRUPOS = [
  { id: 'propuestas', titulo: 'Actualizaciones propuestas', Icono: RefreshCw, nota: 'Una capa vigente con un archivo nuevo esperando tu aprobación. La capa actual sigue publicada.' },
  { id: 'revision', titulo: 'Capas en revisión', Icono: Hourglass, nota: 'Capas nuevas enviadas por el capturista: valídalas o devuélvelas con el motivo.' },
  { id: 'validadas', titulo: 'Validadas, falta publicar', Icono: BadgeCheck, nota: 'Ya son de uso interno. Para publicarlas su restricción de uso debe ser «pública».' },
];

export function clasificarPendientes(capas) {
  const g = { propuestas: [], revision: [], validadas: [] };
  capas.forEach((c) => {
    if (c.metadatos_extra?.actualizacion_pendiente?.estado === 'pendiente') g.propuestas.push(c);
    else if (c.estatus === 'revision') g.revision.push(c);
    else if (c.estatus === 'vigente_admin') g.validadas.push(c);
  });
  return g;
}

export default function AdministradorSidebar({
  abierto, setAbierto, esMovil, sesion, catalogo, arbol, activas, onAlternarCapa, capasTodas = [],
  nRechazos = 0, onDictaminar, onRechazos, onInvitaciones, onGuia, onAbrirCapas, capasAbiertas = false, seguimientoAbierto = false, onSeguimiento, datosAbierto = false, onDatos, onAbrirIndicador, onAbrirInstrumento, versionInd = 0,
}) {
  const navigate = useNavigate();
  const titular = sesion?.perfil === 'administrador_titular';
  const [pestana, setPestana] = useState('dictaminar'); // objeto que muestra la mesa: 'dictaminar' | 'instrumentos' | 'indicadores'
  const pendientes = useMemo(() => clasificarPendientes(capasTodas), [capasTodas]);
  const [items, setItems] = useState({ instrumentos: [], indicadores: [] });
  const [falloInd, setFalloInd] = useState('');
  const recargar = useCallback(() => {
    // Los indicadores traen su envío a revisión y su última devolución (api.indicador_envio y api.dictamen). Si no se pueden leer,
    // no se supone «no enviado»: se avisa en la bandeja.
    Promise.all([
      backend.leer('instrumento_origen', { query: 'select=*&order=id' }).catch(() => []),
      leerIndicadores().then((r) => { setFalloInd(''); return r; }).catch((e) => { setFalloInd(e.message || 'No se pudieron leer los indicadores.'); return []; }),
    ]).then(([instrumentos, indicadores]) => setItems({ instrumentos, indicadores }));
  }, []);
  useEffect(() => { recargar(); }, [recargar, versionInd]);
  // Bloque 3: lo que exige la acción de este perfil cuenta en la insignia; lo demás va plegado en «En curso».
  const bandeja = useMemo(() => repartirBandeja(items.instrumentos, items.indicadores, titular), [items, titular]);
  const { enRevision: instRev, validados: instVal, indicadores: indPend } = bandeja.exige;
  const nCapas = pendientes.propuestas.length + pendientes.revision.length + pendientes.validadas.length;
  const nPend = nCapas + instRev.length + instVal.length + indPend.length;
  const nEnCurso = Object.values(bandeja.enCurso).reduce((n, l) => n + l.length, 0);
  const abrirElemento = (tipo, obj) => {
    // Las fichas (indicador, instrumento) viven en el contenedor del perfil: se abren a la derecha, no dentro de la barra.
    if (tipo === 'indicador') { onAbrirIndicador?.(obj); return; }
    onAbrirInstrumento?.(obj);
  };
  const salir = () => { cerrarSesion(); navigate('/'); };
  // Elegir una entrada del riel: abre la mesa con ese objeto; si ya estaba abierta, en escritorio la pliega.
  const elegirMesa = (id) => {
    if (!esMovil && abierto && pestana === id) { setAbierto(false); return; }
    setPestana(id); setAbierto(true);
  };
  if (esMovil && !abierto) return null;

  const MESAS = { dictaminar: { titulo: 'Por dictaminar', Icono: ClipboardCheck }, instrumentos: { titulo: 'Instrumentos', Icono: FileText }, indicadores: { titulo: 'Indicadores', Icono: ChartColumn } };
  const mesaActiva = abierto ? pestana : null;
  const botones = (
    <>
      <nav className="adm-riel__grupo" aria-label="Trabajo">
        <BotonRiel Icono={ClipboardCheck} rotulo="Por dictaminar" n={nPend} activo={mesaActiva === 'dictaminar'} onClick={() => elegirMesa('dictaminar')} />
        <BotonRiel Icono={Library} rotulo="Capas del mapa" activo={capasAbiertas} onClick={onAbrirCapas} />
        <BotonRiel Icono={FileText} rotulo="Instrumentos" activo={mesaActiva === 'instrumentos'} onClick={() => elegirMesa('instrumentos')} />
        <BotonRiel Icono={ChartColumn} rotulo="Indicadores" activo={mesaActiva === 'indicadores'} onClick={() => elegirMesa('indicadores')} />
        {onSeguimiento && <BotonRiel Icono={LayoutDashboard} rotulo="Seguimiento" activo={seguimientoAbierto} onClick={onSeguimiento} />}
        {onDatos && <BotonRiel Icono={Table2} rotulo="Datos (simulación)" activo={datosAbierto} onClick={onDatos} />}
        {titular && <BotonRiel Icono={KeyRound} rotulo="Usuarios e invitaciones" onClick={onInvitaciones} />}
      </nav>
      <span className="cap-riel__sep" />
      <nav className="adm-riel__grupo" aria-label="General">
        <BotonRiel Icono={CornerUpLeft} rotulo="Devoluciones" n={nRechazos} onClick={onRechazos} />
        <BotonRiel Icono={Route} rotulo="Trazabilidad" onClick={() => navigate('/trazabilidad')} />
        <BotonRiel Icono={History} rotulo="Historial (bitácora)" extra="cap-bitacora" onClick={() => navigate('/bitacora')} />
        {onGuia && <BotonRiel Icono={CircleHelp} rotulo="Guía" extra="cap-guia-btn" onClick={onGuia} />}
        <BotonRiel Icono={LogOut} rotulo="Cerrar sesión" onClick={salir} />
      </nav>
    </>
  );

  const Mesa = MESAS[pestana];
  const contenido = (
    <>
      {pestana === 'instrumentos' && <PanelInstrumentos titular={titular} onCambio={recargar} onAbrir={onAbrirInstrumento} recarga={versionInd} />}
      {pestana === 'indicadores' && <PanelIndicadores titular={titular} onCambio={recargar} onAbrir={onAbrirIndicador} recarga={versionInd} />}
      {pestana === 'dictaminar' && (
        <div className="cap-mesa">
          <p className="cap-ayuda">{titular ? 'Solo lo que exige tu decisión, de lo más urgente a lo menos: instrumentos, indicadores que el Administrador envió a revisión y capas.' : 'Las capas que esperan tu dictamen. Instrumentos e indicadores los dictamina el Titular.'} Nada se aprueba solo: cada paso queda en la bitácora con tu nombre.</p>
          {nPend === 0 && <p className="cap-vacio">No hay nada que exija tu dictamen. Cuando el equipo envíe una capa o un instrumento, o un indicador se envíe a revisión, aparecerá aquí.</p>}
          {falloInd && <p className="cap-vacio" role="alert">No se pudieron leer los indicadores enviados a revisión: {falloInd}</p>}
          {titular && instRev.length > 0 && (
            <section className="adm-grupo" aria-label="Instrumentos en revisión">
              <h3 className="adm-grupo__tit">Instrumentos en revisión <span>{instRev.length}</span></h3>
              <p className="adm-grupo__nota">Los subió la administración: valídalos o devuélvelos con el motivo.</p>
              {instRev.map((i) => <Fila key={i.id} Icono={Reloj} tipo="Instrumento" titulo={i.clave || i.id} detalle={i.nombre} estado="En revisión" onClick={() => abrirElemento('instrumento', i)} />)}
            </section>
          )}
          {titular && instVal.length > 0 && (
            <section className="adm-grupo" aria-label="Instrumentos validados">
              <h3 className="adm-grupo__tit">Instrumentos validados, falta publicar <span>{instVal.length}</span></h3>
              <p className="adm-grupo__nota">Ya son de uso interno. Publícalos para que se vean en el sistema.</p>
              {instVal.map((i) => <Fila key={i.id} Icono={BadgeCheck} tipo="Instrumento" titulo={i.clave || i.id} detalle={i.nombre} estado="Validado" onClick={() => abrirElemento('instrumento', i)} />)}
            </section>
          )}
          {titular && indPend.length > 0 && (
            <section className="adm-grupo" aria-label="Indicadores por aprobar">
              <h3 className="adm-grupo__tit">Indicadores por aprobar <span>{indPend.length}</span></h3>
              <p className="adm-grupo__nota">El Administrador los envió a revisión: apruébalos (se habilitan para medirse y mostrarse) o devuélvelos con el motivo.</p>
              {indPend.map((i) => <Fila key={i.id} Icono={ChartColumn} tipo="Indicador" titulo={i.id} detalle={i.nombre} estado="Enviado a revisión" onClick={() => abrirElemento('indicador', i)} />)}
            </section>
          )}
          {GRUPOS.map(({ id, titulo, Icono, nota }) => pendientes[id].length > 0 && (
            <section key={id} className="adm-grupo" aria-label={titulo}>
              <h3 className="adm-grupo__tit">{titulo} <span>{pendientes[id].length}</span></h3>
              <p className="adm-grupo__nota">{nota}</p>
              {pendientes[id].map((c) => (
                <Fila key={c.id} Icono={Icono} tipo="Capa" titulo={c.id} detalle={c.titulo}
                  estado={id === 'propuestas' ? 'Propuesta pendiente' : id === 'revision' ? 'En revisión' : 'Validada'} onClick={() => onDictaminar(c.id)} />
              ))}
            </section>
          ))}
          {nEnCurso > 0 && (
            <details className="adm-encurso">
              <summary>En curso <small>(no exige tu acción)</small></summary>
              {titular ? (
                <>
                  {bandeja.enCurso.indicadores.length > 0 && <p className="adm-grupo__nota"><strong>{bandeja.enCurso.indicadores.length}</strong> indicadores sin aprobar aún no se envían a revisión (por completar o devueltos): están en manos del Administrador.</p>}
                  {bandeja.enCurso.borradores.length > 0 && <p className="adm-grupo__nota"><strong>{bandeja.enCurso.borradores.length}</strong> instrumentos en borrador: los prepara el Administrador.</p>}
                </>
              ) : (
                <>
                  <p className="adm-grupo__nota">Lo que ya entregaste y espera al Administrador Titular. Lo ves, pero no lo resuelves.</p>
                  {bandeja.enCurso.enRevision.map((i) => <Fila key={i.id} Icono={Reloj} tipo="Instrumento" titulo={i.clave || i.id} detalle={i.nombre} estado="En revisión del Titular" onClick={() => abrirElemento('instrumento', i)} />)}
                  {bandeja.enCurso.validados.map((i) => <Fila key={i.id} Icono={Reloj} tipo="Instrumento" titulo={i.clave || i.id} detalle={i.nombre} estado="Validado, falta publicar" onClick={() => abrirElemento('instrumento', i)} />)}
                  {bandeja.enCurso.indicadores.length > 0 && <p className="adm-grupo__nota"><strong>{bandeja.enCurso.indicadores.length}</strong> indicadores ya enviaste a revisión y esperan la aprobación (o la devolución) del Titular. Para ver uno, búscalo en «Indicadores».</p>}
                </>
              )}
            </details>
          )}
          <button type="button" className="cap-ver-todo" onClick={onAbrirCapas}>Abrir las capas del mapa <ArrowRight size={13} aria-hidden="true" /></button>
        </div>
      )}
    </>
  );
  const rol = titular ? 'Administrador Titular' : 'Administrador';
  const cabecera = (
    <header className="cap-cab cap-cab--compacta">
      <div className="cap-cab__fila">
        <span className="cap-insignia" aria-hidden="true"><Mesa.Icono size={22} /></span>
        <span className="cap-cab__id">
          <span className="cap-rol">{rol}</span>
          <strong className="cap-nombre">{Mesa.titulo}</strong>
        </span>
        <button type="button" className="cap-icono cap-toggle" onClick={() => setAbierto(false)} title={esMovil ? 'Cerrar panel' : 'Plegar la mesa'} aria-label={esMovil ? 'Cerrar panel' : 'Plegar la mesa de trabajo'}><PanelLeftClose size={20} /></button>
      </div>
    </header>
  );
  const cuerpo = (
    <div className="cap-cola">
      <div className="cap-carpeta cap-carpeta--mesa adm-mesa__cuerpo" role="region" aria-label={Mesa.titulo}>{contenido}</div>
    </div>
  );

  if (esMovil) {
    return (
      <aside className="cap-barra cap-barra--abierta adm-movil" aria-label="Panel de la administración">
        <div className="adm-riel adm-riel--franja" role="group" aria-label={`Riel de ${rol}: ${sesion?.nombre || 'sin nombre registrado'}`}>{botones}</div>
        {cabecera}
        {cuerpo}
      </aside>
    );
  }
  return (
    <>
      <aside className="cap-barra cap-barra--riel adm-riel" aria-label="Riel de la administración">
        <span className="cap-insignia" title={`${rol} · ${sesion?.nombre || 'Sin nombre registrado'}`} role="img" aria-label={`${rol}: ${sesion?.nombre || 'sin nombre registrado'}`}><ShieldCheck size={24} /></span>
        {botones}
      </aside>
      {abierto && (
        <aside className="cap-barra cap-barra--abierta adm-mesa" aria-label={`Mesa de trabajo: ${Mesa.titulo}`}>
          {cabecera}
          {cuerpo}
        </aside>
      )}
    </>
  );
}

/** Botón del riel: solo ícono, con su nombre al pasar (title) y para lectores de pantalla; `n` es la insignia de lo que exige acción. */
function BotonRiel({ Icono, rotulo, activo, n = 0, onClick, extra = '' }) {
  return (
    <button type="button" className={`cap-riel__btn${activo ? ' cap-riel__btn--activo' : ''}${extra ? ` ${extra}` : ''}`} onClick={onClick}
      title={n > 0 ? `${rotulo}: ${n}` : rotulo} aria-label={n > 0 ? `${rotulo}, ${n}` : rotulo} aria-pressed={activo === undefined ? undefined : activo}>
      <Icono size={20} aria-hidden="true" />{n > 0 && <span className="cap-riel__n" aria-hidden="true">{n}</span>}
    </button>
  );
}
