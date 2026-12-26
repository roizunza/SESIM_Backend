"""
Alta controlada de las SEIS cuentas temporales de arranque en INFOCAM (26-dic-2026), sin SMTP y SIN seed_dev.py. TEMPORAL: se usa una sola vez
y las cuentas se dan de baja cuando INFOCAM entregue los correos institucionales definitivos (ver docs/despliegue-infocam.md, seccion 5.A).

Cuentas (decision de Rocio, 26-dic-2026): 1 Administrador Titular, 1 Administrador, 2 Auditores, 2 Capturistas. Los correos son los de las cuentas
de desarrollo actuales; si cambian, se editan en CUENTAS (el codigo no genera ni inventa correos). Los NOMBRES son marcadores («... temporal»):
no hay lista real de personas todavia.

Contrasenas: se pide una CLAVE BASE por teclado (sin eco, dos veces, minimo 10 caracteres) y cada cuenta recibe  <clave_base><N>  con N = 1, 2, 3...
(el numero de su fila en la tabla final). La unica diferencia entre las contrasenas es ese numero. La clave base NO se imprime, no se guarda en disco,
no va en argumentos, variables de entorno ni en el repositorio; la tabla final muestra correo + rol + numero, nunca la contrasena.
Consecuencia a tener presente: quien conozca UNA de las seis contrasenas puede deducir las otras cinco; por eso son temporales.

Todo o nada: primero se crean las seis cuentas en GoTrue; si alguna falla se retiran las ya creadas; despues se insertan los seis perfiles en UNA sola
transaccion (si falla, no queda ninguno y se retiran las seis cuentas de GoTrue). Se niega si ya existe un Administrador Titular activo o si alguno de
los seis correos ya existe (no toca nada existente).

Uso (en el servidor, con el ambiente arriba; ver scripts/crear-cuentas-temporales.sh):
    bash scripts/crear-cuentas-temporales.sh
"""
import getpass
import os
import sys

import psycopg2

from crear_primer_titular import Rechazo, borrar_en_gotrue, crear_en_gotrue

MIN_BASE = 10  # la contrasena final (base + numero) tiene al menos 11 caracteres

# (numero, correo, nombre marcador, rol). El numero es el que se agrega a la clave base.
CUENTAS = [
    (1, "sesimadmintitular@gmail.com", "Administrador titular temporal", "administrador_titular"),
    (2, "sesimadmin@gmail.com", "Administrador temporal", "administrador"),
    (3, "sesimauditor1@gmail.com", "Auditor temporal 1", "auditor"),
    (4, "sesimauditor2@gmail.com", "Auditor temporal 2", "auditor"),
    (5, "sesimcapturista1@gmail.com", "Capturista temporal 1", "capturista"),
    (6, "sesimcapturista2@gmail.com", "Capturista temporal 2", "capturista"),
]


def validar_base(base: str, confirmacion: str, cuentas=CUENTAS) -> None:
    if base != confirmacion:
        raise Rechazo("Las dos claves base no coinciden.")
    if len(base) < MIN_BASE:
        raise Rechazo(f"La clave base debe tener al menos {MIN_BASE} caracteres (cada contrasena final lleva ademas el numero de cuenta).")
    if base.strip() != base:
        raise Rechazo("La clave base no debe empezar ni terminar con espacios.")
    for _, correo, _, _ in cuentas:
        if base.lower() in (correo, correo.split("@")[0]):
            raise Rechazo("La clave base no puede ser un correo ni su parte local.")


def contrasena(base: str, numero: int) -> str:
    return f"{base}{numero}"


