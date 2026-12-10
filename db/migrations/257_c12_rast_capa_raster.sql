-- Rásteres · esquema rast con rast.capa_raster y rast.capa_raster_clase · PARA REVISIÓN DE ROCÍO. NO está aplicada.
-- Redactada el 2026-12-07 y probada en una base LOCAL (copia armada con las migraciones 099 a 252, no la VM).
-- Autorización de Ismael (acuerdo 2026-12-06): las dos tablas exactas `rast.capa_raster` y `rast.capa_raster_clase`, con las columnas de la
-- lista aprobada. Rocío verificó en la VM que `rast` y `pub` no tienen filas (2026-12-07).
--
-- QUÉ CAMBIA
--   1. Esquema nuevo `rast` (si no existe).
--   2. rast.capa_raster: una fila por ráster (hoy DTp03 y DTts03). Columnas, en el orden aprobado:
--        id, clave, titulo, estatus, metadatos_extra, srid, archivo, sha256, resolucion, unidades, banda, nodata,
--        valor_min, valor_max, tipo_render, tipo_rampa, opacidad, valor_transparente, huella
--   3. rast.capa_raster_clase: una fila por clase de la leyenda. Columnas aprobadas: id_capa (FK), orden, desde, hasta, color_hex, etiqueta;
--      llave primaria (id_capa, orden).
--
-- LO QUE ESTA MIGRACIÓN DECIDE POR SU CUENTA (tipos y restricciones; la lista de columnas la aprobó Ismael, esto no) → confirmar
--   · id uuid con default gen_random_uuid(); clave única y no vacía (una clave de capa no se reutiliza).
--   · estatus: el mismo dominio que core.capa (borrador, revision, vigente_admin, vigente_publico), por omisión 'borrador'.
--   · srid solo 4326; banda >= 1; valor_min <= valor_max; opacidad entre 0 y 1; sha256 de 64 hexadecimales en minúsculas.
--   · tipo_render solo 'singlebandpseudocolor' (lo único que hoy existe); ampliar el dominio es otra migración.
--   · nodata y valor_min/valor_max son double precision: el nodata de los dos GeoTIFF (-3.4028234663852886e+38) no cabe en numeric(…) razonable.
--   · tipo_rampa guarda solo el NOMBRE de la rampa ('turbo'); las 21 paradas no se guardan en esta tabla.
--
-- ACCESO: PENDIENTE DE DECISIÓN DE ISMAEL (regla 7). Las dos tablas nacen con RLS activo, SIN políticas y SIN permisos para anon ni
--   authenticated, y el esquema `rast` no se expone por la API: nadie las lee por la API ni por el front hasta que se decida quién ve los
--   rásteres (DTp03 y DTts03 son privados). Escriben solo roles de base con permiso directo (el cargador de Rocío).
--
-- QUÉ NO CAMBIA
--   core.*, api.*, políticas RLS existentes, funciones, el esquema `pub` (no se toca ni se crea).
--
-- ASPECTOS A SABER
--   · Esta migración solo crea las tablas. Para ver un ráster en el mapa falta aparte: que el cargador los escriba, un servicio que los dibuje,
--     la política de lectura y el soporte del front. No se hace aquí.
--   · Reversión: db/reversiones/257_revertir_rast_capa_raster.sql. Se niega si alguna de las dos tablas ya tiene filas.

begin;

-- 0. Comprobaciones previas -------------------------------------------------------------------------------------------------------
do $previas$
declare v_n int;
begin
  select count(*) into v_n from pg_class c join pg_namespace s on s.oid = c.relnamespace
   where s.nspname = 'rast' and c.relname in ('capa_raster','capa_raster_clase');
  if v_n <> 0 then
    raise exception '257 previas: ya existen % de las dos tablas de rast; revisar antes de seguir.', v_n;
  end if;
  raise notice '257 previas OK: no existen rast.capa_raster ni rast.capa_raster_clase.';
end $previas$;

-- 1. Esquema y tablas -----------------------------------------------------------------------------------------------------------------
create schema if not exists rast;
comment on schema rast is 'Rásteres de una banda (hoy DTp03 y DTts03): ficha y parámetros de dibujo en capa_raster, clases de la leyenda en capa_raster_clase. No expuesto por la API.';

create table rast.capa_raster (
  id                 uuid primary key default gen_random_uuid(),
  clave              text not null unique check (btrim(clave) <> ''),
  titulo             text not null check (btrim(titulo) <> ''),
  estatus            text not null default 'borrador' check (estatus in ('borrador','revision','vigente_admin','vigente_publico')),
  metadatos_extra    jsonb not null default '{}'::jsonb,
  srid               integer not null check (srid = 4326),
  archivo            text not null check (btrim(archivo) <> ''),
  sha256             text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  resolucion         text,
  unidades           text,
  banda              integer not null default 1 check (banda >= 1),
  nodata             double precision,
  valor_min          double precision not null,
  valor_max          double precision not null,
  tipo_render        text not null check (tipo_render in ('singlebandpseudocolor')),
  tipo_rampa         text,
  opacidad           numeric(3,2) not null default 1 check (opacidad between 0 and 1),
  valor_transparente double precision,
  huella             text,
  constraint capa_raster_rango check (valor_min <= valor_max)
);

