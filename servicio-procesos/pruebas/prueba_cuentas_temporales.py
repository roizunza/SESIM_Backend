"""Alta de las 6 cuentas temporales (crear_cuentas_temporales.py), 26-dic-2026. Base Postgres REAL con el esquema de SESIM + GoTrue DOBLE (sin red).
Sin DATABASE_URL solo corre la parte de validaciones.
  - 1 Titular, 1 Administrador, 2 Auditores, 2 Capturistas; contrasena de cada una = clave base + su numero (solo cambia el numero);
  - la clave base no aparece en la tabla final ni en lo que se imprime;
  - se niega si ya hay Titular o si un correo ya existe; todo o nada si falla GoTrue o la insercion de perfiles.
Uso (desde servicio-procesos/):  DATABASE_URL=postgresql://... python3 -I pruebas/prueba_cuentas_temporales.py"""
import contextlib
import io
import os
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import psycopg2  # noqa: E402
import crear_cuentas_temporales as t  # noqa: E402

ok = fa = 0
BASE = "Clave-Base-De-Prueba"  # inventada para la prueba, no es ninguna contrasena real


def check(nombre, cond, detalle=""):
    global ok, fa
    ok, fa = (ok + 1, fa) if cond else (ok, fa + 1)
    print(("OK    " if cond else "FALLA ") + nombre + (f"   [{detalle}]" if (detalle and not cond) else ""))


def rechaza(fn, parte=""):
    try:
        fn()
    except t.Rechazo as e:
        return parte.lower() in str(e).lower()
    return False


# ---- validaciones (sin base)
check("clave base distinta en la confirmacion se rechaza", rechaza(lambda: t.validar_base(BASE, BASE + "x"), "no coinciden"))
check("clave base corta (9) se rechaza", rechaza(lambda: t.validar_base("123456789", "123456789"), "10"))
check("clave base de exactamente 10 pasa", t.validar_base("1234567890", "1234567890") is None)
check("clave base con espacios en los extremos se rechaza", rechaza(lambda: t.validar_base(" " + BASE, " " + BASE), "espacios"))
check("clave base igual a la parte local de un correo se rechaza", rechaza(lambda: t.validar_base("sesimadmintitular", "sesimadmintitular"), "correo"))
check("la contrasena final es base + numero", t.contrasena(BASE, 3) == BASE + "3")
roles = [c[3] for c in t.CUENTAS]
check("las 6 cuentas: 1 titular, 1 administrador, 2 auditores, 2 capturistas",
      len(roles) == 6 and roles.count("administrador_titular") == 1 and roles.count("administrador") == 1 and roles.count("auditor") == 2 and roles.count("capturista") == 2)
check("numeros consecutivos 1..6 sin repetir", [c[0] for c in t.CUENTAS] == [1, 2, 3, 4, 5, 6])
check("correos distintos", len({c[1] for c in t.CUENTAS}) == 6)

url = os.environ.get("DATABASE_URL")
if not url:
    print(f"\n==> {ok} correctas, {fa} fallidas (sin base)")
    sys.exit(1 if fa else 0)


class GoTrueDoble:
    def __init__(self, conn, falla_en=None, id_repetido=False):
        self.conn, self.vistas, self.borrados, self.falla_en, self.id_repetido, self._fijo = conn, [], [], falla_en, id_repetido, str(uuid.uuid4())

    def crear(self, url_, key, correo, password, nombre):
        if self.falla_en is not None and len(self.vistas) == self.falla_en:
            raise t.Rechazo("GoTrue rechazo el alta (simulado).")
        idu = self._fijo if (self.id_repetido and len(self.vistas) >= 1) else str(uuid.uuid4())
        self.vistas.append((correo, password, idu))
        with self.conn.cursor() as cur:
            cur.execute("insert into auth.users (id, email) values (%s, %s) on conflict (id) do nothing", (idu, correo))
        self.conn.commit()
        return idu

    def borrar(self, url_, key, idu):
        with self.conn.cursor() as cur:
            cur.execute("delete from auth.users where id = %s", (idu,))
        self.conn.commit()
        self.borrados.append(idu)


def n(conn, sql):
    with conn.cursor() as cur:
        cur.execute(sql)
        r = cur.fetchone()[0]
    conn.rollback()
    return r


def limpiar(conn):
    with conn.cursor() as cur:
        cur.execute("delete from core.perfil")
        cur.execute("delete from auth.users")
    conn.commit()


