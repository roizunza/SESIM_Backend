-- Reversión de la migración 257 (esquema rast con capa_raster y capa_raster_clase) · PARA REVISIÓN DE ROCÍO. NO está aplicada.
-- Borra las dos tablas y el esquema rast. Se NIEGA si alguna de las dos tablas ya tiene filas (respalda antes: pg_dump -Fc -n rast)
-- o si el esquema rast contiene algo distinto de esas dos tablas.
begin;

do $previas$
declare v_r int; v_c int; v_otros int;
begin
  select count(*) into v_r from rast.capa_raster;
  select count(*) into v_c from rast.capa_raster_clase;
  select count(*) into v_otros from pg_class c join pg_namespace s on s.oid = c.relnamespace
   where s.nspname = 'rast' and c.relkind in ('r','v','m','f','p') and c.relname not in ('capa_raster','capa_raster_clase');
  if v_r > 0 or v_c > 0 or v_otros > 0 then
    raise exception '257 reversión: capa_raster tiene % filas, capa_raster_clase % filas y rast tiene % tablas o vistas más. No se revierte.', v_r, v_c, v_otros;
  end if;
  raise notice '257 reversión previas OK: las dos tablas están vacías.';
end $previas$;

drop table rast.capa_raster_clase;
drop table rast.capa_raster;
drop schema rast;

do $final$
begin
  if exists (select 1 from pg_namespace where nspname = 'rast') then
    raise exception '257 reversión final: el esquema rast sigue existiendo.';
  end if;
  raise notice '257 reversión final OK.';
end $final$;

commit;
