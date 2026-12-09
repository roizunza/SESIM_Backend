#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
cargar_simbologia.py · Genera el SQL que lleva la simbología (formato QGIS ya convertido) del paquete de datos a la columna
core.capa.simbologia. NO toca la base: escribe un archivo .sql que se aplica con aplicar_simbologia.sh (o con psql).

Qué hace el SQL generado (todo en UNA transacción):
  1. Carga el JSON (una entrada por capa) en una tabla temporal.
  2. Comprueba: que cada capa exista en core.capa, que cada estilo pase core.fn_simbologia_valida, que ninguna de esas capas
     tenga ya un estilo propio (no pisa lo que haya puesto un Capturista; --reemplazar lo permite) y que el conjunto de capas
     que quedará sin estilo sea el esperado (--sin-estilo-esperadas).
  3. Actualiza core.capa.simbologia de esas capas y nada más (no toca estatus, n_elementos, metadatos ni claves de capa).
  4. Vuelve a comprobar y termina en ROLLBACK (ensayo) o COMMIT (--confirmar).
La auditoría (core.fn_auditar_cambio) deja un registro por capa en core.bitacora_cambio con la identidad del titular
(psql -v uid_titular=UUID; se fija en app.actor_id).

Modos:
  (sin bandera)                       ENSAYO: termina en ROLLBACK. No deja nada en la base.
  --confirmar --huella-ensayo HUELLA  COMMIT. La huella la imprime el ensayo; solo vale con el mismo JSON, --corte y opciones.
  --comprobar                         Solo lectura: compara la columna contra el JSON (termina en ROLLBACK, no actualiza nada).
