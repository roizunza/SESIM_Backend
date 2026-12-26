#!/usr/bin/env bash
# Verifica que el bucket PRIVADO `evidencias` (migracion 226) exista en storage.buckets, con la configuracion esperada,
# y que sus politicas esten puestas. Sale con codigo 1 y un mensaje claro si algo falta.
#
# Por que existe: la migracion 226 crea el bucket solo si el esquema `storage` ya existe cuando corre. Si Storage no
# habia terminado de arrancar, la 226 se registra como APLICADA sin crear el bucket, y migrar.sh ya no la repite
# (una migracion aplicada no se edita). Sin bucket, subir un anexo a una medicion falla.
#
# Uso:   bash scripts/verificar-bucket.sh        (lo corre levantar.sh despues de migrar; tambien verificar.sh)
# Pruebas sin docker: PSQL_CMD="psql -h host -U usuario -d base" bash scripts/verificar-bucket.sh
# Si falta:   bash scripts/reparar-bucket-evidencias.sh
set -uo pipefail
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

FALLAS=0
falla() { echo "  FALLA $1" >&2; FALLAS=$((FALLAS + 1)); }
ok() { echo "  ok    $1"; }

HAY_STORAGE="$(psql_ -c "select to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null" 2>/dev/null | tr -d '[:space:]')"
if [ "$HAY_STORAGE" != "t" ]; then
  falla "no existe el esquema storage (el servicio Storage no ha arrancado o no creo su esquema). Revisa: docker logs supabase-storage"
else
  ok "existe el esquema storage"
  FILA="$(psql_ -c "select public::text || '|' || coalesce(file_size_limit::text,'null') || '|' || coalesce(array_to_string(allowed_mime_types, ','),'null') from storage.buckets where id = 'evidencias'" 2>&1)"
  if [ -z "$FILA" ]; then
    falla "NO existe el bucket 'evidencias' en storage.buckets (la migracion 226 se aplico sin Storage)"
  else
    ESPERADO_BYTES="$(psql_ -c "select core.evidencia_max_bytes()" 2>/dev/null | tr -d '[:space:]')"
    IFS='|' read -r PUB LIM MIMES <<< "$FILA"
    [ "$PUB" = "false" ] && ok "el bucket es privado" || falla "el bucket 'evidencias' es PUBLICO (debe ser privado)"
    [ -n "$ESPERADO_BYTES" ] && [ "$LIM" = "$ESPERADO_BYTES" ] && ok "limite de tamano = $LIM bytes" || falla "limite de tamano '$LIM' (esperado '$ESPERADO_BYTES' = core.evidencia_max_bytes())"
    [ "$MIMES" = "application/pdf,image/jpeg,image/png" ] && ok "solo PDF, JPG y PNG" || falla "tipos permitidos '$MIMES' (esperado application/pdf,image/jpeg,image/png)"
  fi
  POLS="$(psql_ -c "select string_agg(policyname || ':' || cmd, ',' order by policyname) from pg_policies where schemaname='storage' and tablename='objects' and policyname in ('evidencias_leer','evidencias_subir')")"
  [ "$POLS" = "evidencias_leer:SELECT,evidencias_subir:INSERT" ] && ok "politicas evidencias_leer (SELECT) y evidencias_subir (INSERT)" || falla "politicas del bucket: '$POLS' (esperado evidencias_leer:SELECT,evidencias_subir:INSERT)"
  EXTRA="$(psql_ -c "select count(*) from pg_policies where schemaname='storage' and tablename='objects' and cmd in ('UPDATE','DELETE','ALL') and (coalesce(qual,'') || coalesce(with_check,'')) like '%evidencias%'")"
  [ "$EXTRA" = "0" ] && ok "sin politicas de UPDATE/DELETE sobre el bucket (nadie sobrescribe ni borra evidencias)" || falla "hay $EXTRA politica(s) que permiten UPDATE/DELETE sobre 'evidencias'"
fi

if [ "$FALLAS" -ne 0 ]; then
  echo "==> bucket de evidencias: $FALLAS problema(s). Repara con:  bash scripts/reparar-bucket-evidencias.sh   (y vuelve a correr este script)" >&2
  exit 1
fi
echo "==> bucket de evidencias: correcto."
