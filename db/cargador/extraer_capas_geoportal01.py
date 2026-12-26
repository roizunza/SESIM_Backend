#!/usr/bin/env python3
"""
Extraccion LIMPIA de capas y geometrias oficiales desde geoportal01 (SOLO LECTURA) para cargarlas en un servidor nuevo (INFOCAM).
Redactado el 26-dic-2026. Se corre EN geoportal01, desde la carpeta del repositorio de Back (solo libreria estandar de Python 3).

QUE SACA (todo lo que NO es una migracion y define las capas oficiales):
  1. core.unidad_territorial_geom   (poligonos de municipios/localidades)               -> 01_unidad_territorial_geom
  2. core.capa de las claves [extra] de capas_oficiales.txt (DSin01 y DSin02)          -> 02_capa_extra
     y su historial core.capa_version (sin la columna id_usuario: no viajan personas)  -> 03_capa_version_extra
  3. core.capa_vector de las 87 capas del catalogo + las [extra]                       -> 05_capa_vector
  4. la ficha completa de las 87 capas del catalogo (todas las columnas de core.capa menos geojson): de ahi el cargador ALINEA
     n_elementos, estatus, activo, metadatos_extra y simbologia con lo vigente en geoportal01, y solo INFORMA las demas
     diferencias (titulo, proposito, archivo, etc.)                                       -> 04_ficha_catalogo
     y los vinculos capa-indicador de las capas [extra]                                   -> 08_capa_indicador_extra
  5. rast.capa_raster y rast.capa_raster_clase, si existen y traen filas               -> 06_rast_capa_raster, 07_rast_capa_raster_clase
  + manifest.json (conteos, sha256, capas excluidas, lo que se dejo fuera) y SHA256SUMS.

QUE NO SACA, NUNCA: auth.users, core.perfil, core.invitacion, core.dictamen, core.medicion_indicador, core.evidencia_medicion,
core.bitacora*, hallazgos, rechazos, archivos de Storage, ni capas que no esten en capas_oficiales.txt (por ejemplo capas de prueba subidas
por la ingesta). Cuenta cuantas filas hay en esas tablas y lo anota en el manifiesto, sin leer su contenido.

SEGURIDAD: la sesion de psql se abre con default_transaction_read_only=on (la base rechaza cualquier escritura) y el script lo comprueba antes
de empezar. No toca el contenedor ni el repositorio. La carpeta de salida debe estar vacia o no existir.

Uso (en geoportal01):
  python3 db/cargador/extraer_capas_geoportal01.py --salida ~/extraccion_capas_AAAAMMDD
  # variables opcionales: SESIM_DB_CONTENEDOR (supabase-db), SESIM_DB_NOMBRE (postgres), PSQL_CMD="psql -h host -U usuario -d base" (pruebas sin docker)
"""
import argparse
import datetime
import gzip
import hashlib
import json
import os
import re
import shlex
import subprocess
import sys

CONT = os.environ.get('SESIM_DB_CONTENEDOR', 'supabase-db')
DB = os.environ.get('SESIM_DB_NOMBRE', 'postgres')
FORMATO = 2
AQUI = os.path.dirname(os.path.abspath(__file__))


def psql_cmd():
    if os.environ.get('PSQL_CMD'):
        return shlex.split(os.environ['PSQL_CMD'])
    return ['docker', 'exec', '-i', CONT, 'psql', '-U', 'postgres', '-d', DB]


def entorno():
    e = dict(os.environ)
    e['PGOPTIONS'] = (e.get('PGOPTIONS', '') + ' -c default_transaction_read_only=on').strip()
    return e


