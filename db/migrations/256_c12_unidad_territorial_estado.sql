-- Semaforización · unidad territorial 04 de nivel «estado» · PARA REVISIÓN DE ROCÍO. NO está aplicada.
-- Redactada el 2026-12-07 y probada en una base LOCAL (copia armada con las migraciones 099 a 252, no la VM).
-- Autorización de Ismael (D1, 2026-12-07): ampliar el CHECK de core.unidad_territorial.nivel para aceptar 'estado' e insertar la unidad '04'
-- (Campeche). Regla obligatoria que él fijó: toda suma o promedio municipal debe filtrar nivel = 'municipio' para excluir siempre la unidad '04'.
-- Va después de la 255 (la columna core.indicador.nivel_estatal) pero no depende de ella.
--
-- QUÉ CAMBIA
--   1. core.unidad_territorial: los CHECK que hoy impiden una unidad estatal se amplían, y nada más:
--        nivel                  municipio | localidad  →  municipio | localidad | estado
--        id y cvegeo            04 + 3 dígitos (+ 4)   →  también '04' solo
--        cve_mun                001 a 013              →  también '000' (la convención de capa_vector para lo que no cae en un municipio)
--        unidad_jerarquia       2 ramas                →  3 ramas; municipio y localidad siguen exigiendo cve_mun distinto de '000'
--   2. Una fila nueva:
--        id '04' · nivel 'estado' · sin padre · cve_ent '04' · nom_ent 'Campeche' · cve_mun '000' · cve_loc '0000'
--        nom_mun y nom_loc 'Estado de Campeche' (los dos son NOT NULL y no vacíos) · cvegeo '04' · activo
--        pob_tot = suma de pob_tot de los 13 municipios al momento de aplicar (valor derivado de la propia tabla, no un dato nuevo)
--      Sin fila en core.unidad_territorial_geom: la unidad no tiene polígono propio y no se dibuja en el mapa de municipios.
--
-- QUÉ NO CAMBIA
--   Los 13 municipios y las 2,772 localidades (ni una fila). Políticas RLS, funciones, vistas. Las funciones que ya filtran por nivel
--   (api.estadisticas_portada, api.geojson_unidades, core.derivar_territorio) siguen excluyendo la unidad '04' sin tocarlas.
--
-- ASPECTOS A SABER (los cierra el front y el backend, no esta migración)
--   · api.unidad_territorial es un select directo: la unidad '04' aparece en el catálogo. El front debe filtrar nivel = 'municipio' donde
--     hoy lista municipios, y ofrecer la unidad '04' al capturar un indicador con nivel_estatal = true.
--   · api.fn_mediciones_devueltas arma el nombre de la unidad con «nom_loc, nom_mun» para todo lo que no es municipio: para la '04'
--     saldría «Estado de Campeche, Estado de Campeche». Es solo una etiqueta; corregirla es un cambio de función aparte (no incluido).
--   · Una cuenta de ámbito municipal (hoy ninguna) no puede capturar en la '04': su cve_mun nunca coincide con '000'. Es lo esperado.
--   · Reversión: db/reversiones/256_revertir_unidad_territorial_estado.sql. Se niega si la '04' ya tiene mediciones o elementos de capa.

begin;

-- 0. Comprobaciones previas -------------------------------------------------------------------------------------------------------
do $previas$
declare n_mun int; n_loc int; n_otro int; n_04 int; v_def text;
begin
  select count(*) filter (where nivel = 'municipio'), count(*) filter (where nivel = 'localidad'),
         count(*) filter (where nivel not in ('municipio','localidad')), count(*) filter (where id = '04')
    into n_mun, n_loc, n_otro, n_04 from core.unidad_territorial;
  if n_mun <> 13 or n_loc <> 2772 or n_otro <> 0 or n_04 <> 0 then
    raise exception '256 previas: municipios % (13), localidades % (2772), otros niveles % (0), unidad 04 ya existe % (0).', n_mun, n_loc, n_otro, n_04;
  end if;
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'core.unidad_territorial'::regclass and conname = 'unidad_territorial_nivel_check';
  if v_def is null or v_def not like '%''municipio''%' or v_def like '%''estado''%' then
    raise exception '256 previas: unidad_territorial_nivel_check no es la definición de la 201: %.', coalesce(v_def, '(no existe)');
  end if;
  raise notice '256 previas OK: % municipios, % localidades, sin unidad 04.', n_mun, n_loc;
