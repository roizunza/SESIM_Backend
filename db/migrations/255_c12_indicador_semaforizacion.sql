-- Semaforización · cinco columnas en core.indicador · PARA REVISIÓN DE ROCÍO. NO está aplicada.
-- Redactada el 2026-12-07 y probada en una base LOCAL (copia armada con las migraciones 099 a 252, no la VM).
-- Autorización de Ismael: DER de indicadores, 4 columnas nulas con dominios cerrados (acuerdo 2026-12-06) + `nivel_estatal`
-- boolean not null default false (D1, 2026-12-07). El número 255 es una propuesta: Rocío confirma que está libre con
-- `ls db/migrations | tail` y `./scripts/migrar.sh --estado` antes de copiarla (253 y 254 existen como entregas preparadas; la 254 está retirada).
--
-- QUÉ CAMBIA
--   1. core.indicador: columnas nuevas
--        unidad_medida        text, null, CHECK de 19 valores
--        base_medicion        text, null, no vacía si existe; obligatoria cuando unidad_medida = 'otra'
--        frecuencia_medicion  text, null, CHECK: mensual, trimestral, semestral, anual, multianual
--        tipo_meta            text, null, CHECK: absoluta, relativa, por_definir, monitoreo
--        nivel_estatal        boolean not null default false (true = se captura en la unidad territorial 04, ver la 256)
--      Los 113 indicadores quedan con las cuatro primeras en NULL y nivel_estatal = false. La compuerta de aprobación
--      (indicador_compuerta_aprobacion) NO cambia: las columnas nuevas son opcionales.
--   2. api.indicador se recrea con las 5 columnas al final (las 22 anteriores, en el mismo orden; mismos permisos, security_invoker).
--   3. api.fn_guardar_indicador (definición de la 236): acepta las 5 claves nuevas (de 19 a 24). Mismas reglas de rol: el
--      Administrador propone, solo el Titular modifica un indicador aprobado. Un alta sin `nivel_estatal` lo deja en false.
--
-- QUÉ NO CAMBIA
--   Políticas RLS, roles, compuerta de aprobación, trigger de umbrales, ninguna otra tabla ni función, ningún dato existente.
--
-- ASPECTOS A SABER
--   · Los valores no se cargan aquí: los carga semaforizacion_a_carga.py (kit de Rocío), que hoy solo manda tendencia, linea_base,
--     anio_linea_base y valor_meta. Hay que ampliarlo (pendiente, no hecho) para que mande las cinco columnas nuevas.
--   · Reversión: db/reversiones/255_revertir_indicador_semaforizacion.sql. Borra las 5 columnas: respalda antes si ya hay valores cargados.

begin;

-- 0. Comprobaciones previas: aborta sin cambiar nada si el estado no es el esperado ------------------------------------------------
do $previas$
declare v_cols int; v_fn text; v_n int;
begin
  select count(*) into v_cols from information_schema.columns
   where table_schema = 'core' and table_name = 'indicador'
     and column_name in ('unidad_medida','base_medicion','frecuencia_medicion','tipo_meta','nivel_estatal');
  if v_cols <> 0 then
    raise exception '255 previas: core.indicador ya tiene % de las 5 columnas nuevas; revisar antes de seguir.', v_cols;
  end if;

  select count(*) into v_n from information_schema.columns where table_schema = 'api' and table_name = 'indicador';
  if v_n <> 22 then
    raise exception '255 previas: api.indicador tiene % columnas y se esperaban 22.', v_n;
  end if;

  select p.prosrc into v_fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'api' and p.proname = 'fn_guardar_indicador';
  if v_fn is null
     or position($k$'estatus_aprobado','responsable','activo'], 'indicador')$k$ in v_fn) = 0
     or position('unidad_medida' in v_fn) <> 0 then
    raise exception '255 previas: api.fn_guardar_indicador no es la definición de la 236 (lista cerrada de 19 claves); no se reemplaza.';
  end if;
  raise notice '255 previas OK.';
end $previas$;

-- 1. Columnas ---------------------------------------------------------------------------------------------------------------------
alter table core.indicador
  add column unidad_medida       text,
  add column base_medicion       text,
  add column frecuencia_medicion text,
  add column tipo_meta           text,
  add column nivel_estatal       boolean not null default false;

