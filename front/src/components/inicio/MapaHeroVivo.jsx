import React, { useEffect, useRef, useState } from 'react';
import { Plus, Minus, RotateCcw, RotateCw, ChevronUp, ChevronDown } from 'lucide-react';
import { animarEstatico } from './animarEstatico';
import { SATELITE } from './satelite';
import './MapaHeroVivo.css';

/*
 * Mapa de la portada: relieve horneado de Campeche con la red vial por jerarquía y las localidades como puntos de luz,
 * en vista inclinada. Se puede explorar como un geovisor, pero no lo parece.
 *
 *  · MapLibre GL JS (código abierto; Mapbox GL exige token y licencia propia).
 *  · El relieve NO se calcula en el navegador: es una imagen (/sesim/hero/relieve-neutro.jpg) horneada una vez con
 *    scripts/datos/09_hornear_relieve_hero.py (y repintada en gris frío con 09b_relieve_neutro_hero.py) a partir del DEM MERIT: hillshade, curvas de nivel, hidrografía y fundido
 *    hacia los estados vecinos (sin dibujar ningún límite). Está en Web Mercator, alineada con LIMITES.
 *  · Red vial real (/sesim/hero/red_vial_onda.json, scripts/datos/10_red_vial_onda.py): tramos con su categoría (a = primaria,
 *    b = secundaria, c = local) y el km de recorrido en que se enciende cada uno. La jerarquía se lee en grosor y opacidad
 *    (blanco puro, sin líneas punteadas).
 *  · Localidades reales (/sesim/hero/localidades.json, de Loc01 y Loc02): puntos con halo; las urbanas crecen con su área.
 *  · Animación decorativa (no son datos en vivo), UNA sola vez al entrar a la portada: las vialidades se encienden desde las 13
 *    localidades urbanas mayores y avanzan por la red hasta encontrarse. Cada tramo se enciende con feature-state (no se vuelve a
 *    procesar la geometría). Además, una leve deriva de la cámara que se detiene cuando la persona toma el mapa. Corre a 30 fps,
 *    espera a que la portada esté a la vista, se pausa con la pestaña oculta y con «reducir movimiento» la red aparece completa.
 *  · Arrastrar mueve; clic derecho o Ctrl + arrastrar gira e inclina; Ctrl + rueda (o dos dedos en el celular) acerca, para no
 *    secuestrar el desplazamiento de la página. «Restablecer vista» vuelve a la vista inicial.
 *  · Vista inicial en VISTA. Para ajustarla: mover el mapa y escribir `sesimCamara()` en la consola.
 *  · Si no hay WebGL2 o el mapa falla, se muestra una imagen fija de la misma vista (hero-estatico-*.webp).
 */
const URL_RED = '/sesim/hero/red_vial_onda.json';
const URL_RELIEVE = '/sesim/hero/relieve-neutro.jpg'; // gris frío (09b)
const URL_RELIEVE_RESPALDO = '/sesim/hero/relieve.jpg'; // verde original: si la imagen gris no llega (p. ej. servidor de desarrollo que no ve archivos nuevos de public/), se usa esta
// Satélite en vivo (Esri World Imagery, la misma fuente que ya usa el geovisor con esri-leaflet), atenuado en el navegador y con el relieve del DEM
// encima (relieve-sombreado.webp, script 09c). Se limita al recuadro del relieve y a z ≤ 10 (más cerca solo se amplía). Si los mosaicos no llegan,
// se queda el relieve gris frío de respaldo (relieve-neutro.jpg) y el sombreado no se enciende.
const URL_SOMBREADO = '/sesim/hero/relieve-sombreado.webp';
const URL_BORDE = '/sesim/hero/relieve-borde.webp'; // fundido del recuadro hacia el color del mar (siempre opaco: esconde el corte del satélite aunque el DEM sea muy transparente)
const SOMBREADO_OPACIDAD = 0.15; // transparencia del DEM sobre el satélite: 1 = como la maqueta; menos = se ve más la imagen satelital (Rocío, 22-dic-2026)
// SATELITE (Esri, saturación y brillo) vive en satelite.js: el mapa en vivo y la imagen fija sin WebGL2 usan los mismos valores.
const URL_LOCALIDADES = '/sesim/hero/localidades.json';
const URL_CONTEXTO = '/sesim/hero/contexto.json'; // tierra plana de México y vecinos (script 11): contexto bajo el relieve
const URL_EXTERIOR = '/sesim/hero/exterior.json'; // lo que queda FUERA del recuadro (mar y tierra plana), dibujado encima del satélite (script 11b): MapLibre dibuja los mosaicos completos y sin esto el satélite se pasa del recuadro y deja un corte diagonal
// Recuadro de la imagen horneada (deben coincidir con L0, L1, A0, A1 de scripts/datos/09_hornear_relieve_hero.py).
const LIMITES = { o: -93.25, e: -88.35, s: 17.0, n: 21.6 };
const ESQUINAS = [[LIMITES.o, LIMITES.n], [LIMITES.e, LIMITES.n], [LIMITES.e, LIMITES.s], [LIMITES.o, LIMITES.s]]; // NO, NE, SE, SO

