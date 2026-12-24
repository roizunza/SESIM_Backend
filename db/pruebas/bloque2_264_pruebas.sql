-- Bloque 2 · Paso 3A (23-dic-2026) -- Pruebas de la migracion 264: api.fn_reporte_devoluciones (R4 «Devoluciones y plazos» del Auditor). Contra la base REAL del ambiente.
--   A  estructura, solo lectura por construccion y permisos (sin cambios al DER)
--   B  quien puede llamarla: SOLO el Auditor; el resto recibe 42501 (el rol se revisa ANTES que los parametros)
--   C  contenido: capas e instrumentos (los 5 estados del seguimiento, «vencida» al vuelo, sin seguimiento), indicadores (nota sin plazo), mediciones (desde la 265), exclusiones
--   F  filtros: tipo, fechas incluyentes en hora de Ciudad de Mexico, parametros invalidos
--   L  solo lectura de verdad: no cambia core.rechazo_seguimiento ni core.bitacora_cambio, y corre en una transaccion de SOLO LECTURA
-- Independiente del contenido de la base: crea sus propios objetos (B4-*) y sus propias cuentas, y solo cuenta lo suyo.
-- Todo corre dentro de una transaccion que termina en ROLLBACK.
-- ADAPTADA el 23-dic-2026 (Bloque 3, migracion 265): el reporte ahora incluye las devoluciones de MEDICIONES (C01, C02, C03, F10, F11, F12, F15; B09 usa un tipo invalido distinto).
-- Las cifras que cambian son las de esos casos; el resto de la suite no se toco. Correr DESPUES de aplicar la 265.
--
-- Uso:  psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f db/pruebas/bloque2_264_pruebas.sql      (o ./scripts/pruebas-bloque2-r4.sh)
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
-- valor escalar de una consulta (texto); si falla, 'ERR sqlstate'
create function pg_temp.val(q text) returns text language plpgsql as $$
declare v text; begin execute q into v; return v; exception when others then return 'ERR ' || sqlstate; end $$;
create function pg_temp.cuenta(q text) returns bigint language plpgsql as $$
declare n bigint; begin
  begin execute 'select count(*) from (' || q || ') x' into n; exception when others then return -1; end; return n; end $$;
-- Anota un resultado SIN tocar la identidad en curso (la tabla temporal admite escribir a cualquier rol). Los casos que leen tablas
-- internas llaman antes a pg_temp.sin_identidad().
create function pg_temp.reg(c text, ok boolean, d text) returns void language plpgsql as $$
begin
  insert into resultados(caso, ok, detalle) values (c, coalesce(ok, false), d);
end $$;
grant all on pg_temp.resultados to public;
grant all on sequence pg_temp.resultados_n_seq to public;

-- huella de lo que el reporte NO debe tocar (se calcula como duenio, sin identidad)
create function pg_temp.huella_seguimiento() returns text language sql as $$
  select md5(coalesce(string_agg(to_jsonb(s)::text, '|' order by s.id_dictamen), '')) from core.rechazo_seguimiento s $$;
create function pg_temp.n_bitacora() returns bigint language sql as $$ select count(*) from core.bitacora_cambio $$;

insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000b4a01', 'b4.adm@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b4a02', 'b4.tit@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b4a03', 'b4.cap@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b4a04', 'b4.aud@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b4a05', 'b4.sinperfil@prueba.mx'),
 ('00000000-0000-0000-0000-0000000b4a06', 'b4.aud.baja@prueba.mx');
insert into core.perfil (id_usuario, nombre, rol, activo) values
 ('00000000-0000-0000-0000-0000000b4a01', 'B4 Administrador', 'administrador', true),
 ('00000000-0000-0000-0000-0000000b4a02', 'B4 Titular',       'administrador_titular', true),
 ('00000000-0000-0000-0000-0000000b4a03', 'B4 Capturista',    'capturista', true),
 ('00000000-0000-0000-0000-0000000b4a04', 'B4 Auditor',       'auditor', true),
 ('00000000-0000-0000-0000-0000000b4a06', 'B4 Auditor de baja', 'auditor', false);

