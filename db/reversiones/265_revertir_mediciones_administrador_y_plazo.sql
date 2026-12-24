-- Reversión de la 265 · Devuelve las mediciones al reparto de la 227 (las captura el Capturista y las dictamina el Administrador o el Titular), quita el plazo de 10 días
-- hábiles de las mediciones, la columna motivo_sin_dato y el anexo ligado a varias mediciones. NO se aplica sola.
-- Se NIEGA si hay datos que se perderían o que la base anterior no admite:
--   · mediciones con motivo_sin_dato (la columna se borra);
--   · evidencias con la misma huella en más de una medición (el UNIQUE(hash_archivo) anterior no las admite);
--   · seguimientos de plazo de mediciones en core.rechazo_seguimiento (el CHECK anterior solo admite capa e instrumento).
-- Qué hace: restaura las funciones tal como estaban en 225, 226, 227, 233 y 264 (copiadas de esos archivos), quita api.fn_ligar_evidencia y las ayudas
-- core.nombre_unidad y core.etiqueta_medicion, devuelve las dos vistas y las restricciones a su forma anterior. NO borra los dictámenes de rechazo de mediciones.
-- También devuelve la política medicion_select a su forma de la 207 (el Administrador deja de leer sus propios borradores).
-- Después de revertir, el front debe volver a mostrar «Datos» con el flujo anterior (o seguir con la simulación).
begin;
do $$
declare n int;
begin
  select count(*) into n from core.medicion_indicador where motivo_sin_dato is not null;
  if n > 0 then raise exception 'Reversion 265 abortada: % medicion(es) con motivo_sin_dato; se perderia esa informacion.', n using errcode = '55000'; end if;
  select count(*) - count(distinct hash_archivo) into n from core.evidencia_medicion;
  if n > 0 then raise exception 'Reversion 265 abortada: % evidencia(s) repiten la huella de otra medicion; el UNIQUE anterior no las admite.', n using errcode = '55000'; end if;
  select count(*) into n from core.rechazo_seguimiento where objeto_tipo = 'medicion';
  if n > 0 then raise exception 'Reversion 265 abortada: % seguimiento(s) de plazo de mediciones; el CHECK anterior solo admite capa e instrumento.', n using errcode = '55000'; end if;
end $$;

-- Vistas (api.medicion_indicador pierde su ultima columna: se recrea)
create or replace view api.medicion_publica with (security_invoker = true) as
  select id, id_indicador, id_unidad, id_periodo, valor, valor_texto, desagregaciones, estado, fecha_validacion from core.medicion_indicador;
comment on view api.medicion_publica is 'Mediciones publicadas (vigente_publico) para el personal con sesión; sin capturista ni validador. El rol anon no la lee (migracion 261).';
drop view api.medicion_indicador;
create view api.medicion_indicador with (security_invoker = true) as
  select id, id_indicador, id_unidad, id_periodo, usuario_captura, usuario_validacion, valor, valor_texto, desagregaciones, estado,
         fecha_captura, fecha_validacion, created_at, updated_at from core.medicion_indicador;
comment on view api.medicion_indicador is 'Vista de lectura de core.medicion_indicador (RLS de quien consulta). Ver api.diccionario.';
revoke all on api.medicion_indicador from public, anon;
grant select on api.medicion_indicador to authenticated;

-- DER
alter table core.medicion_indicador drop constraint medicion_sin_dato_excluyente;
alter table core.medicion_indicador drop constraint medicion_motivo_no_vacio;
alter table core.medicion_indicador drop constraint medicion_con_valor;
alter table core.medicion_indicador add constraint medicion_con_valor check (valor is not null or btrim(coalesce(valor_texto, '')) <> '');
alter table core.medicion_indicador drop column motivo_sin_dato;
alter table core.evidencia_medicion drop constraint evidencia_medicion_medicion_hash_key;
alter table core.evidencia_medicion add constraint evidencia_medicion_hash_archivo_key unique (hash_archivo);
comment on column core.evidencia_medicion.hash_archivo is 'SHA-256 en hexadecimal (64 caracteres).';
alter table core.rechazo_seguimiento drop constraint rechazo_seguimiento_objeto_tipo_check;
alter table core.rechazo_seguimiento add constraint rechazo_seguimiento_objeto_tipo_check check (objeto_tipo in ('capa','instrumento'));
comment on column core.rechazo_seguimiento.objeto_tipo is 'capa o instrumento.';
comment on column core.rechazo_seguimiento.objeto_id is 'Identificador de la capa o del instrumento rechazado.';
comment on column core.rechazo_seguimiento.id_destinatario is 'Quien envio el objeto a revision (o, si no consta, quien lo dio de alta).';

