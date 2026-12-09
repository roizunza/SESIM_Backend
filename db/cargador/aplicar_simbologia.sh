#!/usr/bin/env bash
# Aplica el SQL que generó cargar_simbologia.py. SE CORRE EN LA VM, desde la carpeta del repositorio de Back (donde está scripts/_ambiente.sh).
# Manda el archivo por entrada estándar a «compose exec -T db psql» (psql corre dentro del contenedor).
#
#   bash db/cargador/aplicar_simbologia.sh --sql carga_simbologia_ensayo.sql --uid UUID-DEL-ADMINISTRADOR-TITULAR
#
# El modo lo decide el SQL: termina en ROLLBACK = ensayo o comprobación (no guarda nada); termina en COMMIT = guarda.
# Este script lo dice antes de aplicar y no decide nada por su cuenta. Devuelve: 0 = sin avisos; 4 = hubo CANCELADA / NO COINCIDE
# (la transacción se deshace: no se guardó nada); otro número = psql falló.
# Si el usuario de la base no es "postgres": PSQL_USUARIO=otro. Pruebas sin docker: PSQL_CMD="psql -h host -U usuario -d base".
set -euo pipefail
SQL=""
UID_TITULAR=""
while [ $# -gt 0 ]; do
  case "$1" in
    --sql) SQL="${2:-}"; shift 2 ;;
    --uid) UID_TITULAR="${2:-}"; shift 2 ;;
    *) echo "Opción desconocida: $1. Uso: bash db/cargador/aplicar_simbologia.sh --sql ARCHIVO.sql --uid UUID-DEL-ADMINISTRADOR-TITULAR" >&2; exit 2 ;;
  esac
done
if [ -z "$SQL" ] || [ -z "$UID_TITULAR" ]; then
  echo "Faltan datos. Uso: bash db/cargador/aplicar_simbologia.sh --sql ARCHIVO.sql --uid UUID-DEL-ADMINISTRADOR-TITULAR" >&2
  exit 2
fi
if [ -z "${PSQL_CMD:-}" ] && [ ! -f scripts/_ambiente.sh ]; then
  echo "Corre este script desde la carpeta del repositorio (donde está scripts/_ambiente.sh)." >&2
  exit 2
fi
if [ ! -f "$SQL" ]; then echo "No existe $SQL" >&2; exit 2; fi
if ! printf '%s' "$UID_TITULAR" | grep -Eqi '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; then
  echo "El UUID del administrador titular no tiene formato de UUID: $UID_TITULAR" >&2
  exit 2
fi
if ! grep -q '^-- cargador: simbologia_c12' "$SQL"; then
  echo "$SQL no es una carga de simbología (falta la marca «cargador: simbologia_c12»). Genérala con db/cargador/cargar_simbologia.py." >&2
  exit 2
fi
CIERRE="$(grep -v '^[[:space:]]*$' "$SQL" | tail -n 1)"
case "$CIERRE" in
  rollback\;*) MODO="ENSAYO o COMPROBACIÓN (termina en ROLLBACK: no se guarda nada)" ;;
  commit\;*)   MODO="CONFIRMADO (termina en COMMIT: SE GUARDA)" ;;
  *) echo "No reconozco el cierre del SQL (última línea: $CIERRE). Genéralo de nuevo con cargar_simbologia.py." >&2; exit 2 ;;
esac
HUELLA="$(grep -m1 'Huella de la carga:' "$SQL" | sed -E 's/.*Huella de la carga: ([0-9a-f]+).*/\1/' || true)"
echo "Modo: $MODO"
echo "Huella de la carga: ${HUELLA:-(no encontrada)}"
echo "Archivo: $SQL"
SALIDA_PSQL="$(mktemp)"
trap 'rm -f "$SALIDA_PSQL"' EXIT
set +e
if [ -n "${PSQL_CMD:-}" ]; then
  $PSQL_CMD -X -v ON_ERROR_STOP=1 -v "uid_titular=$UID_TITULAR" < "$SQL" 2>&1 | tee "$SALIDA_PSQL"
else
  source scripts/_ambiente.sh
  DB="$(leer_env POSTGRES_DB)"
  compose exec -T db psql -U "${PSQL_USUARIO:-postgres}" -d "${DB:-postgres}" -X -v ON_ERROR_STOP=1 -v "uid_titular=$UID_TITULAR" < "$SQL" 2>&1 | tee "$SALIDA_PSQL"
fi
RC="${PIPESTATUS[0]}"
set -e
N_CANCELADA="$(grep -c 'CANCELADA' "$SALIDA_PSQL" || true)"
N_NOCOINCIDE="$(grep -c 'NO COINCIDE' "$SALIDA_PSQL" || true)"
if [ "$RC" -ne 0 ]; then
  echo "psql terminó con error (código $RC). Modo: $MODO. No se guardó nada: la transacción se deshace." >&2
  echo "Avisos CANCELADA: $N_CANCELADA · NO COINCIDE: $N_NOCOINCIDE" >&2
  if [ "$N_CANCELADA" -gt 0 ] || [ "$N_NOCOINCIDE" -gt 0 ]; then exit 4; fi
  exit "$RC"
fi
echo "Resumen: $(grep -m1 'Capas con estilo:' "$SALIDA_PSQL" | sed -E 's/^.*(Capas con estilo:.*)$/\1/' || true)"
echo "Avisos CANCELADA: $N_CANCELADA · NO COINCIDE: $N_NOCOINCIDE"
echo "Listo. Modo: $MODO"
