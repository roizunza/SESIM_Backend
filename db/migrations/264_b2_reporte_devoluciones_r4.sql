-- Bloque 2 · Paso 3A (23-dic-2026) · Reporte R4 «Devoluciones y plazos» del Auditor: SOLO la parte de base de datos.
--
-- SIN CAMBIOS AL DER: no crea ni modifica tablas, columnas, índices, vistas, políticas ni disparadores. Agrega UNA función de solo lectura y sus permisos.
--
-- api.fn_reporte_devoluciones(p_desde date default null, p_hasta date default null, p_tipo text default null)
--   Una fila por cada dictamen de devolución (core.dictamen.decision = 'rechazar') de una CAPA, un INSTRUMENTO o un INDICADOR.
--   · Capas e instrumentos: motivo, quién devolvió, a quién se devolvió (core.rechazo_seguimiento), fecha límite, días hábiles restantes y estado.
--     El estado se CALCULA AL VUELO: un seguimiento 'pendiente' o 'retomada' cuya fecha límite ya pasó sale como 'vencida' aunque la fila aún diga
--     'pendiente' (esa fila la actualiza core.vencer_rechazos() al consultar el panel «Devoluciones»; el reporte NO la llama). `estado_guardado` conserva
--     lo que dice la tabla para que se vea cuándo difieren.
--     Una devolución SIN fila de seguimiento (objetos de la carga inicial: no hay a quién avisar) NO se omite: sale con estado 'sin_seguimiento',
--     sin destinatario ni plazo.
--   · Indicadores (Bloque 2, migración 263): la nota del Titular, SIN plazo ni destinatario (estado 'sin_plazo').
--   · Las MEDICIONES (y los demás objetos de core.dictamen) quedan fuera hasta que se defina su plazo.
--
-- SOLO LECTURA, por construcción y no solo por intención:
--   · la función es STABLE (el motor rechaza cualquier escritura dentro de ella y PostgREST la ejecuta en una transacción de solo lectura);
--   · NO llama a core.vencer_rechazos() ni a ninguna función que escriba; calcula «vencida» con core.hoy_mx() y core.dias_habiles_entre();
--   · las pruebas comprueban además que, tras llamarla, ni core.rechazo_seguimiento ni core.bitacora_cambio cambian.
--
-- PERMISOS (decisión de Rocío, 23-dic-2026): SOLO el Auditor (coherente con R1–R3, que son reportes del Auditor). Administrador, Titular y Capturista reciben 42501
-- (core.exigir_rol); anon ni siquiera puede ejecutarla. Los paneles operativos siguen igual: api.fn_pendientes_rechazo no se toca.
--
-- FILTROS (todos opcionales; nulo o vacío = sin filtro):
--   p_desde, p_hasta  fecha de la devolución en hora de Ciudad de México (la misma que core.hoy_mx()), AMBAS INCLUYENTES. p_desde > p_hasta → 22023.
--   p_tipo            'capa' | 'instrumento' | 'indicador'. Cualquier otro valor → 22023 (no se ignora en silencio).
-- Orden: la devolución más reciente primero.
--
-- Reversión: db/reversiones/264_revertir_reporte_devoluciones_r4.sql (solo quita la función; no hay datos que perder).
begin;

create or replace function api.fn_reporte_devoluciones(p_desde date default null, p_hasta date default null, p_tipo text default null)
returns table (
  id_dictamen            uuid,
  tipo                   text,         -- capa | instrumento | indicador
  objeto_id              text,
  titulo                 text,         -- título de la capa o nombre del instrumento / indicador (nulo si el objeto ya no existe)
  motivo                 text,         -- comentario obligatorio de la devolución
  devuelto_en            timestamptz,
  devuelto_por           text,         -- nombre de quien devolvió
  id_destinatario        uuid,         -- a quién se devolvió (quien lo envió a revisión); nulo en indicadores y sin seguimiento
  destinatario           text,
  fecha_limite           date,         -- último día para decidir (10 días hábiles); nulo en indicadores y sin seguimiento
  dias_habiles_restantes int,          -- solo mientras el plazo corre; nulo si ya cerró, venció o no aplica
  estado                 text,         -- pendiente | retomada | atendida | descartada | vencida (calculado al vuelo) | sin_seguimiento | sin_plazo
  estado_guardado        text,         -- lo que dice core.rechazo_seguimiento hoy (nulo si no hay fila); difiere de «estado» solo en vencimientos aún no anotados
  decidido_en            timestamptz,
  decidido_por           text
)
language plpgsql stable security definer set search_path = core, public as $$
declare v_tipo text := nullif(btrim(coalesce(p_tipo, '')), ''); v_hoy date := core.hoy_mx();
begin
  perform core.exigir_rol(array['auditor'], 'consultar el reporte de devoluciones (reporte del Auditor)');
  if v_tipo is not null and v_tipo not in ('capa','instrumento','indicador') then
    raise exception 'El tipo % no es valido para el reporte de devoluciones: use capa, instrumento o indicador (las mediciones no se incluyen).', v_tipo using errcode = '22023';
  end if;
  if p_desde is not null and p_hasta is not null and p_desde > p_hasta then
    raise exception 'La fecha inicial (%) es posterior a la final (%).', p_desde, p_hasta using errcode = '22023';
  end if;
  return query
    select d.id, d.objeto_tipo, d.objeto_id,
           case d.objeto_tipo when 'capa' then (select c.titulo from core.capa c where c.id = d.objeto_id)
                              when 'instrumento' then (select i.nombre from core.instrumento_origen i where i.id = d.objeto_id)
                              else (select x.nombre from core.indicador x where x.id = d.objeto_id) end,
           d.comentario, d.fecha, pr.nombre,
           s.id_destinatario, pd.nombre, s.fecha_limite,
           case when s.estado in ('pendiente','retomada') and s.fecha_limite >= v_hoy then core.dias_habiles_entre(v_hoy, s.fecha_limite) end,
           case when s.id_dictamen is null then (case d.objeto_tipo when 'indicador' then 'sin_plazo' else 'sin_seguimiento' end)
                when s.estado in ('pendiente','retomada') and s.fecha_limite < v_hoy then 'vencida'
                else s.estado end,
           s.estado, s.decidido_en, pc.nombre
      from core.dictamen d
      left join core.rechazo_seguimiento s on s.id_dictamen = d.id and d.objeto_tipo in ('capa','instrumento')
      left join core.perfil pr on pr.id_usuario = d.id_usuario
      left join core.perfil pd on pd.id_usuario = s.id_destinatario
      left join core.perfil pc on pc.id_usuario = s.decidido_por
     where d.decision = 'rechazar'
       and d.objeto_tipo in ('capa','instrumento','indicador')
       and (v_tipo is null or d.objeto_tipo = v_tipo)
       and (p_desde is null or (d.fecha at time zone 'America/Mexico_City')::date >= p_desde)
       and (p_hasta is null or (d.fecha at time zone 'America/Mexico_City')::date <= p_hasta)
     order by d.fecha desc, d.objeto_tipo, d.objeto_id, d.id;
end $$;

revoke all on function api.fn_reporte_devoluciones(date, date, text) from public, anon;
grant execute on function api.fn_reporte_devoluciones(date, date, text) to authenticated;

comment on function api.fn_reporte_devoluciones(date, date, text) is 'Bloque 2 (R4): devoluciones de capas, instrumentos e indicadores con motivo, destinatario, fecha limite, dias habiles restantes y estado calculado al vuelo. Solo lectura (STABLE; no llama a core.vencer_rechazos). Solo el Auditor. Las mediciones no se incluyen.';

notify pgrst, 'reload schema';
commit;
