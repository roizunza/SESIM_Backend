-- Reversión de la migración 255 (semaforización: 5 columnas en core.indicador) · PARA REVISIÓN DE ROCÍO. NO está aplicada.
-- Deja api.fn_guardar_indicador como en la 236 (misma definición que se leyó en la base antes de la 255), api.indicador con sus 22 columnas
-- originales y core.indicador sin las 5 columnas nuevas.
-- OJO: borrar las columnas borra lo que se haya cargado en ellas. Si ya hay valores, esta reversión se NIEGA hasta que respaldes:
--   1. Respaldo:  pg_dump -Fc -t core.indicador  (y, si quieres, copia las 5 columnas a un CSV con \copy).
--   2. Quita el «--» de la línea «select set_config('sesim.permitir_perdida' …» de abajo y vuelve a correr.
-- Las filas de core.bitacora_cambio que dejaron las cargas NO se borran (son historia).
begin;
-- select set_config('sesim.permitir_perdida', 'si', true);

do $previas$
declare v_con_valores int; v_fn text;
begin
  select count(*) into v_con_valores from core.indicador
   where unidad_medida is not null or base_medicion is not null or frecuencia_medicion is not null or tipo_meta is not null or nivel_estatal;
  if v_con_valores > 0 and coalesce(current_setting('sesim.permitir_perdida', true), '') <> 'si' then
    raise exception '255 reversión: % indicadores tienen valores en las columnas nuevas. Respalda y quita el comentario de set_config (ver encabezado).', v_con_valores;
  end if;
  select p.prosrc into v_fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname = 'fn_guardar_indicador';
  if v_fn is null or position('nivel_estatal' in v_fn) = 0 then
    raise exception '255 reversión: api.fn_guardar_indicador no es la definición de la 255; no se reemplaza.';
  end if;
  raise notice '255 reversión previas OK: % indicadores con valores en las columnas nuevas.', v_con_valores;
end $previas$;

-- 1. Función como en la 236 ------------------------------------------------------------------------------------------------------------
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
    'estatus_aprobado','responsable','activo'], 'indicador');
  v_id := nullif(btrim(p_datos ->> 'id'), '');
  if v_id is null then raise exception 'Falta el id del indicador.' using errcode = '22023'; end if;

  select * into v_ant from core.indicador where id = v_id;
  v_existe := found;
  if not v_existe then
    v_r := jsonb_populate_record(null::core.indicador, jsonb_build_object(
             'activo', true, 'estatus_aprobado', false, 'smart_medible', false, 'smart_alcanzable', false, 'smart_temporal', false,
             'clave', upper(v_id)) || p_datos);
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
        anio_linea_base, nivel_mir, smart_medible, smart_alcanzable, smart_temporal, estatus_aprobado, responsable, activo)
    values (v_r.id, v_r.id_eje, v_r.id_sector, v_r.id_fuente, v_r.clave, v_r.nombre, v_r.variable, v_r.meta, v_r.tendencia, v_r.valor_meta,
        v_r.linea_base, v_r.anio_linea_base, v_r.nivel_mir, v_r.smart_medible, v_r.smart_alcanzable, v_r.smart_temporal,
        v_r.estatus_aprobado, v_r.responsable, v_r.activo)
    returning * into v_fila;
  else
    update core.indicador set id_eje = v_r.id_eje, id_sector = v_r.id_sector, id_fuente = v_r.id_fuente, clave = v_r.clave,
        nombre = v_r.nombre, variable = v_r.variable, meta = v_r.meta, tendencia = v_r.tendencia, valor_meta = v_r.valor_meta,
        linea_base = v_r.linea_base, anio_linea_base = v_r.anio_linea_base, nivel_mir = v_r.nivel_mir,
        smart_medible = v_r.smart_medible, smart_alcanzable = v_r.smart_alcanzable, smart_temporal = v_r.smart_temporal,
        estatus_aprobado = v_r.estatus_aprobado, responsable = v_r.responsable, activo = v_r.activo, updated_at = now()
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

comment on function api.fn_guardar_indicador(jsonb) is 'Ciclo 4: alta y edicion de indicadores. El Administrador propone (no aprueba, no da de baja, no toca uno aprobado); el Titular aprueba y da de baja.';

-- 2. api.indicador con sus 22 columnas originales (una vista no puede perder columnas con replace: se recrea) ------------------------
drop view api.indicador;
create view api.indicador with (security_invoker = true) as
  select id, uuid_legado, id_eje, id_sector, id_fuente, clave, nombre, variable, meta, tendencia, valor_meta, linea_base,
         anio_linea_base, nivel_mir, smart_medible, smart_alcanzable, smart_temporal, estatus_aprobado, responsable, activo,
         created_at, updated_at
    from core.indicador;
grant select on api.indicador to anon, authenticated;
comment on view api.indicador is 'Vista de lectura de core.indicador (RLS de quien consulta). Ver api.diccionario.';

-- 3. Columnas fuera (sus CHECK se van con ellas) ---------------------------------------------------------------------------------------
alter table core.indicador
  drop constraint indicador_unidad_otra_check,
  drop constraint indicador_unidad_medida_check,
  drop constraint indicador_base_medicion_check,
  drop constraint indicador_frecuencia_medicion_check,
  drop constraint indicador_tipo_meta_check;
alter table core.indicador
  drop column unidad_medida, drop column base_medicion, drop column frecuencia_medicion, drop column tipo_meta, drop column nivel_estatal;

do $final$
declare v_cols int; v_api int; v_fn int;
begin
  select count(*) into v_cols from information_schema.columns where table_schema = 'core' and table_name = 'indicador'
     and column_name in ('unidad_medida','base_medicion','frecuencia_medicion','tipo_meta','nivel_estatal');
  select count(*) into v_api from information_schema.columns where table_schema = 'api' and table_name = 'indicador';
  select count(*) into v_fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'api' and p.proname = 'fn_guardar_indicador' and p.prosrc like '%nivel_estatal%';
  if v_cols <> 0 or v_api <> 22 or v_fn <> 0 then
    raise exception '255 reversión final: columnas nuevas % (0), api.indicador % (22), función con nivel_estatal % (0).', v_cols, v_api, v_fn;
  end if;
  raise notice '255 reversión final OK.';
end $final$;

notify pgrst, 'reload schema';
commit;