alter table core.indicador
  add constraint indicador_unidad_medida_check check (unidad_medida is null or unidad_medida in (
    'personas','hogares','vehículos','siniestros','unidades','instrumentos','municipios','localidades','kilómetros',
    'metros cuadrados','minutos','años','toneladas','toneladas CO2e','pesos','porcentaje','tasa','índice','otra')),
  add constraint indicador_base_medicion_check check (base_medicion is null or btrim(base_medicion) <> ''),
  add constraint indicador_unidad_otra_check check (unidad_medida is distinct from 'otra' or base_medicion is not null),
  add constraint indicador_frecuencia_medicion_check check (frecuencia_medicion is null or frecuencia_medicion in (
    'mensual','trimestral','semestral','anual','multianual')),
  add constraint indicador_tipo_meta_check check (tipo_meta is null or tipo_meta in (
    'absoluta','relativa','por_definir','monitoreo'));

comment on column core.indicador.unidad_medida is 'Unidad en que se mide el indicador (lista cerrada de 19). Decide dónde se calcula el color del semáforo: razones (porcentaje, tasa, índice, minutos, años) por municipio; conteos solo a nivel estado. NULL = sin clasificar (sin color). «otra» exige explicarla en base_medicion.';
comment on column core.indicador.base_medicion is 'Frase que dice qué se cuenta y sobre qué se mide (por ejemplo, «localidades con tiempo menor a una hora, sobre el total de localidades del estado»). Texto de la semaforizacion.csv.';
comment on column core.indicador.frecuencia_medicion is 'Frecuencia de medición: mensual, trimestral, semestral, anual o multianual. Solo se llena cuando un instrumento la fija; es descriptiva, no un tipo de periodo.';
comment on column core.indicador.tipo_meta is 'Tipo de la meta: absoluta (valor final fijo), relativa (convertida a valor final con una línea base con fuente), por_definir o monitoreo (se mide sin meta). valor_meta siempre guarda el valor final.';
comment on column core.indicador.nivel_estatal is 'true = el indicador se captura una sola vez para el Estado en la unidad territorial 04 (su universo es estatal o su fuente no publica por municipio). Su color compara ese valor contra la meta. false = se captura por municipio.';

-- 2. api.indicador: las 22 columnas anteriores, en el mismo orden, y las 5 nuevas al final ------------------------------------------
create or replace view api.indicador with (security_invoker = true) as
  select id, uuid_legado, id_eje, id_sector, id_fuente, clave, nombre, variable, meta, tendencia, valor_meta, linea_base,
         anio_linea_base, nivel_mir, smart_medible, smart_alcanzable, smart_temporal, estatus_aprobado, responsable, activo,
         created_at, updated_at,
         unidad_medida, base_medicion, frecuencia_medicion, tipo_meta, nivel_estatal
    from core.indicador;
grant select on api.indicador to anon, authenticated;

-- 3. api.fn_guardar_indicador (definición de la 236 + las 5 claves nuevas) ----------------------------------------------------------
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

comment on function api.fn_guardar_indicador(jsonb) is 'Ciclo 4: alta y edicion de indicadores (con unidad, base, frecuencia, tipo de meta y nivel estatal desde la 255). El Administrador propone (no aprueba, no da de baja, no toca uno aprobado); el Titular aprueba y da de baja.';

-- 4. Comprobación final: si algo no quedó como se dijo, deshace todo ---------------------------------------------------------------
do $final$
declare v_cols int; v_api int; v_nulos int; v_total int; v_aprob int; v_fn int;
begin
  select count(*) into v_cols from information_schema.columns where table_schema = 'core' and table_name = 'indicador'
     and column_name in ('unidad_medida','base_medicion','frecuencia_medicion','tipo_meta','nivel_estatal');
  select count(*) into v_api from information_schema.columns where table_schema = 'api' and table_name = 'indicador';
  select count(*), count(*) filter (where unidad_medida is null and base_medicion is null and frecuencia_medicion is null
                                      and tipo_meta is null and not nivel_estatal), count(*) filter (where estatus_aprobado)
    into v_total, v_nulos, v_aprob from core.indicador;
  select count(*) into v_fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'api' and p.proname = 'fn_guardar_indicador' and p.prosrc like '%nivel_estatal%';
  if v_cols <> 5 or v_api <> 27 or v_total <> v_nulos or v_fn <> 1 then
    raise exception '255 final: columnas % (5), api.indicador % (27), indicadores % con las columnas en vacío % , función %.', v_cols, v_api, v_total, v_nulos, v_fn;
  end if;
  raise notice '255 final OK: 5 columnas, api.indicador con 27 columnas, % indicadores con las columnas nuevas en vacío (% aprobados, sin cambio).', v_total, v_aprob;
end $final$;

notify pgrst, 'reload schema';
commit;
