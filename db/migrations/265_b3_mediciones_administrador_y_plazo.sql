-- Bloque 3 · Paso 1 (23-dic-2026) · MEDICIONES: las captura y envía el Administrador; las valida, devuelve y publica el Titular; la devolución abre un plazo de 10 días hábiles.
-- SOLO base de datos. Sustituye el reparto de roles de la migración 227 (Ciclo 8) y amplía el seguimiento de plazos de la 225 a las mediciones.
--
-- ===================================================================================================================================================
-- CAMBIOS AL DER (los tres APROBADOS por Rocío el 23-dic-2026; ninguna tabla nueva)
-- ===================================================================================================================================================
--   1. core.rechazo_seguimiento.objeto_tipo   : la restricción CHECK pasa de ('capa','instrumento') a ('capa','instrumento','medicion').           [D4]
--   2. core.medicion_indicador.motivo_sin_dato : columna nueva (text, nula). Y la restricción medicion_con_valor se ajusta (ver abajo).            [D6]
--        medicion_con_valor            valor, valor_texto o motivo_sin_dato (alguno de los tres, no vacío).
--        medicion_sin_dato_excluyente  si hay motivo_sin_dato, valor y valor_texto son nulos (una ausencia justificada no se mezcla con un valor).   (nueva)
--        medicion_motivo_no_vacio      motivo_sin_dato no puede ser texto en blanco (espacios, tabuladores o saltos de línea).                       (nueva)
--   3. core.evidencia_medicion                : se quita UNIQUE(hash_archivo) y se agrega UNIQUE(id_medicion, hash_archivo). Así un mismo archivo   [D5]
--        (mismo hash, mismo objeto en el almacenamiento) se liga a muchas mediciones, pero nunca dos veces a la misma. La regla «una sola evidencia
--        VIGENTE por medición» (índice parcial de la 226) no cambia. Sin tabla nueva de anexo.
--
-- ===================================================================================================================================================
-- REGLAS DE ACCESO (decisiones de Rocío, 23-dic-2026)
-- ===================================================================================================================================================
--   · Captura y envío (api.fn_guardar_medicion, api.fn_enviar_medicion_revision, api.fn_registrar_evidencia, api.fn_ligar_evidencia): SOLO el Administrador,
--     y solo sobre las mediciones que él capturó. El Titular, el Capturista, el Auditor y anon reciben 42501.
--   · Dictamen (api.fn_dictaminar_medicion: validar, publicar, rechazar): SOLO el Titular. El Administrador, el Capturista, el Auditor y anon reciben 42501.
--     «Publicar» en el Titular es PROVISIONAL mientras la Secretaría define quién publica en definitiva.
--   · Cuatro ojos conservado: quien capturó una medición no la dictamina (la función lo exige y la restricción medicion_cuatro_ojos lo respalda).
--   · El Capturista sale por completo de las mediciones (su único alcance son las capas). api.fn_mediciones_devueltas ya no lo admite.
--   · Lectura (RLS, ÚNICO ajuste de política, aprobado por Rocío el 23-dic-2026): core.medicion_indicador.medicion_select añade que cada Administrador lee SUS PROPIOS
--     borradores (usuario_captura = su cuenta). Nadie lee borradores ajenos. La evidencia sigue la regla de la medición (evidencia_select no cambia). Todo lo demás
--     de la 207 queda igual (el Titular sigue sin ver borradores; el Capturista conserva su rama sin uso). Lo ya capturado por un Capturista no se toca ni se reasigna.
--
-- ===================================================================================================================================================
-- REGLA DEL PLAZO DE 10 DÍAS HÁBILES PARA MEDICIONES DEVUELTAS (texto para el manual de usuario)  [D3]
-- ===================================================================================================================================================
--   1. Cuando el Titular DEVUELVE una medición (decisión «rechazar», con comentario obligatorio), la medición queda en estado «rechazado» y se abre un seguimiento
--      cuyo destinatario es el Administrador que la capturó. El plazo es de 10 días hábiles contados desde el día de la devolución (ese día no cuenta).
--   2. Son hábiles los días de lunes a viernes que no estén en el calendario de días inhábiles (core.dia_inhabil, que administra el Titular). Se usa el mismo
--      calendario y el mismo plazo que en capas e instrumentos. La «fecha límite» es el último día para decidir.
--   3. Mientras el plazo corre, el Administrador decide: «retomar» (voy a corregirla) o «descartar» (la quito de mi lista). Corregir el valor NO quita la devolución:
--      la medición sigue «rechazada» hasta que se reenvía a revisión. Al reenviarla, el seguimiento pasa a «atendida».
--   4. Si pasan los 10 días hábiles sin reenviarla, el seguimiento pasa a «vencida»: SALE de la lista del Administrador (que solo se ve con «incluir cerrados»), pero
--      el registro, el motivo y todo el historial se conservan. La medición sigue en «rechazado». Mientras esté vencida o descartada, el Administrador NO puede
--      reenviarla (55000).
--   5. SOLO el Titular puede reabrir una devolución vencida o descartada de una medición: abre un plazo nuevo de 10 días hábiles. Si se reenvía y se vuelve a
--      devolver, cada devolución abre su propio plazo de 10 días hábiles.
--   6. Nada se borra: ni la medición, ni el motivo, ni el seguimiento. Todo queda en core.dictamen y core.bitacora_cambio.
--   7. Las devoluciones de mediciones anteriores a esta migración NO tienen seguimiento (no se rellenan): se reenvían sin plazo y en el reporte R4 salen como
--      «sin_seguimiento».
--
-- «SIN DATO CON MOTIVO» (D6) y «NO LO CUBRE»
--   · api.fn_guardar_medicion acepta la llave opcional «motivo_sin_dato». Con motivo, valor y valor_texto deben ir vacíos (23514 si no). Sin valor, sin valor_texto y sin
--     motivo sigue siendo 23514. Una medición sin dato recorre el mismo flujo (envío con evidencia, validación, publicación) para que el Titular dictamine que la ausencia
--     está justificada; la evidencia respalda lo declarado.
--   · Una medición sin dato NUNCA fija la línea base (no hay valor) y NO aparece en api.medicion_publica: el semáforo y los conteos de «mediciones con valor» no la ven.
--     Se lee, con su motivo, en api.medicion_indicador (el personal con permiso).
--   · «No lo cubre» no crea fila: simplemente no se captura esa medición.
--
-- ANEXO ÚNICO (D5): api.fn_ligar_evidencia(p_id_origen, p_ids_destino) copia a otras mediciones del mismo Administrador (en borrador o rechazadas) la evidencia vigente de una de
--   las suyas. Es el MISMO archivo del almacenamiento (misma ruta y huella); solo se agregan filas de core.evidencia_medicion. Todo o nada.
--
-- REPORTE R4 (D8): api.fn_reporte_devoluciones (solo Auditor, STABLE, solo lectura, sin llamar a core.vencer_rechazos) incluye ahora las mediciones devueltas, con destinatario,
--   fecha límite, días hábiles restantes y estado calculado al vuelo. El filtro p_tipo acepta también 'medicion'. Misma firma y mismas 15 columnas.
--
-- LO QUE NO CAMBIA: las demás políticas RLS (solo medicion_select cambia, ver arriba), los controladores del backend, las capas, los instrumentos, los indicadores (263), el calendario de días inhábiles, api.fn_decidir_rechazo.
-- Reversión: db/reversiones/265_revertir_mediciones_administrador_y_plazo.sql (se niega si hay datos nuevos que se perderían).
begin;