do $$
declare
  ad uuid := '00000000-0000-0000-0000-0000000b4a01'; ti uuid := '00000000-0000-0000-0000-0000000b4a02';
  ca uuid := '00000000-0000-0000-0000-0000000b4a03'; au uuid := '00000000-0000-0000-0000-0000000b4a04';
  sp uuid := '00000000-0000-0000-0000-0000000b4a05'; ab uuid := '00000000-0000-0000-0000-0000000b4a06';
  hoy date := core.hoy_mx();
  v_eje int; v_sector text; v_fuente int;
  base jsonb; completo jsonb;
  d1 uuid; d2 uuid; d3 uuid; d4 uuid; d5 uuid; d6 uuid;
  r text; n bigint; h1 text; h2 text; b1 bigint; b2 bigint; v_prev timestamptz; v_ok boolean; v_row record;
  v_inst record; v_capa record;
begin
  select id_eje, id_sector, id_fuente into v_eje, v_sector, v_fuente from core.indicador order by id limit 1;
  base := jsonb_build_object('id_eje', v_eje, 'id_sector', v_sector, 'id_fuente', v_fuente, 'nivel_mir', 'Propósito');
  completo := jsonb_build_object('tendencia', 'Ascendente', 'valor_meta', 10, 'unidad_medida', 'unidades', 'base_medicion', 'Base de prueba',
                                 'frecuencia_medicion', 'anual', 'tipo_meta', 'absoluta');

  ---------------------------------------------------------------- A: ESTRUCTURA, SOLO LECTURA Y PERMISOS
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('A01 existe api.fn_reporte_devoluciones(date, date, text) y devuelve 15 columnas',
    to_regprocedure('api.fn_reporte_devoluciones(date,date,text)') is not null
    and (select cardinality(array_remove(array_agg(m), 'i')) from pg_proc p, unnest(p.proargmodes) m
          where p.oid = 'api.fn_reporte_devoluciones(date,date,text)'::regprocedure and m = 't') = 15, '');
  perform pg_temp.reg('A02 es SECURITY DEFINER, STABLE y con search_path fijo (core, public)',
    (select p.prosecdef and p.provolatile = 's' and p.proconfig @> array['search_path=core, public']
       from pg_proc p where p.oid = 'api.fn_reporte_devoluciones(date,date,text)'::regprocedure), '');
  perform pg_temp.reg('A03 su codigo no llama a core.vencer_rechazos ni contiene INSERT/UPDATE/DELETE',
    (select p.prosrc !~* 'vencer_rechazos' and p.prosrc !~* '\m(insert|update|delete|truncate)\M'
       from pg_proc p where p.oid = 'api.fn_reporte_devoluciones(date,date,text)'::regprocedure), '');
  perform pg_temp.reg('A04 permisos: authenticated la ejecuta; anon y public no',
    has_function_privilege('authenticated','api.fn_reporte_devoluciones(date,date,text)','execute')
    and not has_function_privilege('anon','api.fn_reporte_devoluciones(date,date,text)','execute')
    and not has_function_privilege('public','api.fn_reporte_devoluciones(date,date,text)','execute'), '');
  perform pg_temp.reg('A05 sin cambios al DER: core.rechazo_seguimiento sigue con 9 columnas, core.dictamen con 9 y core.indicador con 29 (27 + 2 de la 263)',
    (select count(*) from information_schema.columns where table_schema='core' and table_name='rechazo_seguimiento') = 9
    and (select count(*) from information_schema.columns where table_schema='core' and table_name='dictamen') = 9
    and (select count(*) from information_schema.columns where table_schema='core' and table_name='indicador') = 29, '');
  perform pg_temp.reg('A06 no hay una segunda version de la funcion (una sola firma) y api.fn_pendientes_rechazo sigue existiendo y llamando a vencer_rechazos',
    (select count(*) from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'fn_reporte_devoluciones') = 1
    and (select prosrc ~* 'vencer_rechazos' from pg_proc where oid = 'api.fn_pendientes_rechazo(boolean)'::regprocedure), '');

  ---------------------------------------------------------------- fixtures
  -- indicador devuelto por las funciones reales (263): lo crea el Administrador, lo envia, el Titular lo devuelve
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_guardar_indicador(%L)$q$, (base || completo || '{"id":"B4-I1","nombre":"B4 indicador"}')::text));
  perform pg_temp.reg('F00a el Administrador crea el indicador de prueba B4-I1', r = 'OK', r);
  r := pg_temp.intenta($q$select api.fn_enviar_indicador_revision('B4-I1')$q$);
  perform pg_temp.reg('F00b ... y lo envia a revision', r = 'OK', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_rechazar_indicador('B4-I1', 'Nota B4 indicador')$q$);
  perform pg_temp.reg('F00c ... y el Titular lo devuelve con nota (esa fila de core.dictamen la escribe la 263, no la prueba)', r = 'OK', r);
  perform pg_temp.sin_identidad();

  -- dictamenes de capas e instrumentos con ids inventados (sin bitacora no se crea seguimiento solo: lo ponemos a mano)
  insert into core.dictamen (objeto_tipo, objeto_id, decision, estado_previo, estado_nuevo, comentario, id_usuario, fecha) values
    ('capa',        'B4-CAPA-P',  'rechazar', 'revision', 'borrador', 'Motivo B4 pendiente',    ti, now() - interval '2 days'),
    ('capa',        'B4-CAPA-V',  'rechazar', 'revision', 'borrador', 'Motivo B4 vence al vuelo', ti, now() - interval '3 days'),
    ('instrumento', 'B4-INST-R',  'rechazar', 'revision', 'borrador', 'Motivo B4 retomada',     ti, now() - interval '4 days'),
    ('capa',        'B4-CAPA-A',  'rechazar', 'revision', 'borrador', 'Motivo B4 atendida',     ti, now() - interval '5 days'),
    ('instrumento', 'B4-INST-D',  'rechazar', 'revision', 'borrador', 'Motivo B4 descartada',   ti, now() - interval '6 days'),
    ('capa',        'B4-CAPA-VG', 'rechazar', 'revision', 'borrador', 'Motivo B4 vencida guardada', ti, now() - interval '30 days'),
    ('capa',        'B4-CAPA-S',  'rechazar', 'revision', 'borrador', 'Motivo B4 sin seguimiento', ti, now() - interval '7 days'),
    -- para los filtros de fecha (hora de Ciudad de Mexico: 23:30 del 20-feb y 00:30 del 21-feb son dias distintos aunque haya una hora entre ellos)
    ('capa',        'B4-CAPA-F1', 'rechazar', 'revision', 'borrador', 'Motivo B4 20-feb 23:30',  ti, timestamptz '2026-02-20 23:30:00-06'),
    ('capa',        'B4-CAPA-F2', 'rechazar', 'revision', 'borrador', 'Motivo B4 21-feb 00:30',  ti, timestamptz '2026-02-21 00:30:00-06'),
    ('instrumento', 'B4-INST-F3', 'rechazar', 'revision', 'borrador', 'Motivo B4 5-mar',         ti, timestamptz '2026-03-05 10:00:00-06'),
    -- lo que NO es una devolucion de capa, instrumento o indicador
    ('medicion',    'B4-MED',     'rechazar', 'revision', 'borrador', 'Motivo B4 medicion',      ti, now()),
    ('instrumento_normativo', 'B4-NORM', 'rechazar', 'revision', 'borrador', 'Motivo B4 normativo', ti, now()),
    ('capa',        'B4-CAPA-VAL','validar',  'revision', 'vigente_admin', null,                 ti, now()),
    ('capa',        'B4-CAPA-PUB','publicar', 'vigente_admin', 'vigente_publico', null,          ti, now());
  select id into d1 from core.dictamen where objeto_id = 'B4-CAPA-P';
  select id into d2 from core.dictamen where objeto_id = 'B4-CAPA-V';
  select id into d3 from core.dictamen where objeto_id = 'B4-INST-R';
  select id into d4 from core.dictamen where objeto_id = 'B4-CAPA-A';
  select id into d5 from core.dictamen where objeto_id = 'B4-INST-D';
  select id into d6 from core.dictamen where objeto_id = 'B4-CAPA-VG';
  perform pg_temp.reg('F01 el disparador no creo seguimientos solos para los ids de prueba (sin bitacora no hay a quien avisar)',
    (select count(*) from core.rechazo_seguimiento where objeto_id like 'B4-%') = 0, '');
  insert into core.rechazo_seguimiento (id_dictamen, objeto_tipo, objeto_id, id_destinatario, fecha_limite, estado, decidido_en, decidido_por) values
    (d1, 'capa',        'B4-CAPA-P',  ca, core.sumar_dias_habiles(hoy, 3), 'pendiente', null, null),
    (d2, 'capa',        'B4-CAPA-V',  ca, hoy - 3,                          'pendiente', null, null),
    (d3, 'instrumento', 'B4-INST-R',  ad, hoy,                              'retomada',  now(), ca),
    (d4, 'capa',        'B4-CAPA-A',  ca, core.sumar_dias_habiles(hoy, 5), 'atendida',  now(), ca),
    (d5, 'instrumento', 'B4-INST-D',  ad, core.sumar_dias_habiles(hoy, 2), 'descartada', now(), ad),
    (d6, 'capa',        'B4-CAPA-VG', ca, hoy - 10,                         'vencida',   now(), null);

  ---------------------------------------------------------------- B: QUIEN PUEDE LLAMARLA
  perform pg_temp.yo(au);
  r := pg_temp.intenta('select * from api.fn_reporte_devoluciones()');
  perform pg_temp.reg('B01 el Auditor la ejecuta', r = 'OK', r);
  perform pg_temp.yo(ad);
  perform pg_temp.reg('B02 el Administrador recibe 42501', pg_temp.intenta('select * from api.fn_reporte_devoluciones()') like '42501%', '');
  perform pg_temp.yo(ti);
  perform pg_temp.reg('B03 el Titular recibe 42501', pg_temp.intenta('select * from api.fn_reporte_devoluciones()') like '42501%', '');
  perform pg_temp.yo(ca);
  perform pg_temp.reg('B04 el Capturista recibe 42501', pg_temp.intenta('select * from api.fn_reporte_devoluciones()') like '42501%', '');
  perform pg_temp.anonimo();
  r := pg_temp.intenta('select * from api.fn_reporte_devoluciones()');
  perform pg_temp.reg('B05 anon no puede ni ejecutarla (permission denied, 42501)', r like '42501%', r);
  perform pg_temp.yo(sp);
  perform pg_temp.reg('B06 una cuenta autenticada SIN perfil recibe 42501', pg_temp.intenta('select * from api.fn_reporte_devoluciones()') like '42501%', '');
  perform pg_temp.yo(ab);
  perform pg_temp.reg('B07 un Auditor dado de baja (perfil inactivo) recibe 42501', pg_temp.intenta('select * from api.fn_reporte_devoluciones()') like '42501%', '');
  perform pg_temp.yo(null);
  perform pg_temp.reg('B08 «authenticated» sin identidad (token sin sub) recibe 42501', pg_temp.intenta('select * from api.fn_reporte_devoluciones()') like '42501%', '');
  perform pg_temp.yo(ca);
  perform pg_temp.reg('B09 el rol se revisa ANTES que los parametros: el Capturista con un tipo invalido recibe 42501, no 22023',
    pg_temp.intenta($q$select * from api.fn_reporte_devoluciones(null, null, 'x')$q$) like '42501%', '');

  ---------------------------------------------------------------- C: CONTENIDO (como Auditor)
  perform pg_temp.yo(au);
  perform pg_temp.reg('C01 sin filtros salen las 12 devoluciones de prueba (11 + la de medicion, que desde la 265 si se incluye)',
    pg_temp.cuenta('select 1 from api.fn_reporte_devoluciones() where objeto_id like ''B4-%''') = 12, 'cuenta=' || pg_temp.cuenta('select 1 from api.fn_reporte_devoluciones() where objeto_id like ''B4-%'''));
  perform pg_temp.reg('C02 por tipo: 7 capas, 3 instrumentos, 1 indicador, 1 medicion (265)',
    pg_temp.cuenta('select 1 from api.fn_reporte_devoluciones() where objeto_id like ''B4-%'' and tipo = ''capa''') = 7
    and pg_temp.cuenta('select 1 from api.fn_reporte_devoluciones() where objeto_id like ''B4-%'' and tipo = ''instrumento''') = 3
    and pg_temp.cuenta('select 1 from api.fn_reporte_devoluciones() where objeto_id like ''B4-%'' and tipo = ''indicador''') = 1
    and pg_temp.cuenta('select 1 from api.fn_reporte_devoluciones() where objeto_id like ''B4-%'' and tipo = ''medicion''') = 1, '');
  perform pg_temp.reg('C03 los instrumentos normativos y los dictamenes que no son «rechazar» NO salen; la MEDICION si (desde la 265) y sin seguimiento sale «sin_seguimiento»',
    pg_temp.cuenta('select 1 from api.fn_reporte_devoluciones() where objeto_id in (''B4-NORM'',''B4-CAPA-VAL'',''B4-CAPA-PUB'')') = 0
    and pg_temp.cuenta('select 1 from api.fn_reporte_devoluciones() where objeto_id = ''B4-MED'' and tipo = ''medicion'' and estado = ''sin_seguimiento''') = 1
    and pg_temp.cuenta('select 1 from api.fn_reporte_devoluciones() where tipo not in (''capa'',''instrumento'',''indicador'',''medicion'')') = 0, '');

  -- C10..: capa con plazo corriendo
  perform pg_temp.reg('C10 capa pendiente: estado pendiente, 3 dias habiles restantes, fecha limite = 3 dias habiles despues de hoy',
    pg_temp.val($q$select estado || '|' || dias_habiles_restantes || '|' || (fecha_limite = core.sumar_dias_habiles(core.hoy_mx(), 3)) from api.fn_reporte_devoluciones() where objeto_id = 'B4-CAPA-P'$q$) = 'pendiente|3|true',
    pg_temp.val($q$select estado || '|' || dias_habiles_restantes || '|' || (fecha_limite = core.sumar_dias_habiles(core.hoy_mx(), 3)) from api.fn_reporte_devoluciones() where objeto_id = 'B4-CAPA-P'$q$));
  perform pg_temp.reg('C11 trae el motivo, quien devolvio y a quien se devolvio',
    pg_temp.val($q$select motivo || '|' || devuelto_por || '|' || destinatario || '|' || (id_destinatario = '00000000-0000-0000-0000-0000000b4a03') from api.fn_reporte_devoluciones() where objeto_id = 'B4-CAPA-P'$q$)
      = 'Motivo B4 pendiente|B4 Titular|B4 Capturista|true',
    pg_temp.val($q$select motivo || '|' || devuelto_por || '|' || destinatario from api.fn_reporte_devoluciones() where objeto_id = 'B4-CAPA-P'$q$));
  perform pg_temp.reg('C12 la fecha de la devolucion es la del dictamen (hace 2 dias)',
    pg_temp.val($q$select (devuelto_en = now() - interval '2 days')::text from api.fn_reporte_devoluciones() where objeto_id = 'B4-CAPA-P'$q$) = 'true', '');
  perform pg_temp.reg('C13 VENCIDA AL VUELO: la tabla aun dice «pendiente» con la fecha limite pasada; el reporte dice «vencida», sin dias restantes, y muestra el estado guardado',
    pg_temp.val($q$select estado || '|' || estado_guardado || '|' || coalesce(dias_habiles_restantes::text, 'nulo') from api.fn_reporte_devoluciones() where objeto_id = 'B4-CAPA-V'$q$) = 'vencida|pendiente|nulo',
    pg_temp.val($q$select estado || '|' || estado_guardado from api.fn_reporte_devoluciones() where objeto_id = 'B4-CAPA-V'$q$));
  perform pg_temp.reg('C14 instrumento retomado con limite hoy: sigue «retomada» con 0 dias habiles restantes (el ultimo dia aun cuenta)',
    pg_temp.val($q$select tipo || '|' || estado || '|' || dias_habiles_restantes || '|' || destinatario from api.fn_reporte_devoluciones() where objeto_id = 'B4-INST-R'$q$) = 'instrumento|retomada|0|B4 Administrador', '');
  perform pg_temp.reg('C15 atendida: sin dias restantes, con quien decidio',
    pg_temp.val($q$select estado || '|' || coalesce(dias_habiles_restantes::text, 'nulo') || '|' || decidido_por from api.fn_reporte_devoluciones() where objeto_id = 'B4-CAPA-A'$q$) = 'atendida|nulo|B4 Capturista', '');
  perform pg_temp.reg('C16 descartada: sin dias restantes aunque la fecha limite sea futura',
    pg_temp.val($q$select estado || '|' || coalesce(dias_habiles_restantes::text, 'nulo') from api.fn_reporte_devoluciones() where objeto_id = 'B4-INST-D'$q$) = 'descartada|nulo', '');
  perform pg_temp.reg('C17 vencida ya anotada: estado y estado guardado coinciden',
    pg_temp.val($q$select estado || '|' || estado_guardado || '|' || coalesce(dias_habiles_restantes::text, 'nulo') from api.fn_reporte_devoluciones() where objeto_id = 'B4-CAPA-VG'$q$) = 'vencida|vencida|nulo', '');
  perform pg_temp.reg('C18 SIN SEGUIMIENTO: la devolucion de una capa sin fila de seguimiento SALE, sin destinatario ni plazo',
    pg_temp.val($q$select estado || '|' || coalesce(id_destinatario::text, 'nulo') || '|' || coalesce(fecha_limite::text, 'nulo') || '|' || coalesce(estado_guardado, 'nulo') || '|' || motivo from api.fn_reporte_devoluciones() where objeto_id = 'B4-CAPA-S'$q$)
      = 'sin_seguimiento|nulo|nulo|nulo|Motivo B4 sin seguimiento', '');
  perform pg_temp.reg('C19 INDICADOR: nota del Titular desde core.dictamen, sin plazo ni destinatario; trae el nombre del indicador',
    pg_temp.val($q$select estado || '|' || motivo || '|' || titulo || '|' || devuelto_por || '|' || coalesce(id_destinatario::text, 'nulo') || '|' || coalesce(fecha_limite::text, 'nulo') || '|' || coalesce(dias_habiles_restantes::text, 'nulo') from api.fn_reporte_devoluciones() where objeto_id = 'B4-I1'$q$)
      = 'sin_plazo|Nota B4 indicador|B4 indicador|B4 Titular|nulo|nulo|nulo', '');
  perform pg_temp.reg('C20 los objetos de prueba con ids inventados salen con titulo nulo (no inventa nombres)',
    pg_temp.val($q$select coalesce(titulo, 'nulo') from api.fn_reporte_devoluciones() where objeto_id = 'B4-CAPA-P'$q$) = 'nulo', '');
  -- titulo real de un instrumento y de una capa que existan en la base (si el ambiente no tiene, se omite)
  perform pg_temp.sin_identidad();
  select i.id, i.nombre into v_inst from core.instrumento_origen i order by i.id limit 1;
  select c.id, c.titulo into v_capa from core.capa c order by c.id limit 1;
  if v_inst.id is not null then
    insert into core.dictamen (objeto_tipo, objeto_id, decision, estado_previo, estado_nuevo, comentario, id_usuario, fecha)
      values ('instrumento', v_inst.id, 'rechazar', 'revision', 'borrador', 'Motivo B4 instrumento real', ti, now() - interval '1 day');
    perform pg_temp.yo(au);
    perform pg_temp.reg('C21 el instrumento real sale con su nombre como titulo',
      pg_temp.val(format($q$select titulo from api.fn_reporte_devoluciones() where motivo = 'Motivo B4 instrumento real' and objeto_id = %L$q$, v_inst.id)) is not distinct from v_inst.nombre, '');
  else
    perform pg_temp.reg('C21 (omitida: el ambiente no tiene instrumentos)', true, '');
  end if;
  perform pg_temp.sin_identidad();
  if v_capa.id is not null then
    insert into core.dictamen (objeto_tipo, objeto_id, decision, estado_previo, estado_nuevo, comentario, id_usuario, fecha)
      values ('capa', v_capa.id, 'rechazar', 'revision', 'borrador', 'Motivo B4 capa real', ti, now() - interval '1 day');
    perform pg_temp.yo(au);
    perform pg_temp.reg('C22 la capa real sale con su titulo',
      pg_temp.val(format($q$select titulo from api.fn_reporte_devoluciones() where motivo = 'Motivo B4 capa real' and objeto_id = %L$q$, v_capa.id)) is not distinct from v_capa.titulo, '');
  else
    perform pg_temp.reg('C22 (omitida: el ambiente no tiene capas)', true, '');
  end if;
  perform pg_temp.yo(au);
  v_ok := true; v_prev := null;
  for v_row in select devuelto_en from api.fn_reporte_devoluciones() loop
    if v_prev is not null and v_row.devuelto_en > v_prev then v_ok := false; end if;
    v_prev := v_row.devuelto_en;
  end loop;
  perform pg_temp.reg('C23 el orden es la devolucion mas reciente primero', v_ok, '');

  ---------------------------------------------------------------- F: FILTROS
  perform pg_temp.yo(au);
  perform pg_temp.reg('F10 tipo = capa: solo capas (7); instrumento: 3; indicador: 1; medicion: 1 (265)',
    pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones(null, null, 'capa') where objeto_id like 'B4-%'$q$) = 7
    and pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones(null, null, 'instrumento') where objeto_id like 'B4-%'$q$) = 3
    and pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones(null, null, 'indicador') where objeto_id like 'B4-%'$q$) = 1
    and pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones(null, null, 'medicion') where objeto_id like 'B4-%'$q$) = 1
    and pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones(null, null, 'capa') where tipo <> 'capa'$q$) = 0, '');
  perform pg_temp.reg('F11 un tipo en blanco equivale a «todos»', 
    pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones(null, null, '  ') where objeto_id like 'B4-%'$q$) = 12, '');
  perform pg_temp.reg('F12 un tipo invalido (instrumento_normativo, CAPA, otro) se rechaza con 22023, no se ignora; «medicion» ya es valido desde la 265',
    pg_temp.intenta($q$select * from api.fn_reporte_devoluciones(null, null, 'instrumento_normativo')$q$) like '22023%'
    and pg_temp.intenta($q$select * from api.fn_reporte_devoluciones(null, null, 'medicion')$q$) = 'OK'
    and pg_temp.intenta($q$select * from api.fn_reporte_devoluciones(null, null, 'CAPA')$q$) like '22023%'
    and pg_temp.intenta($q$select * from api.fn_reporte_devoluciones(null, null, 'x')$q$) like '22023%', '');
  perform pg_temp.reg('F13 las fechas son INCLUYENTES y van en hora de Ciudad de Mexico: el 20-feb solo sale la de las 23:30; el 21-feb solo la de las 00:30',
    pg_temp.val($q$select string_agg(objeto_id, ',' order by objeto_id) from api.fn_reporte_devoluciones('2026-02-20', '2026-02-20') where objeto_id like 'B4-%'$q$) = 'B4-CAPA-F1'
    and pg_temp.val($q$select string_agg(objeto_id, ',' order by objeto_id) from api.fn_reporte_devoluciones('2026-02-21', '2026-02-21') where objeto_id like 'B4-%'$q$) = 'B4-CAPA-F2',
    pg_temp.val($q$select string_agg(objeto_id, ',' order by objeto_id) from api.fn_reporte_devoluciones('2026-02-20', '2026-02-20') where objeto_id like 'B4-%'$q$));
  perform pg_temp.reg('F14 rango: del 1 al 28 de febrero salen las dos de febrero; solo desde el 6 de marzo no sale ninguna de las tres fechadas; solo hasta el 5 de marzo salen las tres',
    pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones('2026-02-01', '2026-02-28') where objeto_id like 'B4-%'$q$) = 2
    and pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones('2026-03-06', null) where objeto_id like 'B4-CAPA-F%' or objeto_id = 'B4-INST-F3'$q$) = 0
    and pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones(null, '2026-03-05') where objeto_id like 'B4-CAPA-F%' or objeto_id = 'B4-INST-F3'$q$) = 3, '');
  perform pg_temp.reg('F15 solo desde una fecha pasada reciente: salen las 9 devoluciones «de hoy hacia atras» (8 + la de medicion, 265); con un rango anterior a todo no sale ninguna de prueba',
    pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones('2026-03-06', null) where objeto_id like 'B4-%'$q$) = 9
    and pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones('2000-01-01', '2000-12-31') where objeto_id like 'B4-%'$q$) = 0, '');
  perform pg_temp.reg('F16 combinar tipo y fechas: capas del 1 al 28 de febrero = 2; instrumentos en ese rango = 0',
    pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones('2026-02-01', '2026-02-28', 'capa') where objeto_id like 'B4-%'$q$) = 2
    and pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones('2026-02-01', '2026-02-28', 'instrumento') where objeto_id like 'B4-%'$q$) = 0, '');
  perform pg_temp.reg('F17 fecha inicial posterior a la final: 22023',
    pg_temp.intenta($q$select * from api.fn_reporte_devoluciones('2026-03-01', '2026-02-01')$q$) like '22023%', '');
  perform pg_temp.reg('F18 llamada con parametros por nombre, como PostgREST (p_desde, p_hasta, p_tipo)',
    pg_temp.cuenta($q$select 1 from api.fn_reporte_devoluciones(p_tipo => 'indicador', p_desde => '2026-01-01') where objeto_id like 'B4-%'$q$) = 1, '');

  ---------------------------------------------------------------- L: SOLO LECTURA DE VERDAD
  perform pg_temp.sin_identidad();
  h1 := pg_temp.huella_seguimiento(); b1 := pg_temp.n_bitacora();
  perform pg_temp.reg('L01 antes de llamar: hay un seguimiento «pendiente» con plazo vencido (el que solo el panel de Devoluciones anotaria como vencido)',
    (select estado from core.rechazo_seguimiento where objeto_id = 'B4-CAPA-V') = 'pendiente', '');
  perform pg_temp.yo(au);
  perform pg_temp.intenta('select * from api.fn_reporte_devoluciones()');
  perform pg_temp.intenta($q$select * from api.fn_reporte_devoluciones('2026-02-01', '2026-02-28', 'capa')$q$);
  perform pg_temp.intenta('select * from api.fn_reporte_devoluciones()');
  perform pg_temp.sin_identidad();
  h2 := pg_temp.huella_seguimiento(); b2 := pg_temp.n_bitacora();
  perform pg_temp.reg('L02 tras llamar al reporte 3 veces, core.rechazo_seguimiento NO cambio (ninguna fila, ningun estado)', h1 = h2, '');
  perform pg_temp.reg('L03 ... y core.bitacora_cambio no recibio ni una fila nueva (' || b1 || ' antes, ' || b2 || ' despues)', b1 = b2, '');
  perform pg_temp.reg('L04 la fila vencida sigue diciendo «pendiente» en la tabla',
    (select estado from core.rechazo_seguimiento where objeto_id = 'B4-CAPA-V') = 'pendiente'
    and (select decidido_en from core.rechazo_seguimiento where objeto_id = 'B4-CAPA-V') is null, '');
  -- contraste: el panel operativo SI anota el vencimiento (lo hace desde la 225); despues el reporte lo ve igual en estado y estado guardado
  perform pg_temp.yo(ad);
  perform pg_temp.intenta('select * from api.fn_pendientes_rechazo(true)');
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('L05 contraste: tras abrir el panel de Devoluciones (fn_pendientes_rechazo) la tabla ya dice «vencida»',
    (select estado from core.rechazo_seguimiento where objeto_id = 'B4-CAPA-V') = 'vencida', '');
  perform pg_temp.yo(au);
  perform pg_temp.reg('L06 y el reporte da el mismo resultado: vencida / vencida (nada cambio para quien lo lee)',
    pg_temp.val($q$select estado || '|' || estado_guardado from api.fn_reporte_devoluciones() where objeto_id = 'B4-CAPA-V'$q$) = 'vencida|vencida', '');
  -- prueba definitiva: dentro de una transaccion de SOLO LECTURA (asi la ejecuta PostgREST) la funcion corre sin error
  perform pg_temp.sin_identidad();
  execute 'set local transaction_read_only = on';
  perform pg_temp.yo(au);
  r := pg_temp.intenta('select * from api.fn_reporte_devoluciones()');
  perform pg_temp.reg('L07 corre completa dentro de una transaccion de SOLO LECTURA (si intentara escribir, fallaria con 25006)', r = 'OK', r);
  r := pg_temp.intenta($q$select * from api.fn_reporte_devoluciones('2026-02-01', '2026-02-28', 'capa')$q$);
  perform pg_temp.reg('L08 ... tambien con filtros', r = 'OK', r);
  perform pg_temp.sin_identidad();
  r := pg_temp.intenta($q$update core.rechazo_seguimiento set estado = 'pendiente' where objeto_id = 'B4-CAPA-V'$q$);
  perform pg_temp.reg('L09 control: dentro de esa misma transaccion una escritura SI falla (25006), o sea que la prueba L07 es valida', r like '25006%', r);
end $$;

select n, case when ok then 'PASA' else 'FALLA' end as resultado, caso, detalle from resultados order by n;
select count(*) filter (where ok) as pasan, count(*) filter (where not ok) as fallan from resultados;
do $$ begin
  if exists (select 1 from resultados where not ok) then raise exception 'Hay pruebas del Bloque 2 (264, R4) que fallan'; end if;
end $$;
rollback;
