-- Bloque 2 (23-dic-2026) -- Pruebas de la migracion 263: envio de indicadores a revision y devolucion con nota. Contra la base REAL del ambiente.
--   A  estructura y permisos (DER aprobado: 2 columnas + vista; anon no lee las columnas nuevas; api.indicador sigue con 27)
--   E  enviar: los CINCO requisitos de «completo» (los de datosCompletos() del front), uno por uno, y quien puede enviar
--   B  bloqueo estricto: enviado = ninguna edicion de ficha (ni Administrador ni Titular); no hay retiro del envio
--   P  aprobar exige envio y lo limpia; retirar aprobacion, baja y reactivar lo dejan en nulo
--   D  devolver con nota: solo el Titular, comentario obligatorio, sin plazo, limpia el envio; el ciclo completo se puede repetir
--   V  vista api.indicador_envio y lectura de la nota
--   R  fn_guardar_indicador conserva lo que ya hacia
-- Independiente del contenido de la base: crea sus propios indicadores (B2-*) y sus propias cuentas, y cuenta solo lo suyo.
-- Todo corre dentro de una transaccion que termina en ROLLBACK. La carrera de dos sesiones va aparte: scripts/pruebas-bloque2-carrera.sh.
--
-- Uso:  psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f db/pruebas/bloque2_263_pruebas.sql      (o ./scripts/pruebas-bloque2.sh)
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
  perform pg_temp.actua(u);
  execute 'set local role authenticated';
end $$;
create function pg_temp.anonimo() returns void language plpgsql as $$
begin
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
create function pg_temp.cuenta(q text) returns bigint language plpgsql as $$
declare n bigint; begin
  begin execute 'select count(*) from (' || q || ') x' into n; exception when others then return -1; end; return n; end $$;
create function pg_temp.reg(c text, ok boolean, d text) returns void language plpgsql as $$
begin
  perform pg_temp.sin_identidad();
  insert into resultados(caso, ok, detalle) values (c, coalesce(ok, false), d);
end $$;
grant all on pg_temp.resultados to public;

-- huella de un indicador SIN las marcas de envio ni updated_at (para probar que una funcion no cambio nada mas)
create function pg_temp.huella(p_id text) returns text language sql as $$
  select md5((to_jsonb(i) - array['enviado_revision_en','enviado_revision_por','updated_at'])::text) from core.indicador i where i.id = p_id $$;
-- ¿esta enviado? / ¿quien lo envio?
create function pg_temp.enviado(p_id text) returns boolean language sql as $$ select enviado_revision_en is not null from core.indicador where id = p_id $$;

insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000b2a01', 'b2.adm@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b2a02', 'b2.tit@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b2a03', 'b2.cap@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b2a04', 'b2.aud@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b2a05', 'b2.sinperfil@prueba.mx');
insert into core.perfil (id_usuario, nombre, rol) values
 ('00000000-0000-0000-0000-0000000b2a01', 'B2 Administrador', 'administrador'),
 ('00000000-0000-0000-0000-0000000b2a02', 'B2 Titular',       'administrador_titular'),
 ('00000000-0000-0000-0000-0000000b2a03', 'B2 Capturista',    'capturista'),
 ('00000000-0000-0000-0000-0000000b2a04', 'B2 Auditor',       'auditor');

do $$
declare
  ad uuid := '00000000-0000-0000-0000-0000000b2a01'; ti uuid := '00000000-0000-0000-0000-0000000b2a02';
  ca uuid := '00000000-0000-0000-0000-0000000b2a03'; au uuid := '00000000-0000-0000-0000-0000000b2a04';
  sp uuid := '00000000-0000-0000-0000-0000000b2a05';
  v_eje int; v_sector text; v_fuente int;
  base jsonb; completo jsonb;
  r text; n bigint; n2 bigint; h1 text; h2 text; quien uuid; v_col text; v_json jsonb; v_dic record; v_pla bigint; v_ver int;
  rol_ok text;
