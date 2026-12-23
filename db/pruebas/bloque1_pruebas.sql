-- Bloque 1 (23-dic-2026) -- Pruebas de seguridad de credenciales y de lectura por perfil, contra la base REAL del ambiente.
--   H1  Nadie edita api.perfil / core.perfil directo (migracion 262); la baja y la reactivacion siguen funcionando por funcion.
--   H6  core.cambiar_activo_usuario: candado, Titular dado de baja ya no actua, nombres de error iguales a la 224.
--   RLS Administrador ve la trazabilidad completa (salvo invitaciones, que son del Titular); el Capturista ve lo suyo en
--       "Aprobadas" (capa propia en api.capa + su bitacora operativa) y no lo ajeno. Preventivo: sin cambios de politicas.
-- Todo corre dentro de una transaccion que termina en ROLLBACK. La carrera de dos sesiones se prueba aparte:
-- scripts/pruebas-bloque1-carrera.sh.
--
-- Uso:  psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f db/pruebas/bloque1_pruebas.sql      (o ./scripts/pruebas-bloque1.sh)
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
create function pg_temp.cuenta(q text) returns bigint language plpgsql as $$
declare n bigint; begin
  begin execute 'select count(*) from (' || q || ') x' into n; exception when others then return -1; end; return n; end $$;
create function pg_temp.reg(c text, ok boolean, d text) returns void language plpgsql as $$
begin
  perform pg_temp.sin_identidad();
  insert into resultados(caso, ok, detalle) values (c, coalesce(ok, false), d);
end $$;
-- Una capa vectorial no se valida sin al menos un elemento en core.capa_vector (migracion 252): fixture minimo.
create function pg_temp.con_geometria(p text) returns void language plpgsql as $$
declare v_rol text := current_user;
begin
  execute 'reset role';
  insert into core.capa_vector (id_capa, id_origen, cve_ent, cve_mun) values (p, 'fixture-' || p, '04', '001');
  if v_rol <> session_user then execute format('set local role %I', v_rol); end if;
end $$;
grant all on pg_temp.resultados to public;

insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-00000000c0a1', 'cap.a@prueba.mx'),
 ('00000000-0000-0000-0000-00000000c0b2', 'cap.b@prueba.mx'),
 ('00000000-0000-0000-0000-0000000000ad', 'adm@prueba.mx'),
 ('00000000-0000-0000-0000-0000000000a7', 'tit@prueba.mx'),
 ('00000000-0000-0000-0000-0000000000a8', 'tit2@prueba.mx'),
 ('00000000-0000-0000-0000-0000000000a0', 'aud@prueba.mx');
insert into core.perfil (id_usuario, nombre, rol, creado_en) values
 ('00000000-0000-0000-0000-00000000c0a1', 'Capturista A', 'capturista', '2030-01-01 10:00+00'),
 ('00000000-0000-0000-0000-00000000c0b2', 'Capturista B', 'capturista', '2030-01-01 11:00+00'),
 ('00000000-0000-0000-0000-0000000000ad', 'Administrador',  'administrador', '2030-01-01 12:00+00'),
 ('00000000-0000-0000-0000-0000000000a7', 'Titular',        'administrador_titular', '2030-01-01 13:00+00'),
 ('00000000-0000-0000-0000-0000000000a8', 'Titular 2',      'administrador_titular', '2030-01-01 13:30+00'),
 ('00000000-0000-0000-0000-0000000000a0', 'Auditor',        'auditor', '2030-01-01 14:00+00');

do $$
declare
  ca uuid := '00000000-0000-0000-0000-00000000c0a1'; cb uuid := '00000000-0000-0000-0000-00000000c0b2';
  ad uuid := '00000000-0000-0000-0000-0000000000ad';
  ti uuid := '00000000-0000-0000-0000-0000000000a7'; t2 uuid := '00000000-0000-0000-0000-0000000000a8';
  au uuid := '00000000-0000-0000-0000-0000000000a0';
  ficha jsonb := '{"custodio":"SEDUMOP","fuente_origen":"Prueba","linaje":"Levantamiento de prueba","sistema_coordenadas":"EPSG:6372","restriccion_uso":"pública"}';
  r text; n bigint; n2 bigint; n3 bigint; v_ind text; quien uuid; v_ban timestamptz; antes int;
  p_ca uuid; p_ti uuid; ids_perfil uuid[];
