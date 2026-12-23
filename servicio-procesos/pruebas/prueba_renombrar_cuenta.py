"""Renombrado de cuentas de desarrollo en seed_dev.py (23-dic-2026): se prueba SIN base ni GoTrue (dobles).
  - Existe la cuenta anterior y no la nueva: se renombra por la Admin API, la cuenta conserva su id y no se crea otra.
  - Idempotente: segunda corrida y base nueva no hacen nada.
  - Si existen las dos cuentas: no se toca ninguna y se cuenta como problema.
  - Si GoTrue falla o deja auth.identities con el correo viejo: se cuenta como problema y NO se corrige por SQL.
Uso (desde servicio-procesos/):  DATABASE_URL=x SERVICE_ROLE_KEY=x python3 pruebas/prueba_renombrar_cuenta.py"""
import io
import os
import sys
from contextlib import redirect_stderr, redirect_stdout

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import httpx  # noqa: E402
import seed_dev as s  # noqa: E402

ok = fa = 0


def check(nombre, cond, detalle=""):
    global ok, fa
    ok, fa = (ok + 1, fa) if cond else (ok, fa + 1)
    print(("OK    " if cond else "FALLA ") + nombre + (f"   [{detalle}]" if (detalle and not cond) else ""))


VIEJO, NUEVO = "sesimadminvip@gmail.com", "sesimadmintitular@gmail.com"


class BD:
    """auth.users e auth.identities como diccionarios; cuenta commits y consultas de escritura."""
    def __init__(self, usuarios=None, identidades=None):
        self.usuarios = dict(usuarios or {})          # correo -> id
        self.identidades = list(identidades or [])    # (id, correo)
        self.commits = 0
        self.escrituras = 0


class Cursor:
    def __init__(self, bd):
        self.bd = bd

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params=()):
        sql = " ".join(sql.split())
        if sql.startswith("select id from auth.users"):
            self._fila = (self.bd.usuarios[params[0]],) if params[0] in self.bd.usuarios else None
        elif "from auth.identities" in sql:
            id_usuario, correo = params
            self._fila = (1,) if any(i == id_usuario and c.lower() == correo.lower() for i, c in self.bd.identidades) else None
        else:
            self.bd.escrituras += 1
            self._fila = None

    def fetchone(self):
        return self._fila


class Conexion:
    def __init__(self, bd):
        self.bd = bd

    def cursor(self):
        return Cursor(self.bd)

    def commit(self):
        self.bd.commits += 1


def gotrue_sano(bd, tambien_identidad=True):
    llamadas = []

    def renombrar(id_usuario, correo_nuevo):
        llamadas.append((id_usuario, correo_nuevo))
        viejo = next(c for c, i in bd.usuarios.items() if i == id_usuario)
        bd.usuarios[correo_nuevo] = bd.usuarios.pop(viejo)
        if tambien_identidad:
            bd.identidades = [(i, correo_nuevo if i == id_usuario else c) for i, c in bd.identidades]
    return renombrar, llamadas


def corre(bd, renombrar):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        n, bloqueados = s.renombrar_cuentas(Conexion(bd), s.RENOMBRES, renombrar)
    corre.bloqueados = bloqueados
    return n, out.getvalue(), err.getvalue()


# 0. La lista oficial de renombres
check("RENOMBRES trae exactamente un par: adminvip -> admintitular", s.RENOMBRES == [(VIEJO, NUEVO)], str(s.RENOMBRES))
check("CUENTAS ya no trae el correo viejo y SI el nuevo",
      VIEJO not in [c["correo"] for c in s.CUENTAS] and NUEVO in [c["correo"] for c in s.CUENTAS])
check("Sigue habiendo un solo Titular en CUENTAS", sum(c["rol"] == "administrador_titular" for c in s.CUENTAS) == 1)

