"""
Alta de la PRIMERA cuenta de Administrador Titular -- SOLO para un ambiente recien instalado (produccion incluida).

Por que existe: las cuentas se crean unicamente por invitacion (Bloque 1) y la invitacion la emite un Administrador
Titular. En un servidor nuevo todavia no hay ninguno (el "huevo y la gallina"). seed_dev.py lo resolvia en desarrollo
con cuentas de prueba y contrasena conocida, y por eso se NIEGA a correr con APP_ENV=produccion. Este script es la via
de produccion: crea UNA cuenta real, con la contrasena que escribe quien lo corre, sin correo (no depende del SMTP)
y sin dejar nada de prueba.

Seguridad:
  - La contrasena se pide por teclado (getpass, sin eco) y se repite para confirmarla. NUNCA va en argumentos, variables
    de entorno ni archivos, y nunca se imprime ni se escribe en ningun registro.
  - Se niega a correr si YA existe un Administrador Titular activo: de ahi en adelante las personas nuevas entran por
    invitacion desde la plataforma (esta via no sirve para agregar mas Titulares).
  - Se niega a correr si el correo ya existe en auth.users.
  - Crea la cuenta por la Admin API de GoTrue (misma via que el canje de invitaciones) y luego el perfil; si el perfil
    falla, retira la cuenta de GoTrue (no queda una cuenta sin perfil).
  - Imprime solo el id de la cuenta creada, su correo y su rol.

Uso (con el entorno arriba; lo envuelve scripts/crear-primer-titular.sh):

    docker compose ... exec servicio-procesos python crear_primer_titular.py --correo persona@dominio.gob.mx --nombre "Nombre Apellido"
"""

import argparse
import getpass
import os
import re
import sys

import httpx
import psycopg2

MIN_PASSWORD = 10  # igual que GOTRUE_PASSWORD_MIN_LENGTH, el front y main.py
CORREO_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")  # misma regla que api.fn_emitir_invitacion
ROL = "administrador_titular"


class Rechazo(Exception):
    """Una condicion que impide el alta (mensaje claro para quien corre el script)."""


def validar_entradas(correo: str, nombre: str) -> tuple[str, str]:
    correo = (correo or "").strip().lower()
    nombre = " ".join((nombre or "").split())
    if not CORREO_RE.match(correo):
        raise Rechazo(f"El correo '{correo}' no es valido.")
    if len(nombre) < 3:
        raise Rechazo("Escribe el nombre completo de la persona (al menos 3 caracteres).")
    return correo, nombre


def validar_password(password: str, confirmacion: str, correo: str) -> None:
    if password != confirmacion:
        raise Rechazo("Las dos contrasenas no coinciden.")
    if len(password) < MIN_PASSWORD:
        raise Rechazo(f"La contrasena debe tener al menos {MIN_PASSWORD} caracteres.")
    if password.strip() != password:
        raise Rechazo("La contrasena no debe empezar ni terminar con espacios.")
    if password.lower() in (correo, correo.split("@")[0]):
        raise Rechazo("La contrasena no puede ser el correo ni su parte local.")


def comprobar_precondiciones(conn, correo: str) -> None:
    with conn.cursor() as cur:
        cur.execute("select count(*) from core.perfil where rol = %s and activo", (ROL,))
        n_titulares = cur.fetchone()[0]
        cur.execute("select 1 from auth.users where lower(email) = %s", (correo,))
        correo_existe = cur.fetchone() is not None
    conn.rollback()
    if n_titulares > 0:
        raise Rechazo(
            f"Ya existe {n_titulares} Administrador(es) Titular activo(s). Este script solo sirve para la PRIMERA cuenta. "
            "Las personas nuevas se dan de alta con una invitacion desde la plataforma (Administracion > Usuarios)."
        )
    if correo_existe:
        raise Rechazo(f"Ya existe una cuenta con el correo {correo}. No se creo nada.")