drop function api.fn_ligar_evidencia(uuid, uuid[]);
drop function core.etiqueta_medicion(text);
drop function core.nombre_unidad(text);

-- Funciones, tal como estaban en 225, 226, 227 y 264
create or replace function core.fn_seguimiento_de_rechazo() returns trigger
language plpgsql security definer set search_path = core, public as $$
declare v_dest uuid; v_tabla text;
begin
  if new.decision <> 'rechazar' or new.objeto_tipo not in ('capa','instrumento') then return new; end if;
  v_tabla := case new.objeto_tipo when 'capa' then 'capa' else 'instrumento_origen' end;
  if new.objeto_tipo = 'capa' then
    select nullif(c.metadatos_extra -> 'actualizacion_pendiente' ->> 'propuesta_por', '')::uuid into v_dest from core.capa c where c.id = new.objeto_id;
  end if;
  if v_dest is null then v_dest := core.quien_envio(v_tabla, new.objeto_id); end if;
  if v_dest is null then
    select b.id_usuario into v_dest from core.bitacora_cambio b
     where b.tabla_afectada = v_tabla and b.id_registro = new.objeto_id and b.accion = 'INSERT' limit 1;
  end if;
  if v_dest is null then return new; end if;     -- objeto de la carga inicial: no hay a quien avisar
  insert into core.rechazo_seguimiento (id_dictamen, objeto_tipo, objeto_id, id_destinatario, fecha_limite)
    values (new.id, new.objeto_tipo, new.objeto_id, v_dest, core.sumar_dias_habiles(core.hoy_mx(), core.plazo_rechazo_dias()));
  return new;
end $$;

create or replace function api.fn_pendientes_rechazo(p_incluir_cerrados boolean default false) returns table (
  id_dictamen uuid, objeto_tipo text, objeto_id text, titulo text, motivo text, rechazado_en timestamptz,
  rechazado_por text, id_destinatario uuid, destinatario text, fecha_limite date, dias_habiles_restantes int, estado text)
language plpgsql security definer set search_path = core, public as $$
declare v_rol text;
begin
  v_rol := core.exigir_rol(array['capturista','administrador','administrador_titular','auditor'], 'consultar rechazos');
  perform core.vencer_rechazos();
  return query
    select s.id_dictamen, s.objeto_tipo, s.objeto_id,
           case s.objeto_tipo when 'capa' then (select c.titulo from core.capa c where c.id = s.objeto_id)
                              else (select i.nombre from core.instrumento_origen i where i.id = s.objeto_id) end,
           d.comentario, d.fecha, pr.nombre, s.id_destinatario, pd.nombre, s.fecha_limite,
           case when s.estado in ('pendiente','retomada') then core.dias_habiles_entre(core.hoy_mx(), s.fecha_limite) end,
           s.estado
      from core.rechazo_seguimiento s
      join core.dictamen d on d.id = s.id_dictamen
      left join core.perfil pr on pr.id_usuario = d.id_usuario
      left join core.perfil pd on pd.id_usuario = s.id_destinatario
     where (v_rol <> 'capturista' or s.id_destinatario = auth.uid())
       and (p_incluir_cerrados or s.estado in ('pendiente','retomada'))
     order by (s.estado in ('pendiente','retomada')) desc, s.fecha_limite, d.fecha desc;
end $$;

create or replace function api.fn_reabrir_rechazo(p_id_dictamen uuid) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare v_s core.rechazo_seguimiento; v_fila core.rechazo_seguimiento;
begin
  perform core.exigir_rol(array['administrador','administrador_titular'], 'reabrir rechazos');
  perform core.vencer_rechazos();
  select * into v_s from core.rechazo_seguimiento where id_dictamen = p_id_dictamen for update;
  if not found then raise exception 'No existe ese rechazo.' using errcode = 'P0002'; end if;
  if v_s.estado not in ('vencida','descartada') then
    raise exception 'Este rechazo esta "%": solo se reabren los vencidos o descartados.', v_s.estado using errcode = '55000';
  end if;
  update core.rechazo_seguimiento
     set estado = 'pendiente', fecha_limite = core.sumar_dias_habiles(core.hoy_mx(), core.plazo_rechazo_dias()),
         decidido_en = now(), decidido_por = auth.uid()
   where id_dictamen = p_id_dictamen returning * into v_fila;
  return to_jsonb(v_fila);
