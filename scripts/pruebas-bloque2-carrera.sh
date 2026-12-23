#!/usr/bin/env bash
# Bloque 2 (263) -- carrera real de dos sesiones entre "editar la ficha" y "enviar a revision" de un MISMO indicador.
#
# A) Una sesion (superusuario/dueno, sin cuenta) EDITA la fila y la retiene unos segundos; la sesion del Administrador pide ENVIAR.
#    El envio debe ESPERAR y, al desbloquearse, ver la ficha YA editada (releer la fila bloqueada).
# B) Una sesion (dueno) deja la fila ENVIADA y la retiene; la sesion del Administrador pide EDITAR. La edicion debe ESPERAR y,
#    al desbloquearse, RECHAZARSE (55000: ya esta enviado). Sin `select ... for update` en fn_guardar_indicador la edicion leeria la
#    fila vieja (sin enviar) y se colaria.
#
# DISENO: core.bitacora_cambio es de solo insercion y apunta a core.perfil, asi que una cuenta que escriba algo CONFIRMADO ya no se
# puede borrar. Por eso las sesiones con cuenta hacen sus operaciones dentro de una transaccion que termina en ROLLBACK (leen el
# resultado antes) y quien confirma es el dueno, sin cuenta. Lo unico que queda de una corrida son filas de auditoria del
# indicador ZC-CARRERA con usuario nulo (es una bitacora: no se borra). El indicador y las cuentas SI se borran al terminar.
# Crea 1 cuenta (b2c...) y 1 indicador (ZC-CARRERA) de prueba y los BORRA (trap), pase lo que pase. No toca datos reales.
# Uso:  ./scripts/pruebas-bloque2-carrera.sh      (o con PSQL_CMD="psql -h /tmp -p 55432 -U postgres -d postgres")
set -uo pipefail
cd "$(dirname "$0")/.."
source scripts/_ambiente.sh
db="postgres"; [ -n "${PSQL_CMD:-}" ] || { db="$(leer_env POSTGRES_DB)"; db="${db:-postgres}"; }

sql() {
  if [ -n "${PSQL_CMD:-}" ]; then $PSQL_CMD -X -q -t -A -v ON_ERROR_STOP=1 -c "$1" 2>&1
  else compose exec -T db psql -U postgres -d "$db" -X -q -t -A -v ON_ERROR_STOP=1 -c "$1" 2>&1; fi
}

AD=00000000-0000-0000-0000-0000000b2c11
fallas=0
ok()  { echo "  PASA   $1"; }
mal() { echo "  FALLA  $1" >&2; fallas=$((fallas+1)); }

limpiar() {
  sql "delete from core.indicador where id = 'ZC-CARRERA';
       delete from core.perfil where id_usuario = '$AD';
       delete from auth.users where id = '$AD';" >/dev/null 2>&1 || echo "AVISO: no pude limpiar ZC-CARRERA / la cuenta b2c..; revisalas a mano" >&2
}
trap limpiar EXIT
limpiar

sql "insert into auth.users (id, email) values ('$AD','carrera.b2.adm@prueba.mx');
     insert into core.perfil (id_usuario, nombre, rol) values ('$AD','Carrera B2 Adm','administrador');" >/dev/null \
  || { echo "No pude crear la cuenta de prueba." >&2; exit 1; }

como() {   # como <uuid> "<sentencias>"   (siempre dentro de una transaccion que el llamador cierra con rollback)
  echo "begin; set local role authenticated;
        select set_config('request.jwt.claim.sub','$1',true), set_config('request.jwt.claims', json_build_object('sub','$1','role','authenticated')::text, true);
        $2"
}
hora() { date +%s.%N; }
nuevo() {   # ZC-CARRERA completo, sin enviar, creado por el dueno copiando catalogos de un indicador existente
  sql "delete from core.indicador where id = 'ZC-CARRERA';
       insert into core.indicador (id, clave, nombre, id_eje, id_sector, id_fuente, nivel_mir, tendencia, valor_meta, unidad_medida, base_medicion, frecuencia_medicion, tipo_meta)
       select 'ZC-CARRERA', 'ZC-CARRERA', 'Carrera original', id_eje, id_sector, id_fuente, 'Propósito', 'Ascendente', 1, 'unidades', 'Base', 'anual', 'absoluta'
         from core.indicador where id <> 'ZC-CARRERA' order by id limit 1;" >/dev/null \
    || { echo "No pude crear el indicador de prueba ZC-CARRERA." >&2; exit 1; }
}

echo "A) EDITAR retiene la fila; ENVIAR espera y ve la ficha ya editada"
nuevo
( sql "begin; update core.indicador set nombre = 'Carrera editada primero' where id = 'ZC-CARRERA'; select pg_sleep(3); commit;" >/dev/null ) &
pa=$!
sleep 1
t0=$(hora)
resB=$(sql "$(como "$AD" "select api.fn_enviar_indicador_revision('ZC-CARRERA'); select 'ESTADO ' || nombre || ' ' || (enviado_revision_en is not null)::text from core.indicador where id = 'ZC-CARRERA'; rollback;")")
t1=$(hora)
wait "$pa"
espera=$(python3 -c "print(round($t1-$t0,2))")
echo "  el envio tardo ${espera} s (la edicion retuvo la fila ~2 s mas desde que llego)"
if awk "BEGIN{exit !($espera >= 1.5)}"; then ok "el envio espero a que la edicion terminara"; else mal "el envio no espero (tardo ${espera} s): fn_enviar_indicador_revision no bloquea la fila"; fi
if echo "$resB" | grep -q "ESTADO Carrera editada primero true"; then ok "el envio vio la ficha ya editada y se aplico"; else mal "estado inesperado tras el envio: $resB"; fi

echo "B) ENVIAR retiene la fila; EDITAR espera y se rechaza"
nuevo
( sql "begin; update core.indicador set enviado_revision_en = now(), enviado_revision_por = null where id = 'ZC-CARRERA'; select pg_sleep(3); commit;" >/dev/null ) &
pb=$!
sleep 1
t0=$(hora)
resE=$(sql "$(como "$AD" "select api.fn_guardar_indicador('{\"id\":\"ZC-CARRERA\",\"nombre\":\"Colado tras el envio\"}'); rollback;")")
t1=$(hora)
wait "$pb"
espera=$(python3 -c "print(round($t1-$t0,2))")
echo "  la edicion tardo ${espera} s"
if awk "BEGIN{exit !($espera >= 1.5)}"; then ok "la edicion espero a que el envio terminara"; else mal "la edicion no espero (tardo ${espera} s)"; fi
if echo "$resE" | grep -q "esta enviado a revision"; then ok "y se rechazo: ya estaba enviado"; else mal "la edicion no se rechazo: $resE"; fi
if [ "$(sql "select nombre = 'Carrera original' and enviado_revision_en is not null from core.indicador where id = 'ZC-CARRERA';")" = "t" ]; then ok "la ficha quedo como estaba al enviarse, sin el cambio colado"; else mal "la ficha cambio despues del envio"; fi

echo
if [ "$fallas" = "0" ]; then echo "CARRERA: bien."; exit 0; else echo "CARRERA: $fallas falla(s)." >&2; exit 1; fi