-- 0. Comprobaciones previas ---------------------------------------------------------------------------------------------------------------------
do $previas$
begin
  if to_regprocedure('api.fn_reporte_devoluciones(date,date,text)') is null then
    raise exception '265: falta la migracion 264 (api.fn_reporte_devoluciones). Aplica primero la 263 y la 264.' using errcode = 'P0002';
  end if;
  if to_regprocedure('api.fn_rechazar_indicador(text,text)') is null then
    raise exception '265: falta la migracion 263. Aplica primero la 263 y la 264.' using errcode = 'P0002';
  end if;
  if to_regclass('core.rechazo_seguimiento') is null or to_regclass('core.evidencia_medicion') is null then
    raise exception '265: faltan las tablas del seguimiento de plazos (225) o de evidencias (204/226).' using errcode = 'P0002';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'core' and table_name = 'medicion_indicador' and column_name = 'motivo_sin_dato') then
    raise exception '265: core.medicion_indicador.motivo_sin_dato ya existe: la migracion parece aplicada.' using errcode = '42701';
  end if;
end $previas$;

-- 1. DER ----------------------------------------------------------------------------------------------------------------------------------------
-- 1.1 D4: el seguimiento de plazos admite mediciones.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'core.rechazo_seguimiento'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%objeto_tipo%'
  loop
    execute format('alter table core.rechazo_seguimiento drop constraint %I', c.conname);
  end loop;
end $$;
alter table core.rechazo_seguimiento
  add constraint rechazo_seguimiento_objeto_tipo_check check (objeto_tipo in ('capa','instrumento','medicion'));
comment on column core.rechazo_seguimiento.objeto_tipo is 'capa, instrumento o medicion (esta ultima desde la migracion 265).';
comment on column core.rechazo_seguimiento.objeto_id is 'Identificador de la capa, del instrumento o de la medicion (core.medicion_indicador.id en texto) rechazados.';
comment on column core.rechazo_seguimiento.id_destinatario is 'Quien envio el objeto a revision (o, si no consta, quien lo dio de alta). En una medicion: el Administrador que la capturo.';

-- 1.2 D6: «sin dato con motivo».
alter table core.medicion_indicador add column motivo_sin_dato text;
comment on column core.medicion_indicador.motivo_sin_dato is 'Motivo por el que NO hay dato para este indicador, unidad y periodo (ausencia justificada). Si tiene texto, valor y valor_texto van vacios. No se publica en api.medicion_publica ni cuenta como medicion con valor.';
alter table core.medicion_indicador drop constraint medicion_con_valor;
alter table core.medicion_indicador add constraint medicion_con_valor
  check (valor is not null or btrim(coalesce(valor_texto, '')) <> '' or btrim(coalesce(motivo_sin_dato, ''), E' \t\r\n') <> '');
