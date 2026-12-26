#!/usr/bin/env python3
"""
Carga en el servidor NUEVO (INFOCAM) lo que sacó extraer_capas_geoportal01.py. Redactado el 26-dic-2026. Solo libreria estandar de Python 3.

CUANDO SE CORRE (Opcion B de docs/despliegue-infocam.md): con la base migrada EXACTAMENTE hasta la 250 (`MIGRAR_HASTA=250 bash scripts/levantar.sh`),
ANTES de la 251. La fase `rasters` se corre despues de la 265 (necesita el esquema rast de la 257).

ENSAYO POR OMISION: sin --aplicar corre todo dentro de una transaccion y la DESHACE al final (no guarda nada), mostrando los mismos conteos y
comprobaciones. Con --aplicar guarda. Todo o nada: si algo falla, no queda nada a medias.

QUE HACE (fase capas)
  1. Verifica los sha256 de SHA256SUMS y que la lista de capas del manifiesto sea la de capas_oficiales.txt de este repositorio.
  2. Exige: ultima migracion aplicada = 250; core.capa_vector y core.unidad_territorial_geom VACIAS; las 87 capas del catalogo ya existen
     (las crea la migracion 212); DSin01/DSin02 NO existen. No borra ni reemplaza nada: es una carga inicial.
  3. Inserta: poligonos de unidades territoriales, las capas [extra] (DSin01, DSin02, Nat07) con su historial de versiones (sin id_usuario: no
     viajan personas) y sus vinculos capa-indicador, y TODOS los elementos de core.capa_vector (con su mismo id).
  4. ALINEA las 87 capas del catalogo con lo vigente en geoportal01 (autorizado por Rocio el 26-dic-2026; titulo y proposito, el 27-dic-2026):
     n_elementos, estatus, activo, metadatos_extra (la ficha), simbologia, titulo y proposito. Solo toca las capas que difieren, en la misma
     transaccion, y deja una fila en core.capa_version (sin id_usuario) con la nota de que se alineo y los campos. NO alinea responsable,
     conjunto_datos, id_instrumento, archivo, grupos ni nomenclatura: solo informa cuantas capas difieren en cada una. Si tipo_geometria o
     srid_origen difieren, aborta.
  5. Comprueba por capa: elementos cargados = lo extraido = n_elementos de geoportal01 (= n_elementos de core.capa ya alineado). Si una capa
     no cuadra, aborta y no guarda nada.
  6. Informa el pronostico de la migracion 251 (conteos y kilometros de E4SegVial01/02 contra DSin01/02).
  NO toca: auth, perfiles, dictamenes, mediciones, bitacora (salvo la auditoria automatica de core.capa, que queda como «sistema»), el DER ni migraciones.
  Formato de extraccion: 2 (04_ficha_catalogo y 08_capa_indicador_extra); una extraccion de formato 1 se rechaza.

Uso (desde la carpeta del repositorio, en el servidor nuevo):
  python3 db/cargador/cargar_capas_extraidas.py --entrada ~/extraccion_capas_AAAAMMDD            # ENSAYO (no guarda)
  python3 db/cargador/cargar_capas_extraidas.py --entrada ~/extraccion_capas_AAAAMMDD --aplicar  # guarda
  python3 db/cargador/cargar_capas_extraidas.py --entrada ... --fase rasters [--aplicar]         # despues de la 265
  # variables opcionales: SESIM_DB_CONTENEDOR (supabase-db), SESIM_DB_NOMBRE (postgres), PSQL_CMD="psql -h host -U usuario -d base"
"""
import argparse
import gzip
import hashlib
import json
import os
import shlex
import subprocess
import sys
import tempfile

CONT = os.environ.get('SESIM_DB_CONTENEDOR', 'supabase-db')
DB = os.environ.get('SESIM_DB_NOMBRE', 'postgres')
AQUI = os.path.dirname(os.path.abspath(__file__))


def psql_cmd():
    if os.environ.get('PSQL_CMD'):
        return shlex.split(os.environ['PSQL_CMD'])
    return ['docker', 'exec', '-i', CONT, 'psql', '-U', 'postgres', '-d', DB]


