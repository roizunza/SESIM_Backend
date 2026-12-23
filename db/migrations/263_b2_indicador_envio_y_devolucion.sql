-- Bloque 2 (23-dic-2026) · Indicadores: el Administrador los completa y los ENVÍA a revisión; el Titular solo los aprueba o los devuelve con nota.
-- Sustituye (renumerado y fusionado) al borrador del 12-dic «262_c4_indicador_enviar_a_revision» + «263_c4_rechazar_indicador_con_nota» (nunca se aplicaron).
--
-- DER (APROBADO por Rocío el 23-dic-2026, Opción A): dos columnas nuevas en core.indicador y una vista nueva.
--   core.indicador.enviado_revision_en  timestamptz            nulo = no enviado
--   core.indicador.enviado_revision_por uuid → core.perfil(id_usuario)
--   api.indicador_envio                 vista (solo administrador, titular y auditor)
--
-- REGLAS (cerradas por Rocío, 23-dic-2026)
--   1. Enviar (api.fn_enviar_indicador_revision(p_id)): solo el Administrador; indicador activo, sin aprobar y no enviado; y con LOS CINCO requisitos de «completo»
--      (los mismos que hoy valida datosCompletos() en el front): (1) tendencia o valor_meta (valor_meta = 0 vale); (2) unidad_medida; (3) base_medicion no vacía
--      (se recortan espacios, tabuladores y saltos de línea); (4) frecuencia_medicion; (5) tipo_meta definido y distinto de 'por_definir' ('monitoreo' vale).
--      NO exige nivel_estatal ni ningún otro campo. NO existe «retirar envío».
--   2. Bloqueo estricto: mientras enviado_revision_en no sea nulo, la base rechaza editar CUALQUIER campo de la ficha (cualquier perfil, incluido el Titular) hasta que el
--      Titular lo apruebe o lo devuelva (55000). Se compara el valor: reenviar la ficha idéntica no cuenta como edición.
--   3. Aprobar (api.fn_guardar_indicador) exige que esté enviado, y al aprobar limpia el envío. Un indicador NUEVO no se puede dar de alta ya aprobado.
--   4. Devolver (api.fn_rechazar_indicador(p_id, p_comentario)): solo el Titular; exige indicador enviado, activo y sin aprobar, y comentario obligatorio (recortando espacios,
--      tabuladores y saltos de línea); deja una fila en core.dictamen (indicador/rechazar, sin abrir plazo: la 225 solo crea plazo para capa e instrumento) y limpia el envío.
--   5. Retirar la aprobación y dar de baja o reactivar: dejan el envío en nulo.
--
-- LO QUE NO CAMBIA: la lista de 24 claves de fn_guardar_indicador (nadie puede escribir enviado_* por ahí), las políticas RLS, api.indicador (pública, sigue con sus 27 columnas),
-- las mediciones, las capas y los controladores del backend. «Devuelto» no es un estado guardado: es no enviado + no aprobado + con una nota 'rechazar' en core.dictamen.
--
-- NO SE HACE RELLENO: ningún indicador existente queda «enviado» al aplicar (los que hoy estén completos y sin aprobar tendrán que enviarse a mano).
-- Cambio de comportamiento que conviene saber: desde esta migración NADIE aprueba un indicador sin que antes lo envíe el Administrador (el Titular no envía).
-- Reversión: db/reversiones/263_revertir_indicador_envio_y_devolucion.sql (se niega si hay indicadores enviados; devuelve fn_guardar_indicador a su versión anterior).
begin;

-- 1. DER ---------------------------------------------------------------------------------------------------------------------------------
alter table core.indicador
  add column enviado_revision_en  timestamptz,
  add column enviado_revision_por uuid references core.perfil(id_usuario);

comment on column core.indicador.enviado_revision_en is 'Cuándo el Administrador envió el indicador a revisión del Titular (nulo = no enviado, devuelto, aprobado o de baja). Lo escriben solo api.fn_enviar_indicador_revision, api.fn_rechazar_indicador y api.fn_guardar_indicador (al aprobar, retirar la aprobación, dar de baja o reactivar).';
comment on column core.indicador.enviado_revision_por is 'Quién lo envió (core.perfil.id_usuario). Nulo si no está enviado.';

-- anon conserva exactamente lo que ya leía de la tabla (27 columnas), sin las nuevas; las columnas futuras no quedan abiertas a anon por omisión.
revoke select on core.indicador from anon;
grant select (id, uuid_legado, id_eje, id_sector, id_fuente, clave, nombre, variable, meta, tendencia, valor_meta, linea_base, anio_linea_base,
              nivel_mir, smart_medible, smart_alcanzable, smart_temporal, estatus_aprobado, responsable, activo, created_at, updated_at,
              unidad_medida, base_medicion, frecuencia_medicion, tipo_meta, nivel_estatal)
  on core.indicador to anon;

create or replace view api.indicador_envio with (security_invoker = true) as
  select i.id as id_indicador, i.enviado_revision_en, i.enviado_revision_por
    from core.indicador i
   where i.enviado_revision_en is not null
     and core.rol_actual() in ('administrador', 'administrador_titular', 'auditor');
