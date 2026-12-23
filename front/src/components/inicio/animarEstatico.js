import { montarSatelite } from './satelite';

/*
 * Imagen fija del hero para equipos SIN WebGL2 (satélite + capa + animación) (misma dinámica que el mapa en vivo: la red vial sale de las localidades
 * urbanas mayores hacia la periferia). Es decorativa y corre UNA vez.
 *
 * No usa WebGL. De abajo hacia arriba, dentro de un elemento .mapa-hero__estatico-vista del tamaño de la imagen horneada (se ajusta como `cover`):
 *   0. fondo CSS del contenedor: la imagen fija SIN satélite (hero-estatico-<vista>-base.webp, o la completa si falla algo),
 *   1. satélite de Esri: mosaicos <img> con una transformación matrix3d (satelite.js; los mide 12b → hero-estatico-sat.json),
 *   2. la CAPA (RGBA, scripts/datos/12_hornear… + 12b…): DEM translúcido, fundido del borde, exterior plano, localidades. Con animación es un
 *      <canvas> 2D: parte de hero-estatico-<vista>-capa-base.webp (sin red) y, según hero-estatico-<vista>-tiempo.png (en cada píxel de la red, el
 *      momento en que la onda llega, 1 a 254; 0 = no es red), copia de hero-estatico-<vista>-capa.webp los píxeles a los que la onda ya llegó
 *      (con un brillo breve en el frente). Sin animación es la imagen -capa.webp tal cual.
 * Si la capa o sus datos no cargan, no se monta nada (ni el satélite): queda la imagen fija de siempre. Si solo falla el mapa de tiempos, queda la capa
 * completa con satélite y sin animación.
 */

const RUTA = '/sesim/hero/';
const CODIGO_MAX = 254;
const ONDA = { duracion: 12, retardo: 0.5, fps: 30, calor: 0.45 }; // iguales a ONDA de MapaHeroVivo.jsx

/** Vista horneada que corresponde al ancho de la ventana (mismos cortes que el CSS: ≤ 760, 761–1280, ≥ 1281). */
export function vistaEstatica() {
  if (window.matchMedia('(min-width: 1281px)').matches) return 'amplio';
  if (window.matchMedia('(min-width: 761px)').matches) return 'medio';
  return 'movil';
}

const cargarImagen = (url) => new Promise((resolver, rechazar) => {
  const img = new Image();
  img.onload = () => resolver(img);
  img.onerror = () => rechazar(new Error(`no cargó ${url}`));
  img.src = url;
});

function pixeles(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}

/**
 * @param {HTMLElement} contenedor  elemento .mapa-hero__estatico (position: absolute; inset: 0)
 * @param {{ animar?: boolean, alFallar?: () => void, alSatelite?: (n: number) => void }} opciones
 * @returns {() => void} cancela la animación y quita los lienzos
 */
