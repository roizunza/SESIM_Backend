-- Ciclo 12 · Acceso de `anon` a metadatos_extra · La vista api.capa deja de mostrar al rol `anon` las claves internas de metadatos_extra.
-- Redactada el 2026-12-09 y probada SOLO en una base local de pruebas (migraciones 099–252, 258 y 259). NO se ha aplicado en la VM.
-- Decisión de Rocío (09-dic-2026): opción A de la propuesta «propuesta-acceso-anon-metadatos»; ocultar a anon cinco claves.
--
-- QUÉ CAMBIA (una sola vista; ninguna tabla, columna, restricción, política RLS ni permiso del DER)
--   api.capa se redefine con CREATE OR REPLACE VIEW: mismas 20 columnas, mismos nombres, tipos y orden que core.capa (confirmado por Rocío en la VM, V3c).
--   La única columna que cambia es metadatos_extra: cuando quien consulta es el rol `anon` (visitante sin sesión), se le quitan cinco claves:
--       actualizacion_pendiente, ultima_actualizacion, ultima_actualizacion_rechazada, contacto_custodio, id_relacion_capas
--   Cualquier otro rol (authenticated, postgres, etc.) recibe metadatos_extra completo, igual que hoy.
--
-- QUÉ NO CAMBIA
--   Los permisos de anon y authenticated sobre api.capa (SELECT), la opción security_invoker, la política RLS capa_select_publico (sigue mostrando a anon
--   solo capas vigente_publico y activas), core.capa y sus permisos, core.capa_vector, las funciones (incluida api.fn_resolver_actualizacion_capa),
--   las claves de capa, los controladores del backend, el resto de las claves de metadatos_extra (categoria, custodio, fuente_origen, fecha_corte,
--   periodicidad, linaje, escala, denominador_escala, sistema_coordenadas, restriccion_uso, tipo_geometria, titulo).
--
-- ASPECTOS A SABER
--   · Es una lista de claves a OCULTAR: si en el futuro se agrega otra clave interna a metadatos_extra, anon la verá hasta que se sume a esta lista.
--   · No cierra la lectura directa de core.capa: anon conserva SELECT sobre esa tabla (la 215/117). La API de la VM solo expone los esquemas
--     api, public y graphql_public (PGRST_DB_SCHEMAS, V3a) y pedir core.capa como anon responde 406 (V3d). Falta comprobar la ruta GraphQL (ver pasos, P3).
--   · Efecto visible en el visor sin sesión: la fila «Contacto del custodio» de la ficha ya no aparece, y las listas de instituciones del Panel de control y de la
--     Infografía dejan de usar el contacto como respaldo (usan capa.responsable). El front no necesita cambios: todos esos lugares toleran que la clave falte.
--   · El personal con sesión (Administrador, Titular, Auditor, Capturista) sigue viendo metadatos_extra completo, como hoy; una sesión sin perfil de personal
--     no ve ninguna capa (política capa_select_por_rol), como hoy.
--   · Reversión: reversiones/260_revertir_api_capa_oculta_claves_a_anon.sql (vuelve a «select * from core.capa»; no toca datos).

begin;

create or replace view api.capa with (security_invoker = true) as
select c.id, c.uuid_legado, c.titulo, c.proposito, c.tipo_geometria, c.srid_origen, c.estatus, c.responsable,
       c.conjunto_datos, c.id_instrumento,
       case when current_user = 'anon'
            then c.metadatos_extra - array['actualizacion_pendiente', 'ultima_actualizacion', 'ultima_actualizacion_rechazada',
                                           'contacto_custodio', 'id_relacion_capas']::text[]
            else c.metadatos_extra
       end as metadatos_extra,
       c.archivo, c.grupos, c.nomenclatura, c.n_elementos, c.geojson, c.activo, c.created_at, c.updated_at, c.simbologia
from core.capa c;

comment on view api.capa is 'Vista de lectura de core.capa (RLS de quien consulta). Ver api.diccionario. Al rol anon, metadatos_extra no le trae las claves internas actualizacion_pendiente, ultima_actualizacion, ultima_actualizacion_rechazada, contacto_custodio ni id_relacion_capas (migracion 260).';

notify pgrst, 'reload schema';
commit;
