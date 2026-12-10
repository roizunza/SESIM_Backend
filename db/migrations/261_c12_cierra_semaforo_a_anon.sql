-- Ciclo 12 · Acceso de `anon` a mediciones y umbrales · El visitante sin sesión deja de poder leer mediciones publicadas y umbrales del semáforo.
-- Redactada el 2026-12-10 y probada SOLO en una base local de pruebas (migraciones 099–252 y 255–260). NO se ha aplicado en la VM.
-- Decisión de Rocío (10-dic-2026): opción B de «propuesta-permisos-anon-semaforizacion»: cerrar medicion_publica y umbral_publico a anon, SIN tocar api.indicador.
--
-- QUÉ CAMBIA (solo permisos y dos políticas RLS; ninguna tabla, columna, restricción, vista ni función del DER)
--   · api.medicion_publica y api.umbral_publico: se retira SELECT al rol `anon` (siguen con SELECT `authenticated`).
--   · core.medicion_indicador y core.umbral_semaforo: se retira SELECT al rol `anon` (los permisos por columna de la 215 desaparecen con el REVOKE de tabla).
--   · Se eliminan las dos políticas RLS de lectura pública de la 215: medicion_select_publico (solo anon, estado = 'vigente_publico')
--     y umbral_select_publico (solo anon). Quedarían sin efecto, y dejarlas permitiría reabrir el acceso con un solo GRANT por descuido.
--
-- QUÉ NO CAMBIA
--   api.indicador y sus columnas (meta, línea base, tendencia, tipo de meta, unidad, base y frecuencia de medición, nivel estatal): anon sigue leyendo el catálogo completo (217, E-6).
--   Capas, clases, vectores, vínculos capa–indicador, ejes, instrumentos, matriz, periodos, unidades territoriales y cobertura por municipio.
--   Las políticas medicion_select y umbral_semaforo_select_activos (authenticated), los permisos de authenticated, las funciones, los controladores del backend, las claves de capa.
--
-- ASPECTOS A SABER
--   · ORDEN DE APLICACIÓN: antes de aplicarla hay que ajustar el front. Hoy el Inicio (bloque «Impacto esperado») lee api.medicion_publica sin sesión y, si la lectura falla, muestra error;
--     la infografía del geovisor también la lee, pero tolera el fallo. Decisión de Rocío: «Impacto esperado» pasará a mostrar solo métricas del catálogo y del territorio (capas, instrumentos, ejes e indicadores catalogados), sin contadores de mediciones.
--   · `periodo` sigue siendo público: es parte del catálogo y no trae valores de mediciones.
--   · Cuando se decida publicar mediciones al público habrá que revertir esta migración (reversiones/261) o redactar una nueva; mientras tanto el público solo verá el catálogo y el territorio.
--   · No se verificó la ruta GraphQL (pg_graphql) ni la capa de servicio (PostgREST/Supabase) en la VM; se espera que respeten los mismos permisos de base (ver pasos, P3).
--   · Reversión: reversiones/261_revertir_cierra_semaforo_a_anon.sql (restituye exactamente lo concedido por la 215; no toca datos).

begin;

revoke select on api.medicion_publica from anon;
revoke select on api.umbral_publico   from anon;
revoke select on core.medicion_indicador from anon;
revoke select on core.umbral_semaforo    from anon;

drop policy if exists medicion_select_publico on core.medicion_indicador;
drop policy if exists umbral_select_publico   on core.umbral_semaforo;

comment on view api.medicion_publica is 'Mediciones publicadas (vigente_publico) para el personal con sesión; sin capturista ni validador. El rol anon no la lee (migracion 261).';
comment on view api.umbral_publico is 'Umbrales del semaforo para el personal con sesion (sin datos de usuario). El rol anon no la lee (migracion 261).';

notify pgrst, 'reload schema';
commit;