alter table core.medicion_indicador add constraint medicion_sin_dato_excluyente
  check (motivo_sin_dato is null or (valor is null and valor_texto is null));
alter table core.medicion_indicador add constraint medicion_motivo_no_vacio
  check (motivo_sin_dato is null or btrim(motivo_sin_dato, E' \t\r\n') <> '');
comment on constraint medicion_con_valor on core.medicion_indicador is 'Toda medicion trae un valor numerico, un valor cualitativo o el motivo por el que no hay dato (265).';
comment on constraint medicion_sin_dato_excluyente on core.medicion_indicador is 'Una ausencia justificada (motivo_sin_dato) no se mezcla con un valor numerico ni cualitativo (265).';

-- 1.3 D5: el mismo archivo se liga a varias mediciones.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'core.evidencia_medicion'::regclass and contype = 'u'
              and (select array_agg(a.attname::text order by a.attname::text) from pg_attribute a
                    where a.attrelid = conrelid and a.attnum = any (conkey)) = array['hash_archivo']
  loop
    execute format('alter table core.evidencia_medicion drop constraint %I', c.conname);
  end loop;
end $$;
alter table core.evidencia_medicion add constraint evidencia_medicion_medicion_hash_key unique (id_medicion, hash_archivo);
comment on constraint evidencia_medicion_medicion_hash_key on core.evidencia_medicion is 'Un mismo archivo (huella) puede respaldar a muchas mediciones, pero una sola vez a cada una (265).';
comment on column core.evidencia_medicion.hash_archivo is 'Huella SHA-256 del archivo, en hexadecimal minuscula. Se repite cuando el mismo anexo respalda a varias mediciones (api.fn_ligar_evidencia); no se repite dentro de una misma medicion.';

-- 1.4 Lectura: el Administrador lee sus propios borradores (la 207 solo se los dejaba al Capturista).
drop policy if exists medicion_select on core.medicion_indicador;
create policy medicion_select on core.medicion_indicador for select to authenticated
using (
  core.rol_actual() = 'auditor'
  or (core.rol_actual() in ('administrador','administrador_titular') and estado <> 'borrador')
  or (core.rol_actual() = 'administrador' and usuario_captura = auth.uid())
  or (core.rol_actual() = 'capturista' and usuario_captura = auth.uid())
  or (core.rol_actual() is not null and estado = 'vigente_publico')
);
comment on policy medicion_select on core.medicion_indicador is 'Auditor: todo. Administrador y Titular: lo que no es borrador. Administrador: ademas sus propios borradores (265). Capturista: lo propio (rama heredada sin uso). Cualquier rol activo: lo vigente_publico.';

-- 2. Ayudas internas (no se exponen por la API) ------------------------------------------------------------------------------------------------
-- Nombre legible de una unidad territorial.
create or replace function core.nombre_unidad(p_id text) returns text
language sql stable set search_path = core, public as $$
  select case u.nivel when 'municipio' then u.nom_mun
                      when 'localidad' then u.nom_loc || ', ' || u.nom_mun
                      else coalesce(u.nom_mun, u.nom_ent, u.id) end
    from core.unidad_territorial u where u.id = p_id
$$;
revoke all on function core.nombre_unidad(text) from public, anon, authenticated;
comment on function core.nombre_unidad(text) is '265 (interna): nombre legible de una unidad territorial (municipio, localidad o Estado).';

-- «Indicador · unidad · periodo» de una medicion (p_id es core.medicion_indicador.id en texto). Nulo si no existe.
create or replace function core.etiqueta_medicion(p_id text) returns text
language sql stable set search_path = core, public as $$
  select i.nombre || ' · ' || coalesce(core.nombre_unidad(m.id_unidad), m.id_unidad) || ' · ' || p.etiqueta
    from core.medicion_indicador m
    join core.indicador i on i.id = m.id_indicador
    join core.periodo p on p.id = m.id_periodo
   where m.id::text = p_id
$$;
revoke all on function core.etiqueta_medicion(text) from public, anon, authenticated;
comment on function core.etiqueta_medicion(text) is '265 (interna): «indicador · unidad · periodo» de una medicion, para listas y reportes.';

-- Puede subir evidencia a esa medicion: el Administrador que la capturo, con cuenta activa, mientras este en borrador o rechazada.
create or replace function core.puede_subir_evidencia(p_id_medicion uuid) returns boolean
language sql stable security definer set search_path = core, public as $$
  select core.rol_actual() = 'administrador'
     and exists (select 1 from core.medicion_indicador m
                  where m.id = p_id_medicion and m.usuario_captura = auth.uid() and m.estado in ('borrador','rechazado'))
$$;
revoke all on function core.puede_subir_evidencia(uuid) from public, anon;
grant execute on function core.puede_subir_evidencia(uuid) to authenticated;

