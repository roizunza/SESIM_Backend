-- Prueba de la migración 261 en una base LOCAL (copia de pruebas, NUNCA la VM). Se corre DESPUÉS de aplicar la 261 (y de 255–260).
-- Cada comprobación imprime "OK" o "FALLA". Todo se hace dentro de una transacción que termina en ROLLBACK (no deja nada).
-- Siembra una medición vigente_publico y usuarios sintéticos para que la prueba «tenga dientes»: como superusuario SÍ existe la fila que anon ya no debe ver.
-- Cambia de rol con SET LOCAL ROLE (anon / authenticated).
\set ON_ERROR_STOP on
\pset tuples_only on
begin;

do $prueba$
declare
  adm uuid := gen_random_uuid(); cap uuid := gen_random_uuid(); sinperfil uuid := gen_random_uuid();
  ind text; uni text; per int; n int; n2 int; n3 int; k text; ok boolean; t text; objs text[];
  ncat_antes int; nin int;
begin
  insert into auth.users (id, email) values (cap, 'cap@prueba.local'), (adm, 'adm@prueba.local'), (sinperfil, 'sinperfil@prueba.local');
  insert into core.perfil (id_usuario, nombre, rol) values (cap, 'Capturista de prueba', 'capturista'), (adm, 'Admin de prueba', 'administrador');
  select id into ind from core.indicador where estatus_aprobado and activo order by id limit 1;
  select id into uni from core.unidad_territorial where nivel = 'municipio' order by id limit 1;
  insert into core.periodo (anio, etiqueta, tipo_periodo) values (2099, 'PRUEBA-261', 'anual') returning id into per;
  insert into core.medicion_indicador (id_indicador, id_unidad, id_periodo, usuario_captura, usuario_validacion, fecha_validacion, valor, estado)
    values (ind, uni, per, cap, adm, now(), 55, 'vigente_publico');
  insert into core.umbral_semaforo (id_indicador, verde_desde, amarillo_desde, vigente_desde) values (ind, 91, 71, core.hoy_mx());

  -- S1 la siembra tiene dientes (superusuario): hay 1 medición vigente_publico de prueba y 2 umbrales (el global y el de prueba)
  select count(*) into n from core.medicion_indicador where id_periodo = per and estado = 'vigente_publico';
  select count(*) into n2 from core.umbral_semaforo;
  raise notice '% S1 siembra: % medición vigente_publico de prueba y % filas de umbral (superusuario)', case when n = 1 and n2 >= 2 then 'OK' else 'FALLA' end, n, n2;

  ------------------------------------------------------------------------------------------------------------------------------
  -- COMO ANON (visitante sin sesión): cerrado
  ------------------------------------------------------------------------------------------------------------------------------
  objs := array['api.medicion_publica','api.umbral_publico','core.medicion_indicador','core.umbral_semaforo'];
  set local role anon;
  foreach t in array objs loop
    begin
      execute format('select count(*) from %s', t) into n;
      ok := false;
    exception when insufficient_privilege then ok := true; end;
    reset role;
    raise notice '% A1 anon no puede leer %', case when ok then 'OK' else 'FALLA' end, t;
    set local role anon;
  end loop;
  reset role;

  -- A2 sin permisos de SELECT (tabla ni columnas) y sin políticas para anon en las dos tablas base
  select count(*) into n from information_schema.role_table_grants where grantee = 'anon' and privilege_type = 'SELECT'
     and (table_schema, table_name) in (('api','medicion_publica'),('api','umbral_publico'),('core','medicion_indicador'),('core','umbral_semaforo'));
  select count(*) into n2 from information_schema.column_privileges where grantee = 'anon' and privilege_type = 'SELECT'
     and (table_schema, table_name) in (('core','medicion_indicador'),('core','umbral_semaforo'));
  select count(*) into n3 from pg_policy p where p.polrelid in ('core.medicion_indicador'::regclass, 'core.umbral_semaforo'::regclass)
     and (p.polroles = '{0}' or 'anon'::regrole = any(p.polroles::regrole[]));
  raise notice '% A2 anon: % permisos de tabla, % permisos por columna, % políticas sobre las dos tablas (todos deben ser 0)', case when n = 0 and n2 = 0 and n3 = 0 then 'OK' else 'FALLA' end, n, n2, n3;

  ------------------------------------------------------------------------------------------------------------------------------
  -- COMO ANON: lo demás sigue abierto
  ------------------------------------------------------------------------------------------------------------------------------
  select count(*) into nin from core.indicador where activo;
  set local role anon;
  select count(*) into n from api.indicador;
  select count(*) into n2 from (select * from api.indicador) x;  -- select * completo: no debe fallar por columnas
  reset role;
  raise notice '% B1 anon lee api.indicador completo (select *): % filas de % activos', case when n = nin and n2 = nin and nin > 0 then 'OK' else 'FALLA' end, n, nin;

  set local role anon;
  ok := true;
  begin
    perform 1 from api.indicador_eje; perform 1 from api.indicador_instrumento; perform 1 from api.eje_tematico; perform 1 from api.sector;
    perform 1 from api.fuente_informacion; perform 1 from api.periodo; perform 1 from api.capa; perform 1 from api.capa_clases;
    perform 1 from api.capa_indicador; perform 1 from api.capa_vector; perform 1 from api.instrumento_origen; perform 1 from api.matriz_instrumento;
    perform 1 from api.instrumento_normativo; perform 1 from api.relacion_normativa; perform 1 from api.fuente_documental;
    perform 1 from api.unidad_territorial; perform 1 from api.unidad_territorial_geom; perform 1 from api.v_capa_por_municipio;
  exception when others then ok := false; k := sqlerrm; end;
  reset role;
  raise notice '% B2 anon sigue leyendo las 18 vistas públicas de catálogo, capas, instrumentos, periodos y territorio %', case when ok then 'OK' else 'FALLA' end, coalesce(k, '');

  set local role anon;
  select count(*) into n from api.capa;
  select count(*) into n2 from api.capa_indicador;
  select count(*) into n3 from api.unidad_territorial;
  reset role;
  raise notice '% B3 anon ve capas públicas (%), vínculos capa–indicador (%) y unidades territoriales (%)', case when n > 0 and n2 > 0 and n3 > 0 then 'OK' else 'FALLA' end, n, n2, n3;

  ------------------------------------------------------------------------------------------------------------------------------
  -- COMO PERSONAL CON SESIÓN: nada cambió
  ------------------------------------------------------------------------------------------------------------------------------
  select count(*) into n from pg_policy where polrelid = 'core.medicion_indicador'::regclass and polname = 'medicion_select';
  select count(*) into n2 from pg_policy where polrelid = 'core.umbral_semaforo'::regclass and polname = 'umbral_semaforo_select_activos';
  raise notice '% C1 siguen las políticas de lectura de authenticated (medicion_select: %, umbral_semaforo_select_activos: %)', case when n = 1 and n2 = 1 then 'OK' else 'FALLA' end, n, n2;

  select bool_and(has_table_privilege('authenticated', o, 'select')) into ok from unnest(objs) as o;
  raise notice '% C2 authenticated conserva SELECT sobre las 4 relaciones', case when ok then 'OK' else 'FALLA' end;

  perform set_config('request.jwt.claim.sub', adm::text, false);
  set local role authenticated;
  select count(*) into n from api.medicion_publica where id_periodo = per;
  select count(*) into n2 from api.umbral_publico;
  reset role;
  raise notice '% C3 el Administrador ve la medición publicada de prueba (%) y los umbrales (%)', case when n = 1 and n2 >= 2 then 'OK' else 'FALLA' end, n, n2;

  perform set_config('request.jwt.claim.sub', cap::text, false);
  set local role authenticated;
  select count(*) into n from api.medicion_publica where id_periodo = per;
  reset role;
  raise notice '% C4 el Capturista ve la medición publicada de prueba (%)', case when n = 1 then 'OK' else 'FALLA' end, n;

  perform set_config('request.jwt.claim.sub', sinperfil::text, false);
  set local role authenticated;
  select count(*) into n from api.medicion_publica;
  reset role;
  raise notice '% C5 una sesión sin perfil de personal no ve mediciones (%), como antes', case when n = 0 then 'OK' else 'FALLA' end, n;
  perform set_config('request.jwt.claim.sub', '', false);

  ------------------------------------------------------------------------------------------------------------------------------
  -- Sin cambios de estructura
  ------------------------------------------------------------------------------------------------------------------------------
  select count(*) into n from pg_class c where c.oid in ('api.medicion_publica'::regclass, 'api.umbral_publico'::regclass) and 'security_invoker=true' = any(c.reloptions);
  raise notice '% D1 las dos vistas conservan security_invoker=true (% de 2)', case when n = 2 then 'OK' else 'FALLA' end, n;
  select count(*) into n from information_schema.columns where table_schema = 'api' and table_name = 'medicion_publica';
  select count(*) into n2 from information_schema.columns where table_schema = 'api' and table_name = 'umbral_publico';
  raise notice '% D2 columnas de las vistas sin cambio: medicion_publica % (9) y umbral_publico % (6)', case when n = 9 and n2 = 6 then 'OK' else 'FALLA' end, n, n2;
end
$prueba$;

rollback;
