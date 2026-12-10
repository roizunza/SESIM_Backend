-- Ciclo 12 · Punto 3 (dictamen con el estilo antes y después) · Trazabilidad del estilo al resolver una actualización de capa.
-- Redactada el 2026-12-09 y probada SOLO en una base local de pruebas (migraciones 099–252 y 258). NO se ha aplicado en la VM.
-- Decisiones de Rocío (09-dic-2026): guardar simbologia_anterior y simbologia_nueva en ultima_actualizacion (dentro de metadatos_extra)
-- y guardar también el estilo rechazado en ultima_actualizacion_rechazada; confirmó que esto no cuenta como cambio al DER.
--
-- QUÉ CAMBIA (una sola función; ninguna tabla, columna, restricción ni política del DER)
--   api.fn_resolver_actualizacion_capa(text, text, text): es la definición de la migración 250 más tres cosas:
--     · al APROBAR, si la propuesta trae estilo: metadatos_extra.ultima_actualizacion lleva además
--         simbologia_anterior (core.capa.simbologia antes del cambio; {} si la capa no tenía estilo propio) y simbologia_nueva.
--     · al RECHAZAR, si la propuesta traía estilo: metadatos_extra.ultima_actualizacion_rechazada lleva simbologia_rechazada.
--     · como core.registrar_version_capa copia metadatos_extra, cada fila de core.capa_version queda con su antes y su después.
--   Si la propuesta no trae estilo (la persona conservó el actual) no se agrega nada nuevo.
--
-- QUÉ NO CAMBIA
--   Roles, cuatro ojos, comentario obligatorio al rechazar, dictamen, seguimiento del rechazo, copia de n_elementos/archivo/indicadores,
--   claves de capa, controladores del backend, el resto de las funciones.
--
-- ASPECTOS A SABER
--   · Parte de la definición de la 250. Si en la VM otra migración posterior (253–257) redefinió esta función, esta migración la
--     pisaría: antes de aplicar, compara el hash de la función vigente con el que dice el documento de pasos (paso V2).
--   · Cada aprobación o rechazo con estilo suma entre 0.5 y 100 KB a metadatos_extra (un estilo del asistente con 15 categorías mide unos 8.6 KB;
--     la base acepta hasta 100 KB por estilo). Aprobar guarda dos estilos; rechazar, uno.
--   · metadatos_extra de una capa publicada es legible por anon (migración 215): el estilo anterior y el nuevo también (core.capa.simbologia ya lo es).
--   · Reversión: reversiones/259_revertir_estilo_en_dictamen.sql (vuelve a la definición de la 250; lo ya guardado en metadatos_extra se conserva).

begin;

