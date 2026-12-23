-- Reversión de la 263 · Quita el envío a revisión y la devolución de indicadores. NO se aplica sola.
-- Se niega si algún indicador está enviado (se perdería esa marca): primero hay que aprobarlos o devolverlos.
-- Qué hace: devuelve api.fn_guardar_indicador a su definición anterior (221/236/255, sin bloqueo ni compuerta de envío), quita api.fn_rechazar_indicador,
-- api.fn_enviar_indicador_revision, core.indicador_faltantes_envio, la vista api.indicador_envio y las dos columnas, y devuelve a anon el permiso de SELECT
-- a nivel de tabla (como lo dejó la 215). NO borra las notas ya escritas en core.dictamen (quedan como constancia).
-- Después de revertir, el front debe volver a ocultar «Enviar a revisión» y «Devolver con nota».
begin;
do $$
declare n int;
begin
  select count(*) into n from core.indicador where enviado_revision_en is not null or enviado_revision_por is not null;
  if n > 0 then
    raise exception 'Reversion 263 abortada: % indicador(es) enviado(s) a revision; se perderia esa informacion. Apruebalos o devuelvelos primero.', n using errcode = '55000';
  end if;
end $$;

CREATE OR REPLACE FUNCTION api.fn_guardar_indicador(p_datos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'public'
AS $function$
declare v_rol text; v_id text; v_ant core.indicador; v_r core.indicador; v_fila core.indicador; v_existe boolean;
begin
  v_rol := core.exigir_rol(array['administrador','administrador_titular'], 'gestionar el catalogo de indicadores');
  perform core.exigir_claves(p_datos, array['id','id_eje','id_sector','id_fuente','clave','nombre','variable','meta','tendencia',
    'valor_meta','linea_base','anio_linea_base','nivel_mir','smart_medible','smart_alcanzable','smart_temporal',
    'estatus_aprobado','responsable','activo',
    'unidad_medida','base_medicion','frecuencia_medicion','tipo_meta','nivel_estatal'], 'indicador');
  v_id := nullif(btrim(p_datos ->> 'id'), '');
  if v_id is null then raise exception 'Falta el id del indicador.' using errcode = '22023'; end if;

  select * into v_ant from core.indicador where id = v_id;
  v_existe := found;
  if not v_existe then
    v_r := jsonb_populate_record(null::core.indicador, jsonb_build_object(
             'activo', true, 'estatus_aprobado', false, 'smart_medible', false, 'smart_alcanzable', false, 'smart_temporal', false,
             'nivel_estatal', false, 'clave', upper(v_id)) || p_datos);
  else
    v_r := jsonb_populate_record(null::core.indicador, to_jsonb(v_ant) || p_datos);
  end if;

  -- Administrador: propone (alta y edicion en borrador). Aprobar, dar de baja y tocar un indicador ya aprobado es del Titular.
  if v_rol = 'administrador' then
    if v_existe and v_ant.estatus_aprobado then
      raise exception 'El indicador % ya esta aprobado: solo el Administrador Titular lo modifica.', v_id using errcode = '42501';
    end if;
    if v_r.estatus_aprobado is distinct from (case when v_existe then v_ant.estatus_aprobado else false end) then
      raise exception 'Solo el Administrador Titular aprueba indicadores.' using errcode = '42501';
    end if;
    if v_r.activo is distinct from (case when v_existe then v_ant.activo else true end) then
      raise exception 'Solo el Administrador Titular da de baja o reactiva indicadores.' using errcode = '42501';
    end if;
  end if;

  if v_r.estatus_aprobado and v_r.tendencia is null and v_r.valor_meta is null then
    raise exception 'El indicador % no se puede aprobar: falta la tendencia o el valor de la meta.', v_id using errcode = '23514';
  end if;

  if not v_existe then
    insert into core.indicador (id, id_eje, id_sector, id_fuente, clave, nombre, variable, meta, tendencia, valor_meta, linea_base,
        anio_linea_base, nivel_mir, smart_medible, smart_alcanzable, smart_temporal, estatus_aprobado, responsable, activo,
        unidad_medida, base_medicion, frecuencia_medicion, tipo_meta, nivel_estatal)
    values (v_r.id, v_r.id_eje, v_r.id_sector, v_r.id_fuente, v_r.clave, v_r.nombre, v_r.variable, v_r.meta, v_r.tendencia, v_r.valor_meta,
        v_r.linea_base, v_r.anio_linea_base, v_r.nivel_mir, v_r.smart_medible, v_r.smart_alcanzable, v_r.smart_temporal,
        v_r.estatus_aprobado, v_r.responsable, v_r.activo,
        v_r.unidad_medida, v_r.base_medicion, v_r.frecuencia_medicion, v_r.tipo_meta, v_r.nivel_estatal)
    returning * into v_fila;
  else
    update core.indicador set id_eje = v_r.id_eje, id_sector = v_r.id_sector, id_fuente = v_r.id_fuente, clave = v_r.clave,
        nombre = v_r.nombre, variable = v_r.variable, meta = v_r.meta, tendencia = v_r.tendencia, valor_meta = v_r.valor_meta,
        linea_base = v_r.linea_base, anio_linea_base = v_r.anio_linea_base, nivel_mir = v_r.nivel_mir,
        smart_medible = v_r.smart_medible, smart_alcanzable = v_r.smart_alcanzable, smart_temporal = v_r.smart_temporal,
        estatus_aprobado = v_r.estatus_aprobado, responsable = v_r.responsable, activo = v_r.activo,
        unidad_medida = v_r.unidad_medida, base_medicion = v_r.base_medicion, frecuencia_medicion = v_r.frecuencia_medicion,
        tipo_meta = v_r.tipo_meta, nivel_estatal = v_r.nivel_estatal, updated_at = now()
     where id = v_id returning * into v_fila;
  end if;

  -- eje principal sincronizado con indicador_eje
  if not exists (select 1 from core.indicador_eje where id_indicador = v_id and id_eje = v_fila.id_eje and principal) then
    update core.indicador_eje set principal = false where id_indicador = v_id and principal;
    insert into core.indicador_eje (id_indicador, id_eje, principal) values (v_id, v_fila.id_eje, true)
      on conflict (id_indicador, id_eje) do update set principal = true;
  end if;
  return to_jsonb(v_fila);
end $function$;

drop function if exists api.fn_rechazar_indicador(text, text);
drop function if exists api.fn_enviar_indicador_revision(text);
drop function if exists core.indicador_faltantes_envio(core.indicador);
drop view if exists api.indicador_envio;
alter table core.indicador drop column enviado_revision_por, drop column enviado_revision_en;
revoke select on core.indicador from anon;
grant select on core.indicador to anon;
comment on function api.fn_guardar_indicador(jsonb) is 'Ciclo 4: alta y edicion de indicadores (con unidad, base, frecuencia, tipo de meta y nivel estatal desde la 255). El Administrador propone (no aprueba, no da de baja, no toca uno aprobado); el Titular aprueba y da de baja.';
notify pgrst, 'reload schema';
commit;