begin
  -- api.perfil expone el id del PERFIL (no el id_usuario de GoTrue): se resuelve aqui, como superusuario.
  select id into p_ca from core.perfil where id_usuario = ca;
  select id into p_ti from core.perfil where id_usuario = ti;

  ---------------------------------------------------------------- H1: NADIE EDITA PERFIL DIRECTO
  foreach quien in array array[ti, t2, ad, ca, au] loop
    perform pg_temp.yo(quien);
    r := pg_temp.intenta(format($q$update api.perfil set activo = false where id = %L$q$, p_ca));
    perform pg_temp.reg('H1.01 UPDATE directo de api.perfil.activo (' || (select rol from core.perfil where id_usuario = quien) || ') falla con 42501',
      r like '42501%', r);
  end loop;
  -- Se cuenta solo entre las 6 cuentas de esta prueba: la base real puede traer cuentas previas (algunas inactivas) que no son nuestras.
  perform pg_temp.reg('H1.02 Despues de esos intentos nadie (de las cuentas de la prueba) cambio de estado',
    (select count(*) from core.perfil where not activo and id_usuario in (ca, cb, ad, ti, t2, au)) = 0, '');

  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$update api.perfil set activo = false where id = %L$q$, p_ti));
  perform pg_temp.reg('H1.03 El Titular no se da de baja a si mismo saltandose la funcion (42501)', r like '42501%'
    and (select activo from core.perfil where id_usuario = ti) is not distinct from true, r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$update api.perfil set rol = 'auditor' where id = %L$q$, p_ti));
  perform pg_temp.reg('H1.04 El Titular no cambia roles por UPDATE directo (42501)', r like '42501%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$update api.perfil set dependencia = 'X', ambito = 'municipal', cve_mun = '004' where id = %L$q$, p_ca));
  perform pg_temp.reg('H1.05 Tampoco dependencia, ambito ni municipio (42501)', r like '42501%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$update core.perfil set activo = false where id_usuario = %L$q$, ca));
  perform pg_temp.reg('H1.06 UPDATE directo de core.perfil como authenticated falla con 42501', r like '42501%', r);
  perform pg_temp.anonimo();
  r := pg_temp.intenta(format($q$update api.perfil set activo = false where id = %L$q$, p_ca));
  perform pg_temp.reg('H1.07 El visitante anonimo tampoco (42501)', r like '42501%', r);

  -- Si la base aun fuera vulnerable (antes de la 262) los UPDATE de arriba habrian surtido efecto: se restaura el fixture
  -- para que el resto de las pruebas siga y la lista de FALLA sea completa, en vez de cortarse a media corrida.
  perform pg_temp.sin_identidad();
  update core.perfil set activo = true, ambito = 'estatal', cve_mun = null, dependencia = null,
         rol = case id_usuario when ca then 'capturista' when cb then 'capturista' when ad then 'administrador'
                               when ti then 'administrador_titular' when t2 then 'administrador_titular' else 'auditor' end
   where id_usuario in (ca, cb, ad, ti, t2, au);   -- solo las 6 cuentas de la prueba: nunca las reales del ambiente (aunque sea dentro del ROLLBACK)
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('H1.08 Ningun privilegio UPDATE (de tabla ni de columna) para anon, authenticated o public en api.perfil ni core.perfil',
    (select count(*) from (select grantee from information_schema.role_table_grants
                            where table_name = 'perfil' and table_schema in ('api','core') and privilege_type = 'UPDATE'
                           union all select grantee from information_schema.column_privileges
                            where table_name = 'perfil' and table_schema in ('api','core') and privilege_type = 'UPDATE'
                              and grantee in ('anon','authenticated','PUBLIC')) x
      where grantee in ('anon','authenticated','PUBLIC')) = 0, '');
  perform pg_temp.reg('H1.09 No queda ninguna politica de UPDATE en core.perfil',
    (select count(*) from pg_policies where schemaname = 'core' and tablename = 'perfil' and cmd in ('UPDATE','ALL')) = 0, '');

  -- lo que SI debe seguir funcionando ------------------------------------------------------------------------------------------
  -- api.perfil expone el id del PERFIL: se toman los 6 ids de la prueba como superusuario y se filtra por ellos, para que el conteo
  -- sea igual en una base limpia y en una con cuentas previas. El Capturista, en cambio, se cuenta SIN filtro: debe ver 1 sola fila
  -- en toda la tabla (si viera otras, la politica de lectura estaria rota, y eso es justo lo que se prueba).
  perform pg_temp.sin_identidad();
  select array_agg(id) into ids_perfil from core.perfil where id_usuario in (ca, cb, ad, ti, t2, au);
  perform pg_temp.yo(ti);
  n := pg_temp.cuenta(format($q$select 1 from api.perfil where id = any (%L::uuid[])$q$, ids_perfil));
  perform pg_temp.yo(ca); n2 := pg_temp.cuenta('select 1 from api.perfil');
  perform pg_temp.reg('H1.10 La lectura no cambia: el Titular ve a los 6 de la prueba, el Capturista solo su fila', n = 6 and n2 = 1, n || '/' || n2);
  perform pg_temp.yo(ca);
  perform pg_temp.reg('H1.11 api.mi_perfil sigue devolviendo la fila propia', pg_temp.cuenta('select 1 from api.mi_perfil') = 1, '');
  -- El hook de GoTrue corre como supabase_auth_admin. No se hace SET ROLE a ese rol: en el ambiente real quien corre las pruebas
  -- (postgres) no es superusuario y no es miembro de supabase_auth_admin (42501). Se comprueba por catalogo lo que el hook necesita:
  -- usar el esquema, ejecutar el hook, leer core.perfil (privilegio + politica de solo lectura de la 125) y NO poder modificarlo.
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('H1.12 El hook de GoTrue (supabase_auth_admin) sigue pudiendo leer el rol: usa core, ejecuta el hook, lee core.perfil con su politica',
    has_schema_privilege('supabase_auth_admin', 'core', 'usage')
    and has_function_privilege('supabase_auth_admin', 'core.custom_access_token_hook(jsonb)', 'execute')
    and has_table_privilege('supabase_auth_admin', 'core.perfil', 'select')
    and exists (select 1 from pg_policies where schemaname = 'core' and tablename = 'perfil' and cmd = 'SELECT'
                  and 'supabase_auth_admin' = any (roles)), '');
  perform pg_temp.reg('H1.12b ...y supabase_auth_admin no puede modificar perfil (ni UPDATE, ni INSERT, ni DELETE)',
    not has_table_privilege('supabase_auth_admin', 'core.perfil', 'update')
    and not has_table_privilege('supabase_auth_admin', 'core.perfil', 'insert')
    and not has_table_privilege('supabase_auth_admin', 'core.perfil', 'delete'), '');

  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_dar_de_baja_usuario(%L)$q$, cb));
  perform pg_temp.sin_identidad();
  select banned_until into v_ban from auth.users where id = cb;
  perform pg_temp.reg('H1.13 La baja por funcion sigue andando: perfil inactivo, cuenta bloqueada en GoTrue y evento en bitacora',
    r = 'OK' and (select not activo from core.perfil where id_usuario = cb) and v_ban > now() + interval '50 years'
    and (select count(*) from core.bitacora where objetivo_id_usuario = cb and accion = 'baja' and actor_id_usuario = ti) = 1, r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_reactivar_usuario(%L)$q$, cb));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('H1.14 La reactivacion sigue andando: perfil activo, cuenta desbloqueada y evento en bitacora',
    r = 'OK' and (select activo from core.perfil where id_usuario = cb) and (select banned_until from auth.users where id = cb) is null
    and (select count(*) from core.bitacora where objetivo_id_usuario = cb and accion = 'reactivacion') = 1, r);

  ---------------------------------------------------------------- H6: core.cambiar_activo_usuario
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_dar_de_baja_usuario(%L)$q$, ti));
  perform pg_temp.reg('H6.01 Nadie se da de baja a si mismo: 42501 y sigue activo', r like '42501%No puedes darte de baja%'
    and (select activo from core.perfil where id_usuario = ti), r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_dar_de_baja_usuario(%L)$q$, t2));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('H6.02 Con dos Titulares activos, uno puede dar de baja al otro: queda uno activo',
    r = 'OK' and (select count(*) from core.perfil where rol = 'administrador_titular' and activo and id_usuario in (ti, t2)) = 1, r);
  perform pg_temp.yo(t2);
  r := pg_temp.intenta(format($q$select api.fn_dar_de_baja_usuario(%L)$q$, ca));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('H6.03 El Titular ya dado de baja no da de baja a nadie (42501) y el objetivo sigue activo',
    r like '42501%' and (select activo from core.perfil where id_usuario = ca), r);
  perform pg_temp.yo(t2);
  r := pg_temp.intenta(format($q$select api.fn_dar_de_baja_usuario(%L)$q$, ti));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('H6.04 ...ni siquiera al unico Titular que queda: la plataforma no se queda sin Titular activo',
    r like '42501%' and (select activo from core.perfil where id_usuario = ti), r);
  perform pg_temp.yo(t2);
  r := pg_temp.intenta(format($q$select api.fn_reactivar_usuario(%L)$q$, t2));
  perform pg_temp.reg('H6.05 El Titular dado de baja tampoco se reactiva a si mismo (42501)', r like '42501%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_reactivar_usuario(%L)$q$, t2));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('H6.06 El Titular activo si reactiva al otro', r = 'OK' and (select activo from core.perfil where id_usuario = t2), r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta($q$select api.fn_dar_de_baja_usuario('00000000-0000-0000-0000-0000000000ff')$q$);
  perform pg_temp.reg('H6.07 Baja de una cuenta que no existe: P0002', r like 'P0002%', r);
  perform pg_temp.yo(ti);
  r := pg_temp.intenta(format($q$select api.fn_reactivar_usuario(%L)$q$, ca));
  perform pg_temp.reg('H6.08 Reactivar a quien ya esta activo: 55000', r like '55000%', r);
  perform pg_temp.yo(ad);
  r := pg_temp.intenta(format($q$select api.fn_dar_de_baja_usuario(%L)$q$, ca));
  perform pg_temp.reg('H6.09 Solo el Titular da de baja: el Administrador recibe 42501', r like '42501%', r);

  perform pg_temp.yo(ti);
  perform pg_temp.intenta(format($q$select api.fn_dar_de_baja_usuario(%L)$q$, cb));
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('H6.10 La funcion toma el candado de transaccion que serializa las bajas (advisory lock en esta sesion)',
    (select count(*) from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and granted) >= 1, '');
  perform pg_temp.reg('H6.11 core.cambiar_activo_usuario no es ejecutable por la API; las api.fn_* si, solo por authenticated',
    not has_function_privilege('authenticated', 'core.cambiar_activo_usuario(uuid,boolean)', 'execute')
    and not has_function_privilege('anon', 'core.cambiar_activo_usuario(uuid,boolean)', 'execute')
    and has_function_privilege('authenticated', 'api.fn_dar_de_baja_usuario(uuid)', 'execute')
    and not has_function_privilege('anon', 'api.fn_dar_de_baja_usuario(uuid)', 'execute'), '');
  update core.perfil set activo = true where id_usuario in (cb, t2);

  ---------------------------------------------------------------- RLS (preventivo): TRAZABILIDAD DEL ADMINISTRADOR Y «APROBADAS» DEL CAPTURISTA
  select id into v_ind from core.indicador where estatus_aprobado order by id limit 1;
  perform pg_temp.yo(ca);
  r := pg_temp.intenta(format($q$select api.fn_guardar_capa(%L)$q$,
        jsonb_build_object('id','TB1-01','titulo','Capa del Bloque 1','tipo_geometria','Punto','srid_origen',6372,'metadatos_extra',ficha)));
  perform pg_temp.yo(ca);
  r := r || '|' || pg_temp.intenta(format($q$select api.fn_vincular_capa_indicador('TB1-01', %L)$q$, v_ind));
  perform pg_temp.yo(ca);
  r := r || '|' || pg_temp.intenta($q$select api.fn_enviar_capa_revision('TB1-01')$q$);
  perform pg_temp.con_geometria('TB1-01');
  perform pg_temp.yo(ad);
  r := r || '|' || pg_temp.intenta($q$select api.fn_dictaminar_capa('TB1-01','validar')$q$);
  perform pg_temp.sin_identidad();
  perform pg_temp.reg('X00 Preparacion: el Capturista crea, vincula y envia; el Administrador valida (capa en vigente_admin)',
    r = 'OK|OK|OK|OK' and (select estatus from core.capa where id = 'TB1-01') = 'vigente_admin', r);

  perform pg_temp.yo(ca);
  perform pg_temp.reg('X01 «Aprobadas»: el Capturista que la subio ve su capa en api.capa con estatus vigente_admin',
    pg_temp.cuenta($q$select 1 from api.capa where id = 'TB1-01' and estatus = 'vigente_admin'$q$) = 1, '');
  perform pg_temp.yo(ca);
  n := pg_temp.cuenta($q$select 1 from api.bitacora_operativa where tabla = 'capa' and recurso_id = 'TB1-01'$q$);
  perform pg_temp.reg('X02 «Aprobadas»: en su bitacora operativa aparecen los eventos de esa capa (nuevo, envio, aprobacion)', n >= 3, n::text);
  perform pg_temp.yo(ca);
  n := pg_temp.cuenta($q$select 1 from api.bitacora_operativa where tabla = 'capa' and recurso_id = 'TB1-01' and operacion = 'aprobacion'$q$);
  perform pg_temp.reg('X03 Ve tambien la APROBACION hecha por el Administrador (lo que la administracion decidio sobre lo suyo)', n = 1, n::text);
  perform pg_temp.yo(ca);
  n := pg_temp.cuenta($q$select 1 from api.capa c where c.estatus in ('vigente_admin','vigente_publico')
                          and c.id in (select recurso_id from api.bitacora_operativa where tabla = 'capa')$q$);
  perform pg_temp.reg('X04 La regla de «Aprobadas» (capas vigentes cuyo id esta en mi bitacora) devuelve exactamente 1 capa', n = 1, n::text);
  perform pg_temp.yo(cb);
  n := pg_temp.cuenta($q$select 1 from api.capa where id = 'TB1-01'$q$);
  n2 := pg_temp.cuenta($q$select 1 from api.bitacora_operativa where recurso_id = 'TB1-01'$q$);
  n3 := pg_temp.cuenta($q$select 1 from api.capa c where c.estatus in ('vigente_admin','vigente_publico')
                          and c.id in (select recurso_id from api.bitacora_operativa where tabla = 'capa')$q$);
  perform pg_temp.reg('X05 Otro Capturista ve la capa vigente pero NO tiene sus eventos: no le sale en sus «Aprobadas»', n = 1 and n2 = 0 and n3 = 0, n || '/' || n2 || '/' || n3);

  perform pg_temp.sin_identidad();
  select count(*) into antes from core.bitacora_cambio where tabla_afectada in ('capa','instrumento_origen');
  perform pg_temp.yo(ad);  n  := pg_temp.cuenta('select 1 from api.bitacora_operativa');
  perform pg_temp.yo(ti);  n2 := pg_temp.cuenta('select 1 from api.bitacora_operativa');
  perform pg_temp.yo(au);  n3 := pg_temp.cuenta('select 1 from api.bitacora_operativa');
  perform pg_temp.reg('X06 /trazabilidad (capas e instrumentos): Administrador, Titular y Auditor ven TODO el historial, igual que la tabla',
    n = antes and n2 = antes and n3 = antes and antes > 0, n || '/' || n2 || '/' || n3 || ' de ' || antes);

  perform pg_temp.yo(ti);
  perform pg_temp.intenta($q$select api.fn_emitir_invitacion('nueva.persona@prueba.mx', 'capturista')$q$);
  perform pg_temp.sin_identidad();
  select count(*) into antes from core.bitacora_cambio where tabla_afectada not in ('capa','instrumento_origen');
  select count(*) into n from core.bitacora_cambio where tabla_afectada not in ('capa','instrumento_origen','invitacion');
  perform pg_temp.yo(ad);  n2 := pg_temp.cuenta('select 1 from api.bitacora_catalogos');
  perform pg_temp.yo(ti);  n3 := pg_temp.cuenta('select 1 from api.bitacora_catalogos');
  perform pg_temp.reg('X07 /trazabilidad (indicadores, vinculos, umbrales): el Administrador ve todo salvo las invitaciones, que son del Titular',
    n2 = n and n3 = antes and antes >= n, n2 || ' (admin) / ' || n3 || ' (titular); esperado ' || n || ' y ' || antes);
  perform pg_temp.yo(au); n2 := pg_temp.cuenta('select 1 from api.bitacora_catalogos');
  perform pg_temp.reg('X08 El Auditor ve la bitacora de catalogos completa', n2 = antes, n2 || ' de ' || antes);
end $$;

select n, case when ok then 'PASA' else 'FALLA' end as resultado, caso, detalle from resultados order by n;
select count(*) filter (where ok) as pasan, count(*) filter (where not ok) as fallan from resultados;
do $$ begin
  if exists (select 1 from resultados where not ok) then raise exception 'Hay pruebas del Bloque 1 que fallan'; end if;
end $$;
rollback;
