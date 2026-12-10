-- Prueba de la migración 258 en una base LOCAL (copia de pruebas, NUNCA la VM). Se corre DESPUÉS de aplicar la 258.
-- Cada comprobación imprime "OK" o "FALLA". Todo va dentro de una transacción que termina en ROLLBACK.
-- Los polígonos de municipio son cuadros sintéticos creados dentro de la transacción.
\set ON_ERROR_STOP on
\pset tuples_only on
begin;

do $prueba$
declare
  cap1 uuid := gen_random_uuid(); cap2 uuid := gen_random_uuid(); adm uuid := gen_random_uuid();
  v jsonb; n bigint; n2 bigint; txt text; ok boolean; p_a text; lote jsonb;
  ficha jsonb := '{"custodio":"Prueba","fuente_origen":"Prueba 2026","linaje":"Linaje de prueba","sistema_coordenadas":"EPSG:4326","restriccion_uso":"pública"}';
begin
  insert into auth.users (id, email) values (cap1,'c1@prueba.local'),(cap2,'c2@prueba.local'),(adm,'a@prueba.local');
  insert into core.perfil (id_usuario, nombre, rol) values (cap1,'Capturista 1','capturista'),(cap2,'Capturista 2','capturista'),(adm,'Admin','administrador');
  insert into core.unidad_territorial_geom (id_unidad, geom) values ('04001', ST_Multi(ST_MakeEnvelope(-90.6, 19.8, -90.4, 20.0, 4326)))
    on conflict (id_unidad) do nothing;
  p_a := encode(ST_AsBinary(ST_SetSRID(ST_Point(-90.5, 19.9), 4326)), 'hex');

  perform set_config('request.jwt.claim.sub', cap1::text, false);
  perform api.fn_guardar_capa(jsonb_build_object('id','ZCat01','titulo','Capa de categorias','proposito','Prueba de categorias desde columna.',
        'tipo_geometria','Punto','srid_origen',4326,'n_elementos',0,'archivo','a.gpkg','metadatos_extra',ficha));

  -- ======================= T1 tope y minimo =======================
  raise notice '% T1a core.tope_categorias() = 15 (es %)', case when core.tope_categorias() = 15 then 'OK' else 'FALLA' end, core.tope_categorias();

  -- 12 elementos; incluye valores con espacios, tabulador, CRLF, espacio duro, vacio y nulo
  lote := jsonb_build_array(
    jsonb_build_object('id_origen','1','wkb',p_a,'srid',4326,'propiedades','{"cat":"Alta"}'::jsonb),
    jsonb_build_object('id_origen','2','wkb',p_a,'srid',4326,'propiedades','{"cat":" Alta "}'::jsonb),
    jsonb_build_object('id_origen','3','wkb',p_a,'srid',4326,'propiedades','{"cat":"Media"}'::jsonb),
    jsonb_build_object('id_origen','4','wkb',p_a,'srid',4326,'propiedades','{"cat":"Media"}'::jsonb),
    jsonb_build_object('id_origen','5','wkb',p_a,'srid',4326,'propiedades','{"cat":"Media"}'::jsonb),
    jsonb_build_object('id_origen','6','wkb',p_a,'srid',4326,'propiedades','{"cat":""}'::jsonb),
    jsonb_build_object('id_origen','7','wkb',p_a,'srid',4326,'propiedades','{"cat":null}'::jsonb),
    jsonb_build_object('id_origen','8','wkb',p_a,'srid',4326,'propiedades','{"cat":"   "}'::jsonb),
    jsonb_build_object('id_origen','9','wkb',p_a,'srid',4326,'propiedades','{"cat":"alta"}'::jsonb),
    jsonb_build_object('id_origen','10','wkb',p_a,'srid',4326,'propiedades',jsonb_build_object('cat', E'\tMedia\r\n')),
    jsonb_build_object('id_origen','11','wkb',p_a,'srid',4326,'propiedades',jsonb_build_object('cat', E'\r\n')),
    jsonb_build_object('id_origen','12','wkb',p_a,'srid',4326,'propiedades',jsonb_build_object('cat', E'Media\u00a0')));
  perform core.ingestar_capa_lote('ZCat01','borrador', lote, true);
  select count(*) into n from core.capa_vector where id_capa='ZCat01' and clasif is not null;
  raise notice '% T1b tras ingerir, clasif queda vacio en los 12 elementos (con clasif: %)', case when n = 0 then 'OK' else 'FALLA' end, n;

  v := core.asignar_clasif_capa('ZCat01','borrador','cat');
  raise notice '% T2a devuelve 5 categorias y total 12 (recibio % y %)', case when (v ->> 'n_categorias')::int = 5 and (v ->> 'total')::int = 12 then 'OK' else 'FALLA' end, v ->> 'n_categorias', v ->> 'total';
  select count(*) into n from core.capa_vector where id_capa='ZCat01' and clasif = 'Alta';
  select count(*) into n2 from core.capa_vector where id_capa='ZCat01' and clasif = 'Media';
  raise notice '% T2b recorta extremos: " Alta " y "Alta" son la misma categoria (Alta: %, esperado 2)', case when n = 2 then 'OK' else 'FALLA' end, n;
  raise notice '% T2c Media = 4 (tambien " Media " con tabulador y CRLF; recibio %)', case when n2 = 4 then 'OK' else 'FALLA' end, n2;
  select count(*) into n from core.capa_vector where id_capa='ZCat01' and clasif = 'Sin categoría';
  raise notice '% T2d vacio, nulo y solo espacios caen en «Sin categoría» (4 esperados: vacio, nulo, espacios y CRLF; recibio %)', case when n = 4 then 'OK' else 'FALLA' end, n;
  select count(*) into n from core.capa_vector where id_capa='ZCat01' and clasif = 'alta';
  raise notice '% T2e la comparacion distingue mayusculas ("alta" es otra categoria; recibio %)', case when n = 1 then 'OK' else 'FALLA' end, n;
  select (c ->> 'valor') || ':' || (c ->> 'n') into txt from jsonb_array_elements(v -> 'categorias') c limit 1;
  raise notice '% T2f el conteo viene ordenado por frecuencia (primero Media:4 o Sin categoría:4; recibio %)', case when txt in ('Media:4','Sin categoría:4') then 'OK' else 'FALLA' end, txt;
  select (v -> 'categorias') = (select jsonb_agg(jsonb_build_object('valor', t.clasif, 'n', t.cnt) order by t.cnt desc, t.clasif)
           from (select clasif, count(*) cnt from core.capa_vector where id_capa='ZCat01' group by clasif) t) into ok;
  raise notice '% T2g el conteo devuelto coincide con el de la tabla', case when ok then 'OK' else 'FALLA' end;

  select count(*) into n from core.capa_vector where id_capa='ZCat01' and clasif = E'Media\u00a0';
  raise notice '% T2h el espacio duro U+00A0 no se recorta ("Media" + NBSP es otra categoria; recibio %)', case when n = 1 then 'OK' else 'FALLA' end, n;

  -- bitacora
  select count(*) into n from core.bitacora_cambio where id_registro='ZCat01' and datos_nuevos ->> 'evento' = 'clasif_desde_columna'
     and datos_nuevos ->> 'columna' = 'cat' and (datos_nuevos ->> 'n_categorias')::int = 5 and id_usuario = cap1;
  raise notice '% T3 deja un evento clasif_desde_columna a nombre de cap1 (eventos: %)', case when n = 1 then 'OK' else 'FALLA' end, n;

  -- ======================= T4 tope: 15 si, 16 no, «Sin categoría» cuenta =======================
  select jsonb_agg(jsonb_build_object('id_origen', i::text,'wkb',p_a,'srid',4326,'propiedades',jsonb_build_object('cat','V'||i))) into lote from generate_series(1,15) i;
  perform core.ingestar_capa_lote('ZCat01','borrador', lote, true);
  v := core.asignar_clasif_capa('ZCat01','borrador','cat');
  raise notice '% T4a 15 valores distintos se aceptan (recibio %)', case when (v ->> 'n_categorias')::int = 15 then 'OK' else 'FALLA' end, v ->> 'n_categorias';

  select jsonb_agg(jsonb_build_object('id_origen', i::text,'wkb',p_a,'srid',4326,'propiedades',jsonb_build_object('cat','V'||i))) into lote from generate_series(1,16) i;
  perform core.ingestar_capa_lote('ZCat01','borrador', lote, true);
  begin perform core.asignar_clasif_capa('ZCat01','borrador','cat'); raise notice 'FALLA T4b 16 valores distintos aceptados';
  exception when sqlstate '22023' then
    get stacked diagnostics txt = message_text;
    raise notice '% T4b 16 valores distintos se rechazan con 22023 y mensaje con 16 y 15 (%)', case when txt like '%16 valores%15%' then 'OK' else 'FALLA' end, txt;
  end;
  select count(*) into n from core.capa_vector where id_capa='ZCat01' and clasif is not null;
  raise notice '% T4c el rechazo no deja clasif a medias (con clasif: %)', case when n = 0 then 'OK' else 'FALLA' end, n;

  -- 15 valores + un vacio = 16 con «Sin categoría»: se rechaza
  select jsonb_agg(jsonb_build_object('id_origen', i::text,'wkb',p_a,'srid',4326,'propiedades',jsonb_build_object('cat', case when i = 16 then '' else 'V'||i end))) into lote from generate_series(1,16) i;
  perform core.ingestar_capa_lote('ZCat01','borrador', lote, true);
  begin perform core.asignar_clasif_capa('ZCat01','borrador','cat'); raise notice 'FALLA T4d 15 valores + vacio (16) aceptados';
  exception when sqlstate '22023' then raise notice 'OK T4d «Sin categoría» cuenta para el tope (15 valores + vacio = 16, rechazado)'; end;
  -- 14 valores + un vacio = 15: se acepta
  select jsonb_agg(jsonb_build_object('id_origen', i::text,'wkb',p_a,'srid',4326,'propiedades',jsonb_build_object('cat', case when i = 15 then null else 'V'||i end))) into lote from generate_series(1,15) i;
  perform core.ingestar_capa_lote('ZCat01','borrador', lote, true);
  v := core.asignar_clasif_capa('ZCat01','borrador','cat');
  raise notice '% T4e 14 valores + un nulo = 15 se acepta (recibio %)', case when (v ->> 'n_categorias')::int = 15 then 'OK' else 'FALLA' end, v ->> 'n_categorias';

  -- enteros: el valor se compara como texto
  select jsonb_agg(jsonb_build_object('id_origen', i::text,'wkb',p_a,'srid',4326,'propiedades',jsonb_build_object('cat', i % 3))) into lote from generate_series(1,9) i;
  perform core.ingestar_capa_lote('ZCat01','borrador', lote, true);
  v := core.asignar_clasif_capa('ZCat01','borrador','cat');
  select count(*) into n from core.capa_vector where id_capa='ZCat01' and clasif in ('0','1','2');
  raise notice '% T4f columna de enteros: 3 categorias "0","1","2" (categorias %, con clasif %)', case when (v ->> 'n_categorias')::int = 3 and n = 9 then 'OK' else 'FALLA' end, v ->> 'n_categorias', n;

  -- ======================= T5 minimo, columna ausente, parametros =======================
  select jsonb_agg(jsonb_build_object('id_origen', i::text,'wkb',p_a,'srid',4326,'propiedades','{"cat":"Unico"}'::jsonb)) into lote from generate_series(1,4) i;
  perform core.ingestar_capa_lote('ZCat01','borrador', lote, true);
  begin perform core.asignar_clasif_capa('ZCat01','borrador','cat'); raise notice 'FALLA T5a un solo valor aceptado';
  exception when sqlstate '22023' then raise notice 'OK T5a un solo valor distinto se rechaza (no distingue categorias)'; end;
  begin perform core.asignar_clasif_capa('ZCat01','borrador','no_existe'); raise notice 'FALLA T5b columna inexistente aceptada';
  exception when sqlstate '22023' then raise notice 'OK T5b columna inexistente se rechaza'; end;
  -- columna presente en unos elementos y ausente en otro
  lote := jsonb_build_array(
    jsonb_build_object('id_origen','1','wkb',p_a,'srid',4326,'propiedades','{"cat":"A"}'::jsonb),
    jsonb_build_object('id_origen','2','wkb',p_a,'srid',4326,'propiedades','{"cat":"B"}'::jsonb),
    jsonb_build_object('id_origen','3','wkb',p_a,'srid',4326,'propiedades','{"otra":"C"}'::jsonb));
  perform core.ingestar_capa_lote('ZCat01','borrador', lote, true);
  begin perform core.asignar_clasif_capa('ZCat01','borrador','cat'); raise notice 'FALLA T5c columna ausente en un elemento aceptada';
  exception when sqlstate '22023' then
    get stacked diagnostics txt = message_text;
    raise notice '% T5c columna ausente en 1 de 3 elementos se rechaza y lo dice (%)', case when txt like '%1 elemento%' then 'OK' else 'FALLA' end, txt; end;
  begin perform core.asignar_clasif_capa('ZCat01','borrador','   '); raise notice 'FALLA T5d columna vacia aceptada';
  exception when sqlstate '22023' then raise notice 'OK T5d columna en blanco se rechaza'; end;
  begin perform core.asignar_clasif_capa('ZCat01','borrador',null); raise notice 'FALLA T5e columna nula aceptada';
  exception when sqlstate '22023' then raise notice 'OK T5e columna nula se rechaza'; end;
  begin perform core.asignar_clasif_capa('ZCat01','otro','cat'); raise notice 'FALLA T5f modo invalido aceptado';
  exception when sqlstate '22023' then raise notice 'OK T5f modo invalido se rechaza'; end;
  begin perform core.asignar_clasif_capa('NoExiste99','borrador','cat'); raise notice 'FALLA T5g capa inexistente aceptada';
  exception when sqlstate 'P0002' then raise notice 'OK T5g capa inexistente: P0002'; end;

  -- ======================= T6 quien puede =======================
  perform set_config('request.jwt.claim.sub', cap2::text, false);
  begin perform core.asignar_clasif_capa('ZCat01','borrador','cat'); raise notice 'FALLA T6a otro capturista asigno en capa ajena';
  exception when sqlstate '42501' then raise notice 'OK T6a otro capturista no asigna en capa ajena'; end;
  perform set_config('request.jwt.claim.sub', adm::text, false);
  begin perform core.asignar_clasif_capa('ZCat01','borrador','cat'); raise notice 'FALLA T6b administrador asigno en modo borrador';
  exception when sqlstate '42501' then raise notice 'OK T6b administrador no asigna en modo borrador'; end;
  perform set_config('request.jwt.claim.sub', '', false);
  begin perform core.asignar_clasif_capa('ZCat01','borrador','cat'); raise notice 'FALLA T6c sin sesion asigno';
  exception when sqlstate '42501' then raise notice 'OK T6c sin sesion no asigna'; end;
  raise notice '% T6d authenticated y anon no ejecutan asignar_clasif_capa; service_role si', case when not has_function_privilege('authenticated','core.asignar_clasif_capa(text,text,text)','execute')
     and not has_function_privilege('anon','core.asignar_clasif_capa(text,text,text)','execute')
     and has_function_privilege('service_role','core.asignar_clasif_capa(text,text,text)','execute') then 'OK' else 'FALLA' end;

  -- ======================= T7 modo actualizacion (capa vigente DIt05) =======================
  perform set_config('request.jwt.claim.sub', adm::text, false);
  begin perform core.asignar_clasif_capa('DIt05','actualizacion','cat'); raise notice 'FALLA T7a asigno sin actualizacion pendiente';
  exception when sqlstate '55000' then raise notice 'OK T7a sin actualizacion pendiente no se asigna'; end;
  perform set_config('request.jwt.claim.sub', cap1::text, false);
  perform api.fn_proponer_actualizacion_capa('DIt05', jsonb_build_object('archivo','nuevo.gpkg','n_elementos',4,'fecha_corte',to_char(core.hoy_mx(),'YYYY-MM-DD'),
     'motivo','Actualizacion de corte','justificacion','Actualizacion de prueba con justificacion suficiente para pasar el minimo.'));
  perform set_config('request.jwt.claim.sub', adm::text, false);
  lote := jsonb_build_array(
    jsonb_build_object('id_origen','1','wkb',p_a,'srid',4326,'propiedades','{"tipo":"X"}'::jsonb),
    jsonb_build_object('id_origen','2','wkb',p_a,'srid',4326,'propiedades','{"tipo":"Y"}'::jsonb),
    jsonb_build_object('id_origen','3','wkb',p_a,'srid',4326,'propiedades','{"tipo":"Y"}'::jsonb),
    jsonb_build_object('id_origen','4','wkb',p_a,'srid',4326,'propiedades','{"tipo":""}'::jsonb));
  perform core.ingestar_capa_lote('DIt05','actualizacion', lote, true);
  v := core.asignar_clasif_capa('DIt05','actualizacion','tipo');
  raise notice '% T7b en actualizacion asigna 3 categorias (X, Y, Sin categoría; recibio %)', case when (v ->> 'n_categorias')::int = 3 then 'OK' else 'FALLA' end, v ->> 'n_categorias';
  select count(*) into n from core.capa_vector where id_capa='DIt05' and clasif = 'Y';
  raise notice '% T7c Y = 2 (recibio %)', case when n = 2 then 'OK' else 'FALLA' end, n;
  perform set_config('request.jwt.claim.sub', cap1::text, false);
  begin perform core.asignar_clasif_capa('DIt05','actualizacion','tipo'); raise notice 'FALLA T7d capturista asigno en modo actualizacion';
  exception when sqlstate '42501' then raise notice 'OK T7d el capturista no asigna en modo actualizacion'; end;

  -- ======================= T8 una nueva ingesta vacia clasif (comportamiento que el servicio compensa) =======================
  perform set_config('request.jwt.claim.sub', adm::text, false);
  perform core.ingestar_capa_lote('DIt05','actualizacion', lote, true);
  select count(*) into n from core.capa_vector where id_capa='DIt05' and clasif is not null;
  raise notice '% T8 re-ingerir deja clasif vacio (con clasif: %); por eso el servicio vuelve a asignar', case when n = 0 then 'OK' else 'FALLA' end, n;
end
$prueba$;

rollback;
