-- Reversión de la 260 · api.capa vuelve a mostrar metadatos_extra completo a todos los roles. NO se aplica sola.
-- Devuelve la vista a la definición de la migración 250 («select * from core.capa», security_invoker) y a su comentario original.
-- No toca datos. Si se revierte, anon vuelve a poder leer actualizacion_pendiente, ultima_actualizacion, ultima_actualizacion_rechazada,
-- contacto_custodio e id_relacion_capas de las capas publicadas.

begin;

create or replace view api.capa with (security_invoker = true) as select * from core.capa;

comment on view api.capa is 'Vista de lectura de core.capa (RLS de quien consulta). Ver api.diccionario.';

notify pgrst, 'reload schema';
commit;
