-- Bloque 3 · Paso 1 (23-dic-2026) -- Pruebas de la migracion 265: MEDICIONES (las captura y envia el Administrador; las valida, devuelve y publica el Titular),
-- plazo de 10 dias habiles para las devueltas, «sin dato con motivo», anexo unico (mismo archivo en varias mediciones) y R4 con mediciones. Contra la base REAL del ambiente.
--   A  estructura y DER (3 cambios aprobados + ajuste de lectura), sin tablas nuevas, permisos
--   B  quien puede llamar cada funcion (Administrador captura y envia; Titular dictamina; Capturista, Auditor, anon y cuentas sin perfil: 42501)
--   C  flujo completo: captura -> evidencia -> envio -> validar -> publicar (provisional) y cuatro ojos
--   D  «sin dato con motivo»: combinaciones validas e invalidas, no fija linea base, no sale en api.medicion_publica
--   E  devolucion y plazo de 10 dias habiles (calendario core.dia_inhabil), retomar / descartar / vencer, reenvio, reapertura solo del Titular
--   F  lectura: el Administrador ve SUS borradores (y la evidencia de ellos); nadie ve borradores ajenos
--   G  anexo unico: api.fn_ligar_evidencia y el mismo archivo en varias mediciones
--   H  api.fn_mediciones_devueltas y api.fn_pendientes_rechazo con mediciones
--   R  R4 (api.fn_reporte_devoluciones) con mediciones: solo lectura, solo Auditor, 15 columnas
--   T  el seguimiento de capas e instrumentos no cambia (incluida la regla de la 233: «propuesta_por»)
-- Independiente de la base: crea sus propias cuentas, su indicador (B3-I1) y sus mediciones; usa solo el catalogo fijo de municipios (13) y solo cuenta lo suyo.
-- Todo corre dentro de una transaccion que termina en ROLLBACK.
--
-- Uso:  psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f db/pruebas/bloque3_265_pruebas.sql      (o ./scripts/pruebas-bloque3.sh)
\set ON_ERROR_STOP on
\pset format aligned
\pset border 2
begin;

create temp table resultados (n serial, caso text, ok boolean, detalle text);

