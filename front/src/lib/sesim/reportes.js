/**
 * Reportes del Auditor (R1 bitácora, R2 expediente, R3 corte del catálogo): CSV, XLSX y PDF.
 * Módulo puro (sin React ni red) salvo `descargarReporte`. Todo reporte lleva:
 *   · cabecera (quién lo generó, cuándo, filtros, alcance, origen, número de registros);
 *   · huella SHA-256 de los datos (se calcula en el navegador; sirve para comprobar después que el archivo no cambió);
 *   · aviso explícito si la consulta llegó al tope de filas («Reporte incompleto») o si salieron 0 registros.
 * Un reporte nunca se corta en silencio.
 */

/** Tope de filas que se pide al servidor por fuente (el mismo que usa la Trazabilidad). */
export const TOPE_FILAS = 5000;

const enc = new TextEncoder();

export async function sha256Hex(texto) {
  const h = await globalThis.crypto.subtle.digest('SHA-256', enc.encode(texto));
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const limpio = (v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ').trim();
/** Texto canónico de los datos (encabezados y filas): es lo que se firma con la huella. */
export const textoCanonico = (columnas, filas) => [columnas, ...filas].map((f) => f.map(limpio).join('\t')).join('\n');

export const fechaHora = (d) => d.toLocaleString('es-MX', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

/**
 * @param {object} p
 * @param {string} p.codigo        R1 | R2 | R3
 * @param {string} p.titulo
 * @param {string} p.generadoPor   «Auditor · Nombre»
 * @param {Date}   [p.ahora]
 * @param {string[]} [p.filtros]   texto legible de cada filtro aplicado
 * @param {string} p.alcance
 * @param {string} p.origen
 * @param {string[]} p.columnas
 * @param {Array<Array<string|number|null>>} p.filas
 * @param {string[]} [p.topes]     fuentes que llegaron al tope (texto): vacío si ninguna
 * @param {string[]} [p.fallas]   fuentes que no se pudieron leer (el reporte queda marcado como incompleto)
 * @param {Array<[string,string]>} [p.extra] pares adicionales para la cabecera
 * @param {number|null} [p.particion] índice de la columna por la que el XLSX reparte los datos en hojas (p. ej. «Tipo»)
 * @param {number[]|null} [p.pdfColumnas] índices de las columnas que se IMPRIMEN en el PDF (por omisión, todas). Solo para tablas muy anchas:
 *        el PDF lo dice en una línea, y el XLSX y el CSV siguen llevando todas las columnas. La huella es siempre la de la tabla completa.
 */
export async function construirReporte({ codigo, titulo, generadoPor, ahora = new Date(), filtros = [], alcance, origen, columnas, filas, topes = [], fallas = [], extra = [], particion = null, pdfColumnas = null }) {
  const datos = filas.map((f) => columnas.map((_, i) => limpio(f[i])));
  const huella = await sha256Hex(textoCanonico(columnas, datos));
  const n = datos.length;
  const avisos = [];
  if (topes.length) avisos.push(`Reporte incompleto por tope de filas: ${topes.join('; ')}. Puede haber más registros; acota los filtros (por ejemplo el rango de fechas) y vuelve a generarlo.`);
  if (fallas.length) avisos.push(`Reporte incompleto: no se pudo leer ${fallas.join('; ')}.`);
  if (n === 0) avisos.push('0 registros: no hay datos que cumplan los filtros indicados. Este archivo se generó igual para que conste la consulta.');
  const cabecera = [
    ['Reporte', `${codigo} · ${titulo}`],
    ['Generado por', generadoPor],
    ['Fecha y hora', `${fechaHora(ahora)} (hora del navegador) · ${ahora.toISOString()} (UTC)`],
    ['Filtros', filtros.length ? filtros.join(' · ') : 'ninguno'],
    ['Alcance', alcance],
    ['Origen de los datos', origen],
    ...extra,
    ['Registros', topes.length ? `${n} (tope)` : String(n)],
  ];
  return { codigo, titulo, generado: ahora.toISOString(), cabecera, columnas, filas: datos, avisos, huella, n, incompleto: topes.length > 0 || fallas.length > 0, particion, pdfColumnas };
}

/* ───────── CSV ───────── */
const celda = (v) => {
  const t = limpio(v);
  return /[",;]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
/** CSV con la cabecera arriba, los datos al centro y el control en las últimas líneas. */
export function aCsvReporte(rep) {
  const L = [];
  rep.cabecera.forEach(([k, v]) => L.push([k, v].map(celda).join(',')));
  rep.avisos.forEach((a) => L.push(['AVISO', a].map(celda).join(',')));
  L.push('');
  L.push(rep.columnas.map(celda).join(','));
  rep.filas.forEach((f) => L.push(f.map(celda).join(',')));
  L.push('');
  L.push(['CONTROL', 'SHA-256 de los datos', rep.huella].map(celda).join(','));
  L.push(['CONTROL', 'Registros', rep.n].map(celda).join(','));
  return L.join('\n');
}

/* ───────── XLSX (hojas para exportarTablero.descargarXlsx) ───────── */
export function hojasXlsx(rep) {
  let datos = [{ nombre: 'Datos', filas: [rep.columnas, ...rep.filas] }];
  if (rep.particion !== null && rep.particion !== undefined && rep.n > 0) {
    const grupos = new Map();
    rep.filas.forEach((f) => { const k = f[rep.particion] || 'Sin valor'; grupos.set(k, [...(grupos.get(k) ?? []), f]); });
    datos = [...grupos.entries()].map(([k, fs]) => ({ nombre: String(k).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), filas: [rep.columnas, ...fs] }));
  }
  return [
    ...datos,
    {
      nombre: 'Control',
      filas: [['Dato', 'Valor'], ...rep.cabecera, ...rep.avisos.map((a) => ['Aviso', a]), ['SHA-256 de los datos', rep.huella]], // «Registros» ya viene en la cabecera (con «(tope)» si el reporte está incompleto)
    },
  ];
}

/* ───────── PDF de texto (Courier, A4 apaisado), sin dependencias ───────── */
const WIN = { 0x20ac: 0x80, 0x2013: 0x96, 0x2014: 0x97, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2026: 0x85, 0x2194: 0x3c };
function winAnsi(texto) {
  const out = [];
  for (const ch of texto) {
    const c = ch.codePointAt(0);
    let b;
    if (c === 0x2194) { out.push(0x3c, 0x2d, 0x3e); continue; } // ↔ → <->
    if (c === 0x2192) { out.push(0x2d, 0x3e); continue; } // → → ->
    if (c < 0x100 && (c >= 0x20 || c === 9)) b = c === 9 ? 0x20 : c;
    else b = WIN[c] ?? 0x3f;
    out.push(b);
  }
  return Uint8Array.from(out);
}
const asc = (t) => Uint8Array.from([...t].map((c) => c.charCodeAt(0) & 0xff)); // estructura del PDF (solo ASCII)
const escPdf = (bytes) => {
  const r = [];
  for (const b of bytes) { if (b === 0x28 || b === 0x29 || b === 0x5c) r.push(0x5c); r.push(b); }
  return Uint8Array.from(r);
};

const PAG = { ancho: 842, alto: 595, margen: 36, tam: 8, interlinea: 10.5 };
const CHAR = PAG.tam * 0.6;
const MAX_CHARS = Math.floor((PAG.ancho - 2 * PAG.margen) / CHAR);
/** Mayor largo de palabra que anchosColumnas intenta no partir (las más largas, como rutas o claves, sí se parten con guion). */
const PISO_PALABRA = 16;

/**
 * Parte una palabra más larga que `ancho` sin trozos de una o dos letras:
 *  · si trae separadores (guion, guion bajo, diagonal, punto o dos puntos: claves, rutas, UUID), corta DESPUÉS de un separador y agrupa los
 *    tramos de a tantos como quepan («86820eb2-38aa-4864-» / «abe8-b7b65f8922f9»), sin agregar más guiones;
 *  · si un tramo sigue siendo más largo que `ancho` (o no hay separadores), lo parte en trozos de tamaño parejo con guion al final de cada trozo
 *    menos el último («Administrador» en 9 → «Adminis-» / «trador», no «Administra» / «d» / «or»).
 * Ningún trozo mide más de `ancho`. Si el ancho es demasiado angosto para guion (≤ 3), corta a secas.
 */
function partirPalabra(p, ancho) {
  if (ancho <= 3) { const r = []; for (let i = 0; i < p.length; i += Math.max(1, ancho)) r.push(p.slice(i, i + Math.max(1, ancho))); return r; }
  const parejos = (t) => { // trozos de tamaño parejo con guion
    const k = Math.ceil(t.length / (ancho - 1)); const r = []; let i = 0;
    for (let j = 0; j < k; j += 1) { const n = Math.ceil((t.length - i) / (k - j)); r.push(t.slice(i, i + n) + (j < k - 1 ? '-' : '')); i += n; }
    return r;
  };
  const tramos = p.match(/[^-_/.:]*[-_/.:]?/g).filter(Boolean);
  const r = []; let cur = '';
  for (const t of tramos) {
    if (t.length > ancho) { if (cur) { r.push(cur); cur = ''; } const q = parejos(t); cur = q.pop(); r.push(...q); } // el último trozo queda abierto para seguir agrupando
    else if (cur.length + t.length <= ancho) cur += t;
    else { r.push(cur); cur = t; }
  }
  if (cur) r.push(cur);
  return r;
}

/** Parte un texto en líneas de a lo más `ancho` caracteres (por palabras; las palabras más largas que `ancho` se parten con guion, en trozos parejos). */
export function envolver(texto, ancho) {
  const t = limpio(texto);
  if (!t) return [''];
  const out = []; let linea = '';
  for (const pal of t.split(' ')) {
    let p = pal;
    if (p.length > ancho) {
      if (linea) { out.push(linea); linea = ''; }
      const trozos = partirPalabra(p, ancho);
      p = trozos.pop(); out.push(...trozos);
    }
    if (!linea) linea = p;
    else if (linea.length + 1 + p.length <= ancho) linea += ` ${p}`;
    else { out.push(linea); linea = p; }
  }
  if (linea) out.push(linea);
  return out;
}

/**
 * Anchos de columna en caracteres: proporcionales al contenido, de modo que la tabla cabe en el ancho de la página.
 * `cuantil` 1 (por omisión) reserva el largo del texto más largo; con 0.9 las pocas celdas muy largas se parten en más líneas
 * en vez de ensanchar la columna para todas las filas (solo lo usa la vista impresa de las tablas anchas).
 */
export function anchosColumnas(columnas, filas, maximo = MAX_CHARS, cuantil = 1) {
  const largo = (i) => {
    const ls = filas.slice(0, 200).map((f) => limpio(f[i]).length).sort((a, b) => a - b);
    return ls.length ? ls[Math.min(ls.length - 1, Math.floor(cuantil * (ls.length - 1)))] : 0;
  };
  const w = columnas.map((c, i) => Math.min(48, Math.max(c.length, 6, largo(i))));
  // Piso de cada columna: la palabra más larga (hasta PISO_PALABRA letras) de su encabezado y sus celdas, para no partir palabras normales
  // («Administrador», «instrumentos») en pedacitos mientras haya de dónde quitar espacio a otras columnas.
  const palabra = (t) => Math.max(0, ...limpio(t).split(' ').map((x) => x.length));
  const piso = columnas.map((c, i) => Math.min(PISO_PALABRA, Math.max(6, palabra(c), ...filas.slice(0, 200).map((f) => palabra(f[i])))));
  // Con cuantil < 1 el ancho puede quedar por debajo de la palabra más larga («Accgir01» en 7): se sube al piso y, si no cabe, el ciclo de abajo lo vuelve a bajar.
  piso.forEach((x, i) => { if (w[i] < x) w[i] = x; });
  const sep = 2 * (columnas.length - 1);
  const suma = () => w.reduce((s, x) => s + x, 0) + sep;
  for (const suelo of [piso, columnas.map(() => 6)]) {
    while (suma() > maximo) {
      let i = -1;
      w.forEach((x, j) => { if (x > suelo[j] && (i < 0 || x > w[i])) i = j; });
      if (i < 0) break;
      w[i] -= 1;
    }
  }
  return w;
}

export function pdfDeReporte(rep) {
  const lineas = []; // { t, neg, tam, enc } · enc = línea del encabezado de la tabla (se repite en cada página)
  const push = (t, neg = false, tam = PAG.tam, enc = false) => lineas.push({ t, neg, tam, enc });
  push(rep.titulo.toUpperCase(), true, 12);
  push('SESIM · Sistema Estatal para el Seguimiento de Indicadores de Movilidad y Seguridad Vial', false);
  push('');
  const ancho = Math.min(36, Math.max(24, ...rep.cabecera.map(([k]) => k.length + 2)));
  for (const [k, v] of rep.cabecera) {
    const ls = envolver(v, MAX_CHARS - ancho);
    ls.forEach((l, i) => push(`${i === 0 ? `${k}:`.padEnd(ancho) : ' '.repeat(ancho)}${l}`));
  }
  push('');
  rep.avisos.forEach((a) => envolver(`*** AVISO: ${a}`, MAX_CHARS).forEach((l) => push(l, true)));
  if (rep.avisos.length) push('');
  // Tabla ancha: el PDF imprime solo las columnas indicadas (las demás están en el XLSX y el CSV); se dice con todas sus letras.
  const idx = rep.pdfColumnas?.length ? rep.pdfColumnas : rep.columnas.map((_, i) => i);
  const columnasPdf = idx.map((i) => rep.columnas[i]);
  const filasPdf = rep.filas.map((f) => idx.map((i) => f[i]));
  if (idx.length < rep.columnas.length) {
    const fuera = rep.columnas.filter((_, i) => !idx.includes(i));
    envolver(`Vista impresa: este PDF imprime ${idx.length} de las ${rep.columnas.length} columnas. No se imprimen: ${fuera.join(', ')}. El XLSX y el CSV de este mismo reporte las traen todas; la huella SHA-256 es la de la tabla completa.`, MAX_CHARS).forEach((l) => push(l, true));
    push('');
  }
  const w = anchosColumnas(columnasPdf, filasPdf, MAX_CHARS, idx.length < rep.columnas.length ? 0.9 : 1);
  const fila = (cels, neg, enc = false) => {
    const partes = cels.map((c, i) => envolver(c, w[i]));
    const alto = Math.max(...partes.map((p) => p.length));
    for (let k = 0; k < alto; k += 1) push(partes.map((p, i) => (p[k] ?? '').padEnd(w[i])).join('  ').trimEnd(), neg, PAG.tam, enc);
  };
  const encabezado = () => { fila(columnasPdf, true, true); push('-'.repeat(Math.min(MAX_CHARS, w.reduce((s, x) => s + x, 0) + 2 * (w.length - 1))), false, PAG.tam, true); };
  if (rep.n > 0) { lineas.push({ marca: 'tabla' }); encabezado(); filasPdf.forEach((f) => fila(f, false)); lineas.push({ marca: 'fin' }); }
  push('');
  push('CONTROL DE INTEGRIDAD', true);
  push(`SHA-256 de los datos de este reporte: ${rep.huella.slice(0, 32)}`);
  push(`${' '.repeat(38)}${rep.huella.slice(32)}`);
  push(`Registros: ${rep.n}${rep.incompleto ? ' (tope: reporte incompleto)' : ''}`);
  push('Para comprobar que el archivo no cambió, se vuelve a calcular la huella sobre los datos y se compara.');

  // Paginado: la fila del encabezado de tabla se repite al inicio de cada página.
  const util = PAG.alto - 2 * PAG.margen - 14;
  const lineasPorPagina = Math.floor(util / PAG.interlinea);
  const encab = lineas.filter((l) => l.enc);
  const paginas = [[]]; let enTabla = false;
  for (const l of lineas) {
    if (l.marca) { enTabla = l.marca === 'tabla'; continue; }
    if (paginas[paginas.length - 1].length >= lineasPorPagina) paginas.push(enTabla && !l.enc ? [...encab] : []);
    paginas[paginas.length - 1].push(l);
  }
  const total = paginas.length;

  const partes = []; const offs = []; let largo = 0;
  const poner = (x) => { const b = typeof x === 'string' ? asc(x) : x; partes.push(b); largo += b.length; };
  const objeto = (n, cuerpo) => { offs[n] = largo; poner(`${n} 0 obj\n`); poner(cuerpo); poner('\nendobj\n'); };
  const NF = 4; // 1 catálogo, 2 páginas, 3 y 4 fuentes; luego (página, contenido) por cada página
  poner('%PDF-1.4\n');
  objeto(1, '<< /Type /Catalog /Pages 2 0 R >>');
  objeto(2, `<< /Type /Pages /Kids [${paginas.map((_, i) => `${NF + 1 + 2 * i} 0 R`).join(' ')}] /Count ${total} >>`);
  objeto(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
  objeto(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>');
  paginas.forEach((ls, i) => {
    let y = PAG.alto - PAG.margen - 8;
    const trozos = [];
    const texto = (t, x, yy, neg, tam) => {
      trozos.push(asc(`BT /${neg ? 'F2' : 'F1'} ${tam} Tf 1 0 0 1 ${x} ${yy.toFixed(2)} Tm (`), escPdf(winAnsi(t)), asc(') Tj ET\n'));
    };
    ls.forEach((l) => { texto(l.t, PAG.margen, y, l.neg, l.tam); y -= l.tam > PAG.tam ? l.tam + 3 : PAG.interlinea; });
    texto(`${rep.codigo} · ${rep.titulo} · SHA-256 ${rep.huella.slice(0, 16)}…`, PAG.margen, PAG.margen - 6, false, 7);
    texto(`Página ${i + 1} de ${total}`, PAG.ancho - PAG.margen - `Página ${i + 1} de ${total}`.length * (7 * 0.6), PAG.margen - 6, false, 7);
    const flujo = Uint8Array.from(trozos.flatMap((x) => [...x]));
    objeto(NF + 1 + 2 * i, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAG.ancho} ${PAG.alto}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${NF + 2 + 2 * i} 0 R >>`);
    offs[NF + 2 + 2 * i] = largo;
    poner(`${NF + 2 + 2 * i} 0 obj\n<< /Length ${flujo.length} >>\nstream\n`); poner(flujo); poner('\nendstream\nendobj\n');
  });
  const nObj = NF + 2 * total;
  const xref = largo;
  poner(`xref\n0 ${nObj + 1}\n0000000000 65535 f \n${Array.from({ length: nObj }, (_, k) => `${String(offs[k + 1]).padStart(10, '0')} 00000 n \n`).join('')}`);
  poner(`trailer\n<< /Size ${nObj + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return Uint8Array.from(partes.flatMap((b) => [...b]));
}

/* ───────── descarga (navegador) ───────── */
const slug = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const guardar = (blob, nombre) => {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: nombre });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
};
/** Fecha (YYYY-MM-DD) del instante `iso` en la hora de Ciudad de México: de noche en México el día UTC ya es el siguiente, y el archivo debe llevar el del reloj de quien lo genera. */
export const fechaArchivo = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
export const nombreArchivo = (rep, ext) => `${rep.codigo.toLowerCase()}_${slug(rep.titulo)}_${fechaArchivo(rep.generado)}.${ext}`;

export async function descargarReporte(rep, formato) {
  if (formato === 'csv') return guardar(new Blob([`﻿${aCsvReporte(rep)}`], { type: 'text/csv;charset=utf-8' }), nombreArchivo(rep, 'csv'));
  if (formato === 'pdf') return guardar(new Blob([pdfDeReporte(rep)], { type: 'application/pdf' }), nombreArchivo(rep, 'pdf'));
  if (formato === 'xlsx') {
    const { descargarXlsx } = await import('./exportarTablero');
    return descargarXlsx(hojasXlsx(rep), nombreArchivo(rep, 'xlsx'));
  }
  throw new Error(`Formato no soportado: ${formato}`);
}
