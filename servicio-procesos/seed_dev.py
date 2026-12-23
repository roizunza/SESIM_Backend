"""
Semilla del Ciclo 1 -- SOLO DESARROLLO. Nunca correr esto contra un ambiente
que vaya a produccion.

Por que esto es un script, y no un archivo .sql como antes (version
pre-Supabase): las cuentas ahora viven en auth.users, que administra GoTrue.
Insertar ahi a mano por SQL directo es fragil (el esquema exacto de
auth.users/auth.identities varia entre versiones de GoTrue, y no se pudo
verificar contra una corrida real en este entorno -- ver
docs/decisiones-pendientes.md). Pasar por la Admin API de GoTrue, en cambio,
es estable independientemente de la version.

Esto NO es un endpoint HTTP: es un script que se corre a mano, con el
service_role, precisamente para resolver el problema del "huevo y la
gallina" -- crear las primeras cuentas cuando todavia no existe ningun
administrador_titular que pueda emitir invitaciones (el alta directa por
HTTP, /admin/alta-usuario, se elimino en el Bloque 1: hoy las personas
nuevas entran por invitacion).

Tambien renombra cuentas de desarrollo que ya existen en la base (ver
RENOMBRES): lo hace por la Admin API de GoTrue, de modo que la cuenta
conserva su id, su perfil y su bitacora y no se crea un segundo Titular.

Uso (con el entorno ya arriba -- ver README.md):

    docker compose ... exec -T servicio-procesos python seed_dev.py
"""

import os
import sys

import httpx
import psycopg2

DATABASE_URL = os.environ["DATABASE_URL"]
SERVICE_ROLE_KEY = os.environ["SERVICE_ROLE_KEY"]
GOTRUE_INTERNAL_URL = os.environ.get("GOTRUE_INTERNAL_URL", "http://auth:9999")

# Contrasena de las seis, SOLO para este entorno de desarrollo. Cambiar en
# cuanto haya credenciales reales; nunca reusar en produccion.
PASSWORD_DEV = "SesimDev2026!"

# Convencion de correo confirmada por Ismael (reemplaza la propuesta
# original con sufijos "+algo@gmail.com" -- ver docs/decisiones-pendientes.md).
# Nombres: son marcadores de prueba, no hay lista real de personas todavia.
# Dependencia: pendiente (no existe aun el catalogo real de areas), se deja
# en None a proposito.
CUENTAS = [
    {
        "correo": "sesimcapturista1@gmail.com",
        "nombre": "Capturista de prueba 1",
        "rol": "capturista",
    },
    {
        "correo": "sesimcapturista2@gmail.com",
        "nombre": "Capturista de prueba 2",
        "rol": "capturista",
    },
    {
        "correo": "sesimadmin@gmail.com",
        "nombre": "Administrador de prueba",
        "rol": "administrador",
    },
    {
        "correo": "sesimadmintitular@gmail.com",
        "nombre": "Administrador titular de prueba",
        "rol": "administrador_titular",
    },
    {
        "correo": "sesimauditor1@gmail.com",
        "nombre": "Auditor de prueba 1",
        "rol": "auditor",
    },
    {
        "correo": "sesimauditor2@gmail.com",
        "nombre": "Auditor de prueba 2",
        "rol": "auditor",
    },
]

# Renombres de cuentas de desarrollo: (correo anterior, correo nuevo). Se aplican
# ANTES de crear las cuentas de CUENTAS y solo si existe la anterior y no la nueva
# (si existen las dos, no se toca ninguna y se avisa: lo decide una persona).
# Es idempotente: en una base ya renombrada o en una base nueva no hace nada.
# 23-dic-2026, decision de Rocio: el Titular de prueba pasa a llamarse "admintitular".
RENOMBRES = [
    ("sesimadminvip@gmail.com", "sesimadmintitular@gmail.com"),
]


def _usuario_existente(cur, correo: str):
    cur.execute("select id from auth.users where email = %s", (correo,))
    fila = cur.fetchone()
    return fila[0] if fila else None


def _crear_en_auth_users(correo: str) -> str:
    respuesta = httpx.post(
        f"{GOTRUE_INTERNAL_URL}/admin/users",
        headers={
            "Authorization": f"Bearer {SERVICE_ROLE_KEY}",
            "apikey": SERVICE_ROLE_KEY,
        },
        json={
            "email": correo,
            "password": PASSWORD_DEV,
            "email_confirm": True,
        },
        timeout=10,
    )
    respuesta.raise_for_status()
    return respuesta.json()["id"]


def _renombrar_en_gotrue(id_usuario: str, correo_nuevo: str) -> None:
    """PUT /admin/users/<id>: cambia el correo de la MISMA cuenta (mismo id). No toca la contrasena."""
    respuesta = httpx.put(
        f"{GOTRUE_INTERNAL_URL}/admin/users/{id_usuario}",
        headers={
            "Authorization": f"Bearer {SERVICE_ROLE_KEY}",
            "apikey": SERVICE_ROLE_KEY,
        },
        json={"email": correo_nuevo, "email_confirm": True},
        timeout=10,
    )
    respuesta.raise_for_status()