create table rast.capa_raster_clase (
  id_capa   uuid not null references rast.capa_raster(id) on delete cascade,
  orden     integer not null check (orden >= 1),
  desde     double precision not null,
  hasta     double precision not null,
  color_hex text not null check (color_hex ~ '^#[0-9a-fA-F]{6}$'),
  etiqueta  text not null check (btrim(etiqueta) <> ''),
  primary key (id_capa, orden),
  constraint capa_raster_clase_rango check (desde < hasta)
);

comment on table rast.capa_raster is 'Ficha y parámetros de dibujo de cada ráster de una banda. Una fila por ráster; la clave sigue la regla de las capas (no se reutiliza).';
comment on table rast.capa_raster_clase is 'Clases de la leyenda de un ráster, en el orden en que se muestran. Una fila por clase.';
comment on column rast.capa_raster.clave is 'Clave de la ficha (DTp03, DTts03). Única; una clave nunca se reutiliza.';
comment on column rast.capa_raster.estatus is 'borrador | revision | vigente_admin | vigente_publico, igual que core.capa. El acceso de lectura aún no está decidido: ningún valor expone el ráster hoy.';
comment on column rast.capa_raster.metadatos_extra is 'Metadatos ISO de la ficha (custodio, fuente, linaje, fecha de corte, restricción de uso…) en JSON, como core.capa.metadatos_extra.';
comment on column rast.capa_raster.srid is 'EPSG del archivo entregado; solo 4326.';
comment on column rast.capa_raster.archivo is 'Nombre del GeoTIFF entregado.';
comment on column rast.capa_raster.sha256 is 'Huella SHA-256 del GeoTIFF, 64 hexadecimales en minúsculas.';
comment on column rast.capa_raster.resolucion is 'Tamaño de píxel como lo dice la ficha, en texto.';
comment on column rast.capa_raster.unidades is 'Unidad del valor del píxel (metros, minutos).';
comment on column rast.capa_raster.banda is 'Número de la banda que se dibuja (1 en los dos ráster actuales).';
comment on column rast.capa_raster.nodata is 'Valor de «sin dato» del archivo, leído del GeoTIFF.';
comment on column rast.capa_raster.valor_min is 'Mínimo de los píxeles válidos, leído del GeoTIFF.';
comment on column rast.capa_raster.valor_max is 'Máximo de los píxeles válidos, leído del GeoTIFF.';
comment on column rast.capa_raster.tipo_render is 'Cómo se dibuja: singlebandpseudocolor (una banda con rampa de color).';
comment on column rast.capa_raster.tipo_rampa is 'Nombre de la rampa de color (turbo). Solo el nombre: las paradas de la rampa no se guardan aquí.';
comment on column rast.capa_raster.opacidad is 'Opacidad de dibujo, de 0 a 1.';
comment on column rast.capa_raster.valor_transparente is 'Valor de píxel que se dibuja transparente; vacío si ninguno.';
comment on column rast.capa_raster.huella is 'Huella de la carga que escribió esta fila (la que imprime el cargador).';
comment on column rast.capa_raster_clase.orden is 'Posición de la clase en la leyenda, desde 1.';
comment on column rast.capa_raster_clase.desde is 'Límite inferior de la clase.';
comment on column rast.capa_raster_clase.hasta is 'Límite superior de la clase.';
comment on column rast.capa_raster_clase.color_hex is 'Color de la clase, #RRGGBB.';
comment on column rast.capa_raster_clase.etiqueta is 'Texto de la leyenda.';

-- 2. Acceso cerrado hasta que Ismael decida la política de lectura --------------------------------------------------------------------
alter table rast.capa_raster enable row level security;
alter table rast.capa_raster_clase enable row level security;
revoke all on schema rast from public, anon, authenticated;
revoke all on all tables in schema rast from public, anon, authenticated;

-- 3. Comprobación final: si algo no quedó como se dijo, deshace todo ---------------------------------------------------------------
do $final$
declare v_t int; v_rls int; v_pol int; v_cols int; v_cols2 int; v_priv int;
begin
  select count(*), count(*) filter (where c.relrowsecurity) into v_t, v_rls
    from pg_class c join pg_namespace s on s.oid = c.relnamespace
   where s.nspname = 'rast' and c.relkind = 'r';
  select count(*) into v_pol from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'rast';
  select count(*) into v_cols  from information_schema.columns where table_schema = 'rast' and table_name = 'capa_raster';
  select count(*) into v_cols2 from information_schema.columns where table_schema = 'rast' and table_name = 'capa_raster_clase';
  select count(*) into v_priv from information_schema.role_table_grants
   where table_schema = 'rast' and grantee in ('anon','authenticated','PUBLIC');
  if v_t <> 2 or v_rls <> 2 or v_pol <> 0 or v_cols <> 19 or v_cols2 <> 6 or v_priv <> 0 then
    raise exception '257 final: tablas % (2), con RLS % (2), políticas % (0), columnas % (19) y % (6), permisos a anon/authenticated % (0).',
      v_t, v_rls, v_pol, v_cols, v_cols2, v_priv;
  end if;
  raise notice '257 final OK: 2 tablas con RLS y sin políticas, 19 y 6 columnas, sin permisos para anon ni authenticated.';
end $final$;

commit;
