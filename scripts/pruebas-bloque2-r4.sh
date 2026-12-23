#!/usr/bin/env bash
# Bloque 2, paso 3A (23-dic-2026) -- pruebas de la migracion 264 (api.fn_reporte_devoluciones, reporte R4 del Auditor) contra la base REAL del ambiente.
#   db/pruebas/bloque2_264_pruebas.sql : estructura y solo lectura, permisos por rol, contenido (estados, vencida al vuelo, sin seguimiento, indicadores),
#   filtros y prueba de solo lectura en una transaccion de SOLO LECTURA. Todo dentro de una transaccion que termina en ROLLBACK; crea sus propias
#   cuentas y objetos (B4-*) y no depende de lo que haya en la base.
#
# Uso:  ./scripts/pruebas-bloque2-r4.sh          (con el ambiente arriba y migrado hasta la 264)
#       PSQL_CMD="psql -h /tmp -p 55432 -U postgres -d postgres" ./scripts/pruebas-bloque2-r4.sh    (base fuera de Docker)
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/_ambiente.sh

db="postgres"; [ -n "${PSQL_CMD:-}" ] || { db="$(leer_env POSTGRES_DB)"; db="${db:-postgres}"; }

echo "== Casos contra la base (ver db/pruebas/bloque2_264_pruebas.sql) =="
if [ -n "${PSQL_CMD:-}" ]; then
  salida=$($PSQL_CMD -X -v ON_ERROR_STOP=1 -f db/pruebas/bloque2_264_pruebas.sql 2>&1) || { echo "$salida"; exit 1; }
else
  salida=$(compose exec -T db psql -U postgres -d "$db" -X -v ON_ERROR_STOP=1 < db/pruebas/bloque2_264_pruebas.sql 2>&1) || { echo "$salida"; exit 1; }
fi
echo "$salida" | sed -n '/^+--/,$p'
fallan=$(echo "$salida" | grep -c '| FALLA ' || true)
pasan=$(echo "$salida" | grep -c '| PASA ' || true)

echo
if [ "$fallan" = "0" ] && [ "$pasan" -gt 0 ]; then
  echo "RESULTADO: todo en verde ($pasan casos)."
else
  echo "RESULTADO: HAY FALLAS (casos que fallan: $fallan; pasan: $pasan)." >&2; exit 1
fi