# 1. Cuenta existente con la anterior
bd = BD({VIEJO: "id-123"}, [("id-123", VIEJO)])
ren, llam = gotrue_sano(bd)
n, out, err = corre(bd, ren)
check("Renombra: 0 problemas", n == 0, f"{n} {err}")
check("Llama a la Admin API una sola vez, con el MISMO id y el correo nuevo", llam == [("id-123", NUEVO)], str(llam))
check("La cuenta conserva el id y ya no hay cuenta con el correo viejo", bd.usuarios == {NUEVO: "id-123"}, str(bd.usuarios))
check("auth.identities quedo con el correo nuevo", bd.identidades == [("id-123", NUEVO)], str(bd.identidades))
check("No se escribio nada por SQL (todo lo hizo GoTrue)", bd.escrituras == 0)

# 2. Segunda corrida: idempotente
ren, llam = gotrue_sano(bd)
n, out, err = corre(bd, ren)
check("Segunda corrida: 0 problemas y NO llama a GoTrue", n == 0 and llam == [], f"{n} {llam}")
check("...y no bloquea nada", corre.bloqueados == set())

# 3. Base nueva (ninguna de las dos)
bd = BD()
ren, llam = gotrue_sano(bd)
n, out, err = corre(bd, ren)
check("Base nueva: no hace nada (la crea despues el ciclo normal de CUENTAS)", n == 0 and llam == [] and bd.usuarios == {})

# 4. Existen las dos: no se toca nada
bd = BD({VIEJO: "id-viejo", NUEVO: "id-nuevo"}, [("id-viejo", VIEJO), ("id-nuevo", NUEVO)])
ren, llam = gotrue_sano(bd)
n, out, err = corre(bd, ren)
check("Existen las dos: 1 problema, avisa por stderr y no llama a GoTrue", n == 1 and llam == [] and "ADVERTENCIA" in err, f"{n} {llam} {err}")
check("...y bloquea la creacion del correo nuevo", corre.bloqueados == {NUEVO}, str(corre.bloqueados))
check("...y no cambia ninguna cuenta", bd.usuarios == {VIEJO: "id-viejo", NUEVO: "id-nuevo"})

# 5. GoTrue responde error
bd = BD({VIEJO: "id-123"}, [("id-123", VIEJO)])


def renombrar_con_error(id_usuario, correo):
    peticion = httpx.Request("PUT", "http://auth/admin/users/x")
    raise httpx.HTTPStatusError("422", request=peticion, response=httpx.Response(422, text="email_exists", request=peticion))


n, out, err = corre(bd, renombrar_con_error)
check("GoTrue 422: 1 problema, mensaje con el detalle, la cuenta sigue como estaba",
      n == 1 and "email_exists" in err and bd.usuarios == {VIEJO: "id-123"}, f"{n} {err}")
check("...y bloquea crear el correo nuevo (no queda un segundo Titular)", corre.bloqueados == {NUEVO}, str(corre.bloqueados))

# 5b. GoTrue caido (error de transporte, no de estado HTTP)
bd = BD({VIEJO: "id-123"}, [("id-123", VIEJO)])


def renombrar_sin_red(id_usuario, correo):
    raise httpx.ConnectError("Connection refused")


n, out, err = corre(bd, renombrar_sin_red)
check("GoTrue caido: 1 problema, sin traza, y bloquea el correo nuevo", n == 1 and "ERROR renombrando" in err and corre.bloqueados == {NUEVO}, f"{n} {err}")

# 6. GoTrue cambia users pero deja identities con el correo viejo
bd = BD({VIEJO: "id-123"}, [("id-123", VIEJO)])
ren, llam = gotrue_sano(bd, tambien_identidad=False)
n, out, err = corre(bd, ren)
check("Identidad desfasada: 1 problema, avisa y NO la corrige por SQL", n == 1 and "auth.identities" in err and bd.escrituras == 0, f"{n} {err}")
check("...y no bloquea el correo nuevo (ya existe, no se va a crear otro)", corre.bloqueados == set(), str(corre.bloqueados))

# 7. Cuenta sin identidad de correo (no hay nada que desfasar)
bd = BD({VIEJO: "id-123"}, [])
ren, llam = gotrue_sano(bd)
n, out, err = corre(bd, ren)
check("Sin fila en auth.identities: renombra y no lo cuenta como problema", n == 0 and bd.usuarios == {NUEVO: "id-123"}, f"{n} {err}")

print(f"\n{ok} pasan, {fa} fallan")
sys.exit(0 if fa == 0 else 1)
