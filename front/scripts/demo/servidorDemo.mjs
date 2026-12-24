/**
 * Backend de demostración en memoria: imita el contrato que el front consume del backend SESIM
 * (GoTrue, PostgREST del esquema `api`, funciones `api.fn_*` y servicio-procesos) sin Docker.
 *
 * Lo usan:
 *  · `npm run demo` / `npm run demo:preview` (vite.config.js lo monta en /supabase y /procesos);
 *  · las pruebas del cliente (scripts/mock-backend.mjs).
 *
 * Los catálogos salen de scripts/demo/datos_demo.json (generado de las migraciones de datos del
 * backend con scripts/datos/07_exportar_datos_demostracion.py). Todo lo que se escribe vive en la
 * memoria del proceso y se pierde al detenerlo. Verifica la firma HS256 de los JWT como el real.
 */
import crypto from 'node:crypto';

const ROLES = ['capturista', 'administrador', 'administrador_titular', 'auditor'];
const VIGENCIA_INVITACION_DIAS = 7;

const b64u = (x) => Buffer.from(x).toString('base64url');
const ahoraIso = () => new Date().toISOString();
/** Como `btrim(x, E' \t\r\n')` de la base: vacío = null. */
const recortar = (x) => String(x ?? '').replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '') || null;

/** Hoy y el día de un instante en la zona de la base (core.hoy_mx): America/Mexico_City, como 'YYYY-MM-DD'. */
const diaMx = (instante) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(instante);
const sumarDia = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/**
 * Unidades territoriales de la demostración (las 13 de la base más «Estado de Campeche», 04), con las columnas de api.unidad_territorial.
 * datos_demo.json no las trae; sin ellas el cajón «Datos» no puede armar su matriz.
 */
const MUNICIPIOS_DEMO = [['04001', 'Calkiní'], ['04002', 'Campeche'], ['04003', 'Carmen'], ['04004', 'Champotón'], ['04005', 'Hecelchakán'], ['04006', 'Hopelchén'], ['04007', 'Palizada'],
  ['04008', 'Tenabo'], ['04009', 'Escárcega'], ['04010', 'Calakmul'], ['04011', 'Candelaria'], ['04012', 'Seybaplaya'], ['04013', 'Dzitbalché']];
const unidadesDemo = () => [
  { id: '04', id_padre: null, nivel: 'estado', cve_ent: '04', nom_ent: 'Campeche', cve_mun: '000', nom_mun: 'Estado de Campeche', cve_loc: '0000', nom_loc: 'Estado de Campeche', pob_tot: null, cvegeo: '04', activo: true },
  ...MUNICIPIOS_DEMO.map(([id, nom]) => ({ id, id_padre: null, nivel: 'municipio', cve_ent: '04', nom_ent: 'Campeche', cve_mun: id.slice(2), nom_mun: nom, cve_loc: '0000', nom_loc: 'Total del municipio', pob_tot: null, cvegeo: id, activo: true })),
];
const ERR = (status, code, message) => ({ status, cuerpo: { code, message } });
const EXT_EVIDENCIA = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
const MAX_EVIDENCIA = 10 * 1024 * 1024;

/**
 * `maxFilas`: lo más que entrega una consulta por llamada (como el max-rows de PostgREST; 1000 es el valor por omisión de Supabase).
 * Solo lo aplican las funciones que devuelven listas largas y se piden por páginas (hoy, fn_reporte_devoluciones).
 */
