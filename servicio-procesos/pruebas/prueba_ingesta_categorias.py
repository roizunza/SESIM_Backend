"""
Prueba de la ingesta por categorias (columna_clasif / estilo) de servicio-procesos/ingesta.py, de extremo a extremo contra una
base LOCAL de pruebas con las migraciones 099-252 y la 258 aplicadas. NUNCA contra la VM.

Prepara (ejemplo):
  - base local con usuarios de prueba (cap1/cap2/adm/tit con ids 1111.../2222.../3333.../4444...) y la 258 aplicada;
  - servicio:  DATABASE_URL=postgresql://postgres@/<db>?host=/var/run/postgresql JWT_SECRET=secreto-de-prueba-secreto-de-prueba-123 \
               SERVICE_ROLE_KEY=x STAGING_DIR=/tmp/staging uvicorn main:app --port 8765     (desde servicio-procesos/)
Uso:  python3 prueba_ingesta_categorias.py <db>
Los GeoPackage se crean aqui mismo con sqlite3 (sin GDAL).
"""
import datetime
import json
import os
import shutil
import sqlite3
import struct
import sys
import tempfile

import httpx
import jwt
import psycopg2

DB = sys.argv[1]
SECRET = "secreto-de-prueba-secreto-de-prueba-123"
URL = "http://127.0.0.1:8765"
STAGING = "/tmp/staging"
U = {"cap1": "11111111-1111-1111-1111-111111111111", "cap2": "22222222-2222-2222-2222-222222222222",
     "adm": "33333333-3333-3333-3333-333333333333", "tit": "44444444-4444-4444-4444-444444444444"}
FICHA = {"custodio": "Prueba", "fuente_origen": "Prueba 2026", "linaje": "Linaje de prueba", "sistema_coordenadas": "EPSG:4326", "restriccion_uso": "pública"}
TMP = tempfile.mkdtemp(prefix="gpkg_cat_")

ok_n = fa_n = 0


def check(nombre, cond, detalle=""):
    global ok_n, fa_n
    if cond:
        ok_n += 1
    else:
        fa_n += 1
    print(("OK    " if cond else "FALLA ") + nombre + (f"  [{detalle}]" if detalle else ""))


def tok(quien):
    exp = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=1)
    return jwt.encode({"sub": U[quien], "role": "authenticated", "exp": exp}, SECRET, algorithm="HS256")


def H(quien):
    return {"Authorization": "Bearer " + tok(quien)}


def db():
    c = psycopg2.connect(host="/var/run/postgresql", dbname=DB, user="root")
    c.autocommit = True
    return c


def como(quien, sql, args=()):
    c = db(); cur = c.cursor()
    cur.execute("select set_config('request.jwt.claim.sub', %s, false)", (U[quien],))
    cur.execute(sql, args)
    r = cur.fetchone() if cur.description else None
    c.close()
    return r


def uno(sql, args=()):
    c = db(); cur = c.cursor(); cur.execute(sql, args); r = cur.fetchone(); c.close()
    return r[0]


def ejecutar(sql, args=()):
    c = db(); cur = c.cursor(); cur.execute(sql, args); c.close()


# ---------------------------------------------------------------------------------------------------------------------------
# GeoPackage minimo con puntos (el servicio lee el GPKG con sqlite3: encabezado 'GP' + WKB)
# ---------------------------------------------------------------------------------------------------------------------------
def crear_gpkg(nombre, filas, tipos):
    """filas = [{'x':..,'y':.., 'attrs': {col: valor}}]; tipos = {col: 'TEXT'|'INTEGER'|'REAL'}. Devuelve la ruta."""
    ruta = os.path.join(TMP, nombre)
    if os.path.exists(ruta):
        os.remove(ruta)
    con = sqlite3.connect(ruta)
    con.executescript("""
      create table gpkg_spatial_ref_sys (srs_name text not null, srs_id integer primary key, organization text not null,
        organization_coordsys_id integer not null, definition text not null, description text);
      insert into gpkg_spatial_ref_sys values ('WGS 84', 4326, 'EPSG', 4326, 'GEOGCS["WGS 84"]', null);
      create table gpkg_contents (table_name text primary key, data_type text not null, identifier text, description text,
        last_change text, min_x real, min_y real, max_x real, max_y real, srs_id integer);
      create table gpkg_geometry_columns (table_name text not null, column_name text not null, geometry_type_name text not null,
        srs_id integer not null, z tinyint not null, m tinyint not null);
      insert into gpkg_contents (table_name, data_type, identifier, srs_id) values ('capa', 'features', 'capa', 4326);
      insert into gpkg_geometry_columns values ('capa', 'geom', 'POINT', 4326, 0, 0);
    """)
    cols = "".join(f', "{c}" {t}' for c, t in tipos.items())
    con.execute(f"create table capa (fid integer primary key autoincrement, geom blob{cols})")
    for f in filas:
        wkb = b"\x01" + struct.pack("<I", 1) + struct.pack("<dd", f["x"], f["y"])
        blob = b"GP" + bytes([0, 0b00000001]) + struct.pack("<i", 4326) + wkb
        nombres = ["geom"] + list(tipos)
        con.execute(f'insert into capa ({",".join(chr(34)+n+chr(34) for n in nombres)}) values ({",".join("?" for _ in nombres)})',
                    [blob] + [f["attrs"].get(c) for c in tipos])
    con.commit(); con.close()
    return ruta