create function pg_temp.actua(u uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(u::text, ''), true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.yo(u uuid) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform pg_temp.actua(u);
  execute 'set local role authenticated';
end $$;
create function pg_temp.anonimo() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  execute 'set local role anon';
end $$;
create function pg_temp.sin_identidad() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
end $$;
create function pg_temp.intenta(q text) returns text language plpgsql as $$
begin execute q; return 'OK'; exception when others then return sqlstate || ': ' || sqlerrm; end $$;
create function pg_temp.val(q text) returns text language plpgsql as $$
declare v text; begin execute q into v; return v; exception when others then return 'ERR ' || sqlstate; end $$;
create function pg_temp.cuenta(q text) returns bigint language plpgsql as $$
declare n bigint; begin
  begin execute 'select count(*) from (' || q || ') x' into n; exception when others then return -1; end; return n; end $$;
create function pg_temp.reg(c text, ok boolean, d text) returns void language plpgsql as $$
begin
  insert into resultados(caso, ok, detalle) values (c, coalesce(ok, false), d);
end $$;
grant all on pg_temp.resultados to public;
grant all on sequence pg_temp.resultados_n_seq to public;

-- huella SHA-256 falsa pero valida (64 hex) a partir de una semilla
create function pg_temp.h(s text) returns text language sql as $$ select md5('b3' || s) || md5('b3x' || s) $$;
-- 10 dias habiles calculados AQUI, sin usar las funciones de la base (lunes a viernes que no esten en core.dia_inhabil; el dia de partida no cuenta)
create function pg_temp.habil10(d date) returns date language plpgsql as $$
declare k int := 0; f date := d;
begin
  while k < 10 loop
    f := f + 1;
    if extract(isodow from f) < 6 and not exists (select 1 from core.dia_inhabil x where x.fecha = f) then k := k + 1; end if;
  end loop;
  return f;
end $$;
-- sube (simula) el archivo al almacenamiento, como duenio
create function pg_temp.sube(m uuid, h text) returns void language plpgsql as $$
begin
  execute 'reset role';
  insert into storage.objects (bucket_id, name, metadata) values ('evidencias', m || '/' || h || '.pdf', '{"size": 1000}');
end $$;
create function pg_temp.huella_seguimiento() returns text language sql as $$
  select md5(coalesce(string_agg(to_jsonb(s)::text, '|' order by s.id_dictamen), '')) from core.rechazo_seguimiento s $$;

-- Lleva una medicion nueva del Administrador hasta «devuelta» por el Titular (por las funciones reales). Devuelve el id de la medicion.
create function pg_temp.devuelve(p_ad uuid, p_ti uuid, p_ind text, p_unidad text, p_anio int, p_valor numeric, p_semilla text, p_motivo text) returns uuid language plpgsql as $$
declare v_id uuid; j jsonb;
begin
  perform pg_temp.yo(p_ad);
  j := api.fn_guardar_medicion(jsonb_build_object('id_indicador', p_ind, 'id_unidad', p_unidad, 'tipo_periodo', 'anual', 'anio', p_anio, 'valor', p_valor));
  v_id := (j ->> 'id')::uuid;
  perform pg_temp.sube(v_id, pg_temp.h(p_semilla));
  perform pg_temp.yo(p_ad);
  j := api.fn_registrar_evidencia(v_id, 'Oficio', pg_temp.h(p_semilla), 'application/pdf', 1000);
  j := api.fn_enviar_medicion_revision(v_id);
  perform pg_temp.yo(p_ti);
  j := api.fn_dictaminar_medicion(v_id, 'rechazar', p_motivo);
  perform pg_temp.sin_identidad();
  return v_id;
end $$;

insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000b3a01', 'b3.adm@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b3a02', 'b3.adm2@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b3a03', 'b3.tit@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b3a04', 'b3.tit2@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b3a05', 'b3.cap@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b3a06', 'b3.aud@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b3a07', 'b3.sinperfil@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b3a08', 'b3.adm.baja@prueba.mx');
insert into core.perfil (id_usuario, nombre, rol, activo) values
 ('00000000-0000-0000-0000-0000000b3a01', 'B3 Administrador',   'administrador', true),
 ('00000000-0000-0000-0000-0000000b3a02', 'B3 Administrador 2', 'administrador', true),
 ('00000000-0000-0000-0000-0000000b3a03', 'B3 Titular',         'administrador_titular', true),
 ('00000000-0000-0000-0000-0000000b3a04', 'B3 Titular 2',       'administrador_titular', true),
 ('00000000-0000-0000-0000-0000000b3a05', 'B3 Capturista',      'capturista', true),
 ('00000000-0000-0000-0000-0000000b3a06', 'B3 Auditor',         'auditor', true),
 ('00000000-0000-0000-0000-0000000b3a08', 'B3 Administrador de baja', 'administrador', false);

do $$
declare
  ad uuid := '00000000-0000-0000-0000-0000000b3a01'; ae uuid := '00000000-0000-0000-0000-0000000b3a02';
  ti uuid := '00000000-0000-0000-0000-0000000b3a03'; tj uuid := '00000000-0000-0000-0000-0000000b3a04';
  ca uuid := '00000000-0000-0000-0000-0000000b3a05'; au uuid := '00000000-0000-0000-0000-0000000b3a06';
  sp uuid := '00000000-0000-0000-0000-0000000b3a07'; ab uuid := '00000000-0000-0000-0000-0000000b3a08';
  hoy date := core.hoy_mx();
  u text[]; ind text := 'B3-I1';
  r text; j jsonb; n bigint; t text;
  m1 uuid; m2 uuid; m3 uuid; m4 uuid; m5 uuid; m6 uuid; m7 uuid; m8 uuid; m9 uuid; m10 uuid; mt uuid; ml uuid;
  dic uuid; dic2 uuid; fl date; fl2 date; hs1 text; hs2 text; nb1 bigint; nb2 bigint; v_f date; v_row record; cols text;
  ids uuid[]; k int;
begin
  select array_agg(id order by id) into u from (select id from core.unidad_territorial where nivel = 'municipio' order by id limit 8) y;

  ---------------------------------------------------------------- A: ESTRUCTURA, DER Y PERMISOS
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('A01 D4: el CHECK de core.rechazo_seguimiento.objeto_tipo admite capa, instrumento y medicion',
    (select count(*) from pg_constraint where conrelid = 'core.rechazo_seguimiento'::regclass and contype = 'c'
        and pg_get_constraintdef(oid) like '%objeto_tipo%' and pg_get_constraintdef(oid) like '%capa%'
        and pg_get_constraintdef(oid) like '%instrumento%' and pg_get_constraintdef(oid) like '%medicion%') = 1
    and (select count(*) from pg_constraint where conrelid = 'core.rechazo_seguimiento'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%objeto_tipo%') = 1, '');
  perform pg_temp.reg('A02 D6: core.medicion_indicador.motivo_sin_dato existe (text, admite nulo)',
    exists (select 1 from information_schema.columns where table_schema = 'core' and table_name = 'medicion_indicador'
               and column_name = 'motivo_sin_dato' and data_type = 'text' and is_nullable = 'YES'), '');
  perform pg_temp.reg('A03 D6: medicion_con_valor admite el motivo y existen medicion_sin_dato_excluyente y medicion_motivo_no_vacio',
    (select pg_get_constraintdef(oid) like '%motivo_sin_dato%' from pg_constraint where conrelid = 'core.medicion_indicador'::regclass and conname = 'medicion_con_valor')
    and exists (select 1 from pg_constraint where conrelid = 'core.medicion_indicador'::regclass and conname = 'medicion_sin_dato_excluyente')
    and exists (select 1 from pg_constraint where conrelid = 'core.medicion_indicador'::regclass and conname = 'medicion_motivo_no_vacio'), '');
  perform pg_temp.reg('A04 D5: UNIQUE(id_medicion, hash_archivo) existe y ya no hay UNIQUE solo sobre hash_archivo',
    exists (select 1 from pg_constraint where conrelid = 'core.evidencia_medicion'::regclass and contype = 'u'
              and (select array_agg(a.attname::text order by a.attname::text) from pg_attribute a where a.attrelid = conrelid and a.attnum = any (conkey)) = array['hash_archivo','id_medicion'])
    and not exists (select 1 from pg_constraint where conrelid = 'core.evidencia_medicion'::regclass and contype = 'u'
              and (select array_agg(a.attname::text order by a.attname::text) from pg_attribute a where a.attrelid = conrelid and a.attnum = any (conkey)) = array['hash_archivo']), '');
  perform pg_temp.reg('A05 sigue la regla «una evidencia VIGENTE por medicion» (indice unico parcial de la 226)',
    exists (select 1 from pg_indexes where schemaname = 'core' and tablename = 'evidencia_medicion' and indexdef ilike '%unique%' and indexdef ilike '%(id_medicion)%' and indexdef ilike '%where%vigente%'), '');
  select string_agg(table_name || '=' || c, ' ' order by table_name) into cols from (
    select table_name, count(*) c from information_schema.columns where table_schema = 'core'
       and table_name in ('medicion_indicador','evidencia_medicion','rechazo_seguimiento','dictamen') group by 1) x;
  perform pg_temp.reg('A06 DER: solo medicion_indicador gana UNA columna (15); evidencia_medicion 8, rechazo_seguimiento 9 y dictamen 9 no cambian',
    cols = 'dictamen=9 evidencia_medicion=8 medicion_indicador=15 rechazo_seguimiento=9', cols);
  perform pg_temp.reg('A07 sin tablas nuevas de anexos: no hay ninguna tabla de core o api con «anexo» en el nombre',
    not exists (select 1 from information_schema.tables where table_schema in ('core','api') and table_type = 'BASE TABLE' and table_name ilike '%anexo%'), '');
  perform pg_temp.reg('A08 existe api.fn_ligar_evidencia(uuid, uuid[]) y las ayudas core.nombre_unidad y core.etiqueta_medicion',
    to_regprocedure('api.fn_ligar_evidencia(uuid,uuid[])') is not null and to_regprocedure('core.nombre_unidad(text)') is not null
    and to_regprocedure('core.etiqueta_medicion(text)') is not null, '');
  perform pg_temp.reg('A09 las funciones del Bloque 3 son SECURITY DEFINER con search_path fijo (core, public)',
    (select count(*) from pg_proc p where p.oid = any (array[
        'api.fn_guardar_medicion(jsonb)'::regprocedure, 'api.fn_enviar_medicion_revision(uuid)'::regprocedure,
        'api.fn_dictaminar_medicion(uuid,text,text)'::regprocedure, 'api.fn_mediciones_devueltas()'::regprocedure,
        'api.fn_registrar_evidencia(uuid,text,text,text,bigint)'::regprocedure, 'api.fn_ligar_evidencia(uuid,uuid[])'::regprocedure,
        'api.fn_pendientes_rechazo(boolean)'::regprocedure, 'api.fn_reabrir_rechazo(uuid)'::regprocedure,
        'api.fn_reporte_devoluciones(date,date,text)'::regprocedure])
        and p.prosecdef and p.proconfig @> array['search_path=core, public']) = 9, '');
  perform pg_temp.reg('A10 permisos: authenticated ejecuta las 9 funciones; anon y public ninguna',
    (select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute') and not has_function_privilege('public', f, 'execute'))
       from unnest(array['api.fn_guardar_medicion(jsonb)','api.fn_enviar_medicion_revision(uuid)','api.fn_dictaminar_medicion(uuid,text,text)',
                         'api.fn_mediciones_devueltas()','api.fn_registrar_evidencia(uuid,text,text,text,bigint)','api.fn_ligar_evidencia(uuid,uuid[])',
                         'api.fn_pendientes_rechazo(boolean)','api.fn_reabrir_rechazo(uuid)','api.fn_reporte_devoluciones(date,date,text)']) f), '');
  perform pg_temp.reg('A11 las ayudas internas no se exponen: core.etiqueta_medicion y core.nombre_unidad sin permiso para anon ni authenticated',
    not has_function_privilege('authenticated', 'core.etiqueta_medicion(text)', 'execute') and not has_function_privilege('anon', 'core.etiqueta_medicion(text)', 'execute')
    and not has_function_privilege('authenticated', 'core.nombre_unidad(text)', 'execute') and not has_function_privilege('anon', 'core.nombre_unidad(text)', 'execute'), '');
  perform pg_temp.reg('A12 api.medicion_indicador trae motivo_sin_dato como ULTIMA columna; api.medicion_publica no la trae y conserva sus 9 columnas',
    (select column_name from information_schema.columns where table_schema = 'api' and table_name = 'medicion_indicador' order by ordinal_position desc limit 1) = 'motivo_sin_dato'
    and (select count(*) from information_schema.columns where table_schema = 'api' and table_name = 'medicion_publica') = 9
    and not exists (select 1 from information_schema.columns where table_schema = 'api' and table_name = 'medicion_publica' and column_name = 'motivo_sin_dato'), '');
  perform pg_temp.reg('A13 las dos vistas siguen en security_invoker y anon sigue sin leerlas (261)',
    (select count(*) from pg_class c where c.oid in ('api.medicion_indicador'::regclass, 'api.medicion_publica'::regclass) and c.reloptions @> array['security_invoker=true']) = 2
    and not has_table_privilege('anon', 'api.medicion_publica', 'select') and not has_table_privilege('anon', 'api.medicion_indicador', 'select'), '');
  perform pg_temp.reg('A14 la politica medicion_select de lectura incluye el caso «administrador ve sus borradores» y sigue habiendo una sola politica de select en la tabla',
    (select pg_get_expr(polqual, polrelid) like '%administrador%usuario_captura%' from pg_policy where polrelid = 'core.medicion_indicador'::regclass and polname = 'medicion_select')
    and (select count(*) from pg_policy where polrelid = 'core.medicion_indicador'::regclass) = 1, '');
  perform pg_temp.reg('A15 Los controladores y el calendario no se tocan: api.fn_decidir_rechazo conserva su firma y core.dia_inhabil sus 3 columnas',
    to_regprocedure('api.fn_decidir_rechazo(uuid,text)') is not null
    and (select count(*) from information_schema.columns where table_schema = 'core' and table_name = 'dia_inhabil') = 3, '');

  ---------------------------------------------------------------- fixtures: un indicador propio (por las funciones reales de la 263) y sus mediciones
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_guardar_indicador(%L)$q$, (
          select jsonb_build_object('id_eje', id_eje, 'id_sector', id_sector, 'id_fuente', id_fuente, 'nivel_mir', 'Propósito', 'tendencia', 'Ascendente',
                    'valor_meta', 10, 'unidad_medida', 'unidades', 'base_medicion', 'Base de prueba', 'frecuencia_medicion', 'anual', 'tipo_meta', 'absoluta',
                    'id', ind, 'nombre', 'B3 indicador')::text from core.indicador order by id limit 1)));
  perform pg_temp.reg('F00 el Administrador da de alta el indicador de prueba B3-I1 con la funcion real', r = 'OK', r);
  perform pg_temp.sin_identidad();
  update core.indicador set estatus_aprobado = true where id = ind;   -- la aprobacion del indicador no es parte de esta prueba

  ---------------------------------------------------------------- B: QUIEN PUEDE LLAMAR CADA FUNCION
  -- captura
  perform pg_temp.yo(ad);
  j := api.fn_guardar_medicion(jsonb_build_object('id_indicador', ind, 'id_unidad', u[1], 'tipo_periodo', 'anual', 'anio', 2051, 'valor', 10));
  m1 := (j ->> 'id')::uuid;
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('B01 El Administrador captura una medicion: queda en borrador, a su nombre y con el valor',
    (select estado = 'borrador' and usuario_captura = ad and valor = 10 and motivo_sin_dato is null from core.medicion_indicador where id = m1), '');
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2052,'valor',1))$q$, ind, u[2]));
  perform pg_temp.reg('B02 El Titular no captura mediciones (42501)', r like '42501%', r);
  perform pg_temp.yo(ca);
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2052,'valor',1))$q$, ind, u[2]));
  perform pg_temp.reg('B03 El Capturista ya no captura mediciones (42501)', r like '42501%', r);
  perform pg_temp.yo(au);
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2052,'valor',1))$q$, ind, u[2]));
  perform pg_temp.reg('B04 El Auditor no captura (42501)', r like '42501%', r);
  perform pg_temp.anonimo();
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2052,'valor',1))$q$, ind, u[2]));
  perform pg_temp.reg('B05 El ciudadano (anon) no captura (42501)', r like '42501%', r);
  perform pg_temp.yo(sp);
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2052,'valor',1))$q$, ind, u[2]));
  perform pg_temp.reg('B06 Una cuenta sin perfil no captura (42501)', r like '42501%', r);
  perform pg_temp.yo(ab);
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2052,'valor',1))$q$, ind, u[2]));
  perform pg_temp.reg('B07 Un Administrador dado de baja no captura (42501)', r like '42501%', r);
  perform pg_temp.yo(ae);
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id',%L,'id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2051,'valor',77))$q$, m1, ind, u[1]));
  perform pg_temp.reg('B08 Otro Administrador no edita la medicion ajena (42501)', r like '42501%', r);
  perform pg_temp.yo(ad);
  j := api.fn_guardar_medicion(jsonb_build_object('id', m1, 'id_indicador', ind, 'id_unidad', u[1], 'tipo_periodo', 'anual', 'anio', 2051, 'valor', 12, 'desagregaciones', jsonb_build_object('mujeres', 5)));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('B09 El autor edita su borrador: cambia el valor y las desagregaciones y sigue en borrador',
    (select valor = 12 and estado = 'borrador' and desagregaciones ->> 'mujeres' = '5' from core.medicion_indicador where id = m1), '');
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2052,'valor',1,'estado','vigente_publico'))$q$, ind, u[2]));
  perform pg_temp.reg('B10 Mandar un campo que no existe (estado) se rechaza en lugar de ignorarse (22023)', r like '22023%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2051,'valor',99))$q$, ind, u[1]));
  perform pg_temp.reg('B11 Otra medicion del mismo indicador, unidad y periodo no pasa (23505)', r like '23505%', r);

  -- envio, evidencia, ligado y dictamen: el rol se revisa ANTES que los datos (con un id inventado igual contestan 42501 a quien no corresponde)
  m2 := gen_random_uuid();
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_enviar_medicion_revision(%L)$q$, m2));
  perform pg_temp.reg('B12 El Titular no envia mediciones a revision (42501)', r like '42501%', r);
  perform pg_temp.yo(ca);
  r := pg_temp.intenta(format($q$select api.fn_enviar_medicion_revision(%L)$q$, m2));
  perform pg_temp.reg('B13 El Capturista no envia mediciones (42501)', r like '42501%', r);
  perform pg_temp.yo(au);
  r := pg_temp.intenta(format($q$select api.fn_enviar_medicion_revision(%L)$q$, m2));
  perform pg_temp.reg('B14 El Auditor no envia (42501)', r like '42501%', r);
  perform pg_temp.anonimo();
  r := pg_temp.intenta(format($q$select api.fn_enviar_medicion_revision(%L)$q$, m2));
  perform pg_temp.reg('B15 anon no envia (42501)', r like '42501%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_registrar_evidencia(%L,'Oficio',%L,'application/pdf',1000)$q$, m2, pg_temp.h('b16')));
  perform pg_temp.reg('B16 El Titular no registra evidencias de mediciones (42501)', r like '42501%', r);
  perform pg_temp.yo(ca);
  r := pg_temp.intenta(format($q$select api.fn_registrar_evidencia(%L,'Oficio',%L,'application/pdf',1000)$q$, m2, pg_temp.h('b17')));
  perform pg_temp.reg('B17 El Capturista ya no registra evidencias de mediciones (42501)', r like '42501%', r);
  perform pg_temp.anonimo();
  r := pg_temp.intenta(format($q$select api.fn_registrar_evidencia(%L,'Oficio',%L,'application/pdf',1000)$q$, m2, pg_temp.h('b18')));
  perform pg_temp.reg('B18 anon no registra evidencias (42501)', r like '42501%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, array[%L]::uuid[])$q$, m1, m2));
  perform pg_temp.reg('B19 El Titular no liga evidencias (42501)', r like '42501%', r);
  perform pg_temp.yo(ca);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, array[%L]::uuid[])$q$, m1, m2));
  perform pg_temp.reg('B20 El Capturista no liga evidencias (42501)', r like '42501%', r);
  perform pg_temp.anonimo();
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, array[%L]::uuid[])$q$, m1, m2));
  perform pg_temp.reg('B21 anon no liga evidencias (42501)', r like '42501%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_dictaminar_medicion(%L,'validar')$q$, m2));
  perform pg_temp.reg('B22 El Administrador ya no dictamina mediciones (42501)', r like '42501%', r);
  perform pg_temp.yo(ca);
  r := pg_temp.intenta(format($q$select api.fn_dictaminar_medicion(%L,'validar')$q$, m2));
  perform pg_temp.reg('B23 El Capturista no dictamina (42501)', r like '42501%', r);
  perform pg_temp.yo(au);
  r := pg_temp.intenta(format($q$select api.fn_dictaminar_medicion(%L,'validar')$q$, m2));
  perform pg_temp.reg('B24 El Auditor no dictamina (42501)', r like '42501%', r);
  perform pg_temp.anonimo();
  r := pg_temp.intenta(format($q$select api.fn_dictaminar_medicion(%L,'validar')$q$, m2));
  perform pg_temp.reg('B25 anon no dictamina (42501)', r like '42501%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_dictaminar_medicion(%L,'validar')$q$, m2));
  perform pg_temp.reg('B26 El Titular dictamina: con una medicion que no existe llega hasta P0002 (el rol pasa)', r like 'P0002%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_dictaminar_medicion(%L,'aprobar')$q$, m1));
  perform pg_temp.reg('B27 Una decision que no existe se rechaza (22023)', r like '22023%', r);
  perform pg_temp.yo(ca);
  r := pg_temp.intenta($q$select count(*) from api.fn_mediciones_devueltas()$q$);
  perform pg_temp.reg('B28 El Capturista ya no consulta las mediciones devueltas (42501)', r like '42501%', r);
  perform pg_temp.anonimo();
  r := pg_temp.intenta($q$select count(*) from api.fn_mediciones_devueltas()$q$);
  perform pg_temp.reg('B29 anon no consulta mediciones devueltas (42501)', r like '42501%', r);
  perform pg_temp.yo(ad);
  perform pg_temp.reg('B30 El Administrador, el Titular y el Auditor si consultan las mediciones devueltas',
    pg_temp.intenta($q$select count(*) from api.fn_mediciones_devueltas()$q$) = 'OK', '');
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select count(*) from api.fn_mediciones_devueltas()$q$);
  perform pg_temp.yo(au);
  perform pg_temp.reg('B31 ... (Titular y Auditor tambien)', r = 'OK' and pg_temp.intenta($q$select count(*) from api.fn_mediciones_devueltas()$q$) = 'OK', r);

  ---------------------------------------------------------------- C: FLUJO COMPLETO Y CUATRO OJOS
  -- m1 (borrador, 12). Sin evidencia no se envia
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_enviar_medicion_revision(%L)$q$, m1));
  perform pg_temp.reg('C01 Sin evidencia vigente no se envia (23514)', r like '23514%', r);
  perform pg_temp.sube(m1, pg_temp.h('m1'));
  perform pg_temp.yo(ad);
  j := api.fn_registrar_evidencia(m1, 'Oficio', pg_temp.h('m1'), 'application/pdf', 1000);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('C02 El Administrador registra su evidencia: queda vigente, a su nombre',
    (select count(*) from core.evidencia_medicion where id_medicion = m1 and vigente and hash_archivo = pg_temp.h('m1') and id_usuario = ad) = 1, '');
  perform pg_temp.yo(ae);
  r := pg_temp.intenta(format($q$select api.fn_enviar_medicion_revision(%L)$q$, m1));
  perform pg_temp.reg('C03 Otro Administrador no envia la medicion ajena (42501)', r like '42501%', r);
  perform pg_temp.yo(ae);
  r := pg_temp.intenta(format($q$select api.fn_registrar_evidencia(%L,'Oficio',%L,'application/pdf',1000)$q$, m1, pg_temp.h('c04')));
  perform pg_temp.reg('C04 Otro Administrador no registra evidencia en la medicion ajena (42501)', r like '42501%', r);
  perform pg_temp.yo(ad);
  j := api.fn_enviar_medicion_revision(m1);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('C05 El autor envia: queda en revision y sin firma de validacion',
    (select estado = 'revision' and usuario_validacion is null and fecha_validacion is null from core.medicion_indicador where id = m1), '');
  perform pg_temp.reg('C06 El envio queda en la bitacora a nombre del Administrador (borrador -> revision)',
    (select count(*) from core.bitacora_cambio where tabla_afectada = 'medicion_indicador' and id_registro = m1::text and accion = 'CAMBIO_ESTADO'
        and id_usuario = ad and datos_previos ->> 'estado' = 'borrador' and datos_nuevos ->> 'estado' = 'revision') = 1, '');
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_enviar_medicion_revision(%L)$q$, m1));
  perform pg_temp.reg('C07 Una medicion en revision no se reenvia (55000)', r like '55000%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id',%L,'id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2051,'valor',13))$q$, m1, ind, u[1]));
  perform pg_temp.reg('C08 Una medicion en revision ya no se edita (55000)', r like '55000%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_registrar_evidencia(%L,'Oficio',%L,'application/pdf',1000)$q$, m1, pg_temp.h('c09')));
  perform pg_temp.reg('C09 En revision tampoco se cambia la evidencia (55000)', r like '55000%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_dictaminar_medicion(%L,'publicar')$q$, m1));
  perform pg_temp.reg('C10 No se publica desde revision: primero se valida (55000)', r like '55000%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_dictaminar_medicion(%L,'rechazar','   ')$q$, m1));
  perform pg_temp.reg('C11 Devolver sin motivo no pasa (23514)', r like '23514%', r);
  perform pg_temp.yo(ti);
  j := api.fn_dictaminar_medicion(m1, 'validar', 'Cumple con la evidencia.');
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('C12 El Titular valida: vigente_admin, firmada por el Titular y con fecha',
    (select estado = 'vigente_admin' and usuario_validacion = ti and fecha_validacion is not null from core.medicion_indicador where id = m1), '');
  perform pg_temp.reg('C13 La validacion deja su dictamen (quien, de que estado a cual, comentario)',
    (select count(*) from core.dictamen where objeto_tipo = 'medicion' and objeto_id = m1::text and decision = 'validar'
        and estado_previo = 'revision' and estado_nuevo = 'vigente_admin' and id_usuario = ti and comentario = 'Cumple con la evidencia.') = 1, '');
  perform pg_temp.reg('C14 Validar no abre plazo de seguimiento (solo las devoluciones lo abren)',
    (select count(*) from core.rechazo_seguimiento where objeto_tipo = 'medicion' and objeto_id = m1::text) = 0, '');
  perform pg_temp.yo(tj);
  r := pg_temp.intenta(format($q$select api.fn_dictaminar_medicion(%L,'validar')$q$, m1));
  perform pg_temp.reg('C15 Ya validada no se valida otra vez (55000)', r like '55000%', r);
  perform pg_temp.sin_identidad();
  select linea_base::text into t from core.indicador where id = ind;
  perform pg_temp.reg('C16 Antes de publicar el indicador no tiene linea base', t is null, coalesce(t, 'nula'));
  perform pg_temp.yo(tj);
  j := api.fn_dictaminar_medicion(m1, 'publicar');
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('C17 El Titular publica (provisional): vigente_publico',
    (select estado = 'vigente_publico' from core.medicion_indicador where id = m1), '');
  perform pg_temp.reg('C18 La primera medicion publicada con valor fija la linea base del indicador (12, anio 2051)',
    (select linea_base = 12 and anio_linea_base = 2051 from core.indicador where id = ind), '');
  perform pg_temp.yo(au);
  perform pg_temp.reg('C19 La medicion publicada se lee en api.medicion_publica (el Auditor ve una fila)', pg_temp.cuenta(format('select 1 from api.medicion_publica where id = %L', m1)) = 1, '');
  perform pg_temp.anonimo();
  perform pg_temp.reg('C20 ... y anon no la lee (261: el semaforo esta cerrado al ciudadano)', pg_temp.cuenta(format('select 1 from api.medicion_publica where id = %L', m1)) = -1, '');

  -- cuatro ojos: una medicion cuyo autor es un Titular (dato anterior a la 265) no la dictamina ese mismo Titular
  perform pg_temp.sin_identidad();
  perform pg_temp.yo(ad);
  j := api.fn_guardar_medicion(jsonb_build_object('id_indicador', ind, 'id_unidad', u[3], 'tipo_periodo', 'anual', 'anio', 2053, 'valor', 3));
  m3 := (j ->> 'id')::uuid;
  perform pg_temp.sin_identidad();
  update core.medicion_indicador set usuario_captura = ti, estado = 'revision' where id = m3;   -- dato heredado: lo capturo el Titular
  perform pg_temp.sube(m3, pg_temp.h('m3'));
  insert into core.evidencia_medicion (id_medicion, id_usuario, url_archivo, tipo_documento, hash_archivo)
    values (m3, ti, 'evidencias/' || m3 || '/' || pg_temp.h('m3') || '.pdf', 'Oficio', pg_temp.h('m3'));
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_dictaminar_medicion(%L,'validar')$q$, m3));
  perform pg_temp.reg('C21 Cuatro ojos: quien capturo la medicion no la dictamina, aunque sea Titular (42501)', r like '42501%', r);
  perform pg_temp.yo(tj);
  j := api.fn_dictaminar_medicion(m3, 'validar');
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('C22 ... pero el otro Titular si puede',
    (select estado = 'vigente_admin' and usuario_validacion = tj from core.medicion_indicador where id = m3), '');
  perform pg_temp.reg('C23 La restriccion medicion_cuatro_ojos respalda la regla en la tabla (el validador no puede ser el capturista)',
    pg_temp.intenta(format($q$update core.medicion_indicador set usuario_validacion = usuario_captura where id = %L$q$, m3)) like '23514%', '');

  -- R12: sin evidencia vigente no se valida
  perform pg_temp.yo(ad);
  j := api.fn_guardar_medicion(jsonb_build_object('id_indicador', ind, 'id_unidad', u[4], 'tipo_periodo', 'anual', 'anio', 2051, 'valor', 4));
  m4 := (j ->> 'id')::uuid;
  perform pg_temp.sin_identidad();
  update core.medicion_indicador set estado = 'revision' where id = m4;
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_dictaminar_medicion(%L,'validar')$q$, m4));
  perform pg_temp.reg('C24 R12: sin evidencia vigente no se valida (23514)', r like '23514%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_dictaminar_medicion(%L,'validar')$q$, gen_random_uuid()));
  perform pg_temp.reg('C25 Dictaminar una medicion que no existe (P0002)', r like 'P0002%', r);

  ---------------------------------------------------------------- D: «SIN DATO CON MOTIVO»
  perform pg_temp.yo(ad);
  j := api.fn_guardar_medicion(jsonb_build_object('id_indicador', ind, 'id_unidad', u[5], 'tipo_periodo', 'anual', 'anio', 2051, 'motivo_sin_dato', '  El municipio no levanto la encuesta.  '));
  m5 := (j ->> 'id')::uuid;
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('D01 Solo con motivo se captura una medicion «sin dato»: valor y valor_texto nulos, motivo sin espacios sobrantes',
    (select valor is null and valor_texto is null and motivo_sin_dato = 'El municipio no levanto la encuesta.' and estado = 'borrador' from core.medicion_indicador where id = m5), '');
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2051,'valor',5,'motivo_sin_dato','x'))$q$, ind, u[6]));
  perform pg_temp.reg('D02 Motivo junto con valor numerico no pasa (23514)', r like '23514%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2051,'valor_texto','Cumplida','motivo_sin_dato','x'))$q$, ind, u[6]));
  perform pg_temp.reg('D03 Motivo junto con valor cualitativo no pasa (23514)', r like '23514%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2051))$q$, ind, u[6]));
  perform pg_temp.reg('D04 Sin valor, sin valor cualitativo y sin motivo no pasa (23514)', r like '23514%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_guardar_medicion(jsonb_build_object('id_indicador',%L,'id_unidad',%L,'tipo_periodo','anual','anio',2051,'motivo_sin_dato',E' \t\r\n '))$q$, ind, u[6]));
  perform pg_temp.reg('D05 Un motivo en blanco (espacios, tabuladores, saltos) cuenta como vacio (23514)', r like '23514%', r);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('D06 Las restricciones de la tabla tambien lo impiden por debajo de la funcion (motivo + valor, y motivo en blanco)',
    pg_temp.intenta(format($q$update core.medicion_indicador set valor = 1 where id = %L$q$, m5)) like '23514%'
    and pg_temp.intenta(format($q$update core.medicion_indicador set motivo_sin_dato = E' \t\n' where id = %L$q$, m5)) like '23514%', '');
  perform pg_temp.reg('D07 Sin dato no mezcla: no se puede dejar una fila sin valor, sin texto y sin motivo en la tabla (medicion_con_valor)',
    pg_temp.intenta(format($q$update core.medicion_indicador set motivo_sin_dato = null where id = %L$q$, m5)) like '23514%', '');
  perform pg_temp.yo(ad);
  j := api.fn_guardar_medicion(jsonb_build_object('id', m5, 'id_indicador', ind, 'id_unidad', u[5], 'tipo_periodo', 'anual', 'anio', 2051, 'valor', 8));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('D08 Editar de «sin dato» a un valor: el motivo se limpia (valor 8, motivo nulo)',
    (select valor = 8 and motivo_sin_dato is null from core.medicion_indicador where id = m5), '');
  perform pg_temp.yo(ad);
  j := api.fn_guardar_medicion(jsonb_build_object('id', m5, 'id_indicador', ind, 'id_unidad', u[5], 'tipo_periodo', 'anual', 'anio', 2051, 'motivo_sin_dato', 'Sin levantamiento este anio.'));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('D09 ... y de un valor a «sin dato»: el valor se limpia (valor nulo, motivo escrito)',
    (select valor is null and valor_texto is null and motivo_sin_dato = 'Sin levantamiento este anio.' from core.medicion_indicador where id = m5), '');

  -- recorre el flujo y NO fija linea base ni sale en lo publico
  perform pg_temp.sin_identidad();
  update core.indicador set linea_base = null, anio_linea_base = null where id = ind;
  perform pg_temp.sube(m5, pg_temp.h('m5'));
  perform pg_temp.yo(ad);
  j := api.fn_registrar_evidencia(m5, 'Oficio', pg_temp.h('m5'), 'application/pdf', 1000);
  j := api.fn_enviar_medicion_revision(m5);
  perform pg_temp.yo(ti);
  j := api.fn_dictaminar_medicion(m5, 'validar', 'La ausencia esta justificada.');
  j := api.fn_dictaminar_medicion(m5, 'publicar');
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('D10 Una medicion «sin dato» recorre el mismo flujo (evidencia, envio, validacion, publicacion) y llega a vigente_publico',
    (select estado = 'vigente_publico' and valor is null from core.medicion_indicador where id = m5), '');
  perform pg_temp.reg('D11 Publicarla NUNCA fija la linea base del indicador',
    (select linea_base is null and anio_linea_base is null from core.indicador where id = ind), '');
  perform pg_temp.yo(au);
  perform pg_temp.reg('D12 No aparece en api.medicion_publica (ni el semaforo ni los conteos con valor la ven)',
    pg_temp.cuenta(format('select 1 from api.medicion_publica where id = %L', m5)) = 0
    and pg_temp.cuenta(format('select 1 from api.medicion_publica where id = %L', m1)) = 1, '');
  perform pg_temp.reg('D13 Si se lee, con su motivo, en api.medicion_indicador (personal con permiso)',
    (select motivo_sin_dato from api.medicion_indicador where id = m5) = 'Sin levantamiento este anio.', '');

  ---------------------------------------------------------------- E: DEVOLUCION Y PLAZO DE 10 DIAS HABILES
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E00 La cuenta de plazos de la base coincide con la calculada aqui (10 dias habiles desde hoy, sin contar hoy)',
    core.plazo_rechazo_dias() = 10 and core.sumar_dias_habiles(hoy, 10) = pg_temp.habil10(hoy), core.sumar_dias_habiles(hoy, 10)::text || ' / ' || pg_temp.habil10(hoy)::text);
  m6 := pg_temp.devuelve(ad, ti, ind, u[1], 2052, 6, 'm6', 'El valor no coincide con el oficio adjunto.');
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E01 Devolver deja la medicion en `rechazado` (no en borrador), firmada por el Titular',
    (select estado = 'rechazado' and usuario_validacion = ti and fecha_validacion is not null from core.medicion_indicador where id = m6), '');
  select d.id into dic from core.dictamen d where d.objeto_tipo = 'medicion' and d.objeto_id = m6::text and d.decision = 'rechazar';
  perform pg_temp.reg('E02 La devolucion deja su dictamen con el motivo, de revision a rechazado',
    (select count(*) from core.dictamen where id = dic and estado_previo = 'revision' and estado_nuevo = 'rechazado' and id_usuario = ti and comentario like 'El valor no coincide%') = 1, '');
  perform pg_temp.reg('E03 D4: se abre un seguimiento para el Administrador que la capturo, en «pendiente»',
    (select count(*) from core.rechazo_seguimiento where id_dictamen = dic and objeto_tipo = 'medicion' and objeto_id = m6::text and id_destinatario = ad and estado = 'pendiente') = 1, '');
  select fecha_limite into fl from core.rechazo_seguimiento where id_dictamen = dic;
  perform pg_temp.reg('E04 D3: la fecha limite son 10 dias habiles desde hoy (calculados aqui con el calendario core.dia_inhabil)', fl = pg_temp.habil10(hoy), fl::text || ' / ' || pg_temp.habil10(hoy)::text);
  perform pg_temp.reg('E05 La fecha limite cae en dia habil (lunes a viernes y fuera del calendario) y hay entre 10 y 14 dias naturales por cada 10 habiles sin feriados: al menos 14 dias naturales',
    extract(isodow from fl) < 6 and not exists (select 1 from core.dia_inhabil where fecha = fl) and fl - hoy >= 14, fl::text);

  -- el calendario de dias inhabiles SI cuenta: se agrega el primer dia habil que viene y la siguiente devolucion se recorre un dia
  select min(d::date) into v_f from generate_series(hoy + 1, hoy + 10, interval '1 day') d
   where extract(isodow from d) < 6 and not exists (select 1 from core.dia_inhabil x where x.fecha = d::date);
  insert into core.dia_inhabil (fecha, descripcion) values (v_f, 'Dia de prueba B3');
  m7 := pg_temp.devuelve(ad, ti, ind, u[2], 2052, 7, 'm7', 'Falta la firma del oficio.');
  perform pg_temp.sin_identidad();
  select s.fecha_limite, s.id_dictamen into fl2, dic2 from core.rechazo_seguimiento s where s.objeto_tipo = 'medicion' and s.objeto_id = m7::text;
  perform pg_temp.reg('E06 Con un dia inhabil nuevo dentro de la ventana, la fecha limite de la siguiente devolucion se recorre (calculo propio igual al de la base)',
    fl2 = pg_temp.habil10(hoy) and fl2 > fl, fl2::text || ' > ' || fl::text);
  perform pg_temp.reg('E07 Las 10 jornadas no incluyen el dia inhabil de prueba ni el dia de la devolucion',
    core.dias_habiles_entre(hoy, fl2) = 10 and fl2 > v_f, core.dias_habiles_entre(hoy, fl2)::text);

  -- quien decide sobre su devolucion
  perform pg_temp.yo(ae);
  r := pg_temp.intenta(format($q$select api.fn_decidir_rechazo(%L,'retomar')$q$, dic));
  perform pg_temp.reg('E08 Otro Administrador no decide sobre la devolucion ajena (42501)', r like '42501%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_decidir_rechazo(%L,'retomar')$q$, dic));
  perform pg_temp.reg('E09 El Titular tampoco decide por el Administrador (42501)', r like '42501%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_decidir_rechazo(%L,'retomar')$q$, dic));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E10 El Administrador que capturo la retoma (retomada)', r = 'OK'
    and (select estado from core.rechazo_seguimiento where id_dictamen = dic) = 'retomada', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_decidir_rechazo(%L,'retomar')$q$, dic));
  perform pg_temp.reg('E11 Retomar dos veces no pasa (55000)', r like '55000%', r);
  -- corregir NO quita la devolucion
  perform pg_temp.yo(ad);
  j := api.fn_guardar_medicion(jsonb_build_object('id', m6, 'id_indicador', ind, 'id_unidad', u[1], 'tipo_periodo', 'anual', 'anio', 2052, 'valor', 66));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E12 Corregir el valor deja la medicion en `rechazado` y el seguimiento en «retomada» (solo reenviar lo cierra)',
    (select estado = 'rechazado' and valor = 66 from core.medicion_indicador where id = m6)
    and (select estado = 'retomada' from core.rechazo_seguimiento where id_dictamen = dic), '');
  perform pg_temp.yo(ad);
  j := api.fn_enviar_medicion_revision(m6);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E13 Reenviar: la medicion vuelve a revision SIN la firma del rechazo y el seguimiento pasa a «atendida»',
    (select estado = 'revision' and usuario_validacion is null and fecha_validacion is null from core.medicion_indicador where id = m6)
    and (select estado = 'atendida' and decidido_por = ad and decidido_en is not null from core.rechazo_seguimiento where id_dictamen = dic), '');
  perform pg_temp.reg('E14 El motivo y la firma de la devolucion se conservan en core.dictamen',
    (select count(*) from core.dictamen where id = dic and decision = 'rechazar' and comentario like 'El valor no coincide%' and id_usuario = ti) = 1, '');
  -- una segunda devolucion abre su propio plazo
  perform pg_temp.yo(ti);
  j := api.fn_dictaminar_medicion(m6, 'rechazar', 'Segunda devolucion: falta el sello.');
  perform pg_temp.sin_identidad();
  update core.dictamen set fecha = fecha + interval '1 minute'
   where objeto_tipo = 'medicion' and objeto_id = m6::text and decision = 'rechazar' and comentario like 'Segunda devolucion%';   -- en la vida real son transacciones distintas: aqui comparten now()
  perform pg_temp.reg('E15 Una segunda devolucion de la misma medicion abre su propio seguimiento (dos filas; la primera sigue «atendida», la nueva «pendiente»)',
    (select count(*) from core.rechazo_seguimiento where objeto_tipo = 'medicion' and objeto_id = m6::text) = 2
    and (select count(*) from core.rechazo_seguimiento where objeto_tipo = 'medicion' and objeto_id = m6::text and estado = 'atendida') = 1
    and (select count(*) from core.rechazo_seguimiento where objeto_tipo = 'medicion' and objeto_id = m6::text and estado = 'pendiente' and fecha_limite = pg_temp.habil10(hoy)) = 1, '');
  perform pg_temp.yo(tj);
  j := api.fn_dictaminar_medicion(m3, 'rechazar', 'Devolucion desde validada.');
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E16 Devolver desde «validada» (vigente_admin) tambien abre plazo: m3 (capturada por un Titular, dato heredado) abre el suyo para quien la capturo',
    (select estado = 'rechazado' from core.medicion_indicador where id = m3)
    and (select count(*) from core.rechazo_seguimiento where objeto_tipo = 'medicion' and objeto_id = m3::text and id_destinatario = ti and estado = 'pendiente') = 1, '');

  -- descartar
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_decidir_rechazo(%L,'descartar')$q$, dic2));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E17 El Administrador descarta la devolucion de m7: «descartada»', r = 'OK' and (select estado = 'descartada' from core.rechazo_seguimiento where id_dictamen = dic2), r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_enviar_medicion_revision(%L)$q$, m7));
  perform pg_temp.reg('E18 Descartada no se reenvia: pide al Titular que la reabra (55000)', r like '55000%' and r like '%reabra%', r);
  perform pg_temp.yo(ad);
  perform pg_temp.reg('E19 Descartada sale de la lista del Administrador (solo con «incluir cerrados»)',
    (select count(*) from api.fn_pendientes_rechazo(false) p where p.objeto_id = m7::text) = 0
    and (select count(*) from api.fn_pendientes_rechazo(true) p where p.objeto_id = m7::text and p.estado = 'descartada') = 1, '');
  -- reabrir: SOLO el Titular
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_reabrir_rechazo(%L)$q$, dic2));
  perform pg_temp.reg('E20 El Administrador (aunque sea el destinatario) NO reabre la devolucion de una medicion (42501)', r like '42501%', r);
  perform pg_temp.yo(ae);
  r := pg_temp.intenta(format($q$select api.fn_reabrir_rechazo(%L)$q$, dic2));
  perform pg_temp.reg('E21 Otro Administrador tampoco (42501)', r like '42501%', r);
  perform pg_temp.yo(au);
  r := pg_temp.intenta(format($q$select api.fn_reabrir_rechazo(%L)$q$, dic2));
  perform pg_temp.reg('E22 El Auditor no reabre (42501)', r like '42501%', r);
  perform pg_temp.anonimo();
  r := pg_temp.intenta(format($q$select api.fn_reabrir_rechazo(%L)$q$, dic2));
  perform pg_temp.reg('E23 anon no reabre (42501)', r like '42501%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_reabrir_rechazo(%L)$q$, dic2));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E24 El Titular reabre: «pendiente» con plazo nuevo de 10 dias habiles desde hoy',
    r = 'OK' and (select estado = 'pendiente' and fecha_limite = pg_temp.habil10(hoy) and decidido_por = ti from core.rechazo_seguimiento where id_dictamen = dic2), r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_reabrir_rechazo(%L)$q$, dic2));
  perform pg_temp.reg('E25 Reabrir una devolucion que ya esta abierta no pasa (55000)', r like '55000%', r);
  perform pg_temp.yo(ad);
  j := api.fn_enviar_medicion_revision(m7);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E26 Reabierta, el Administrador la reenvia: revision y seguimiento «atendida»',
    (select estado = 'revision' from core.medicion_indicador where id = m7) and (select estado = 'atendida' from core.rechazo_seguimiento where id_dictamen = dic2), '');
  -- las devoluciones de capas e instrumentos las sigue reabriendo el Administrador (no cambia): se prueba en la seccion T

  -- vencer
  m8 := pg_temp.devuelve(ad, ti, ind, u[3], 2052, 8, 'm8', 'Sin sello.');
  perform pg_temp.sin_identidad();
  select id into dic from core.dictamen where objeto_tipo = 'medicion' and objeto_id = m8::text and decision = 'rechazar';
  update core.rechazo_seguimiento set fecha_limite = hoy - 1 where id_dictamen = dic;
  perform pg_temp.reg('E27 Un plazo vencido se registra al consultar: antes de consultar sigue «pendiente»',
    (select estado = 'pendiente' from core.rechazo_seguimiento where id_dictamen = dic), '');
  perform pg_temp.yo(ad);
  perform pg_temp.reg('E28 Al consultar sus pendientes la devolucion vencida SALE de la lista del Administrador',
    (select count(*) from api.fn_pendientes_rechazo(false) p where p.objeto_id = m8::text) = 0, '');
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E29 ... y queda guardada como «vencida» (con el registro completo)',
    (select estado = 'vencida' and decidido_en is not null from core.rechazo_seguimiento where id_dictamen = dic), '');
  perform pg_temp.yo(ad);
  perform pg_temp.reg('E30 Con «incluir cerrados» se ve «vencida», sin dias restantes, con el titulo y el motivo',
    (select count(*) from api.fn_pendientes_rechazo(true) p where p.objeto_id = m8::text and p.estado = 'vencida' and p.dias_habiles_restantes is null
        and p.motivo = 'Sin sello.' and p.titulo like 'B3 indicador · %' and p.objeto_tipo = 'medicion') = 1, '');
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_enviar_medicion_revision(%L)$q$, m8));
  perform pg_temp.reg('E31 Vencida no se reenvia (55000, «vencida»)', r like '55000%' and r like '%vencida%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_decidir_rechazo(%L,'retomar')$q$, dic));
  perform pg_temp.reg('E32 Vencida tampoco se retoma (55000)', r like '55000%', r);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E33 La medicion vencida sigue en `rechazado` con su motivo (nada se borra)',
    (select estado = 'rechazado' from core.medicion_indicador where id = m8)
    and (select count(*) from core.dictamen where id = dic and comentario = 'Sin sello.') = 1, '');
  perform pg_temp.yo(ti);
  j := api.fn_reabrir_rechazo(dic);
  perform pg_temp.yo(ad);
  j := api.fn_enviar_medicion_revision(m8);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E34 El Titular la reabre y el Administrador la reenvia: revision y «atendida»',
    (select estado = 'revision' from core.medicion_indicador where id = m8) and (select estado = 'atendida' from core.rechazo_seguimiento where id_dictamen = dic), '');

  -- devolucion anterior a la 265 (sin seguimiento): se reenvia sin plazo
  m9 := pg_temp.devuelve(ad, ti, ind, u[4], 2052, 9, 'm9', 'Devolucion anterior a la 265.');
  perform pg_temp.sin_identidad();
  delete from core.rechazo_seguimiento where objeto_tipo = 'medicion' and objeto_id = m9::text;
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_enviar_medicion_revision(%L)$q$, m9));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E35 Una devolucion sin seguimiento (anterior a la 265) se reenvia sin plazo y no crea uno',
    r = 'OK' and (select estado = 'revision' from core.medicion_indicador where id = m9)
    and (select count(*) from core.rechazo_seguimiento where objeto_tipo = 'medicion' and objeto_id = m9::text) = 0, r);
  -- una medicion devuelta con el destinatario dado de baja o inexistente no rompe la devolucion
  perform pg_temp.reg('E36 Rechazar una medicion con id que no es uuid en core.dictamen no rompe el disparador (no hay a quien avisar: sin seguimiento)',
    pg_temp.intenta($q$insert into core.dictamen (objeto_tipo, objeto_id, decision, estado_previo, estado_nuevo, comentario, id_usuario)
                        values ('medicion', 'B3-NO-UUID', 'rechazar', 'revision', 'rechazado', 'x', '00000000-0000-0000-0000-0000000b3a03')$q$) = 'OK'
    and (select count(*) from core.rechazo_seguimiento where objeto_id = 'B3-NO-UUID') = 0, '');

  -- 10 dias: escribir al Titular una devolucion de varias mediciones
  perform pg_temp.reg('E37 El plazo es el mismo que el de capas e instrumentos: core.plazo_rechazo_dias() = 10 y no hay otra constante para mediciones',
    core.plazo_rechazo_dias() = 10 and (select prosrc !~ '\m10\M' from pg_proc where oid = 'core.fn_seguimiento_de_rechazo()'::regprocedure), '');

  ---------------------------------------------------------------- F: LECTURA (RLS): el Administrador ve SUS borradores
  perform pg_temp.yo(ad);
  j := api.fn_guardar_medicion(jsonb_build_object('id_indicador', ind, 'id_unidad', u[7], 'tipo_periodo', 'anual', 'anio', 2051, 'valor', 70));
  m10 := (j ->> 'id')::uuid;
  perform pg_temp.yo(ae);
  j := api.fn_guardar_medicion(jsonb_build_object('id_indicador', ind, 'id_unidad', u[7], 'tipo_periodo', 'anual', 'anio', 2052, 'valor', 71));
  ml := (j ->> 'id')::uuid;
  perform pg_temp.sube(m10, pg_temp.h('m10'));
  perform pg_temp.yo(ad);
  j := api.fn_registrar_evidencia(m10, 'Oficio', pg_temp.h('m10'), 'application/pdf', 1000);
  perform pg_temp.sube(ml, pg_temp.h('ml'));
  perform pg_temp.yo(ae);
  j := api.fn_registrar_evidencia(ml, 'Oficio', pg_temp.h('ml'), 'application/pdf', 1000);
  perform pg_temp.yo(ad);
  perform pg_temp.reg('F01 El Administrador lee su propio borrador y NO el de otro Administrador',
    pg_temp.cuenta(format('select 1 from api.medicion_indicador where id = %L', m10)) = 1
    and pg_temp.cuenta(format('select 1 from api.medicion_indicador where id = %L', ml)) = 0, '');
  perform pg_temp.reg('F02 ... y lee la evidencia de su propio borrador, no la de un borrador ajeno',
    pg_temp.cuenta(format('select 1 from core.evidencia_medicion where id_medicion = %L', m10)) = 1
    and pg_temp.cuenta(format('select 1 from core.evidencia_medicion where id_medicion = %L', ml)) = 0, '');
  perform pg_temp.yo(ae);
  perform pg_temp.reg('F03 El otro Administrador ve el suyo y no el primero',
    pg_temp.cuenta(format('select 1 from api.medicion_indicador where id = %L', ml)) = 1
    and pg_temp.cuenta(format('select 1 from api.medicion_indicador where id = %L', m10)) = 0, '');
  perform pg_temp.yo(ti);
  perform pg_temp.reg('F04 El Titular no ve borradores de nadie (ni la evidencia)',
    pg_temp.cuenta(format('select 1 from api.medicion_indicador where id in (%L, %L)', m10, ml)) = 0
    and pg_temp.cuenta(format('select 1 from core.evidencia_medicion where id_medicion = %L', m10)) = 0, '');
  perform pg_temp.yo(ca);
  perform pg_temp.reg('F05 El Capturista no ve borradores de Administradores',
    pg_temp.cuenta(format('select 1 from api.medicion_indicador where id in (%L, %L)', m10, ml)) = 0, '');
  perform pg_temp.yo(au);
  perform pg_temp.reg('F06 El Auditor sigue viendo todo (ambos borradores)',
    pg_temp.cuenta(format('select 1 from api.medicion_indicador where id in (%L, %L)', m10, ml)) = 2, '');
  perform pg_temp.anonimo();
  perform pg_temp.reg('F07 anon no lee nada (la vista le esta cerrada)',
    pg_temp.cuenta(format('select 1 from api.medicion_indicador where id in (%L, %L)', m10, ml)) = -1, '');
  perform pg_temp.yo(ad);
  perform pg_temp.reg('F08 El Administrador lee sus mediciones ya enviadas: la devuelta (m6) y la publicada (m1)',
    pg_temp.cuenta(format('select 1 from api.medicion_indicador where id in (%L, %L)', m6, m1)) = 2, '');
  perform pg_temp.yo(ae);
  perform pg_temp.reg('F09 El otro Administrador lee las mediciones ajenas que ya NO son borrador (m6 devuelta, m1 publicada)',
    pg_temp.cuenta(format('select 1 from api.medicion_indicador where id in (%L, %L)', m6, m1)) = 2, '');
  perform pg_temp.yo(ad);
  perform pg_temp.reg('F10 La evidencia de una medicion publicada se lee igual que antes (el Administrador ve la de m1)',
    pg_temp.cuenta(format('select 1 from core.evidencia_medicion where id_medicion = %L', m1)) = 1, '');
  perform pg_temp.reg('F11 Las cuentas no pueden escribir por RLS: el Administrador no actualiza core.medicion_indicador directo (sin permiso: 42501)',
    pg_temp.intenta(format($q$update core.medicion_indicador set valor = 1 where id = %L$q$, m10)) like '42501%', '');

  ---------------------------------------------------------------- G: ANEXO UNICO (mismo archivo en varias mediciones)
  perform pg_temp.yo(ad);
  ids := '{}';
  for k in 1..4 loop
    j := api.fn_guardar_medicion(jsonb_build_object('id_indicador', ind, 'id_unidad', u[k], 'tipo_periodo', 'anual', 'anio', 2060, 'valor', k));
    ids := ids || (j ->> 'id')::uuid;
  end loop;
  -- ids[1] = origen; ids[2], ids[3], ids[4] = destinos
  perform pg_temp.sube(ids[1], pg_temp.h('g1'));
  perform pg_temp.yo(ad);
  j := api.fn_registrar_evidencia(ids[1], 'Oficio de la Secretaria', pg_temp.h('g1'), 'application/pdf', 1000);
  perform pg_temp.yo(ad);
  j := api.fn_ligar_evidencia(ids[1], array[ids[2], ids[3]]);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('G01 Ligar a dos mediciones: ligadas 2, ya_ligadas 0, reemplazaron_otra 0 y devuelve la huella y el origen',
    (j ->> 'ligadas')::int = 2 and (j ->> 'ya_ligadas')::int = 0 and (j ->> 'reemplazaron_otra')::int = 0
    and j ->> 'hash_archivo' = pg_temp.h('g1') and (j ->> 'origen')::uuid = ids[1], j::text);
  perform pg_temp.reg('G02 Cada destino queda con la evidencia VIGENTE del mismo archivo (misma ruta, misma huella, mismo tipo de documento) y a nombre del Administrador',
    (select count(*) from core.evidencia_medicion e join core.evidencia_medicion o on o.id_medicion = ids[1] and o.vigente
        where e.id_medicion in (ids[2], ids[3]) and e.vigente and e.url_archivo = o.url_archivo and e.hash_archivo = o.hash_archivo
          and e.tipo_documento = o.tipo_documento and e.id_usuario = ad) = 2, '');
  perform pg_temp.reg('G03 Es UN archivo en el almacenamiento (ninguna ruta nueva: las 3 filas apuntan a la ruta de la medicion de origen) y una sola evidencia vigente por medicion',
    (select count(distinct url_archivo) from core.evidencia_medicion where hash_archivo = pg_temp.h('g1')) = 1
    and (select count(*) from core.evidencia_medicion where hash_archivo = pg_temp.h('g1')) = 3
    and (select max(c) from (select count(*) c from core.evidencia_medicion where vigente and id_medicion in (ids[1], ids[2], ids[3]) group by id_medicion) x) = 1, '');
  perform pg_temp.reg('G04 Las mediciones ligadas cumplen R12 (core.tiene_evidencia_vigente)',
    core.tiene_evidencia_vigente(ids[2]) and core.tiene_evidencia_vigente(ids[3]) and not core.tiene_evidencia_vigente(ids[4]), '');
  perform pg_temp.yo(ad);
  j := api.fn_ligar_evidencia(ids[1], array[ids[2], ids[3]]);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('G05 Es idempotente: repetir la llamada no duplica nada (ligadas 0, ya_ligadas 2)',
    (j ->> 'ligadas')::int = 0 and (j ->> 'ya_ligadas')::int = 2
    and (select count(*) from core.evidencia_medicion where hash_archivo = pg_temp.h('g1')) = 3, j::text);
  perform pg_temp.yo(ad);
  j := api.fn_ligar_evidencia(ids[1], array[ids[2], ids[2], ids[3], ids[2]]);
  perform pg_temp.reg('G06 Los destinos repetidos en la lista cuentan una sola vez', (j ->> 'ya_ligadas')::int = 2, j::text);

  -- reemplazo: el destino ya tenia OTRA evidencia vigente
  perform pg_temp.sube(ids[4], pg_temp.h('g4'));
  perform pg_temp.yo(ad);
  j := api.fn_registrar_evidencia(ids[4], 'Reporte previo', pg_temp.h('g4'), 'application/pdf', 1000);
  j := api.fn_ligar_evidencia(ids[1], array[ids[4]]);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('G07 Si el destino tenia otra evidencia vigente, la nueva la reemplaza (reemplazaron_otra 1): la anterior se conserva como NO vigente',
    (j ->> 'ligadas')::int = 1 and (j ->> 'reemplazaron_otra')::int = 1
    and (select count(*) from core.evidencia_medicion where id_medicion = ids[4] and vigente and hash_archivo = pg_temp.h('g1')) = 1
    and (select count(*) from core.evidencia_medicion where id_medicion = ids[4] and not vigente and hash_archivo = pg_temp.h('g4')) = 1, j::text);
  -- volver al archivo anterior y ligar otra vez el del origen: se reactiva la fila que ya existia (no se duplica)
  perform pg_temp.yo(ad);
  j := api.fn_ligar_evidencia(ids[1], array[ids[4]]);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('G08 Ligar un archivo que ya estaba ligado a esa medicion pero NO vigente: se reactiva la misma fila (sin duplicar)',
    (select count(*) from core.evidencia_medicion where id_medicion = ids[4] and hash_archivo = pg_temp.h('g1')) = 1, j::text);
  update core.evidencia_medicion set vigente = false where id_medicion = ids[4] and hash_archivo = pg_temp.h('g1');
  perform pg_temp.yo(ad);
  j := api.fn_ligar_evidencia(ids[1], array[ids[4]]);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('G09 ... y, desactivada a mano la fila, ligar la reactiva (ligadas 1; una vigente; una sola fila con esa huella)',
    (j ->> 'ligadas')::int = 1
    and (select count(*) from core.evidencia_medicion where id_medicion = ids[4] and hash_archivo = pg_temp.h('g1') and vigente) = 1
    and (select count(*) from core.evidencia_medicion where id_medicion = ids[4] and hash_archivo = pg_temp.h('g1')) = 1, j::text);

  -- todo o nada y errores
  perform pg_temp.yo(ad);
  j := api.fn_guardar_medicion(jsonb_build_object('id_indicador', ind, 'id_unidad', u[5], 'tipo_periodo', 'anual', 'anio', 2060, 'valor', 5));
  mt := (j ->> 'id')::uuid;
  perform pg_temp.sin_identidad();
  select count(*) into n from core.evidencia_medicion where hash_archivo = pg_temp.h('g1');
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, array[%L, %L]::uuid[])$q$, ids[1], mt, ml));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('G10 Todo o nada: con un destino ajeno (42501) NO se liga ninguno, ni el propio',
    r like '42501%' and (select count(*) from core.evidencia_medicion where hash_archivo = pg_temp.h('g1')) = n
    and not exists (select 1 from core.evidencia_medicion where id_medicion = mt), r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, array[%L, %L]::uuid[])$q$, ids[1], mt, m1));
  perform pg_temp.reg('G11 Un destino ya publicado no admite cambio de evidencia (55000) y no se liga ninguno', r like '55000%' and pg_temp.cuenta(format('select 1 from core.evidencia_medicion where id_medicion = %L', mt)) = 0, r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, array[%L]::uuid[])$q$, ids[1], gen_random_uuid()));
  perform pg_temp.reg('G12 Un destino que no existe (P0002)', r like 'P0002%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, array[%L]::uuid[])$q$, gen_random_uuid(), mt));
  perform pg_temp.reg('G13 Un origen que no existe (P0002)', r like 'P0002%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, array[%L]::uuid[])$q$, mt, ids[2]));
  perform pg_temp.reg('G14 Un origen sin evidencia vigente (23514)', r like '23514%', r);
  perform pg_temp.yo(ae);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, array[%L]::uuid[])$q$, ids[1], ml));
  perform pg_temp.reg('G15 Un origen que no es tuyo (42501)', r like '42501%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, array[%L]::uuid[])$q$, ids[1], ids[1]));
  perform pg_temp.reg('G16 El origen no puede ser tambien destino (22023)', r like '22023%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, '{}'::uuid[])$q$, ids[1]));
  perform pg_temp.reg('G17 Una lista de destinos vacia (22023)', r like '22023%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, null)$q$, ids[1]));
  perform pg_temp.reg('G18 Una lista de destinos nula (22023)', r like '22023%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(null, array[%L]::uuid[])$q$, mt));
  perform pg_temp.reg('G19 Sin origen (22023)', r like '22023%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, (select array_agg(gen_random_uuid()) from generate_series(1, 201)))$q$, ids[1]));
  perform pg_temp.reg('G20 Mas de 200 destinos en una llamada (22023)', r like '22023%', r);
  -- el mismo archivo en dos mediciones SI; dos veces en la misma NO
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('G21 D5 en la tabla: la misma huella en dos mediciones distintas se admite (G01) y repetida en la MISMA medicion no (23505)',
    pg_temp.intenta(format($q$insert into core.evidencia_medicion (id_medicion, id_usuario, url_archivo, tipo_documento, hash_archivo, vigente)
        values (%L, %L, 'evidencias/x.pdf', 'Oficio', %L, false)$q$, ids[2], ad, pg_temp.h('g1'))) like '23505%', '');
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_registrar_evidencia(%L,'Oficio',%L,'application/pdf',1000)$q$, mt, pg_temp.h('g1')));
  perform pg_temp.reg('G22 fn_registrar_evidencia sigue rechazando un archivo ya registrado (23505) y manda a usar api.fn_ligar_evidencia', r like '23505%' and r like '%fn_ligar_evidencia%', r);
  -- una medicion ligada se puede enviar; despues ya no admite ligado
  perform pg_temp.yo(ad);
  j := api.fn_enviar_medicion_revision(ids[2]);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_ligar_evidencia(%L, array[%L]::uuid[])$q$, ids[1], ids[2]));
  perform pg_temp.reg('G23 Una medicion con evidencia ligada se envia a revision; ya en revision no admite ligar (55000)', r like '55000%'
    and (select estado = 'revision' from api.medicion_indicador where id = ids[2]), r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_dictaminar_medicion(%L,'validar')$q$, ids[2]));
  perform pg_temp.reg('G24 El Administrador que capturo y ligo la evidencia no valida su medicion (42501)', r like '42501%', r);
  perform pg_temp.yo(ti);
  j := api.fn_dictaminar_medicion(ids[2], 'validar');
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('G25 El Titular valida la medicion cuya evidencia fue ligada (vigente_admin)',
    (select estado = 'vigente_admin' from core.medicion_indicador where id = ids[2]), '');

  ---------------------------------------------------------------- H: LISTAS PARA EL ADMINISTRADOR
  perform pg_temp.yo(ad);
  select count(*) into n from api.fn_mediciones_devueltas() v where v.id_medicion in (m6, m3);
  perform pg_temp.reg('H01 api.fn_mediciones_devueltas: el Administrador ve las devueltas suyas (m6 y m3 de un Titular heredado tambien, porque ve todas): 2 filas', n = 2, n::text);
  perform pg_temp.reg('H02 Trae motivo, quien devolvio, unidad con nombre, periodo y capturista',
    (select count(*) from api.fn_mediciones_devueltas() v where v.id_medicion = m6 and v.motivo = 'Segunda devolucion: falta el sello.'
        and v.devuelta_por = 'B3 Titular' and v.nombre_unidad is not null and v.periodo = '2052' and v.capturista = 'B3 Administrador' and v.id_capturista = ad
        and v.nombre_indicador = 'B3 indicador') = 1,
    (select string_agg(v::text, ' ; ') from api.fn_mediciones_devueltas() v where v.id_medicion = m6));
  perform pg_temp.yo(ti);
  perform pg_temp.reg('H03 El Titular y el Auditor ven las mismas devueltas',
    (select count(*) from api.fn_mediciones_devueltas() v where v.id_medicion in (m6, m3)) = 2, '');
  perform pg_temp.yo(au);
  perform pg_temp.reg('H04 ... el Auditor tambien', (select count(*) from api.fn_mediciones_devueltas() v where v.id_medicion in (m6, m3)) = 2, '');
  perform pg_temp.yo(ad);
  perform pg_temp.reg('H05 api.fn_pendientes_rechazo: la devolucion de m6 aparece con titulo «indicador · unidad · periodo», tipo medicion, dias restantes y estado pendiente',
    (select count(*) from api.fn_pendientes_rechazo(false) p where p.objeto_id = m6::text and p.objeto_tipo = 'medicion' and p.estado = 'pendiente'
        and p.titulo like 'B3 indicador · % · 2052' and p.dias_habiles_restantes = 10 and p.id_destinatario = ad and p.destinatario = 'B3 Administrador'
        and p.motivo = 'Segunda devolucion: falta el sello.' and p.rechazado_por = 'B3 Titular') = 1, '');
  perform pg_temp.yo(ca);
  perform pg_temp.reg('H06 El Capturista solo ve lo suyo en esa lista: ninguna devolucion de mediciones del Administrador',
    (select count(*) from api.fn_pendientes_rechazo(true) p where p.objeto_tipo = 'medicion') = 0, '');
  perform pg_temp.yo(au);
  perform pg_temp.reg('H07 El Auditor ve todas las devoluciones de mediciones de esta prueba (m6 abierta + atendidas/descartadas con cerrados)',
    (select count(*) from api.fn_pendientes_rechazo(true) p where p.objeto_tipo = 'medicion' and p.objeto_id in (m6::text, m7::text, m8::text, m3::text)) = 5, '');
  perform pg_temp.anonimo();
  r := pg_temp.intenta($q$select count(*) from api.fn_pendientes_rechazo(false)$q$);
  perform pg_temp.reg('H08 anon no consulta las listas (42501)', r like '42501%', r);

  ---------------------------------------------------------------- R: REPORTE R4 (solo lectura, solo Auditor) CON MEDICIONES
  perform pg_temp.sin_identidad();
  hs1 := pg_temp.huella_seguimiento(); nb1 := (select count(*) from core.bitacora_cambio);
  -- una devolucion pendiente con la fecha ya pasada: el reporte la muestra «vencida» al vuelo SIN escribirla
  select s.id_dictamen into dic from core.rechazo_seguimiento s where s.objeto_tipo = 'medicion' and s.objeto_id = m6::text and s.estado = 'pendiente';
  update core.rechazo_seguimiento set fecha_limite = hoy - 3 where id_dictamen = dic;
  hs1 := pg_temp.huella_seguimiento(); nb1 := (select count(*) from core.bitacora_cambio);
  perform pg_temp.yo(au);
  perform pg_temp.reg('R01 R4 con tipo medicion lista las devoluciones de mediciones: tipo, titulo, motivo, destinatario, devuelto_por',
    (select count(*) from api.fn_reporte_devoluciones(null, null, 'medicion') x where x.objeto_id = m6::text and x.tipo = 'medicion' and x.titulo like 'B3 indicador · % · 2052'
        and x.destinatario = 'B3 Administrador' and x.id_destinatario = ad and x.devuelto_por = 'B3 Titular' and x.motivo = 'Segunda devolucion: falta el sello.') = 1, '');
  perform pg_temp.reg('R02 Un plazo pasado se muestra «vencida» al vuelo (estado) con el estado guardado «pendiente» y sin dias restantes',
    (select count(*) from api.fn_reporte_devoluciones(null, null, 'medicion') x where x.id_dictamen = dic and x.estado = 'vencida' and x.estado_guardado = 'pendiente'
        and x.dias_habiles_restantes is null and x.fecha_limite = hoy - 3) = 1, '');
  perform pg_temp.reg('R03 La devolucion atendida de m6 sale «atendida» y la descartada-reabierta-atendida de m7 tambien',
    (select count(*) from api.fn_reporte_devoluciones(null, null, 'medicion') x where x.objeto_id in (m6::text, m7::text) and x.estado = 'atendida') = 2, '');
  perform pg_temp.reg('R04 Una devolucion de medicion sin seguimiento (anterior a la 265) sale «sin_seguimiento» y sin destinatario',
    (select count(*) from api.fn_reporte_devoluciones(null, null, 'medicion') x where x.objeto_id = m9::text and x.estado = 'sin_seguimiento' and x.id_destinatario is null and x.fecha_limite is null) = 1, '');
  perform pg_temp.reg('R05 El reporte sin filtro de tipo incluye las mediciones junto con capas, instrumentos e indicadores (el indicador de la prueba esta tambien)',
    (select count(*) from api.fn_reporte_devoluciones(null, null, null) x where x.tipo = 'medicion' and x.objeto_id = m6::text) = 2
    and (select count(*) from api.fn_reporte_devoluciones(null, null, null)) >= (select count(*) from api.fn_reporte_devoluciones(null, null, 'medicion')),
    (select count(*) from api.fn_reporte_devoluciones(null, null, null) x where x.tipo = 'medicion' and x.objeto_id = m6::text)::text || '/' || (select count(*) from api.fn_reporte_devoluciones(null, null, null))::text);
  perform pg_temp.reg('R06 El filtro «capa» no trae mediciones',
    (select count(*) from api.fn_reporte_devoluciones(null, null, 'capa') x where x.tipo <> 'capa') = 0, '');
  perform pg_temp.reg('R07 Las 15 columnas del reporte no cambian',
    (select count(*) from pg_proc p, unnest(p.proargmodes) m where p.oid = 'api.fn_reporte_devoluciones(date,date,text)'::regprocedure and m = 't') = 15, '');
  perform pg_temp.reg('R08 Un tipo desconocido sigue sin pasar (22023) y «medicion» ya es valido',
    pg_temp.intenta($q$select * from api.fn_reporte_devoluciones(null, null, 'zzz')$q$) like '22023%'
    and pg_temp.intenta($q$select * from api.fn_reporte_devoluciones(null, null, 'medicion')$q$) = 'OK', '');
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select * from api.fn_reporte_devoluciones(null, null, 'medicion')$q$);
  perform pg_temp.reg('R09 El Administrador no lee el reporte del Auditor (42501)', r like '42501%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select * from api.fn_reporte_devoluciones(null, null, 'medicion')$q$);
  perform pg_temp.reg('R10 El Titular tampoco (42501)', r like '42501%', r);
  perform pg_temp.yo(ca);
  r := pg_temp.intenta($q$select * from api.fn_reporte_devoluciones(null, null, 'medicion')$q$);
  perform pg_temp.reg('R11 El Capturista tampoco (42501)', r like '42501%', r);
  perform pg_temp.anonimo();
  r := pg_temp.intenta($q$select * from api.fn_reporte_devoluciones(null, null, 'medicion')$q$);
  perform pg_temp.reg('R12 anon tampoco (42501)', r like '42501%', r);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('R13 SOLO LECTURA de verdad: tras todas esas consultas core.rechazo_seguimiento no cambio (misma huella) ni crecio la bitacora, y la fila vencida al vuelo sigue «pendiente» en la tabla',
    pg_temp.huella_seguimiento() = hs1 and (select count(*) from core.bitacora_cambio) = nb1
    and (select estado = 'pendiente' from core.rechazo_seguimiento where id_dictamen = dic), '');

  ---------------------------------------------------------------- T: CAPAS E INSTRUMENTOS NO CAMBIAN
  -- (1) propuesta_por de la 233: el aviso de una actualizacion de capa rechazada va a quien la propuso
  insert into core.capa (id, titulo, tipo_geometria, estatus, metadatos_extra)
    values ('B3-CAPA-1', 'Capa de prueba B3', 'Punto', 'borrador',
            jsonb_build_object('actualizacion_pendiente', jsonb_build_object('estado', 'pendiente', 'propuesta_por', ae)));
  insert into core.dictamen (objeto_tipo, objeto_id, decision, estado_previo, estado_nuevo, comentario, id_usuario)
    values ('capa', 'B3-CAPA-1', 'rechazar', 'revision', 'borrador', 'Actualizacion rechazada B3', ti) returning id into dic;
  perform pg_temp.reg('T01 233 se conserva: el seguimiento de una capa con actualizacion pendiente va a quien la propuso (propuesta_por)',
    (select count(*) from core.rechazo_seguimiento where id_dictamen = dic and objeto_tipo = 'capa' and id_destinatario = ae and estado = 'pendiente' and fecha_limite = pg_temp.habil10(hoy)) = 1, '');
  -- (2) una capa sin actualizacion pendiente: va a quien la envio a revision (core.quien_envio) o, si no consta, a quien la dio de alta; sin nadie, no hay seguimiento
  insert into core.dictamen (objeto_tipo, objeto_id, decision, estado_previo, estado_nuevo, comentario, id_usuario)
    values ('capa', 'B3-CAPA-SIN-DUENIO', 'rechazar', 'revision', 'borrador', 'Sin duenio B3', ti) returning id into dic2;
  perform pg_temp.reg('T02 Una capa que no existe o sin datos de quien la envio no abre seguimiento (carga inicial: no hay a quien avisar)',
    (select count(*) from core.rechazo_seguimiento where id_dictamen = dic2) = 0, '');
  -- (3) una validacion de una capa no abre seguimiento y el objeto_tipo siguen siendo solo los tres
  insert into core.dictamen (objeto_tipo, objeto_id, decision, estado_previo, estado_nuevo, comentario, id_usuario)
    values ('capa', 'B3-CAPA-1', 'validar', 'revision', 'vigente_admin', 'ok', ti) returning id into dic2;
  perform pg_temp.reg('T03 Solo las decisiones «rechazar» abren seguimiento (validar una capa no)', (select count(*) from core.rechazo_seguimiento where id_dictamen = dic2) = 0, '');
  perform pg_temp.reg('T04 El CHECK sigue cerrando el resto de tipos: un seguimiento de «indicador» no se admite directamente en core.rechazo_seguimiento (23514)',
    pg_temp.intenta(format($q$insert into core.rechazo_seguimiento (id_dictamen, objeto_tipo, objeto_id, id_destinatario, fecha_limite) values (%L, 'indicador', 'B3-I1', %L, current_date)$q$, dic, ad)) like '23514%', '');
  -- (4) el Administrador sigue reabriendo devoluciones de capas (solo las de mediciones pasaron al Titular)
  update core.rechazo_seguimiento set estado = 'descartada', decidido_en = now(), decidido_por = ae where id_dictamen = dic;
  perform pg_temp.yo(ae);
  r := pg_temp.intenta(format($q$select api.fn_reabrir_rechazo(%L)$q$, dic));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('T05 Una devolucion de CAPA descartada la sigue reabriendo el Administrador (pendiente, plazo nuevo)',
    r = 'OK' and (select estado = 'pendiente' and fecha_limite = pg_temp.habil10(hoy) from core.rechazo_seguimiento where id_dictamen = dic), r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_decidir_rechazo(%L,'retomar')$q$, dic));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('T06 Quien no es el destinatario de la capa no decide sobre ella (42501)', r like '42501%', r);

  ---------------------------------------------------------------- FIN
  perform pg_temp.sin_identidad();
end $$;

select n, caso, case when ok then 'PASA' else 'FALLA' end as resultado, detalle
  from resultados order by n;
select count(*) filter (where ok) as pasan, count(*) filter (where not ok) as fallan, count(*) as total from resultados;
rollback;