export function crearServidorDemo({ anonKey, datos = {}, expiraEn = 3600, secreto = crypto.randomBytes(24).toString('hex'), maxFilas = 1000 } = {}) {
  const firmar = (p) => {
    const c = `${b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64u(JSON.stringify(p))}`;
    return `${c}.${crypto.createHmac('sha256', secreto).update(c).digest('base64url')}`;
  };
  const verificar = (token) => {
    const [h, p, f] = String(token).split('.');
    if (!f) return null;
    if (crypto.createHmac('sha256', secreto).update(`${h}.${p}`).digest('base64url') !== f) return null;
    const c = JSON.parse(Buffer.from(p, 'base64url').toString());
    return c.exp > Math.floor(Date.now() / 1000) ? c : null;
  };

  const catalogo = structuredClone(datos);
  if (!catalogo.unidad_territorial?.length) catalogo.unidad_territorial = unidadesDemo();
  catalogo.periodo ??= [];
  catalogo.capa ??= []; // la demo no trae capas; sin la tabla el panel de Devoluciones marcaba «No existe la tabla api.capa»
  catalogo.capa_clases ??= []; // idem: el catálogo de capas lee api.capa_clases y sin la tabla el Auditor veía «No existe la tabla api.capa_clases»
  const usuarios = new Map(); // correo -> { id, password, nombre, rol, activo, conPerfil, ultimo_acceso, creado_en }
  const refresh = new Map();
  const bitacora = [];
  const invitaciones = [];
  const recuperaciones = new Map(); // correo -> { token, redirect_to } (el «correo» de recuperación de la demostración)
  const diasInhabiles = [];
  const dictamenes = [];
  const bitacoraOperativa = [];
  // Bloque 2 (migración 263): envío de indicadores a revisión (api.indicador_envio) y devoluciones con nota (core.dictamen, objeto_tipo 'indicador').
  const envios = new Map(); // id_indicador -> { en, por }
  const dictamenesIndicador = [];
  // Bloque 2 (migración 264): devoluciones de capas e instrumentos con su seguimiento, tal como las junta api.fn_reporte_devoluciones.
  // La demostración no tiene el flujo de dictamen de capas e instrumentos, así que se siembran con `sembrarDevoluciones` (pruebas y demo).
  const devolucionesSembradas = [];
  // Bloque 3 (migración 265): mediciones del Administrador, anexo único, devoluciones con plazo de 10 días hábiles y reapertura del Titular.
  const mediciones = []; // core.medicion_indicador
  const evidencias = []; // core.evidencia_medicion
  const dictamenesMedicion = []; // core.dictamen con objeto_tipo 'medicion'
  const seguimientos = []; // core.rechazo_seguimiento de mediciones
  const almacen = new Map(); // storage.objects del bucket `evidencias`: ruta -> { bytes, mime }
  const esHabil = (iso) => { const d = new Date(`${iso}T00:00:00Z`).getUTCDay(); return d >= 1 && d <= 5 && !diasInhabiles.some((x) => x.fecha === iso); };
  /** Días hábiles desde `desde` (sin contarlo) hasta `hasta` (contándolo): core.dias_habiles_entre. */
  const habilesEntre = (desde, hasta) => { let n = 0; for (let f = sumarDia(desde, 1); f <= hasta; f = sumarDia(f, 1)) if (esHabil(f)) n += 1; return n; };
  const registrarOperacion = (yo, capa, operacion) => bitacoraOperativa.unshift({
    id: crypto.randomUUID(), recurso_id: capa.id, codigo_usuario: yo.id.slice(0, 8), actor_nombre: yo.nombre, rol: yo.rol,
    titulo: capa.titulo ?? capa.id, tipo: 'capa', operacion, estatus: capa.estatus, creado_en: ahoraIso(),
    ficha_tecnica: { fuente: capa.metadatos_extra?.fuente_origen, responsable: capa.responsable }, archivos: {},
  });

  const agregar = (correo, password, nombre, rol, extra = {}) => {
    const u = { id: crypto.randomUUID(), password, nombre, rol, activo: true, conPerfil: true, ultimo_acceso: null, creado_en: ahoraIso(), ...extra };
    usuarios.set(String(correo).toLowerCase(), u);
    return u;
  };
  const porId = (id) => [...usuarios.entries()].find(([, u]) => u.id === id);
  const registrar = (accion, actor, objetivo, detalle = {}) => bitacora.push({
    id: crypto.randomUUID(), creado_en: ahoraIso(), accion, detalle,
    objetivo_id_usuario: objetivo?.id ?? null, objetivo_rol: objetivo?.rol ?? null, objetivo_nombre: objetivo?.nombre ?? null,
    actor_id_usuario: actor?.id ?? null, actor_rol: actor?.rol ?? null, actor_nombre: actor?.nombre ?? null,
  });
  const emitir = (u, correo) => {
    const ahora = Math.floor(Date.now() / 1000);
    const rt = crypto.randomBytes(12).toString('hex');
    refresh.set(rt, u.id);
    return {
      access_token: firmar({ sub: u.id, email: correo, role: 'authenticated', aud: 'authenticated', rol: u.rol, iat: ahora, exp: ahora + expiraEn }),
      refresh_token: rt, expires_in: expiraEn, expires_at: ahora + expiraEn, user: { id: u.id, email: correo },
    };
  };
  const filaPerfil = (u, correo) => ({ id: u.id.slice(0, 8), id_usuario: u.id, nombre: u.nombre, rol: u.rol, ambito: 'estatal', cve_mun: null, dependencia: null, activo: u.activo, correo });
  const estadoInvitacion = (i) => (i.usada_en ? 'usada' : i.revocada ? 'revocada' : new Date(i.expira_en) < new Date() ? 'vencida' : 'vigente');
  const huella = (token) => crypto.createHash('sha256').update(token).digest('hex');
  const invitacionVigente = (token) => invitaciones.find((i) => i.token_hash === huella(String(token)) && estadoInvitacion(i) === 'vigente');

  /** Filtros de PostgREST que usa el front: `col=eq.valor` y `order=col[.desc]`. */
  function filtrar(filas, params) {
    let r = filas;
    for (const [k, v] of params) {
      if (['select', 'order', 'limit', 'offset'].includes(k) || !v.startsWith('eq.')) continue;
      const valor = v.slice(3);
      r = r.filter((f) => String(f[k]) === valor);
    }
    const orden = params.get('order');
    if (orden) {
      const [col, dir] = orden.split('.');
      const s = dir === 'desc' ? -1 : 1;
      r = [...r].sort((a, b) => (a[col] > b[col] ? s : a[col] < b[col] ? -s : 0));
    }
    return r;
  }

  /** core.sumar_dias_habiles: lunes a viernes, sin los días inhábiles del calendario; `desde` no cuenta. */
  const sumarHabiles = (desde, n) => { let f = desde; for (let k = 0; k < n;) { f = sumarDia(f, 1); if (esHabil(f)) k += 1; } return f; };
  const nombreDe = (id) => (id ? porId(id)?.[1].nombre ?? null : null);
  const unidadDe = (id) => (catalogo.unidad_territorial ?? []).find((u) => u.id === id) ?? null;
  const etiquetaMedicion = (m) => `${(catalogo.indicador ?? []).find((i) => i.id === m.id_indicador)?.nombre ?? m.id_indicador} · ${unidadDe(m.id_unidad)?.nom_mun ?? m.id_unidad} · ${periodoDe(m.id_periodo)?.etiqueta ?? m.id_periodo}`;
  const periodoDe = (id) => catalogo.periodo.find((p) => p.id === id) ?? null;
  /** core.obtener_o_crear_periodo: devuelve { id } o { error }. */
  const obtenerPeriodo = (tipo, anio, sub) => {
    if (!['anual', 'semestral', 'trimestral', 'mensual'].includes(tipo)) return { error: ERR(400, '22023', `Tipo de periodo no valido: "${tipo ?? 'vacio'}". Usa anual, semestral, trimestral o mensual.`) };
    if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) return { error: ERR(400, '22023', 'El anio del periodo debe estar entre 2000 y 2100.') };
    const tope = { semestral: 2, trimestral: 4, mensual: 12 }[tipo];
    if (tipo !== 'anual' && !(Number.isInteger(sub) && sub >= 1 && sub <= tope)) return { error: ERR(400, '22023', tipo === 'semestral' ? 'El semestre debe ser 1 o 2.' : tipo === 'trimestral' ? 'El trimestre debe estar entre 1 y 4.' : 'El mes debe estar entre 1 y 12.') };
    const etiqueta = tipo === 'anual' ? `${anio}` : tipo === 'semestral' ? `${anio}-S${sub}` : tipo === 'trimestral' ? `${anio}-T${sub}` : `${anio}-M${String(sub).padStart(2, '0')}`;
    let p = catalogo.periodo.find((x) => x.etiqueta === etiqueta);
    if (!p) { p = { id: Math.max(0, ...catalogo.periodo.map((x) => x.id)) + 1, anio, etiqueta, tipo_periodo: tipo, fecha_inicio: null, fecha_fin: null }; catalogo.periodo.push(p); }
    return { id: p.id };
  };
  /** core.vencer_rechazos: lo pendiente o retomado cuyo plazo ya pasó queda «vencida». */
  const vencerSeguimientos = () => { const hoy = diaMx(new Date()); for (const x of seguimientos) if (['pendiente', 'retomada'].includes(x.estado) && x.fecha_limite < hoy) { x.estado = 'vencida'; x.decidido_en = ahoraIso(); } };
  const evidenciaVigente = (idMedicion) => evidencias.find((e) => e.id_medicion === idMedicion && e.vigente) ?? null;
  /** RLS de api.medicion_indicador (265): el Auditor ve todo; Administrador y Titular, lo que no es borrador; el Administrador, además, sus borradores; todo perfil, lo publicado. */
  const veMedicion = (m, yo) => m.estado === 'vigente_publico' || yo.rol === 'auditor'
    || (['administrador', 'administrador_titular'].includes(yo.rol) && m.estado !== 'borrador')
    || (['administrador', 'capturista'].includes(yo.rol) && m.usuario_captura === yo.id);

  const ERROR_ROL = (accion) => ({ status: 403, cuerpo: { code: '42501', message: `Su perfil no puede ${accion}.` } });

  /** Funciones api.fn_* que usa la interfaz. Cada una recibe (args, yo) y devuelve { status?, cuerpo }. */
  const funciones = {
    fn_usuarios: (_, yo) => (yo.rol !== 'administrador_titular' ? ERROR_ROL('listar usuarios')
      : { cuerpo: [...usuarios].filter(([, u]) => u.conPerfil).map(([correo, u]) => ({ ...filaPerfil(u, correo), creado_en: u.creado_en, ultimo_acceso: u.ultimo_acceso })) }),
    fn_invitaciones: (_, yo) => (yo.rol !== 'administrador_titular' ? ERROR_ROL('consultar invitaciones')
      : { cuerpo: invitaciones.map(({ token_hash: _h, ...i }) => ({ ...i, estado: estadoInvitacion(i) })).reverse() }),
    fn_emitir_invitacion: ({ p_correo, p_rol }, yo) => {
      if (yo.rol !== 'administrador_titular') return ERROR_ROL('emitir invitaciones');
      const correo = String(p_correo ?? '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) return { status: 400, cuerpo: { code: '22023', message: `El correo "${p_correo}" no es válido.` } };
      if (!ROLES.includes(p_rol)) return { status: 400, cuerpo: { code: '22023', message: 'El perfil no es válido.' } };
      if (usuarios.has(correo)) return { status: 400, cuerpo: { code: '23505', message: 'Ya existe una cuenta con ese correo.' } };
      // Igual que api.fn_emitir_invitacion (migración 224): una sola invitación vigente por correo.
      if (invitaciones.some((i) => i.correo_destino === correo && estadoInvitacion(i) === 'vigente')) {
        return { status: 400, cuerpo: { code: '23505', message: `Ya hay una invitacion vigente para ${correo}; revocala antes de emitir otra.` } };
      }
      const token = crypto.randomBytes(24).toString('base64url');
      const inv = {
        id: crypto.randomUUID(), rol: p_rol, correo_destino: correo, id_usuario_emisor: yo.id,
        expira_en: new Date(Date.now() + VIGENCIA_INVITACION_DIAS * 864e5).toISOString(), usada_en: null, id_usuario_creado: null,
        revocada: false, created_at: ahoraIso(), token_hash: huella(token),
      };
      invitaciones.push(inv);
      return { cuerpo: { id: inv.id, correo_destino: correo, rol: p_rol, expira_en: inv.expira_en, token } };
    },
    fn_revocar_invitacion: ({ p_id }, yo) => {
      if (yo.rol !== 'administrador_titular') return ERROR_ROL('revocar invitaciones');
      const inv = invitaciones.find((i) => i.id === p_id);
      if (!inv || estadoInvitacion(inv) !== 'vigente') return { status: 400, cuerpo: { code: 'P0001', message: 'La invitación ya no está vigente.' } };
      inv.revocada = true;
      return { cuerpo: { ok: true } };
    },
    fn_dar_de_baja_usuario: ({ p_id }, yo) => cambiarActivo(p_id, false, yo),
    fn_reactivar_usuario: ({ p_id }, yo) => cambiarActivo(p_id, true, yo),
    /* ---- Mediciones (Bloque 3, migración 265): mismas reglas que la base ---- */
    fn_guardar_medicion: ({ p_datos }, yo) => {
      if (yo.rol !== 'administrador') return ERROR_ROL('capturar mediciones');
      const d = p_datos ?? {};
      const permitidas = ['id', 'id_indicador', 'id_unidad', 'tipo_periodo', 'anio', 'sub', 'valor', 'valor_texto', 'desagregaciones', 'motivo_sin_dato'];
      const extra = Object.keys(d).filter((k) => !permitidas.includes(k));
      if (extra.length) return ERR(400, '22023', `Claves no permitidas para la medicion: ${extra.join(', ')}.`);
      const num = (x) => { if (x === null || x === undefined || String(x).trim() === '') return null; const n = Number(x); return Number.isNaN(n) ? NaN : n; };
      const id = recortar(d.id); const valor = num(d.valor); const anio = num(d.anio); const sub = num(d.sub);
      if ([valor, anio, sub].some(Number.isNaN)) return ERR(400, '22023', 'Algun dato de la medicion no tiene el formato esperado (id, valor, anio o corte).');
      const tipo = recortar(d.tipo_periodo); const texto = recortar(d.valor_texto); const motivo = recortar(d.motivo_sin_dato);
      const desag = d.desagregaciones === undefined || d.desagregaciones === null ? {} : d.desagregaciones;
      if (typeof desag !== 'object' || Array.isArray(desag)) return ERR(400, '22023', 'Las desagregaciones deben venir como objeto (dimension: valor).');
      if (!recortar(d.id_indicador) || !recortar(d.id_unidad) || !tipo || anio === null) return ERR(400, '23514', 'Indicador, unidad territorial y periodo son obligatorios.');
      if (motivo && (valor !== null || texto)) return ERR(400, '23514', 'Una medicion sin dato lleva solo el motivo: quita el valor o quita el motivo.');
      if (valor === null && !texto && !motivo) return ERR(400, '23514', 'Captura un valor cuantitativo o cualitativo, o el motivo por el que no hay dato.');
      const ind = (catalogo.indicador ?? []).find((x) => x.id === recortar(d.id_indicador));
      if (!ind) return ERR(404, 'P0002', `El indicador ${recortar(d.id_indicador)} no existe.`);
      if (!(ind.estatus_aprobado && ind.activo !== false)) return ERR(400, '23514', `El indicador ${ind.id} no esta aprobado o esta dado de baja: no admite mediciones.`);
      const uni = unidadDe(recortar(d.id_unidad));
      if (!uni) return ERR(404, 'P0002', `La unidad territorial ${recortar(d.id_unidad)} no existe.`);
      if (uni.activo === false) return ERR(400, '23514', `La unidad territorial ${uni.id} esta dada de baja.`);
      const per = obtenerPeriodo(tipo, anio, sub);
      if (per.error) return per.error;
      const dup = mediciones.find((m) => m.id_indicador === ind.id && m.id_unidad === uni.id && m.id_periodo === per.id && m.id !== id);
      if (dup) return ERR(409, '23505', `Ya existe una medicion de ${ind.id} para esa unidad territorial y periodo (estado: ${dup.estado}).`);
      if (!id) {
        const fila = { id: crypto.randomUUID(), id_indicador: ind.id, id_unidad: uni.id, id_periodo: per.id, usuario_captura: yo.id, usuario_validacion: null, valor, valor_texto: texto, desagregaciones: desag,
          estado: 'borrador', fecha_captura: ahoraIso(), fecha_validacion: null, created_at: ahoraIso(), updated_at: ahoraIso(), motivo_sin_dato: motivo };
        mediciones.push(fila);
        return { cuerpo: fila };
      }
      const m = mediciones.find((x) => x.id === id);
      if (!m) return ERR(404, 'P0002', 'No existe esa medicion.');
      if (m.usuario_captura !== yo.id) return ERR(403, '42501', 'Solo quien capturo la medicion puede editarla.');
      if (!['borrador', 'rechazado'].includes(m.estado)) return ERR(400, '55000', `Solo se editan mediciones en borrador o rechazadas (hoy: ${m.estado}).`);
      Object.assign(m, { id_indicador: ind.id, id_unidad: uni.id, id_periodo: per.id, valor, valor_texto: texto, motivo_sin_dato: motivo, desagregaciones: desag, updated_at: ahoraIso() });
      return { cuerpo: m };
    },
    fn_enviar_medicion_revision: ({ p_id }, yo) => {
      if (yo.rol !== 'administrador') return ERROR_ROL('enviar mediciones a revision');
      const m = mediciones.find((x) => x.id === p_id);
      if (!m) return ERR(404, 'P0002', 'No existe esa medicion.');
      if (m.usuario_captura !== yo.id) return ERR(403, '42501', 'Solo quien capturo la medicion puede enviarla.');
      if (!['borrador', 'rechazado'].includes(m.estado)) return ERR(400, '55000', `La medicion esta en "${m.estado}": solo se envia desde borrador o rechazado.`);
      vencerSeguimientos();
      const ult = [...seguimientos].reverse().find((x) => x.objeto_id === p_id);
      if (['vencida', 'descartada'].includes(ult?.estado)) {
        return ERR(400, '55000', `La devolucion de esta medicion esta "${ult.estado === 'vencida' ? 'vencida (pasaron los 10 dias habiles del plazo)' : 'descartada por ti'}": para reenviarla pide al Titular que la reabra.`);
      }
      if (!evidenciaVigente(p_id)) return ERR(400, '23514', 'Se requiere al menos una evidencia documental vigente para enviar la medicion.');
      for (const x of seguimientos) if (x.objeto_id === p_id && ['pendiente', 'retomada'].includes(x.estado)) { x.estado = 'atendida'; x.decidido_en = ahoraIso(); x.decidido_por = yo.id; }
      m.estado = 'revision'; m.usuario_validacion = null; m.fecha_validacion = null; m.updated_at = ahoraIso();
      return { cuerpo: m };
    },
    fn_registrar_evidencia: ({ p_id_medicion, p_tipo_documento, p_hash, p_mime, p_bytes }, yo) => {
      if (yo.rol !== 'administrador') return ERROR_ROL('registrar evidencias');
      const m = mediciones.find((x) => x.id === p_id_medicion);
      if (!m) return ERR(404, 'P0002', 'No existe esa medicion.');
      if (m.usuario_captura !== yo.id) return ERR(403, '42501', 'Solo quien capturo la medicion registra su evidencia.');
      if (!['borrador', 'rechazado'].includes(m.estado)) return ERR(400, '55000', `La evidencia solo se cambia con la medicion en borrador o rechazada (hoy: ${m.estado}).`);
      if (!/^[0-9a-f]{64}$/.test(String(p_hash ?? ''))) return ERR(400, '22023', 'La huella debe ser un SHA-256 en hexadecimal minuscula (64 caracteres).');
      if (!recortar(p_tipo_documento)) return ERR(400, '23514', 'Indica el tipo de documento (oficio, reporte, fotografia...).');
      const ext = EXT_EVIDENCIA[p_mime];
      if (!ext) return ERR(400, '22023', `Tipo de archivo no permitido (${p_mime ?? 'sin tipo'}): solo PDF, JPG o PNG.`);
      if (!Number.isInteger(p_bytes) || p_bytes < 1 || p_bytes > MAX_EVIDENCIA) return ERR(400, '22023', 'El archivo debe pesar entre 1 byte y 10 MB.');
      if (evidencias.some((e) => e.hash_archivo === p_hash)) return ERR(409, '23505', 'Ese archivo ya esta registrado como evidencia (huella duplicada): para usarlo en otra medicion, ligalo con api.fn_ligar_evidencia en lugar de subirlo otra vez.');
      const ruta = `${p_id_medicion}/${p_hash}.${ext}`;
      const obj = almacen.get(ruta);
      if (!obj) return ERR(404, 'P0002', `El archivo no esta en el almacenamiento: subelo a evidencias/${ruta} antes de registrarlo.`);
      if (obj.bytes !== p_bytes) return ERR(400, '22023', `El tamano del archivo subido (${obj.bytes} bytes) no coincide con el declarado (${p_bytes}).`);
      const ant = evidenciaVigente(p_id_medicion);
      if (ant) ant.vigente = false;
      const fila = { id: crypto.randomUUID(), id_medicion: p_id_medicion, id_usuario: yo.id, url_archivo: `evidencias/${ruta}`, tipo_documento: recortar(p_tipo_documento), hash_archivo: p_hash, fecha_subida: ahoraIso(), vigente: true };
      evidencias.push(fila);
      return { cuerpo: { ...fila, reemplazo_a: ant?.id ?? null } };
    },
    fn_ligar_evidencia: ({ p_id_origen, p_ids_destino }, yo) => {
      if (yo.rol !== 'administrador') return ERROR_ROL('ligar evidencias');
      if (!p_id_origen) return ERR(400, '22023', 'Indica la medicion de origen (la que ya tiene la evidencia).');
      const ids = [...new Set((p_ids_destino ?? []).filter(Boolean))].sort();
      if (!ids.length) return ERR(400, '22023', 'Indica al menos una medicion de destino.');
      if (ids.length > 200) return ERR(400, '22023', `Se ligan como maximo 200 mediciones por llamada (pediste ${ids.length}).`);
      if (ids.includes(p_id_origen)) return ERR(400, '22023', 'La medicion de origen no puede ser tambien de destino.');
      const o = mediciones.find((x) => x.id === p_id_origen);
      if (!o) return ERR(404, 'P0002', 'No existe la medicion de origen.');
      if (o.usuario_captura !== yo.id) return ERR(403, '42501', 'Solo quien capturo la medicion de origen puede ligar su evidencia.');
      const e = evidenciaVigente(p_id_origen);
      if (!e) return ERR(400, '23514', 'La medicion de origen no tiene una evidencia vigente que ligar.');
      // todo o nada: primero se revisan todos los destinos, después se escribe
      for (const id of ids) {
        const d = mediciones.find((x) => x.id === id);
        if (!d) return ERR(404, 'P0002', `No existe la medicion de destino ${id}.`);
        if (d.usuario_captura !== yo.id) return ERR(403, '42501', `La medicion de destino ${id} no es tuya: solo ligas evidencia a las que capturaste.`);
        if (!['borrador', 'rechazado'].includes(d.estado)) return ERR(400, '55000', `La medicion de destino ${id} esta en "${d.estado}": la evidencia solo se cambia en borrador o rechazada.`);
      }
      let ligadas = 0; let yaLigadas = 0; let reemplazaron = 0;
      for (const id of ids) {
        const ex = evidencias.find((x) => x.id_medicion === id && x.hash_archivo === e.hash_archivo);
        if (ex?.vigente) { yaLigadas += 1; continue; }
        const vig = evidenciaVigente(id);
        if (vig) { vig.vigente = false; reemplazaron += 1; }
        if (ex) ex.vigente = true;
        else evidencias.push({ id: crypto.randomUUID(), id_medicion: id, id_usuario: yo.id, url_archivo: e.url_archivo, tipo_documento: e.tipo_documento, hash_archivo: e.hash_archivo, fecha_subida: ahoraIso(), vigente: true });
        ligadas += 1;
      }
      return { cuerpo: { origen: p_id_origen, hash_archivo: e.hash_archivo, ligadas, ya_ligadas: yaLigadas, reemplazaron_otra: reemplazaron } };
    },
    fn_dictaminar_medicion: ({ p_id, p_decision, p_comentario }, yo) => {
      if (yo.rol !== 'administrador_titular') return ERROR_ROL('dictaminar mediciones');
      if (!['validar', 'publicar', 'rechazar'].includes(p_decision)) return ERR(400, '22023', `Decision no valida: "${p_decision ?? 'vacia'}". Usa validar, publicar o rechazar.`);
      const m = mediciones.find((x) => x.id === p_id);
      if (!m) return ERR(404, 'P0002', 'No existe esa medicion.');
      if (m.usuario_captura === yo.id) return ERR(403, '42501', 'Cuatro ojos: quien capturo la medicion no puede dictaminarla.');
      let nuevo;
      if (p_decision === 'rechazar') {
        if (!['revision', 'vigente_admin'].includes(m.estado)) return ERR(400, '55000', `La medicion esta en "${m.estado}": solo se rechaza desde revision o desde validada.`);
        if (!recortar(p_comentario)) return ERR(400, '23514', 'Rechazar exige un comentario con el motivo.');
        nuevo = 'rechazado';
      } else if (p_decision === 'validar') {
        if (m.estado !== 'revision') return ERR(400, '55000', `La medicion esta en "${m.estado}": solo se valida desde revision.`);
        if (!evidenciaVigente(p_id)) return ERR(400, '23514', 'No se puede validar sin evidencia documental vigente (R12).');
        nuevo = 'vigente_admin';
      } else {
        if (m.estado !== 'vigente_admin') return ERR(400, '55000', `La medicion esta en "${m.estado}": solo se publica una medicion ya validada (vigente_admin).`);
        if (!evidenciaVigente(p_id)) return ERR(400, '23514', 'No se puede publicar sin evidencia documental vigente (R12).');
        nuevo = 'vigente_publico';
      }
      const dic = { id: crypto.randomUUID(), objeto_tipo: 'medicion', objeto_id: p_id, decision: p_decision, estado_previo: m.estado, estado_nuevo: nuevo, comentario: recortar(p_comentario), id_usuario: yo.id, fecha: ahoraIso() };
      dictamenesMedicion.push(dic);
      if (p_decision === 'rechazar') seguimientos.push({ id_dictamen: dic.id, objeto_tipo: 'medicion', objeto_id: p_id, id_destinatario: m.usuario_captura, fecha_limite: sumarHabiles(diaMx(new Date()), 10), estado: 'pendiente', decidido_en: null, decidido_por: null, created_at: ahoraIso() });
      m.estado = nuevo; m.updated_at = ahoraIso();
      if (p_decision !== 'publicar') { m.usuario_validacion = yo.id; m.fecha_validacion = ahoraIso(); }
      return { cuerpo: m };
    },
    fn_mediciones_devueltas: (_, yo) => {
      if (!['administrador', 'administrador_titular', 'auditor'].includes(yo.rol)) return ERROR_ROL('consultar mediciones devueltas');
      const filas = mediciones.filter((m) => m.estado === 'rechazado').map((m) => {
        const d = [...dictamenesMedicion].reverse().find((x) => x.objeto_id === m.id && x.decision === 'rechazar') ?? null;
        return { id_medicion: m.id, id_indicador: m.id_indicador, nombre_indicador: (catalogo.indicador ?? []).find((i) => i.id === m.id_indicador)?.nombre ?? null, id_unidad: m.id_unidad,
          nombre_unidad: unidadDe(m.id_unidad)?.nom_mun ?? m.id_unidad, periodo: periodoDe(m.id_periodo)?.etiqueta ?? null, motivo: d?.comentario ?? null, devuelta_en: d?.fecha ?? null,
          devuelta_por: nombreDe(d?.id_usuario), id_capturista: m.usuario_captura, capturista: nombreDe(m.usuario_captura) };
      });
      return { cuerpo: filas.sort((a, b) => String(b.devuelta_en).localeCompare(String(a.devuelta_en))) };
    },
    fn_pendientes_rechazo: ({ p_incluir_cerrados }, yo) => {
      vencerSeguimientos();
      const hoy = diaMx(new Date());
      const deMedicion = seguimientos.map((x) => {
        const m = mediciones.find((y) => y.id === x.objeto_id);
        const d = dictamenesMedicion.find((y) => y.id === x.id_dictamen);
        return { id_dictamen: x.id_dictamen, objeto_tipo: 'medicion', objeto_id: x.objeto_id, titulo: m ? etiquetaMedicion(m) : null, motivo: d?.comentario ?? null, rechazado_en: d?.fecha ?? x.created_at,
          rechazado_por: nombreDe(d?.id_usuario), id_destinatario: x.id_destinatario, destinatario: nombreDe(x.id_destinatario), fecha_limite: x.fecha_limite,
          dias_habiles_restantes: ['pendiente', 'retomada'].includes(x.estado) ? habilesEntre(hoy, x.fecha_limite) : null, estado: x.estado };
      });
      const filas = [...dictamenes, ...deMedicion]
        .filter((d) => (p_incluir_cerrados || ['pendiente', 'retomada'].includes(d.estado)) && (yo.rol !== 'capturista' || d.id_destinatario === yo.id));
      return { cuerpo: filas.sort((a, b) => Number(['pendiente', 'retomada'].includes(b.estado)) - Number(['pendiente', 'retomada'].includes(a.estado)) || String(a.fecha_limite).localeCompare(String(b.fecha_limite))) };
    },
    fn_decidir_rechazo: ({ p_id_dictamen, p_decision }, yo) => {
      const x = seguimientos.find((y) => y.id_dictamen === p_id_dictamen);
      if (x) {
        if (!['retomar', 'descartar'].includes(p_decision)) return ERR(400, '22023', `Decision no valida: "${p_decision ?? 'vacia'}". Usa retomar o descartar.`);
        if (x.id_destinatario !== yo.id) return ERR(403, '42501', 'Solo la persona a quien se devolvio puede decidir sobre esta devolucion.');
        vencerSeguimientos();
        if (p_decision === 'retomar' && x.estado !== 'pendiente') return ERR(400, '55000', `La devolucion esta "${x.estado}": solo se retoma una devolucion pendiente.`);
        if (p_decision === 'descartar' && !['pendiente', 'retomada'].includes(x.estado)) return ERR(400, '55000', `La devolucion esta "${x.estado}": ya no se puede quitar de la lista.`);
        x.estado = p_decision === 'retomar' ? 'retomada' : 'descartada'; x.decidido_en = ahoraIso(); x.decidido_por = yo.id;
        return { cuerpo: { ok: true } };
      }
      const d = dictamenes.find((y) => y.id_dictamen === p_id_dictamen);
      if (d) d.estado = p_decision === 'retomar' ? 'retomada' : 'descartada';
      return { cuerpo: { ok: !!d } };
    },
    fn_reabrir_rechazo: ({ p_id_dictamen }, yo) => {
      const x = seguimientos.find((y) => y.id_dictamen === p_id_dictamen);
      if (x) {
        if (yo.rol !== 'administrador_titular') return ERROR_ROL('reabrir devoluciones de mediciones (solo el Titular)');
        vencerSeguimientos();
        if (!['vencida', 'descartada'].includes(x.estado)) return ERR(400, '55000', `La devolucion esta "${x.estado}": solo se reabre una vencida o quitada de la lista.`);
        x.estado = 'pendiente'; x.fecha_limite = sumarHabiles(diaMx(new Date()), 10); x.decidido_en = null; x.decidido_por = null;
        return { cuerpo: { ok: true } };
      }
      const d = dictamenes.find((y) => y.id_dictamen === p_id_dictamen);
      if (d) d.estado = 'pendiente';
      return { cuerpo: { ok: !!d } };
    },
    /* ---- Bloque 2 (migración 264): reporte R4 del Auditor. Solo lectura; «vencida» se calcula al vuelo, sin anotar nada. ---- */
    fn_reporte_devoluciones: ({ p_desde = null, p_hasta = null, p_tipo = null }, yo) => {
      if (yo.rol !== 'auditor') return ERROR_ROL('consultar el reporte de devoluciones (reporte del Auditor)');
      const tipo = recortar(p_tipo);
      if (tipo && !['capa', 'instrumento', 'indicador', 'medicion'].includes(tipo)) return { status: 400, cuerpo: { code: '22023', message: `El tipo "${tipo}" no es valido: use capa, instrumento, indicador o medicion.` } };
      if (p_desde && p_hasta && p_desde > p_hasta) return { status: 400, cuerpo: { code: '22023', message: 'La fecha inicial es posterior a la final.' } };
      const hoy = diaMx(new Date());
      const deCapaOInstrumento = devolucionesSembradas.map((d) => {
        const corre = ['pendiente', 'retomada'].includes(d.estado_guardado);
        const estado = !d.estado_guardado ? 'sin_seguimiento' : corre && d.fecha_limite < hoy ? 'vencida' : d.estado_guardado;
        return {
          id_dictamen: d.id_dictamen, tipo: d.tipo, objeto_id: d.objeto_id, titulo: d.titulo ?? null, motivo: d.motivo, devuelto_en: d.devuelto_en, devuelto_por: d.devuelto_por ?? null,
          id_destinatario: d.id_destinatario ?? null, destinatario: d.destinatario ?? null, fecha_limite: d.fecha_limite ?? null,
          dias_habiles_restantes: corre && d.fecha_limite >= hoy ? habilesEntre(hoy, d.fecha_limite) : null,
          estado, estado_guardado: d.estado_guardado ?? null, decidido_en: d.decidido_en ?? null, decidido_por: d.decidido_por ?? null,
        };
      });
      const deIndicador = dictamenesIndicador.filter((d) => d.decision === 'rechazar').map((d) => ({
        id_dictamen: d.id, tipo: 'indicador', objeto_id: d.objeto_id, titulo: (catalogo.indicador ?? []).find((x) => x.id === d.objeto_id)?.nombre ?? null, motivo: d.comentario, devuelto_en: d.fecha,
        devuelto_por: porId(d.id_usuario)?.[1].nombre ?? null, id_destinatario: null, destinatario: null, fecha_limite: null, dias_habiles_restantes: null,
        estado: 'sin_plazo', estado_guardado: null, decidido_en: null, decidido_por: null,
      }));
      // Migración 265: las devoluciones de mediciones salen con su seguimiento (plazo de 10 días hábiles); sin seguimiento = devuelta antes de la 265.
      // Igual que en la base: «vencida» se calcula al leer, sin anotar nada (estado_guardado conserva lo que dice la tabla).
      const deMedicion = dictamenesMedicion.filter((d) => d.decision === 'rechazar').map((d) => {
        const x = seguimientos.find((y) => y.id_dictamen === d.id);
        const m = mediciones.find((y) => y.id === d.objeto_id);
        const corre = !!x && ['pendiente', 'retomada'].includes(x.estado);
        return {
          id_dictamen: d.id, tipo: 'medicion', objeto_id: d.objeto_id, titulo: m ? etiquetaMedicion(m) : null, motivo: d.comentario, devuelto_en: d.fecha, devuelto_por: nombreDe(d.id_usuario) ?? null,
          id_destinatario: x?.id_destinatario ?? null, destinatario: x ? nombreDe(x.id_destinatario) ?? null : null, fecha_limite: x?.fecha_limite ?? null,
          dias_habiles_restantes: corre && x.fecha_limite >= hoy ? habilesEntre(hoy, x.fecha_limite) : null,
          estado: !x ? 'sin_seguimiento' : corre && x.fecha_limite < hoy ? 'vencida' : x.estado, estado_guardado: x ? x.estado : null, decidido_en: x?.decidido_en ?? null, decidido_por: x?.decidido_por ? nombreDe(x.decidido_por) ?? null : null,
        };
      });
      const filas = [...deCapaOInstrumento, ...deIndicador, ...deMedicion]
        .filter((f) => (!tipo || f.tipo === tipo) && (!p_desde || diaMx(new Date(f.devuelto_en)) >= p_desde) && (!p_hasta || diaMx(new Date(f.devuelto_en)) <= p_hasta))
        .sort((a, b) => (a.devuelto_en < b.devuelto_en ? 1 : a.devuelto_en > b.devuelto_en ? -1 : a.tipo.localeCompare(b.tipo) || a.objeto_id.localeCompare(b.objeto_id) || a.id_dictamen.localeCompare(b.id_dictamen)));
      return { cuerpo: filas, paginar: true };
    },
    fn_guardar_dia_inhabil: ({ p_fecha, p_descripcion }, yo) => {
      if (yo.rol !== 'administrador_titular') return ERROR_ROL('administrar el calendario de días inhábiles'); // 225: solo el Titular
      if (!p_fecha) return { status: 400, cuerpo: { code: '22023', message: 'Indique la fecha.' } };
      const i = diasInhabiles.findIndex((d) => d.fecha === p_fecha);
      const fila = { fecha: p_fecha, descripcion: p_descripcion ?? '' };
      if (i >= 0) diasInhabiles[i] = fila; else diasInhabiles.push(fila);
      return { cuerpo: fila };
    },
    fn_quitar_dia_inhabil: ({ p_fecha }, yo) => {
      if (yo.rol !== 'administrador_titular') return ERROR_ROL('administrar el calendario de días inhábiles'); // 225: solo el Titular
      const i = diasInhabiles.findIndex((d) => d.fecha === p_fecha);
      if (i >= 0) diasInhabiles.splice(i, 1);
      return { cuerpo: { ok: i >= 0 } };
    },
    /* ---- Indicadores (Bloque 2, migración 263): mismas reglas que la base ---- */
    fn_guardar_indicador: ({ p_datos }, yo) => {
      if (!['administrador', 'administrador_titular'].includes(yo.rol)) return ERROR_ROL('gestionar el catalogo de indicadores');
      const permitidas = ['id', 'id_eje', 'id_sector', 'id_fuente', 'clave', 'nombre', 'variable', 'meta', 'tendencia', 'valor_meta', 'linea_base', 'anio_linea_base',
        'nivel_mir', 'smart_medible', 'smart_alcanzable', 'smart_temporal', 'estatus_aprobado', 'responsable', 'activo',
        'unidad_medida', 'base_medicion', 'frecuencia_medicion', 'tipo_meta', 'nivel_estatal'];
      const extra = Object.keys(p_datos ?? {}).filter((k) => !permitidas.includes(k));
      if (extra.length) return { status: 400, cuerpo: { code: '22023', message: `Claves no permitidas para indicador: ${extra.join(', ')}.` } };
      const id = recortar(p_datos?.id);
      if (!id) return { status: 400, cuerpo: { code: '22023', message: 'Falta el id del indicador.' } };
      const lista = (catalogo.indicador ??= []);
      const ant = lista.find((x) => x.id === id);
      const nuevo = ant
        ? { ...ant, ...p_datos }
        : { activo: true, estatus_aprobado: false, smart_medible: false, smart_alcanzable: false, smart_temporal: false, nivel_estatal: false, clave: id.toUpperCase(), ...p_datos };
      if (yo.rol === 'administrador') {
        if (ant?.estatus_aprobado) return { status: 403, cuerpo: { code: '42501', message: `El indicador ${id} ya esta aprobado: solo el Administrador Titular lo modifica.` } };
        if (!!nuevo.estatus_aprobado !== (ant ? !!ant.estatus_aprobado : false)) return { status: 403, cuerpo: { code: '42501', message: 'Solo el Administrador Titular aprueba indicadores.' } };
        if (!!nuevo.activo !== (ant ? !!ant.activo : true)) return { status: 403, cuerpo: { code: '42501', message: 'Solo el Administrador Titular da de baja o reactiva indicadores.' } };
      }
      const envio = envios.get(id);
      const FUERA = ['estatus_aprobado', 'activo', 'created_at', 'updated_at', 'uuid_legado', 'enviado_revision_en', 'enviado_revision_por'];
      const cambioFicha = ant && Object.keys({ ...ant, ...nuevo }).filter((k) => !FUERA.includes(k)).some((k) => JSON.stringify(ant[k] ?? null) !== JSON.stringify(nuevo[k] ?? null));
      if (ant && envio && cambioFicha) {
        return { status: 409, cuerpo: { code: '55000', message: `El indicador ${id} esta enviado a revision: no se puede editar hasta que el Titular lo apruebe o lo devuelva.` } };
      }
      if (nuevo.estatus_aprobado && nuevo.tendencia == null && nuevo.valor_meta == null) {
        return { status: 400, cuerpo: { code: '23514', message: `El indicador ${id} no se puede aprobar: falta la tendencia o el valor de la meta.` } };
      }
      if (nuevo.estatus_aprobado && !ant?.estatus_aprobado && (!ant || !envio)) {
        return { status: 409, cuerpo: { code: '55000', message: `El indicador ${id} no se puede aprobar: el Administrador debe enviarlo a revision primero.` } };
      }
      if (ant && (!!nuevo.estatus_aprobado !== !!ant.estatus_aprobado || !!nuevo.activo !== !!ant.activo)) envios.delete(id);
      const fila = { ...nuevo, id, updated_at: ahoraIso() };
      if (ant) Object.assign(ant, fila); else lista.push({ ...fila, created_at: ahoraIso() });
      return { cuerpo: fila };
    },
    fn_enviar_indicador_revision: ({ p_id }, yo) => {
      if (yo.rol !== 'administrador') return ERROR_ROL('enviar indicadores a revision (el Administrador los envia; el Titular los aprueba o los devuelve)');
      const i = (catalogo.indicador ?? []).find((x) => x.id === p_id);
      if (!i) return { status: 404, cuerpo: { code: 'P0002', message: `El indicador ${p_id} no existe.` } };
      if (!i.activo) return { status: 409, cuerpo: { code: '55000', message: `El indicador ${p_id} esta dado de baja.` } };
      if (i.estatus_aprobado) return { status: 409, cuerpo: { code: '55000', message: `El indicador ${p_id} ya esta aprobado.` } };
      if (envios.has(p_id)) return { status: 409, cuerpo: { code: '55000', message: `El indicador ${p_id} ya esta enviado a revision.` } };
      const falta = [
        i.tendencia == null && i.valor_meta == null ? 'tendencia o valor de la meta' : null,
        i.unidad_medida == null ? 'unidad de medida' : null,
        recortar(i.base_medicion) ? null : 'base de medicion',
        i.frecuencia_medicion == null ? 'frecuencia de medicion' : null,
        i.tipo_meta == null || i.tipo_meta === 'por_definir' ? 'tipo de meta definido (no «por definir»)' : null,
      ].filter(Boolean);
      if (falta.length) return { status: 400, cuerpo: { code: '23514', message: `El indicador ${p_id} no se puede enviar a revision: falta ${falta.join(', ')}.` } };
      const e = { en: ahoraIso(), por: yo.id };
      envios.set(p_id, e);
      return { cuerpo: { id_indicador: p_id, enviado_revision_en: e.en, enviado_revision_por: e.por } };
    },
    fn_rechazar_indicador: ({ p_id, p_comentario }, yo) => {
      if (yo.rol !== 'administrador_titular') return ERROR_ROL('devolver indicadores (solo el Administrador Titular)');
      const com = recortar(p_comentario);
      if (!com) return { status: 400, cuerpo: { code: '23514', message: 'Devolver exige un comentario con el motivo.' } };
      const i = (catalogo.indicador ?? []).find((x) => x.id === p_id);
      if (!i) return { status: 404, cuerpo: { code: 'P0002', message: `El indicador ${p_id} no existe.` } };
      if (!i.activo) return { status: 409, cuerpo: { code: '55000', message: `El indicador ${p_id} esta dado de baja.` } };
      if (i.estatus_aprobado) return { status: 409, cuerpo: { code: '55000', message: `El indicador ${p_id} ya esta aprobado: devolver solo aplica a indicadores sin aprobar.` } };
      if (!envios.has(p_id)) return { status: 409, cuerpo: { code: '55000', message: `El indicador ${p_id} no esta enviado a revision: el Administrador debe enviarlo antes de que el Titular lo revise.` } };
      const d = {
        id: crypto.randomUUID(), objeto_tipo: 'indicador', objeto_id: p_id, decision: 'rechazar', estado_previo: 'en_revision', estado_nuevo: 'devuelto',
        comentario: com, id_usuario: yo.id, fecha: ahoraIso(),
      };
      dictamenesIndicador.push(d);
      envios.delete(p_id);
      return { cuerpo: { id_indicador: p_id, decision: 'rechazar', comentario: com, id_dictamen: d.id, fecha: d.fecha } };
    },
    fn_guardar_capa: ({ p_datos }, yo) => {
      if (yo.rol === 'auditor') return ERROR_ROL('registrar capas');
      const capas = (catalogo.capa_registrada ??= []);
      const fila = { ...p_datos, estatus: 'borrador', actualizado_por: yo.id, actualizado_en: ahoraIso() };
      const i = capas.findIndex((c) => c.id === fila.id);
      if (i >= 0) capas[i] = { ...capas[i], ...fila }; else capas.push(fila);
      registrarOperacion(yo, fila, 'registro');
      return { cuerpo: fila };
    },
    fn_enviar_capa_revision: ({ p_id }, yo) => {
      const c = (catalogo.capa_registrada ?? []).find((x) => x.id === p_id);
      if (!c) return { status: 404, cuerpo: { code: 'P0002', message: 'La capa no existe.' } };
      c.estatus = 'revision';
      registrarOperacion(yo, c, 'envio');
      return { cuerpo: { id: p_id, estatus: 'revision' } };
    },
  };

  function cambiarActivo(idUsuario, activo, yo) {
    if (yo.rol !== 'administrador_titular') return ERROR_ROL(activo ? 'reactivar cuentas' : 'dar de baja cuentas');
    if (idUsuario === yo.id) return { status: 400, cuerpo: { code: 'P0001', message: 'No puede darse de baja a sí mismo.' } };
    const par = porId(idUsuario);
    if (!par) return { status: 404, cuerpo: { code: 'P0002', message: 'La cuenta no existe.' } };
    par[1].activo = activo;
    if (!activo) for (const [rt, id] of refresh) if (id === idUsuario) refresh.delete(rt);
    registrar(activo ? 'reactivacion' : 'baja', yo, par[1]);
    return { cuerpo: { ok: true } };
  }

  async function leerCuerpo(req) {
    if (req.body !== undefined) return req.body;
    return new Promise((ok) => {
      let d = '';
      req.on('data', (c) => (d += c));
      req.on('end', () => {
        try { ok(d ? JSON.parse(d) : {}); } catch { ok({}); }
      });
    });
  }

  async function leerBruto(req) {
    if (Buffer.isBuffer(req.body)) return req.body;
    if (req.body instanceof Uint8Array) return Buffer.from(req.body);
    return new Promise((ok) => {
      const trozos = [];
      req.on('data', (c) => trozos.push(Buffer.from(c)));
      req.on('end', () => ok(Buffer.concat(trozos)));
    });
  }

  /** Atiende una petición. `ruta` es la ruta sin el prefijo de montaje (/auth/v1/…, /rest/v1/…, /admin/…). */
  async function manejar(req, res) {
    const url = new URL(req.url, 'http://demo');
    const ruta = url.pathname;
    const json = (st, o) => { res.statusCode = st; res.setHeader('content-type', 'application/json'); res.end(o === undefined ? '' : JSON.stringify(o)); };
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', '*');
    res.setHeader('access-control-allow-methods', 'GET,POST,PATCH,PUT,OPTIONS');
    if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
    const esAlmacen = ruta.startsWith('/storage/v1/');
    const cuerpo = req.method === 'GET' || esAlmacen ? {} : await leerCuerpo(req);
    const bearer = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    const claims = bearer && bearer !== anonKey ? verificar(bearer) : null;
    const par = claims && porId(claims.sub);
    const yo = par?.[1]?.activo ? par[1] : null;

    // ---- servicio-procesos ----
    if (ruta === '/health') return json(200, { ok: true, ambiente: 'demostracion' });
    if (ruta.startsWith('/invitacion/') && req.method === 'GET') {
      const inv = invitacionVigente(decodeURIComponent(ruta.slice('/invitacion/'.length)));
      return inv ? json(200, { correo: inv.correo_destino, rol: inv.rol }) : json(404, { detail: 'invitacion_no_valida_o_vencida' });
    }
    if (ruta === '/invitacion/canjear' && req.method === 'POST') {
      if (String(cuerpo.password ?? '').length < 10) return json(422, { detail: 'contrasena_muy_corta' });
      const inv = invitacionVigente(cuerpo.token);
      if (!inv) return json(404, { detail: 'invitacion_no_valida_o_vencida' });
      const u = agregar(inv.correo_destino, cuerpo.password, String(cuerpo.nombre ?? '').trim() || inv.correo_destino, inv.rol);
      inv.usada_en = ahoraIso();
      inv.id_usuario_creado = u.id;
      registrar('alta', null, u, { rol: u.rol, via: 'invitacion' });
      return json(201, { id_usuario: u.id, correo: inv.correo_destino, rol: inv.rol });
    }
    // ---- Solo demostración: lo que llegaría por correo al pedir la recuperación de contraseña ----
    if (ruta === '/__demo/recuperacion' && req.method === 'GET') {
      const r = recuperaciones.get(String(url.searchParams.get('correo') ?? '').toLowerCase());
      if (!r) return json(404, { detalle: 'No hay correo de recuperación para esa cuenta.' });
      const ahora = Math.floor(Date.now() / 1000);
      const fragmento = `access_token=${r.token}&expires_in=${expiraEn}&expires_at=${ahora + expiraEn}&refresh_token=demo&token_type=bearer&type=recovery`;
      return json(200, { redirect_to: r.redirect_to, fragmento });
    }

    // ---- GoTrue y PostgREST: exigen la apikey pública ----
    const enlaceFirmado = req.method === 'GET' && ruta.startsWith('/storage/v1/object/sign/evidencias/'); // el token del enlace autoriza; no lleva apikey
    if (req.headers.apikey !== anonKey && !enlaceFirmado) return json(401, { message: 'No API key found in request' });

    if (ruta === '/auth/v1/token') {
      const g = url.searchParams.get('grant_type');
      if (g === 'password') {
        const correo = String(cuerpo.email ?? '').trim().toLowerCase();
        const u = usuarios.get(correo);
        if (!u || u.password !== cuerpo.password) return json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        if (!u.activo) return json(400, { code: 400, error_code: 'user_banned', msg: 'User is banned' });
        u.ultimo_acceso = ahoraIso();
        registrar('acceso', u, u);
        return json(200, emitir(u, correo));
      }
      if (g === 'refresh_token') {
        const id = refresh.get(cuerpo.refresh_token);
        const p = id && porId(id);
        if (!p || !p[1].activo) return json(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' });
        refresh.delete(cuerpo.refresh_token);
        return json(200, emitir(p[1], p[0]));
      }
      return json(400, { msg: 'unsupported_grant_type' });
    }
    // Recuperación de contraseña: como GoTrue, responde 200 exista o no la cuenta (no revela si existe).
    if (ruta === '/auth/v1/recover' && req.method === 'POST') {
      const correo = String(cuerpo.email ?? '').trim().toLowerCase();
      const u = usuarios.get(correo);
      if (u?.activo) {
        const ahora = Math.floor(Date.now() / 1000);
        const token = firmar({ sub: u.id, email: correo, role: 'authenticated', aud: 'authenticated', recuperacion: true, iat: ahora, exp: ahora + expiraEn });
        recuperaciones.set(correo, { token, redirect_to: url.searchParams.get('redirect_to') });
      }
      return json(200, {});
    }
    // Contraseña nueva con el token de recuperación (de un solo uso) o con una sesión normal.
    if (ruta === '/auth/v1/user' && req.method === 'PUT') {
      const p = claims && porId(claims.sub);
      const vigente = claims?.recuperacion ? [...recuperaciones.values()].some((r) => r.token === bearer) : !!p;
      if (!p || !vigente) return json(401, { code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' });
      const nueva = String(cuerpo.password ?? '');
      if (nueva.length < 6) return json(422, { code: 422, error_code: 'weak_password', msg: 'Password should be at least 6 characters.' });
      if (nueva === p[1].password) return json(422, { code: 422, error_code: 'same_password', msg: 'New password should be different from the old password.' });
      p[1].password = nueva;
      registrar('cambio_contrasena', p[1], p[1]);
      return json(200, { id: p[1].id, email: p[0] });
    }
    if (ruta === '/auth/v1/logout') {
      if (!claims) return json(401, { message: 'invalid JWT' });
      if (!claims.recuperacion) for (const [rt, id] of refresh) if (id === claims.sub) refresh.delete(rt);
      for (const [c, r] of recuperaciones) if (r.token === bearer) recuperaciones.delete(c); // la sesión de recuperación se revoca
      res.statusCode = 204;
      return res.end();
    }

    // ---- Storage (bucket privado `evidencias`, Bloque 3): subir con la sesión de la persona, firmar y bajar ----
    if (esAlmacen) {
      const mAlm = /^\/storage\/v1\/object\/(sign\/)?evidencias\/(.+)$/.exec(ruta);
      if (!mAlm) return json(404, { statusCode: '404', error: 'not_found', message: 'Bucket not found' });
      const rutaObj = mAlm[2].split('/').map(decodeURIComponent).join('/');
      // El enlace firmado se abre sin sesión (lo autoriza el token, como en Supabase); todo lo demás exige sesión.
      if (mAlm[1] && req.method === 'GET') {
        const obj = almacen.get(rutaObj);
        if (!obj || url.searchParams.get('token') !== 'demo') return json(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
        res.statusCode = 200; res.setHeader('content-type', obj.mime); return res.end(obj.contenido);
      }
      if (!yo) return json(400, { statusCode: '403', error: 'Unauthorized', message: 'Invalid Compact JWS' });
      if (mAlm[1] && req.method === 'POST') {
        const ev = evidencias.find((e) => e.url_archivo === `evidencias/${rutaObj}`);
        const m = ev && mediciones.find((x) => x.id === ev.id_medicion);
        if (!ev || !m || !veMedicion(m, yo)) return json(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
        return json(200, { signedURL: `/object/sign/evidencias/${rutaObj.split('/').map(encodeURIComponent).join('/')}?token=demo` });
      }
      if (!mAlm[1] && req.method === 'POST') {
        const bruto = await leerBruto(req);
        const mime = String(req.headers['content-type'] ?? '');
        const [idMed, nombreArch] = rutaObj.split('/');
        const m = mediciones.find((x) => x.id === idMed);
        const ext = EXT_EVIDENCIA[mime];
        // Política del bucket: solo quien capturó la medición, con la medición en borrador o rechazada, y un archivo PDF/JPG/PNG de hasta 10 MB con ruta <id>/<sha256>.<ext>.
        const permitido = !!m && yo.rol === 'administrador' && m.usuario_captura === yo.id && ['borrador', 'rechazado'].includes(m.estado)
          && !!ext && new RegExp(`^[0-9a-f]{64}\\.${ext}$`).test(nombreArch ?? '') && bruto.length >= 1 && bruto.length <= MAX_EVIDENCIA && rutaObj.split('/').length === 2;
        if (!permitido) return json(400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
        if (almacen.has(rutaObj)) return json(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
        almacen.set(rutaObj, { bytes: bruto.length, mime, contenido: bruto });
        return json(200, { Key: `evidencias/${rutaObj}`, Id: crypto.randomUUID() });
      }
      return json(405, { message: 'método no permitido' });
    }

    if (!ruta.startsWith('/rest/v1/')) return json(404, { message: 'no existe' });
    const perfilEsquema = req.headers['accept-profile'] ?? req.headers['content-profile'];
    if (perfilEsquema !== 'api') return json(406, { code: 'PGRST106', message: 'Invalid schema' });
    const esAnon = !bearer || bearer === anonKey;
    if (!esAnon && !claims) return json(401, { code: 'PGRST301', message: 'JWT invalid' });
    const nombre = ruta.slice('/rest/v1/'.length);

    if (nombre.startsWith('rpc/')) {
      if (!yo) return json(401, { code: 'PGRST301', message: 'Inicie sesión para continuar.' });
      const fn = funciones[nombre.slice(4)];
      if (!fn) return json(404, { code: 'PGRST202', message: `La función ${nombre.slice(4)} no está disponible en la demostración.` });
      const r = fn(cuerpo ?? {}, yo);
      if (r.paginar && Array.isArray(r.cuerpo)) {
        // limit/offset como PostgREST, y nunca más de `maxFilas` por llamada (max-rows).
        const desde = Math.max(0, Number(url.searchParams.get('offset')) || 0);
        const pedido = url.searchParams.has('limit') ? Math.max(0, Number(url.searchParams.get('limit'))) : Infinity;
        return json(r.status ?? 200, r.cuerpo.slice(desde, desde + Math.min(pedido, maxFilas)));
      }
      return json(r.status ?? 200, r.cuerpo);
    }

    const rango = /^(\d+)-(\d+)$/.exec(req.headers.range ?? '');
    const paginar = (filas) => {
      const desde = rango ? Number(rango[1]) : 0;
      const hasta = Math.min(rango ? Number(rango[2]) : 999, desde + 999);
      return filas.slice(desde, hasta + 1);
    };

    if (Object.hasOwn(catalogo, nombre)) {
      if (!esAnon && !(yo && par[1].conPerfil)) return json(200, []);
      let filas = catalogo[nombre];
      if (esAnon && nombre === 'indicador') filas = filas.filter((i) => i.activo);
      if (esAnon && nombre === 'instrumento_origen') filas = filas.filter((i) => i.publicado && i.activo !== false);
      return json(200, paginar(filtrar(filas, url.searchParams)));
    }

    if (nombre === 'mi_perfil') return json(200, par?.[1]?.conPerfil ? [filaPerfil(par[1], par[0])] : []);
    if (!yo) return json(esAnon ? 401 : 200, esAnon ? { code: '42501', message: `permission denied for view ${nombre}` } : []);
    if (nombre === 'perfil' && req.method === 'GET') {
      return json(200, yo.rol === 'capturista' ? [filaPerfil(yo, par[0])] : [...usuarios].map(([c, u]) => filaPerfil(u, c)));
    }
    // H1 (Bloque 1, migración 262): nadie edita api.perfil directo; la baja y la reactivación son por funciones.
    if (nombre === 'perfil' && ['PATCH', 'PUT', 'POST', 'DELETE'].includes(req.method)) {
      return json(403, { code: '42501', message: 'permission denied for view perfil' });
    }
    if (nombre === 'bitacora') return json(200, paginar(yo.rol === 'capturista' ? bitacora.filter((b) => b.objetivo_id_usuario === yo.id) : bitacora));
    if (nombre === 'bitacora_operativa') return json(200, paginar(yo.rol === 'capturista' ? bitacoraOperativa.filter((b) => b.codigo_usuario === yo.id.slice(0, 8)) : bitacoraOperativa));
    if (nombre === 'bitacora_catalogos') {
      // Muestra para la bitácora de la administración (el servidor real la lee de api.bitacora_catalogos con RLS).
      const base = [
        { id: 'k1', creado_en: ahoraIso(), actor_id_usuario: yo.id, rol: yo.rol, actor_nombre: yo.nombre, tabla: 'eje_tematico', recurso_id: '3', accion: 'UPDATE', titulo: 'Movilidad Activa' },
        { id: 'k2', creado_en: ahoraIso(), actor_id_usuario: yo.id, rol: yo.rol, actor_nombre: yo.nombre, tabla: 'capa_indicador', recurso_id: 'DIt01|IND-001', accion: 'INSERT', titulo: 'DIt01|IND-001' },
        { id: 'k3', creado_en: ahoraIso(), actor_id_usuario: yo.id, rol: yo.rol, actor_nombre: yo.nombre, tabla: 'invitacion', recurso_id: 'inv-1', accion: 'INSERT', titulo: 'nuevo@campeche.gob.mx' },
      ];
      return json(200, paginar(yo.rol === 'administrador_titular' ? base : yo.rol === 'capturista' ? [] : base.filter((b) => b.tabla !== 'invitacion')));
    }
    // Bloque 3 (265): mediciones y su evidencia, con la RLS de la base. api.medicion_indicador trae `motivo_sin_dato`; nunca el rol anon.
    if (nombre === 'medicion_indicador') return json(200, paginar(filtrar(mediciones.filter((m) => veMedicion(m, yo)), url.searchParams)));
    if (nombre === 'evidencia_medicion') {
      const visibles = evidencias.filter((e) => { const m = mediciones.find((x) => x.id === e.id_medicion); return !!m && veMedicion(m, yo); });
      return json(200, paginar(filtrar(visibles, url.searchParams)));
    }
    // Bloque 2: api.indicador_envio y api.dictamen solo las leen Administrador, Titular y Auditor (el Capturista recibe vacío).
    if (nombre === 'indicador_envio' || nombre === 'dictamen') {
      const lee = ['administrador', 'administrador_titular', 'auditor'].includes(yo.rol);
      const filas = nombre === 'indicador_envio'
        ? [...envios].map(([id, e]) => ({ id_indicador: id, enviado_revision_en: e.en, enviado_revision_por: e.por }))
        : [...dictamenesIndicador, ...dictamenesMedicion];
      return json(200, paginar(lee ? filtrar(filas, url.searchParams) : []));
    }
    if (nombre === 'dia_inhabil') return json(200, paginar(filtrar(diasInhabiles, url.searchParams)));
    return json(404, { code: 'PGRST205', message: `No existe la tabla api.${nombre}.` });
  }

  /** Siembra devoluciones de capas o instrumentos (pruebas y demostración). Cada fila: { tipo, objeto_id, titulo, motivo, devuelto_en, devuelto_por, id_destinatario, destinatario, fecha_limite, estado_guardado, decidido_en, decidido_por }; sin `estado_guardado` = sin fila de seguimiento. */
  const sembrarDevoluciones = (filas) => { for (const f of filas) devolucionesSembradas.push({ id_dictamen: crypto.randomUUID(), ...f }); return devolucionesSembradas.length; };
  /** Solo pruebas y demostración: siembra una medición ya existente (p. ej. una anterior a la 265, capturada por un Capturista). Devuelve la fila. */
  const sembrarMedicion = (fila) => {
    const m = { id: crypto.randomUUID(), usuario_validacion: null, valor: null, valor_texto: null, desagregaciones: {}, estado: 'borrador', fecha_captura: ahoraIso(), fecha_validacion: null, created_at: ahoraIso(), updated_at: ahoraIso(), motivo_sin_dato: null, ...fila };
    mediciones.push(m);
    return m;
  };
  /** Solo pruebas: mueve la fecha límite de una devolución de medición (para no esperar 10 días hábiles de verdad). */
  const moverFechaLimite = (idDictamen, fecha) => { const x = seguimientos.find((y) => y.id_dictamen === idDictamen); if (x) x.fecha_limite = fecha; return !!x; };
  return { manejar, agregar, usuarios, refresh, bitacora, sembrarDevoluciones, devolucionesSembradas, sembrarMedicion, moverFechaLimite, mediciones, evidencias, seguimientos, almacen };
}

/**
 * Cuentas de la demostración. Las de @campeche.gob.mx usan como contraseña el nombre del perfil; las
 * sesim*@gmail.com replican las de desarrollo que crea SESIM_Backend/scripts/seed_dev.py con su
 * PASSWORD_DEV, para entrar con las mismas credenciales con o sin Docker.
 */
const PASSWORD_DEV = 'SesimDev2026!';
export const CUENTAS_DEMOSTRACION = [
  { correo: 'titular@campeche.gob.mx', password: 'titular', nombre: 'Administrador Titular', rol: 'administrador_titular' },
  { correo: 'administrador@campeche.gob.mx', password: 'administrador', nombre: 'Administrador', rol: 'administrador' },
  { correo: 'auditor@campeche.gob.mx', password: 'auditor', nombre: 'Auditor', rol: 'auditor' },
  { correo: 'capturista@campeche.gob.mx', password: 'capturista', nombre: 'Capturista', rol: 'capturista' },
  { correo: 'sesimadmintitular@gmail.com', password: PASSWORD_DEV, nombre: 'Administrador titular de prueba', rol: 'administrador_titular' },
  { correo: 'sesimadmin@gmail.com', password: PASSWORD_DEV, nombre: 'Administrador de prueba', rol: 'administrador' },
  { correo: 'sesimauditor1@gmail.com', password: PASSWORD_DEV, nombre: 'Auditor de prueba 1', rol: 'auditor' },
  { correo: 'sesimauditor2@gmail.com', password: PASSWORD_DEV, nombre: 'Auditor de prueba 2', rol: 'auditor' },
  { correo: 'sesimcapturista1@gmail.com', password: PASSWORD_DEV, nombre: 'Capturista de prueba 1', rol: 'capturista' },
  { correo: 'sesimcapturista2@gmail.com', password: PASSWORD_DEV, nombre: 'Capturista de prueba 2', rol: 'capturista' },
];
