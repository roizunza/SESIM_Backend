/**
 * Envío a revisión y devolución de indicadores (Bloque 2, migración 263).
 *
 *  · `api.indicador` (la vista pública) NO trae el envío: viene de `api.indicador_envio` (solo Administrador, Titular y Auditor).
 *  · «Devuelto» no es un estado guardado: es un indicador sin aprobar, NO enviado, con una nota `rechazar` en `api.dictamen`.
 *  · Las lecturas de esta pantalla son de Administrador y Titular. Si una de las tres falla, falla la lectura completa: nunca se
 *    supone «no enviado» por no haber podido leer el envío (se mostraría al Administrador algo que ya está en manos del Titular).
 *
 * `fusionarEnvio` es pura (se prueba sin red). Las funciones de la base se llaman en `catalogoApi.js`.
 */
import { backend } from './supabase';

const MARCA_FECHA = (d) => String(d?.fecha ?? '');

/**
 * Une a cada indicador su envío (`enviado_revision_en`, `enviado_revision_por`) y su devolución más reciente
 * (`ultima_devolucion = { comentario, fecha, id }` o null). No modifica los arreglos de entrada.
 */
export function fusionarEnvio(indicadores, envios, dictamenes) {
  const porEnvio = new Map((envios ?? []).map((e) => [e.id_indicador, e]));
  const ultima = new Map();
  for (const d of dictamenes ?? []) {
    if (d.objeto_tipo !== 'indicador' || d.decision !== 'rechazar') continue;
    const previa = ultima.get(d.objeto_id);
    if (!previa || MARCA_FECHA(d) > MARCA_FECHA(previa)) ultima.set(d.objeto_id, d);
  }
  return (indicadores ?? []).map((i) => {
    const e = porEnvio.get(i.id);
    const d = ultima.get(i.id);
    return {
      ...i,
      enviado_revision_en: e?.enviado_revision_en ?? null,
      enviado_revision_por: e?.enviado_revision_por ?? null,
      ultima_devolucion: d ? { id: d.id ?? null, comentario: d.comentario ?? '', fecha: d.fecha ?? null } : null,
    };
  });
}

const Q_ENVIO = 'select=id_indicador,enviado_revision_en,enviado_revision_por';
const Q_DEVOLUCION = 'select=*&objeto_tipo=eq.indicador&decision=eq.rechazar&order=fecha.desc';

/** Todos los indicadores con su envío y su última devolución (lista de la mesa y bandeja del riel). */
export async function leerIndicadores(cliente = backend) {
  const [filas, envios, dictamenes] = await Promise.all([
    cliente.leer('indicador', { query: 'select=*&order=id' }),
    cliente.leer('indicador_envio', { query: Q_ENVIO }),
    cliente.leer('dictamen', { query: Q_DEVOLUCION }),
  ]);
  return fusionarEnvio(filas, envios, dictamenes);
}

/** Un solo indicador, fresco (tras guardar, enviar, aprobar o devolver). */
export async function leerIndicador(id, cliente = backend) {
  const k = encodeURIComponent(id);
  const [filas, envios, dictamenes] = await Promise.all([
    cliente.leer('indicador', { query: `select=*&id=eq.${k}` }),
    cliente.leer('indicador_envio', { query: `${Q_ENVIO}&id_indicador=eq.${k}` }),
    cliente.leer('dictamen', { query: `${Q_DEVOLUCION}&objeto_id=eq.${k}` }),
  ]);
  return fusionarEnvio(filas, envios, dictamenes)[0] ?? null;
}
