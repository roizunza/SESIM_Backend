-- Prueba de la migración 260 en una base LOCAL (copia de pruebas, NUNCA la VM). Se corre DESPUÉS de aplicar la 259 y la 260.
-- Cada comprobación imprime "OK" o "FALLA". Todo se hace dentro de una transacción que termina en ROLLBACK.
-- Usa la capa vigente DIt05 de la base de pruebas; los usuarios y los textos son sintéticos. Cambia de rol con SET LOCAL ROLE (anon / authenticated).
\set ON_ERROR_STOP on
\pset tuples_only on
begin;

do $prueba$
declare
  ocultas text[] := array['actualizacion_pendiente','ultima_actualizacion','ultima_actualizacion_rechazada','contacto_custodio','id_relacion_capas'];
  cap uuid := gen_random_uuid(); adm uuid := gen_random_uuid(); sinperfil uuid := gen_random_uuid();
  nuevo jsonb := '{"tipo":"singleSymbol","campo":null,"simbolo_unico":{"tipo_geometria":"2","color":"rojo"},"generado_por":"prueba"}';
  base_prop jsonb; n int; n2 int; n3 int; k text; ok boolean; v jsonb; reloptions text[]; vista text;
  cols_api text; cols_core text;
begin
  insert into auth.users (id, email) values (cap, 'cap@prueba.local'), (adm, 'adm@prueba.local'), (sinperfil, 'sinperfil@prueba.local');
  insert into core.perfil (id_usuario, nombre, rol) values (cap, 'Capturista de prueba', 'capturista'), (adm, 'Admin de prueba', 'administrador');
  base_prop := jsonb_build_object('archivo','prueba.gpkg','n_elementos',100,'fecha_corte',to_char(core.hoy_mx(),'YYYY-MM-DD'),'motivo','Actualización de corte',
    'justificacion','Actualización de prueba con justificación suficiente para pasar el mínimo.','columna_id_origen','id','variacion_elementos',0.01,
    'indicadores_agregar','[]'::jsonb,'campos','[]'::jsonb);

  -- Siembra (como superusuario): la capa DIt05 lleva las cinco claves con un texto reconocible
  update core.capa set metadatos_extra = metadatos_extra || jsonb_build_object(
      'actualizacion_pendiente', jsonb_build_object('estado','pendiente','justificacion','TEXTO-SECRETO-PRUEBA'),
      'ultima_actualizacion', jsonb_build_object('motivo','TEXTO-SECRETO-PRUEBA'),
      'ultima_actualizacion_rechazada', jsonb_build_object('comentario','TEXTO-SECRETO-PRUEBA'),
      'contacto_custodio', 'TEXTO-SECRETO-PRUEBA@prueba.local',
      'id_relacion_capas', 'TEXTO-SECRETO-PRUEBA')
   where id = 'DIt05';

  -- Z1 la vista conserva las 20 columnas de core.capa, con el mismo nombre, tipo y orden
  select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' order by a.attnum) into cols_api
    from pg_attribute a where a.attrelid = 'api.capa'::regclass and a.attnum > 0 and not a.attisdropped;
  select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' order by a.attnum) into cols_core
    from pg_attribute a where a.attrelid = 'core.capa'::regclass and a.attnum > 0 and not a.attisdropped;
  select count(*) into n from pg_attribute a where a.attrelid = 'api.capa'::regclass and a.attnum > 0 and not a.attisdropped;
  raise notice '% Z1 api.capa tiene % columnas y son iguales (nombre, tipo, orden) a las de core.capa', case when n = 20 and cols_api = cols_core then 'OK' else 'FALLA' end, n;

  -- Z2 sigue siendo security_invoker y la definición menciona las cinco claves
  select c.reloptions into reloptions from pg_class c where c.oid = 'api.capa'::regclass;
  vista := pg_get_viewdef('api.capa'::regclass);
  raise notice '% Z2 api.capa conserva security_invoker=true (opciones: %)', case when 'security_invoker=true' = any(reloptions) then 'OK' else 'FALLA' end, reloptions;
  raise notice '% Z2b la definición nombra las cinco claves ocultas', case when (select bool_and(vista like '%' || o.clave || '%') from unnest(ocultas) as o(clave)) then 'OK' else 'FALLA' end;

  -- Z3 permisos: anon y authenticated solo leen (SELECT); no se agregó ni se quitó nada
  select count(*) into n from information_schema.role_table_grants where table_schema = 'api' and table_name = 'capa' and grantee in ('anon','authenticated') and privilege_type = 'SELECT';
  select count(*) into n2 from information_schema.role_table_grants where table_schema = 'api' and table_name = 'capa' and grantee in ('anon','authenticated') and privilege_type <> 'SELECT';
  raise notice '% Z3 anon y authenticated tienen SELECT (% permisos) y ningún otro permiso (% extra)', case when n = 2 and n2 = 0 then 'OK' else 'FALLA' end, n, n2;

  -- Z4 la siembra tiene dientes: en core.capa (superusuario) la capa DIt05 sí trae las cinco claves
  select count(*) into n from core.capa where id = 'DIt05' and metadatos_extra ?& ocultas;
  raise notice '% Z4 siembra: core.capa DIt05 trae las cinco claves (visto como superusuario)', case when n = 1 then 'OK' else 'FALLA' end;

  ------------------------------------------------------------------------------------------------------------------------------
  -- COMO ANON (visitante sin sesión)
  ------------------------------------------------------------------------------------------------------------------------------
  set local role anon;
  select current_user into k;
  select count(*) into n from api.capa;
  select count(*) into n2 from core.capa;
  raise notice '% A1 anon: api.capa devuelve las mismas capas que core.capa le deja ver (% = %, rol %)', case when n = n2 and n > 0 and k = 'anon' then 'OK' else 'FALLA' end, n, n2, k;

  select count(*) into n from api.capa a where a.estatus <> 'vigente_publico' or not a.activo;
  raise notice '% A2 anon: solo ve capas vigente_publico y activas (no vigentes: %)', case when n = 0 then 'OK' else 'FALLA' end, n;

  select count(*) into n from api.capa a where a.metadatos_extra ?| ocultas;
  raise notice '% A3 anon: ninguna capa trae alguna de las cinco claves (capas con alguna: %)', case when n = 0 then 'OK' else 'FALLA' end, n;

  select count(*) into n from api.capa a where a.metadatos_extra::text like '%TEXTO-SECRETO-PRUEBA%';
  raise notice '% A4 anon: el texto sembrado no aparece en ninguna parte de metadatos_extra (apariciones: %)', case when n = 0 then 'OK' else 'FALLA' end, n;

  -- el resto de claves queda exactamente igual: lo de core.capa sin las cinco claves = lo de api.capa
  select count(*) into n from api.capa a join core.capa c using (id) where a.metadatos_extra is distinct from (c.metadatos_extra - ocultas);
  raise notice '% A5 anon: metadatos_extra de la vista = el de core.capa sin las cinco claves, en todas las capas (diferencias: %)', case when n = 0 then 'OK' else 'FALLA' end, n;

  -- las demás columnas son idénticas
  select count(*) into n from api.capa a join core.capa c using (id) where (to_jsonb(a) - 'metadatos_extra') is distinct from (to_jsonb(c) - 'metadatos_extra');
  raise notice '% A6 anon: las otras 19 columnas son idénticas a core.capa (capas con diferencias: %)', case when n = 0 then 'OK' else 'FALLA' end, n;

  -- cada clave que sigue siendo pública aparece en el mismo número de capas que en core.capa
  ok := true; n3 := 0;
  for k in select distinct jsonb_object_keys(c.metadatos_extra) from core.capa c where c.estatus = 'vigente_publico' and c.activo loop
    if k = any(ocultas) then continue; end if;
    select count(*) into n from api.capa a where a.metadatos_extra ? k;
    select count(*) into n2 from core.capa c where c.metadatos_extra ? k;
    n3 := n3 + 1;
    if n <> n2 then ok := false; end if;
  end loop;
  raise notice '% A7 anon: las % claves públicas restantes aparecen en tantas capas como en core.capa', case when ok and n3 >= 9 then 'OK' else 'FALLA' end, n3;

  -- las claves que usa el visor público siguen llegando (lectura del código del front: categoria, fuente_origen, fecha_corte, periodicidad, linaje, escala, denominador_escala, sistema_coordenadas, custodio)
  select count(*) into n from api.capa a where a.id = 'DIt05' and a.metadatos_extra ?& array['categoria','custodio','fuente_origen','fecha_corte','periodicidad','linaje','sistema_coordenadas','restriccion_uso'];
  raise notice '% A8 anon: la capa DIt05 conserva las claves que muestra la ficha pública', case when n = 1 then 'OK' else 'FALLA' end;

  -- consultas al estilo PostgREST: filtrar o proyectar por una clave oculta no devuelve nada
  select count(*) into n from api.capa a where a.metadatos_extra ->> 'contacto_custodio' = 'TEXTO-SECRETO-PRUEBA@prueba.local';
  select count(*) into n2 from api.capa a where a.metadatos_extra ? 'ultima_actualizacion' or a.metadatos_extra ? 'actualizacion_pendiente';
  select count(*) into n3 from api.capa a where a.metadatos_extra -> 'contacto_custodio' is not null;
  raise notice '% A9 anon: filtrar o proyectar por una clave oculta no devuelve filas (%, %, %)', case when n + n2 + n3 = 0 then 'OK' else 'FALLA' end, n, n2, n3;

  -- anon no puede escribir en la vista
  begin update api.capa set titulo = titulo where id = 'DIt05'; raise notice 'FALLA A10a anon pudo actualizar api.capa';
  exception when insufficient_privilege then raise notice 'OK A10a anon no puede actualizar api.capa'; end;
  begin delete from api.capa where id = 'DIt05'; raise notice 'FALLA A10b anon pudo borrar en api.capa';
  exception when insufficient_privilege then raise notice 'OK A10b anon no puede borrar en api.capa'; end;
  reset role;

  ------------------------------------------------------------------------------------------------------------------------------
  -- COMO PERSONAL CON SESIÓN (authenticated con perfil de Administrador)
  ------------------------------------------------------------------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', adm::text, false);
  set local role authenticated;
  select current_user into k;
  select count(*) into n from api.capa a where a.id = 'DIt05' and a.metadatos_extra ?& ocultas;
  raise notice '% B1 Administrador (rol %): ve las cinco claves de DIt05 en api.capa', case when n = 1 and k = 'authenticated' then 'OK' else 'FALLA' end, k;
  select count(*) into n from api.capa a join core.capa c using (id) where a.metadatos_extra is distinct from c.metadatos_extra;
  select count(*) into n2 from api.capa;
  raise notice '% B2 Administrador: metadatos_extra de api.capa = el de core.capa en las % capas que ve (diferencias: %)', case when n = 0 and n2 > 0 then 'OK' else 'FALLA' end, n2, n;
  select count(*) into n from api.capa a join core.capa c using (id) where (to_jsonb(a) - 'metadatos_extra') is distinct from (to_jsonb(c) - 'metadatos_extra');
  raise notice '% B3 Administrador: las otras 19 columnas son idénticas (diferencias: %)', case when n = 0 then 'OK' else 'FALLA' end, n;
  reset role;

  -- Capturista (personal con sesión): ve la vista completa, igual que antes de la 260
  perform set_config('request.jwt.claim.sub', cap::text, false);
  set local role authenticated;
  select count(*) into n from api.capa a where a.id = 'DIt05' and a.metadatos_extra ?& ocultas;
  reset role;
  raise notice '% B4 Capturista: ve las cinco claves de DIt05 en api.capa', case when n = 1 then 'OK' else 'FALLA' end;

  -- Una sesión autenticada SIN perfil de personal no ve ninguna capa (política capa_select_por_rol), antes y después de la 260 (informativa)
  perform set_config('request.jwt.claim.sub', sinperfil::text, false);
  set local role authenticated;
  select count(*) into n from api.capa;
  reset role;
  raise notice '% B4b (informativa) autenticado sin perfil de personal: ve % capas (la política por rol no le deja ver ninguna)', case when n = 0 then 'OK' else 'FALLA' end, n;

  -- Superusuario (postgres): vista completa
  select count(*) into n from api.capa a where a.id = 'DIt05' and a.metadatos_extra ?& ocultas;
  raise notice '% B5 superusuario: ve las cinco claves de DIt05', case when n = 1 then 'OK' else 'FALLA' end;

  ------------------------------------------------------------------------------------------------------------------------------
  -- CICLO REAL: proponer → anon no ve nada → aprobar → anon sigue sin ver lo interno, el Administrador sí
  ------------------------------------------------------------------------------------------------------------------------------
  update core.capa set metadatos_extra = metadatos_extra - 'actualizacion_pendiente' - 'ultima_actualizacion' - 'ultima_actualizacion_rechazada' where id = 'DIt05';
  perform set_config('request.jwt.claim.sub', cap::text, false);
  perform api.fn_proponer_actualizacion_capa('DIt05', base_prop || jsonb_build_object('simbologia', nuevo, 'justificacion', 'Justificación de prueba para el ciclo real de la capa DIt05.'));
  select count(*) into n from core.capa where id = 'DIt05' and metadatos_extra ? 'actualizacion_pendiente';
  set local role anon;
  select count(*) into n2 from api.capa a where a.id = 'DIt05' and a.metadatos_extra ? 'actualizacion_pendiente';
  select count(*) into n3 from api.capa a where a.id = 'DIt05';
  reset role;
  raise notice '% C1 con una propuesta pendiente real (en core.capa: %), anon ve la capa (%) pero no la propuesta (%)', case when n = 1 and n3 = 1 and n2 = 0 then 'OK' else 'FALLA' end, n, n3, n2;

  perform set_config('request.jwt.claim.sub', adm::text, false);
  perform api.fn_resolver_actualizacion_capa('DIt05', 'aprobar', 'Aprobada en la prueba 260');
  select count(*) into n from core.capa where id = 'DIt05' and metadatos_extra -> 'ultima_actualizacion' ? 'simbologia_nueva';
  set local role anon;
  select count(*) into n2 from api.capa a where a.id = 'DIt05' and (a.metadatos_extra ? 'ultima_actualizacion' or a.metadatos_extra ? 'actualizacion_pendiente');
  select count(*) into n3 from api.capa a where a.id = 'DIt05' and a.simbologia = nuevo;
  reset role;
  raise notice '% C2 tras aprobar (ultima_actualizacion con el estilo nuevo en core.capa: %), anon no ve ultima_actualizacion (%) y sí ve el estilo vigente en la columna simbologia (%)', case when n = 1 and n2 = 0 and n3 = 1 then 'OK' else 'FALLA' end, n, n2, n3;

  set local role authenticated;
  select count(*) into n from api.capa a where a.id = 'DIt05' and a.metadatos_extra -> 'ultima_actualizacion' ? 'simbologia_anterior' and a.metadatos_extra -> 'ultima_actualizacion' ? 'simbologia_nueva';
  reset role;
  raise notice '% C3 tras aprobar, el Administrador sí ve en api.capa el antes y el después (simbologia_anterior y simbologia_nueva)', case when n = 1 then 'OK' else 'FALLA' end;

  -- rechazo: la clave de rechazo tampoco llega a anon
  perform set_config('request.jwt.claim.sub', cap::text, false);
  perform api.fn_proponer_actualizacion_capa('DIt05', base_prop || jsonb_build_object('simbologia', jsonb_build_object('tipo','singleSymbol','campo',null,'simbolo_unico',jsonb_build_object('tipo_geometria','2','color','azul')), 'justificacion', 'Segunda justificación de prueba para rechazar la propuesta.'));
  perform set_config('request.jwt.claim.sub', adm::text, false);
  perform api.fn_resolver_actualizacion_capa('DIt05', 'rechazar', 'Rechazada en la prueba 260 por una razón de prueba.');
  select count(*) into n from core.capa where id = 'DIt05' and metadatos_extra ? 'ultima_actualizacion_rechazada';
  set local role anon;
  select count(*) into n2 from api.capa a where a.id = 'DIt05' and a.metadatos_extra ? 'ultima_actualizacion_rechazada';
  reset role;
  raise notice '% C4 tras rechazar (en core.capa: %), anon no ve ultima_actualizacion_rechazada (%)', case when n = 1 and n2 = 0 then 'OK' else 'FALLA' end, n, n2;

  perform set_config('request.jwt.claim.sub', '', false);
end
$prueba$;

rollback;