def puntos(valores, col="nivel", tipo="TEXT", extra=None):
    """Una fila por valor; alterna entre los municipios A y B. extra = {col2: [valores]} opcional."""
    filas = []
    for i, v in enumerate(valores):
        attrs = {col: v}
        for c2, vs in (extra or {}).items():
            attrs[c2] = vs[i]
        filas.append({"x": -90.5 if i % 2 == 0 else -90.3, "y": 19.9, "attrs": attrs})
    return filas


def post(ruta_url, archivo, quien="cap1", campos=None, params=None):
    with open(archivo, "rb") as f:
        return httpx.post(URL + ruta_url, files={"archivo": (os.path.basename(archivo), f.read(), "application/octet-stream")},
                          data=campos or {}, params=params, headers=H(quien), timeout=300)


def regla(v):
    return {"etiqueta": v, "catch_all": False, "campo": "clasif", "valor": v, "simbolo": {"tipo": "marker", "color": "#336699"}}


def estilo_cat(valores, catch_all=False):
    reglas = [regla(v) for v in valores]
    if catch_all:
        reglas.append({"etiqueta": "Otros", "catch_all": True, "simbolo": {"tipo": "marker", "color": "#999999"}})
    return {"tipo": "ruleRenderer", "reglas": reglas, "cobertura_clasif": 1.0, "cobertura_exacta": 1.0, "columna_origen": "nivel", "generado_por": "prueba"}


ESTILO_UNICO = {"tipo": "singleSymbol", "simbolo": {"tipo": "marker", "color": "#9F2241"}}
SC = "Sin categoría"


def capa_nueva(estilo, titulo="Capa de categorias"):
    r = como("cap1", "select api.fn_guardar_capa(%s::jsonb)", (json.dumps({"prefijo_id": "ZCt", "titulo": titulo, "proposito": "Prueba de categorias en la ingesta.",
            "tipo_geometria": "Punto", "srid_origen": 4326, "n_elementos": 0, "archivo": "x.gpkg", "metadatos_extra": FICHA, "simbologia": estilo}),))
    return r[0]["id"]


def clasif_de(id_capa):
    c = db(); cur = c.cursor()
    cur.execute("select coalesce(clasif,'<nulo>'), count(*) from core.capa_vector where id_capa=%s group by 1 order by 1", (id_capa,))
    r = {k: n for k, n in cur.fetchall()}
    c.close()
    return r


# ===========================================================================================================================
# A. Capa nueva / borrador: POST /capas/{id}/geometrias
# ===========================================================================================================================
vals = ["Alta", "Media", "Media", "Baja", "Alta", "Alta", "", None, "Baja", "Media"]       # 10 elementos; incluye vacio y nulo
g_ok = crear_gpkg("niveles.gpkg", puntos(vals), {"nivel": "TEXT"})
ID = capa_nueva(estilo_cat(["Alta", "Media", "Baja", SC]))
ruta = f"/capas/{ID}/geometrias"

