/** Rutas del portal público en un solo lugar (navegación, enlaces de trazabilidad y redirecciones). */
export const RUTAS = {
  inicio: '/',
  geovisor: '/geovisor',
  catalogo: '/catalogo',
  tableroPublico: '/tablero-de-seguimiento',
  seguimiento: '/seguimiento',
  indicadores: '/seguimiento/indicadores',
  tablero: '/seguimiento/tablero',
  tableroTecnico: '/seguimiento/tablero/tecnica',
  acceso: '/admin',
  /** Destino del enlace de recuperación de contraseña que envía GoTrue (debe estar en su lista de redirecciones permitidas). */
  restablecer: '/restablecer-contrasena',
  /** Mapa institucional (Administrador, Titular, Auditor, Capturista): el cajón «Seguimiento» vive aquí. */
  mapaInstitucional: '/admin-visor',
};

export const SECCIONES_INICIO = { vision: 'vision', marco: 'marco-juridico' };

export const enlace = {
  fichaIndicador: (id) => `${RUTAS.indicadores}?indicador=${encodeURIComponent(id)}`,
  indicadoresDeInstrumento: (idInstrumento, relacion) => `${RUTAS.indicadores}?instrumento=${encodeURIComponent(idInstrumento)}${relacion ? `&relacion=${encodeURIComponent(relacion)}` : ''}`,
  /** Abre el cajón «Seguimiento» del mapa (perfiles que lo tienen) ya parado en un indicador y, si se da, en un municipio. */
  seguimientoEnMapa: (id, municipio = '') => `${RUTAS.mapaInstitucional}?seguimiento=${encodeURIComponent(id)}${municipio ? `&municipio=${encodeURIComponent(municipio)}` : ''}`,
  tableroDeIndicador: (id) => `${RUTAS.tablero}?ind=${encodeURIComponent(id)}`,
  fichaInstrumento: (id) => `${RUTAS.catalogo}?ficha=${encodeURIComponent(id)}`,
  capasDeIndicador: (id) => `${RUTAS.geovisor}?indicador=${encodeURIComponent(id)}`,
  seccionInicio: (seccion) => `${RUTAS.inicio}#${seccion}`,
};
