-- Reversión de la 259 · estilo antes y después en el dictamen. NO se aplica sola.
-- Devuelve api.fn_resolver_actualizacion_capa a la definición de la migración 250. Las claves simbologia_anterior, simbologia_nueva y
-- simbologia_rechazada que ya hayan quedado en metadatos_extra y en core.capa_version se conservan (no se tocan datos).
-- Si el front del punto 3 ya está publicado, revertir primero ese commit del front (el bloque «Estilo» leería datos que dejarían de crecer).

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
  if p_decision = 'aprobar' then
    v_meta := v_meta || jsonb_build_object('fecha_corte', v_p -> 'fecha_corte', 'geometria_pendiente_ingesta', true,
      'ultima_actualizacion', (v_p - 'estado' - 'simbologia') || jsonb_build_object('aprobada_por', auth.uid(), 'aprobada_en', now(),
                                                                                    'simbologia_actualizada', v_simb is not null));
    update core.capa set n_elementos = (v_p ->> 'n_elementos')::integer, archivo = v_p ->> 'archivo', metadatos_extra = v_meta,
           simbologia = coalesce(v_simb, simbologia), updated_at = now()
     where id = p_id returning * into v_fila;
    for v_i in select jsonb_array_elements_text(coalesce(v_p -> 'indicadores_agregar', '[]'::jsonb)) loop
      insert into core.capa_indicador (id_capa, id_indicador) values (p_id, v_i) on conflict do nothing;
    end loop;
    perform core.registrar_version_capa(p_id, 'Actualizacion aprobada: ' || (v_p ->> 'motivo') || '.');
  else
    update core.capa set metadatos_extra = v_meta || jsonb_build_object('ultima_actualizacion_rechazada',
        (v_p - 'estado' - 'simbologia') || jsonb_build_object('rechazada_por', auth.uid(), 'rechazada_en', now(), 'motivo_rechazo', btrim(p_comentario))),
      updated_at = now() where id = p_id returning * into v_fila;
    perform core.registrar_version_capa(p_id, 'Actualizacion rechazada: ' || btrim(p_comentario));
  end if;
  return to_jsonb(v_fila);
end $$;

comment on function api.fn_resolver_actualizacion_capa(text, text, text) is 'Administrador y Titular: aprueba o rechaza la actualizacion propuesta (cuatro ojos). Al aprobar copia n_elementos, archivo y, si la propuesta la trae, la simbologia.';

notify pgrst, 'reload schema';
commit;