revoke all on api.indicador_envio from public, anon;
grant select on api.indicador_envio to authenticated;
comment on view api.indicador_envio is 'Indicadores enviados a revisión del Titular (quién y cuándo). Solo administrador, titular y auditor; no es pública.';

-- 2. Requisitos de «completo» (una sola definición, la usa el envío) -----------------------------------------------------------------------
create or replace function core.indicador_faltantes_envio(i core.indicador) returns text[]
language sql immutable as $$
  select array_remove(array[
    case when i.tendencia is null and i.valor_meta is null then 'tendencia o valor de la meta' end,
    case when i.unidad_medida is null then 'unidad de medida' end,
    case when nullif(btrim(i.base_medicion, E' \t\r\n'), '') is null then 'base de medicion' end,
    case when i.frecuencia_medicion is null then 'frecuencia de medicion' end,
    case when i.tipo_meta is null or i.tipo_meta = 'por_definir' then 'tipo de meta definido (no «por definir»)' end
  ], null)
$$;
revoke all on function core.indicador_faltantes_envio(core.indicador) from public, anon, authenticated;
comment on function core.indicador_faltantes_envio(core.indicador) is 'Lo que le falta a un indicador para poder enviarse a revisión (vacío = completo). Misma regla que datosCompletos() del front.';

-- 3. Enviar a revisión ---------------------------------------------------------------------------------------------------------------------
create or replace function api.fn_enviar_indicador_revision(p_id text) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare v_i core.indicador; v_f core.indicador; v_falta text[];
begin
  perform core.exigir_rol(array['administrador'], 'enviar indicadores a revision (el Administrador los envia; el Titular los aprueba o los devuelve)');
  select * into v_i from core.indicador where id = p_id for update;
  if not found then raise exception 'El indicador % no existe.', p_id using errcode = 'P0002'; end if;
  if not v_i.activo then raise exception 'El indicador % esta dado de baja.', p_id using errcode = '55000'; end if;
  if v_i.estatus_aprobado then raise exception 'El indicador % ya esta aprobado.', p_id using errcode = '55000'; end if;
  if v_i.enviado_revision_en is not null then raise exception 'El indicador % ya esta enviado a revision.', p_id using errcode = '55000'; end if;
  v_falta := core.indicador_faltantes_envio(v_i);
  if cardinality(v_falta) > 0 then
    raise exception 'El indicador % no se puede enviar a revision: falta %.', p_id, array_to_string(v_falta, ', ') using errcode = '23514';
  end if;
  update core.indicador set enviado_revision_en = now(), enviado_revision_por = auth.uid() where id = p_id returning * into v_f;
  return jsonb_build_object('id_indicador', v_f.id, 'enviado_revision_en', v_f.enviado_revision_en, 'enviado_revision_por', v_f.enviado_revision_por);
end $$;
revoke all on function api.fn_enviar_indicador_revision(text) from public, anon;
grant execute on function api.fn_enviar_indicador_revision(text) to authenticated;
comment on function api.fn_enviar_indicador_revision(text) is 'Bloque 2: el Administrador envía a revisión del Titular un indicador activo, sin aprobar y completo (tendencia o valor de meta, unidad, base, frecuencia y tipo de meta definido). No hay retiro del envío: lo resuelve el Titular (aprueba o devuelve).';

-- 4. Devolver con nota ---------------------------------------------------------------------------------------------------------------------
create or replace function api.fn_rechazar_indicador(p_id text, p_comentario text) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare v_i core.indicador; v_com text; v_id uuid; v_fecha timestamptz;
begin
  perform core.exigir_rol(array['administrador_titular'], 'devolver indicadores (solo el Administrador Titular)');
  v_com := nullif(btrim(coalesce(p_comentario, ''), E' \t\r\n'), '');
  if v_com is null then raise exception 'Devolver exige un comentario con el motivo.' using errcode = '23514'; end if;
  select * into v_i from core.indicador where id = p_id for update;
  if not found then raise exception 'El indicador % no existe.', p_id using errcode = 'P0002'; end if;
  if not v_i.activo then raise exception 'El indicador % esta dado de baja.', p_id using errcode = '55000'; end if;
  if v_i.estatus_aprobado then
    raise exception 'El indicador % ya esta aprobado: devolver solo aplica a indicadores sin aprobar.', p_id using errcode = '55000';
  end if;
  if v_i.enviado_revision_en is null then
    raise exception 'El indicador % no esta enviado a revision: el Administrador debe enviarlo antes de que el Titular lo revise.', p_id using errcode = '55000';
  end if;
  insert into core.dictamen (objeto_tipo, objeto_id, decision, estado_previo, estado_nuevo, comentario, id_usuario)
    values ('indicador', p_id, 'rechazar', 'en_revision', 'devuelto', v_com, auth.uid())
    returning id, fecha into v_id, v_fecha;
  update core.indicador set enviado_revision_en = null, enviado_revision_por = null where id = p_id;
  return jsonb_build_object('id_indicador', p_id, 'decision', 'rechazar', 'comentario', v_com, 'id_dictamen', v_id, 'fecha', v_fecha);
