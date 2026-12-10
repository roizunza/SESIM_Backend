-- Reversión de la migración 256 (unidad territorial 04 de nivel «estado») · PARA REVISIÓN DE ROCÍO. NO está aplicada.
-- Quita la unidad '04' y devuelve los CHECK de core.unidad_territorial a su definición de la migración 201.
-- Se NIEGA si la unidad '04' ya tiene mediciones o elementos de capa: en ese caso hay que decidir qué hacer con ellos antes (no se borran aquí).
begin;

do $previas$
declare v_med int; v_vec int; v_otros int;
begin
  select count(*) into v_med from core.medicion_indicador where id_unidad = '04';
  select count(*) into v_vec from core.capa_vector where id_unidad = '04';
  select count(*) into v_otros from core.unidad_territorial where nivel = 'estado' and id <> '04';
  if v_med > 0 or v_vec > 0 or v_otros > 0 then
    raise exception '256 reversión: la unidad 04 tiene % mediciones y % elementos de capa, y hay % unidades de nivel estado distintas de la 04. No se revierte.', v_med, v_vec, v_otros;
  end if;
  raise notice '256 reversión previas OK: la unidad 04 no tiene mediciones ni elementos de capa.';
end $previas$;

delete from core.unidad_territorial where id = '04' and nivel = 'estado';

alter table core.unidad_territorial
  drop constraint unidad_territorial_nivel_check,
  drop constraint unidad_territorial_id_check,
  drop constraint unidad_territorial_cvegeo_check,
  drop constraint unidad_territorial_cve_mun_check,
  drop constraint unidad_jerarquia;

alter table core.unidad_territorial
  add constraint unidad_territorial_nivel_check  check (nivel in ('municipio','localidad')),
  add constraint unidad_territorial_id_check     check (id ~ '^04[0-9]{3}([0-9]{4})?$'),
  add constraint unidad_territorial_cvegeo_check check (cvegeo ~ '^04[0-9]{3}([0-9]{4})?$'),
  add constraint unidad_territorial_cve_mun_check check (cve_mun ~ '^(00[1-9]|01[0-3])$'),
  add constraint unidad_jerarquia check (
    (nivel = 'municipio' and id_padre is null and cve_loc = '0000' and length(id) = 5 and cvegeo = id)
    or
    (nivel = 'localidad' and id_padre is not null and length(id) = 9 and right(id, 4) = cve_loc and cve_loc <> '0000'));

comment on column core.unidad_territorial.nivel is 'municipio | localidad.';
comment on column core.unidad_territorial.cve_mun is 'Clave del municipio donde está hoy la unidad.';

do $final$
declare n_mun int; n_loc int; n_est int;
begin
  select count(*) filter (where nivel = 'municipio'), count(*) filter (where nivel = 'localidad'), count(*) filter (where nivel = 'estado')
    into n_mun, n_loc, n_est from core.unidad_territorial;
  if n_mun <> 13 or n_loc <> 2772 or n_est <> 0 then
    raise exception '256 reversión final: municipios % (13), localidades % (2772), estado % (0).', n_mun, n_loc, n_est;
  end if;
  raise notice '256 reversión final OK.';
end $final$;

notify pgrst, 'reload schema';
commit;