def consulta(sql):
    """Filas (listas de texto) de un SELECT. Corre en una sesion de solo lectura."""
    cmd = psql_cmd()
    if cmd[0] == 'docker':  # el contenedor no hereda el entorno del anfitrion
        cmd = cmd[:3] + ['-e', 'PGOPTIONS=' + entorno()['PGOPTIONS']] + cmd[3:]
    r = subprocess.run(cmd + ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At', '-F', '\t', '-c', sql], capture_output=True, text=True, env=entorno(), stdin=subprocess.DEVNULL)
    if r.returncode:
        raise SystemExit('psql: ' + r.stderr.strip()[:600])
    return [l.split('\t') for l in r.stdout.split('\n') if l != '']


def copiar_a_gz(sql, ruta):
    """COPY (sql) TO STDOUT en formato texto de PostgreSQL, comprimido, en flujo. Devuelve (filas, bytes_sin_comprimir)."""
    cmd = psql_cmd()
    if cmd[0] == 'docker':
        cmd = cmd[:3] + ['-e', 'PGOPTIONS=' + entorno()['PGOPTIONS']] + cmd[3:]
    p = subprocess.Popen(cmd + ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c', f'COPY ({sql}) TO STDOUT'],
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=entorno(), stdin=subprocess.DEVNULL)
    filas = nbytes = 0
    with open(ruta, 'wb') as crudo, gzip.GzipFile(fileobj=crudo, mode='wb', mtime=0, compresslevel=6) as gz:
        while True:
            bloque = p.stdout.read(1 << 20)
            if not bloque:
                break
            gz.write(bloque)
            filas += bloque.count(b'\n')
            nbytes += len(bloque)
    err = p.stderr.read().decode('utf-8', 'replace')
    if p.wait():
        raise SystemExit(f'psql fallo al copiar a {os.path.basename(ruta)}: {err.strip()[:600]}')
    return filas, nbytes


def sha256_de(ruta):
    h = hashlib.sha256()
    with open(ruta, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def leer_lista():
    """capas_oficiales.txt -> (catalogo, extra). Las claves se validan: solo letras y digitos."""
    seccion, cat, ext = None, [], []
    with open(os.path.join(AQUI, 'capas_oficiales.txt'), encoding='utf-8') as f:
        for linea in f:
            linea = linea.strip()
            if not linea or linea.startswith('#'):
                continue
            if linea in ('[catalogo]', '[extra]'):
                seccion = linea
                continue
            if not re.fullmatch(r'[A-Za-z0-9]{1,12}', linea):
                raise SystemExit(f'Clave de capa no valida en capas_oficiales.txt: {linea!r}')
            if seccion is None:
                raise SystemExit('capas_oficiales.txt: hay una clave fuera de [catalogo] o [extra]')
            (cat if seccion == '[catalogo]' else ext).append(linea)
    if len(set(cat + ext)) != len(cat + ext):
        raise SystemExit('capas_oficiales.txt trae claves repetidas')
    return cat, ext


def lista_sql(ids):
    return ', '.join("'" + i + "'" for i in ids)


COLS_CAPA = ('id, uuid_legado, titulo, proposito, tipo_geometria, srid_origen, estatus, responsable, conjunto_datos, id_instrumento, '
             'metadatos_extra::text, archivo, grupos, nomenclatura, n_elementos, activo, simbologia::text')
DEJADO_FUERA = ['auth.users', 'core.perfil', 'core.invitacion', 'core.dictamen', 'core.medicion_indicador', 'core.evidencia_medicion',
                'core.hallazgo_auditoria', 'core.rechazo_seguimiento', 'core.bitacora_cambio', 'storage.objects']


def main():
    ap = argparse.ArgumentParser(description='Extrae capas y geometrias oficiales de geoportal01 (solo lectura).')
    ap.add_argument('--salida', required=True, help='carpeta nueva (o vacia) donde se escriben los archivos')
    args = ap.parse_args()
    salida = os.path.expanduser(args.salida)
    if os.path.exists(salida) and os.listdir(salida):
        raise SystemExit(f'La carpeta {salida} ya tiene archivos: usa una nueva (no se sobrescribe nada).')
    catalogo, extra = leer_lista()
    todas = catalogo + extra
    print(f'Lista oficial: {len(catalogo)} del catalogo + {len(extra)} extra ({", ".join(extra)})')

    ro = consulta('show default_transaction_read_only')[0][0]
    if ro != 'on':
        raise SystemExit(f'ABORTADO: la sesion no es de solo lectura (default_transaction_read_only={ro}).')
    ident = consulta("select current_database(), version(), now()::text")[0]
    print(f'Base origen: {ident[0]} · {ident[1][:40]}…  (sesion de solo lectura: ok)')
    if not consulta("select 1 from information_schema.columns where table_schema='core' and table_name='capa' and column_name='simbologia'"):
        raise SystemExit('ABORTADO: core.capa no tiene la columna simbologia (esta base no llega a la migracion 250).')
    mig = consulta("select count(*), coalesce(max(nombre),'') from core.schema_migraciones")[0]

    presentes = {r[0] for r in consulta(f"select id from core.capa where id in ({lista_sql(todas)})")}
    faltan = [i for i in todas if i not in presentes]
    if faltan:
        raise SystemExit(f'ABORTADO: capas de la lista oficial que NO existen en geoportal01: {", ".join(faltan)}')

    os.makedirs(salida, exist_ok=True)
    archivos = {}

    def sacar(nombre, sql):
        ruta = os.path.join(salida, nombre + '.tsv.gz')
        filas, nb = copiar_a_gz(sql, ruta)
        archivos[nombre + '.tsv.gz'] = {'filas': filas, 'bytes_sin_comprimir': nb, 'bytes': os.path.getsize(ruta), 'sha256': sha256_de(ruta)}
        print(f'  {nombre + ".tsv.gz":<40} {filas:>9,} filas  {os.path.getsize(ruta) / 1e6:8.1f} MB')

    print('Extrayendo (solo lectura):')
    sacar('01_unidad_territorial_geom', "select id_unidad, encode(st_asewkb(geom), 'hex') from core.unidad_territorial_geom order by id_unidad")
    sacar('02_capa_extra', f"select {COLS_CAPA} from core.capa where id in ({lista_sql(extra)}) order by id")
    sacar('03_capa_version_extra', f"select id_capa, version, estatus, metadatos::text, nota, created_at from core.capa_version where id_capa in ({lista_sql(extra)}) order by id_capa, version")
    sacar('04_ficha_catalogo', f"select {COLS_CAPA} from core.capa where id in ({lista_sql(catalogo)}) order by id")
    sacar('08_capa_indicador_extra', f"select id_capa, id_indicador from core.capa_indicador where id_capa in ({lista_sql(extra)}) order by id_capa, id_indicador")
    sacar('05_capa_vector', (
        "select id, id_capa, id_unidad, id_origen, cve_ent, cve_mun, cve_loc, nombre, clasif, fecha_dato, metodo_cve_mun, vig_desde, vig_hasta, "
        "propiedades::text, encode(st_asewkb(geom), 'hex') from core.capa_vector "
        f"where id_capa in ({lista_sql(todas)}) order by id_capa, id_origen, id"))
    hay_rast = consulta("select to_regclass('rast.capa_raster') is not null and to_regclass('rast.capa_raster_clase') is not null")[0][0] == 't'
    if hay_rast and int(consulta('select count(*) from rast.capa_raster')[0][0]) > 0:
        sacar('06_rast_capa_raster', 'select id, clave, titulo, estatus, metadatos_extra::text, srid, archivo, sha256, resolucion, unidades, banda, nodata, '
                                     'valor_min, valor_max, tipo_render, tipo_rampa, opacidad, valor_transparente, huella from rast.capa_raster order by clave')
        sacar('07_rast_capa_raster_clase', 'select id_capa, orden, desde, hasta, color_hex, etiqueta from rast.capa_raster_clase order by id_capa, orden')
    else:
        print('  (rast.capa_raster no existe o no tiene filas: no se extrae ningun raster)')

    por_capa = [{'id': r[0], 'n_vector': int(r[1]), 'n_elementos_catalogo': int(r[2]) if r[2] else None} for r in consulta(
        'select c.id, count(v.id), c.n_elementos from core.capa c left join core.capa_vector v on v.id_capa = c.id '
        f'where c.id in ({lista_sql(todas)}) group by c.id, c.n_elementos order by c.id')]
    excluidas = [{'id': r[0], 'titulo': r[1], 'estatus': r[2], 'activo': r[3] == 't', 'n_vector': int(r[4])} for r in consulta(
        'select c.id, c.titulo, c.estatus, c.activo, count(v.id) from core.capa c left join core.capa_vector v on v.id_capa = c.id '
        f'where c.id not in ({lista_sql(todas)}) group by c.id, c.titulo, c.estatus, c.activo order by c.id')]
    fuera = {}
    for t in DEJADO_FUERA:
        s, n = t.split('.')
        if consulta(f"select to_regclass('{t}') is not null")[0][0] == 't':
            fuera[t] = int(consulta(f'select count(*) from {s}.{n}')[0][0])

    manifiesto = {
        'formato': FORMATO,
        'generado_utc': datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'),
        'origen': {'base': ident[0], 'version': ident[1], 'hora_servidor': ident[2], 'migraciones_aplicadas': int(mig[0]), 'ultima_migracion': mig[1]},
        'capas_oficiales': {'catalogo': catalogo, 'extra': extra},
        'archivos': archivos,
        'por_capa': por_capa,
        'capas_excluidas_de_geoportal01': excluidas,
        'filas_dejadas_fuera_sin_leer': fuera,
        'rasters_extraidos': hay_rast and '06_rast_capa_raster.tsv.gz' in archivos,
    }
    with open(os.path.join(salida, 'manifest.json'), 'w', encoding='utf-8') as f:
        json.dump(manifiesto, f, ensure_ascii=False, indent=1)
    with open(os.path.join(salida, 'SHA256SUMS'), 'w', encoding='utf-8') as f:
        for n in sorted(archivos) + ['manifest.json']:
            f.write(f'{sha256_de(os.path.join(salida, n))}  {n}\n')

    total_v = sum(c['n_vector'] for c in por_capa)
    desc = [c['id'] for c in por_capa if c['n_elementos_catalogo'] is not None and c['n_vector'] != c['n_elementos_catalogo']]
    print(f'\nListo en {salida}')
    print(f'  capas extraidas: {len(por_capa)} · elementos de capa_vector: {total_v:,} (archivo: {archivos["05_capa_vector.tsv.gz"]["filas"]:,})')
    print(f'  capas de geoportal01 que NO viajan: {len(excluidas)} ' + ('(' + ', '.join(e['id'] for e in excluidas[:12]) + ('…' if len(excluidas) > 12 else '') + ')' if excluidas else ''))
    print('  filas que se dejaron fuera sin leerlas: ' + ', '.join(f'{k}={v}' for k, v in fuera.items()))
    if desc:
        print(f'  AVISO: capas cuyo conteo en geoportal01 no coincide con n_elementos del catalogo: {", ".join(desc)} (el cargador se negara a cargarlas; revisalas)')
    print('Siguiente paso: llevar la carpeta completa al servidor nuevo (ver docs/despliegue-infocam.md) y verificar con  sha256sum -c SHA256SUMS')


if __name__ == '__main__':
    main()
