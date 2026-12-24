#!/usr/bin/env bash
# Bloque 3, paso 1 (23-dic-2026) -- pruebas de la migracion 265 (mediciones: Administrador captura y envia, Titular dictamina; plazo de 10 dias habiles; «sin dato con motivo»;
# anexo unico; R4 con mediciones) contra la base REAL del ambiente.
#   db/pruebas/bloque3_265_pruebas.sql : estructura y DER, permisos por rol, flujo completo y cuatro ojos, sin dato, plazo y reapertura, lectura (RLS), anexo unico,
#   listas, R4 y no regresion de capas e instrumentos. Todo dentro de una transaccion que termina en ROLLBACK; crea sus propias cuentas, su indicador (B3-I1) y sus
#   mediciones, y no depende de lo que haya en la base (usa solo el catalogo fijo de 13 municipios).
#
# Uso:  ./scripts/pruebas-bloque3.sh            (con el ambiente arriba y migrado hasta la 265)
#       ./scripts/pruebas-bloque3.sh todo       (ademas corre las suites que se adaptaron a las reglas nuevas: 263, 264, ciclo 3, ciclo 6, ciclo 8 y c12 255-257)
#       PSQL_CMD="psql -h /tmp -p 55432 -U postgres -d postgres" ./scripts/pruebas-bloque3.sh    (base fuera de Docker)
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/_ambiente.sh

db="postgres"; [ -n "${PSQL_CMD:-}" ] || { db="$(leer_env POSTGRES_DB)"; db="${db:-postgres}"; }

correr() {   # correr <archivo.sql>  -> imprime la salida en $salida
  if [ -n "${PSQL_CMD:-}" ]; then
    salida=$($PSQL_CMD -X -v ON_ERROR_STOP=1 -f "$1" 2>&1) || { echo "$salida"; return 1; }
  else
    salida=$(compose exec -T db psql -U postgres -d "$db" -X -v ON_ERROR_STOP=1 < "$1" 2>&1) || { echo "$salida"; return 1; }
  fi
}

echo "== Casos contra la base (ver db/pruebas/bloque3_265_pruebas.sql) =="
correr db/pruebas/bloque3_265_pruebas.sql || exit 1
echo "$salida" | sed -n '/^+--/,$p'
fallan=$(echo "$salida" | grep -c '| FALLA ' || true)
pasan=$(echo "$salida" | grep -c '| PASA ' || true)

total_fallan=$fallan
if [ "${1:-}" = "todo" ]; then
  echo
  echo "== Suites adaptadas a las reglas de la 265 (cada una se detiene sola si algo falla) =="
  for s in bloque2_263 bloque2_264 ciclo3 ciclo6 ciclo8 c12_255_257; do
    if correr "db/pruebas/${s}_pruebas.sql"; then
      p=$(echo "$salida" | grep -c '| PASA ' || true); f=$(echo "$salida" | grep -c '| FALLA ' || true)
      echo "  $s: pasan $p, fallan $f"
      total_fallan=$((total_fallan + f))
    else
      echo "  $s: ERROR (ver arriba)" >&2; total_fallan=$((total_fallan + 1))
    fi
  done
fi

echo
if [ "$total_fallan" = "0" ] && [ "$pasan" -gt 0 ]; then
  echo "RESULTADO: todo en verde (bloque3_265: $pasan casos)."
else
  echo "RESULTADO: HAY FALLAS (casos que fallan: $total_fallan; bloque3_265 pasan: $pasan)." >&2; exit 1
fi