def comprobar_precondiciones(conn, cuentas=CUENTAS) -> None:
    with conn.cursor() as cur:
        cur.execute("select count(*) from core.perfil where rol = 'administrador_titular' and activo")
        n_titulares = cur.fetchone()[0]
        cur.execute("select lower(email) from auth.users where lower(email) = any(%s)", ([c[1] for c in cuentas],))
        existentes = sorted(r[0] for r in cur.fetchall())
    conn.rollback()
    if n_titulares > 0:
        raise Rechazo(
            f"Ya existe {n_titulares} Administrador(es) Titular activo(s): esto es solo para el ARRANQUE de un ambiente sin Titular. "
            "No se creo nada. Las personas nuevas se dan de alta con invitaciones desde la plataforma."
        )
    if existentes:
        raise Rechazo("Ya existen cuentas con estos correos: " + ", ".join(existentes) + ". No se creo ni se toco nada.")


def alta(conn, base: str, gotrue_url: str, service_key: str, cuentas=CUENTAS, crear=crear_en_gotrue, borrar=borrar_en_gotrue):
    """Crea las cuentas (todo o nada). Devuelve la lista [(numero, correo, rol, id_usuario)]."""
    comprobar_precondiciones(conn, cuentas)
    creados = []  # (numero, correo, nombre, rol, id)
    try:
        for numero, correo, nombre, rol in cuentas:
            id_usuario = crear(gotrue_url, service_key, correo, contrasena(base, numero), nombre)
            creados.append((numero, correo, nombre, rol, id_usuario))
    except Exception as exc:
        for c in creados:
            borrar(gotrue_url, service_key, c[4])
        if isinstance(exc, Rechazo):
            raise Rechazo(f"{exc} Se retiraron las {len(creados)} cuentas ya creadas; no quedo nada a medias.") from exc
        raise Rechazo(f"Fallo al crear la cuenta {len(creados) + 1} de {len(cuentas)} ({type(exc).__name__}); se retiraron las {len(creados)} ya creadas.") from exc
    try:
        with conn.cursor() as cur:
            for _, _, nombre, rol, id_usuario in creados:
                cur.execute(
                    "insert into core.perfil (id_usuario, nombre, rol, ambito, cve_mun, dependencia) values (%s, %s, %s, 'estatal', null, null)",
                    (id_usuario, nombre, rol),
                )
        conn.commit()
    except Exception as exc:
        conn.rollback()
        for c in creados:
            borrar(gotrue_url, service_key, c[4])
        raise Rechazo(f"No se pudieron crear los perfiles ({type(exc).__name__}); se retiraron las {len(creados)} cuentas de GoTrue. Nada quedo a medias.") from exc
    return [(n, correo, rol, i) for n, correo, _, rol, i in creados]


def tabla(resultado) -> str:
    filas = ["  N | correo                          | rol", "  --+---------------------------------+----------------------"]
    for n, correo, rol, _ in resultado:
        filas.append(f"  {n} | {correo:<31} | {rol}")
    return "\n".join(filas)


def main() -> int:
    try:
        print(f"Alta de las {len(CUENTAS)} cuentas TEMPORALES de arranque\n  ambiente: {os.environ.get('APP_ENV', 'desarrollo')}")
        base = getpass.getpass("Clave base (minimo 10 caracteres, no se muestra): ")
        confirmacion = getpass.getpass("Repite la clave base: ")
        validar_base(base, confirmacion)
        with psycopg2.connect(os.environ["DATABASE_URL"]) as conn:
            resultado = alta(conn, base, os.environ.get("GOTRUE_INTERNAL_URL", "http://auth:9999"), os.environ["SERVICE_ROLE_KEY"])
    except Rechazo as exc:
        print(f"ABORTADO: {exc}", file=sys.stderr)
        return 1
    except (EOFError, KeyboardInterrupt):
        print("ABORTADO: cancelado; no se creo nada.", file=sys.stderr)
        return 1
    print(f"\n==> listo: {len(resultado)} cuentas creadas.\n")
    print(tabla(resultado))
    print("\nContrasena de cada cuenta = la clave base que escribiste + el numero N de su fila (sin espacio).")
    print("La clave base no se guardo en ningun lado. Son cuentas TEMPORALES: dalas de baja cuando INFOCAM entregue los correos oficiales")
    print("(docs/despliegue-infocam.md, seccion 5.A).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