r = post(ruta, g_ok, campos={"columna_clasif": "nivel"}); j = r.json()
check("A1a borrador con estilo por categorias + columna -> 200", r.status_code == 200, f"{r.status_code} {str(j)[:120]}")
check("A1b clasif en la base: Alta 3, Media 3, Baja 2, Sin categoría 2", clasif_de(ID) == {"Alta": 3, "Media": 3, "Baja": 2, SC: 2}, clasif_de(ID))
check("A1c la respuesta trae el conteo por categoria (4 categorias, total 10)", j.get("clasif", {}).get("n_categorias") == 4 and j["clasif"]["total"] == 10, str(j.get("clasif"))[:100])
check("A1d n_elementos real = 10", uno("select n_elementos from core.capa where id=%s", (ID,)) == 10)
check("A1e quedo evento clasif_desde_columna en la bitacora a nombre de cap1", uno(
    "select count(*) from core.bitacora_cambio where id_registro=%s and datos_nuevos->>'evento'='clasif_desde_columna' and id_usuario=%s", (ID, U["cap1"])) == 1)

antes = clasif_de(ID)
r = post(ruta, g_ok); check("A2 candado b2: estilo por categorias y sin columna -> 422", r.status_code == 422 and "elige la columna" in r.text, f"{r.status_code} {r.text[:120]}")
check("A2b el rechazo no cambio nada (misma clasif y 10 elementos)", clasif_de(ID) == antes and uno("select count(*) from core.capa_vector where id_capa=%s", (ID,)) == 10)

g_extra = crear_gpkg("niveles_extra.gpkg", puntos(["Alta", "Media", "Critica", "Baja"]), {"nivel": "TEXT"})
r = post(ruta, g_extra, campos={"columna_clasif": "nivel"})
check("A3 candado b: un valor sin regla ('Critica') -> 422 y lo nombra", r.status_code == 422 and "Critica" in r.text and "sin regla" in r.text, f"{r.status_code} {r.text[:140]}")
check("A3b rollback completo: siguen los 10 elementos y su clasif", clasif_de(ID) == antes and uno("select count(*) from core.capa_vector where id_capa=%s", (ID,)) == 10)

r = post(ruta, g_ok, campos={"columna_clasif": "no_existe"}); check("A4 columna inexistente -> 422", r.status_code == 422, f"{r.status_code} {r.text[:110]}")
check("A4b rollback: siguen 10 elementos con clasif", clasif_de(ID) == antes)

r = post(ruta, g_ok, quien="cap2", campos={"columna_clasif": "nivel"}); check("A5 otro capturista -> 403 (la base decide quien puede)", r.status_code == 403, f"{r.status_code} {r.text[:100]}")
r = post(ruta, g_ok, quien="adm", campos={"columna_clasif": "nivel"}); check("A5b administrador -> 403", r.status_code == 403, r.status_code)

r = post(ruta, g_ok, campos={"columna_clasif": "nivel"}, params={"solo_validar": "true"}); j = r.json()
check("A6 solo_validar con columna: 200, guardado=false y no cambia la base", r.status_code == 200 and j.get("guardado") is False and clasif_de(ID) == antes, f"{r.status_code} {str(j)[:100]}")

# tope: 15 si, 16 no
v15 = [f"V{i:02d}" for i in range(15)]; v16 = [f"V{i:02d}" for i in range(16)]
ID15 = capa_nueva(estilo_cat(v15), "Capa 15 categorias")
r = post(f"/capas/{ID15}/geometrias", crear_gpkg("v15.gpkg", puntos(v15), {"nivel": "TEXT"}), campos={"columna_clasif": "nivel"})
check("A7a 15 categorias distintas -> 200 (tope)", r.status_code == 200 and r.json()["clasif"]["n_categorias"] == 15, f"{r.status_code} {r.text[:100]}")
ID16 = capa_nueva(estilo_cat(v16), "Capa 16 categorias")
r = post(f"/capas/{ID16}/geometrias", crear_gpkg("v16.gpkg", puntos(v16), {"nivel": "TEXT"}), campos={"columna_clasif": "nivel"})
check("A7b 16 categorias distintas -> 422 con 16 y 15 en el mensaje", r.status_code == 422 and "16 valores" in r.text and "15" in r.text, f"{r.status_code} {r.text[:120]}")
check("A7c la capa de 16 quedo sin elementos (rollback)", uno("select count(*) from core.capa_vector where id_capa=%s", (ID16,)) == 0)