// Vista inicial en perspectiva (c: [lon, lat], z: zoom, b: rumbo en grados, p: inclinación en grados).
const VISTA = { c: [-90.7, 19.05], z: 7.5, b: -8, p: 55 }; // 7.5 = la vista que eligió Rocío (22-dic-2026): la v8 a 6.9 vista con el botón «Acercar» una vez (×1.5 ≈ +0.58 de zoom)
const VISTA_MOVIL = { c: [-90.75, 19.35], z: 5.9, b: -8, p: 42 };
// Deriva de la cámara: va y viene entre dos posiciones, muy despacio, hasta que la persona toma el mapa.
const DERIVA = { periodo: 36, rumbo: 0, inclinacion: 0 }; // vista congelada (Ismael): sin deriva; // segundos para ir; grados que se suman a la vista

// Jerarquía lumínica de la red vial: la federal manda; el resto es un rastro que se apaga.
// El grosor marca la jerarquía: primaria (a) gruesa, secundaria (b) media, local (c) fina; el frente de la onda brilla con el mismo orden.
const VIAS = {
  // 22-dic-2026: líneas ≈ 25 % más delgadas que en v7 (pedido de Rocío)
  a: { alfa: 1, ancho: [1.65, 2.85, 4.9], frente: [3.75, 5.6, 9] },
  b: { alfa: 0.8, ancho: [0.7, 1.15, 1.95], frente: [2.6, 3.75, 6] },
  c: { alfa: 0.5, ancho: [0.3, 0.45, 0.7], frente: [1.5, 2.25, 3.4] },
};

// Encendido de la red: una sola vez. Dura `duracion` s; cada tramo brilla un momento (calor) antes de quedar fijo.
const ONDA = { duracion: 12, retardo: 0.5, fps: 30, calor: [0.45, 1.0] }; // segundos tras encenderse en que el tramo brilla a 100 % y a 50 %

// Controles en pantalla (además de los gestos): acercar/alejar, girar e inclinar la cámara. Valores de cada clic.
const PASOS = { zoom: 0.8, giro: 30, inclinacion: 10, inclinacionMax: 75, alejar: 1.0 };
// Respaldo sin WebGL2: acercar la imagen fija (1 = vista completa) y desplazarla; no hay giro ni inclinación porque la imagen es un fotograma.
const FIJA = { max: 3, paso: 0.5 };

const TEXTOS = {
  'CooperativeGesturesHandler.WindowsHelpText': 'Ctrl + rueda del ratón para acercar el mapa',
  'CooperativeGesturesHandler.MacHelpText': '⌘ + desplazar para acercar el mapa',
  'CooperativeGesturesHandler.MobileHelpText': 'Usa dos dedos para mover el mapa',
};

const TOKENS = ['mapa-fondo', 'mapa-tierra', 'mapa-via', 'mapa-via-sombra', 'mapa-luz', 'mapa-halo'];