-- 3. Seguimiento de plazos: ahora tambien para mediciones -------------------------------------------------------------------------------------
create or replace function core.fn_seguimiento_de_rechazo() returns trigger
language plpgsql security definer set search_path = core, public as $$
declare v_dest uuid; v_tabla text;
begin
  if new.decision <> 'rechazar' or new.objeto_tipo not in ('capa','instrumento','medicion') then return new; end if;
  if new.objeto_tipo = 'medicion' then
    -- el destinatario es quien capturo la medicion (comparacion en texto: un id que no sea uuid simplemente no encuentra nada)
    select m.usuario_captura into v_dest from core.medicion_indicador m where m.id::text = new.objeto_id;
  else
    v_tabla := case new.objeto_tipo when 'capa' then 'capa' else 'instrumento_origen' end;
    -- (233) si lo rechazado es una actualizacion de capa, el aviso va a quien la propuso
    if new.objeto_tipo = 'capa' then
      select nullif(c.metadatos_extra -> 'actualizacion_pendiente' ->> 'propuesta_por', '')::uuid into v_dest from core.capa c where c.id = new.objeto_id;
    end if;
    if v_dest is null then v_dest := core.quien_envio(v_tabla, new.objeto_id); end if;
    if v_dest is null then
      select b.id_usuario into v_dest from core.bitacora_cambio b
       where b.tabla_afectada = v_tabla and b.id_registro = new.objeto_id and b.accion = 'INSERT' limit 1;
    end if;
  end if;
  if v_dest is null then return new; end if;     -- objeto de la carga inicial: no hay a quien avisar
  insert into core.rechazo_seguimiento (id_dictamen, objeto_tipo, objeto_id, id_destinatario, fecha_limite)
    values (new.id, new.objeto_tipo, new.objeto_id, v_dest, core.sumar_dias_habiles(core.hoy_mx(), core.plazo_rechazo_dias()));
  return new;
end $$;

-- Lista de pendientes (misma firma): ahora el titulo de una medicion es «indicador · unidad · periodo».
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
                              when 'instrumento' then (select i.nombre from core.instrumento_origen i where i.id = s.objeto_id)
                              else core.etiqueta_medicion(s.objeto_id) end,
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

-- Reabrir: igual que antes, pero una devolucion de MEDICION solo la reabre el Titular (decision de Rocio, 23-dic-2026).
create or replace function api.fn_reabrir_rechazo(p_id_dictamen uuid) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare v_s core.rechazo_seguimiento; v_fila core.rechazo_seguimiento; v_rol text;
begin
  v_rol := core.exigir_rol(array['administrador','administrador_titular'], 'reabrir rechazos');
  perform core.vencer_rechazos();
  select * into v_s from core.rechazo_seguimiento where id_dictamen = p_id_dictamen for update;
  if not found then raise exception 'No existe ese rechazo.' using errcode = 'P0002'; end if;
  if v_s.objeto_tipo = 'medicion' and v_rol <> 'administrador_titular' then
    raise exception 'Solo el Titular reabre la devolucion de una medicion.' using errcode = '42501';
  end if;
  if v_s.estado not in ('vencida','descartada') then
    raise exception 'Este rechazo esta "%": solo se reabren los vencidos o descartados.', v_s.estado using errcode = '55000';
  end if;
  update core.rechazo_seguimiento
     set estado = 'pendiente', fecha_limite = core.sumar_dias_habiles(core.hoy_mx(), core.plazo_rechazo_dias()),
         decidido_en = now(), decidido_por = auth.uid()
   where id_dictamen = p_id_dictamen returning * into v_fila;
  return to_jsonb(v_fila);
end $$;

-- 4. Mediciones ----------------------------------------------------------------------------------------------------------------------------------
-- Captura: crear o editar (solo el Administrador, solo la suya, solo en borrador o rechazada). Acepta «motivo_sin_dato».
create or replace function api.fn_guardar_medicion(p_datos jsonb) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare
  v_id uuid; v_m core.medicion_indicador; v_ind core.indicador; v_uni core.unidad_territorial; v_perfil core.perfil;
  v_valor numeric; v_texto text; v_motivo text; v_desag jsonb; v_per integer; v_anio integer; v_sub integer; v_tipo text;
  v_dup core.medicion_indicador; v_fila core.medicion_indicador;
