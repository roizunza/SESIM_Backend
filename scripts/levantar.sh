#!/usr/bin/env bash
# Levanta el ambiente declarado en .env (APP_ENV): infra/supabase
# (vendorizada, ver infra/VENDOR.md) + docker-compose.sesim.yml, arrancando
# SOLO los servicios que los ciclos actuales necesitan, y despues aplica las
# migraciones pendientes (scripts/migrar.sh).
#
# Se arrancan: db, auth (GoTrue), rest (PostgREST), api-gw (Envoy), studio, meta,
# storage + imgproxy (Supabase Storage: bucket privado `evidencias`, migracion 226),
# servicio-procesos y, fuera de desarrollo, web (Nginx + front compilado).
# Mailpit solo en desarrollo y pruebas.
# Deliberadamente NO se arrancan (existen en infra/supabase pero no hacen falta):
# realtime, functions, supavisor.
#
# Despues de migrar se VERIFICA que el bucket `evidencias` exista (scripts/verificar-bucket.sh):
# si Storage no estaba listo cuando corrio la migracion 226, esta la dio por aplicada sin crearlo.
#
# Uso:
#   ./scripts/generar-claves.sh <ambiente>   # una sola vez por maquina
#   ./scripts/levantar.sh
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/_ambiente.sh

if [ ! -f .env ]; then
  echo "Falta .env. Corre primero: ./scripts/generar-claves.sh <desarrollo|pruebas|produccion>" >&2
  exit 1
fi

AMB="$(leer_env APP_ENV)"
validar_ambiente "${AMB:-}" || { echo "Falta APP_ENV valido en .env" >&2; exit 1; }

# Candados de produccion y pruebas: nada con valores de ejemplo.
if [ "$AMB" != "desarrollo" ] && grep -q "cambia_esto" .env; then
  echo "ABORTADO: .env de $AMB todavia tiene valores 'cambia_esto'. Edita URLs/SMTP y corre generar-claves.sh en una carpeta sin .env." >&2
  grep -n "cambia_esto" .env | sed 's/=.*/=.../' >&2
  exit 1
fi
if [ "$AMB" = "produccion" ] && [ "$(leer_env DB_BIND_ADDR)" = "0.0.0.0" ]; then
  echo "ABORTADO: DB_BIND_ADDR=0.0.0.0 expone Postgres a toda la red en produccion." >&2
  exit 1
fi
# El gateway de Supabase manda "/" a Studio (panel de administracion de la base): en produccion solo debe verse desde el
# propio servidor (el publico entra por el contenedor web, que solo reenvia /supabase/{auth,rest,storage}/v1).
if [ "$AMB" = "produccion" ] && [ "$(leer_env API_GW_BIND_ADDR)" != "127.0.0.1" ]; then
  echo "ABORTADO: en produccion API_GW_BIND_ADDR debe ser 127.0.0.1 (hoy: '$(leer_env API_GW_BIND_ADDR)'). Con 0.0.0.0 Studio y toda la API quedarian expuestos sin pasar por Nginx." >&2
  exit 1
fi

SERVICIOS=(db auth rest api-gw studio meta servicio-procesos storage imgproxy)
[ "$AMB" != "produccion" ] && SERVICIOS+=(mailpit)
# El front servido por Nginx (contenedor web) siempre en produccion. En desarrollo y pruebas es opcional (ENABLE_WEB=true
# en .env): ahi normalmente se usa `npm run dev` en front/ y asi levantar.sh no construye la imagen web sin pedirlo.
WEB_ACTIVO=0
if [ "$AMB" = "produccion" ] || [ "$(leer_env ENABLE_WEB)" = "true" ]; then WEB_ACTIVO=1; SERVICIOS+=(web); fi

echo "==> ambiente: $AMB"
compose up -d --build db
echo "==> esperando a que Postgres termine de inicializarse (primer arranque: unos minutos)..."
for _ in $(seq 1 300); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' supabase-db 2>/dev/null)" = "healthy" ] && break
  sleep 3
done
compose up -d --build "${SERVICIOS[@]}"

# Ciclo 6: el bucket de evidencias vive en Supabase Storage; su esquema lo crea el servicio `storage` al arrancar.
# Se espera a que exista para que la migracion 226 cree el bucket y sus politicas.
echo "==> esperando el esquema de Storage (Ciclo 6)..."
for _ in $(seq 1 60); do
  if compose exec -T db psql -U postgres -d "$(leer_env POSTGRES_DB)" -Atc "select to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null" 2>/dev/null | grep -q '^t$'; then
    storage_listo=1; break
  fi
  sleep 3
done
[ "${storage_listo:-0}" = "1" ] || echo "AVISO: Storage no creo su esquema a tiempo; la migracion 226 omitira el bucket. Revisa: docker logs supabase-storage" >&2

# Servidor NUEVO con la Opcion B (docs/despliegue-infocam.md): MIGRAR_HASTA=250 bash scripts/levantar.sh aplica solo hasta la 250;
# la 251 necesita las capas cargadas antes (db/cargador/cargar_capas_extraidas.py). Sin la variable se aplican todas.
if [ -n "${MIGRAR_HASTA:-}" ]; then ./scripts/migrar.sh --hasta "$MIGRAR_HASTA"; else ./scripts/migrar.sh; fi

# Tras migrar: el bucket de evidencias tiene que existir (si no, nadie podria subir anexos a las mediciones).
echo "==> verificando el bucket de evidencias (migracion 226)..."
bash scripts/verificar-bucket.sh || {
  echo "ABORTADO: falta el bucket \`evidencias\` o esta mal configurado (ver arriba). Reparalo con:  bash scripts/reparar-bucket-evidencias.sh" >&2
  exit 1
}

PUERTO_GW="$(leer_env API_GW_HTTP_PORT)"
echo ""
echo "==> arriba (ambiente: $AMB)."
if [ "$WEB_ACTIVO" = "1" ]; then
  WEB_PUERTO="$(leer_env WEB_PORT || true)"
  echo "    Sitio (contenedor web, Nginx):             http://127.0.0.1:${WEB_PUERTO:-80}  (en produccion el proxy externo lo publica por HTTPS)"
fi
echo "    Gateway + Studio (/ es Studio; /rest/v1 y /auth/v1 son la API): http://localhost:${PUERTO_GW:-8000}  (en produccion solo desde este servidor)"
echo "    Servicio de procesos (alta de usuarios):  http://127.0.0.1:$(leer_env PROCESOS_PORT)  (GET /health muestra el ambiente)"
[ "$AMB" != "produccion" ] && echo "    Buzon de correo de prueba (Mailpit):      http://127.0.0.1:8025"
echo "    Postgres (psql/DBeaver):                  $(leer_env DB_BIND_ADDR):$(leer_env POSTGRES_PORT)"
echo "    Verificar:  ./scripts/verificar.sh"
echo ""