begin
  -- datos de catalogo reales para colgar los indicadores de prueba
  select id_eje, id_sector, id_fuente into v_eje, v_sector, v_fuente from core.indicador order by id limit 1;
  base := jsonb_build_object('id_eje', v_eje, 'id_sector', v_sector, 'id_fuente', v_fuente, 'nivel_mir', 'Propósito');
  completo := jsonb_build_object('tendencia', 'Ascendente', 'valor_meta', 10, 'unidad_medida', 'unidades', 'base_medicion', 'Base de prueba',
                                 'frecuencia_medicion', 'anual', 'tipo_meta', 'absoluta');

  ---------------------------------------------------------------- A: ESTRUCTURA Y PERMISOS
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('A01 core.indicador tiene enviado_revision_en (timestamptz) y enviado_revision_por (uuid)',
    (select count(*) from information_schema.columns where table_schema='core' and table_name='indicador'
        and ((column_name='enviado_revision_en' and data_type='timestamp with time zone') or (column_name='enviado_revision_por' and data_type='uuid'))) = 2, '');
  perform pg_temp.reg('A02 enviado_revision_por es llave foranea a core.perfil(id_usuario)',
    exists (select 1 from pg_constraint c where c.conrelid = 'core.indicador'::regclass and c.contype = 'f' and c.confrelid = 'core.perfil'::regclass
              and (select attname from pg_attribute where attrelid = c.conrelid and attnum = c.conkey[1]) = 'enviado_revision_por'), '');
  perform pg_temp.reg('A03 api.indicador (la publica) conserva sus 27 columnas',
    (select count(*) from information_schema.columns where table_schema='api' and table_name='indicador') = 27, '');
  perform pg_temp.reg('A04 permisos: authenticated ejecuta enviar y devolver; anon no; el auxiliar core.indicador_faltantes_envio no es de nadie de la API',
    has_function_privilege('authenticated','api.fn_enviar_indicador_revision(text)','execute')
    and has_function_privilege('authenticated','api.fn_rechazar_indicador(text,text)','execute')
    and not has_function_privilege('anon','api.fn_enviar_indicador_revision(text)','execute')
    and not has_function_privilege('anon','api.fn_rechazar_indicador(text,text)','execute')
    and not has_function_privilege('authenticated','core.indicador_faltantes_envio(core.indicador)','execute')
    and not has_function_privilege('anon','core.indicador_faltantes_envio(core.indicador)','execute'), '');
  perform pg_temp.reg('A05 NO existe retiro del envio: no hay api.fn_enviar_indicador_revision(text, boolean) ni otra funcion de retiro',
    to_regprocedure('api.fn_enviar_indicador_revision(text,boolean)') is null
    and (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'api'
          and (p.proname like '%retirar_envio%' or p.proname like '%retirar_indicador_envio%')) = 0, '');
  perform pg_temp.reg('A06 la vista api.indicador_envio existe, es security_invoker y anon no la lee',
    exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname='api' and c.relname='indicador_envio'
              and c.reloptions @> array['security_invoker=true'])
    and not has_table_privilege('anon','api.indicador_envio','select') and has_table_privilege('authenticated','api.indicador_envio','select'), '');

  ---------------------------------------------------------------- fixtures (los crea el Administrador, por la funcion, como en la vida real)
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_guardar_indicador(%L)$q$, (base || completo || '{"id":"B2-01","nombre":"B2 completo"}')::text));
  perform pg_temp.reg('A07 el Administrador crea un indicador de prueba completo (sin aprobar, sin envio)',
    r = 'OK' and pg_temp.enviado('B2-01') is false and (select not estatus_aprobado from core.indicador where id = 'B2-01'), r);

  ---------------------------------------------------------------- E: ENVIAR
  perform pg_temp.sin_identidad();
  h1 := pg_temp.huella('B2-01');
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-01')$q$);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E01 el Administrador envia un indicador completo: OK y queda su marca (cuando y quien)',
    r = 'OK' and (select enviado_revision_en is not null and enviado_revision_por = ad from core.indicador where id = 'B2-01'), r);
  h2 := pg_temp.huella('B2-01');
  perform pg_temp.reg('E02 enviar no cambia ningun otro dato del indicador', h1 = h2, '');
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-01')$q$);
  perform pg_temp.reg('E03 enviar un indicador que ya esta enviado se rechaza (55000)', r like '55000%', r);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E04 el envio queda en la bitacora de cambios (core.bitacora_cambio)',
    (select count(*) from core.bitacora_cambio where tabla_afectada = 'indicador' and id_registro = 'B2-01' and accion = 'UPDATE'
        and datos_nuevos ->> 'enviado_revision_en' is not null and datos_previos ->> 'enviado_revision_en' is null) = 1, '');

  -- los cinco requisitos, uno por uno (cada indicador de prueba falla en UNO solo)
  perform pg_temp.yo(ad);
  perform api.fn_guardar_indicador((base || completo - 'tendencia' - 'valor_meta' || '{"id":"B2-F1","nombre":"B2 sin tendencia ni meta"}')::jsonb);
  perform api.fn_guardar_indicador((base || completo - 'unidad_medida' || '{"id":"B2-F2","nombre":"B2 sin unidad"}')::jsonb);
  perform api.fn_guardar_indicador((base || completo || jsonb_build_object('id','B2-F3','nombre','B2 base solo espacios', 'base_medicion', E'\t \n'))::jsonb);
  perform api.fn_guardar_indicador((base || completo - 'frecuencia_medicion' || '{"id":"B2-F4","nombre":"B2 sin frecuencia"}')::jsonb);
  perform api.fn_guardar_indicador((base || completo - 'tipo_meta' || '{"id":"B2-F5","nombre":"B2 sin tipo de meta"}')::jsonb);
  perform api.fn_guardar_indicador((base || completo || '{"id":"B2-F6","nombre":"B2 tipo por definir","tipo_meta":"por_definir"}')::jsonb);
  perform api.fn_guardar_indicador((base || '{"id":"B2-F7","nombre":"B2 vacio del todo"}')::jsonb);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-F1')$q$);
  perform pg_temp.reg('E05 (1) sin tendencia ni valor de meta: 23514 y el mensaje dice que falta eso', r like '23514%tendencia o valor de la meta%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-F2')$q$);
  perform pg_temp.reg('E06 (2) sin unidad de medida: 23514', r like '23514%unidad de medida%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-F3')$q$);
  perform pg_temp.reg('E07 (3) base de medicion hecha solo de espacios, tabulador y salto de linea: 23514', r like '23514%base de medicion%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-F4')$q$);
  perform pg_temp.reg('E08 (4) sin frecuencia de medicion: 23514', r like '23514%frecuencia de medicion%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-F5')$q$);
  perform pg_temp.reg('E09 (5) sin tipo de meta: 23514', r like '23514%tipo de meta%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-F6')$q$);
  perform pg_temp.reg('E10 (5) tipo de meta «por_definir» no cuenta: 23514', r like '23514%tipo de meta%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-F7')$q$);
  perform pg_temp.reg('E11 un indicador vacio: 23514 y el mensaje lista los cinco',
    r like '23514%tendencia o valor de la meta%unidad de medida%base de medicion%frecuencia de medicion%tipo de meta%', r);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E12 ninguno de los siete incompletos quedo enviado', (select count(*) from core.indicador where id in ('B2-F1','B2-F2','B2-F3','B2-F4','B2-F5','B2-F6','B2-F7') and enviado_revision_en is not null) = 0, '');

  -- lo que SI cuenta como completo
  perform pg_temp.yo(ad);
  perform api.fn_guardar_indicador((base || completo - 'tendencia' || jsonb_build_object('id','B2-G1','nombre','B2 meta cero sin tendencia','valor_meta',0))::jsonb);
  perform api.fn_guardar_indicador((base || completo - 'valor_meta' || '{"id":"B2-G2","nombre":"B2 solo tendencia"}')::jsonb);
  perform api.fn_guardar_indicador((base || completo || '{"id":"B2-G3","nombre":"B2 tipo monitoreo","tipo_meta":"monitoreo"}')::jsonb);
  perform api.fn_guardar_indicador((base || completo || '{"id":"B2-G4","nombre":"B2 nivel estatal falso","nivel_estatal":false}')::jsonb);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-G1')$q$);
  perform pg_temp.reg('E13 valor de meta = 0 sin tendencia SI cuenta (el cero es un valor)', r = 'OK', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-G2')$q$);
  perform pg_temp.reg('E14 tendencia sin valor de meta SI cuenta', r = 'OK', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-G3')$q$);
  perform pg_temp.reg('E15 tipo de meta «monitoreo» SI cuenta', r = 'OK', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-G4')$q$);
  perform pg_temp.reg('E16 nivel_estatal = falso NO impide enviar (no es requisito)', r = 'OK', r);

  -- quien puede / quien no, y casos de estado
  perform pg_temp.yo(ad);
  perform api.fn_guardar_indicador((base || completo || '{"id":"B2-H1","nombre":"B2 para roles"}')::jsonb);
  foreach quien in array array[ti, ca, au, sp] loop
    perform pg_temp.yo(quien);
    r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-H1')$q$);
    perform pg_temp.reg('E17 enviar lo rechaza 42501 para ' || coalesce((select rol from core.perfil where id_usuario = quien), 'una sesion sin perfil'), r like '42501%', r);
  end loop;
  perform pg_temp.anonimo();
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-H1')$q$);
  perform pg_temp.reg('E18 anon tampoco (42501)', r like '42501%', r);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('E19 tras todos esos intentos B2-H1 sigue sin enviar', pg_temp.enviado('B2-H1') is false, '');
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-NOEXISTE')$q$);
  perform pg_temp.reg('E20 un indicador que no existe: P0002', r like 'P0002%', r);

  ---------------------------------------------------------------- B: BLOQUEO ESTRICTO MIENTRAS ESTA ENVIADO (B2-01 esta enviado)
  perform pg_temp.sin_identidad();
  h1 := pg_temp.huella('B2-01');
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-01","nombre":"Nombre cambiado"}')$q$);
  perform pg_temp.reg('B01 el Administrador no edita un indicador enviado (55000)', r like '55000%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-01","nombre":"Nombre cambiado por el Titular"}')$q$);
  perform pg_temp.reg('B02 el Titular tampoco edita un indicador enviado (55000)', r like '55000%', r);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('B03 despues de esos intentos la ficha no cambio y sigue enviada', pg_temp.huella('B2-01') = h1 and pg_temp.enviado('B2-01'), '');
  -- cada columna editable de la ficha
  foreach v_col in array array['id_eje','id_sector','id_fuente','clave','nombre','variable','meta','tendencia','valor_meta','linea_base','anio_linea_base','nivel_mir',
                               'smart_medible','smart_alcanzable','smart_temporal','responsable','unidad_medida','base_medicion','frecuencia_medicion','tipo_meta','nivel_estatal'] loop
    perform pg_temp.sin_identidad();
    select case v_col
      when 'id_eje' then to_jsonb((select id from core.eje_tematico where id <> (select id_eje from core.indicador where id = 'B2-01') order by id limit 1))
      when 'id_sector' then to_jsonb((select id from core.sector where id <> (select id_sector from core.indicador where id = 'B2-01') order by id limit 1))
      when 'id_fuente' then to_jsonb((select id from core.fuente_informacion where id <> (select id_fuente from core.indicador where id = 'B2-01') order by id limit 1))
      when 'clave' then to_jsonb('OTRA-CLAVE'::text)
      when 'tendencia' then to_jsonb('Descendente'::text)
      when 'valor_meta' then to_jsonb(99)
      when 'linea_base' then to_jsonb(5)
      when 'anio_linea_base' then to_jsonb(2020)
      when 'nivel_mir' then to_jsonb('Fin'::text)
      when 'smart_medible' then to_jsonb(true) when 'smart_alcanzable' then to_jsonb(true) when 'smart_temporal' then to_jsonb(true)
      when 'unidad_medida' then to_jsonb('porcentaje'::text)
      when 'frecuencia_medicion' then to_jsonb('mensual'::text)
      when 'tipo_meta' then to_jsonb('relativa'::text)
      when 'nivel_estatal' then to_jsonb(true)
      else to_jsonb('Cambio de ' || v_col)
    end into v_json;
    if v_col = 'linea_base' then
      v_json := jsonb_build_object('linea_base', 5, 'anio_linea_base', 2020);
    elsif v_col = 'anio_linea_base' then
      v_json := jsonb_build_object('anio_linea_base', 2020, 'linea_base', 5);
    else
      v_json := jsonb_build_object(v_col, v_json);
    end if;
    perform pg_temp.yo(ad);
    r := pg_temp.intenta(format($q$select api.fn_guardar_indicador(%L)$q$, (jsonb_build_object('id','B2-01') || v_json)::text));
    perform pg_temp.reg('B04 enviado: cambiar «' || v_col || '» se rechaza (55000)', r like '55000%', r);
  end loop;
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('B05 tras los 21 intentos de cambiar una columna la ficha sigue identica y enviada', pg_temp.huella('B2-01') = h1 and pg_temp.enviado('B2-01'), '');

  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_guardar_indicador(%L)$q$,
        (select (to_jsonb(i) - array['uuid_legado','created_at','updated_at','enviado_revision_en','enviado_revision_por'])::text from core.indicador i where id = 'B2-01')));
  perform pg_temp.reg('B06 reenviar la ficha IDENTICA no es editar: OK y el envio se conserva', r = 'OK' and pg_temp.enviado('B2-01'), r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-01","estatus_aprobado":true}')$q$);
  perform pg_temp.reg('B07 el Administrador no aprueba un indicador enviado (42501)', r like '42501%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-01","activo":false}')$q$);
  perform pg_temp.reg('B08 el Administrador no da de baja un indicador enviado (42501)', r like '42501%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-01","estatus_aprobado":true,"meta":"Cambio colado junto con la aprobacion"}')$q$);
  perform pg_temp.reg('B09 el Titular no puede colar un cambio de ficha junto con la aprobacion (55000)', r like '55000%', r);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('B10 ...y el indicador sigue sin aprobar, enviado y sin cambios', pg_temp.huella('B2-01') = h1 and pg_temp.enviado('B2-01')
    and (select not estatus_aprobado from core.indicador where id = 'B2-01'), '');
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-01","enviado_revision_en":null}')$q$);
  perform pg_temp.reg('B11 no se puede limpiar el envio por fn_guardar_indicador: clave no permitida (22023)', r like '22023%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$update core.indicador set enviado_revision_en = null where id = 'B2-01'$q$);
  perform pg_temp.reg('B12 ni por UPDATE directo (42501)', r like '42501%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$update api.indicador set meta = 'colado' where id = 'B2-01'$q$);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('B13 ni editando la vista api.indicador (no cambia nada)', pg_temp.huella('B2-01') = h1, r);

  ---------------------------------------------------------------- P: APROBAR / RETIRAR / BAJA / REACTIVAR
  perform pg_temp.yo(ad);
  perform api.fn_guardar_indicador((base || completo || '{"id":"B2-P1","nombre":"B2 para aprobar"}')::jsonb);
  perform api.fn_guardar_indicador((base || completo || '{"id":"B2-P2","nombre":"B2 para baja"}')::jsonb);
  perform api.fn_guardar_indicador((base || completo || '{"id":"B2-P3","nombre":"B2 para retirar aprobacion"}')::jsonb);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-P1","estatus_aprobado":true}')$q$);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('P01 el Titular NO aprueba uno que no se le envio (55000)', r like '55000%' and (select not estatus_aprobado from core.indicador where id = 'B2-P1'), r);
  perform pg_temp.yo(ad); perform api.fn_enviar_indicador_revision('B2-P1');
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-P1","estatus_aprobado":true}')$q$);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('P02 el Titular aprueba uno enviado: OK, queda aprobado y el envio se LIMPIA (en y por nulos)',
    r = 'OK' and (select estatus_aprobado and enviado_revision_en is null and enviado_revision_por is null from core.indicador where id = 'B2-P1'), r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_guardar_indicador(%L)$q$, (base || completo || '{"id":"B2-NUEVO","nombre":"B2 nuevo ya aprobado","estatus_aprobado":true}')::text));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('P03 un indicador NUEVO no se puede dar de alta ya aprobado (55000) y no se crea', r like '55000%' and not exists (select 1 from core.indicador where id = 'B2-NUEVO'), r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-P2')$q$);
  perform pg_temp.reg('P04 el Titular no envia (rol): 42501', r like '42501%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-P1')$q$);
  perform pg_temp.reg('P05 un indicador aprobado no se envia (55000)', r like '55000%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-P1","nombre":"Cambio"}')$q$);
  perform pg_temp.reg('P06 (vigente) el Administrador no edita uno aprobado (42501)', r like '42501%', r);

  -- retirar la aprobacion deja el envio en nulo y obliga a reenviar
  perform pg_temp.yo(ad); perform api.fn_enviar_indicador_revision('B2-P3');
  perform pg_temp.yo(ti); perform api.fn_guardar_indicador('{"id":"B2-P3","estatus_aprobado":true}');
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-P3","estatus_aprobado":false}')$q$);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('P07 retirar la aprobacion: OK, queda sin aprobar y SIN envio', r = 'OK'
    and (select not estatus_aprobado and enviado_revision_en is null and enviado_revision_por is null from core.indicador where id = 'B2-P3'), r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-P3","estatus_aprobado":true}')$q$);
  perform pg_temp.reg('P08 y para volver a aprobarlo hay que reenviarlo: aprobar sin reenvio se rechaza (55000)', r like '55000%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-P3')$q$);
  perform pg_temp.reg('P09 el Administrador lo reenvia (OK)', r = 'OK' and pg_temp.enviado('B2-P3'), r);
  perform pg_temp.yo(ti); perform api.fn_guardar_indicador('{"id":"B2-P3","estatus_aprobado":true}');

  -- baja y reactivacion
  perform pg_temp.yo(ad); perform api.fn_enviar_indicador_revision('B2-P2');
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-P2","activo":false}')$q$);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('P10 el Titular da de baja un indicador enviado: OK, de baja y SIN envio', r = 'OK'
    and (select not activo and enviado_revision_en is null and enviado_revision_por is null from core.indicador where id = 'B2-P2'), r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-P2')$q$);
  perform pg_temp.reg('P11 un indicador de baja no se envia (55000)', r like '55000%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-P2","activo":true}')$q$);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('P12 reactivar: OK, activo, sin aprobar y SIN envio (hay que enviarlo otra vez)', r = 'OK'
    and (select activo and not estatus_aprobado and enviado_revision_en is null from core.indicador where id = 'B2-P2'), r);

  -- (vigente, pendiente de decision de Rocio) el Titular SI puede editar la ficha de un indicador APROBADO que no esta enviado
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-P1","meta":"Meta ajustada por el Titular"}')$q$);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('P13 (comportamiento vigente) el Titular edita la ficha de un indicador aprobado y no enviado: OK', r = 'OK'
    and (select meta = 'Meta ajustada por el Titular' and estatus_aprobado and enviado_revision_en is null from core.indicador where id = 'B2-P1'), r);

  ---------------------------------------------------------------- D: DEVOLVER CON NOTA
  perform pg_temp.yo(ad);
  perform api.fn_guardar_indicador((base || completo || '{"id":"B2-D1","nombre":"B2 para devolver"}')::jsonb);
  perform api.fn_guardar_indicador((base || completo || '{"id":"B2-D2","nombre":"B2 sin enviar"}')::jsonb);
  perform api.fn_enviar_indicador_revision('B2-D1');
  perform pg_temp.sin_identidad();
  h1 := pg_temp.huella('B2-D1');
  select count(*) into v_pla from core.rechazo_seguimiento;
  perform pg_temp.yo(ti);
  foreach r in array array[null, '', '   ', E'\t', E'\n', E' \t\r\n ']::text[] loop
    perform pg_temp.yo(ti);
    perform pg_temp.reg('D01 devolver sin motivo («' || replace(replace(coalesce(r, 'NULL'), E'\t', '\t'), E'\n', '\n') || '») se rechaza (23514)',
      pg_temp.intenta(format('select api.fn_rechazar_indicador(%L, %L)', 'B2-D1', r)) like '23514%', '');
  end loop;
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('D02 ...y el indicador sigue enviado, sin nota y sin cambios', pg_temp.enviado('B2-D1') and pg_temp.huella('B2-D1') = h1
    and (select count(*) from core.dictamen where objeto_tipo = 'indicador' and objeto_id = 'B2-D1') = 0, '');
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_rechazar_indicador('B2-D1', '   Falta precisar la base de medicion   ')$q$);
  perform pg_temp.sin_identidad();
  select * into v_dic from core.dictamen where objeto_tipo = 'indicador' and objeto_id = 'B2-D1';
  perform pg_temp.reg('D03 el Titular devuelve con nota: OK', r = 'OK', r);
  perform pg_temp.reg('D04 deja UNA fila en core.dictamen: indicador / rechazar / en_revision -> devuelto, con el comentario recortado y el Titular como autor',
    (select count(*) from core.dictamen where objeto_tipo = 'indicador' and objeto_id = 'B2-D1') = 1
    and v_dic.decision = 'rechazar' and v_dic.estado_previo = 'en_revision' and v_dic.estado_nuevo = 'devuelto'
    and v_dic.comentario = 'Falta precisar la base de medicion' and v_dic.id_usuario = ti, coalesce(v_dic.comentario, ''));
  perform pg_temp.reg('D05 limpia el envio (en y por nulos) y no cambia ningun otro dato', not pg_temp.enviado('B2-D1') and pg_temp.huella('B2-D1') = h1
    and (select enviado_revision_por is null and not estatus_aprobado and activo from core.indicador where id = 'B2-D1'), '');
  perform pg_temp.reg('D06 NO abre plazo de seguimiento (core.rechazo_seguimiento no crece)', (select count(*) from core.rechazo_seguimiento) = v_pla, '');
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_rechazar_indicador('B2-D1', 'otra vez')$q$);
  perform pg_temp.reg('D07 devolver dos veces seguidas: la segunda se rechaza (55000, ya no esta enviado)', r like '55000%', r);

  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_rechazar_indicador('B2-D2', 'no esta enviado')$q$);
  perform pg_temp.reg('D08 devolver uno NO enviado se rechaza (55000)', r like '55000%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_rechazar_indicador('B2-P1', 'ya aprobado')$q$);
  perform pg_temp.reg('D09 devolver uno aprobado se rechaza (55000)', r like '55000%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_rechazar_indicador('B2-NOEXISTE', 'x')$q$);
  perform pg_temp.reg('D10 devolver uno que no existe: P0002', r like 'P0002%', r);
  -- uno de baja: se le da de baja directamente en el fixture (como superusuario) para no depender de la ruta
  perform pg_temp.sin_identidad();
  update core.indicador set activo = false where id = 'B2-D2';
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_rechazar_indicador('B2-D2', 'de baja')$q$);
  perform pg_temp.reg('D11 devolver uno de baja se rechaza (55000)', r like '55000%', r);
  perform pg_temp.sin_identidad();
  update core.indicador set activo = true where id = 'B2-D2';

  -- roles: quien NO puede devolver (hay un enviado: B2-H1 se envia ahora)
  perform pg_temp.yo(ad); perform api.fn_enviar_indicador_revision('B2-H1');
  foreach quien in array array[ad, ca, au, sp] loop
    perform pg_temp.yo(quien);
    r := pg_temp.intenta($q$select api.fn_rechazar_indicador('B2-H1', 'no me toca')$q$);
    perform pg_temp.reg('D12 devolver lo rechaza 42501 para ' || coalesce((select rol from core.perfil where id_usuario = quien), 'una sesion sin perfil'), r like '42501%', r);
  end loop;
  perform pg_temp.anonimo();
  r := pg_temp.intenta($q$select api.fn_rechazar_indicador('B2-H1', 'anon')$q$);
  perform pg_temp.reg('D13 anon tampoco (42501)', r like '42501%', r);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('D14 tras esos intentos B2-H1 sigue enviado y sin nota', pg_temp.enviado('B2-H1')
    and (select count(*) from core.dictamen where objeto_tipo = 'indicador' and objeto_id = 'B2-H1') = 0, '');

  -- ciclo completo: el Administrador corrige lo devuelto, lo reenvia y el Titular lo aprueba
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-D1","base_medicion":"Base precisada tras la devolucion"}')$q$);
  perform pg_temp.reg('D15 tras la devolucion el Administrador SI puede editar la ficha (se desbloqueo)', r = 'OK'
    and (select base_medicion = 'Base precisada tras la devolucion' from core.indicador where id = 'B2-D1'), r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B2-D1')$q$);
  perform pg_temp.reg('D16 ...y lo reenvia (OK)', r = 'OK' and pg_temp.enviado('B2-D1'), r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_rechazar_indicador('B2-D1', 'Segunda devolucion')$q$);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('D17 se puede devolver de nuevo: ahora hay 2 notas en el historial y el envio esta limpio', r = 'OK'
    and (select count(*) from core.dictamen where objeto_tipo = 'indicador' and objeto_id = 'B2-D1') = 2 and not pg_temp.enviado('B2-D1'), r);
  perform pg_temp.yo(ad); perform api.fn_enviar_indicador_revision('B2-D1');
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-D1","estatus_aprobado":true}')$q$);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('D18 despues de dos devoluciones y un reenvio el Titular lo aprueba: OK, aprobado, sin envio; las 2 notas se conservan',
    r = 'OK' and (select estatus_aprobado and enviado_revision_en is null from core.indicador where id = 'B2-D1')
    and (select count(*) from core.dictamen where objeto_tipo = 'indicador' and objeto_id = 'B2-D1') = 2, r);

  ---------------------------------------------------------------- V: LECTURA (vista de envios y notas)
  -- enviados a esta altura entre los de prueba: B2-01, B2-G1, B2-G2, B2-G3, B2-G4, B2-H1
  select count(*) into n from core.indicador where id like 'B2-%' and enviado_revision_en is not null;
  perform pg_temp.reg('V00 preparacion: hay 6 indicadores de prueba enviados', n = 6, n::text);
  foreach quien in array array[ad, ti, au] loop
    perform pg_temp.yo(quien);
    n2 := pg_temp.cuenta($q$select 1 from api.indicador_envio where id_indicador like 'B2-%'$q$);
    perform pg_temp.reg('V01 api.indicador_envio: ' || (select rol from core.perfil where id_usuario = quien) || ' ve los 6 enviados', n2 = 6, n2::text);
  end loop;
  foreach quien in array array[ca, sp] loop
    perform pg_temp.yo(quien);
    n2 := pg_temp.cuenta($q$select 1 from api.indicador_envio where id_indicador like 'B2-%'$q$);
    perform pg_temp.reg('V02 api.indicador_envio: ' || coalesce((select rol from core.perfil where id_usuario = quien), 'una sesion sin perfil') || ' no ve ninguno', n2 = 0, n2::text);
  end loop;
  perform pg_temp.anonimo();
  perform pg_temp.reg('V03 anon no puede leer api.indicador_envio (sin permiso)', pg_temp.cuenta('select 1 from api.indicador_envio') = -1, '');
  perform pg_temp.yo(ad);
  perform pg_temp.reg('V04 el Administrador lee la nota de la devolucion en api.dictamen (2 notas de B2-D1)',
    pg_temp.cuenta($q$select 1 from api.dictamen where objeto_tipo = 'indicador' and objeto_id = 'B2-D1' and decision = 'rechazar'$q$) = 2, '');
  perform pg_temp.yo(ti);
  perform pg_temp.reg('V05 el Titular y el Auditor tambien',
    pg_temp.cuenta($q$select 1 from api.dictamen where objeto_tipo = 'indicador' and objeto_id = 'B2-D1'$q$) = 2, '');
  perform pg_temp.yo(au);
  perform pg_temp.reg('V06 ...el Auditor', pg_temp.cuenta($q$select 1 from api.dictamen where objeto_tipo = 'indicador' and objeto_id = 'B2-D1'$q$) = 2, '');
  perform pg_temp.yo(ca);
  perform pg_temp.reg('V07 el Capturista no lee las notas de indicadores', pg_temp.cuenta($q$select 1 from api.dictamen where objeto_tipo = 'indicador' and objeto_id = 'B2-D1'$q$) = 0, '');

  ---------------------------------------------------------------- P(2): lo publico no se mueve
  perform pg_temp.sin_identidad();
  select count(*) into n2 from core.indicador where activo;
  perform pg_temp.anonimo();
  n := pg_temp.cuenta('select 1 from api.indicador');
  perform pg_temp.reg('V08 anon sigue leyendo todos los indicadores activos de api.indicador', n = n2 and n > 0, n || ' de ' || n2);
  perform pg_temp.anonimo();
  perform pg_temp.reg('V09 anon: select * de api.indicador funciona', pg_temp.intenta('select * from api.indicador limit 1') = 'OK', '');
  perform pg_temp.anonimo();
  perform pg_temp.reg('V10 anon NO lee enviado_revision_en ni enviado_revision_por en core.indicador (42501)',
    pg_temp.intenta('select enviado_revision_en from core.indicador limit 1') like '42501%'
    and pg_temp.intenta('select enviado_revision_por from core.indicador limit 1') like '42501%', '');
  perform pg_temp.anonimo();
  perform pg_temp.reg('V11 anon conserva las 27 columnas que ya leia de core.indicador', pg_temp.intenta('select id, nombre, tendencia, valor_meta, estatus_aprobado, nivel_estatal, uuid_legado, created_at from core.indicador limit 1') = 'OK'
    and (select count(*) from information_schema.column_privileges where table_schema='core' and table_name='indicador' and grantee='anon' and privilege_type='SELECT') = 27, '');

  ---------------------------------------------------------------- R: fn_guardar_indicador conserva lo de siempre
  perform pg_temp.yo(ad);
  r := pg_temp.intenta((format($q$select api.fn_guardar_indicador(%L)$q$, (base || completo || '{"id":"B2-R1","nombre":"B2 alta normal"}')::text)));
  perform pg_temp.reg('R01 el Administrador da de alta y edita en borrador (sin envio)', r = 'OK'
    and pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-R1","nombre":"B2 alta normal editada"}')$q$) = 'OK', r);
  perform pg_temp.yo(ad);
  perform pg_temp.reg('R02 el Administrador no aprueba ni da de baja (42501)',
    pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-R1","estatus_aprobado":true}')$q$) like '42501%'
    and pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-R1","activo":false}')$q$) like '42501%', '');
  perform pg_temp.yo(ad);
  perform pg_temp.reg('R03 una clave que no existe en el modelo se rechaza (22023)',
    pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-R1","campo_inventado":1}')$q$) like '22023%', '');
  perform pg_temp.yo(ca);
  perform pg_temp.reg('R04 el Capturista no escribe indicadores (42501)',
    pg_temp.intenta($q$select api.fn_guardar_indicador('{"id":"B2-R1","nombre":"x"}')$q$) like '42501%', '');
  perform pg_temp.yo(ti);
  perform pg_temp.reg('R05 sin tendencia ni meta no se aprueba (23514), igual que antes',
    pg_temp.intenta(format($q$select api.fn_guardar_indicador(%L)$q$, (base || '{"id":"B2-R2","nombre":"B2 sin meta","estatus_aprobado":true}')::text)) like '23514%', '');

  ---------------------------------------------------------------- C: el auxiliar de requisitos
  perform pg_temp.sin_identidad();
  if has_function_privilege(current_user, 'core.indicador_faltantes_envio(core.indicador)', 'execute') then
    perform pg_temp.reg('C01 core.indicador_faltantes_envio: vacio para un completo, 5 faltantes para uno vacio, 1 para «por_definir»',
      (select cardinality(core.indicador_faltantes_envio(i)) from core.indicador i where id = 'B2-R1') = 0
      and (select cardinality(core.indicador_faltantes_envio(i)) from core.indicador i where id = 'B2-F7') = 5
      and (select core.indicador_faltantes_envio(i) from core.indicador i where id = 'B2-F6') = array['tipo de meta definido (no «por definir»)'], '');
  else
    -- quien corre la prueba no es el dueno: el auxiliar esta cerrado a todos (A04); su logica ya se probo por E05-E16
    perform pg_temp.reg('C01 (omitida en esta conexion: no es el dueno de la funcion; su logica la cubren E05-E16)', true, 'sin permiso de ejecucion, como debe ser');
  end if;
end $$;

select n, case when ok then 'PASA' else 'FALLA' end as resultado, caso, detalle from resultados order by n;
select count(*) filter (where ok) as pasan, count(*) filter (where not ok) as fallan from resultados;
do $$ begin
  if exists (select 1 from resultados where not ok) then raise exception 'Hay pruebas del Bloque 2 (263) que fallan'; end if;
end $$;
rollback;