def consulta(sql):
    r = subprocess.run(psql_cmd() + ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At', '-F', '\t', '-c', sql], capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if r.returncode:
        raise SystemExit('psql: ' + r.stderr.strip()[:600])
    return [l.split('\t') for l in r.stdout.split('\n') if l != '']


def sha256_de(ruta):
    h = hashlib.sha256()
    with open(ruta, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def lista_oficial():
    seccion, cat, ext = None, [], []
    with open(os.path.join(AQUI, 'capas_oficiales.txt'), encoding='utf-8') as f:
        for linea in f:
            linea = linea.strip()
            if not linea or linea.startswith('#'):
                continue
            if linea in ('[catalogo]', '[extra]'):
                seccion = linea
            else:
                (cat if seccion == '[catalogo]' else ext).append(linea)
    return cat, ext


def verificar_archivos(entrada):
    sumas = os.path.join(entrada, 'SHA256SUMS')
    if not os.path.exists(sumas):
        raise SystemExit(f'ABORTADO: no hay SHA256SUMS en {entrada}')
    malos = []
    with open(sumas, encoding='utf-8') as f:
        for linea in f:
            h, n = linea.rstrip('\n').split('  ', 1)
            ruta = os.path.join(entrada, n)
            if not os.path.exists(ruta) or sha256_de(ruta) != h:
                malos.append(n)
    if malos:
        raise SystemExit('ABORTADO: archivos alterados o faltantes (sha256 no coincide): ' + ', '.join(malos))
    print(f'sha256 de {sum(1 for _ in open(sumas, encoding="utf-8"))} archivos: correctos')


def volcar_gz(stdin, ruta):
    """Escribe el contenido del .tsv.gz (formato texto de COPY) y el terminador \\."""
    with gzip.open(ruta, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            stdin.write(b)
    stdin.write(b'\\.\n')


def ejecutar(script_parts, aplicar):
    """script_parts: lista de str o ('gz', ruta). Corre un solo psql; devuelve (codigo, stdout, stderr)."""
    with tempfile.TemporaryFile() as so, tempfile.TemporaryFile() as se:
        p = subprocess.Popen(psql_cmd() + ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At', '-F', ' | '], stdin=subprocess.PIPE, stdout=so, stderr=se)
        try:
            for parte in script_parts:
                if isinstance(parte, tuple):
                    volcar_gz(p.stdin, parte[1])
                else:
                    p.stdin.write(parte.encode('utf-8'))
            p.stdin.close()
        except BrokenPipeError:
            pass  # psql se detuvo por un error: se lee abajo
        codigo = p.wait()
        so.seek(0)
        se.seek(0)
        return codigo, so.read().decode('utf-8', 'replace'), se.read().decode('utf-8', 'replace')


T_CAPA = ('id text, uuid_legado text, titulo text, proposito text, tipo_geometria text, srid_origen text, estatus text, responsable text, '
          'conjunto_datos text, id_instrumento text, metadatos_extra text, archivo text, grupos text, nomenclatura text, n_elementos text, '
          'activo text, simbologia text')
T_VECTOR = ('id text, id_capa text, id_unidad text, id_origen text, cve_ent text, cve_mun text, cve_loc text, nombre text, clasif text, '
            'fecha_dato text, metodo_cve_mun text, vig_desde text, vig_hasta text, propiedades text, ewkb text')
def fase_capas(entrada, man, aplicar):
    cat, ext = lista_oficial()
    if man['capas_oficiales']['catalogo'] != cat or man['capas_oficiales']['extra'] != ext:
        raise SystemExit('ABORTADO: la lista de capas del manifiesto no es la de db/cargador/capas_oficiales.txt de este repositorio '
                         '(la extraccion se hizo con otra version del repositorio).')
    todas = cat + ext
    lit = ', '.join("'" + i + "'" for i in todas)
    # ---- precondiciones
    ult = consulta("select coalesce(max(substring(nombre from '^[0-9]+')::int), 0) from core.schema_migraciones")[0][0]
    if ult != '250':
        raise SystemExit(f'ABORTADO: la ultima migracion aplicada es la {ult}; esta carga se hace con la base en la 250 exacta '
                         '(MIGRAR_HASTA=250 bash scripts/levantar.sh). No se carga antes ni despues.')
    if consulta('select count(*) from core.capa_vector')[0][0] != '0':
        raise SystemExit('ABORTADO: core.capa_vector ya tiene filas. Esta es una carga inicial: no borra ni reemplaza nada.')
    if consulta('select count(*) from core.unidad_territorial_geom')[0][0] != '0':
        raise SystemExit('ABORTADO: core.unidad_territorial_geom ya tiene filas. Esta es una carga inicial: no borra ni reemplaza nada.')
    ya = {r[0] for r in consulta(f'select id from core.capa where id in ({lit})')}
    faltan = [i for i in cat if i not in ya]
    sobran = [i for i in ext if i in ya]
    if faltan:
        raise SystemExit('ABORTADO: capas del catalogo que no existen aqui (las crea la migracion 212): ' + ', '.join(faltan))
    if sobran:
        raise SystemExit('ABORTADO: capas [extra] que ya existen aqui: ' + ', '.join(sobran))
    arch = man['archivos']
    ar = lambda n: os.path.join(entrada, n)
    esperado = {c['id']: c['n_vector'] for c in man['por_capa']}
    print(f'Precondiciones: ultima migracion 250 · capa_vector y geometrias de unidades vacias · {len(cat)} capas del catalogo presentes · {len(ext)} capas extra por crear')

    vals = ', '.join(f"('{i}', {n})" for i, n in esperado.items())
    s = ['\\set ON_ERROR_STOP on\nbegin;\n',
         'create temp table _ug (id_unidad text, ewkb text) on commit drop;\ncopy _ug from stdin;\n', ('gz', ar('01_unidad_territorial_geom.tsv.gz')),
         f'create temp table _capa ({T_CAPA}) on commit drop;\ncopy _capa from stdin;\n', ('gz', ar('02_capa_extra.tsv.gz')),
         'create temp table _ver (id_capa text, version text, estatus text, metadatos text, nota text, created_at text) on commit drop;\ncopy _ver from stdin;\n',
         ('gz', ar('03_capa_version_extra.tsv.gz')),
         f'create temp table _fic ({T_CAPA}) on commit drop;\ncopy _fic from stdin;\n', ('gz', ar('04_ficha_catalogo.tsv.gz')),
         'create temp table _ind (id_capa text, id_indicador text) on commit drop;\ncopy _ind from stdin;\n', ('gz', ar('08_capa_indicador_extra.tsv.gz')),
         f'create temp table _cv ({T_VECTOR}) on commit drop;\ncopy _cv from stdin;\n', ('gz', ar('05_capa_vector.tsv.gz')),
         f'create temp table _esp (id text, n int) on commit drop;\ninsert into _esp values {vals};\n',
         f"""
\\echo == 1. Insertando
insert into core.unidad_territorial_geom (id_unidad, geom) select id_unidad, st_geomfromewkb(decode(ewkb, 'hex')) from _ug;
insert into core.capa (id, uuid_legado, titulo, proposito, tipo_geometria, srid_origen, estatus, responsable, conjunto_datos, id_instrumento,
                       metadatos_extra, archivo, grupos, nomenclatura, n_elementos, activo, simbologia)
  select id, uuid_legado::uuid, titulo, proposito, tipo_geometria, srid_origen::int, estatus, responsable, conjunto_datos, id_instrumento,
         metadatos_extra::jsonb, archivo, grupos, nomenclatura, n_elementos::int, activo::boolean, simbologia::jsonb from _capa;
insert into core.capa_version (id_capa, version, estatus, metadatos, nota, created_at)
  select id_capa, version::int, estatus, metadatos::jsonb, nota, created_at::timestamptz from _ver;
insert into core.capa_vector (id, id_capa, id_unidad, id_origen, cve_ent, cve_mun, cve_loc, nombre, clasif, fecha_dato, metodo_cve_mun,
                              vig_desde, vig_hasta, propiedades, geom)
  select id::uuid, id_capa, id_unidad, id_origen, cve_ent, cve_mun, cve_loc, nombre, clasif, fecha_dato, metodo_cve_mun,
         vig_desde::date, vig_hasta::date, propiedades::jsonb, case when ewkb is null then null else st_geomfromewkb(decode(ewkb, 'hex')) end from _cv;

insert into core.capa_indicador (id_capa, id_indicador) select id_capa, id_indicador from _ind;

\\echo == 1b. Alineacion del catalogo con geoportal01 (tipo_geometria y srid_origen no se pueden alinear: si difieren, se aborta)
do $$ declare mal text; begin
  select string_agg(c.id, ', ' order by c.id) into mal from _fic f join core.capa c on c.id = f.id
   where c.tipo_geometria <> f.tipo_geometria or c.srid_origen <> f.srid_origen::int;
  if mal is not null then raise exception 'tipo_geometria o srid_origen distintos entre geoportal01 y este servidor (no se alinean): %', mal; end if;
end $$;
create temp table _cambios on commit drop as
  select c.id, array_remove(array[
           case when c.n_elementos is distinct from f.n_elementos::int then 'n_elementos' end,
           case when c.estatus <> f.estatus then 'estatus' end,
           case when c.activo <> f.activo::boolean then 'activo' end,
           case when c.metadatos_extra is distinct from f.metadatos_extra::jsonb then 'metadatos_extra' end,
           case when c.simbologia is distinct from f.simbologia::jsonb then 'simbologia' end,
           case when c.titulo is distinct from f.titulo then 'titulo' end,
           case when c.proposito is distinct from f.proposito then 'proposito' end], null) as campos,
         c.estatus as estatus_antes, f.estatus as estatus_despues, c.n_elementos as n_antes, f.n_elementos::int as n_despues
    from _fic f join core.capa c on c.id = f.id;
delete from _cambios where cardinality(campos) = 0;
update core.capa c
   set n_elementos = f.n_elementos::int, estatus = f.estatus, activo = f.activo::boolean, metadatos_extra = f.metadatos_extra::jsonb,
       simbologia = f.simbologia::jsonb, titulo = f.titulo, proposito = f.proposito, updated_at = now()
  from _fic f where f.id = c.id and c.id in (select id from _cambios);
do $$ declare r record; begin
  for r in select id, campos from _cambios order by id loop
    perform core.registrar_version_capa(r.id, 'Alineada con geoportal01 al cargar INFOCAM (extraccion {man["generado_utc"][:10]}, autorizado por Rocio el 2026-12-26; titulo y proposito el 2026-12-27). Campos: '
                                               || array_to_string(r.campos, ', ') || '.');
  end loop;
end $$;

\\echo == 2. Comprobaciones (si algo no cuadra, se aborta y no se guarda nada)
do $$ declare mal text; n_ug int; n_cv int; begin
  select count(*) into n_ug from core.unidad_territorial_geom;
  if n_ug <> {arch['01_unidad_territorial_geom.tsv.gz']['filas']} then raise exception 'Geometrias de unidades: % cargadas, {arch['01_unidad_territorial_geom.tsv.gz']['filas']} extraidas', n_ug; end if;
  select count(*) into n_cv from core.capa_vector;
  if n_cv <> {arch['05_capa_vector.tsv.gz']['filas']} then raise exception 'capa_vector: % cargados, {arch['05_capa_vector.tsv.gz']['filas']} extraidos', n_cv; end if;
  select string_agg(e.id || ' (cargados ' || coalesce(v.n, 0) || ', extraidos ' || e.n || ', n_elementos aqui ' || coalesce(c.n_elementos::text, 'NULL') || ', n_elementos en geoportal01 ' || coalesce(g.n_elementos, 'NULL') || ')', '; ' order by e.id) into mal
    from _esp e left join (select id_capa, count(*) n from core.capa_vector group by id_capa) v on v.id_capa = e.id
    join core.capa c on c.id = e.id
    join (select id, n_elementos from _fic union all select id, n_elementos from _capa) g on g.id = e.id
   where coalesce(v.n, 0) <> e.n or coalesce(v.n, 0) <> coalesce(c.n_elementos, -1) or coalesce(v.n, 0) <> coalesce(g.n_elementos::int, -1);
  if mal is not null then raise exception 'Capas cuyo conteo no cuadra: %', mal; end if;
  select string_agg(f.id, ', ' order by f.id) into mal from _fic f join core.capa c on c.id = f.id
   where (c.estatus, c.activo, c.n_elementos, c.metadatos_extra, c.simbologia) is distinct from (f.estatus, f.activo::boolean, f.n_elementos::int, f.metadatos_extra::jsonb, f.simbologia::jsonb);
  if mal is not null then raise exception 'Capas del catalogo que no quedaron alineadas con geoportal01: %', mal; end if;
  select string_agg(i.id_capa || '/' || i.id_indicador, ', ') into mal from _ind i where not exists (select 1 from core.capa_indicador ci where ci.id_capa = i.id_capa and ci.id_indicador = i.id_indicador);
  if mal is not null then raise exception 'Vinculos capa-indicador que no se cargaron: %', mal; end if;
  if exists (select 1 from core.capa_vector where id_capa not in (select id from _esp)) then raise exception 'Hay elementos de capas fuera de la lista oficial'; end if;
end $$;
\\echo ok: geometrias de unidades, elementos por capa = extraidos = n_elementos de geoportal01 = n_elementos de core.capa; catalogo alineado

\\echo == 3. Resumen
select 'unidad_territorial_geom', count(*) from core.unidad_territorial_geom;
select 'capas con elementos', count(distinct id_capa) from core.capa_vector;
select 'capa_vector', count(*) from core.capa_vector;
select 'capas extra creadas', string_agg(id, ', ' order by id) from _capa;
select 'versiones de capas extra', count(*) from core.capa_version where id_capa in (select id from _capa);
select 'capas con simbologia (catalogo + extra)', count(*) filter (where simbologia <> '{{}}'::jsonb), 'de', count(*) from core.capa;
select 'vinculos capa-indicador de capas extra', count(*) from core.capa_indicador where id_capa in (select id from _capa);
select 'capas estatus: ' || estatus || ' activo=' || activo, count(*) from core.capa group by estatus, activo order by 1;

\\echo == 4. Alineacion aplicada al catalogo (capas que cambiaron, por campo)
select 'capas del catalogo alineadas', count(*), 'de', (select count(*) from _fic) from _cambios;
select '  cambio en ' || campo, count(*) from _cambios, unnest(campos) campo group by campo order by 1;
select '  estatus: ' || id || ' ' || estatus_antes || ' -> ' || estatus_despues from _cambios where 'estatus' = any(campos) order by id;
select '  n_elementos: ' || id || ' ' || n_antes || ' -> ' || n_despues from _cambios where 'n_elementos' = any(campos) order by id;
select '  activo: ' || c.id || ' ' || c.activo from core.capa c join _cambios x on x.id = c.id where 'activo' = any(x.campos) order by c.id;

\\echo == 4b. Informativo (NO se alinea; titulo y proposito ya se alinearon en el bloque 4): campos de la ficha que difieren entre geoportal01 y las migraciones
select '  ' || col || ': ' || count(id) || ' capas' || case when count(id) > 0 then ' (' || string_agg(id, ',' order by id) || ')' else '' end from (
  select c.id, v.col from _fic f join core.capa c on c.id = f.id,
  lateral (values ('responsable', c.responsable is distinct from f.responsable), ('conjunto_datos', c.conjunto_datos is distinct from f.conjunto_datos),
                  ('id_instrumento', c.id_instrumento is distinct from f.id_instrumento), ('archivo', c.archivo is distinct from f.archivo),
                  ('grupos', c.grupos is distinct from f.grupos), ('nomenclatura', c.nomenclatura is distinct from f.nomenclatura),
                  ('uuid_legado', c.uuid_legado::text is distinct from f.uuid_legado)) v(col, difiere) where v.difiere
  union all select null, col from unnest(array['responsable','conjunto_datos','id_instrumento','archivo','grupos','nomenclatura','uuid_legado']) col
) q group by col order by col;

\\echo == 5. Pronostico de la migracion 251 (mismos criterios que sus comprobaciones previas)
select par, 'elementos viejo/nuevo', v, n, case when v = n and n > 0 then 'ok' else 'NO COINCIDE' end from (
  select p.par, (select count(*) from core.capa_vector where id_capa = p.viejo) v, (select count(*) from core.capa_vector where id_capa = p.nuevo) n
    from (values ('01', 'E4SegVial01', 'DSin01'), ('02', 'E4SegVial02', 'DSin02')) p(par, viejo, nuevo)) x order by par;
select 'km E4SegVial01 / DSin01', round((coalesce(sum(st_length(geom::geography)) filter (where id_capa = 'E4SegVial01'), 0) / 1000.0)::numeric, 3),
       round((coalesce(sum(st_length(geom::geography)) filter (where id_capa = 'DSin01'), 0) / 1000.0)::numeric, 3)
  from core.capa_vector where id_capa in ('E4SegVial01', 'DSin01') and geometrytype(geom) like '%LINESTRING';
""",
         'commit;\nanalyze core.capa_vector;\nanalyze core.unidad_territorial_geom;\n' if aplicar else 'rollback;\n\\echo ENSAYO: todo se deshizo, no se guardo nada.\n']
    return s


def fase_rasters(entrada, man, aplicar):
    if not man.get('rasters_extraidos'):
        print('El manifiesto no trae rasters (rast.capa_raster no tenia filas en geoportal01). No hay nada que cargar.')
        return None
    if consulta("select to_regclass('rast.capa_raster') is not null")[0][0] != 't':
        raise SystemExit('ABORTADO: no existe rast.capa_raster (migracion 257). Corre esta fase despues de la 265.')
    if consulta('select count(*) from rast.capa_raster')[0][0] != '0':
        raise SystemExit('ABORTADO: rast.capa_raster ya tiene filas. Carga inicial: no reemplaza nada.')
    ar = lambda n: os.path.join(entrada, n)
    n1, n2 = man['archivos']['06_rast_capa_raster.tsv.gz']['filas'], man['archivos']['07_rast_capa_raster_clase.tsv.gz']['filas']
    return ['\\set ON_ERROR_STOP on\nbegin;\n',
            'create temp table _r (id text, clave text, titulo text, estatus text, metadatos_extra text, srid text, archivo text, sha256 text, resolucion text, '
            'unidades text, banda text, nodata text, valor_min text, valor_max text, tipo_render text, tipo_rampa text, opacidad text, valor_transparente text, '
            'huella text) on commit drop;\ncopy _r from stdin;\n', ('gz', ar('06_rast_capa_raster.tsv.gz')),
            'create temp table _rc (id_capa text, orden text, desde text, hasta text, color_hex text, etiqueta text) on commit drop;\ncopy _rc from stdin;\n',
            ('gz', ar('07_rast_capa_raster_clase.tsv.gz')),
            """insert into rast.capa_raster (id, clave, titulo, estatus, metadatos_extra, srid, archivo, sha256, resolucion, unidades, banda, nodata, valor_min,
                valor_max, tipo_render, tipo_rampa, opacidad, valor_transparente, huella)
               select id::uuid, clave, titulo, estatus, metadatos_extra::jsonb, srid::int, archivo, sha256, resolucion, unidades, banda::int, nodata::float8,
                      valor_min::float8, valor_max::float8, tipo_render, tipo_rampa, opacidad::numeric, valor_transparente::float8, huella from _r;
               insert into rast.capa_raster_clase (id_capa, orden, desde, hasta, color_hex, etiqueta)
               select id_capa::uuid, orden::int, desde::float8, hasta::float8, color_hex, etiqueta from _rc;\n""",
            f"""do $$ begin
              if (select count(*) from rast.capa_raster) <> {n1} or (select count(*) from rast.capa_raster_clase) <> {n2} then
                raise exception 'Conteo de rasters no cuadra (esperados {n1} y {n2})'; end if; end $$;
              select 'rast.capa_raster', count(*) from rast.capa_raster;
              select 'rast.capa_raster_clase', count(*) from rast.capa_raster_clase;\n""",
            'commit;\n' if aplicar else 'rollback;\n\\echo ENSAYO: todo se deshizo, no se guardo nada.\n']


def main():
    ap = argparse.ArgumentParser(description='Carga capas y geometrias extraidas de geoportal01 (por omision: ensayo).')
    ap.add_argument('--entrada', required=True)
    ap.add_argument('--fase', choices=['capas', 'rasters'], default='capas')
    ap.add_argument('--aplicar', action='store_true', help='guarda de verdad; sin esto es un ensayo que se deshace')
    args = ap.parse_args()
    entrada = os.path.expanduser(args.entrada)
    verificar_archivos(entrada)
    with open(os.path.join(entrada, 'manifest.json'), encoding='utf-8') as f:
        man = json.load(f)
    if man.get('formato') != 2:
        raise SystemExit(f'ABORTADO: formato de manifiesto {man.get("formato")} no soportado (se espera 2: repite la extraccion con el extractor actual)')
    print(f'Extraccion del {man["generado_utc"]} · origen: base {man["origen"]["base"]}, {man["origen"]["migraciones_aplicadas"]} migraciones (ultima {man["origen"]["ultima_migracion"]})')
    print('MODO: ' + ('APLICAR (se guarda)' if args.aplicar else 'ENSAYO (se deshace al final)'))
    partes = fase_capas(entrada, man, args.aplicar) if args.fase == 'capas' else fase_rasters(entrada, man, args.aplicar)
    if partes is None:
        return 0
    cod, out, err = ejecutar(partes, args.aplicar)
    sys.stdout.write(out)
    if err.strip():
        sys.stderr.write(err)
    if cod:
        print('\nFALLO: nada se guardo (la transaccion se deshizo).', file=sys.stderr)
        return 1
    print('\nGUARDADO.' if args.aplicar else '\nEnsayo terminado sin errores. Para guardar, repite con --aplicar.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
