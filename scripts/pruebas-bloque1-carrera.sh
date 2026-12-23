#!/usr/bin/env bash
# Bloque 1, H6 -- carrera real de dos sesiones sobre core.cambiar_activo_usuario (migracion 262).
#
# A) SERIALIZACION (siempre): la sesion A retiene el candado de las bajas; la sesion B pide una baja y debe ESPERAR a que A termine.
# B) BAJAS CRUZADAS (solo si no hay otros Titulares activos en la base): dos Titulares se dan de baja el uno al otro al mismo
#    tiempo, 5 veces. Debe prosperar exactamente una y quedar siempre un Titular activo. Si hay Titulares reales, B no aplica
#    (el conteo de "ultimo Titular" los incluye y las dos bajas serian legitimas) y se dice que se omitio; A cubre el candado.
#
# Crea 4 cuentas de prueba (c0de...) y las BORRA al terminar (trap), pase lo que pase. No toca cuentas reales.
# Uso:  ./scripts/pruebas-bloque1-carrera.sh      (o con PSQL_CMD="psql -h /tmp -p 55432 -U postgres -d postgres")
set -uo pipefail
cd "$(dirname "$0")/.."
source scripts/_ambiente.sh
db="postgres"; [ -n "${PSQL_CMD:-}" ] || { db="$(leer_env POSTGRES_DB)"; db="${db:-postgres}"; }

sql() {   # sql "<sentencias>"   -> imprime la salida sin cabeceras
  if [ -n "${PSQL_CMD:-}" ]; then $PSQL_CMD -X -q -t -A -v ON_ERROR_STOP=1 -c "$1" 2>&1
  else compose exec -T db psql -U postgres -d "$db" -X -q -t -A -v ON_ERROR_STOP=1 -c "$1" 2>&1; fi
}

T1=00000000-0000-0000-0000-00000c0de0a1
T2=00000000-0000-0000-0000-00000c0de0a2
C1=00000000-0000-0000-0000-00000c0de0c1
C2=00000000-0000-0000-0000-00000c0de0c2
IDS="'$T1','$T2','$C1','$C2'"
fallas=0
ok()   { echo "  PASA   $1"; }
mal()  { echo "  FALLA  $1" >&2; fallas=$((fallas+1)); }

limpiar() {
  sql "delete from core.bitacora where objetivo_id_usuario in ($IDS) or actor_id_usuario in ($IDS);
       delete from core.perfil where id_usuario in ($IDS);
       delete from auth.users where id in ($IDS);" >/dev/null 2>&1 || echo "AVISO: no pude limpiar las cuentas c0de0..; revisa auth.users / core.perfil" >&2
}
trap limpiar EXIT
limpiar

sql "insert into auth.users (id, email) values ('$T1','carrera.t1@prueba.mx'),('$T2','carrera.t2@prueba.mx'),('$C1','carrera.c1@prueba.mx'),('$C2','carrera.c2@prueba.mx');
     insert into core.perfil (id_usuario, nombre, rol) values ('$T1','Carrera T1','administrador_titular'),('$T2','Carrera T2','administrador_titular'),
                                                              ('$C1','Carrera C1','capturista'),('$C2','Carrera C2','capturista');" >/dev/null \
  || { echo "No pude crear las cuentas de prueba." >&2; exit 1; }

como() {  # como <uuid> "<sentencia>"   -> sentencias como 'authenticated' con la identidad dada, dentro de una transaccion
  echo "begin; set local role authenticated;
        select set_config('request.jwt.claim.sub','$1',true), set_config('request.jwt.claims', json_build_object('sub','$1','role','authenticated')::text, true);
        $2"
}
activos() { sql "select count(*) from core.perfil where rol='administrador_titular' and activo;"; }
hora() { date +%s.%N; }

echo "A) La baja ESPERA el candado (serializacion)"
( sql "begin; select pg_advisory_xact_lock(hashtextextended('sesim.core.cambiar_activo_usuario',0)); select pg_sleep(4); commit;" >/dev/null ) &
pidA=$!
sleep 1
t0=$(hora)
resB=$(sql "$(como "$T1" "select api.fn_dar_de_baja_usuario('$C1'); commit;")")
t1=$(hora)
wait "$pidA"
espera=$(echo "$t1 - $t0" | bc -l 2>/dev/null || python3 -c "print($t1-$t0)")
echo "  la sesion B tardo ${espera} s (A retuvo el candado ~3 s mas desde que B llego)"
if awk "BEGIN{exit !($espera >= 2.0)}"; then ok "B espero a que A soltara el candado (>= 2 s)"; else mal "B no espero el candado: la funcion no lo toma antes de leer (tardo ${espera} s)"; fi
if [ "$(sql "select not activo from core.perfil where id_usuario='$C1';")" = "t" ]; then ok "y su baja se aplico al terminar la espera"; else mal "la baja de B no se aplico ($resB)"; fi

echo "B) Bajas cruzadas entre dos Titulares"
otros=$(sql "select count(*) from core.perfil where rol='administrador_titular' and activo and id_usuario not in ($IDS);")
if [ "$otros" != "0" ]; then
  echo "  OMITIDA: hay $otros Titular(es) real(es) activo(s); con ellos las dos bajas serian legitimas. La prueba A ya cubre el candado."
else
  for i in 1 2 3 4 5; do
    sql "update core.perfil set activo = true where id_usuario in ('$T1','$T2');" >/dev/null
    ( sql "$(como "$T1" "select api.fn_dar_de_baja_usuario('$T2'); select pg_sleep(1.5); commit;")" >/tmp/carrera_a.$$ ) &
    pa=$!
    sleep 0.4
    ( sql "$(como "$T2" "select api.fn_dar_de_baja_usuario('$T1'); commit;")" >/tmp/carrera_b.$$ ) &
    pb=$!
    wait "$pa"; wait "$pb"
    n=$(activos)
    prosperaron=0
    grep -q "ERROR" /tmp/carrera_a.$$ || prosperaron=$((prosperaron+1))
    grep -q "ERROR" /tmp/carrera_b.$$ || prosperaron=$((prosperaron+1))
    if [ "$n" = "1" ] && [ "$prosperaron" = "1" ]; then ok "vuelta $i: prospero 1 baja y queda 1 Titular activo"
    else mal "vuelta $i: prosperaron $prosperaron bajas y quedaron $n Titulares activos (debia ser 1 y 1)"; fi
  done
  rm -f /tmp/carrera_a.$$ /tmp/carrera_b.$$
fi

echo
if [ "$fallas" = "0" ]; then echo "CARRERA: bien."; exit 0; else echo "CARRERA: $fallas falla(s)." >&2; exit 1; fi