# un solo valor
ID1 = capa_nueva(estilo_cat(["Unico", "Otro"]), "Capa un valor")
r = post(f"/capas/{ID1}/geometrias", crear_gpkg("uno.gpkg", puntos(["Unico"] * 3), {"nivel": "TEXT"}), campos={"columna_clasif": "nivel"})
check("A8 un solo valor distinto -> 422", r.status_code == 422 and "un solo valor" in r.text, f"{r.status_code} {r.text[:100]}")

# columna de enteros
IDI = capa_nueva(estilo_cat(["1", "2", "3"]), "Capa enteros")
r = post(f"/capas/{IDI}/geometrias", crear_gpkg("ent.gpkg", puntos([1, 2, 3, 1, 2, 3], col="codigo", tipo="INTEGER"), {"codigo": "INTEGER"}), campos={"columna_clasif": "codigo"})
check("A9 columna de enteros: categorias '1','2','3' -> 200", r.status_code == 200 and clasif_de(IDI) == {"1": 2, "2": 2, "3": 2}, f"{r.status_code} {clasif_de(IDI)}")

# estilo de un solo color + columna / sin columna
IDU = capa_nueva(ESTILO_UNICO, "Capa color unico")
r = post(f"/capas/{IDU}/geometrias", g_ok, campos={"columna_clasif": "nivel"})
check("A10a estilo de un solo color y columna de categorias -> 422", r.status_code == 422 and "no es por categorias" in r.text, f"{r.status_code} {r.text[:100]}")
r = post(f"/capas/{IDU}/geometrias", g_ok); j = r.json()
check("A10b estilo de un solo color sin columna: se comporta como hoy (200, clasif vacio)", r.status_code == 200 and "clasif" not in j and clasif_de(IDU) == {"<nulo>": 10}, f"{r.status_code} {clasif_de(IDU)}")
IDN = capa_nueva({}, "Capa sin estilo")
r = post(f"/capas/{IDN}/geometrias", g_ok); check("A10c capa sin estilo y sin columna: 200 como hoy", r.status_code == 200, f"{r.status_code} {r.text[:80]}")

# catch_all no cuenta como cobertura
IDC = capa_nueva(estilo_cat(["Alta", "Media"], catch_all=True), "Capa con catch_all")
r = post(f"/capas/{IDC}/geometrias", g_ok, campos={"columna_clasif": "nivel"})
check("A11 una regla catch_all NO cubre valores sin regla (Baja y Sin categoría) -> 422", r.status_code == 422 and "sin regla" in r.text, f"{r.status_code} {r.text[:120]}")

# espacios y tab en los extremos
g_sp = crear_gpkg("espacios.gpkg", puntos([" Alta ", "Alta", "\tAlta\r\n", "Baja"]), {"nivel": "TEXT"})
IDS = capa_nueva(estilo_cat(["Alta", "Baja"]), "Capa espacios")
r = post(f"/capas/{IDS}/geometrias", g_sp, campos={"columna_clasif": "nivel"})
check("A12 se recortan espacio/tab/CRLF de los extremos: Alta 3, Baja 1", r.status_code == 200 and clasif_de(IDS) == {"Alta": 3, "Baja": 1}, f"{r.status_code} {clasif_de(IDS)}")

# ===========================================================================================================================
# B. Actualizacion de capa vigente: /actualizacion/archivo y /actualizacion/resolver
# ===========================================================================================================================
hoy = datetime.date.today().isoformat()


def proponer(capa, archivo, n, estilo=None):
    d = {"archivo": archivo, "n_elementos": n, "fecha_corte": hoy, "motivo": "Actualizacion de corte",
         "justificacion": "Actualizacion de prueba con justificacion suficiente para pasar el minimo."}
    if estilo:
        d["simbologia"] = estilo
    como("cap1", "select api.fn_proponer_actualizacion_capa(%s, %s::jsonb)", (capa, json.dumps(d)))


def poner_estilo(capa, estilo):
    ejecutar("update core.capa set simbologia=%s::jsonb where id=%s", (json.dumps(estilo), capa))


def resolver(capa, decision="aprobar", quien="adm"):
    return httpx.post(URL + f"/capas/{capa}/actualizacion/resolver", json={"decision": decision, "comentario": "Prueba"}, headers=H(quien), timeout=300)


up = lambda capa: f"/capas/{capa}/actualizacion/archivo"