end $previas$;

-- 1. CHECK ampliados -----------------------------------------------------------------------------------------------------------------
alter table core.unidad_territorial
  drop constraint unidad_territorial_nivel_check,
  drop constraint unidad_territorial_id_check,
  drop constraint unidad_territorial_cvegeo_check,
  drop constraint unidad_territorial_cve_mun_check,
  drop constraint unidad_jerarquia;

alter table core.unidad_territorial
  add constraint unidad_territorial_nivel_check  check (nivel in ('municipio','localidad','estado')),
  add constraint unidad_territorial_id_check     check (id ~ '^04([0-9]{3}([0-9]{4})?)?$'),
  add constraint unidad_territorial_cvegeo_check check (cvegeo ~ '^04([0-9]{3}([0-9]{4})?)?$'),
  add constraint unidad_territorial_cve_mun_check check (cve_mun ~ '^(000|00[1-9]|01[0-3])$'),
  add constraint unidad_jerarquia check (
    -- municipio: sin padre, cve_loc 0000, id de 5 dígitos.
    (nivel = 'municipio' and id_padre is null and cve_loc = '0000' and length(id) = 5 and cvegeo = id and cve_mun <> '000')
    or
    -- localidad: con padre (el municipio donde está hoy), id de 9 dígitos que termina en su cve_loc.
    (nivel = 'localidad' and id_padre is not null and length(id) = 9 and right(id, 4) = cve_loc and cve_loc <> '0000' and cve_mun <> '000')
    or
    -- estado: la entidad completa; sin padre, id de 2 dígitos, cve_mun 000 y cve_loc 0000.
    (nivel = 'estado' and id_padre is null and id = cve_ent and length(id) = 2 and cvegeo = id and cve_mun = '000' and cve_loc = '0000'));

comment on column core.unidad_territorial.nivel is 'municipio | localidad | estado. «estado» es la unidad 04 (Campeche completo): sirve para capturar los indicadores con nivel_estatal = true. Toda suma o promedio municipal debe filtrar nivel = ''municipio''.';
comment on column core.unidad_territorial.cve_mun is 'Clave del municipio donde está hoy la unidad. 000 solo en la unidad 04 (nivel estado).';

-- 2. La unidad 04 ----------------------------------------------------------------------------------------------------------------------
insert into core.unidad_territorial (id, id_padre, nivel, cve_ent, nom_ent, cve_mun, nom_mun, cve_loc, nom_loc, pob_tot, cvegeo, activo)
select '04', null, 'estado', '04', 'Campeche', '000', 'Estado de Campeche', '0000', 'Estado de Campeche',
       coalesce(sum(m.pob_tot), 0)::integer, '04', true
  from core.unidad_territorial m
 where m.nivel = 'municipio';

-- 3. Comprobación final: si algo no quedó como se dijo, deshace todo ---------------------------------------------------------------
do $final$
declare n_mun int; n_loc int; n_est int; v_pob_est int; v_pob_mun bigint; n_geo int;
begin
  select count(*) filter (where nivel = 'municipio'), count(*) filter (where nivel = 'localidad'), count(*) filter (where nivel = 'estado'),
         max(pob_tot) filter (where id = '04'), sum(pob_tot) filter (where nivel = 'municipio')
    into n_mun, n_loc, n_est, v_pob_est, v_pob_mun from core.unidad_territorial;
  select count(*) into n_geo from core.unidad_territorial_geom where id_unidad = '04';
  if n_mun <> 13 or n_loc <> 2772 or n_est <> 1 or v_pob_est is distinct from v_pob_mun or n_geo <> 0 then
    raise exception '256 final: municipios % (13), localidades % (2772), estado % (1), pob_tot 04 % contra suma de municipios %, geometrías de la 04 % (0).',
      n_mun, n_loc, n_est, v_pob_est, v_pob_mun, n_geo;
  end if;
  raise notice '256 final OK: % municipios, % localidades y la unidad 04 (pob_tot %, igual a la suma de los municipios).', n_mun, n_loc, v_pob_est;
end $final$;

notify pgrst, 'reload schema';
commit;