begin
  perform core.exigir_rol(array['administrador'], 'capturar mediciones');
  perform core.exigir_claves(p_datos,
    array['id','id_indicador','id_unidad','tipo_periodo','anio','sub','valor','valor_texto','desagregaciones','motivo_sin_dato'], 'la medicion');

  begin
    v_id    := nullif(btrim(p_datos ->> 'id'), '')::uuid;
    v_valor := nullif(btrim(p_datos ->> 'valor'), '')::numeric;
    v_anio  := nullif(btrim(p_datos ->> 'anio'), '')::integer;
    v_sub   := nullif(btrim(p_datos ->> 'sub'), '')::integer;
  exception when others then
    raise exception 'Algun dato de la medicion no tiene el formato esperado (id, valor, anio o corte).' using errcode = '22023';
  end;
  v_tipo   := nullif(btrim(p_datos ->> 'tipo_periodo'), '');
  v_texto  := nullif(btrim(p_datos ->> 'valor_texto'), '');
  v_motivo := nullif(btrim(p_datos ->> 'motivo_sin_dato', E' \t\r\n'), '');
  v_desag := case when p_datos -> 'desagregaciones' is null or jsonb_typeof(p_datos -> 'desagregaciones') = 'null'
                  then '{}'::jsonb else p_datos -> 'desagregaciones' end;
  if jsonb_typeof(v_desag) <> 'object' then
    raise exception 'Las desagregaciones deben venir como objeto (dimension: valor).' using errcode = '22023';
  end if;
  if nullif(btrim(p_datos ->> 'id_indicador'), '') is null or nullif(btrim(p_datos ->> 'id_unidad'), '') is null
     or v_tipo is null or v_anio is null then
    raise exception 'Indicador, unidad territorial y periodo son obligatorios.' using errcode = '23514';
  end if;
  if v_motivo is not null and (v_valor is not null or v_texto is not null) then
    raise exception 'Una medicion sin dato lleva solo el motivo: quita el valor o quita el motivo.' using errcode = '23514';
  end if;
  if v_valor is null and v_texto is null and v_motivo is null then
    raise exception 'Captura un valor cuantitativo o cualitativo, o el motivo por el que no hay dato.' using errcode = '23514';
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
    insert into core.medicion_indicador (id_indicador, id_unidad, id_periodo, usuario_captura, valor, valor_texto, motivo_sin_dato, desagregaciones)
      values (v_ind.id, v_uni.id, v_per, auth.uid(), v_valor, v_texto, v_motivo, v_desag)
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
           valor = v_valor, valor_texto = v_texto, motivo_sin_dato = v_motivo, desagregaciones = v_desag, updated_at = now()
     where id = v_id returning * into v_fila;
  end if;
  return to_jsonb(v_fila);
end $$;

-- Envio a revision (borrador o rechazada -> revision): solo el Administrador que la capturo. Cierra el seguimiento de la devolucion («atendida»).
create or replace function api.fn_enviar_medicion_revision(p_id uuid) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare v_m core.medicion_indicador; v_fila core.medicion_indicador; v_ult text;
begin
  perform core.exigir_rol(array['administrador'], 'enviar mediciones a revision');
  select * into v_m from core.medicion_indicador where id = p_id for update;
  if not found then raise exception 'No existe esa medicion.' using errcode = 'P0002'; end if;
  if v_m.usuario_captura <> auth.uid() then
    raise exception 'Solo quien capturo la medicion puede enviarla.' using errcode = '42501';
  end if;
  if v_m.estado not in ('borrador','rechazado') then
    raise exception 'La medicion esta en "%": solo se envia desde borrador o rechazado.', v_m.estado using errcode = '55000';
  end if;
  perform core.vencer_rechazos();
  select s.estado into v_ult from core.rechazo_seguimiento s
   where s.objeto_tipo = 'medicion' and s.objeto_id = p_id::text order by s.created_at desc limit 1;
  if v_ult in ('vencida','descartada') then
    raise exception 'La devolucion de esta medicion esta "%": para reenviarla pide al Titular que la reabra.',
      case v_ult when 'vencida' then 'vencida (pasaron los 10 dias habiles del plazo)' else 'descartada por ti' end using errcode = '55000';
  end if;
  if not core.tiene_evidencia_vigente(p_id) then
    raise exception 'Se requiere al menos una evidencia documental vigente para enviar la medicion.' using errcode = '23514';
  end if;
  update core.rechazo_seguimiento set estado = 'atendida', decidido_en = now(), decidido_por = auth.uid()
   where objeto_tipo = 'medicion' and objeto_id = p_id::text and estado in ('pendiente','retomada');
  -- al volver a revision se limpia la firma del rechazo: el motivo y quien rechazo siguen en core.dictamen y en la bitacora
  update core.medicion_indicador
     set estado = 'revision', usuario_validacion = null, fecha_validacion = null, updated_at = now()
   where id = p_id returning * into v_fila;
  return to_jsonb(v_fila);
end $$;

-- Dictamen: SOLO el Titular (validar, publicar [provisional] o rechazar con comentario). Cuatro ojos.
create or replace function api.fn_dictaminar_medicion(p_id uuid, p_decision text, p_comentario text default null) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare v_m core.medicion_indicador; v_nuevo text; v_fila core.medicion_indicador; v_anio integer;
begin
  perform core.exigir_rol(array['administrador_titular'], 'dictaminar mediciones');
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
    if btrim(coalesce(p_comentario, ''), E' \t\r\n') = '' then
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

  -- al insertar un dictamen de rechazo, el disparador core.fn_seguimiento_de_rechazo abre el plazo de 10 dias habiles para quien capturo
  insert into core.dictamen (objeto_tipo, objeto_id, decision, estado_previo, estado_nuevo, comentario, id_usuario)
    values ('medicion', p_id::text, p_decision, v_m.estado, v_nuevo, nullif(btrim(p_comentario, E' \t\r\n'), ''), auth.uid());

  if p_decision = 'publicar' then
    update core.medicion_indicador set estado = v_nuevo, updated_at = now() where id = p_id returning * into v_fila;
    -- la primera medicion publicada de un indicador con valor numerico fija su linea base (referencia del semaforo); una medicion sin dato nunca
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

