-- C12 · Pruebas de base de las migraciones 255 (columnas del indicador), 256 (unidad territorial 04) y 257 (esquema rast).
-- Se corren DESPUÉS de aplicar las tres migraciones y ANTES de cargar semaforizacion.csv (el caso A02 comprueba que las columnas nuevas
-- siguen vacías). Todo corre dentro de una transacción que termina en ROLLBACK: no deja nada.
-- Cada caso sale como PASA o FALLA, con el mismo formato que los ciclos anteriores. Si algo falla, termina con error.
--
-- Uso (VM, Rocío, desde ~/SESIM_Backend):  psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f db/pruebas/c12_255_257_pruebas.sql
-- ADAPTADA el 23-dic-2026 (Bloque 3, migracion 265): la cuenta que captura mediciones (c_cap) pasa de Capturista a Administrador, porque desde la 265 las mediciones
-- las captura solo el Administrador. Es el unico cambio (perfil de c_cap y los textos de B12).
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
create function pg_temp.anonimo() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  execute 'set local role anon';
end $$;
create function pg_temp.autenticado(u uuid) returns void language plpgsql as $$
begin
  perform pg_temp.actua(u);
  execute 'set local role authenticated';
end $$;
create function pg_temp.sin_identidad() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
end $$;
-- Ejecuta una sentencia y devuelve 'OK' o 'SQLSTATE: mensaje'. Cada intento va en su propia subtransacción.
create function pg_temp.intenta(q text) returns text language plpgsql as $$
begin execute q; return 'OK'; exception when others then return sqlstate || ': ' || sqlerrm; end $$;
create function pg_temp.reg(c text, ok boolean, d text) returns void language plpgsql as $$
begin
  perform pg_temp.sin_identidad();
  insert into resultados(caso, ok, detalle) values (c, coalesce(ok, false), d);
end $$;
grant all on pg_temp.resultados to public;

-- Cuentas de prueba (se borran con el ROLLBACK) --------------------------------------------------------------------------------------
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-00000000c0a1', 'cap.c12@prueba.mx'),
 ('00000000-0000-0000-0000-0000000000ad', 'adm.c12@prueba.mx'),
 ('00000000-0000-0000-0000-0000000000a7', 'tit.c12@prueba.mx');
insert into core.perfil (id_usuario, nombre, rol, creado_en) values
 ('00000000-0000-0000-0000-00000000c0a1', 'Administrador C12 (captura)', 'administrador', '2030-01-01 10:00+00'),
 ('00000000-0000-0000-0000-0000000000ad', 'Administrador C12', 'administrador', '2030-01-01 12:00+00'),
 ('00000000-0000-0000-0000-0000000000a7', 'Titular C12',       'administrador_titular', '2030-01-01 13:00+00');

-- Fotografía previa para comparar al final: suma de habitantes de los municipios y cuenta de indicadores.
create temp table previo as
  select (select sum(pob_tot) from core.unidad_territorial where nivel = 'municipio') as hab_mun,
         (select count(*) from core.indicador) as n_ind,
         (select count(*) from core.indicador where estatus_aprobado) as n_apr,
         (select id from core.indicador where estatus_aprobado and activo order by id limit 1) as id_apr;
grant select on pg_temp.previo to public;

do $$
declare
  v_apr text := (select id_apr from previo);
  r record; t text; n int; v_json jsonb;
  c_cap uuid := '00000000-0000-0000-0000-00000000c0a1';
  c_adm uuid := '00000000-0000-0000-0000-0000000000ad';
  c_tit uuid := '00000000-0000-0000-0000-0000000000a7';