export function animarEstatico(contenedor, { animar = true, alFallar, alSatelite } = {}) {
  let vivo = true;
  let raf = 0;
  let observador = null;
  let reajuste = null;
  const lienzos = [];

  (async () => {
    try {
      const vista = vistaEstatica();
      const meta = await fetch(`${RUTA}hero-estatico-sat.json`).then((r) => { if (!r.ok) throw new Error('no cargó hero-estatico-sat.json'); return r.json(); });
      const vm = meta.vistas?.[vista];
      if (!vm) throw new Error(`hero-estatico-sat.json no trae la vista ${vista}`);
      const capaPlena = await cargarImagen(`${RUTA}hero-estatico-${vista}-capa.webp`);
      const ancho = vm.ancho;
      const alto = vm.alto;
      if (capaPlena.naturalWidth !== ancho || capaPlena.naturalHeight !== alto) throw new Error('la capa horneada no tiene el tamaño de hero-estatico-sat.json');
      // con animación se necesitan además la capa sin red y el mapa de tiempos; si faltan, se sigue sin animar (con satélite)
      let capaBase = null;
      let tiempo = null;
      if (animar) {
        try {
          [capaBase, tiempo] = await Promise.all([cargarImagen(`${RUTA}hero-estatico-${vista}-capa-base.webp`), cargarImagen(`${RUTA}hero-estatico-${vista}-tiempo.png`)]);
          if (capaBase.naturalWidth !== ancho || capaBase.naturalHeight !== alto || tiempo.naturalWidth !== ancho || tiempo.naturalHeight !== alto) throw new Error('las imágenes horneadas no tienen el mismo tamaño');
        } catch (error) {
          console.warn('[SESIM] La animación de la imagen fija no está disponible; se deja la capa completa.', error);
          capaBase = null; tiempo = null;
        }
      }
      if (!vivo) return;

      // Elemento del tamaño de la imagen, colocado como el fondo CSS (cover; arriba en celular, centrado en el resto).
      const marco = document.createElement('div');
      marco.className = 'mapa-hero__estatico-vista';
      marco.style.width = `${ancho}px`;
      marco.style.height = `${alto}px`;
      contenedor.appendChild(marco);
      lienzos.push(marco);
      const ajustar = () => {
        const W = contenedor.clientWidth, H = contenedor.clientHeight;
        if (!W || !H) return;
        const k = Math.max(W / ancho, H / alto);
        marco.style.transform = `translate(${(W - ancho * k) / 2}px, ${(H - alto * k) * (vista === 'movil' ? 0 : 0.5)}px) scale(${k})`;
      };
      ajustar();
      reajuste = new ResizeObserver(ajustar);
      reajuste.observe(contenedor);
      const sat = montarSatelite(marco, meta, vm, alSatelite);
      if (!sat.mosaicos) console.warn('[SESIM] Sin mosaicos de satélite para esta vista.');

      if (!capaBase) { // sin animación: la capa completa tal cual
        capaPlena.className = 'mapa-hero__estatico-capa';
        capaPlena.alt = '';
        capaPlena.setAttribute('aria-hidden', 'true');
        marco.appendChild(capaPlena);
        return;
      }

      const crear = (clase) => {
        const c = document.createElement('canvas');
        c.width = ancho;
        c.height = alto;
        c.className = `mapa-hero__estatico-capa ${clase}`;
        c.setAttribute('aria-hidden', 'true');
        marco.appendChild(c);
        return c;
      };
      const base = capaBase;
      const plena = capaPlena;
      const cPix = crear('mapa-hero__estatico-red');
      const gPix = cPix.getContext('2d');
      gPix.drawImage(base, 0, 0);
      const salida = gPix.getImageData(0, 0, ancho, alto);
      const dest = salida.data;
      const fondo = dest.slice(); // vista sin red: sirve para saber qué píxeles son realmente «luz» de la red (y no sombra ni terreno)
      const orig = pixeles(plena).data;
      const t = pixeles(tiempo).data;

      // Píxeles de la red agrupados por el momento en que se encienden (ordenación por conteo, una sola pasada).
      const n = ancho * alto;
      const cuenta = new Uint32Array(CODIGO_MAX + 2);
      for (let i = 0; i < n; i += 1) { const k = t[i * 4]; if (k > 0 && k <= CODIGO_MAX) cuenta[k + 1] += 1; }
      for (let k = 1; k < cuenta.length; k += 1) cuenta[k] += cuenta[k - 1]; // cuenta[k] = inicio del cubo k
      const orden = new Uint32Array(cuenta[CODIGO_MAX + 1]);
      const cursor = cuenta.slice();
      for (let i = 0; i < n; i += 1) { const k = t[i * 4]; if (k > 0 && k <= CODIGO_MAX) { orden[cursor[k]] = i; cursor[k] += 1; } }

      const codigosPorSegundo = CODIGO_MAX / ONDA.duracion;
      const calor = Math.max(1, Math.round(ONDA.calor * codigosPorSegundo));
      const escribir = (k, brillo) => {
        for (let j = cuenta[k]; j < cuenta[k + 1]; j += 1) {
          const o = orden[j] * 4;
          if (brillo) {
            // el brillo del frente solo cae donde la red es más clara que el terreno (la franja de sombra no brilla)
            const w = Math.min(1, Math.max(0, (orig[o] + orig[o + 1] + orig[o + 2] - fondo[o] - fondo[o + 1] - fondo[o + 2]) / 180)) * 0.5;
            dest[o] = orig[o] + (255 - orig[o]) * w;
            dest[o + 1] = orig[o + 1] + (255 - orig[o + 1]) * w;
            dest[o + 2] = orig[o + 2] + (255 - orig[o + 2]) * w;
          } else {
            dest[o] = orig[o];
            dest[o + 1] = orig[o + 1];
            dest[o + 2] = orig[o + 2];
          }
          dest[o + 3] = orig[o + 3];
        }
      };

      let visible = false;
      let inicio = 0;
      let ultimo = 0;
      let luz = 0; // último código encendido
      let frio = 0; // último código ya sin brillo
      observador = new IntersectionObserver(([en]) => { visible = en.isIntersecting; });
      observador.observe(contenedor);

      const cuadro = (ahora) => {
        if (!vivo) return;
        raf = requestAnimationFrame(cuadro);
        if (document.hidden || ahora - ultimo < 1000 / ONDA.fps) return;
        ultimo = ahora;
        if (!inicio && visible) inicio = ahora + ONDA.retardo * 1000;
        if (!inicio || ahora < inicio) return;
        const seg = (ahora - inicio) / 1000;
        const virtual = 1 + seg * codigosPorSegundo;
        const luzMeta = Math.min(CODIGO_MAX, Math.floor(virtual));
        const frioMeta = Math.min(CODIGO_MAX, Math.floor(virtual) - calor);
        let cambio = false;
        while (luz < luzMeta) { luz += 1; escribir(luz, true); cambio = true; }
        while (frio < frioMeta) { frio += 1; escribir(frio, false); cambio = true; }
        if (cambio) gPix.putImageData(salida, 0, 0);
        if (frio >= CODIGO_MAX) { cancelAnimationFrame(raf); vivo = false; } // terminó: nada más que hacer
      };
      raf = requestAnimationFrame(cuadro);
    } catch (error) {
      console.warn('[SESIM] La animación de la imagen fija no está disponible; se deja la imagen completa.', error);
      reajuste?.disconnect();
      lienzos.splice(0).forEach((c) => c.remove());
      if (vivo) alFallar?.();
    }
  })();

  return () => {
    vivo = false;
    cancelAnimationFrame(raf);
    observador?.disconnect();
    reajuste?.disconnect();
    lienzos.splice(0).forEach((c) => c.remove());
  };
}
