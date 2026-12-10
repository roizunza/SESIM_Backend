-- Ciclo 12 · Punto 2 (flujo del Capturista con simbología) · Categorías desde una columna del archivo.
-- Redactada el 2026-12-09 y probada SOLO en una base local de pruebas (migraciones 099–252, sin 253). NO se ha aplicado en la VM.
-- Decisiones de Rocío (09-dic-2026) que implementa: tope de 15 categorías; «Sin categoría» para valores vacíos o nulos;
-- sin tocar el DER (core.capa_vector.clasif existe desde la 205); con reversión.
--
-- QUÉ CAMBIA (ninguna tabla del DER: no hay columnas ni restricciones nuevas)
--   1. core.tope_categorias(): una sola fuente en la base del máximo de valores distintos para una simbología por categorías (15).
--   2. core.asignar_clasif_capa(id, modo, columna): copia, a core.capa_vector.clasif, el valor de una columna que la ingesta ya dejó en
--      core.capa_vector.propiedades. Valor = texto sin espacio, tabulador, CR ni LF en los extremos; vacío o nulo → 'Sin categoría'. Rechaza (22023) si la columna no existe en todos los
--      elementos, si trae más de tope_categorias() valores distintos o si trae menos de 2. Autoriza con core.autorizar_ingesta_capa (mismo
--      control de quién puede que la ingesta). Deja un evento 'clasif_desde_columna' en core.bitacora_cambio. Devuelve el conteo por categoría.
--
-- QUÉ NO CAMBIA
--   Roles, estatus, cuatro ojos, políticas RLS, claves de capa, core.ingestar_capa_lote (sigue vaciando clasif al reemplazar geometrías:
--   por eso el servicio vuelve a llamar a asignar_clasif_capa dentro de la misma transacción), controladores del backend.
--
-- ASPECTOS A SABER
--   · Solo la ejecuta service_role (servicio-procesos), actuando a nombre de la persona con request.jwt.claim.sub, igual que la ingesta.
--   · La comparación de valores es exacta (distingue mayúsculas, acentos y espacios internos). Solo se recortan, en los extremos, espacio, tabulador, CR y LF (la misma regla en el servicio y en el front; no se recortan otros blancos como el espacio duro U+00A0).
--   · Reversión: reversiones/258_revertir_clasif_desde_columna.sql (quita las dos funciones; los clasif ya asignados se conservan).

begin;

create or replace function core.tope_categorias() returns integer
language sql immutable as $$ select 15 $$;

create or replace function core.asignar_clasif_capa(p_id text, p_modo text, p_columna text)
returns jsonb language plpgsql security definer set search_path = core, public as $$
declare v_c core.capa; v_total bigint; v_con bigint; v_n integer; v_cats jsonb;
begin
  v_c := core.autorizar_ingesta_capa(p_id, p_modo);
  if nullif(btrim(p_columna), '') is null then
    raise exception 'Indica la columna que define las categorias.' using errcode = '22023';
  end if;
  select count(*), count(*) filter (where propiedades ? p_columna) into v_total, v_con
    from core.capa_vector where id_capa = p_id;
  if v_total = 0 or v_con < v_total then
    raise exception 'La columna "%" no existe en % elemento(s) de la capa.', p_columna, v_total - v_con using errcode = '22023';
  end if;
  select count(distinct coalesce(nullif(btrim(propiedades ->> p_columna, E' \t\r\n'), ''), 'Sin categoría')) into v_n
    from core.capa_vector where id_capa = p_id;
  if v_n > core.tope_categorias() then
    raise exception 'La columna "%" trae % valores distintos; el maximo para categorias es %.', p_columna, v_n, core.tope_categorias()
      using errcode = '22023';
  end if;
  if v_n < 2 then
    raise exception 'La columna "%" trae un solo valor: no distingue categorias.', p_columna using errcode = '22023';
  end if;
  update core.capa_vector set clasif = coalesce(nullif(btrim(propiedades ->> p_columna, E' \t\r\n'), ''), 'Sin categoría') where id_capa = p_id;
  select jsonb_agg(jsonb_build_object('valor', clasif, 'n', n) order by n desc, clasif) into v_cats
    from (select clasif, count(*) n from core.capa_vector where id_capa = p_id group by clasif) t;
  insert into core.bitacora_cambio (id_usuario, tabla_afectada, id_registro, accion, datos_previos, datos_nuevos)
  values (auth.uid(), 'capa_vector', p_id, 'UPDATE', '{}'::jsonb,
          jsonb_build_object('evento', 'clasif_desde_columna', 'modo', p_modo, 'columna', p_columna, 'n_categorias', v_n, 'n_elementos', v_total));
  return jsonb_build_object('columna', p_columna, 'n_categorias', v_n, 'total', v_total, 'categorias', v_cats);
end $$;

revoke all on function core.tope_categorias() from public, anon;
grant execute on function core.tope_categorias() to authenticated, service_role;
revoke all on function core.asignar_clasif_capa(text, text, text) from public, anon, authenticated;
grant execute on function core.asignar_clasif_capa(text, text, text) to service_role;

comment on function core.tope_categorias() is 'Ciclo 12 punto 2: maximo de valores distintos (incluida «Sin categoría») para una simbologia por categorias. El front y el servicio replican este numero y lo prueban.';
comment on function core.asignar_clasif_capa(text, text, text) is 'Ciclo 12 punto 2: copia una columna de propiedades a clasif (trim; vacio o nulo = «Sin categoría»), con tope y minimo de 2 valores. Solo servicio-procesos (service_role); deja evento clasif_desde_columna en bitacora_cambio.';

notify pgrst, 'reload schema';
commit;
