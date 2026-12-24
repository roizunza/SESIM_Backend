import { backend } from './supabase';
import { huellaSha256, validarArchivoEvidencia, EVIDENCIA_TIPOS } from './catalogoApi';
import { planAnexo } from './datosMedicion';

/**
 * Capa de datos REAL del cajón «Datos» (Bloque 3 · Paso 2). Reemplazó a la simulación en memoria (`capturaSimulada.js`, ya retirada).
 *
 * Lecturas (la RLS de la base decide qué ve cada perfil):
 *   api.medicion_indicador · api.periodo · api.evidencia_medicion (vigentes) · api.fn_mediciones_devueltas() ·
 *   api.fn_pendientes_rechazo(true) (solo las de tipo «medicion») · api.perfil (nombres; si no se puede leer, se sigue sin ellos).
 * Escrituras (todas funciones api.fn_* de la migración 265; el servidor valida rol, estado, cuatro ojos y plazo):
 *   Administrador: fn_guardar_medicion · fn_registrar_evidencia · fn_ligar_evidencia · fn_enviar_medicion_revision · fn_decidir_rechazo.
 *   Titular:       fn_dictaminar_medicion · fn_reabrir_rechazo.
 * El archivo del anexo va al bucket privado `evidencias` en la ruta <id_medicion>/<sha256>.<ext>, con la sesión de la persona.
 *
 * Esta capa no decide permisos: si el servidor rechaza, se muestra su mensaje. Tampoco guarda nada en el navegador.
 * `crearApiDatos(cliente)` arma todo sobre un cliente del backend (la interfaz usa el de la sesión; las pruebas, uno apuntado a la demostración).
 */

const mensajeDe = (e) => e?.message || String(e);

const vacio = () => ({
  cargado: false, cargando: false, error: '',
  lecturas: { mediciones: [], periodos: [], evidencias: [], devueltas: [], seguimientos: [], perfiles: [] },
});

