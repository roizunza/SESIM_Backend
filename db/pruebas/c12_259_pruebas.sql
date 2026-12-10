-- Prueba de la migración 259 en una base LOCAL (copia de pruebas, NUNCA la VM). Se corre DESPUÉS de aplicar la 259.
-- Cada comprobación imprime "OK" o "FALLA". Todo se hace dentro de una transacción que termina en ROLLBACK.
-- Usa la capa vigente DIt05 de la base de pruebas; los usuarios y los estilos son sintéticos.
\set ON_ERROR_STOP on
\pset tuples_only on
begin;

do $prueba$
declare
  cap uuid := gen_random_uuid(); adm uuid := gen_random_uuid(); tit uuid := gen_random_uuid();
  rojo jsonb := '{"tipo":"singleSymbol","campo":null,"simbolo_unico":{"tipo_geometria":"2","color":"rojo"},"generado_por":"prueba"}';
  azul jsonb := '{"tipo":"ruleRenderer","reglas":[{"etiqueta":"A","catch_all":false,"campo":"clasif","valor":"A","simbolo":{"color":"azul"}}],"columna_origen":"tipo","generado_por":"prueba"}';
  v jsonb; s jsonb; u jsonb; r jsonb; vers jsonb; n int; n0 int; base_prop jsonb; cuerpo text;