end $$;

create or replace function core.puede_subir_evidencia(p_id_medicion uuid) returns boolean
language sql stable security definer set search_path = core, public as $$
  select core.rol_actual() in ('capturista','administrador','administrador_titular')
     and exists (select 1 from core.medicion_indicador m
                  where m.id = p_id_medicion and m.usuario_captura = auth.uid() and m.estado in ('borrador','rechazado'))
$$;

create or replace function api.fn_registrar_evidencia(
  p_id_medicion uuid, p_tipo_documento text, p_hash text, p_mime text, p_bytes bigint) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare
  v_m core.medicion_indicador; v_ext text; v_ruta text; v_ant uuid; v_fila core.evidencia_medicion; v_meta jsonb; v_n int;
begin
  perform core.exigir_rol(array['capturista','administrador','administrador_titular'], 'registrar evidencias');
  select * into v_m from core.medicion_indicador where id = p_id_medicion;
  if not found then raise exception 'No existe esa medicion.' using errcode = 'P0002'; end if;
  if v_m.usuario_captura <> auth.uid() then
    raise exception 'Solo quien capturo la medicion registra su evidencia.' using errcode = '42501';
  end if;
  if v_m.estado not in ('borrador','rechazado') then
    raise exception 'La evidencia solo se cambia con la medicion en borrador o rechazada (hoy: %).', v_m.estado using errcode = '55000';
  end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'La huella debe ser un SHA-256 en hexadecimal minuscula (64 caracteres).' using errcode = '22023';
  end if;
  if btrim(coalesce(p_tipo_documento, '')) = '' then
    raise exception 'Indica el tipo de documento (oficio, reporte, fotografia...).' using errcode = '23514';
  end if;
  v_ext := core.evidencia_extension(p_mime);
  if v_ext is null then
    raise exception 'Tipo de archivo no permitido (%): solo PDF, JPG o PNG.', coalesce(p_mime, 'sin tipo') using errcode = '22023';
  end if;
  if p_bytes is null or p_bytes < 1 or p_bytes > core.evidencia_max_bytes() then
    raise exception 'El archivo debe pesar entre 1 byte y 10 MB.' using errcode = '22023';
  end if;
  if exists (select 1 from core.evidencia_medicion e where e.hash_archivo = p_hash) then
    raise exception 'Ese archivo ya esta registrado como evidencia (huella duplicada).' using errcode = '23505';
  end if;

  v_ruta := p_id_medicion::text || '/' || p_hash || '.' || v_ext;
  if to_regclass('storage.objects') is not null then
    execute 'select count(*), max(metadata::text)::jsonb from storage.objects where bucket_id = ''evidencias'' and name = $1' into v_n, v_meta using v_ruta;
    if v_n = 0 then
      raise exception 'El archivo no esta en el almacenamiento: subelo a evidencias/% antes de registrarlo.', v_ruta using errcode = 'P0002';
    end if;
    if v_meta ? 'size' and (v_meta ->> 'size')::bigint <> p_bytes then
      raise exception 'El tamano del archivo subido (% bytes) no coincide con el declarado (%).', v_meta ->> 'size', p_bytes using errcode = '22023';
    end if;
  end if;

  select id into v_ant from core.evidencia_medicion where id_medicion = p_id_medicion and vigente for update;
  if v_ant is not null then update core.evidencia_medicion set vigente = false where id = v_ant; end if;
  insert into core.evidencia_medicion (id_medicion, id_usuario, url_archivo, tipo_documento, hash_archivo, vigente)
    values (p_id_medicion, auth.uid(), 'evidencias/' || v_ruta, btrim(p_tipo_documento), p_hash, true) returning * into v_fila;
  return to_jsonb(v_fila) || jsonb_build_object('reemplazo_a', v_ant);
end $$;

create or replace function api.fn_guardar_medicion(p_datos jsonb) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare
  v_id uuid; v_m core.medicion_indicador; v_ind core.indicador; v_uni core.unidad_territorial; v_perfil core.perfil;
  v_valor numeric; v_texto text; v_desag jsonb; v_per integer; v_anio integer; v_sub integer; v_tipo text;
  v_dup core.medicion_indicador; v_fila core.medicion_indicador;
