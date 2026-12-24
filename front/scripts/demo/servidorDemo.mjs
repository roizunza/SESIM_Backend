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
    fn_pendientes_rechazo: ({ p_incluir_cerrados }, yo) => ({
      cuerpo: dictamenes.filter((d) => (p_incluir_cerrados || ['pendiente', 'retomada'].includes(d.estado)) && (yo.rol !== 'capturista' || d.id_destinatario === yo.id)),
    }),
    fn_decidir_rechazo: ({ p_id_dictamen, p_decision }) => {
      const d = dictamenes.find((x) => x.id_dictamen === p_id_dictamen);
      if (d) d.estado = p_decision === 'retomar' ? 'retomada' : 'descartada';
      return { cuerpo: { ok: !!d } };
    },
    fn_reabrir_rechazo: ({ p_id_dictamen }) => {
      const d = dictamenes.find((x) => x.id_dictamen === p_id_dictamen);
      if (d) d.estado = 'pendiente';
      return { cuerpo: { ok: !!d } };
    },
    /* ---- Bloque 2 (migración 264): reporte R4 del Auditor. Solo lectura; «vencida» se calcula al vuelo, sin anotar nada. ---- */
    fn_reporte_devoluciones: ({ p_desde = null, p_hasta = null, p_tipo = null }, yo) => {
      if (yo.rol !== 'auditor') return ERROR_ROL('consultar el reporte de devoluciones (reporte del Auditor)');
      const tipo = recortar(p_tipo);
      if (tipo && !['capa', 'instrumento', 'indicador'].includes(tipo)) return { status: 400, cuerpo: { code: '22023', message: `El tipo "${tipo}" no es valido: use capa, instrumento o indicador.` } };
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
      const filas = [...deCapaOInstrumento, ...deIndicador]
        .filter((f) => (!tipo || f.tipo === tipo) && (!p_desde || diaMx(new Date(f.devuelto_en)) >= p_desde) && (!p_hasta || diaMx(new Date(f.devuelto_en)) <= p_hasta))
        .sort((a, b) => (a.devuelto_en < b.devuelto_en ? 1 : a.devuelto_en > b.devuelto_en ? -1 : a.tipo.localeCompare(b.tipo) || a.objeto_id.localeCompare(b.objeto_id) || a.id_dictamen.localeCompare(b.id_dictamen)));
      return { cuerpo: filas, paginar: true };
    },
    fn_guardar_dia_inhabil: ({ p_fecha, p_descripcion }, yo) => {
      if (!['administrador', 'administrador_titular'].includes(yo.rol)) return ERROR_ROL('registrar días inhábiles');
      if (!p_fecha) return { status: 400, cuerpo: { code: '22023', message: 'Indique la fecha.' } };
      const i = diasInhabiles.findIndex((d) => d.fecha === p_fecha);
      const fila = { fecha: p_fecha, descripcion: p_descripcion ?? '' };
      if (i >= 0) diasInhabiles[i] = fila; else diasInhabiles.push(fila);
      return { cuerpo: fila };
    },
    fn_quitar_dia_inhabil: ({ p_fecha }, yo) => {
      if (!['administrador', 'administrador_titular'].includes(yo.rol)) return ERROR_ROL('quitar días inhábiles');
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

  /** Atiende una petición. `ruta` es la ruta sin el prefijo de montaje (/auth/v1/…, /rest/v1/…, /admin/…). */
  async function manejar(req, res) {
    const url = new URL(req.url, 'http://demo');
    const ruta = url.pathname;
    const json = (st, o) => { res.statusCode = st; res.setHeader('content-type', 'application/json'); res.end(o === undefined ? '' : JSON.stringify(o)); };
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', '*');
    res.setHeader('access-control-allow-methods', 'GET,POST,PATCH,PUT,OPTIONS');
    if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
    const cuerpo = req.method === 'GET' ? {} : await leerCuerpo(req);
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
    if (req.headers.apikey !== anonKey) return json(401, { message: 'No API key found in request' });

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
    // Bloque 2: api.indicador_envio y api.dictamen solo las leen Administrador, Titular y Auditor (el Capturista recibe vacío).
    if (nombre === 'indicador_envio' || nombre === 'dictamen') {
      const lee = ['administrador', 'administrador_titular', 'auditor'].includes(yo.rol);
      const filas = nombre === 'indicador_envio'
        ? [...envios].map(([id, e]) => ({ id_indicador: id, enviado_revision_en: e.en, enviado_revision_por: e.por }))
        : dictamenesIndicador;
      return json(200, paginar(lee ? filtrar(filas, url.searchParams) : []));
    }
    if (nombre === 'dia_inhabil') return json(200, paginar(filtrar(diasInhabiles, url.searchParams)));
    return json(404, { code: 'PGRST205', message: `No existe la tabla api.${nombre}.` });
  }

  /** Siembra devoluciones de capas o instrumentos (pruebas y demostración). Cada fila: { tipo, objeto_id, titulo, motivo, devuelto_en, devuelto_por, id_destinatario, destinatario, fecha_limite, estado_guardado, decidido_en, decidido_por }; sin `estado_guardado` = sin fila de seguimiento. */
  const sembrarDevoluciones = (filas) => { for (const f of filas) devolucionesSembradas.push({ id_dictamen: crypto.randomUUID(), ...f }); return devolucionesSembradas.length; };
  return { manejar, agregar, usuarios, refresh, bitacora, sembrarDevoluciones, devolucionesSembradas };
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