conn = psycopg2.connect(url)
try:
    limpiar(conn)
    g = GoTrueDoble(conn)
    res = t.alta(conn, BASE, "http://x", "k", crear=g.crear, borrar=g.borrar)
    check("se crean 6 cuentas", len(res) == 6 and n(conn, "select count(*) from core.perfil") == 6)
    check("roles en la base: 1/1/2/2", n(conn, "select count(*) from core.perfil where rol='administrador_titular'") == 1
          and n(conn, "select count(*) from core.perfil where rol='administrador'") == 1
          and n(conn, "select count(*) from core.perfil where rol='auditor'") == 2
          and n(conn, "select count(*) from core.perfil where rol='capturista'") == 2)
    check("todas estatales, sin municipio ni dependencia, activas", n(conn, "select count(*) from core.perfil where ambito='estatal' and cve_mun is null and dependencia is null and activo") == 6)
    pw = {c: p for c, p, _ in g.vistas}
    check("cada contrasena enviada a GoTrue es la clave base + su numero", all(pw[c[1]] == BASE + str(c[0]) for c in t.CUENTAS))
    check("la unica diferencia entre contrasenas es el numero final", {p[len(BASE):] for p in pw.values()} == {"1", "2", "3", "4", "5", "6"} and all(p.startswith(BASE) for p in pw.values()))
    salida = t.tabla(res)
    check("la tabla trae correo, rol y numero", all(c[1] in salida and c[3] in salida for c in t.CUENTAS))
    check("la tabla NO trae la clave base", BASE not in salida and BASE.lower() not in salida.lower())

    g2 = GoTrueDoble(conn)
    check("segunda corrida se rechaza (ya hay Titular)", rechaza(lambda: t.alta(conn, BASE, "u", "k", crear=g2.crear, borrar=g2.borrar), "ya existe"))
    check("la segunda corrida no llamo a GoTrue", g2.vistas == [])

    # correo existente con Titular dado de baja: ni crea ni toca
    with conn.cursor() as cur:
        cur.execute("update core.perfil set activo = false where rol = 'administrador_titular'")
    conn.commit()
    check("si un correo ya existe se rechaza y se nombra", rechaza(lambda: t.alta(conn, BASE, "u", "k", crear=g2.crear, borrar=g2.borrar), "sesimadmin@gmail.com"))
    check("tampoco llamo a GoTrue", g2.vistas == [])
    limpiar(conn)

    # falla de GoTrue en la cuenta 4: se retiran las 3 creadas
    g3 = GoTrueDoble(conn, falla_en=3)
    check("falla de GoTrue a la mitad: se rechaza", rechaza(lambda: t.alta(conn, BASE, "u", "k", crear=g3.crear, borrar=g3.borrar), "no quedo nada a medias"))
    check("se retiraron las 3 cuentas ya creadas", len(g3.vistas) == 3 and sorted(g3.borrados) == sorted(v[2] for v in g3.vistas))
    check("sin perfiles ni usuarios", n(conn, "select count(*) from core.perfil") == 0 and n(conn, "select count(*) from auth.users") == 0)

    # falla al insertar perfiles (dos cuentas con el mismo id -> viola la unicidad): se deshace la transaccion y se retiran las 6
    g4 = GoTrueDoble(conn, id_repetido=True)
    check("falla en perfiles: se rechaza", rechaza(lambda: t.alta(conn, BASE, "u", "k", crear=g4.crear, borrar=g4.borrar), "nada quedo a medias"))
    check("no quedo ningun perfil (transaccion unica)", n(conn, "select count(*) from core.perfil") == 0)
    check("se retiraron las 6 cuentas de GoTrue", len(g4.borrados) == 6 and n(conn, "select count(*) from auth.users") == 0)

    # main(): la clave base no se imprime en ninguna salida
    vistos = []
    original_getpass, original_alta = t.getpass.getpass, t.alta
    t.getpass.getpass = lambda prompt="": BASE
    os.environ.setdefault("SERVICE_ROLE_KEY", "x")
    g5 = GoTrueDoble(conn)
    t.alta = lambda c, b, u, k: original_alta(c, b, u, k, crear=g5.crear, borrar=g5.borrar)
    os.environ["DATABASE_URL"] = url
    so, se = io.StringIO(), io.StringIO()
    try:
        with contextlib.redirect_stdout(so), contextlib.redirect_stderr(se):
            codigo = t.main()
    finally:
        t.getpass.getpass, t.alta = original_getpass, original_alta
    check("main() termina bien (codigo 0) y crea 6 perfiles", codigo == 0 and n(conn, "select count(*) from core.perfil") == 6)
    check("main(): la clave base no aparece en stdout ni stderr", BASE not in so.getvalue() + se.getvalue())
    check("main(): imprime la tabla con los 6 correos", all(c[1] in so.getvalue() for c in t.CUENTAS))
finally:
    try:
        limpiar(conn)
    finally:
        conn.close()
print(f"\n==> {ok} correctas, {fa} fallidas")
sys.exit(1 if fa else 0)