def n_geom(capa):
    return uno("select count(*) from core.capa_vector where id_capa=%s", (capa,))


BASE_DIt03, BASE_DTp01 = n_geom("DIt03"), n_geom("DTp01")       # la base local no trae geometrias de estas capas: se compara contra lo que haya

# B1 vigente categorica: conservar con columna
poner_estilo("DIt03", estilo_cat(["Alta", "Media", "Baja", SC]))
r = post(up("DIt03"), g_ok, campos={"columna_clasif": "nivel"}); j = r.json()
check("B1a vigente por categorias + columna con cobertura 100 % -> 200", r.status_code == 200, f"{r.status_code} {str(j)[:140]}")
check("B1b responde categorias, n_categorias=4 y cobertura=1.0", j.get("n_categorias") == 4 and j.get("cobertura") == 1.0 and {c["valor"]: c["n"] for c in j["categorias"]} == {"Alta": 3, "Media": 3, "Baja": 2, SC: 2}, str(j)[:200])
meta = json.load(open(f"{STAGING}/DIt03/actualizacion.json", encoding="utf-8"))
check("B1c el archivo de staging recuerda columna_clasif='nivel'", meta.get("columna_clasif") == "nivel")
check(f"B1d la base no se toco al subir (DIt03 sigue con {BASE_DIt03} geometrias y sin clasif)", n_geom("DIt03") == BASE_DIt03 and uno("select count(*) from core.capa_vector where id_capa='DIt03' and clasif is not null") == 0)
r = post(up("DIt03"), g_ok); check("B2 candado b2: «Conservar» sin columna con estilo vigente por categorias -> 422", r.status_code == 422 and "elige la columna" in r.text, f"{r.status_code} {r.text[:110]}")
r = post(up("DIt03"), g_extra, campos={"columna_clasif": "nivel"}); check("B3 valor sin regla ('Critica') en el estilo vigente -> 422 y no se guarda archivo", r.status_code == 422 and "Critica" in r.text, f"{r.status_code} {r.text[:120]}")
check("B3b el archivo bueno de B1 sigue guardado (un rechazo no lo borra)", os.path.exists(f"{STAGING}/DIt03/actualizacion.gpkg") and not os.path.exists(f"{STAGING}/DIt03/actualizacion.gpkg.parcial"))

# B4 cambiar el estilo propuesto (estilo en el formulario) cubre el valor nuevo
r = post(up("DIt03"), g_extra, campos={"columna_clasif": "nivel", "estilo": json.dumps(estilo_cat(["Alta", "Media", "Baja", "Critica"]))}); j = r.json()
check("B4 cambiar categorias: con `estilo` que cubre 'Critica' -> 200", r.status_code == 200 and j.get("n_categorias") == 4, f"{r.status_code} {str(j)[:120]}")
r = post(up("DIt03"), g_ok, campos={"columna_clasif": "nivel", "estilo": json.dumps(ESTILO_UNICO)}); check("B5 estilo propuesto de un solo color + columna -> 422", r.status_code == 422, f"{r.status_code} {r.text[:100]}")
r = post(up("DIt03"), g_ok, campos={"estilo": json.dumps(ESTILO_UNICO)}); j = r.json()
check("B6 cambiar a un solo color sin columna -> 200 (no exige columna aunque el vigente sea por categorias)", r.status_code == 200 and j.get("columna_clasif") is None, f"{r.status_code} {str(j)[:100]}")
r = post(up("DIt03"), g_ok, campos={"columna_clasif": "nivel", "estilo": "{no es json"}); check("B7 `estilo` que no es JSON -> 422", r.status_code == 422 and "estilo_no_valido" in r.text, f"{r.status_code} {r.text[:80]}")