/** Resuelve tokens CSS (incluye color-mix) a rgba(), que es lo que entiende el estilo de MapLibre. */
function resolverColores(raiz) {
  const sonda = document.createElement('i');
  raiz.appendChild(sonda);
  const lienzo = document.createElement('canvas');
  lienzo.width = lienzo.height = 1;
  const g = lienzo.getContext('2d', { willReadFrequently: true });
  const salida = {};
  for (const nombre of TOKENS) {
    sonda.style.background = `var(--${nombre})`;
    g.clearRect(0, 0, 1, 1);
    g.fillStyle = '#000';
    g.fillStyle = getComputedStyle(sonda).backgroundColor;
    g.fillRect(0, 0, 1, 1);
    const [r, gg, b, a] = g.getImageData(0, 0, 1, 1).data;
    salida[nombre] = `rgba(${r},${gg},${b},${(a / 255).toFixed(3)})`;
  }
  sonda.remove();
  return salida;
}

/** ¿Puede este navegador crear un contexto WebGL2? (lo exige MapLibre 6). Se libera de inmediato. */
function hayWebGL2() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

const MapaHeroVivo = () => {
  const lienzo = useRef(null);
  const mapaRef = useRef(null);
  const vistaRef = useRef(null);
  const derivaRef = useRef({ activa: true, t0: 0 });
  const [estado, setEstado] = useState('cargando'); // cargando | listo | falla
  const [movido, setMovido] = useState(false);
  const estatico = useRef(null);
  const vistaFija = useRef({ s: 1, x: 0, y: 0 });
  // Sin WebGL2 la imagen fija lleva el satélite de Esri (mosaicos <img> con matrix3d) y se anima (salvo «reducir movimiento»); si sus datos no cargan,
  // queda la imagen fija de siempre (sin satélite). `animarFija` solo dice si hay animación; `capasOk` pasa a false si falló lo anterior.
  const animarFija = useRef(!window.matchMedia('(prefers-reduced-motion: reduce)').matches).current;
  const [capasOk, setCapasOk] = useState(true);
  const [conSatelite, setConSatelite] = useState(false);

  useEffect(() => {
    const raiz = lienzo.current;
    if (!raiz) return undefined;
    let vivo = true;
    let mapa = null;
    let raf = 0;
    let observador = null;
    let alRedimensionar = null;

    (async () => {
      try {
        // Sin WebGL2 (aceleración gráfica apagada, controlador viejo, escritorio remoto, VM…) MapLibre no puede dibujar: se muestra la imagen fija del hero
        // (public/sesim/hero/hero-estatico-*.webp, script 12) y ni siquiera se descarga la librería del mapa.
        if (!hayWebGL2()) {
          console.warn('[SESIM] Este navegador no tiene WebGL2; se muestra la imagen fija de la portada.');
          if (vivo) setEstado('falla');
          return;
        }
        const vacio = { type: 'FeatureCollection', features: [] };
        const [maplibregl, { default: urlTrabajador }, , red, localidades, contexto, exterior] = await Promise.all([
          import('maplibre-gl'),
          import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
          import('maplibre-gl/dist/maplibre-gl.css'),
          fetch(URL_RED).then((r) => r.json()),
          fetch(URL_LOCALIDADES).then((r) => r.json()).catch(() => vacio),
          fetch(URL_CONTEXTO).then((r) => r.json()).catch(() => vacio),
          fetch(URL_EXTERIOR).then((r) => r.json()).catch(() => vacio),
        ]);
        if (!vivo) return;
        // Vite sirve el worker como archivo aparte (en la versión publicada `urlTrabajador` es su dirección). El servidor de DESARROLLO de Vite,
        // en cambio, ignora el «?url» de una dependencia ya preempaquetada y entrega la clase del módulo: pasársela a MapLibre daba
        // «e.endsWith is not a function». Solo se usa si es una dirección; si no, MapLibre toma su worker por omisión.
        if (typeof urlTrabajador === 'string') maplibregl.setWorkerUrl(urlTrabajador);

        const c = resolverColores(raiz.parentElement);
        const movil = window.matchMedia('(max-width: 760px)').matches;
        const ancho = () => raiz.clientWidth;
        const relleno = () => (ancho() > 900 ? { left: Math.round(ancho() * 0.3), right: Math.round(ancho() * 0.2), top: 0, bottom: 0 } : { left: 0, right: 0, top: 0, bottom: 0 });
        const v = movil ? VISTA_MOVIL : VISTA;
        vistaRef.current = { center: v.c, zoom: v.z, bearing: v.b, pitch: v.p };

        const zoomAncho = ([a, b, c3]) => ['interpolate', ['linear'], ['zoom'], 5, a, 8, b, 11, c3];
        const lineaVia = (id, cat, paint, filtro) => ({ id, type: 'line', source: 'red', filter: filtro ?? ['==', ['get', 'c'], cat], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint });
        // Un tramo está encendido cuando la onda ya llegó a él (feature-state «l») o cuando se pide la red completa («todas»: reducir movimiento).
        const encendido = ['any', ['global-state', 'todas'], ['boolean', ['feature-state', 'l'], false]];
        const siEncendido = (alfa) => ['case', encendido, alfa, 0];
        const calor = ['*', 0.5, ['/', ['coalesce', ['feature-state', 'h'], 0], 2]]; // brillo del frente: 0.5 → 0.25 → 0
        const urbana = ['==', ['get', 't'], 'u'];
        const rural = ['==', ['get', 't'], 'r'];
        const raizArea = ['sqrt', ['max', ['coalesce', ['get', 'a'], 0], 0]];

        mapa = new maplibregl.Map({
          container: raiz,
          attributionControl: { compact: true, customAttribution: ['Relieve: MERIT DEM', 'Hidrografía © colaboradores de OpenStreetMap'] },
          maxPitch: PASOS.inclinacionMax, // se puede inclinar más que la vista inicial (y aplanar hasta 0)
          minZoom: v.z - PASOS.alejar, // se puede alejar un poco más que la vista inicial y acercar hasta maxZoom
          
          maxZoom: 11,
          maxBounds: [[-101, 11], [-80, 28]], // más amplio que el recuadro: si fuera justo, MapLibre sube el zoom mínimo hasta que el recuadro llene la pantalla y la vista no se puede alejar
          fadeDuration: 0,
          pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5), // la portada no necesita nitidez de retina
          canvasContextAttributes: { antialias: false },
          cooperativeGestures: true,
          keyboard: false,
          locale: TEXTOS,
          center: v.c, zoom: v.z, bearing: v.b, pitch: v.p,
          padding: relleno(),
          style: {
            version: 8,
            projection: { type: 'mercator' },
            state: { todas: { default: false } },
            sources: {
              contexto: { type: 'geojson', data: contexto },
              exterior: { type: 'geojson', data: exterior },
              relieve: { type: 'image', url: URL_RELIEVE, coordinates: ESQUINAS },
              satelite: { type: 'raster', tiles: SATELITE.teselas, tileSize: 256, maxzoom: SATELITE.maxzoom, bounds: [LIMITES.o, LIMITES.s, LIMITES.e, LIMITES.n], attribution: SATELITE.atribucion },
              sombreado: { type: 'image', url: URL_SOMBREADO, coordinates: ESQUINAS },
              borde: { type: 'image', url: URL_BORDE, coordinates: ESQUINAS },
              red: { type: 'geojson', data: red },
              localidades: { type: 'geojson', data: localidades },
            },
            layers: [
              { id: 'fondo', type: 'background', paint: { 'background-color': c['mapa-fondo'] } },
              { id: 'contexto', type: 'fill', source: 'contexto', paint: { 'fill-color': c['mapa-tierra'], 'fill-antialias': true } },
              { id: 'relieve', type: 'raster', source: 'relieve', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } },
              { id: 'satelite', type: 'raster', source: 'satelite', paint: { 'raster-fade-duration': 0, 'raster-saturation': SATELITE.saturacion, 'raster-brightness-max': SATELITE.brillo } },
              { id: 'sombreado', type: 'raster', source: 'sombreado', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear', 'raster-opacity': 0 } },
              { id: 'borde', type: 'raster', source: 'borde', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear', 'raster-opacity': 1 } }, // siempre encendido: también funde el borde del relieve cuando no llega el satélite
              { id: 'exterior-mar', type: 'fill', source: 'exterior', filter: ['==', ['get', 'k'], 'mar'], paint: { 'fill-color': c['mapa-fondo'] } },
              { id: 'exterior-tierra', type: 'fill', source: 'exterior', filter: ['==', ['get', 'k'], 'tierra'], paint: { 'fill-color': c['mapa-tierra'] } },
              // Sombra suave bajo las dos primeras jerarquías: las despega del relieve. Solo donde ya se encendió la red.
              lineaVia('via-sombra', null, { 'line-color': c['mapa-via-sombra'], 'line-translate': [0, 2], 'line-blur': 2, 'line-width': zoomAncho([3, 4.5, 7]), 'line-opacity': siEncendido(1) }, ['in', ['get', 'c'], ['literal', ['a', 'b']]]),
              // Resplandor del frente de la onda: solo los tramos recién encendidos; más ancho en las primarias, fino en las locales.
              ...['c', 'b', 'a'].map((k) => lineaVia(`via-frente-${k}`, k, { 'line-color': c['mapa-halo'], 'line-blur': 3, 'line-width': zoomAncho(VIAS[k].frente), 'line-opacity': calor })),
              lineaVia('via-c', 'c', { 'line-color': c['mapa-via'], 'line-opacity': siEncendido(VIAS.c.alfa), 'line-width': zoomAncho(VIAS.c.ancho) }),
              lineaVia('via-b', 'b', { 'line-color': c['mapa-via'], 'line-opacity': siEncendido(VIAS.b.alfa), 'line-width': zoomAncho(VIAS.b.ancho) }),
              lineaVia('via-a', 'a', { 'line-color': c['mapa-via'], 'line-opacity': siEncendido(VIAS.a.alfa), 'line-width': zoomAncho(VIAS.a.ancho) }),
              // Localidades: halo gaussiano y núcleo. Las urbanas crecen con su área; las rurales son un punto tenue.
              { id: 'loc-rural-halo', type: 'circle', source: 'localidades', filter: rural, paint: { 'circle-color': c['mapa-halo'], 'circle-opacity': 0.15, 'circle-blur': 1, 'circle-pitch-alignment': 'map', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 2.2, 9, 6] } },
              { id: 'loc-rural', type: 'circle', source: 'localidades', filter: rural, paint: { 'circle-color': c['mapa-luz'], 'circle-opacity': 0.6, 'circle-pitch-alignment': 'map', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 0.5, 9, 1.4] } },
              { id: 'loc-urbana-halo', type: 'circle', source: 'localidades', filter: urbana, paint: { 'circle-color': c['mapa-halo'], 'circle-opacity': 0.35, 'circle-blur': 1, 'circle-pitch-alignment': 'map', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['+', 3, ['*', 0.9, raizArea]], 9, ['+', 7, ['*', 2.6, raizArea]]] } },
              { id: 'loc-urbana', type: 'circle', source: 'localidades', filter: urbana, paint: { 'circle-color': c['mapa-luz'], 'circle-opacity': 0.95, 'circle-pitch-alignment': 'map', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['+', 0.8, ['*', 0.22, raizArea]], 9, ['+', 1.8, ['*', 0.6, raizArea]]] } },
            ],
          },
        });
        mapaRef.current = mapa;
        if (import.meta.env.DEV || import.meta.env.VITE_HORNEAR) window.sesimMapa = mapa; // solo para hornear las imágenes fijas (script 12)
        mapa.getCanvas().setAttribute('tabindex', '-1'); // el mapa es de exploración con ratón o tacto; el teclado sigue el orden de la página
        window.sesimCamara = () => {
          const m = mapa;
          const r = (x, n = 2) => Number(x.toFixed(n));
          const { lng, lat } = m.getCenter();
          const texto = `{ c: [${r(lng, 3)}, ${r(lat, 3)}], z: ${r(m.getZoom())}, b: ${r(m.getBearing(), 0)}, p: ${r(m.getPitch(), 0)} }`;
          console.log(texto);
          return texto;
        };

        // Respaldo: si el relieve no llega ni en su versión verde, se muestra la imagen fija.
        // Primer fallo del relieve gris: se cambia al relieve verde original y el mapa sigue vivo; solo si también falla ese, se muestra la imagen fija.
        let relieveDeRespaldo = false;
        mapa.on('error', (e) => {
          console.warn('[SESIM mapa]', e.sourceId, e.error?.message);
          if (!vivo || e.sourceId !== 'relieve') return;
          if (relieveDeRespaldo) { setEstado('falla'); return; }
          relieveDeRespaldo = true;
          console.warn('[SESIM mapa] no cargó', URL_RELIEVE, '→ se usa', URL_RELIEVE_RESPALDO);
          try { mapa.getSource('relieve').updateImage({ url: URL_RELIEVE_RESPALDO, coordinates: ESQUINAS }); } catch { setEstado('falla'); }
        });
        mapa.on('load', () => { if (vivo) setEstado('listo'); });
        // El sombreado del DEM solo se enciende cuando ya llegó al menos un mosaico del satélite (si no, el relieve gris de respaldo ya trae su sombreado).
        let satelitalListo = false;
        mapa.on('data', (e) => {
          if (satelitalListo || !vivo || e.sourceId !== 'satelite' || !e.tile) return;
          satelitalListo = true;
          mapa.setPaintProperty('sombreado', 'raster-opacity', SOMBREADO_OPACIDAD);
        });
        // Solo cuenta como «movido» lo que hace la persona (los movimientos del código no traen evento original).
        mapa.on('movestart', (e) => {
          if (!vivo || !e.originalEvent) return;
          derivaRef.current.activa = false;
          setMovido(true);
        });

        // Animación decorativa, UNA vez: la red se enciende desde las localidades mayores (tramos ordenados por km de recorrido, red.features),
        // más una leve deriva de cámara. Espera a que la portada esté a la vista y se pausa con la pestaña oculta.
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          mapa.on('load', () => mapa.setGlobalStateProperty('todas', true)); // sin movimiento: la red aparece completa
        } else {
          const tramos = red.features ?? [];
          const tmax = red.tmax || 1;
          const calientes = []; // [id, momento] en orden de encendido (cola: el más viejo primero)
          const tibios = [];
          let siguiente = 0;
          let inicio = 0;
          let cargado = false;
          let visible = false;
          observador = new IntersectionObserver(([en]) => { visible = en.isIntersecting; });
          observador.observe(raiz);
          mapa.on('load', () => { cargado = true; });
          const estado1 = (id, h, l) => mapa.setFeatureState({ source: 'red', id }, l ? { l: true, h } : { h });
          derivaRef.current.t0 = performance.now();
          let ultimo = 0;
          const cuadro = (ahora) => {
            raf = requestAnimationFrame(cuadro);
            if (document.hidden || ahora - ultimo < 1000 / ONDA.fps) return;
            ultimo = ahora;
            if (!inicio && cargado && visible) inicio = ahora + ONDA.retardo * 1000;
            if (inicio && ahora >= inicio) {
              const T = tmax * Math.min(1, (ahora - inicio) / (ONDA.duracion * 1000));
              while (siguiente < tramos.length && tramos[siguiente].properties.s <= T) {
                const id = tramos[siguiente].id;
                estado1(id, 2, true);
                calientes.push([id, ahora]);
                siguiente += 1;
              }
              while (calientes.length && ahora - calientes[0][1] > ONDA.calor[0] * 1000) {
                const [id, t] = calientes.shift();
                estado1(id, 1, false);
                tibios.push([id, t]);
              }
              while (tibios.length && ahora - tibios[0][1] > ONDA.calor[1] * 1000) estado1(tibios.shift()[0], 0, false);
            }
            const d = derivaRef.current;
            if (d.activa && ahora > d.t0) {
              const u = (1 - Math.cos((2 * Math.PI * (ahora - d.t0)) / 1000 / (2 * DERIVA.periodo))) / 2; // 0 → 1 → 0, suave
              const vi = vistaRef.current;
              mapa.jumpTo({ bearing: vi.bearing + DERIVA.rumbo * u, pitch: vi.pitch + DERIVA.inclinacion * u });
            }
          };
          raf = requestAnimationFrame(cuadro);
        }

        alRedimensionar = () => mapa?.resize();
        window.addEventListener('resize', alRedimensionar);
      } catch (error) {
        console.warn('[SESIM] Mapa de portada no disponible; se usa la imagen fija.', error);
        if (vivo) setEstado('falla');
      }
    })();

    return () => {
      vivo = false;
      cancelAnimationFrame(raf);
      observador?.disconnect();
      if (alRedimensionar) window.removeEventListener('resize', alRedimensionar);
      delete window.sesimCamara;
      delete window.sesimMapa;
      mapa?.remove();
      mapaRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (estado !== 'falla' || !estatico.current) return undefined;
    return animarEstatico(estatico.current, { animar: animarFija, alFallar: () => setCapasOk(false), alSatelite: () => setConSatelite(true) });
  }, [estado, animarFija]);

  // ── Imagen fija (sin WebGL2): arrastrar con el ratón, Ctrl + rueda y botones acercan y desplazan la imagen (transformación CSS).
  const aplicarFija = (suave) => {
    const el = estatico.current;
    if (!el) return;
    const v = vistaFija.current;
    v.s = Math.min(FIJA.max, Math.max(1, v.s));
    const lx = ((v.s - 1) * el.clientWidth) / 2, ly = ((v.s - 1) * el.clientHeight) / 2;
    v.x = Math.min(lx, Math.max(-lx, v.x)); v.y = Math.min(ly, Math.max(-ly, v.y));
    el.style.transition = suave ? 'transform 0.25s ease' : 'none';
    el.style.transform = v.s === 1 && v.x === 0 && v.y === 0 ? '' : `translate(${v.x}px, ${v.y}px) scale(${v.s})`;
    el.style.cursor = v.s > 1 ? 'grab' : '';
    setMovido(v.s !== 1 || v.x !== 0 || v.y !== 0);
  };
  useEffect(() => {
    const el = estatico.current;
    if (estado !== 'falla' || !el) return undefined;
    let arrastre = null;
    const abajo = (e) => {
      if (e.pointerType === 'touch' || e.button !== 0 || vistaFija.current.s === 1) return; // el tacto sigue desplazando la página
      arrastre = { x: e.clientX, y: e.clientY, vx: vistaFija.current.x, vy: vistaFija.current.y };
      el.setPointerCapture(e.pointerId); el.style.cursor = 'grabbing';
    };
    const mueve = (e) => {
      if (!arrastre) return;
      vistaFija.current.x = arrastre.vx + (e.clientX - arrastre.x); vistaFija.current.y = arrastre.vy + (e.clientY - arrastre.y);
      aplicarFija(false);
    };
    const arriba = () => { if (!arrastre) return; arrastre = null; el.style.cursor = vistaFija.current.s > 1 ? 'grab' : ''; };
    const rueda = (e) => {
      if (!e.ctrlKey && !e.metaKey) return; // sin Ctrl la rueda sigue desplazando la página
      e.preventDefault();
      vistaFija.current.s *= e.deltaY < 0 ? 1.15 : 1 / 1.15;
      aplicarFija(false);
    };
    el.addEventListener('pointerdown', abajo); el.addEventListener('pointermove', mueve);
    el.addEventListener('pointerup', arriba); el.addEventListener('pointercancel', arriba);
    el.addEventListener('wheel', rueda, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', abajo); el.removeEventListener('pointermove', mueve);
      el.removeEventListener('pointerup', arriba); el.removeEventListener('pointercancel', arriba);
      el.removeEventListener('wheel', rueda);
    };
  }, [estado]);

  const tomarMapa = () => { derivaRef.current.activa = false; setMovido(true); };
  const acercar = (dir) => {
    if (estado === 'falla') { vistaFija.current.s += dir * FIJA.paso; aplicarFija(true); return; }
    const m = mapaRef.current; if (!m) return;
    tomarMapa(); m.easeTo({ zoom: m.getZoom() + dir * PASOS.zoom, duration: 350 });
  };
  const girar = (dir) => { const m = mapaRef.current; if (!m) return; tomarMapa(); m.easeTo({ bearing: m.getBearing() + dir * PASOS.giro, duration: 450 }); };
  const inclinar = (dir) => { const m = mapaRef.current; if (!m) return; tomarMapa(); m.easeTo({ pitch: Math.min(PASOS.inclinacionMax, Math.max(0, m.getPitch() + dir * PASOS.inclinacion)), duration: 450 }); };

  const restablecer = () => {
    if (estado === 'falla') { vistaFija.current = { s: 1, x: 0, y: 0 }; aplicarFija(true); return; }
    mapaRef.current?.easeTo({ ...vistaRef.current, duration: 900 });
    derivaRef.current = { activa: true, t0: performance.now() + 1000 };
    setMovido(false);
  };

  return (
    <div className={`mapa-hero mapa-hero--${estado}`}>
      {estado === 'falla'
        ? <div ref={estatico} className={`mapa-hero__estatico${animarFija && capasOk ? ' mapa-hero__estatico--anima' : ''}`} role="img" aria-label="Relieve de Campeche con su red carretera y sus localidades (imagen fija)" />
        : <div ref={lienzo} className="mapa-hero__lienzo" role="img" aria-label="Relieve de Campeche con su red carretera y sus localidades. Se puede mover con el ratón; con Ctrl y la rueda se acerca." />}
      <div className="mapa-hero__velo" aria-hidden="true" />
      {estado === 'falla' && (
        <p className="mapa-hero__credito">Relieve: MERIT DEM | Hidrografía © colaboradores de OpenStreetMap{conSatelite ? ` | ${SATELITE.atribucion}` : ''}</p>
      )}
      {(estado === 'listo' || estado === 'falla') && (
        <div className="mapa-hero__controles" role="group" aria-label="Controles del mapa">
          <button type="button" className="mapa-hero__boton" onClick={() => acercar(1)} aria-label="Acercar" title="Acercar"><Plus size={18} aria-hidden="true" /></button>
          <button type="button" className="mapa-hero__boton" onClick={() => acercar(-1)} aria-label="Alejar" title="Alejar"><Minus size={18} aria-hidden="true" /></button>
          {estado === 'listo' && (
            <>
              <button type="button" className="mapa-hero__boton" onClick={() => girar(-1)} aria-label="Girar la cámara a la izquierda" title="Girar a la izquierda"><RotateCcw size={18} aria-hidden="true" /></button>
              <button type="button" className="mapa-hero__boton" onClick={() => girar(1)} aria-label="Girar la cámara a la derecha" title="Girar a la derecha"><RotateCw size={18} aria-hidden="true" /></button>
              <button type="button" className="mapa-hero__boton" onClick={() => inclinar(1)} aria-label="Inclinar la cámara más" title="Inclinar más"><ChevronUp size={18} aria-hidden="true" /></button>
              <button type="button" className="mapa-hero__boton" onClick={() => inclinar(-1)} aria-label="Inclinar la cámara menos" title="Inclinar menos"><ChevronDown size={18} aria-hidden="true" /></button>
            </>
          )}
          {movido && <button type="button" className="mapa-hero__reiniciar" onClick={restablecer}>Restablecer vista</button>}
        </div>
      )}
    </div>
  );
};

export default MapaHeroVivo;