Solo usa la biblioteca estándar de Python 3.
ANTES DE CONFIRMAR: respaldo  pg_dump -Fc -t core.capa  (la reversión es  update core.capa set simbologia = '{}'  de esas capas,
o restaurar el respaldo).
"""
import argparse, hashlib, json, os, sys

SHA_ESPERADO = "7ea20ecb5fbaaf4b6fe2ba11bda2cdf853126b110488fa46431596960dc8396c"
CORTE_POR_OMISION = "SESIM_dataset_2026-12-07"
SIN_ESTILO_POR_OMISION = ("E1Det09", "E4SegVial01", "E4SegVial02")
TOPE_BYTES = 100000  # el mismo tope de core.fn_simbologia_valida


def sha256_archivo(ruta):
    h = hashlib.sha256()
    with open(ruta, "rb") as f:
        for bloque in iter(lambda: f.read(1 << 20), b""):
            h.update(bloque)
    return h.hexdigest()


def lit(v):
    return "'" + str(v).replace("'", "''") + "'"


def cargar_entradas(ruta):
    with open(ruta, "r", encoding="utf-8") as f:
        datos = json.load(f)
    if not isinstance(datos, dict) or not datos:
        sys.exit("El JSON debe ser un objeto {clave_de_capa: estilo} y no estar vacío.")
    for clave, est in sorted(datos.items()):
        if not isinstance(est, dict) or not isinstance(est.get("tipo"), str) or not est["tipo"].strip():
            sys.exit("La entrada %s no es un objeto con «tipo» de texto (la base la rechazaría)." % clave)
        n = len(json.dumps(est, ensure_ascii=False).encode("utf-8"))
        if n > TOPE_BYTES:
            sys.exit("La entrada %s pesa %d bytes: pasa el tope de %d." % (clave, n, TOPE_BYTES))
    return datos


def huella(datos, corte, reemplazar, sin_estilo):
    h = hashlib.sha256()
    h.update(json.dumps({"corte": corte, "reemplazar": reemplazar, "sin_estilo": sorted(sin_estilo),
                         "estilos": {k: datos[k] for k in sorted(datos)}}, sort_keys=True, ensure_ascii=False,
                        separators=(",", ":")).encode("utf-8"))
    return h.hexdigest()[:16]


def sql_comun(datos, etiqueta_modo, h, corte, sha, reemplazar, sin_estilo, solo_comprobar):
    s = []
    a = s.append
    a("-- cargador: simbologia_c12")
    a("-- Corte: %s" % corte)
    a("-- Fuente: JSON sha256 %s (%d capas)" % (sha, len(datos)))
    a("-- Huella de la carga: %s" % h)
    a("-- Modo: %s" % etiqueta_modo)
    a("\\set ON_ERROR_STOP on")
    a("begin;")
    a("select set_config('app.actor_id', :'uid_titular', true);")
    a("create temp table _simb (id text primary key, simbologia jsonb not null) on commit drop;")
    for clave in sorted(datos):
        cuerpo = json.dumps(datos[clave], ensure_ascii=False, sort_keys=True)
        if "$sim$" in cuerpo:
            sys.exit("La entrada %s contiene la marca $sim$; no se puede citar." % clave)
        a("insert into _simb values (%s, $sim$%s$sim$::jsonb);" % (lit(clave), cuerpo))
    a("\\echo Entradas cargadas del JSON:")
    a("select count(*) as entradas from _simb;")
    # --- comprobaciones previas
    a("do $prev$")
    a("declare v_n int; v_lista text;")
    a("begin")
    a("  select count(*) into v_n from _simb;")
    a("  if v_n <> " + str(len(datos)) + " then raise exception 'CANCELADA: la tabla temporal tiene % entradas y se esperaban " + str(len(datos)) + ".', v_n; end if;")
    a("  select string_agg(t.id, ', ' order by t.id) into v_lista from _simb t where not exists (select 1 from core.capa c where c.id = t.id);")
    a("  if v_lista is not null then raise exception 'CANCELADA: capas del JSON que no existen en core.capa: %', v_lista; end if;")
    a("  select string_agg(t.id, ', ' order by t.id) into v_lista from _simb t where not core.fn_simbologia_valida(t.simbologia);")
    a("  if v_lista is not null then raise exception 'CANCELADA: estilos que no pasan core.fn_simbologia_valida: %', v_lista; end if;")
    if not solo_comprobar and not reemplazar:
        a("  select string_agg(c.id, ', ' order by c.id) into v_lista from core.capa c join _simb t on t.id = c.id where c.simbologia <> '{}'::jsonb;")
        a("  if v_lista is not null then raise exception 'CANCELADA: estas capas ya tienen estilo propio (usa --reemplazar solo si quieres pisarlo): %', v_lista; end if;")
    a("end $prev$;")
    if not solo_comprobar:
        a("\\echo Actualizando core.capa.simbologia:")
        a("with u as (update core.capa c set simbologia = t.simbologia, updated_at = now() from _simb t where c.id = t.id returning c.id)")
        a("select count(*) as capas_actualizadas from u;")
    # --- comprobaciones posteriores
    a("\\echo Comparación de la columna contra el JSON:")
    a("select count(*) filter (where c.simbologia = t.simbologia) as coinciden, count(*) as total,")
    a("       coalesce(string_agg(c.id, ', ' order by c.id) filter (where c.simbologia is distinct from t.simbologia), '') as no_coinciden")
    a("  from _simb t join core.capa c on c.id = t.id;")
    a("do $post$")
    a("declare v_mal text; v_sin text; v_esp text := %s; v_n int;" % lit(",".join(sorted(sin_estilo))))
    a("begin")
    a("  select string_agg(c.id, ', ' order by c.id) into v_mal from _simb t join core.capa c on c.id = t.id where c.simbologia is distinct from t.simbologia;")
    a("  if v_mal is not null then raise exception 'NO COINCIDE: la columna difiere del JSON en: %', v_mal; end if;")
    a("  select string_agg(c.id, ',' order by c.id) into v_sin from core.capa c where c.simbologia = '{}'::jsonb;")
    a("  raise notice 'Capas con estilo: % de % · sin estilo (%): %', (select count(*) from core.capa where simbologia <> '{}'::jsonb), (select count(*) from core.capa), (select count(*) from core.capa where simbologia = '{}'::jsonb), coalesce(v_sin, '(ninguna)');")
    a("  if v_esp <> '' and coalesce(v_sin, '') <> v_esp then raise exception 'NO COINCIDE: las capas sin estilo son [%] y se esperaban [%].', coalesce(v_sin, ''), v_esp; end if;")
    if not solo_comprobar:
        a("  select count(*) into v_n from core.bitacora_cambio where tabla_afectada = 'capa' and fecha >= now();")
        a("  raise notice 'Registros de bitácora de esta carga (informativo; esperado " + str(len(datos)) + "): %', v_n;")
    a("end $post$;")
    return s


def main():
    ap = argparse.ArgumentParser(description="Genera el SQL de carga de simbología (no toca la base).")
    aqui = os.path.dirname(os.path.abspath(__file__))
    ap.add_argument("--json", default=os.path.join(aqui, "datos", "simbologia_2026-12-07.json"))
    ap.add_argument("--sha256-esperado", default=SHA_ESPERADO, help="sha256 que debe tener el JSON (por omisión el verificado el 2026-12-09)")
    ap.add_argument("--corte", default=CORTE_POR_OMISION)
    ap.add_argument("--sin-estilo-esperadas", default=",".join(SIN_ESTILO_POR_OMISION),
                    help="capas que deben quedar con {} (separadas por coma; vacío = no se comprueba)")
    ap.add_argument("--reemplazar", action="store_true", help="permite pisar estilos que ya existan en esas capas")
    ap.add_argument("--confirmar", action="store_true")
    ap.add_argument("--huella-ensayo")
    ap.add_argument("--comprobar", action="store_true", help="solo lectura: compara la columna contra el JSON")
    ap.add_argument("--salida", default=None, help="archivo .sql de salida")
    a = ap.parse_args()

    if a.confirmar and a.comprobar:
        sys.exit("--confirmar y --comprobar no se combinan.")
    sha = sha256_archivo(a.json)
    if sha != a.sha256_esperado:
        sys.exit("El JSON tiene sha256 %s y se esperaba %s. No genero nada." % (sha, a.sha256_esperado))
    datos = cargar_entradas(a.json)
    sin_estilo = [x.strip() for x in a.sin_estilo_esperadas.split(",") if x.strip()]
    h = huella(datos, a.corte, a.reemplazar, sin_estilo)
    if a.confirmar:
        if not a.huella_ensayo:
            sys.exit("--confirmar exige --huella-ensayo con la huella que imprimió el ensayo (%s si nada cambió)." % h)
        if a.huella_ensayo != h:
            sys.exit("La huella del ensayo (%s) no coincide con la de esta carga (%s): cambió el JSON, el corte o las opciones." % (a.huella_ensayo, h))
    modo = "COMPROBAR (solo lectura)" if a.comprobar else ("CONFIRMADO (COMMIT)" if a.confirmar else "ENSAYO (ROLLBACK)")
    salida = a.salida or ("comprobar_simbologia.sql" if a.comprobar else ("carga_simbologia_confirmada.sql" if a.confirmar else "carga_simbologia_ensayo.sql"))
    lineas = sql_comun(datos, modo, h, a.corte, sha, a.reemplazar, sin_estilo, a.comprobar)
    lineas.append("commit;" if a.confirmar else "rollback;")
    with open(salida, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lineas) + "\n")
    print("MODO: %s" % modo)
    print("JSON: %s (sha256 %s)" % (a.json, sha))
    print("Capas con estilo en el JSON: %d" % len(datos))
    print("Capas que deben quedar sin estilo: %s" % (", ".join(sin_estilo) or "(no se comprueba)"))
    print("Huella de la carga: %s" % h)
    print("SQL escrito en: %s (%d bytes)" % (salida, os.path.getsize(salida)))


if __name__ == "__main__":
    main()