begin
  perform core.exigir_rol(array['capturista'], 'capturar mediciones');
  perform core.exigir_claves(p_datos,
    array['id','id_indicador','id_unidad','tipo_periodo','anio','sub','valor','valor_texto','desagregaciones'], 'la medicion');

  begin
    v_id    := nullif(btrim(p_datos ->> 'id'), '')::uuid;
    v_valor := nullif(btrim(p_datos ->> 'valor'), '')::numeric;
    v_anio  := nullif(btrim(p_datos ->> 'anio'), '')::integer;
    v_sub   := nullif(btrim(p_datos ->> 'sub'), '')::integer;
  exception when others then
    raise exception 'Algun dato de la medicion no tiene el formato esperado (id, valor, anio o corte).' using errcode = '22023';
  end;
  v_tipo  := nullif(btrim(p_datos ->> 'tipo_periodo'), '');
  v_texto := nullif(btrim(p_datos ->> 'valor_texto'), '');
  v_desag := case when p_datos -> 'desagregaciones' is null or jsonb_typeof(p_datos -> 'desagregaciones') = 'null'
                  then '{}'::jsonb else p_datos -> 'desagregaciones' end;
  if jsonb_typeof(v_desag) <> 'object' then
    raise exception 'Las desagregaciones deben venir como objeto (dimension: valor).' using errcode = '22023';
  end if;
  if nullif(btrim(p_datos ->> 'id_indicador'), '') is null or nullif(btrim(p_datos ->> 'id_unidad'), '') is null
     or v_tipo is null or v_anio is null then
    raise exception 'Indicador, unidad territorial y periodo son obligatorios.' using errcode = '23514';
  end if;
  if v_valor is null and v_texto is null then
    raise exception 'Captura un valor cuantitativo o cualitativo.' using errcode = '23514';
  end if;

  select * into v_ind from core.indicador where id = btrim(p_datos ->> 'id_indicador');
  if not found then raise exception 'El indicador % no existe.', btrim(p_datos ->> 'id_indicador') using errcode = 'P0002'; end if;
  if not (v_ind.estatus_aprobado and v_ind.activo) then
    raise exception 'El indicador % no esta aprobado o esta dado de baja: no admite mediciones.', v_ind.id using errcode = '23514';
  end if;

  select * into v_uni from core.unidad_territorial where id = btrim(p_datos ->> 'id_unidad');
  if not found then raise exception 'La unidad territorial % no existe.', btrim(p_datos ->> 'id_unidad') using errcode = 'P0002'; end if;
  if not v_uni.activo then
    raise exception 'La unidad territorial % esta dada de baja.', v_uni.id using errcode = '23514';
  end if;
  select * into v_perfil from core.perfil where id_usuario = auth.uid();
  if v_perfil.ambito = 'municipal' and v_perfil.cve_mun is not null and v_uni.cve_mun is distinct from v_perfil.cve_mun then
    raise exception 'Tu cuenta captura solo en el municipio %: la unidad % es de otro.', v_perfil.cve_mun, v_uni.id using errcode = '42501';
  end if;

  v_per := core.obtener_o_crear_periodo(v_tipo, v_anio, v_sub);

  select * into v_dup from core.medicion_indicador
   where id_indicador = v_ind.id and id_unidad = v_uni.id and id_periodo = v_per and id is distinct from v_id;
  if found then
    raise exception 'Ya existe una medicion de % para esa unidad territorial y periodo (estado: %).', v_ind.id, v_dup.estado using errcode = '23505';
  end if;

  if v_id is null then
    insert into core.medicion_indicador (id_indicador, id_unidad, id_periodo, usuario_captura, valor, valor_texto, desagregaciones)
      values (v_ind.id, v_uni.id, v_per, auth.uid(), v_valor, v_texto, v_desag)
      returning * into v_fila;
  else
    select * into v_m from core.medicion_indicador where id = v_id for update;
    if not found then raise exception 'No existe esa medicion.' using errcode = 'P0002'; end if;
    if v_m.usuario_captura <> auth.uid() then
      raise exception 'Solo quien capturo la medicion puede editarla.' using errcode = '42501';
    end if;
    if v_m.estado not in ('borrador','rechazado') then
      raise exception 'Solo se editan mediciones en borrador o rechazadas (hoy: %).', v_m.estado using errcode = '55000';
    end if;
    update core.medicion_indicador
       set id_indicador = v_ind.id, id_unidad = v_uni.id, id_periodo = v_per,
           valor = v_valor, valor_texto = v_texto, desagregaciones = v_desag, updated_at = now()
     where id = v_id returning * into v_fila;
  end if;
  return to_jsonb(v_fila);
end $$;