-- Mediciones devueltas (misma firma): ya no la consulta el Capturista; la administracion y el Auditor ven todas.
create or replace function api.fn_mediciones_devueltas() returns table (
  id_medicion uuid, id_indicador text, nombre_indicador text, id_unidad text, nombre_unidad text, periodo text,
  motivo text, devuelta_en timestamptz, devuelta_por text, id_capturista uuid, capturista text)
language plpgsql stable security definer set search_path = core, public as $$
begin
  perform core.exigir_rol(array['administrador','administrador_titular','auditor'], 'consultar mediciones devueltas');
  return query
    select m.id, m.id_indicador::text, i.nombre, m.id_unidad::text,
           core.nombre_unidad(m.id_unidad),
           p.etiqueta, d.comentario, d.fecha, pr.nombre, m.usuario_captura, pc.nombre
      from core.medicion_indicador m
      join core.indicador i on i.id = m.id_indicador
      join core.periodo p on p.id = m.id_periodo
      left join lateral (select dd.comentario, dd.fecha, dd.id_usuario from core.dictamen dd
                          where dd.objeto_tipo = 'medicion' and dd.objeto_id = m.id::text and dd.decision = 'rechazar'
                          order by dd.fecha desc limit 1) d on true
      left join core.perfil pr on pr.id_usuario = d.id_usuario
      left join core.perfil pc on pc.id_usuario = m.usuario_captura
     where m.estado = 'rechazado'
     order by d.fecha desc nulls last;
end $$;

-- 5. Evidencias ----------------------------------------------------------------------------------------------------------------------------------
-- Registro (o reemplazo) de la evidencia vigente: solo el Administrador que capturo la medicion. Un archivo ya registrado en OTRA medicion se liga, no se vuelve a subir.
create or replace function api.fn_registrar_evidencia(
  p_id_medicion uuid, p_tipo_documento text, p_hash text, p_mime text, p_bytes bigint) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare
  v_m core.medicion_indicador; v_ext text; v_ruta text; v_ant uuid; v_fila core.evidencia_medicion; v_meta jsonb; v_n int;
begin
  perform core.exigir_rol(array['administrador'], 'registrar evidencias');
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
    raise exception 'Ese archivo ya esta registrado como evidencia (huella duplicada): para usarlo en otra medicion, ligalo con api.fn_ligar_evidencia en lugar de subirlo otra vez.' using errcode = '23505';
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

-- Anexo unico (D5): liga la evidencia vigente de UNA medicion tuya a otras mediciones tuyas. Mismo archivo, mismas ruta y huella. Todo o nada.
create or replace function api.fn_ligar_evidencia(p_id_origen uuid, p_ids_destino uuid[]) returns jsonb
language plpgsql security definer set search_path = core, public as $$
declare
  v_o core.medicion_indicador; v_e core.evidencia_medicion; v_ids uuid[]; v_id uuid; v_d core.medicion_indicador;
  v_ex core.evidencia_medicion; v_vig core.evidencia_medicion; v_lig int := 0; v_ya int := 0; v_rep int := 0; v_hay boolean;
begin
  perform core.exigir_rol(array['administrador'], 'ligar evidencias');
  if p_id_origen is null then
    raise exception 'Indica la medicion de origen (la que ya tiene la evidencia).' using errcode = '22023';
  end if;
  select array_agg(distinct x order by x) into v_ids from unnest(coalesce(p_ids_destino, '{}'::uuid[])) x where x is not null;
  if v_ids is null or cardinality(v_ids) = 0 then
    raise exception 'Indica al menos una medicion de destino.' using errcode = '22023';
  end if;
  if cardinality(v_ids) > 200 then
    raise exception 'Se ligan como maximo 200 mediciones por llamada (pediste %).', cardinality(v_ids) using errcode = '22023';
  end if;
  if p_id_origen = any (v_ids) then
    raise exception 'La medicion de origen no puede ser tambien de destino.' using errcode = '22023';
  end if;

  select * into v_o from core.medicion_indicador where id = p_id_origen;
  if not found then raise exception 'No existe la medicion de origen.' using errcode = 'P0002'; end if;
  if v_o.usuario_captura <> auth.uid() then
    raise exception 'Solo quien capturo la medicion de origen puede ligar su evidencia.' using errcode = '42501';
  end if;
  select * into v_e from core.evidencia_medicion where id_medicion = p_id_origen and vigente;
  if not found then
    raise exception 'La medicion de origen no tiene una evidencia vigente que ligar.' using errcode = '23514';
  end if;

  -- destinos en orden de id: dos llamadas simultaneas no se cruzan los bloqueos
  foreach v_id in array v_ids loop
    select * into v_d from core.medicion_indicador where id = v_id for update;
    if not found then raise exception 'No existe la medicion de destino %.', v_id using errcode = 'P0002'; end if;
    if v_d.usuario_captura <> auth.uid() then
      raise exception 'La medicion de destino % no es tuya: solo ligas evidencia a las que capturaste.', v_id using errcode = '42501';
    end if;
    if v_d.estado not in ('borrador','rechazado') then
      raise exception 'La medicion de destino % esta en "%": la evidencia solo se cambia en borrador o rechazada.', v_id, v_d.estado using errcode = '55000';
    end if;

    select * into v_ex from core.evidencia_medicion where id_medicion = v_id and hash_archivo = v_e.hash_archivo for update;
    v_hay := found;
    if v_hay and v_ex.vigente then
      v_ya := v_ya + 1;
      continue;
    end if;
    select * into v_vig from core.evidencia_medicion where id_medicion = v_id and vigente for update;
    if found then
      update core.evidencia_medicion set vigente = false where id = v_vig.id;
      v_rep := v_rep + 1;
    end if;
    if v_hay then
      update core.evidencia_medicion set vigente = true where id = v_ex.id;
    else
      insert into core.evidencia_medicion (id_medicion, id_usuario, url_archivo, tipo_documento, hash_archivo, vigente)
        values (v_id, auth.uid(), v_e.url_archivo, v_e.tipo_documento, v_e.hash_archivo, true);
    end if;
    v_lig := v_lig + 1;
  end loop;
  return jsonb_build_object('origen', p_id_origen, 'hash_archivo', v_e.hash_archivo, 'ligadas', v_lig, 'ya_ligadas', v_ya, 'reemplazaron_otra', v_rep);