# B8 tope y float
poner_estilo("DTc02", estilo_cat(v16))
r = post(up("DTc02"), crear_gpkg("v16b.gpkg", puntos(v16), {"nivel": "TEXT"}), campos={"columna_clasif": "nivel"}); check("B8 16 valores distintos -> 422 (tope 15)", r.status_code == 422 and "16 valores" in r.text, f"{r.status_code} {r.text[:100]}")
r = post(up("DTc02"), crear_gpkg("v15b.gpkg", puntos(v15), {"nivel": "TEXT"}), campos={"columna_clasif": "nivel"}); check("B8b 15 valores distintos -> 200", r.status_code == 200 and r.json().get("n_categorias") == 15, f"{r.status_code} {r.text[:100]}")
poner_estilo("DTc03", estilo_cat(["1.5", "2.5"]))
r = post(up("DTc03"), crear_gpkg("dec.gpkg", puntos([1.5, 2.5, 1.5], col="valor", tipo="REAL"), {"valor": "REAL"}), campos={"columna_clasif": "valor"})
check("B9 columna decimal -> 422 (no se ofrece como categoria)", r.status_code == 422 and "decimales" in r.text, f"{r.status_code} {r.text[:100]}")
r = post(up("DTc03"), g_ok, campos={"columna_clasif": "no_existe", "estilo": json.dumps(estilo_cat(["Alta"]))}); check("B10 columna inexistente en el archivo -> 422", r.status_code == 422 and "no existe" in r.text, f"{r.status_code} {r.text[:100]}")

# B11 capa vigente con estilo de un solo color: se comporta como hoy
poner_estilo("DTc04", ESTILO_UNICO)
r = post(up("DTc04"), g_ok); j = r.json()
check("B11 vigente de un solo color, sin columna -> 200 como hoy", r.status_code == 200 and j.get("n_elementos") == 10 and j.get("columna_clasif") is None, f"{r.status_code} {str(j)[:100]}")
poner_estilo("DTp02", {})
r = post(up("DTp02"), g_ok); check("B11b vigente sin estilo, sin columna -> 200 como hoy", r.status_code == 200, f"{r.status_code} {r.text[:80]}")
r = post(up("DTp02"), g_ok, quien="adm"); check("B11c administrador sigue sin poder subir archivo -> 403", r.status_code == 403, r.status_code)

# ---- Aprobacion: el administrador aprueba y la base queda con clasif ----
# DIt03: archivo de B1 (se vuelve a subir porque B4-B6 lo reemplazaron) + propuesta con el mismo estilo vigente
poner_estilo("DIt03", estilo_cat(["Alta", "Media", "Baja", SC]))
post(up("DIt03"), g_ok, campos={"columna_clasif": "nivel"})
proponer("DIt03", "niveles.gpkg", 10)
r = resolver("DIt03"); j = r.json()
check("B12a aprobar con columna: 200", r.status_code == 200, f"{r.status_code} {str(j)[:140]}")
check("B12b DIt03 quedo con 10 elementos y clasif Alta 3 / Media 3 / Baja 2 / Sin categoría 2", clasif_de("DIt03") == {"Alta": 3, "Media": 3, "Baja": 2, SC: 2}, clasif_de("DIt03"))
check("B12c la respuesta trae clasif con n_categorias=4", (j.get("clasif") or {}).get("n_categorias") == 4)
check("B12d el estilo vigente no cambio y el archivo de staging se descarto", uno("select simbologia->>'tipo' from core.capa where id='DIt03'") == "ruleRenderer" and not os.path.exists(f"{STAGING}/DIt03"))

# B13 cambiar categorias y aprobar: el estilo propuesto pasa a ser el vigente y clasif cuadra con el
poner_estilo("DTc03", ESTILO_UNICO)
nuevo = estilo_cat(["Alta", "Media", "Baja", "Critica"])
post(up("DTc03"), g_extra, campos={"columna_clasif": "nivel", "estilo": json.dumps(nuevo)})
proponer("DTc03", "niveles_extra.gpkg", 4, estilo=nuevo)
r = resolver("DTc03")
check("B13a de un solo color a categorias con estilo propuesto: aprobar -> 200", r.status_code == 200, f"{r.status_code} {r.text[:140]}")
check("B13b el estilo propuesto quedo vigente y clasif tiene Alta 1, Media 1, Critica 1, Baja 1", uno("select simbologia->'reglas'->3->>'valor' from core.capa where id='DTc03'") == "Critica"
      and clasif_de("DTc03") == {"Alta": 1, "Media": 1, "Critica": 1, "Baja": 1}, clasif_de("DTc03"))

