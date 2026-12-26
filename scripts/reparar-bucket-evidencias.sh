#!/usr/bin/env bash
# Crea/repara el bucket privado `evidencias` y sus politicas cuando la migracion 226 se aplico SIN Storage (ver
# scripts/verificar-bucket.sh). NO edita ni vuelve a correr la migracion: ejecuta unicamente su bloque de bucket
# (el DO $$ ... $$ que sigue al comentario "Bucket privado y politicas"), que es idempotente: inserta el bucket o lo
# deja con la configuracion correcta y recrea las dos politicas. No toca ninguna tabla de SESIM ni el DER.
#
# Antes: Storage debe estar arriba y con su esquema creado (docker ps | grep supabase-storage; docker logs supabase-storage).
# Uso:   bash scripts/reparar-bucket-evidencias.sh
# Pruebas sin docker: PSQL_CMD="psql -h host -U usuario -d base" bash scripts/reparar-bucket-evidencias.sh
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/_ambiente.sh

if [ -z "${PSQL_CMD:-}" ] && [ ! -f .env ]; then echo "Falta .env" >&2; exit 1; fi
psql_() {
  if [ -n "${PSQL_CMD:-}" ]; then
    $PSQL_CMD -v ON_ERROR_STOP=1 -q -t -A "$@"
  else
    local db; db="$(leer_env POSTGRES_DB)"
    compose exec -T db psql -U postgres -d "${db:-postgres}" -v ON_ERROR_STOP=1 -q -t -A "$@"
  fi
}

MIGRACION="$(ls db/migrations/226_*.sql | head -n1)"
BLOQUE="$(awk '/Bucket privado y politicas/{f=1} f && /^do \$\$/{p=1} p{print} p && /^end \$\$;/{exit}' "$MIGRACION")"
if [ -z "$BLOQUE" ] || ! grep -q "storage.buckets" <<< "$BLOQUE"; then
  echo "ABORTADO: no encontre el bloque del bucket en $MIGRACION (el archivo cambio?). No se hizo nada." >&2
  exit 1
fi

if [ "$(psql_ -c "select to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null" | tr -d '[:space:]')" != "t" ]; then
  echo "ABORTADO: todavia no existe el esquema storage. Espera a que arranque el servicio Storage (docker logs supabase-storage) y reintenta." >&2
  exit 1
fi

echo "==> aplicando solo el bloque del bucket de $(basename "$MIGRACION")..."
psql_ <<< "$BLOQUE"
echo "==> verificando..."
bash scripts/verificar-bucket.sh
