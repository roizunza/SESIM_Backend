/*
 * Satélite de la imagen fija de la portada (equipos SIN WebGL2). 22-dic-2026.
 *
 * El mapa en vivo (MapaHeroVivo.jsx) dibuja el satélite de Esri con WebGL. Aquí, sin WebGL, los mismos mosaicos se piden como <img> normales
 * (el navegador de la persona los baja directo de Esri, igual que en el mapa en vivo y en el geovisor; no se guardan ni se redistribuyen)
 * y se colocan con UNA transformación CSS matrix3d: la vista inclinada sobre un plano es una homografía, así que basta una matriz de 3×3
 * por vista (la calcula scripts/datos/12b_empaquetar_hero_estatico.py y queda en hero-estatico-sat.json).
 * Encima va la «capa» (hero-estatico-<vista>-capa.webp: DEM translúcido, borde, exterior plano, localidades y red vial), que tapa todo lo que
 * se sale del recuadro. Si algún mosaico no llega, simplemente no aparece: debajo queda la imagen fija sin satélite.
 */

/** Esri World Imagery y su atenuado (los mismos valores en el mapa en vivo y aquí). */
export const SATELITE = {
  teselas: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
  maxzoom: 10,
  saturacion: -0.1, // 90 % de la saturación original
  brillo: 0.95, // 95 % del brillo
  atribucion: 'Imágenes © Esri, Maxar, Earthstar Geographics y la comunidad de usuarios de GIS',
};
export const FILTRO_SATELITE = `saturate(${1 + SATELITE.saturacion}) brightness(${SATELITE.brillo})`;

const TAM = 256;
const MAX_MOSAICOS = 60;
const rad = (g) => (g * Math.PI) / 180;

/** Píxel de Mercator (mundo, a nivel z) de un punto lon/lat. */
export function mercator(lon, lat, z) {
  const n = TAM * 2 ** z;
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(rad(lat)) + 1 / Math.cos(rad(lat))) / Math.PI) / 2) * n];
}

function invertir(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}
const proyectar = (m, x, y) => { const w = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w]; };

/** Mosaicos (x, y) del nivel z que cubren la parte de la imagen que se ve DENTRO del recuadro del relieve. */
export function mosaicosVisibles(meta, vm) {
  const { z, ancho, alto, origen, H } = vm;
  const l = meta.limites;
  const inv = invertir(H);
  const esq = [[0, 0], [ancho, 0], [ancho, alto], [0, alto]].map(([x, y]) => proyectar(inv, x, y));
  const [ox, oy] = origen;
  const xs = esq.map((p) => p[0] + ox), ys = esq.map((p) => p[1] + oy);
  const [bx0, by0] = mercator(l.o, l.n, z), [bx1, by1] = mercator(l.e, l.s, z);
  const x0 = Math.max(Math.min(...xs), bx0), x1 = Math.min(Math.max(...xs), bx1);
  const y0 = Math.max(Math.min(...ys), by0), y1 = Math.min(Math.max(...ys), by1);
  if (x1 <= x0 || y1 <= y0) return null;
  const t = { x0: Math.floor(x0 / TAM), x1: Math.floor((x1 - 1e-6) / TAM), y0: Math.floor(y0 / TAM), y1: Math.floor((y1 - 1e-6) / TAM) };
  return (t.x1 - t.x0 + 1) * (t.y1 - t.y0 + 1) <= MAX_MOSAICOS ? t : null;
}

/** matrix3d de CSS para una homografía 3×3 (fila por fila) aplicada con origen (0, 0). */
export function matrix3d(m) {
  return `matrix3d(${m[0]},${m[3]},0,${m[6]},${m[1]},${m[4]},0,${m[7]},0,0,1,0,${m[2]},${m[5]},0,${m[8]})`;
}

/**
 * Monta los mosaicos dentro de `vista` (el elemento de ancho × alto = píxeles de la imagen horneada). Devuelve { quitar, mosaicos }.
 * @param {(n: number) => void} alCargar  se llama con el número de mosaicos ya cargados (para mostrar el crédito de Esri)
 */
export function montarSatelite(vista, meta, vm, alCargar) {
  const t = mosaicosVisibles(meta, vm);
  if (!t) return { quitar: () => {}, mosaicos: 0 };
  const { z, origen, H } = vm;
  const filtro = document.createElement('div');
  filtro.className = 'mapa-hero__sat';
  filtro.setAttribute('aria-hidden', 'true');
  filtro.style.filter = FILTRO_SATELITE;
  const plano = document.createElement('div');
  plano.className = 'mapa-hero__sat-plano';
  const cols = t.x1 - t.x0 + 1, filas = t.y1 - t.y0 + 1;
  plano.style.width = `${cols * TAM}px`;
  plano.style.height = `${filas * TAM}px`;
  // (u, v) del plano = mundo − esquina del primer mosaico; H trabaja con mundo − origen: se compone con la traslación entre ambos.
  const dx = t.x0 * TAM - origen[0], dy = t.y0 * TAM - origen[1];
  const M = [H[0], H[1], H[0] * dx + H[1] * dy + H[2], H[3], H[4], H[3] * dx + H[4] * dy + H[5], H[6], H[7], H[6] * dx + H[7] * dy + H[8]];
  plano.style.transform = matrix3d(M);
  filtro.appendChild(plano);
  vista.insertBefore(filtro, vista.firstChild);
  let cargados = 0;
  const n = 2 ** z;
  for (let ty = t.y0; ty <= t.y1; ty += 1) {
    for (let tx = t.x0; tx <= t.x1; tx += 1) {
      if (ty < 0 || ty >= n) continue;
      const img = new Image();
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      img.className = 'mapa-hero__sat-mosaico';
      img.style.left = `${(tx - t.x0) * TAM}px`;
      img.style.top = `${(ty - t.y0) * TAM}px`;
      img.onload = () => { img.style.opacity = '1'; cargados += 1; alCargar?.(cargados); };
      img.onerror = () => img.remove();
      img.src = SATELITE.teselas[0].replace('{z}', z).replace('{x}', ((tx % n) + n) % n).replace('{y}', ty);
      plano.appendChild(img);
    }
  }
  return { quitar: () => filtro.remove(), mosaicos: cols * filas };
}
