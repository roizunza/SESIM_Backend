-- Prueba de la REVERSIÓN de la 261 en una base LOCAL (NUNCA la VM). Se corre DESPUÉS de aplicar la 261 y luego su reversión.
-- Comprueba que anon recupera exactamente lo que concedía la 215. Cada comprobación imprime "OK" o "FALLA". Termina en ROLLBACK.
\set ON_ERROR_STOP on
\pset tuples_only on
begin;

do $prueba$
declare
  adm uuid := gen_random_uuid(); cap uuid := gen_random_uuid();
  ind text; uni text; per int; n int; n2 int; ok boolean; cm text; cu text;
begin
  insert into auth.users (id, email) values (cap, 'cap@prueba.local'), (adm, 'adm@prueba.local');
  insert into core.perfil (id_usuario, nombre, rol) values (cap, 'Capturista de prueba', 'capturista'), (adm, 'Admin de prueba', 'administrador');
  select id into ind from core.indicador where estatus_aprobado and activo order by id limit 1;
  select id into uni from core.unidad_territorial where nivel = 'municipio' order by id limit 1;
  insert into core.periodo (anio, etiqueta, tipo_periodo) values (2099, 'PRUEBA-261', 'anual') returning id into per;
  insert into core.medicion_indicador (id_indicador, id_unidad, id_periodo, usuario_captura, usuario_validacion, fecha_validacion, valor, estado)
    values (ind, uni, per, cap, adm, now(), 55, 'vigente_publico');
  insert into core.medicion_indicador (id_indicador, id_unidad, id_periodo, usuario_captura, valor, estado)
    values (ind, (select id from core.unidad_territorial where nivel = 'municipio' order by id offset 1 limit 1), per, cap, 12, 'borrador');

  set local role anon;
  select count(*) into n from api.medicion_publica where id_periodo = per;
  select count(*) into n2 from api.umbral_publico;
  reset role;
  raise notice '% R1 anon vuelve a leer la medición vigente_publico de prueba (%) y los umbrales (%), y NO ve el borrador', case when n = 1 and n2 >= 1 then 'OK' else 'FALLA' end, n, n2;

  set local role anon;
  select count(*) into n from api.medicion_publica;
  reset role;
  raise notice '% R2 anon solo ve filas vigente_publico (% filas visibles; todas con estado vigente_publico)', case when n = (select count(*) from core.medicion_indicador where estado = 'vigente_publico') then 'OK' else 'FALLA' end, n;

  -- R3 permisos por columna: no ve usuario_captura ni usuario_validacion
  set local role anon;
  begin perform usuario_captura from core.medicion_indicador; ok := false; exception when insufficient_privilege then ok := true; end;
  reset role;
  raise notice '% R3 anon sigue sin poder leer usuario_captura de la tabla base (permiso por columna)', case when ok then 'OK' else 'FALLA' end;
  set local role anon;
  begin perform id_usuario from core.umbral_semaforo; ok := false; exception when insufficient_privilege then ok := true; end;
  reset role;
  raise notice '% R3b anon sigue sin poder leer id_usuario de core.umbral_semaforo', case when ok then 'OK' else 'FALLA' end;

  select count(*) into n from information_schema.column_privileges where grantee = 'anon' and privilege_type = 'SELECT' and table_schema = 'core' and table_name = 'medicion_indicador';
  select count(*) into n2 from information_schema.column_privileges where grantee = 'anon' and privilege_type = 'SELECT' and table_schema = 'core' and table_name = 'umbral_semaforo';
  raise notice '% R4 anon tiene SELECT en 9 columnas de medicion_indicador (%) y 6 de umbral_semaforo (%)', case when n = 9 and n2 = 6 then 'OK' else 'FALLA' end, n, n2;

  select count(*) into n from pg_policy where polrelid = 'core.medicion_indicador'::regclass and polname = 'medicion_select_publico' and pg_get_expr(polqual, polrelid) = '(estado = ''vigente_publico''::text)';
  select count(*) into n2 from pg_policy where polrelid = 'core.umbral_semaforo'::regclass and polname = 'umbral_select_publico';
  raise notice '% R5 vuelven las dos políticas públicas (medicion_select_publico: %, umbral_select_publico: %)', case when n = 1 and n2 = 1 then 'OK' else 'FALLA' end, n, n2;

  select obj_description('api.medicion_publica'::regclass, 'pg_class'), obj_description('api.umbral_publico'::regclass, 'pg_class') into cm, cu;
  raise notice '% R6 comentarios originales restituidos', case when cm = 'Mediciones publicadas (vigente_publico) para el dashboard publico; sin capturista ni validador.' and cu = 'Umbrales del semaforo para lectura publica (sin datos de usuario).' then 'OK' else 'FALLA' end;

  perform set_config('request.jwt.claim.sub', adm::text, false);
  set local role authenticated;
  select count(*) into n from api.medicion_publica where id_periodo = per;
  reset role;
  raise notice '% R7 el Administrador sigue viendo la medición publicada de prueba (% fila; el borrador ajeno no se le muestra, como antes de la 261)', case when n = 1 then 'OK' else 'FALLA' end, n;
  perform set_config('request.jwt.claim.sub', '', false);
end
$prueba$;

rollback;
