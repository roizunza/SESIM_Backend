"""
Servicio de procesos del SESIM.

Con el cambio a Supabase autoalojado, este servicio DEJA de encargarse de
login y restablecimiento de contrasena -- eso ahora lo hace GoTrue (el
servicio de auth de Supabase) directamente, sin una sola linea de codigo
propia (ver README.md, seccion "Login y restablecimiento de contrasena").

Lo que SESIM si sigue necesitando resolver por su cuenta, y por lo que
existe este servicio, es todo lo que Postgres/PostgREST no pueden hacer
solos:

  Ciclo 4:
    GET  /invitacion/{token}   Dice si el enlace de invitacion sigue vigente (correo y rol) sin exponer nada mas.
    POST /invitacion/canjear   La persona invitada elige nombre y contrasena. Crea la cuenta en GoTrue y llama
                               core.fn_consumir_invitacion (crea el perfil con el rol de la invitacion y la marca
                               usada). La invitacion la emite el Titular con api.fn_emitir_invitacion.
                               Ambito, municipio y dependencia NO los decide quien canjea (Bloque 1, H4): el perfil
                               nace estatal, sin municipio y sin dependencia (core.invitacion no guarda esos datos).

  Las cuentas se crean SOLO por invitacion. El endpoint POST /admin/alta-usuario (alta directa) se retiro en el
  Bloque 1 (B1, 23-dic-2026): ya no hay otra via para crear cuentas.

  Ciclos futuros (Ciclo 4 y Ciclo 9): procesar cargas de XLSX y de capas
  geoespaciales (GeoJSON/Shapefile/GPKG) que suba alguien sin perfil
  tecnico, validarlas, y ser quien de verdad hable con PostGIS -- para que
  esa persona nunca tenga que tocar SQL ni PostGIS directamente (ver
  docs/decisiones-pendientes.md, seccion sobre subida de capas).
"""

import os

import httpx
import psycopg2
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict

DATABASE_URL = os.environ["DATABASE_URL"]
SERVICE_ROLE_KEY = os.environ["SERVICE_ROLE_KEY"]

# URL interna de GoTrue DENTRO de la red de docker compose (no la publica:
# esta llamada nunca sale por el gateway/Envoy, va contenedor a contenedor).
GOTRUE_INTERNAL_URL = os.environ.get("GOTRUE_INTERNAL_URL", "http://auth:9999")
APP_ENV = os.environ.get("APP_ENV", "desarrollo")

# Todo perfil nace estatal, sin municipio y sin dependencia (la plataforma opera estatal; el catalogo de dependencias
# aun no existe). Quien canjea la invitacion no puede cambiarlo: H4, Bloque 1.
AMBITO_PERFIL = "estatal"
CVE_MUN_PERFIL = None
DEPENDENCIA_PERFIL = None

app = FastAPI(title="SESIM - servicio de procesos")

# Ingesta de capas (Bloque A, flujos 1-3): ver ingesta.py
from ingesta import router as ingesta_router  # noqa: E402

app.include_router(ingesta_router)


class CanjeIn(BaseModel):
    # Solo estos tres campos. Si el cliente manda ambito, cve_mun o dependencia, se IGNORAN (extra="ignore"): H4.
    model_config = ConfigDict(extra="ignore")

    token: str
    password: str
    nombre: str


def _conectar_db():
    return psycopg2.connect(DATABASE_URL)


def _crear_en_auth_users(correo: str, password: str, nombre: str) -> str:
    """Crea la cuenta en auth.users via la Admin API de GoTrue. Devuelve el
    id (uuid) del usuario creado."""
    respuesta = httpx.post(
        f"{GOTRUE_INTERNAL_URL}/admin/users",
        headers={
            "Authorization": f"Bearer {SERVICE_ROLE_KEY}",
            "apikey": SERVICE_ROLE_KEY,
        },
        json={
            "email": correo,
            "password": password,
            # Cuenta creada por un administrador: se confirma de una vez,
            # no hace falta que la persona confirme su correo para poder
            # entrar.
            "email_confirm": True,
            "user_metadata": {"nombre": nombre},
        },
        timeout=10,
    )

    if respuesta.status_code >= 400:
        detalle = respuesta.text
        if respuesta.status_code in (400, 409, 422):
            # Caso tipico: el correo ya existe.
            raise HTTPException(status_code=409, detail=f"gotrue_rechazo_alta: {detalle}")
        raise HTTPException(status_code=502, detail=f"gotrue_error: {detalle}")

    return respuesta.json()["id"]


@app.get("/health")
def health():
    return {"ok": True, "ambiente": APP_ENV}


def _borrar_en_auth_users(id_usuario: str) -> None:
    """Compensacion: si el canje falla despues de crear la cuenta en GoTrue, se retira para no dejar una cuenta sin perfil."""
    try:
        httpx.delete(
            f"{GOTRUE_INTERNAL_URL}/admin/users/{id_usuario}",
            headers={"Authorization": f"Bearer {SERVICE_ROLE_KEY}", "apikey": SERVICE_ROLE_KEY},
            timeout=10,
        )
    except httpx.HTTPError:
        pass


@app.get("/invitacion/{token}")
def invitacion_vigente(token: str):
    with _conectar_db() as conn:
        with conn.cursor() as cur:
            cur.execute("select id, rol, correo_destino from core.fn_invitacion_vigente(%s)", (token,))
            fila = cur.fetchone()
    if fila is None:
        raise HTTPException(status_code=404, detail="invitacion_no_valida_o_vencida")
    return {"correo": fila[2], "rol": fila[1]}


@app.post("/invitacion/canjear", status_code=201)
def canjear_invitacion(payload: CanjeIn):
    if len(payload.password) < 10:
        raise HTTPException(status_code=422, detail="contrasena_muy_corta")

    with _conectar_db() as conn:
        with conn.cursor() as cur:
            cur.execute("select id, rol, correo_destino from core.fn_invitacion_vigente(%s)", (payload.token,))
            fila = cur.fetchone()
    if fila is None:
        raise HTTPException(status_code=404, detail="invitacion_no_valida_o_vencida")
    correo = fila[2]

    id_usuario = _crear_en_auth_users(correo, payload.password, payload.nombre)
    try:
        with _conectar_db() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "select core.fn_consumir_invitacion(%s, %s, %s, %s, %s, %s)",
                    (payload.token, id_usuario, payload.nombre, AMBITO_PERFIL, CVE_MUN_PERFIL, DEPENDENCIA_PERFIL),
                )
            conn.commit()
    except Exception:
        _borrar_en_auth_users(id_usuario)
        raise HTTPException(status_code=409, detail="no_se_pudo_canjear_la_invitacion")

    return {"id_usuario": id_usuario, "correo": correo, "rol": fila[1]}