begin
  -- ===== A · migración 255: columnas del indicador =====================================================================================
  perform pg_temp.reg('A01 core.indicador tiene las 5 columnas nuevas, con su tipo y nivel_estatal not null default false',
    (select count(*) from information_schema.columns where table_schema='core' and table_name='indicador'
       and ((column_name in ('unidad_medida','base_medicion','frecuencia_medicion','tipo_meta') and data_type='text' and is_nullable='YES')
         or (column_name='nivel_estatal' and data_type='boolean' and is_nullable='NO' and column_default='false'))) = 5, '');

  select count(*) filter (where unidad_medida is not null or base_medicion is not null or frecuencia_medicion is not null
                            or tipo_meta is not null or nivel_estatal) into n from core.indicador;
  perform pg_temp.reg('A02 Antes de la carga: los indicadores traen las 5 columnas vacías (nivel_estatal en false)', n = 0,
    n || ' indicadores con algo en las columnas nuevas; total ' || (select count(*) from core.indicador));

  perform pg_temp.reg('A03 CHECK rechaza unidad_medida fuera de la lista',
    pg_temp.intenta(format('update core.indicador set unidad_medida = ''kilogramos'' where id = %L', v_apr)) like '23514%', '');
  perform pg_temp.reg('A04 CHECK rechaza tipo_meta fuera de la lista',
    pg_temp.intenta(format('update core.indicador set tipo_meta = ''aproximada'' where id = %L', v_apr)) like '23514%', '');
  perform pg_temp.reg('A05 CHECK rechaza frecuencia_medicion fuera de la lista',
    pg_temp.intenta(format('update core.indicador set frecuencia_medicion = ''diaria'' where id = %L', v_apr)) like '23514%', '');
  perform pg_temp.reg('A06 CHECK: unidad «otra» sin base_medicion se rechaza',
    pg_temp.intenta(format('update core.indicador set unidad_medida = ''otra'' where id = %L', v_apr)) like '23514%', '');
  perform pg_temp.reg('A07 CHECK: unidad «otra» con base_medicion se acepta',
    pg_temp.intenta(format('update core.indicador set unidad_medida = ''otra'', base_medicion = ''prueba'' where id = %L', v_apr)) = 'OK', '');
  perform pg_temp.reg('A08 CHECK acepta los valores de las listas (19 unidades, 4 tipos de meta, 5 frecuencias)',
    (select count(*) from unnest(array['personas','hogares','vehículos','siniestros','unidades','instrumentos','municipios','localidades',
        'kilómetros','metros cuadrados','minutos','años','toneladas','toneladas CO2e','pesos','porcentaje','tasa','índice','otra']) u
      where pg_temp.intenta(format('update core.indicador set unidad_medida = %L, base_medicion = ''prueba'' where id = %L', u, v_apr)) = 'OK') = 19
    and (select count(*) from unnest(array['absoluta','relativa','por_definir','monitoreo']) u
      where pg_temp.intenta(format('update core.indicador set tipo_meta = %L where id = %L', u, v_apr)) = 'OK') = 4
    and (select count(*) from unnest(array['mensual','trimestral','semestral','anual','multianual']) u
      where pg_temp.intenta(format('update core.indicador set frecuencia_medicion = %L where id = %L', u, v_apr)) = 'OK') = 5, '');
  update core.indicador set unidad_medida = null, base_medicion = null, tipo_meta = null, frecuencia_medicion = null where id = v_apr;

  perform pg_temp.reg('A09 api.indicador expone 27 columnas, las 5 nuevas al final, con security_invoker',
    (select count(*) from information_schema.columns where table_schema='api' and table_name='indicador') = 27
    and (select array_agg(column_name::text order by ordinal_position) from information_schema.columns
          where table_schema='api' and table_name='indicador' and ordinal_position > 22)
        = array['unidad_medida','base_medicion','frecuencia_medicion','tipo_meta','nivel_estatal']
    and (select 'security_invoker=true' = any(reloptions) from pg_class where oid = 'api.indicador'::regclass), '');
  perform pg_temp.reg('A10 api.indicador: select para anon y authenticated; ningún otro permiso',
    (select count(*) from information_schema.role_table_grants where table_schema='api' and table_name='indicador'
       and grantee in ('anon','authenticated') and privilege_type='SELECT') = 2
    and (select count(*) from information_schema.role_table_grants where table_schema='api' and table_name='indicador'
       and grantee in ('anon','authenticated') and privilege_type <> 'SELECT') = 0, '');
  perform pg_temp.reg('A11 api.diccionario describe las 5 columnas nuevas',
    (select count(*) from api.diccionario where tabla='indicador' and campo in ('unidad_medida','base_medicion','frecuencia_medicion','tipo_meta','nivel_estatal')
        and coalesce(descripcion,'') <> '') = 5, '');

  -- Titular: modifica un indicador aprobado con las 5 claves nuevas
  perform pg_temp.actua(c_tit);
  v_json := api.fn_guardar_indicador(jsonb_build_object('id', v_apr, 'unidad_medida', 'porcentaje', 'base_medicion', 'prueba C12',
              'frecuencia_medicion', 'anual', 'tipo_meta', 'por_definir', 'nivel_estatal', true));
  perform pg_temp.reg('A12 Titular guarda las 5 claves nuevas en un indicador aprobado y la función las devuelve',
    v_json ->> 'unidad_medida' = 'porcentaje' and v_json ->> 'tipo_meta' = 'por_definir' and v_json ->> 'frecuencia_medicion' = 'anual'
    and (v_json ->> 'nivel_estatal')::boolean and v_json ->> 'base_medicion' = 'prueba C12'
    and (select estatus_aprobado from core.indicador where id = v_apr), '');
  perform pg_temp.actua(c_tit);
  t := pg_temp.intenta(format('select api.fn_guardar_indicador(jsonb_build_object(''id'', %L, ''color'', ''rojo''))', v_apr));
  perform pg_temp.reg('A13 La lista cerrada de claves sigue cerrada: una clave desconocida se rechaza', t <> 'OK', t);
  perform pg_temp.actua(c_tit);
  perform pg_temp.reg('A14 Un valor fuera de la lista pasa por la función y la base lo rechaza (23514)',
    pg_temp.intenta(format('select api.fn_guardar_indicador(jsonb_build_object(''id'', %L, ''tipo_meta'', ''aproximada''))', v_apr)) like '23514%', '');
  -- Administrador no toca un aprobado
  perform pg_temp.actua(c_adm);
  perform pg_temp.reg('A15 Administrador NO modifica un indicador aprobado, tampoco con las claves nuevas (42501)',
    pg_temp.intenta(format('select api.fn_guardar_indicador(jsonb_build_object(''id'', %L, ''unidad_medida'', ''tasa''))', v_apr)) like '42501%', '');
  -- Alta por Administrador
  perform pg_temp.actua(c_adm);
  select * into r from core.indicador where id = v_apr;
  v_json := api.fn_guardar_indicador(jsonb_build_object('id', 'ZZ-C12-01', 'id_eje', r.id_eje, 'id_sector', r.id_sector, 'id_fuente', r.id_fuente,
              'nombre', 'Indicador de prueba C12', 'nivel_mir', r.nivel_mir, 'unidad_medida', 'tasa', 'base_medicion', 'por cada 100 mil'));
  perform pg_temp.reg('A16 Alta por Administrador: queda en borrador, nivel_estatal en false por omisión y trae las claves nuevas que se mandaron',
    (v_json ->> 'estatus_aprobado')::boolean = false and (v_json ->> 'nivel_estatal')::boolean = false and v_json ->> 'unidad_medida' = 'tasa', '');
  perform pg_temp.anonimo();
  t := pg_temp.intenta('select unidad_medida, nivel_estatal from api.indicador limit 1');
  perform pg_temp.reg('A17 Lectura anónima de api.indicador (con las columnas nuevas) funciona sin error', t = 'OK', t);

  -- ===== B · migración 256: unidad territorial 04 ======================================================================================
  select * into r from core.unidad_territorial where id = '04';
  perform pg_temp.reg('B01 La unidad 04: nivel estado, sin padre, cve_ent 04, cve_mun 000, cve_loc 0000, cvegeo 04, activa',
    r.id = '04' and r.nivel = 'estado' and r.id_padre is null and r.cve_ent = '04' and r.cve_mun = '000' and r.cve_loc = '0000'
    and r.cvegeo = '04' and r.activo, coalesce(r.nom_ent, '(no existe)'));
  perform pg_temp.reg('B02 Conteos: 13 municipios, 2,772 localidades, 1 estado',
    (select count(*) filter (where nivel='municipio') from core.unidad_territorial) = 13
    and (select count(*) filter (where nivel='localidad') from core.unidad_territorial) = 2772
    and (select count(*) filter (where nivel='estado') from core.unidad_territorial) = 1, '');
  perform pg_temp.reg('B03 pob_tot de la 04 = suma de los 13 municipios',
    (select pob_tot from core.unidad_territorial where id='04') = (select hab_mun from previo), (select hab_mun from previo)::text);
  perform pg_temp.reg('B04 La 04 no tiene polígono propio',
    (select count(*) from core.unidad_territorial_geom where id_unidad = '04') = 0, '');
  perform pg_temp.reg('B05 CHECK: un municipio con cve_mun 000 se rechaza',
    pg_temp.intenta($q$insert into core.unidad_territorial (id,id_padre,nivel,cve_ent,nom_ent,cve_mun,nom_mun,cve_loc,nom_loc,pob_tot,cvegeo,activo)
       values ('04999',null,'municipio','04','Campeche','000','Prueba','0000','Prueba',1,'04999',true)$q$) like '23514%', '');
  perform pg_temp.reg('B06 CHECK: nivel fuera de la lista se rechaza',
    pg_temp.intenta($q$insert into core.unidad_territorial (id,id_padre,nivel,cve_ent,nom_ent,cve_mun,nom_mun,cve_loc,nom_loc,pob_tot,cvegeo,activo)
       values ('04998',null,'region','04','Campeche','001','Prueba','0000','Prueba',1,'04998',true)$q$) like '23514%', '');
  perform pg_temp.reg('B07 CHECK: no puede haber una segunda unidad de nivel estado (llave primaria)',
    pg_temp.intenta($q$insert into core.unidad_territorial (id,id_padre,nivel,cve_ent,nom_ent,cve_mun,nom_mun,cve_loc,nom_loc,pob_tot,cvegeo,activo)
       values ('04',null,'estado','04','Campeche','000','Otra','0000','Otra',1,'04',true)$q$) like '23505%', '');
  perform pg_temp.reg('B08 CHECK: una localidad con cve_mun 000 se rechaza',
    pg_temp.intenta($q$insert into core.unidad_territorial (id,id_padre,nivel,cve_ent,nom_ent,cve_mun,nom_mun,cve_loc,nom_loc,pob_tot,cvegeo,activo)
       values ('040000001',(select id from core.unidad_territorial where nivel='municipio' order by id limit 1),'localidad','04','Campeche','000','x','0001','x',1,'040000001',true)$q$) like '23514%', '');
  perform pg_temp.reg('B09 api.estadisticas_portada sigue sumando solo los 13 municipios (habitantes igual a la suma municipal, sin duplicar la 04)',
    (select (api.estadisticas_portada() -> 'habitantes') is not null) and
    coalesce((api.estadisticas_portada() ->> 'habitantes')::numeric, (api.estadisticas_portada() #>> '{general,habitantes}')::numeric,
             (api.estadisticas_portada() #>> '{generales,habitantes}')::numeric) = (select hab_mun from previo),
    'habitantes = ' || coalesce(api.estadisticas_portada() ->> 'habitantes', '(sin dato)'));
  perform pg_temp.reg('B10 La regla de Ismael: la suma municipal con nivel = municipio da la suma buena; sin el filtro duplica',
    (select sum(pob_tot) from core.unidad_territorial where nivel='municipio') = (select hab_mun from previo)
    and (select sum(pob_tot) from core.unidad_territorial where nivel in ('municipio','estado')) = 2 * (select hab_mun from previo), '');
  perform pg_temp.reg('B11 api.geojson_unidades(''municipios'') no incluye la 04',
    not (coalesce(api.geojson_unidades('municipios')::text, '') like '%"04"%'), '');

  -- Medición en la 04 (indicador aprobado; la captura el Administrador desde la 265)
  perform pg_temp.actua(c_cap);
  v_json := api.fn_guardar_medicion(jsonb_build_object('id_indicador', v_apr, 'id_unidad', '04', 'tipo_periodo', 'anual', 'anio', 2031, 'valor', 12.5));
  perform pg_temp.reg('B12 El Administrador guarda una medición en la unidad 04 de un indicador aprobado (borrador)',
    v_json ->> 'id_unidad' = '04' and v_json ->> 'estado' = 'borrador' and (v_json ->> 'valor')::numeric = 12.5, '');
  perform pg_temp.actua(c_cap);
  perform pg_temp.reg('B13 La misma medición repetida en la 04 se rechaza como duplicada (23505)',
    pg_temp.intenta(format('select api.fn_guardar_medicion(jsonb_build_object(''id_indicador'', %L, ''id_unidad'', ''04'', ''tipo_periodo'', ''anual'', ''anio'', 2031, ''valor'', 13))', v_apr)) like '23505%', '');
  perform pg_temp.actua(c_cap);
  perform pg_temp.reg('B14 api.fn_mediciones_devueltas corre sin error con la 04 en la base',
    pg_temp.intenta('select * from api.fn_mediciones_devueltas()') = 'OK', '');
  perform pg_temp.sin_identidad();

  -- ===== C · migración 257: esquema rast ===============================================================================================
  perform pg_temp.reg('C01 rast.capa_raster (19 columnas) y rast.capa_raster_clase (6 columnas) existen',
    (select count(*) from information_schema.columns where table_schema='rast' and table_name='capa_raster') = 19
    and (select count(*) from information_schema.columns where table_schema='rast' and table_name='capa_raster_clase') = 6, '');
  perform pg_temp.reg('C02 Las dos tablas tienen RLS activo y ninguna política',
    (select count(*) from pg_class c join pg_namespace s on s.oid=c.relnamespace where s.nspname='rast' and c.relkind='r' and c.relrowsecurity) = 2
    and (select count(*) from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace s on s.oid=c.relnamespace where s.nspname='rast') = 0, '');
  perform pg_temp.reg('C03 Ni anon ni authenticated tienen permisos sobre rast',
    (select count(*) from information_schema.role_table_grants where table_schema='rast' and grantee in ('anon','authenticated','PUBLIC')) = 0, '');
  perform pg_temp.anonimo();
  t := pg_temp.intenta('select count(*) from rast.capa_raster');
  perform pg_temp.reg('C04 anon NO puede leer rast.capa_raster (42501)', t like '42501%', t);
  perform pg_temp.sin_identidad();
  perform pg_temp.autenticado(c_tit);
  t := pg_temp.intenta('select count(*) from rast.capa_raster');
  perform pg_temp.reg('C05 Ni el Titular autenticado lee rast por la API hasta que Ismael decida la política (42501)', t like '42501%', t);
  perform pg_temp.sin_identidad();

  insert into rast.capa_raster (clave, titulo, srid, archivo, sha256, valor_min, valor_max, tipo_render, tipo_rampa, nodata)
    values ('ZZ_C12', 'Ráster de prueba', 4326, 'prueba.tif', repeat('a', 64), 0, 100, 'singlebandpseudocolor', 'turbo', -3.4028234663852886e+38);
  perform pg_temp.reg('C06 Se inserta un ráster válido (estatus borrador, banda 1, opacidad 1 por omisión; nodata de -3.4e38 cabe)',
    (select estatus = 'borrador' and banda = 1 and opacidad = 1 and nodata < -3e38 from rast.capa_raster where clave = 'ZZ_C12'), '');
  perform pg_temp.reg('C07 clave repetida → 23505',
    pg_temp.intenta($q$insert into rast.capa_raster (clave,titulo,srid,archivo,sha256,valor_min,valor_max,tipo_render) values ('ZZ_C12','x',4326,'x.tif',repeat('a',64),0,1,'singlebandpseudocolor')$q$) like '23505%', '');
  perform pg_temp.reg('C08 srid 3857 → 23514',
    pg_temp.intenta($q$insert into rast.capa_raster (clave,titulo,srid,archivo,sha256,valor_min,valor_max,tipo_render) values ('ZZ_C12b','x',3857,'x.tif',repeat('a',64),0,1,'singlebandpseudocolor')$q$) like '23514%', '');
  perform pg_temp.reg('C09 sha256 con mayúsculas o de otra longitud → 23514',
    pg_temp.intenta($q$insert into rast.capa_raster (clave,titulo,srid,archivo,sha256,valor_min,valor_max,tipo_render) values ('ZZ_C12c','x',4326,'x.tif',repeat('A',64),0,1,'singlebandpseudocolor')$q$) like '23514%'
    and pg_temp.intenta($q$insert into rast.capa_raster (clave,titulo,srid,archivo,sha256,valor_min,valor_max,tipo_render) values ('ZZ_C12d','x',4326,'x.tif','abc',0,1,'singlebandpseudocolor')$q$) like '23514%', '');
  perform pg_temp.reg('C10 valor_min mayor que valor_max → 23514',
    pg_temp.intenta($q$insert into rast.capa_raster (clave,titulo,srid,archivo,sha256,valor_min,valor_max,tipo_render) values ('ZZ_C12e','x',4326,'x.tif',repeat('a',64),5,1,'singlebandpseudocolor')$q$) like '23514%', '');
  perform pg_temp.reg('C11 tipo_render distinto de singlebandpseudocolor → 23514',
    pg_temp.intenta($q$insert into rast.capa_raster (clave,titulo,srid,archivo,sha256,valor_min,valor_max,tipo_render) values ('ZZ_C12f','x',4326,'x.tif',repeat('a',64),0,1,'paletted')$q$) like '23514%', '');
  perform pg_temp.reg('C12 opacidad 2 → 23514; estatus fuera de dominio → 23514',
    pg_temp.intenta($q$insert into rast.capa_raster (clave,titulo,srid,archivo,sha256,valor_min,valor_max,tipo_render,opacidad) values ('ZZ_C12g','x',4326,'x.tif',repeat('a',64),0,1,'singlebandpseudocolor',2)$q$) like '23514%'
    and pg_temp.intenta($q$insert into rast.capa_raster (clave,titulo,srid,archivo,sha256,valor_min,valor_max,tipo_render,estatus) values ('ZZ_C12h','x',4326,'x.tif',repeat('a',64),0,1,'singlebandpseudocolor','publicado')$q$) like '23514%', '');

  insert into rast.capa_raster_clase (id_capa, orden, desde, hasta, color_hex, etiqueta)
    select id, g, (g-1)*20, g*20, '#30123B', 'Clase ' || g from rast.capa_raster, generate_series(1,5) g where clave = 'ZZ_C12';
  perform pg_temp.reg('C13 Se insertan 5 clases con orden 1 a 5',
    (select count(*) from rast.capa_raster_clase cl join rast.capa_raster rr on rr.id = cl.id_capa where rr.clave = 'ZZ_C12') = 5, '');
  perform pg_temp.reg('C14 Clase repetida (mismo orden) → 23505; desde ≥ hasta → 23514; color mal escrito → 23514',
    pg_temp.intenta($q$insert into rast.capa_raster_clase select id,1,0,1,'#000000','x' from rast.capa_raster where clave='ZZ_C12'$q$) like '23505%'
    and pg_temp.intenta($q$insert into rast.capa_raster_clase select id,9,5,5,'#000000','x' from rast.capa_raster where clave='ZZ_C12'$q$) like '23514%'
    and pg_temp.intenta($q$insert into rast.capa_raster_clase select id,9,5,6,'rojo','x' from rast.capa_raster where clave='ZZ_C12'$q$) like '23514%', '');
  delete from rast.capa_raster where clave = 'ZZ_C12';
  perform pg_temp.reg('C15 Borrar el ráster borra sus clases (cascada)',
    (select count(*) from rast.capa_raster_clase) = 0, '');

  -- ===== D · lo que no debe haber cambiado ============================================================================================
  perform pg_temp.reg('D01 Indicadores: los aprobados (2) no cambiaron y el total subió solo en el alta de prueba',
    (select count(*) from core.indicador) = (select n_ind from previo) + 1 and (select count(*) from core.indicador where estatus_aprobado) = (select n_apr from previo),
    (select n_ind from previo) || ' antes; ' || (select count(*) from core.indicador) || ' ahora (incluye 1 de prueba)');
  -- El indicador de prueba no tiene instrumento y haría fallar el chequeo de integridad por una razón que no es de las migraciones: se quita.
  delete from core.indicador_eje where id_indicador = 'ZZ-C12-01';
  delete from core.indicador where id = 'ZZ-C12-01';
  perform pg_temp.reg('D01b Quitada la prueba, el total de indicadores vuelve a ser el de antes',
    (select count(*) from core.indicador) = (select n_ind from previo), (select count(*) from core.indicador) || ' indicadores');
  perform pg_temp.reg('D02 core.verificar_integridad(): todos los chequeos en verdadero',
    (select count(*) from core.verificar_integridad()) > 0 and (select count(*) from core.verificar_integridad() where not ok) = 0,
    (select count(*) from core.verificar_integridad() where ok) || ' de ' || (select count(*) from core.verificar_integridad())
      || coalesce(' · falla: ' || (select string_agg(chequeo || ' (' || detalle || ')', '; ') from core.verificar_integridad() where not ok), ''));
  perform pg_temp.reg('D03 No existe el esquema pub (esta migración no lo crea)',
    not exists (select 1 from pg_namespace where nspname = 'pub'), '');
end $$;

select n, case when ok then 'PASA' else 'FALLA' end as resultado, caso, detalle from resultados order by n;
select count(*) filter (where ok) as pasan, count(*) filter (where not ok) as fallan from resultados;
do $$ begin
  if exists (select 1 from resultados where not ok) then raise exception 'Hay pruebas de la C12 (255-257) que fallan'; end if;
end $$;
rollback;
