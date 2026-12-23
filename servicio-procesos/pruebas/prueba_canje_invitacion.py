"""Bloque 1 (B1 y H4): pruebas del servicio de procesos SIN base ni GoTrue (se sustituyen por dobles).
  - El alta directa POST /admin/alta-usuario ya no existe (404/405) y el codigo muerto se fue de main.py.
  - El canje IGNORA ambito, cve_mun y dependencia que mande el cliente: el perfil nace estatal / NULL / NULL.
  - Contrasena de menos de 10 caracteres: 422, sin tocar GoTrue ni la base.
Uso (desde servicio-procesos/):  DATABASE_URL=x JWT_SECRET=x SERVICE_ROLE_KEY=x python3 pruebas/prueba_canje_invitacion.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from fastapi.testclient import TestClient  # noqa: E402
import main as m  # noqa: E402

ok = fa = 0


def check(nombre, cond, detalle=""):
    global ok, fa
    ok, fa = (ok + 1, fa) if cond else (ok, fa + 1)
    print(("OK    " if cond else "FALLA ") + nombre + (f"   [{detalle}]" if (detalle and not cond) else ""))


class Cursor:
    """Cursor falso: registra cada consulta y responde la de 'invitacion vigente'."""
    def __init__(self, bd):
        self.bd = bd

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params=()):
        self.bd.consultas.append((" ".join(sql.split()), params))
        if self.bd.falla_consumo and "fn_consumir_invitacion" in sql:
            raise RuntimeError("falla simulada de la base")
        self._fila = (("id-inv", "auditor", "persona@campeche.gob.mx") if "fn_invitacion_vigente" in sql and self.bd.vigente else None)

    def fetchone(self):
        return self._fila


class Conexion:
    def __init__(self, bd):
        self.bd = bd

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def cursor(self):
        return Cursor(self.bd)

    def commit(self):
        self.bd.commits += 1


class BD:
    def __init__(self, vigente=True, falla_consumo=False):
        self.vigente, self.falla_consumo, self.consultas, self.commits = vigente, falla_consumo, [], 0
        self.creadas, self.borradas = [], []


def instalar(bd):
    def conectar():
        return Conexion(bd)

    def crear(correo, password, nombre):
        bd.creadas.append((correo, password, nombre))
        return "00000000-0000-0000-0000-0000000000ff"

    m._conectar_db, m._crear_en_auth_users = conectar, crear
    m._borrar_en_auth_users = lambda uid: bd.borradas.append(uid)


cli = TestClient(m.app)
BUENA = "UnaClaveLarga2026"

# --- B1: el alta directa ya no existe -------------------------------------------------------------------------------------
rutas = {r.path for r in m.app.routes}
check("B1.1 no hay ruta /admin/alta-usuario", "/admin/alta-usuario" not in rutas)
r = cli.post("/admin/alta-usuario", json={"correo": "x@y.mx", "password": BUENA, "nombre": "X", "rol": "auditor"})
check("B1.2 POST /admin/alta-usuario responde 404 o 405", r.status_code in (404, 405), str(r.status_code))
for nombre in ("AltaUsuarioIn", "_exigir_administrador_titular", "ROLES_VALIDOS", "alta_usuario", "JWT_SECRET"):
    check(f"B1.3 main.py ya no define {nombre}", not hasattr(m, nombre))

# --- H4: el cliente no decide ambito, municipio ni dependencia ---------------------------------------------------------------
bd = BD(); instalar(bd)
r = cli.post("/invitacion/canjear", json={"token": "tok", "password": BUENA, "nombre": "Persona",
                                           "ambito": "municipal", "cve_mun": "004", "dependencia": "Dependencia inventada"})
check("H4.1 canje con ambito/municipio/dependencia del cliente: 201", r.status_code == 201, f"{r.status_code} {r.text}")
consumo = [c for c in bd.consultas if "fn_consumir_invitacion" in c[0]]
check("H4.2 se llama una vez a core.fn_consumir_invitacion", len(consumo) == 1 and bd.commits == 1)
check("H4.3 la base recibe estatal / NULL / NULL, no lo que mando el cliente",
      consumo and consumo[0][1][3:] == ("estatal", None, None), str(consumo[0][1] if consumo else None))
check("H4.4 el correo sale de la invitacion, no del cliente", bd.creadas and bd.creadas[0][0] == "persona@campeche.gob.mx")

bd = BD(); instalar(bd)
r = cli.post("/invitacion/canjear", json={"token": "tok", "password": BUENA, "nombre": "Persona"})
consumo = [c for c in bd.consultas if "fn_consumir_invitacion" in c[0]]
check("H4.5 canje sin esos campos: igual estatal / NULL / NULL", r.status_code == 201 and consumo[0][1][3:] == ("estatal", None, None))

bd = BD(); instalar(bd)
r = cli.post("/invitacion/canjear", json={"token": "tok", "password": BUENA, "nombre": "Persona", "ambito": "municipal"})
check("H4.6 ambito=municipal sin municipio YA NO da 422: se ignora", r.status_code == 201, str(r.status_code))

# --- Reglas que se conservan ---------------------------------------------------------------------------------------------------
bd = BD(); instalar(bd)
r = cli.post("/invitacion/canjear", json={"token": "tok", "password": "corta1234", "nombre": "Persona"})
check("R1 contrasena de 9 caracteres: 422 y no se toca GoTrue ni la base", r.status_code == 422 and not bd.creadas and not bd.consultas, str(r.status_code))
bd = BD(); instalar(bd)
r = cli.post("/invitacion/canjear", json={"token": "tok", "password": "0123456789", "nombre": "Persona"})
check("R2 contrasena de 10 caracteres exactos: pasa", r.status_code == 201, str(r.status_code))
bd = BD(vigente=False); instalar(bd)
r = cli.post("/invitacion/canjear", json={"token": "vencido", "password": BUENA, "nombre": "Persona"})
check("R3 invitacion no vigente: 404 y no se crea cuenta", r.status_code == 404 and not bd.creadas)
bd = BD(falla_consumo=True); instalar(bd)
r = cli.post("/invitacion/canjear", json={"token": "tok", "password": BUENA, "nombre": "Persona"})
check("R4 si falla el consumo, 409 y se retira la cuenta creada en GoTrue", r.status_code == 409 and bd.borradas == ["00000000-0000-0000-0000-0000000000ff"], str(r.status_code))
bd = BD(); instalar(bd)
r = cli.get("/invitacion/tok")
check("R5 GET /invitacion/{token} vigente devuelve correo y rol", r.status_code == 200 and r.json() == {"correo": "persona@campeche.gob.mx", "rol": "auditor"})
bd = BD(vigente=False); instalar(bd)
check("R6 GET /invitacion/{token} no vigente: 404", cli.get("/invitacion/x").status_code == 404)
check("R7 /health responde", cli.get("/health").status_code == 200)

print(f"\nRESULTADO: {ok} OK, {fa} FALLA")
sys.exit(1 if fa else 0)