def crear_en_gotrue(gotrue_url: str, service_key: str, correo: str, password: str, nombre: str) -> str:
    r = httpx.post(
        f"{gotrue_url}/admin/users",
        headers={"Authorization": f"Bearer {service_key}", "apikey": service_key},
        json={"email": correo, "password": password, "email_confirm": True, "user_metadata": {"nombre": nombre}},
        timeout=15,
    )
    if r.status_code >= 400:
        # No se imprime el cuerpo completo por si algun dia GoTrue devolviera datos enviados; solo el codigo y el motivo.
        try:
            motivo = r.json().get("msg") or r.json().get("message") or r.json().get("error_description") or "sin detalle"
        except ValueError:
            motivo = "sin detalle"
        raise Rechazo(f"GoTrue rechazo el alta ({r.status_code}): {motivo}")
    return r.json()["id"]


def borrar_en_gotrue(gotrue_url: str, service_key: str, id_usuario: str) -> None:
    try:
        httpx.delete(
            f"{gotrue_url}/admin/users/{id_usuario}",
            headers={"Authorization": f"Bearer {service_key}", "apikey": service_key},
            timeout=15,
        )
    except httpx.HTTPError:
        print(f"ADVERTENCIA: no pude retirar la cuenta {id_usuario} de GoTrue; revisala a mano.", file=sys.stderr)


def crear_perfil(conn, id_usuario: str, nombre: str) -> None:
    with conn.cursor() as cur:
        cur.execute(
            "insert into core.perfil (id_usuario, nombre, rol, ambito, cve_mun, dependencia) "
            "values (%s, %s, %s, 'estatal', null, null)",
            (id_usuario, nombre, ROL),
        )
    conn.commit()


def alta(conn, correo: str, nombre: str, password: str, gotrue_url: str, service_key: str, crear=crear_en_gotrue, borrar=borrar_en_gotrue) -> str:
    """Hace el alta completa. Devuelve el id del usuario. Lanza Rechazo si algo lo impide."""
    comprobar_precondiciones(conn, correo)
    id_usuario = crear(gotrue_url, service_key, correo, password, nombre)
    try:
        crear_perfil(conn, id_usuario, nombre)
    except Exception as exc:  # compensacion: no dejar una cuenta sin perfil
        conn.rollback()
        borrar(gotrue_url, service_key, id_usuario)
        raise Rechazo(f"No se pudo crear el perfil ({type(exc).__name__}); la cuenta se retiro de GoTrue. Nada quedo a medias.") from exc
    return id_usuario


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Crea la primera cuenta de Administrador Titular (solo ambiente nuevo).")
    ap.add_argument("--correo", required=True, help="correo institucional de la persona")
    ap.add_argument("--nombre", required=True, help="nombre completo de la persona")
    args = ap.parse_args(argv)

    try:
        correo, nombre = validar_entradas(args.correo, args.nombre)
        print(f"Alta del PRIMER Administrador Titular\n  correo: {correo}\n  nombre: {nombre}\n  ambiente: {os.environ.get('APP_ENV', 'desarrollo')}")
        password = getpass.getpass("Contrasena (minimo 10 caracteres, no se muestra): ")
        confirmacion = getpass.getpass("Repite la contrasena: ")
        validar_password(password, confirmacion, correo)
        with psycopg2.connect(os.environ["DATABASE_URL"]) as conn:
            id_usuario = alta(
                conn, correo, nombre, password,
                os.environ.get("GOTRUE_INTERNAL_URL", "http://auth:9999"), os.environ["SERVICE_ROLE_KEY"],
            )
    except Rechazo as exc:
        print(f"ABORTADO: {exc}", file=sys.stderr)
        return 1
    except (EOFError, KeyboardInterrupt):
        print("ABORTADO: cancelado; no se creo nada.", file=sys.stderr)
        return 1

    print(f"==> listo. Administrador Titular creado: {correo} (id {id_usuario}).")
    print("    Entra en https://<dominio>/ con ese correo y la contrasena que acabas de escribir.")
    print("    Desde ahi, las demas personas se dan de alta con invitaciones (Administracion > Usuarios).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