create or replace function api.fn_enviar_medicion_revision(p_id uuid) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare v_m core.medicion_indicador; v_fila core.medicion_indicador;
begin
  perform core.exigir_rol(array['capturista'], 'enviar mediciones a revision');
  select * into v_m from core.medicion_indicador where id = p_id for update;
  if not found then raise exception 'No existe esa medicion.' using errcode = 'P0002'; end if;
  if v_m.usuario_captura <> auth.uid() then
    raise exception 'Solo quien capturo la medicion puede enviarla.' using errcode = '42501';
  end if;
  if v_m.estado not in ('borrador','rechazado') then
    raise exception 'La medicion esta en "%": solo se envia desde borrador o rechazado.', v_m.estado using errcode = '55000';
  end if;
  if not core.tiene_evidencia_vigente(p_id) then
    raise exception 'Se requiere al menos una evidencia documental vigente para enviar la medicion.' using errcode = '23514';
  end if;
  -- al volver a revision se limpia la firma del rechazo: el motivo y quien rechazo siguen en core.dictamen y en la bitacora
  update core.medicion_indicador
     set estado = 'revision', usuario_validacion = null, fecha_validacion = null, updated_at = now()
   where id = p_id returning * into v_fila;
  return to_jsonb(v_fila);
end $$;

create or replace function api.fn_dictaminar_medicion(p_id uuid, p_decision text, p_comentario text default null) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare v_m core.medicion_indicador; v_nuevo text; v_fila core.medicion_indicador; v_anio integer;
begin
  perform core.exigir_rol(array['administrador','administrador_titular'], 'dictaminar mediciones');
  if p_decision is null or p_decision not in ('validar','publicar','rechazar') then
    raise exception 'Decision no valida: "%". Usa validar, publicar o rechazar.', coalesce(p_decision, 'vacia') using errcode = '22023';
  end if;
  select * into v_m from core.medicion_indicador where id = p_id for update;
  if not found then raise exception 'No existe esa medicion.' using errcode = 'P0002'; end if;

  -- cuatro ojos: quien capturo no dictamina su propia medicion (ademas lo exige la restriccion medicion_cuatro_ojos)
  if v_m.usuario_captura = auth.uid() then
    raise exception 'Cuatro ojos: quien capturo la medicion no puede dictaminarla.' using errcode = '42501';
  end if;

  if p_decision = 'rechazar' then
    if v_m.estado not in ('revision','vigente_admin') then
      raise exception 'La medicion esta en "%": solo se rechaza desde revision o desde validada.', v_m.estado using errcode = '55000';
    end if;
    if btrim(coalesce(p_comentario, '')) = '' then
      raise exception 'Rechazar exige un comentario con el motivo.' using errcode = '23514';
    end if;
    v_nuevo := 'rechazado';
  elsif p_decision = 'validar' then
    if v_m.estado <> 'revision' then
      raise exception 'La medicion esta en "%": solo se valida desde revision.', v_m.estado using errcode = '55000';
    end if;
    if not core.tiene_evidencia_vigente(p_id) then
      raise exception 'No se puede validar sin evidencia documental vigente (R12).' using errcode = '23514';
    end if;
    v_nuevo := 'vigente_admin';
  else
    if v_m.estado <> 'vigente_admin' then
      raise exception 'La medicion esta en "%": solo se publica una medicion ya validada (vigente_admin).', v_m.estado using errcode = '55000';
    end if;
    if not core.tiene_evidencia_vigente(p_id) then
      raise exception 'No se puede publicar sin evidencia documental vigente (R12).' using errcode = '23514';
    end if;
    v_nuevo := 'vigente_publico';
  end if;

  insert into core.dictamen (objeto_tipo, objeto_id, decision, estado_previo, estado_nuevo, comentario, id_usuario)
    values ('medicion', p_id::text, p_decision, v_m.estado, v_nuevo, nullif(btrim(p_comentario), ''), auth.uid());

  if p_decision = 'publicar' then
    update core.medicion_indicador set estado = v_nuevo, updated_at = now() where id = p_id returning * into v_fila;
    -- la primera medicion publicada de un indicador con valor numerico fija su linea base (referencia del semaforo)
    if v_fila.valor is not null then
      select anio into v_anio from core.periodo where id = v_fila.id_periodo;
      update core.indicador set linea_base = v_fila.valor, anio_linea_base = v_anio, updated_at = now()
       where id = v_fila.id_indicador and linea_base is null;
    end if;
  else
    -- validar y rechazar firman al revisor (la restriccion medicion_firma_validacion lo exige fuera de borrador y revision)
    update core.medicion_indicador
       set estado = v_nuevo, usuario_validacion = auth.uid(), fecha_validacion = now(), updated_at = now()
     where id = p_id returning * into v_fila;
  end if;
  return to_jsonb(v_fila);
