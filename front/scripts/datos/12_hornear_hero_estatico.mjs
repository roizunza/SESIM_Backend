#!/usr/bin/env node
/**
 * Imágenes fijas del hero para equipos SIN WebGL2 (portada oscura, 22-dic-2026), PASO 1 de 2: capturas crudas.
 *
 * El mapa de la portada (MapaHeroVivo.jsx) necesita WebGL2. En los equipos que no lo tienen (aceleración gráfica apagada, controlador viejo,
 * escritorio remoto, VM…) la portada muestra la misma vista (perspectiva, relieve, mar, red vial y localidades) como imagen y la ANIMA con un lienzo 2D
 * (animarEstatico.js): la red sale de las localidades urbanas mayores hacia la periferia. NO contienen imagen satelital de Esri (los mosaicos no se guardan
 * ni se redistribuyen): solo el relieve del DEM + OSM.
 *
 * Por cada ancho (amplio 1920, medio 1100, móvil 480) captura, con el mapa en vivo:
 *   <vista>-completa.png   la vista con la red vial completa,
 *   <vista>-base.png       la misma vista SIN red vial (con localidades),
 *   <vista>-tiempo.png     cada tramo de la red pintado con su momento de encendido (canal rojo: 1 a 254),
 * y medidas.json con el tamaño real del mapa en cada vista. Después hay que correr  12b_empaquetar_hero_estatico.py  (paso 2).
 *
 * Requiere Playwright (no es dependencia del proyecto: `npx playwright install chromium` en una carpeta aparte) y la portada corriendo con
 * `npm run dev` (en desarrollo el mapa queda en window.sesimMapa; en una compilación hace falta VITE_HORNEAR=1).
 *
 * Uso (desde front/):   node scripts/datos/12_hornear_hero_estatico.mjs http://localhost:5173 scripts/datos/_hornear_tmp
 *                       python scripts/datos/12b_empaquetar_hero_estatico.py scripts/datos/_hornear_tmp public/sesim/hero
 * Si cambian los colores del mapa (--mapa-*), el relieve o la red vial, hay que volver a correrlos.
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';

const [, , base = 'http://localhost:5173', salida = 'scripts/datos/_hornear_tmp'] = process.argv;
mkdirSync(salida, { recursive: true });
const VISTAS = [
  { nombre: 'amplio', ancho: 1920, alto: 1000 },
  { nombre: 'medio', ancho: 1100, alto: 900 },
  { nombre: 'movil', ancho: 480, alto: 900 },
];
const OCULTAR = 'body *{visibility:hidden!important} .portada__mapa,.portada__mapa *{visibility:visible!important} .mapa-hero__velo,.maplibregl-control-container,.mapa-hero__reiniciar,.mapa-hero__controles,.mapa-hero__credito{display:none!important}';
const medidas = {};
const puntos = {};
// Opacidad del DEM sobre el satélite: se lee de MapaHeroVivo.jsx (ejecutar desde front/).
const OPACIDAD = Number(/const SOMBREADO_OPACIDAD = ([0-9.]+)/.exec(readFileSync('src/components/inicio/MapaHeroVivo.jsx', 'utf8'))[1]);
// Puntos de referencia (lon/lat → píxel de pantalla) para calcular la homografía con la que 12b coloca los mosaicos del satélite sobre la imagen fija:
// las 4 esquinas del recuadro del relieve (LIMITES de MapaHeroVivo.jsx) más 4 puntos de comprobación dentro de Campeche.
const REFERENCIAS = [[-93.25, 21.6], [-88.35, 21.6], [-88.35, 17.0], [-93.25, 17.0], [-90.8, 19.2], [-89.5, 18.3], [-92.2, 20.4], [-91.0, 18.0]];
const navegador = await chromium.launch();
for (const v of VISTAS) {
  const ctx = await navegador.newContext({ viewport: { width: v.ancho, height: v.alto }, deviceScaleFactor: 1, reducedMotion: 'reduce', ...(v.ancho < 500 ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.route(/arcgisonline|fonts\.(googleapis|gstatic)/, (r) => r.abort()); // sin satélite en las imágenes fijas
  const pagina = await ctx.newPage();
  await pagina.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await pagina.waitForSelector('.mapa-hero--listo', { timeout: 30000 });
  await pagina.waitForFunction(() => !!window.sesimMapa, null, { timeout: 5000 });
  await pagina.waitForTimeout(4000);
  await pagina.addStyleTag({ content: OCULTAR });
  const marco = pagina.locator('.mapa-hero');
  const quieto = () => pagina.evaluate(() => new Promise((r) => { const m = window.sesimMapa; m.once('idle', r); m.triggerRepaint(); }));

  // 1) completa (con «reducir movimiento» la red aparece completa)
  await pagina.waitForTimeout(800);
  writeFileSync(`${salida}/${v.nombre}-completa.png`, await marco.screenshot({ type: 'png' }));

  // 2) medidas reales del mapa (el alto del recuadro puede ser fraccionario: el empaquetador recorta a este tamaño)
  medidas[v.nombre] = await pagina.evaluate(() => { const caja = window.sesimMapa.getContainer().getBoundingClientRect(); return { ancho: Math.round(caja.width), alto: Math.round(caja.height) }; });

  // 2b) puntos de referencia de la cámara (la vista inicial, sin tocar nada)
  puntos[v.nombre] = await pagina.evaluate((refs) => refs.map(([lon, lat]) => { const p = window.sesimMapa.project([lon, lat]); return { lon, lat, x: p.x, y: p.y }; }), REFERENCIAS);

  // 2c) CAPA: lo que se dibuja ENCIMA del satélite (DEM translúcido, fundido del borde, exterior plano, localidades y —en la «completa»— la red vial).
  //     No se puede capturar con transparencia, así que se captura sobre negro y sobre blanco; 12b despeja color y alfa de cada píxel.
  const capa = async (nombre) => {
    const fondoOriginal = await pagina.evaluate((op) => {
      const m = window.sesimMapa; const f = m.getPaintProperty('fondo', 'background-color');
      for (const id of ['relieve', 'satelite', 'contexto']) m.setLayoutProperty(id, 'visibility', 'none');
      m.setPaintProperty('sombreado', 'raster-opacity', op);
      return f;
    }, OPACIDAD);
    for (const [clave, color] of [['negro', '#000000'], ['blanco', '#ffffff']]) {
      await pagina.evaluate((c) => window.sesimMapa.setPaintProperty('fondo', 'background-color', c), color);
      await quieto(); await pagina.waitForTimeout(500);
      writeFileSync(`${salida}/${v.nombre}-${nombre}-${clave}.png`, await marco.screenshot({ type: 'png' }));
    }
    await pagina.evaluate((f) => {
      const m = window.sesimMapa;
      m.setPaintProperty('fondo', 'background-color', f); m.setPaintProperty('sombreado', 'raster-opacity', 0);
      for (const id of ['relieve', 'contexto']) m.setLayoutProperty(id, 'visibility', 'visible');
    }, fondoOriginal);
    await quieto(); await pagina.waitForTimeout(300);
  };
  await capa('capa-completa');

  // 3) base: sin red vial (ni sombra ni resplandor)
  await pagina.evaluate(() => {
    const m = window.sesimMapa;
    for (const id of ['via-sombra', 'via-frente-c', 'via-frente-b', 'via-frente-a', 'via-c', 'via-b', 'via-a']) m.setPaintProperty(id, 'line-opacity', 0);
  });
  await quieto();
  await pagina.waitForTimeout(500);
  writeFileSync(`${salida}/${v.nombre}-base.png`, await marco.screenshot({ type: 'png' }));
  await capa('capa-base'); // 3b) la misma capa sin red vial (la animación enciende la red sobre esta)

  // 4) tiempo: solo la red, sin antialias de color ni transparencia; el rojo = momento de encendido (s / tmax → 1..254)
  const tmax = await pagina.evaluate(async () => (await fetch('/sesim/hero/red_vial_onda.json').then((r) => r.json())).tmax);
  await pagina.evaluate((tm) => {
    const m = window.sesimMapa;
    for (const id of ['relieve', 'satelite', 'sombreado', 'borde', 'exterior-mar', 'exterior-tierra', 'contexto', 'loc-rural-halo', 'loc-rural', 'loc-urbana-halo', 'loc-urbana']) m.setLayoutProperty(id, 'visibility', 'none');
    m.setPaintProperty('fondo', 'background-color', '#000000');
    for (const id of ['via-c', 'via-b', 'via-a']) {
      m.setPaintProperty(id, 'line-opacity', 1);
      m.setPaintProperty(id, 'line-color', ['rgb', ['+', 1, ['round', ['*', 253, ['min', 1, ['/', ['get', 's'], tm]]]]], 0, 0]);
    }
  }, tmax);
  await quieto();
  await pagina.waitForTimeout(500);
  writeFileSync(`${salida}/${v.nombre}-tiempo.png`, await marco.screenshot({ type: 'png' }));
  console.log('listo', v.nombre, JSON.stringify({ tmax, ...medidas[v.nombre] }));
  await ctx.close();
}
writeFileSync(`${salida}/medidas.json`, JSON.stringify(medidas));
writeFileSync(`${salida}/puntos.json`, JSON.stringify(puntos));
await navegador.close();
