#!/usr/bin/env bash
# Prueba de humo del ambiente en marcha (Ciclo 2): confirma que responde el
# gateway, la autenticacion, la API y el servicio de procesos, que este ultimo
# dice estar en el ambiente que declara .env, y que no quedan migraciones
# pendientes. Sale con codigo 1 si algo falla.
#
# Uso:  ./scripts/verificar.sh
set -uo pipefail
cd "$(dirname "$0")/.."
source scripts/_ambiente.sh

[ -f .env ] || { echo "Falta .env" >&2; exit 1; }
AMB="$(leer_env APP_ENV)"
GW="http://localhost:$(leer_env API_GW_HTTP_PORT)"
PROC="http://127.0.0.1:$(leer_env PROCESOS_PORT)"
ANON="$(leer_env ANON_KEY)"
FALLAS=0

chequeo() { # descripcion, comando...
  local d="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "  ok    $d"; else echo "  FALLA $d"; FALLAS=$((FALLAS + 1)); fi
}

echo "==> verificando ambiente: $AMB"
chequeo "GoTrue responde (/auth/v1/health)"        curl -fsS -H "apikey: $ANON" "$GW/auth/v1/health"
chequeo "PostgREST responde (api.capa publica)"       bash -c "[ \"\$(curl -s -o /dev/null -w '%{http_code}' -H 'apikey: $ANON' -H 'Accept-Profile: api' '$GW/rest/v1/capa?limit=1')\" = 200 ]"
chequeo "servicio de procesos responde (/health)"  curl -fsS "$PROC/health"
chequeo "servicio de procesos dice ambiente=$AMB"  bash -c "curl -fsS '$PROC/health' | grep -q '\"ambiente\":\"$AMB\"'"
chequeo "sin migraciones pendientes"               bash -c "./scripts/migrar.sh --estado | grep -q 'Pendientes: 0'"
# La tabla de control no debe ser visible desde la API (sin sesion).
chequeo "anon NO lee core.schema_migraciones"      bash -c "! curl -fsS -H 'apikey: $ANON' '$GW/rest/v1/schema_migraciones' "
if [ "$AMB" = "produccion" ]; then
  chequeo "no hay Mailpit en produccion"           bash -c "! curl -fsS http://127.0.0.1:8025"
  chequeo "el gateway (Studio incluido) solo escucha en loopback" bash -c "docker port supabase-envoy 8000/tcp | grep -q '^127.0.0.1:' && ! docker port supabase-envoy 8000/tcp | grep -q '^0.0.0.0:'"
fi
# Bucket privado de evidencias (migracion 226): sin el, no se pueden subir anexos a las mediciones.
chequeo "bucket 'evidencias' correcto (verificar-bucket.sh)" bash scripts/verificar-bucket.sh

# Contenedor web (Nginx + front): siempre en produccion; en otros ambientes solo con ENABLE_WEB=true.
if [ "$AMB" = "produccion" ] || [ "$(leer_env ENABLE_WEB)" = "true" ]; then
  WEB_P="$(leer_env WEB_PORT || true)"; WEB="http://127.0.0.1:${WEB_P:-80}"
  chequeo "web responde (/healthz)"                              curl -fsS "$WEB/healthz"
  chequeo "web sirve el front (/ trae el div raiz)"             bash -c "curl -fsS '$WEB/' | grep -q 'id=\"root\"'"
  chequeo "web: una ruta del front (/admin) devuelve el front"  bash -c "curl -fsS '$WEB/admin' | grep -q 'id=\"root\"'"
  chequeo "web -> GoTrue (/supabase/auth/v1/health)"             curl -fsS -H "apikey: $ANON" "$WEB/supabase/auth/v1/health"
  chequeo "web -> API (/supabase/rest/v1, capa publica)"         bash -c "[ \"\$(curl -s -o /dev/null -w '%{http_code}' -H 'apikey: $ANON' -H 'Accept-Profile: api' '$WEB/supabase/rest/v1/capa?limit=1')\" = 200 ]"
  chequeo "web -> servicio de procesos (invitacion invalida)"    bash -c "curl -s '$WEB/procesos/invitacion/verificar-no-existe' | grep -q invitacion_no_valida_o_vencida"
  chequeo "web NO publica Studio (/supabase/ -> 404)"            bash -c "[ \"\$(curl -s -o /dev/null -w '%{http_code}' '$WEB/supabase/')\" = 404 ]"
  chequeo "web NO publica el meta-servicio (/supabase/pg/)"      bash -c "[ \"\$(curl -s -o /dev/null -w '%{http_code}' '$WEB/supabase/pg/tables')\" = 404 ]"
  chequeo "web NO publica /procesos/docs ni /procesos/health"    bash -c "[ \"\$(curl -s -o /dev/null -w '%{http_code}' '$WEB/procesos/docs')\" = 404 ] && [ \"\$(curl -s -o /dev/null -w '%{http_code}' '$WEB/procesos/health')\" = 404 ]"
fi

echo ""
if [ "$FALLAS" -eq 0 ]; then echo "==> todo bien."; else echo "==> $FALLAS chequeo(s) fallaron."; exit 1; fi