end $$;

-- 6. Vistas de lectura ---------------------------------------------------------------------------------------------------------------------------
-- api.medicion_indicador: agrega motivo_sin_dato al final (el personal con permiso lo lee).
create or replace view api.medicion_indicador with (security_invoker = true) as
  select id, id_indicador, id_unidad, id_periodo, usuario_captura, usuario_validacion, valor, valor_texto, desagregaciones, estado,
         fecha_captura, fecha_validacion, created_at, updated_at, motivo_sin_dato
    from core.medicion_indicador;
-- api.medicion_publica: sin las mediciones «sin dato». Mismas columnas; el semaforo y los conteos de mediciones con valor no las ven.
create or replace view api.medicion_publica with (security_invoker = true) as
  select id, id_indicador, id_unidad, id_periodo, valor, valor_texto, desagregaciones, estado, fecha_validacion
    from core.medicion_indicador
   where motivo_sin_dato is null;
comment on view api.medicion_publica is 'Mediciones publicadas (vigente_publico) con valor, para el personal con sesion; sin capturista ni validador y sin las mediciones «sin dato con motivo» (265). El rol anon no la lee (migracion 261).';

-- 7. Reporte R4 (solo lectura): ahora incluye las mediciones devueltas ------------------------------------------------------------------------
create or replace function api.fn_reporte_devoluciones(p_desde date default null, p_hasta date default null, p_tipo text default null)
returns table (
  id_dictamen            uuid,
  tipo                   text,         -- capa | instrumento | indicador | medicion
  objeto_id              text,
  titulo                 text,         -- titulo de la capa, nombre del instrumento o indicador, o «indicador · unidad · periodo» de la medicion (nulo si ya no existe)
  motivo                 text,
  devuelto_en            timestamptz,
  devuelto_por           text,
  id_destinatario        uuid,         -- a quien se devolvio; nulo en indicadores y sin seguimiento
  destinatario           text,
  fecha_limite           date,         -- ultimo dia para decidir (10 dias habiles); nulo en indicadores y sin seguimiento
  dias_habiles_restantes int,
  estado                 text,         -- pendiente | retomada | atendida | descartada | vencida (calculado al vuelo) | sin_seguimiento | sin_plazo
  estado_guardado        text,
  decidido_en            timestamptz,
  decidido_por           text
)
language plpgsql stable security definer set search_path = core, public as $$
declare v_tipo text := nullif(btrim(coalesce(p_tipo, '')), ''); v_hoy date := core.hoy_mx();
begin
  perform core.exigir_rol(array['auditor'], 'consultar el reporte de devoluciones (reporte del Auditor)');
  if v_tipo is not null and v_tipo not in ('capa','instrumento','indicador','medicion') then
    raise exception 'El tipo % no es valido para el reporte de devoluciones: use capa, instrumento, indicador o medicion.', v_tipo using errcode = '22023';
  end if;
  if p_desde is not null and p_hasta is not null and p_desde > p_hasta then
    raise exception 'La fecha inicial (%) es posterior a la final (%).', p_desde, p_hasta using errcode = '22023';
  end if;
  return query
    select d.id, d.objeto_tipo, d.objeto_id,
           case d.objeto_tipo when 'capa' then (select c.titulo from core.capa c where c.id = d.objeto_id)
                              when 'instrumento' then (select i.nombre from core.instrumento_origen i where i.id = d.objeto_id)
                              when 'medicion' then core.etiqueta_medicion(d.objeto_id)
                              else (select x.nombre from core.indicador x where x.id = d.objeto_id) end,
           d.comentario, d.fecha, pr.nombre,
           s.id_destinatario, pd.nombre, s.fecha_limite,
           case when s.estado in ('pendiente','retomada') and s.fecha_limite >= v_hoy then core.dias_habiles_entre(v_hoy, s.fecha_limite) end,
           case when s.id_dictamen is null then (case d.objeto_tipo when 'indicador' then 'sin_plazo' else 'sin_seguimiento' end)
                when s.estado in ('pendiente','retomada') and s.fecha_limite < v_hoy then 'vencida'
                else s.estado end,
           s.estado, s.decidido_en, pc.nombre
      from core.dictamen d
      left join core.rechazo_seguimiento s on s.id_dictamen = d.id and d.objeto_tipo in ('capa','instrumento','medicion')
      left join core.perfil pr on pr.id_usuario = d.id_usuario
      left join core.perfil pd on pd.id_usuario = s.id_destinatario
      left join core.perfil pc on pc.id_usuario = s.decidido_por
     where d.decision = 'rechazar'
       and d.objeto_tipo in ('capa','instrumento','indicador','medicion')
       and (v_tipo is null or d.objeto_tipo = v_tipo)
       and (p_desde is null or (d.fecha at time zone 'America/Mexico_City')::date >= p_desde)
       and (p_hasta is null or (d.fecha at time zone 'America/Mexico_City')::date <= p_hasta)
     order by d.fecha desc, d.objeto_tipo, d.objeto_id, d.id;
