#!/usr/bin/env bash
# Bloque 2, paso 1 (23-dic-2026) -- pruebas de la migracion 263 (enviar a revision / devolver con nota) contra la base REAL del ambiente.
#   1) db/pruebas/bloque2_263_pruebas.sql : estructura, los cinco requisitos de envio, roles, bloqueo estricto, aprobar/devolver,
#      lectura. Todo dentro de una transaccion que termina en ROLLBACK.
#   2) scripts/pruebas-bloque2-carrera.sh : dos sesiones reales sobre el mismo indicador (editar contra enviar). Deja un indicador y
#      dos cuentas de prueba un instante y los borra al terminar, pase lo que pase.
#
# Uso:  ./scripts/pruebas-bloque2.sh          (con el ambiente arriba y migrado hasta la 263)
#       PSQL_CMD="psql -h /tmp -p 55432 -U postgres -d postgres" ./scripts/pruebas-bloque2.sh    (base fuera de Docker)
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/_ambiente.sh

db="postgres"; [ -n "${PSQL_CMD:-}" ] || { db="$(leer_env POSTGRES_DB)"; db="${db:-postgres}"; }

echo "== Casos contra la base (ver db/pruebas/bloque2_263_pruebas.sql) =="
if [ -n "${PSQL_CMD:-}" ]; then
  salida=$($PSQL_CMD -X -v ON_ERROR_STOP=1 -f db/pruebas/bloque2_263_pruebas.sql 2>&1) || { echo "$salida"; exit 1; }
else
  salida=$(compose exec -T db psql -U postgres -d "$db" -X -v ON_ERROR_STOP=1 < db/pruebas/bloque2_263_pruebas.sql 2>&1) || { echo "$salida"; exit 1; }
fi
echo "$salida" | sed -n '/^+--/,$p'
fallan=$(echo "$salida" | grep -c '| FALLA ' || true)

echo
echo "== Carrera de dos sesiones =="
carrera=0
./scripts/pruebas-bloque2-carrera.sh || carrera=$?

echo
if [ "$fallan" = "0" ] && [ "$carrera" = "0" ]; then
  echo "RESULTADO: todo en verde."
else
  echo "RESULTADO: HAY FALLAS (casos SQL: $fallan; carrera: $([ "$carrera" = 0 ] && echo bien || echo mal))." >&2; exit 1
fi