begin
  insert into auth.users (id, email) values (cap, 'cap@prueba.local'), (adm, 'adm@prueba.local'), (tit, 'tit@prueba.local');
  insert into core.perfil (id_usuario, nombre, rol) values (cap, 'Capturista de prueba', 'capturista'), (adm, 'Admin de prueba', 'administrador'), (tit, 'Titular de prueba', 'administrador_titular');
  base_prop := jsonb_build_object('archivo','prueba.gpkg','n_elementos',100,'fecha_corte',to_char(core.hoy_mx(),'YYYY-MM-DD'),'motivo','Actualización de corte',
    'justificacion','Actualización de prueba con justificación suficiente para pasar el mínimo.','columna_id_origen','id','variacion_elementos',0.01,
    'indicadores_agregar','[]'::jsonb,'campos','[]'::jsonb);

  -- Q1 la función existe con la misma firma y su comentario describe el cambio
  select pg_get_functiondef(p.oid) into cuerpo from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'api' and p.proname = 'fn_resolver_actualizacion_capa';
  raise notice '% Q1 api.fn_resolver_actualizacion_capa existe y guarda simbologia_anterior/nueva/rechazada', case when cuerpo like '%simbologia_anterior%' and cuerpo like '%simbologia_nueva%' and cuerpo like '%simbologia_rechazada%' then 'OK' else 'FALLA' end;

  -- Q2 aprobar con estilo propuesto sobre una capa que ya tenía estilo: queda el antes y el después
  update core.capa set simbologia = azul where id = 'DIt05';
  perform set_config('request.jwt.claim.sub', cap::text, false);
  perform api.fn_proponer_actualizacion_capa('DIt05', base_prop || jsonb_build_object('simbologia', rojo));
  perform set_config('request.jwt.claim.sub', adm::text, false);
  perform api.fn_resolver_actualizacion_capa('DIt05','aprobar','Aprobada en prueba');
  select simbologia, metadatos_extra -> 'ultima_actualizacion' into s, u from core.capa where id = 'DIt05';
  raise notice '% Q2a la capa toma el estilo propuesto', case when s = rojo then 'OK' else 'FALLA' end;
  raise notice '% Q2b ultima_actualizacion.simbologia_anterior = el estilo que tenía la capa', case when u -> 'simbologia_anterior' = azul then 'OK' else 'FALLA' end;
  raise notice '% Q2c ultima_actualizacion.simbologia_nueva = el estilo propuesto', case when u -> 'simbologia_nueva' = rojo then 'OK' else 'FALLA' end;
  raise notice '% Q2d simbologia_actualizada = true y no quedó una clave "simbologia" suelta ni la propuesta pendiente', case when (u ->> 'simbologia_actualizada') = 'true' and not (u ? 'simbologia') and not (select metadatos_extra ? 'actualizacion_pendiente' from core.capa where id = 'DIt05') then 'OK' else 'FALLA' end;
  raise notice '% Q2e siguen las claves de antes (motivo, aprobada_por, aprobada_en, n_elementos)', case when u ? 'motivo' and u ? 'aprobada_por' and u ? 'aprobada_en' and (u ->> 'n_elementos') = '100' then 'OK' else 'FALLA' end;

  -- Q3 la versión de la capa guarda el antes y el después (core.capa_version copia metadatos_extra)
  select metadatos -> 'ultima_actualizacion' into vers from core.capa_version where id_capa = 'DIt05' order by version desc limit 1;
  raise notice '% Q3 la última versión de la capa trae simbologia_anterior y simbologia_nueva', case when vers -> 'simbologia_anterior' = azul and vers -> 'simbologia_nueva' = rojo then 'OK' else 'FALLA' end;

  -- Q4 capa sin estilo propio: el «antes» queda como {}
  update core.capa set simbologia = '{}'::jsonb where id = 'DIt05';
  perform set_config('request.jwt.claim.sub', cap::text, false);
  perform api.fn_proponer_actualizacion_capa('DIt05', base_prop || jsonb_build_object('simbologia', azul));
  perform set_config('request.jwt.claim.sub', tit::text, false);
  perform api.fn_resolver_actualizacion_capa('DIt05','aprobar','Aprobada por el titular');
  select metadatos_extra -> 'ultima_actualizacion' into u from core.capa where id = 'DIt05';
  raise notice '% Q4 sin estilo propio previo: simbologia_anterior = {} y simbologia_nueva = el propuesto', case when u -> 'simbologia_anterior' = '{}'::jsonb and u -> 'simbologia_nueva' = azul then 'OK' else 'FALLA' end;

  -- Q5 aprobar sin estilo propuesto: no se agrega nada y la capa conserva el suyo
  perform set_config('request.jwt.claim.sub', cap::text, false);
  perform api.fn_proponer_actualizacion_capa('DIt05', base_prop);
  perform set_config('request.jwt.claim.sub', adm::text, false);
  perform api.fn_resolver_actualizacion_capa('DIt05','aprobar','Sin cambio de estilo');
  select simbologia, metadatos_extra -> 'ultima_actualizacion' into s, u from core.capa where id = 'DIt05';
  raise notice '% Q5 sin estilo propuesto: la capa conserva el suyo y no hay simbologia_anterior/nueva (simbologia_actualizada=false)', case when s = azul and (u ->> 'simbologia_actualizada') = 'false' and not (u ? 'simbologia_anterior') and not (u ? 'simbologia_nueva') then 'OK' else 'FALLA' end;

  -- Q6 rechazar con estilo propuesto: queda el estilo rechazado y la capa no cambia
  perform set_config('request.jwt.claim.sub', cap::text, false);
  perform api.fn_proponer_actualizacion_capa('DIt05', base_prop || jsonb_build_object('simbologia', rojo));
  perform set_config('request.jwt.claim.sub', adm::text, false);
  perform api.fn_resolver_actualizacion_capa('DIt05','rechazar','No me gusta el estilo');
  select simbologia, metadatos_extra -> 'ultima_actualizacion_rechazada', metadatos_extra into s, r, v from core.capa where id = 'DIt05';
  raise notice '% Q6a ultima_actualizacion_rechazada.simbologia_rechazada = el estilo propuesto', case when r -> 'simbologia_rechazada' = rojo then 'OK' else 'FALLA' end;
  raise notice '% Q6b la capa conserva su estilo y no queda propuesta pendiente ni clave "simbologia" suelta', case when s = azul and not (v ? 'actualizacion_pendiente') and not (r ? 'simbologia') then 'OK' else 'FALLA' end;
  raise notice '% Q6c siguen motivo_rechazo, rechazada_por y rechazada_en', case when (r ->> 'motivo_rechazo') = 'No me gusta el estilo' and r ? 'rechazada_por' and r ? 'rechazada_en' then 'OK' else 'FALLA' end;
  select metadatos -> 'ultima_actualizacion_rechazada' into vers from core.capa_version where id_capa = 'DIt05' order by version desc limit 1;
  raise notice '% Q6d la última versión de la capa trae simbologia_rechazada', case when vers -> 'simbologia_rechazada' = rojo then 'OK' else 'FALLA' end;

  -- Q7 rechazar sin estilo propuesto: no hay simbologia_rechazada
  perform set_config('request.jwt.claim.sub', cap::text, false);
  perform api.fn_proponer_actualizacion_capa('DIt05', base_prop);
  perform set_config('request.jwt.claim.sub', adm::text, false);
  perform api.fn_resolver_actualizacion_capa('DIt05','rechazar','Falta justificar el corte');
  select metadatos_extra -> 'ultima_actualizacion_rechazada' into r from core.capa where id = 'DIt05';
  raise notice '% Q7 rechazo sin estilo: no hay simbologia_rechazada (el estilo del rechazo anterior no se arrastra)', case when not (r ? 'simbologia_rechazada') and (r ->> 'motivo_rechazo') = 'Falta justificar el corte' then 'OK' else 'FALLA' end;

  -- Q8 las reglas de antes siguen igual
  perform set_config('request.jwt.claim.sub', cap::text, false);
  perform api.fn_proponer_actualizacion_capa('DIt05', base_prop || jsonb_build_object('simbologia', rojo));
  begin perform api.fn_resolver_actualizacion_capa('DIt05','aprobar'); raise notice 'FALLA Q8a el Capturista aprobo';
  exception when sqlstate '42501' then raise notice 'OK Q8a el Capturista sigue sin poder resolver'; end;
  perform set_config('request.jwt.claim.sub', adm::text, false);
  begin perform api.fn_resolver_actualizacion_capa('DIt05','rechazar','  '); raise notice 'FALLA Q8b rechazo sin comentario aceptado';
  exception when sqlstate '23514' then raise notice 'OK Q8b rechazar sigue exigiendo comentario'; end;
  begin perform api.fn_resolver_actualizacion_capa('DIt05','quizas'); raise notice 'FALLA Q8c decision invalida aceptada';
  exception when sqlstate '22023' then raise notice 'OK Q8c decision invalida rechazada'; end;
  select count(*) into n0 from core.dictamen where objeto_tipo = 'capa' and objeto_id = 'DIt05';
  perform api.fn_resolver_actualizacion_capa('DIt05','aprobar','Aprobada para contar');
  select count(*) into n from core.dictamen where objeto_tipo = 'capa' and objeto_id = 'DIt05';
  raise notice '% Q8d cada resolución sigue dejando un dictamen (antes %, después %)', case when n = n0 + 1 then 'OK' else 'FALLA' end, n0, n;
  begin perform api.fn_resolver_actualizacion_capa('DIt05','aprobar'); raise notice 'FALLA Q8e sin propuesta pendiente aceptó';
  exception when sqlstate '55000' then raise notice 'OK Q8e sin propuesta pendiente sigue rechazando'; end;

  -- Q9 un estilo del tamaño máximo de la base (100,000 bytes) cabe: se guardan dos copias en la ficha y en la versión
  perform set_config('request.jwt.claim.sub', cap::text, false);
  perform api.fn_proponer_actualizacion_capa('DIt05', base_prop || jsonb_build_object('simbologia', jsonb_build_object('tipo','singleSymbol','relleno', repeat('x', 99900))));
  perform set_config('request.jwt.claim.sub', adm::text, false);
  perform api.fn_resolver_actualizacion_capa('DIt05','aprobar','Estilo grande');
  select pg_column_size(metadatos_extra) into n from core.capa where id = 'DIt05';
  raise notice '% Q9 aprobar con un estilo de ~100 KB funciona (metadatos_extra pesa % bytes comprimidos)', case when n > 0 then 'OK' else 'FALLA' end, n;

  perform set_config('request.jwt.claim.sub', '', false);
end
$prueba$;

rollback;