end $$;

-- 8. Permisos ------------------------------------------------------------------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as firma from pg_proc p where p.pronamespace = 'api'::regnamespace
            and p.proname in ('fn_guardar_medicion','fn_enviar_medicion_revision','fn_dictaminar_medicion','fn_mediciones_devueltas',
                              'fn_registrar_evidencia','fn_ligar_evidencia','fn_pendientes_rechazo','fn_reabrir_rechazo','fn_reporte_devoluciones')
  loop
    execute format('revoke all on function %s from public, anon', f.firma);
    execute format('grant execute on function %s to authenticated', f.firma);
  end loop;
end $$;
revoke all on api.medicion_indicador from public, anon;
grant select on api.medicion_indicador to authenticated;
revoke all on api.medicion_publica from public, anon;
grant select on api.medicion_publica to authenticated;

comment on function api.fn_guardar_medicion(jsonb) is 'Bloque 3 (265): da de alta (borrador) o edita una medicion, con valor o con «motivo_sin_dato». Solo el Administrador y solo la suya, en borrador o rechazada; una rechazada editada sigue rechazada hasta reenviarla. Crea el periodo si no existe.';
comment on function api.fn_enviar_medicion_revision(uuid) is 'Bloque 3 (265): borrador o rechazada -> revision. Solo el Administrador que la capturo; exige evidencia vigente (R12). Cierra el seguimiento de la devolucion (atendida); si esta vencida o descartada, el Titular debe reabrirla.';
comment on function api.fn_dictaminar_medicion(uuid, text, text) is 'Bloque 3 (265): validar (revision -> vigente_admin), publicar (provisional, vigente_admin -> vigente_publico; fija la linea base si falta y hay valor) o rechazar (-> rechazado, comentario obligatorio; abre 10 dias habiles de plazo para quien capturo). SOLO el Titular; cuatro ojos; deja constancia en core.dictamen.';
comment on function api.fn_mediciones_devueltas() is 'Bloque 3 (265): mediciones en estado rechazado con el motivo del ultimo rechazo. Administrador, Titular y Auditor ven todas; el Capturista ya no las consulta.';
comment on function api.fn_registrar_evidencia(uuid, text, text, text, bigint) is 'Bloque 3 (265): registra o reemplaza la evidencia vigente de una medicion (solo el Administrador que la capturo, en borrador o rechazada). El archivo debe estar ya en el bucket evidencias. Un archivo ya registrado en otra medicion se liga con api.fn_ligar_evidencia.';
comment on function api.fn_ligar_evidencia(uuid, uuid[]) is 'Bloque 3 (265, D5): liga la evidencia vigente de una medicion del Administrador a otras mediciones suyas (borrador o rechazadas): mismo archivo, misma huella, sin tabla nueva. Todo o nada; hasta 200 por llamada.';
comment on function api.fn_pendientes_rechazo(boolean) is 'ER-4: lista de rechazos con plazo (capas, instrumentos y, desde la 265, mediciones). Quien envio ve los suyos; la administracion y el Auditor ven todos.';
comment on function api.fn_reabrir_rechazo(uuid) is 'ER-4: el Administrador reabre un rechazo vencido o descartado de una capa o un instrumento, con plazo nuevo de 10 dias habiles; el de una medicion solo lo reabre el Titular (265).';
comment on function api.fn_reporte_devoluciones(date, date, text) is 'Bloque 2 (R4): devoluciones de capas, instrumentos, indicadores y (desde la 265) mediciones, con motivo, destinatario, fecha limite, dias habiles restantes y estado calculado al vuelo. Solo lectura (STABLE; no llama a core.vencer_rechazos). Solo el Auditor.';

notify pgrst, 'reload schema';
commit;