end $$;

create or replace function api.fn_mediciones_devueltas() returns table (
  id_medicion uuid, id_indicador text, nombre_indicador text, id_unidad text, nombre_unidad text, periodo text,
  motivo text, devuelta_en timestamptz, devuelta_por text, id_capturista uuid, capturista text)
language plpgsql stable security definer set search_path = core, public as $$
declare v_rol text;
begin
  v_rol := core.exigir_rol(array['capturista','administrador','administrador_titular','auditor'], 'consultar mediciones devueltas');
  return query
    select m.id, m.id_indicador::text, i.nombre, m.id_unidad::text,
           case u.nivel when 'municipio' then u.nom_mun else u.nom_loc || ', ' || u.nom_mun end,
           p.etiqueta, d.comentario, d.fecha, pr.nombre, m.usuario_captura, pc.nombre
      from core.medicion_indicador m
      join core.indicador i on i.id = m.id_indicador
      join core.unidad_territorial u on u.id = m.id_unidad
      join core.periodo p on p.id = m.id_periodo
      left join lateral (select dd.comentario, dd.fecha, dd.id_usuario from core.dictamen dd
                          where dd.objeto_tipo = 'medicion' and dd.objeto_id = m.id::text and dd.decision = 'rechazar'
                          order by dd.fecha desc limit 1) d on true
      left join core.perfil pr on pr.id_usuario = d.id_usuario
      left join core.perfil pc on pc.id_usuario = m.usuario_captura
     where m.estado = 'rechazado'
       and (v_rol <> 'capturista' or m.usuario_captura = auth.uid())
     order by d.fecha desc nulls last;
end $$;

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

comment on function api.fn_guardar_medicion(jsonb) is 'Ciclo 8: da de alta (borrador) o edita una medicion. Solo el Capturista y solo la suya, en borrador o rechazada; una rechazada editada sigue rechazada hasta reenviarla. Crea el periodo si no existe.';
comment on function api.fn_enviar_medicion_revision(uuid) is 'Ciclo 8: borrador o rechazado -> revision. Solo el autor; exige evidencia vigente (R12). Limpia la firma del rechazo anterior.';
comment on function api.fn_dictaminar_medicion(uuid, text, text) is 'Ciclo 8: validar (revision -> vigente_admin), publicar (vigente_admin -> vigente_publico, fija la linea base si falta) o rechazar (-> rechazado, comentario obligatorio). Administrador y Titular; cuatro ojos; deja constancia en core.dictamen.';
comment on function api.fn_mediciones_devueltas() is 'Ciclo 8: mediciones en estado rechazado con el motivo del ultimo rechazo. El Capturista ve las suyas; la administracion y el Auditor todas.';
comment on function api.fn_registrar_evidencia(uuid, text, text, text, bigint) is 'Ciclo 6: registra o reemplaza la evidencia vigente de una medicion (solo su autor, en borrador o rechazada). El archivo debe estar ya en el bucket evidencias.';
comment on function api.fn_pendientes_rechazo(boolean) is 'ER-4: lista de rechazos con plazo. El Capturista ve los suyos; la administracion y el Auditor ven todos.';
comment on function api.fn_reabrir_rechazo(uuid) is 'ER-4: el Administrador reabre un rechazo vencido o descartado con plazo nuevo de 10 dias habiles.';
comment on function api.fn_reporte_devoluciones(date, date, text) is 'Bloque 2 (R4): devoluciones de capas, instrumentos e indicadores con motivo, destinatario, fecha limite, dias habiles restantes y estado calculado al vuelo. Solo lectura (STABLE; no llama a core.vencer_rechazos). Solo el Auditor. Las mediciones no se incluyen.';

-- Política de lectura de la 207 (sin el ajuste del Administrador sobre sus borradores) y sin comentario.
drop policy if exists medicion_select on core.medicion_indicador;
create policy medicion_select on core.medicion_indicador for select to authenticated
using (
  core.rol_actual() = 'auditor'
  or (core.rol_actual() in ('administrador','administrador_titular') and estado <> 'borrador')
  or (core.rol_actual() = 'capturista' and usuario_captura = auth.uid())
  or (core.rol_actual() is not null and estado = 'vigente_publico')
);

notify pgrst, 'reload schema';
commit;