end $$;
revoke all on function api.fn_rechazar_indicador(text, text) from public, anon;
grant execute on function api.fn_rechazar_indicador(text, text) to authenticated;
comment on function api.fn_rechazar_indicador(text, text) is 'Bloque 2: el Administrador Titular devuelve con nota un indicador enviado a revisión (activo y sin aprobar). Comentario obligatorio; deja una fila en core.dictamen, sin plazo, y limpia el envío para que el Administrador corrija.';

-- 5. fn_guardar_indicador: bloqueo mientras está enviado, aprobar exige envío y limpia, cambios de estado limpian el envío ---------------------
--    Es la definición vigente (221/236/255) con CUATRO cambios, marcados con «B2»: fila bloqueada (for update), bloqueo de edición, compuerta de envío, limpieza del envío.
create or replace function api.fn_guardar_indicador(p_datos jsonb) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare v_rol text; v_id text; v_ant core.indicador; v_r core.indicador; v_fila core.indicador; v_existe boolean;
        v_envio_en timestamptz; v_envio_por uuid;
        v_ficha_fuera constant text[] := array['estatus_aprobado','activo','created_at','updated_at','uuid_legado','enviado_revision_en','enviado_revision_por'];
begin
  v_rol := core.exigir_rol(array['administrador','administrador_titular'], 'gestionar el catalogo de indicadores');
  perform core.exigir_claves(p_datos, array['id','id_eje','id_sector','id_fuente','clave','nombre','variable','meta','tendencia',
    'valor_meta','linea_base','anio_linea_base','nivel_mir','smart_medible','smart_alcanzable','smart_temporal',
    'estatus_aprobado','responsable','activo',
    'unidad_medida','base_medicion','frecuencia_medicion','tipo_meta','nivel_estatal'], 'indicador');
  v_id := nullif(btrim(p_datos ->> 'id'), '');
  if v_id is null then raise exception 'Falta el id del indicador.' using errcode = '22023'; end if;

  select * into v_ant from core.indicador where id = v_id for update;      -- B2: fila bloqueada, para que no se cuele una edicion mientras otra sesion envia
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

  -- B2: mientras esta enviado a revision no se edita ningun campo de la ficha (ni el Administrador ni el Titular): el Titular aprueba o devuelve lo que se le envio.
  if v_existe and v_ant.enviado_revision_en is not null
     and (to_jsonb(v_r) - v_ficha_fuera) is distinct from (to_jsonb(v_ant) - v_ficha_fuera) then
    raise exception 'El indicador % esta enviado a revision: no se puede editar hasta que el Titular lo apruebe o lo devuelva.', v_id using errcode = '55000';
  end if;

  if v_r.estatus_aprobado and v_r.tendencia is null and v_r.valor_meta is null then
    raise exception 'El indicador % no se puede aprobar: falta la tendencia o el valor de la meta.', v_id using errcode = '23514';
  end if;

  -- B2: aprobar (pasar a aprobado, o darlo de alta ya aprobado) exige que el Administrador lo haya enviado.
  if v_r.estatus_aprobado and not (v_existe and v_ant.estatus_aprobado)
     and (not v_existe or v_ant.enviado_revision_en is null) then
    raise exception 'El indicador % no se puede aprobar: el Administrador debe enviarlo a revision primero.', v_id using errcode = '55000';
  end if;

  -- B2: aprobar, retirar la aprobacion, dar de baja o reactivar dejan el envio en nulo; cualquier otro caso lo conserva.
  if v_existe and (v_r.estatus_aprobado is distinct from v_ant.estatus_aprobado or v_r.activo is distinct from v_ant.activo) then
    v_envio_en := null; v_envio_por := null;
  elsif v_existe then
    v_envio_en := v_ant.enviado_revision_en; v_envio_por := v_ant.enviado_revision_por;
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
        tipo_meta = v_r.tipo_meta, nivel_estatal = v_r.nivel_estatal,
        enviado_revision_en = v_envio_en, enviado_revision_por = v_envio_por, updated_at = now()
     where id = v_id returning * into v_fila;
  end if;

  -- eje principal sincronizado con indicador_eje
  if not exists (select 1 from core.indicador_eje where id_indicador = v_id and id_eje = v_fila.id_eje and principal) then
    update core.indicador_eje set principal = false where id_indicador = v_id and principal;
    insert into core.indicador_eje (id_indicador, id_eje, principal) values (v_id, v_fila.id_eje, true)
      on conflict (id_indicador, id_eje) do update set principal = true;
  end if;
  return to_jsonb(v_fila);
end $$;
comment on function api.fn_guardar_indicador(jsonb) is 'Ciclo 4 + Bloque 2: alta y edicion de indicadores. El Administrador propone (no aprueba, no da de baja, no toca uno aprobado) y envia a revision con api.fn_enviar_indicador_revision; el Titular aprueba (solo si esta enviado) y da de baja. Un indicador enviado no se edita hasta que el Titular lo apruebe o lo devuelva (api.fn_rechazar_indicador).';

notify pgrst, 'reload schema';
commit;