create or replace function api.fn_resolver_actualizacion_capa(p_id text, p_decision text, p_comentario text default null) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare v_c core.capa; v_p jsonb; v_fila core.capa; v_meta jsonb; v_i text; v_simb jsonb;
begin
  perform core.exigir_rol(array['administrador','administrador_titular'], 'dictaminar actualizaciones de capas');
  if p_decision not in ('aprobar','rechazar') then
    raise exception 'Decision no valida: "%". Usa aprobar o rechazar.', p_decision using errcode = '22023';
  end if;
  select * into v_c from core.capa where id = p_id for update;
  if not found then raise exception 'La capa % no existe.', p_id using errcode = 'P0002'; end if;
  v_p := v_c.metadatos_extra -> 'actualizacion_pendiente';
  if v_p is null or v_p ->> 'estado' <> 'pendiente' then
    raise exception 'La capa % no tiene una actualizacion pendiente.', p_id using errcode = '55000';
  end if;
  if (v_p ->> 'propuesta_por')::uuid = auth.uid() then
    raise exception 'Cuatro ojos: quien propuso la actualizacion de % no la resuelve tambien.', p_id using errcode = '42501';
  end if;
  if p_decision = 'rechazar' and btrim(coalesce(p_comentario, '')) = '' then
    raise exception 'Rechazar exige un comentario con el motivo.' using errcode = '23514';
  end if;

  -- el dictamen va primero: el seguimiento del rechazo lee la propuesta para saber a quien avisar
  insert into core.dictamen (objeto_tipo, objeto_id, decision, estado_previo, estado_nuevo, comentario, id_usuario)
    values ('capa', p_id, case p_decision when 'aprobar' then 'validar' else 'rechazar' end, v_c.estatus, v_c.estatus,
            coalesce(nullif(btrim(p_comentario), ''), 'Actualizacion aprobada.'), auth.uid());

  v_meta := coalesce(v_c.metadatos_extra, '{}'::jsonb) - 'actualizacion_pendiente';
  -- la simbologia propuesta (si la hay y es valida) pasa a la columna al aprobar; en la ficha solo queda la marca
  v_simb := case when core.fn_simbologia_valida(v_p -> 'simbologia') and v_p -> 'simbologia' <> '{}'::jsonb then v_p -> 'simbologia' end;
  -- Ciclo 12 · 259: el estilo queda en la ficha para poder ver el antes y el después (core.capa_version copia metadatos_extra).
  --   aprobar  → simbologia_anterior (la que tenía la capa; {} si no tenía estilo propio) y simbologia_nueva
  --   rechazar → simbologia_rechazada (la que se proponía)
  -- Sin estilo propuesto no se agrega nada (solo la marca simbologia_actualizada = false al aprobar).
  if p_decision = 'aprobar' then
    v_meta := v_meta || jsonb_build_object('fecha_corte', v_p -> 'fecha_corte', 'geometria_pendiente_ingesta', true,
      'ultima_actualizacion', (v_p - 'estado' - 'simbologia') || jsonb_build_object('aprobada_por', auth.uid(), 'aprobada_en', now(),
                                                                                    'simbologia_actualizada', v_simb is not null)
        || case when v_simb is not null then jsonb_build_object('simbologia_anterior', coalesce(v_c.simbologia, '{}'::jsonb), 'simbologia_nueva', v_simb) else '{}'::jsonb end);
    update core.capa set n_elementos = (v_p ->> 'n_elementos')::integer, archivo = v_p ->> 'archivo', metadatos_extra = v_meta,
           simbologia = coalesce(v_simb, simbologia), updated_at = now()
     where id = p_id returning * into v_fila;
    for v_i in select jsonb_array_elements_text(coalesce(v_p -> 'indicadores_agregar', '[]'::jsonb)) loop
      insert into core.capa_indicador (id_capa, id_indicador) values (p_id, v_i) on conflict do nothing;
    end loop;
    perform core.registrar_version_capa(p_id, 'Actualizacion aprobada: ' || (v_p ->> 'motivo') || '.');
  else
    update core.capa set metadatos_extra = v_meta || jsonb_build_object('ultima_actualizacion_rechazada',
        (v_p - 'estado' - 'simbologia') || jsonb_build_object('rechazada_por', auth.uid(), 'rechazada_en', now(), 'motivo_rechazo', btrim(p_comentario))
        || case when v_simb is not null then jsonb_build_object('simbologia_rechazada', v_simb) else '{}'::jsonb end),
      updated_at = now() where id = p_id returning * into v_fila;
    perform core.registrar_version_capa(p_id, 'Actualizacion rechazada: ' || btrim(p_comentario));
  end if;
  return to_jsonb(v_fila);
end $$;

comment on function api.fn_resolver_actualizacion_capa(text, text, text) is 'Administrador y Titular: aprueba o rechaza la actualizacion propuesta (cuatro ojos). Al aprobar copia n_elementos, archivo y, si la propuesta la trae, la simbologia (y deja simbologia_anterior/simbologia_nueva en ultima_actualizacion). Al rechazar deja el estilo propuesto en ultima_actualizacion_rechazada.simbologia_rechazada.';

notify pgrst, 'reload schema';
commit;