def _identidad_conserva_correo(cur, id_usuario: str, correo: str) -> bool:
    cur.execute(
        "select 1 from auth.identities where user_id = %s and provider = 'email' "
        "and lower(identity_data->>'email') = lower(%s)",
        (id_usuario, correo),
    )
    return cur.fetchone() is not None


def renombrar_cuentas(conn, renombres, renombrar=_renombrar_en_gotrue):
    """Aplica los renombres. Devuelve (problemas, bloqueados):
      problemas  = cuantos NO pudieron aplicarse o quedaron a medias (0 = todo bien);
      bloqueados = correos NUEVOS que la semilla NO debe crear despues: si el renombre fallo, crear el correo nuevo
                   dejaria dos cuentas Titular (la anterior sigue viva)."""
    problemas = 0
    bloqueados = set()
    for viejo, nuevo in renombres:
        with conn.cursor() as cur:
            id_viejo = _usuario_existente(cur, viejo)
            id_nuevo = _usuario_existente(cur, nuevo)
        conn.commit()
        if id_viejo is None:
            print(f"==> renombre: nada que hacer, no existe {viejo}")
            continue
        if id_nuevo is not None:
            print(
                f"    ADVERTENCIA: existen {viejo} y {nuevo}; no se toca ninguna. "
                "Decide a mano cual se conserva (no se crea ni se borra nada).",
                file=sys.stderr,
            )
            problemas += 1
            bloqueados.add(nuevo)
            continue
        print(f"==> renombrando {viejo} -> {nuevo} (id {id_viejo})")
        try:
            renombrar(id_viejo, nuevo)
        except httpx.HTTPError as exc:
            detalle = getattr(getattr(exc, "response", None), "text", "") or str(exc)
            print(f"    ERROR renombrando {viejo}: {detalle}", file=sys.stderr)
            problemas += 1
            bloqueados.add(nuevo)
            continue
        with conn.cursor() as cur:
            id_ahora = _usuario_existente(cur, nuevo)
            identidad_vieja = _identidad_conserva_correo(cur, id_viejo, viejo)
            identidad_nueva = _identidad_conserva_correo(cur, id_viejo, nuevo)
        conn.commit()
        if id_ahora != id_viejo:
            print(f"    ERROR: despues del PUT, {nuevo} no apunta al id {id_viejo} (apunta a {id_ahora}). Revisar.", file=sys.stderr)
            problemas += 1
        elif identidad_vieja:
            print(
                f"    ERROR: GoTrue cambio el correo de auth.users pero auth.identities aun trae {viejo}. "
                "No se corrige por SQL; pega esta salida para decidir.",
                file=sys.stderr,
            )
            problemas += 1
        else:
            print(f"    listo: mismo id, auth.identities {'actualizada' if identidad_nueva else 'sin identidad de correo que actualizar'}")
    return problemas, bloqueados


def main():
    # Candado de ambiente (Ciclo 2): las cuentas de prueba tienen contrasena
    # conocida; jamas deben existir en produccion.
    if os.environ.get("APP_ENV", "desarrollo") == "produccion":
        print("ABORTADO: APP_ENV=produccion. La semilla de desarrollo no corre en produccion.", file=sys.stderr)
        sys.exit(1)
    with psycopg2.connect(DATABASE_URL) as conn:
        problemas, bloqueados = renombrar_cuentas(conn, RENOMBRES)
        for cuenta in CUENTAS:
            if cuenta["correo"] in bloqueados:
                print(f"==> se omite {cuenta['correo']}: su renombre fallo y crearla dejaria dos cuentas", file=sys.stderr)
                continue
            with conn.cursor() as cur:
                id_usuario = _usuario_existente(cur, cuenta["correo"])

            if id_usuario is None:
                print(f"==> creando en auth.users: {cuenta['correo']}")
                try:
                    id_usuario = _crear_en_auth_users(cuenta["correo"])
                except httpx.HTTPStatusError as exc:
                    print(
                        f"    ERROR creando {cuenta['correo']}: "
                        f"{exc.response.status_code} {exc.response.text}",
                        file=sys.stderr,
                    )
                    continue
            else:
                print(f"==> ya existia en auth.users: {cuenta['correo']}")

            with conn.cursor() as cur:
                cur.execute(
                    """
                    insert into core.perfil (id_usuario, nombre, rol, ambito, cve_mun, dependencia)
                    values (%s, %s, %s, 'estatal', null, null)
                    on conflict (id_usuario) do nothing
                    """,
                    (id_usuario, cuenta["nombre"], cuenta["rol"]),
                )
            conn.commit()

    if problemas:
        print(f"==> semilla aplicada, pero {problemas} renombre(s) con problema (ver arriba)", file=sys.stderr)
        sys.exit(1)
    print("==> semilla aplicada")


if __name__ == "__main__":
    main()