export function crearApiDatos(cliente) {
  const rpc = (nombre, args) => cliente.rpc(nombre, args);
  const leer = (tabla, query) => cliente.leer(tabla, { query });
  let estado = vacio();
  const oyentes = new Set();
  const emitir = (parcial) => { estado = { ...estado, ...parcial }; oyentes.forEach((f) => f()); };

  /** Tienda mínima (patrón suscribir/leer, compatible con useSyncExternalStore). */
  const tiendaDatos = {
    leer: () => estado,
    suscribir: (f) => { oyentes.add(f); return () => oyentes.delete(f); },
  };

  // Al entrar o salir de la sesión cambia lo que la RLS deja ver: se descarta lo leído.
  cliente.suscribir(() => { estado = vacio(); oyentes.forEach((f) => f()); });

  let enVuelo = null;

  /** Lee del servidor todo lo que necesita el cajón. Reutiliza la carga en curso. */
  function cargarDatos() {
    if (enVuelo) return enVuelo;
    emitir({ cargando: true });
    enVuelo = (async () => {
      try {
        const [mediciones, periodos, evidencias, devueltas, pendientes, perfiles] = await Promise.all([
          leer('medicion_indicador', 'select=*&order=updated_at.desc'),
          leer('periodo', 'select=*&order=id'),
          leer('evidencia_medicion', 'select=*&vigente=eq.true&order=fecha_subida.desc'),
          rpc('fn_mediciones_devueltas', {}),
          rpc('fn_pendientes_rechazo', { p_incluir_cerrados: true }),
          leer('perfil', 'select=id_usuario,nombre').catch(() => []),
        ]);
        emitir({
          cargado: true, cargando: false, error: '',
          lecturas: {
            mediciones, periodos, evidencias, perfiles,
            devueltas: Array.isArray(devueltas) ? devueltas : [],
            seguimientos: (Array.isArray(pendientes) ? pendientes : []).filter((s) => s.objeto_tipo === 'medicion'),
          },
        });
      } catch (e) {
        emitir({ cargando: false, error: mensajeDe(e) || 'No se pudieron leer las mediciones.' });
      } finally {
        enVuelo = null;
      }
    })();
    return enVuelo;
  }

  async function conRecarga(fn) {
    try { return await fn(); } finally { try { await cargarDatos(); } catch { /* queda en el estado */ } }
  }

  /**
   * Guarda lo declarado, sube y liga el anexo y, si se pide, envía al Titular. Un paso a la vez; cada unidad es independiente:
   *  1. fn_guardar_medicion por unidad (crea o corrige; el servidor crea el periodo).
   *  2. Anexo único: se sube UNA vez y se registra en la primera medición (fn_registrar_evidencia); a las demás se liga (fn_ligar_evidencia).
   *  3. Si `enviar`: fn_enviar_medicion_revision por unidad (el servidor exige evidencia vigente y plazo abierto).
   * `plan`: salida de planGuardado. `anexo`: { archivo?, tipoDocumento, existente? }. `previos`: registros del indicador y periodo.
   * Devuelve { guardadas, enviadas, fallos: [{ etapa, nombreUnidad?, mensaje }], anexo: 'subido'|'ligado'|null }. No lanza: lo que falló va en `fallos`.
   */
  async function guardarLote({ plan, anexo = null, enviar = false, previos = [] }) {
    const r = { guardadas: [], enviadas: [], fallos: [], anexo: null };
    try {
      for (const op of plan.operaciones) {
        try {
          const fila = await rpc('fn_guardar_medicion', { p_datos: op.cuerpo });
          r.guardadas.push({ unidad: op.unidad, nombreUnidad: op.nombreUnidad, id: fila.id });
        } catch (e) {
          r.fallos.push({ etapa: 'guardar', nombreUnidad: op.nombreUnidad, mensaje: mensajeDe(e) });
        }
      }
      const huellaPrevia = new Map(previos.map((p) => [p.id, p.anexo?.huella ?? null]));
      const conAnexo = previos.filter((p) => p.anexo && p.esMia !== false);

      if (r.guardadas.length && (anexo?.archivo || anexo?.existente)) {
        try {
          const archivo = anexo.archivo ?? null;
          let huella = null;
          if (archivo) {
            const falla = validarArchivoEvidencia(archivo);
            if (falla) throw new Error(falla);
            huella = await huellaSha256(archivo);
          }
          const pa = planAnexo({
            huellaNueva: huella, anexoActual: anexo.existente ?? null,
            previos: conAnexo.map((p) => ({ id: p.id, huella: p.anexo.huella })),
            guardadas: r.guardadas.map((g) => ({ id: g.id, huellaVigente: huellaPrevia.get(g.id) ?? null })),
          });
          if (pa.subir) {
            const ruta = `${pa.origen}/${huella}.${EVIDENCIA_TIPOS[archivo.type]}`;
            try {
              await cliente.subirObjeto('evidencias', ruta, archivo, archivo.type);
            } catch (e) {
              // La ruta lleva la huella: si ya está el objeto, es el mismo contenido (un intento anterior subió pero no alcanzó a registrar).
              if (e?.codigo !== 'Duplicate') throw e;
            }
            await rpc('fn_registrar_evidencia', { p_id_medicion: pa.origen, p_tipo_documento: anexo.tipoDocumento, p_hash: huella, p_mime: archivo.type, p_bytes: archivo.size });
            r.anexo = 'subido';
          }
          if (pa.ligar.length) {
            await rpc('fn_ligar_evidencia', { p_id_origen: pa.origen, p_ids_destino: pa.ligar });
            r.anexo = r.anexo ?? 'ligado';
          }
        } catch (e) {
          r.fallos.push({ etapa: 'anexo', mensaje: mensajeDe(e) });
        }
      }

      // Sin el anexo bien puesto no se envía nada: el servidor lo rechazaría (R12) y se quedaría a medias.
      if (enviar && !r.fallos.some((f) => f.etapa === 'anexo')) {
        for (const g of r.guardadas) {
          try {
            await rpc('fn_enviar_medicion_revision', { p_id: g.id });
            r.enviadas.push(g);
          } catch (e) {
            r.fallos.push({ etapa: 'enviar', nombreUnidad: g.nombreUnidad, mensaje: mensajeDe(e) });
          }
        }
      }
    } finally {
      try { await cargarDatos(); } catch { /* el error de lectura queda en el estado */ }
    }
    return r;
  }

  return {
    tiendaDatos,
    cargarDatos,
    guardarLote,
    /** Titular: 'validar' | 'publicar' | 'rechazar' (rechazar exige comentario; cuatro ojos y estado los valida el servidor). */
    dictaminarMedicion: (id, decision, comentario = null) => conRecarga(() => rpc('fn_dictaminar_medicion', { p_id: id, p_decision: decision, p_comentario: comentario })),
    /** Administrador: retomar o quitar de su lista una devolución (solo la persona a quien se devolvió). */
    decidirDevolucion: (idDictamen, decision) => conRecarga(() => rpc('fn_decidir_rechazo', { p_id_dictamen: idDictamen, p_decision: decision })),
    /** Titular: reabre una devolución vencida o quitada para dar otros 10 días hábiles. */
    reabrirDevolucion: (idDictamen) => conRecarga(() => rpc('fn_reabrir_rechazo', { p_id_dictamen: idDictamen })),
    /** Abre el anexo con un enlace temporal firmado (la política del bucket decide quién puede). */
    urlAnexo: (anexo) => cliente.urlFirmada('evidencias', String(anexo.ruta).replace(/^evidencias\//, '')),
  };
}

/** La instancia de la interfaz: sobre el cliente de la sesión. */
export const { tiendaDatos, cargarDatos, guardarLote, dictaminarMedicion, decidirDevolucion, reabrirDevolucion, urlAnexo } = crearApiDatos(backend);
