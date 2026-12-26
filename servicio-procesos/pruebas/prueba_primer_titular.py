"""Alta del PRIMER Administrador Titular (crear_primer_titular.py), 25-dic-2026. Se prueba contra una base Postgres REAL
(con el esquema de SESIM aplicado) y un GoTrue DOBLE (sin red). Si no hay DATABASE_URL se omite la parte con base.
  - validaciones de entrada y de contrasena (sin base);
  - alta feliz: crea auth.users (doble) + core.perfil con rol administrador_titular, ambito estatal, sin municipio;
  - una segunda alta se rechaza (ya hay Titular activo) y no crea nada en GoTrue;
  - correo ya existente se rechaza;
  - si el perfil falla se compensa: se borra la cuenta de GoTrue y no queda perfil.
Uso (desde servicio-procesos/):  DATABASE_URL=postgresql://... python3 pruebas/prueba_primer_titular.py"""
import os
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import psycopg2  # noqa: E402
import crear_primer_titular as t  # noqa: E402

ok = fa = 0


def check(nombre, cond, detalle=""):
    global ok, fa
    ok, fa = (ok + 1, fa) if cond else (ok, fa + 1)
    print(("OK    " if cond else "FALLA ") + nombre + (f"   [{detalle}]" if (detalle and not cond) else ""))


def rechaza(fn, *a, parte=""):
    try:
        fn(*a)
    except t.Rechazo as e:
        return parte.lower() in str(e).lower()
    return False


# ---- sin base
check("correo invalido se rechaza", rechaza(t.validar_entradas, "no-es-correo", "Ana Perez", parte="correo"))
check("nombre corto se rechaza", rechaza(t.validar_entradas, "ana@campeche.gob.mx", "A", parte="nombre"))
check("correo se normaliza a minusculas", t.validar_entradas(" Ana@Campeche.GOB.mx ", " Ana  Perez ")[0] == "ana@campeche.gob.mx")
check("contrasena corta se rechaza", rechaza(t.validar_password, "corta", "corta", "a@b.mx", parte="10"))
check("confirmacion distinta se rechaza", rechaza(t.validar_password, "una-clave-larga-1", "una-clave-larga-2", "a@b.mx", parte="no coincide"))
check("contrasena igual al correo se rechaza", rechaza(t.validar_password, "ana@campeche.gob.mx", "ana@campeche.gob.mx", "ana@campeche.gob.mx", parte="correo"))
check("contrasena con espacios en los extremos se rechaza", rechaza(t.validar_password, " una-clave-larga-1", " una-clave-larga-1", "a@b.mx", parte="espacio"))
t.validar_password("una-clave-larga-1", "una-clave-larga-1", "a@b.mx")
check("contrasena valida pasa", True)

url = os.environ.get("DATABASE_URL")
if not url:
    print("\n(sin DATABASE_URL: se omite la parte con base)")
    print(f"\n==> {ok} correctas, {fa} fallidas")
    sys.exit(1 if fa else 0)


class GoTrueDoble:
    def __init__(self, conn):
        self.conn, self.creados, self.borrados = conn, [], []

    def crear(self, url_, key, correo, password, nombre):
        idu = str(uuid.uuid4())
        with self.conn.cursor() as cur:
            cur.execute("insert into auth.users (id, email) values (%s, %s)", (idu, correo))
        self.conn.commit()
        self.creados.append(idu)
        return idu

    def borrar(self, url_, key, idu):
        with self.conn.cursor() as cur:
            cur.execute("delete from auth.users where id = %s", (idu,))
        self.conn.commit()
        self.borrados.append(idu)


def n(conn, sql, p=()):
    with conn.cursor() as cur:
        cur.execute(sql, p)
        r = cur.fetchone()[0]
    conn.rollback()
    return r


conn = psycopg2.connect(url)
try:
    check("base de prueba sin Titular activo al inicio", n(conn, "select count(*) from core.perfil where rol='administrador_titular' and activo") == 0)
    g = GoTrueDoble(conn)
    idu = t.alta(conn, "primera@campeche.gob.mx", "Primera Persona", "una-clave-larga-1", "http://x", "k", crear=g.crear, borrar=g.borrar)
    with conn.cursor() as cur:
        cur.execute("select rol, ambito, cve_mun, dependencia, activo, nombre from core.perfil where id_usuario = %s", (idu,))
        fila = cur.fetchone()
    conn.rollback()
    check("perfil creado: rol administrador_titular", fila is not None and fila[0] == "administrador_titular", fila)
    check("perfil: ambito estatal, sin municipio ni dependencia, activo", fila is not None and fila[1:5] == ("estatal", None, None, True), fila)
    check("perfil: nombre guardado", fila is not None and fila[5] == "Primera Persona")
    check("hay exactamente 1 Titular activo", n(conn, "select count(*) from core.perfil where rol='administrador_titular' and activo") == 1)
    check("la contrasena no se guarda en core.perfil (no hay columna que la contenga)", n(conn, "select count(*) from information_schema.columns where table_schema='core' and table_name='perfil' and column_name ilike '%%pass%%'") == 0)

    g2 = GoTrueDoble(conn)
    check("segunda alta se rechaza (ya hay Titular)", rechaza(lambda: t.alta(conn, "otra@campeche.gob.mx", "Otra Persona", "una-clave-larga-1", "u", "k", crear=g2.crear, borrar=g2.borrar), parte="ya existe"))
    check("la segunda alta no llamo a GoTrue", g2.creados == [])

    # correo existente: se prueba la precondicion con un perfil desactivado
    with conn.cursor() as cur:
        cur.execute("update core.perfil set activo = false where id_usuario = %s", (idu,))
    conn.commit()
    check("correo ya existente en auth.users se rechaza", rechaza(lambda: t.alta(conn, "primera@campeche.gob.mx", "Primera Persona", "una-clave-larga-1", "u", "k", crear=g2.crear, borrar=g2.borrar), parte="ya existe una cuenta"))
    check("tampoco llamo a GoTrue", g2.creados == [])

    # compensacion: el perfil falla (nombre vacio rompe la restriccion de nombre no vacio o similar) -> se fuerza con un doble
    def perfil_que_falla(c, i, nom):
        raise psycopg2.Error("fallo simulado")
    original = t.crear_perfil
    t.crear_perfil = perfil_que_falla
    try:
        antes = n(conn, "select count(*) from auth.users")
        rechazo = rechaza(lambda: t.alta(conn, "tercera@campeche.gob.mx", "Tercera Persona", "una-clave-larga-1", "u", "k", crear=g2.crear, borrar=g2.borrar), parte="nada quedo a medias")
    finally:
        t.crear_perfil = original
    check("si el perfil falla se avisa que nada quedo a medias", rechazo)
    check("se creo y se retiro la cuenta de GoTrue (misma cuenta)", len(g2.creados) == 1 and g2.borrados == g2.creados)
    check("auth.users quedo igual que antes", n(conn, "select count(*) from auth.users") == antes)
    check("no quedo perfil de la tercera persona", n(conn, "select count(*) from core.perfil where nombre = 'Tercera Persona'") == 0)
finally:
    conn.close()
print(f"\n==> {ok} correctas, {fa} fallidas")
sys.exit(1 if fa else 0)
