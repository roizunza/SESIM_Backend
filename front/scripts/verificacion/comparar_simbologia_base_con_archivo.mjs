// Compara la simbología que sirve la base (api.capa.simbologia, como anon = capas públicas) con el archivo de carga
// db/cargador/datos/simbologia_2026-12-07.json (el que cargó cargar_simbologia.py; el front ya no lo lee): (1) igualdad de contenido por capa (sin importar el orden de las claves del jsonb) y
// (2) que el resolutor del mapa dibuje lo mismo con ambos para cada clase de la capa (api.capa_clases, o las reglas del propio
// estilo si no se pasa). SOLO LECTURA: únicamente peticiones GET. No escribe nada.
//
// Uso, desde la carpeta front, con el backend alcanzable (túnel al puerto 8000):
//   node scripts/verificacion/comparar_simbologia_base_con_archivo.mjs [--env .env.vm.local] [--gateway http://localhost:8000]
//        [--archivo ../db/cargador/datos/simbologia_2026-12-07.json] [--base-json capas.json] [--clases-json clases.json]
//   (--base-json: lee [{id,simbologia}] de un archivo, sin red; --clases-json: [{id_capa,clases}] de api.capa_clases)
// Salida 0 = sin diferencias; 1 = diferencias; 2 = no se pudo leer.
import fs from 'node:fs';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const ENVF = arg('--env', '.env.local');
const archivoRuta = arg('--archivo', '../db/cargador/datos/simbologia_2026-12-07.json');
const baseJson = arg('--base-json', null);
const clasesJson = arg('--clases-json', null);
const leerEnv = (nombre) => {
  if (process.env[nombre]) return process.env[nombre].trim();
  const t = fs.existsSync(ENVF) ? fs.readFileSync(ENVF, 'utf8') : '';
  return (new RegExp(`^\\s*${nombre}\\s*=\\s*(.+?)\\s*$`, 'm').exec(t) ?? [])[1];
};
const gw = arg('--gateway', leerEnv('SESIM_GATEWAY') || 'http://localhost:8000');
const anon = leerEnv('VITE_SUPABASE_ANON_KEY') || leerEnv('ANON_KEY');

async function leer(ruta) {
  const filas = [];
  for (let d = 0; ; d += 1000) {
    const r = await fetch(`${gw}/rest/v1/${ruta}`, { method: 'GET', headers: { apikey: anon, Authorization: `Bearer ${anon}`, 'Accept-Profile': 'api', Range: `${d}-${d + 999}`, 'Range-Unit': 'items' }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`${ruta}: HTTP ${r.status} ${await r.text()}`);
    const p = await r.json(); filas.push(...p); if (p.length < 1000) return filas;
  }
}

const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const igual = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

let filas; let clases = new Map();
try {
  if (baseJson) {
    filas = JSON.parse(fs.readFileSync(baseJson, 'utf8'));
    if (clasesJson) clases = new Map(JSON.parse(fs.readFileSync(clasesJson, 'utf8')).map((c) => [c.id_capa, c.clases ?? []]));
  } else {
    if (!anon) { console.error(`Falta VITE_SUPABASE_ANON_KEY (en ${ENVF}) o la variable ANON_KEY.`); process.exit(2); }
    filas = await leer('capa?select=id,simbologia&order=id');
    clases = new Map((await leer('capa_clases?select=*&order=id_capa')).map((c) => [c.id_capa, c.clases ?? []]));
  }
} catch (e) { console.error(`No pude leer la base: ${e.message}`); process.exit(2); }
const archivo = JSON.parse(fs.readFileSync(archivoRuta, 'utf8'));
const { createSymbolResolver, resolveLegend } = await import('../../src/lib/qgisSymbology.ts');

const conEstilo = filas.filter((f) => f.simbologia && typeof f.simbologia === 'object' && Object.keys(f.simbologia).length > 0);
const sinEstilo = filas.filter((f) => !conEstilo.includes(f)).map((f) => f.id);
const soloBase = conEstilo.filter((f) => !(f.id in archivo)).map((f) => f.id);
const soloArchivo = Object.keys(archivo).filter((k) => !filas.some((f) => f.id === k));
const archivoSinBase = Object.keys(archivo).filter((k) => filas.some((f) => f.id === k && !conEstilo.includes(f)));
const difContenido = []; const difDibujo = []; let probadas = 0;
for (const f of conEstilo) {
  const a = archivo[f.id]; if (!a) continue;
  if (!igual(f.simbologia, a)) difContenido.push(f.id);
  const valores = clases.get(f.id) ?? (a.reglas ?? []).filter((r) => !r.catch_all).map((r) => r.valor);
  const prueba = [...new Set([...valores, '__valor_que_no_existe__'])];
  const rb = createSymbolResolver(f.simbologia); const ra = createSymbolResolver(a);
  for (const v of prueba) { probadas += 1; if (JSON.stringify(rb({ clasif: v })) !== JSON.stringify(ra({ clasif: v }))) { difDibujo.push(`${f.id}:${v}`); break; } }
  if (JSON.stringify(resolveLegend(f.simbologia)) !== JSON.stringify(resolveLegend(a))) difDibujo.push(`${f.id}:leyenda`);
}
console.log(`Capas leídas de la base: ${filas.length} · con estilo: ${conEstilo.length} · sin estilo ({}): ${sinEstilo.length}${sinEstilo.length ? ` (${sinEstilo.join(', ')})` : ''}`);
console.log(`Entradas del archivo: ${Object.keys(archivo).length}`);
console.log(`Contenido igual base/archivo: ${conEstilo.length - soloBase.length - difContenido.length} de ${conEstilo.length - soloBase.length} comparables`);
console.log(`Resolutor: ${probadas} valores de clase probados; diferencias de dibujo: ${difDibujo.length}`);
if (soloBase.length) console.log(`Con estilo en la base y sin entrada en el archivo: ${soloBase.join(', ')}`);
if (soloArchivo.length) console.log(`Entradas del archivo cuya capa no es visible con esta llave: ${soloArchivo.length}`);
if (archivoSinBase.length) console.log(`Capas con entrada en el archivo pero {} en la base: ${archivoSinBase.join(', ')}`);
if (difContenido.length) console.log(`DIFIERE contenido: ${difContenido.join(', ')}`);
if (difDibujo.length) console.log(`DIFIERE dibujo: ${difDibujo.join(', ')}`);
process.exit(difContenido.length || difDibujo.length ? 1 : 0);