# B14 incoherencia al aprobar: se subio con un estilo, se propuso con otro que no cubre -> 409 y NADA cambia
poner_estilo("DTc04", ESTILO_UNICO)
post(up("DTc04"), g_extra, campos={"columna_clasif": "nivel", "estilo": json.dumps(estilo_cat(["Alta", "Media", "Baja", "Critica"]))})
estrecho = estilo_cat(["Alta", "Media", "Baja"])
proponer("DTc04", "niveles_extra.gpkg", 4, estilo=estrecho)
n_antes = uno("select count(*) from core.capa_vector where id_capa='DTc04'")
r = resolver("DTc04")
check("B14a aprobar con un estilo propuesto que no cubre 'Critica' -> 409", r.status_code == 409 and "Critica" in r.text, f"{r.status_code} {r.text[:130]}")
check("B14b rollback total: misma geometria, clasif vacio, estilo vigente intacto y propuesta aun pendiente",
      uno("select count(*) from core.capa_vector where id_capa='DTc04'") == n_antes and uno("select count(*) from core.capa_vector where id_capa='DTc04' and clasif is not null") == 0
      and uno("select simbologia->>'tipo' from core.capa where id='DTc04'") == "singleSymbol"
      and uno("select metadatos_extra->'actualizacion_pendiente'->>'estado' from core.capa where id='DTc04'") == "pendiente", f"{n_antes=}")
check("B14c el archivo guardado sigue ahi para reintentar", os.path.exists(f"{STAGING}/DTc04/actualizacion.gpkg"))
r = resolver("DTc04", "rechazar"); check("B14d el administrador puede rechazar y se descarta el archivo", r.status_code == 200 and not os.path.exists(f"{STAGING}/DTc04"), f"{r.status_code} {r.text[:80]}")

# B15 aprobar un archivo subido SIN columna cuando el estilo en vigor es por categorias (b2 al aprobar)
poner_estilo("DTp01", ESTILO_UNICO)
post(up("DTp01"), g_ok)                                                      # sin columna, estilo vigente de un solo color: pasa
proponer("DTp01", "niveles.gpkg", 10, estilo=estilo_cat(["Alta", "Media", "Baja", SC]))     # pero se propone un estilo por categorias
r = resolver("DTp01")
check("B15a archivo subido sin columna + estilo propuesto por categorias: aprobar -> 409 (b2)", r.status_code == 409 and "elige la columna" in r.text, f"{r.status_code} {r.text[:110]}")
check("B15b nada cambio (propuesta aun pendiente, geometria intacta)", n_geom("DTp01") == BASE_DTp01 and uno("select metadatos_extra->'actualizacion_pendiente'->>'estado' from core.capa where id='DTp01'") == "pendiente")
resolver("DTp01", "rechazar")

# B16 aprobar sin columna y de un solo color: comportamiento de hoy (clasif vacio)
poner_estilo("DTts02", ESTILO_UNICO)
post(up("DTts02"), g_ok)
proponer("DTts02", "niveles.gpkg", 10)
r = resolver("DTts02")
check("B16 aprobar de un solo color sin columna: 200 y clasif vacio, como hoy", r.status_code == 200 and clasif_de("DTts02") == {"<nulo>": 10}, f"{r.status_code} {clasif_de('DTts02')}")

# B17 archivo guardado por el servicio ANTES de este cambio (sin la clave columna_clasif) y estilo vigente por categorias
poner_estilo("DTp02", estilo_cat(["Alta", "Media", "Baja", SC]))
os.makedirs(f"{STAGING}/DTp02", exist_ok=True)
shutil.copy(g_ok, f"{STAGING}/DTp02/actualizacion.gpkg")
json.dump({"archivo": "niveles.gpkg", "sha256": "x", "bytes": 1, "n_elementos": 10, "columna_id_origen": "fid", "capa_gpkg": "capa", "subido_por": U["cap1"]},
          open(f"{STAGING}/DTp02/actualizacion.json", "w", encoding="utf-8"))
proponer("DTp02", "niveles.gpkg", 10)
r = resolver("DTp02")
check("B17 archivo guardado sin columna_clasif y estilo vigente por categorias: aprobar -> 409 (hay que volver a subirlo)", r.status_code == 409 and "elige la columna" in r.text, f"{r.status_code} {r.text[:100]}")
resolver("DTp02", "rechazar")

print(f"\nRESULTADO: {ok_n} OK, {fa_n} FALLA")
shutil.rmtree(TMP, ignore_errors=True)
sys.exit(1 if fa_n else 0)
