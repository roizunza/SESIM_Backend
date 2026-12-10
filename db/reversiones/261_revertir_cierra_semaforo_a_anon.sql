-- Reversión de la 261 · anon vuelve a leer mediciones publicadas (vigente_publico) y umbrales, exactamente como los concedió la 215. NO se aplica sola.
-- Restituye: permisos por columna de anon sobre core.medicion_indicador (sin usuario_captura ni usuario_validacion) y core.umbral_semaforo (sin id_usuario),
-- las políticas medicion_select_publico y umbral_select_publico, SELECT de anon sobre las dos vistas y los comentarios originales. No toca datos.

begin;

grant select (id, id_indicador, id_unidad, id_periodo, valor, valor_texto, desagregaciones, estado, fecha_validacion)
  on core.medicion_indicador to anon;
drop policy if exists medicion_select_publico on core.medicion_indicador;
create policy medicion_select_publico on core.medicion_indicador for select to anon
  using (estado = 'vigente_publico');

grant select (id, id_indicador, verde_desde, amarillo_desde, vigente_desde, vigente_hasta)
  on core.umbral_semaforo to anon;
drop policy if exists umbral_select_publico on core.umbral_semaforo;
create policy umbral_select_publico on core.umbral_semaforo for select to anon
  using (id_indicador is null or exists (select 1 from core.indicador i where i.id = id_indicador));

grant select on api.medicion_publica to anon;
grant select on api.umbral_publico   to anon;

comment on view api.medicion_publica is 'Mediciones publicadas (vigente_publico) para el dashboard publico; sin capturista ni validador.';
comment on view api.umbral_publico is 'Umbrales del semaforo para lectura publica (sin datos de usuario).';

notify pgrst, 'reload schema';
commit;
