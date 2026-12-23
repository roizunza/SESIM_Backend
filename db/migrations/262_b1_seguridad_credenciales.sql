-- Bloque 1 (23-dic-2026) -- Seguridad de credenciales. Sin cambios al DER (ninguna tabla ni columna nueva o distinta).
--
-- H1. api.perfil y core.perfil dejan de aceptar UPDATE directo.
--     Hasta hoy el Titular podia hacer PATCH /rest/v1/perfil con su token (grants de la 103/107 + politica de la 109) y asi
--     darse de baja a si mismo, dar de baja al ultimo Titular o cambiar roles SIN pasar por core.cambiar_activo_usuario
--     (que tiene los candados). Desde esta migracion todo cambio de perfil pasa por funciones SECURITY DEFINER:
--       alta       -> core.fn_consumir_invitacion (servicio-procesos, canje de invitacion)
--       baja/alta  -> api.fn_dar_de_baja_usuario / api.fn_reactivar_usuario -> core.cambiar_activo_usuario
--     No existe ninguna funcion para cambiar rol, ambito, municipio o dependencia de una cuenta ya creada (queda fuera de
--     este bloque; si se necesita, sera una funcion nueva con su propia decision).
--     La politica rls_perfil_update_titular (109) queda sin efecto y se retira para no dejar politicas muertas.
--
-- H6. core.cambiar_activo_usuario: candado contra la baja simultanea de dos Titulares.
--     Antes cada llamada bloqueaba solo la fila de SU objetivo: dos Titulares que se dieran de baja a la vez veian cada uno
--     "quedan 2 activos", ambos confirmaban y la plataforma se quedaba sin Titular activo. Ahora:
--       1) se toma un candado de transaccion unico (pg_advisory_xact_lock) ANTES de comprobar quien llama;
--       2) despues se comprueba el rol de quien llama (si otra transaccion ya lo dio de baja mientras esperaba, falla con 42501);
--       3) el control "ultimo Titular" cuenta los Titulares activos que QUEDARIAN (sin el objetivo), no los de ahora.
--     Los mensajes y codigos de error son los mismos que en la 224.

begin;

-- ---------------------------------------------------------------------------------------------
-- H1
-- ---------------------------------------------------------------------------------------------
revoke update on api.perfil  from public, anon, authenticated;   -- tambien retira los grants por columna de la 103/107
revoke update on core.perfil from public, anon, authenticated;   -- la vista corre con security_invoker: sin esto el UPDATE seguiria abierto en core
drop policy if exists rls_perfil_update_titular on core.perfil;

comment on view api.perfil is 'Perfiles visibles segun el rol de quien consulta (RLS de core.perfil via auth.uid()). SOLO LECTURA desde la 262: altas por invitacion, bajas y reactivaciones por api.fn_dar_de_baja_usuario / api.fn_reactivar_usuario.';

-- ---------------------------------------------------------------------------------------------
-- H6
-- ---------------------------------------------------------------------------------------------
create or replace function core.cambiar_activo_usuario(p_id uuid, p_activo boolean) returns jsonb
language plpgsql security definer set search_path = core, auth, public as $$
declare v_p core.perfil; v_titulares_que_quedan int;
begin
  -- 1) Candado unico: las bajas y reactivaciones se atienden de una en una.
  perform pg_advisory_xact_lock(hashtextextended('sesim.core.cambiar_activo_usuario', 0));
  -- 2) Ya con el candado, quien llama debe seguir siendo Titular ACTIVO (otra transaccion pudo darlo de baja mientras esperaba).
  perform core.exigir_rol(array['administrador_titular'], case when p_activo then 'reactivar usuarios' else 'dar de baja usuarios' end);
  select * into v_p from core.perfil where id_usuario = p_id for update;
  if not found then raise exception 'El usuario no existe.' using errcode = 'P0002'; end if;
  if not p_activo then
    if p_id = auth.uid() then
      raise exception 'No puedes darte de baja a ti mismo.' using errcode = '42501';
    end if;
    if v_p.rol = 'administrador_titular' and v_p.activo then
      select count(*) into v_titulares_que_quedan
        from core.perfil where rol = 'administrador_titular' and activo and id_usuario <> p_id;
      if v_titulares_que_quedan < 1 then
        raise exception 'No se puede dar de baja al ultimo Administrador Titular activo.' using errcode = '55000';
      end if;
    end if;
  end if;
  if v_p.activo = p_activo then
    raise exception 'El usuario ya esta %.', case when p_activo then 'activo' else 'dado de baja' end using errcode = '55000';
  end if;
  update core.perfil set activo = p_activo where id_usuario = p_id;
  return jsonb_build_object('id_usuario', p_id, 'activo', p_activo);
end $$;
revoke all on function core.cambiar_activo_usuario(uuid, boolean) from public, anon, authenticated;
comment on function core.cambiar_activo_usuario(uuid, boolean) is 'Baja y reactivacion logicas. Solo el Titular activo; nadie se da de baja a si mismo; nunca queda la plataforma sin Titular activo. Serializada con un candado de transaccion (262).';

notify pgrst, 'reload schema';
commit;
