#!/usr/bin/env bash
# Bloque 1 -- pruebas REALES contra GoTrue (las que ninguna prueba SQL puede hacer). Se corren en la VM, con el ambiente arriba.
#   G1  Una cuenta dada de baja no puede iniciar sesion NI renovar su sesion (banned_until, migraciones 125/126).
#   G2  Su pase de sesion vigente ya no abre datos (la base corta los permisos al instante), y al reactivarla vuelve a entrar.
#   G3  Recuperar contrasena: GoTrue manda el correo a Mailpit, con el enlace de verificacion y el regreso a /restablecer-contrasena.
#   G4  Una direccion de regreso que NO esta en la lista permitida no se respeta (cae en SITE_URL).
#   G5  GoTrue exige 10 caracteres: una contrasena de 9 se rechaza y una de 10 pasa (GOTRUE_PASSWORD_MIN_LENGTH).
#
# Requisitos: ambiente arriba (./scripts/levantar.sh), Mailpit arriba (docker start sesim_backend-mailpit-1), migrado hasta la 262,
# python3, curl. La contrasena del Titular se pide por teclado SIN eco (read -s): no se imprime ni se guarda. Las contrasenas de la cuenta
# de prueba se generan al azar y tampoco se imprimen. Los tokens se enmascaran.
#
# Deja UNA cuenta de prueba dada de baja (gotrue.b1.<fecha>@example.com): es la huella de la prueba. No toca cuentas reales.
# Uso:  ./scripts/pruebas-bloque1-gotrue.sh [correo-del-titular]
set -uo pipefail
cd "$(dirname "$0")/.."
source scripts/_ambiente.sh

[ -n "${GW:-}" ]      || { [ -f .env ] || { echo "Falta .env" >&2; exit 1; }; GW="http://localhost:$(leer_env API_GW_HTTP_PORT)"; }
[ -n "${PROC:-}" ]    || PROC="http://127.0.0.1:$(leer_env PROCESOS_PORT)"
[ -n "${ANON:-}" ]    || ANON="$(leer_env ANON_KEY)"
[ -n "${SITE_URL:-}" ] || SITE_URL="$(leer_env SITE_URL)"
MAILPIT="${MAILPIT:-http://localhost:8025}"
REDIR_OK="${SITE_URL%/}/restablecer-contrasena"
OK=0; MAL=0
pasa()  { echo "      => PASA";  OK=$((OK + 1)); }
falla() { echo "      => FALLA ($1)"; MAL=$((MAL + 1)); }
mask()  { local s="$1"; [ ${#s} -gt 12 ] && echo "${s:0:6}...${s: -4}" || echo "***"; }
jget()  { python3 -c 'import sys,json
try: d=json.load(sys.stdin)
except Exception: print(""); sys.exit()
for k in sys.argv[1].split("."):
    d = d.get(k) if isinstance(d,dict) else (d[int(k)] if isinstance(d,list) and k.isdigit() and int(k)<len(d) else None)
print("" if d is None else d)' "$1"; }
http() { curl -s -o /tmp/sesim_g.json -w '%{http_code}' "$@"; }
aleatoria() { printf 'Pb%s%s-aZ' "$(date +%s)" "$RANDOM"; }   # 10 o mas caracteres

TIT_CORREO="${1:-}"
[ -n "$TIT_CORREO" ] || read -rp "Correo del Administrador Titular: " TIT_CORREO
read -rsp "Contrasena de ese Titular (no se muestra): " TIT_PASS; echo
echo "==> pruebas de GoTrue, API: $GW  procesos: $PROC  Mailpit: $MAILPIT  SITE_URL: $SITE_URL"

echo ""; echo "[0] Preparacion: el Titular entra, invita y la persona de prueba canjea"
c="$(http "$GW/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H "Content-Type: application/json" \
  -d "$(python3 -c 'import json,sys;print(json.dumps({"email":sys.argv[1],"password":sys.argv[2]}))' "$TIT_CORREO" "$TIT_PASS")")"
unset TIT_PASS
T_TIT="$(jget access_token </tmp/sesim_g.json)"
echo "    login del Titular -> HTTP $c, token $(mask "$T_TIT")"
[ "$c" = 200 ] && [ -n "$T_TIT" ] && pasa || { falla "no entro el Titular"; echo "==> No se puede seguir."; exit 1; }

CORREO="gotrue.b1.$(date +%Y%m%d%H%M%S)@example.com"
CLAVE="$(aleatoria)"
c="$(http -X POST "$GW/rest/v1/rpc/fn_emitir_invitacion" -H "apikey: $ANON" -H "Authorization: Bearer $T_TIT" -H "Content-Type: application/json" \
  -d "{\"p_correo\":\"$CORREO\",\"p_rol\":\"capturista\"}")"
TOKEN_INV="$(jget token </tmp/sesim_g.json)"
echo "    invitacion para $CORREO -> HTTP $c"; [ "$c" = 200 ] && [ -n "$TOKEN_INV" ] && pasa || { falla "HTTP $c"; exit 1; }
c="$(http -X POST "$PROC/invitacion/canjear" -H "Content-Type: application/json" -d "{\"token\":\"$TOKEN_INV\",\"password\":\"$CLAVE\",\"nombre\":\"Prueba GoTrue B1\"}")"
ID_USUARIO="$(jget id_usuario </tmp/sesim_g.json)"
echo "    canje -> HTTP $c, id_usuario ${ID_USUARIO:-?}"; [ "$c" = 201 ] && [ -n "$ID_USUARIO" ] && pasa || { falla "HTTP $c"; exit 1; }
c="$(http -X POST "$PROC/invitacion/canjear" -H "Content-Type: application/json" -d '{"token":"x","password":"corta123","nombre":"X"}')"
echo "    canje con contrasena de 8 caracteres -> HTTP $c (esperado 422)"; [ "$c" = 422 ] && pasa || falla "HTTP $c"

c="$(http "$GW/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H "Content-Type: application/json" -d "{\"email\":\"$CORREO\",\"password\":\"$CLAVE\"}")"
T_NUEVO="$(jget access_token </tmp/sesim_g.json)"; REFRESH="$(jget refresh_token </tmp/sesim_g.json)"
echo "    la cuenta de prueba entra -> HTTP $c, token $(mask "$T_NUEVO"), refresh $(mask "$REFRESH")"
[ "$c" = 200 ] && [ -n "$REFRESH" ] && pasa || { falla "HTTP $c"; exit 1; }
n_antes="$(curl -s "$GW/rest/v1/capa?select=id&limit=1" -H "apikey: $ANON" -H "Authorization: Bearer $T_NUEVO" | python3 -c 'import sys,json;print(len(json.load(sys.stdin)))' 2>/dev/null || echo "?")"
echo "    con la cuenta activa, GET capa (limit 1) devuelve $n_antes fila(s)  [INFO: puede ser 0 si no hay capas vigentes]"

echo ""; echo "[G1/G2] Baja por la funcion: no entra, no renueva, el pase vigente ya no abre datos"
c="$(http -X POST "$GW/rest/v1/rpc/fn_dar_de_baja_usuario" -H "apikey: $ANON" -H "Authorization: Bearer $T_TIT" -H "Content-Type: application/json" -d "{\"p_id\":\"$ID_USUARIO\"}")"
echo "    baja -> HTTP $c (esperado 200)"; [ "$c" = 200 ] && pasa || falla "HTTP $c"
c="$(http "$GW/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H "Content-Type: application/json" -d "{\"email\":\"$CORREO\",\"password\":\"$CLAVE\"}")"
echo "    login despues de la baja -> HTTP $c  $(head -c 140 /tmp/sesim_g.json)"
[ "$c" != 200 ] && [ -z "$(jget access_token </tmp/sesim_g.json)" ] && pasa || falla "la cuenta dada de baja todavia inicia sesion (HTTP $c)"
c="$(http "$GW/auth/v1/token?grant_type=refresh_token" -H "apikey: $ANON" -H "Content-Type: application/json" -d "{\"refresh_token\":\"$REFRESH\"}")"
echo "    renovar la sesion con el refresh token anterior -> HTTP $c  $(head -c 140 /tmp/sesim_g.json)"
[ "$c" != 200 ] && [ -z "$(jget access_token </tmp/sesim_g.json)" ] && pasa || falla "la cuenta dada de baja todavia renueva sesion (HTTP $c)"
c="$(http "$GW/rest/v1/capa?select=id" -H "apikey: $ANON" -H "Authorization: Bearer $T_NUEVO")"
n_despues="$(python3 -c 'import sys,json;d=json.load(open("/tmp/sesim_g.json"));print(len(d) if isinstance(d,list) else "x")' 2>/dev/null || echo x)"
echo "    el pase vigente de antes, GET capa -> HTTP $c, filas: $n_despues (esperado 0 filas o rechazo)"
{ [ "$n_despues" = 0 ] || [ "$n_despues" = x ]; } && pasa || falla "el pase de una cuenta dada de baja todavia lee $n_despues fila(s)"
echo "    [no verificado aqui: cuanto dura el pase vigente = JWT_EXPIRY; la base lo corta igual, no depende de ese plazo]"

c="$(http -X POST "$GW/rest/v1/rpc/fn_reactivar_usuario" -H "apikey: $ANON" -H "Authorization: Bearer $T_TIT" -H "Content-Type: application/json" -d "{\"p_id\":\"$ID_USUARIO\"}")"
echo "    reactivacion -> HTTP $c (esperado 200)"; [ "$c" = 200 ] && pasa || falla "HTTP $c"
c="$(http "$GW/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H "Content-Type: application/json" -d "{\"email\":\"$CORREO\",\"password\":\"$CLAVE\"}")"
echo "    login despues de reactivar -> HTTP $c (esperado 200)"; [ "$c" = 200 ] && pasa || falla "HTTP $c"

echo ""; echo "[G3] Recuperar contrasena: correo en Mailpit con el enlace de verificacion"
c="$(http -X POST "$GW/auth/v1/recover?redirect_to=$REDIR_OK" -H "apikey: $ANON" -H "Content-Type: application/json" -d "{\"email\":\"$CORREO\"}")"
echo "    POST /auth/v1/recover -> HTTP $c (esperado 200)"; [ "$c" = 200 ] && pasa || falla "HTTP $c"
sleep 2
ENLACE="$(python3 - "$MAILPIT" "$CORREO" <<'PY'
import sys, json, re, urllib.request, urllib.parse
base, correo = sys.argv[1], sys.argv[2]
def get(u):
    with urllib.request.urlopen(u, timeout=10) as r: return json.load(r)
try:
    q = get(base + "/api/v1/search?query=" + urllib.parse.quote("to:" + correo))
    ms = q.get("messages") or []
    if not ms: print(""); sys.exit()
    m = get(base + "/api/v1/message/" + ms[0]["ID"])
    txt = (m.get("Text") or "") + " " + (m.get("HTML") or "")
    f = re.findall(r'https?://[^\s"\'<>]*verify[^\s"\'<>]*', txt.replace("&amp;", "&"))
    print(f[0] if f else "")
except Exception as e:
    print("")
PY
)"
echo "    enlace de verificacion en Mailpit: $([ -n "$ENLACE" ] && echo si || echo NO)"
[ -n "$ENLACE" ] && pasa || falla "no llego el correo a Mailpit ($MAILPIT) o no trae enlace de verificacion"
if [ -n "$ENLACE" ]; then
  echo "    enlace (token enmascarado): $(echo "$ENLACE" | sed -E 's/token=[^&]*/token=******/')"
  echo "$ENLACE" | grep -q "type=recovery" && pasa || falla "el enlace no es de tipo recovery"
  echo "$ENLACE" | grep -q "restablecer-contrasena" && pasa || falla "el enlace no regresa a /restablecer-contrasena"
  # Seguir el enlace SIN seguir la redireccion: GoTrue responde 303 con la sesion de recuperacion en el fragmento (#access_token=...).
  curl -s -o /dev/null -D /tmp/sesim_hdr.txt "$ENLACE"
  LOC="$(grep -i '^location:' /tmp/sesim_hdr.txt | head -n1 | tr -d '\r' | sed 's/^[Ll]ocation: *//')"
  echo "    la verificacion redirige a: $(echo "$LOC" | sed 's/#.*/#...(sesion de recuperacion)/')"
  case "$LOC" in "$REDIR_OK"*) pasa ;; *) falla "no redirige a $REDIR_OK" ;; esac
  T_REC="$(echo "$LOC" | sed -n 's/.*[#&]access_token=\([^&]*\).*/\1/p')"
  [ -n "$T_REC" ] && pasa || falla "la redireccion no trae access_token de recuperacion"

  echo ""; echo "[G5] GoTrue exige 10 caracteres (con la sesion de recuperacion)"
  c="$(http -X PUT "$GW/auth/v1/user" -H "apikey: $ANON" -H "Authorization: Bearer $T_REC" -H "Content-Type: application/json" -d '{"password":"Abcd1234x"}')"
  echo "    contrasena de 9 caracteres -> HTTP $c  $(head -c 150 /tmp/sesim_g.json)  (esperado 422)"
  [ "$c" = 422 ] && pasa || falla "GoTrue acepto/rechazo distinto a 422 (HTTP $c): revisa GOTRUE_PASSWORD_MIN_LENGTH en el contenedor auth"
  NUEVA="$(aleatoria)"
  c="$(http -X PUT "$GW/auth/v1/user" -H "apikey: $ANON" -H "Authorization: Bearer $T_REC" -H "Content-Type: application/json" -d "{\"password\":\"$NUEVA\"}")"
  echo "    contrasena de 10 o mas caracteres -> HTTP $c (esperado 200)"; [ "$c" = 200 ] && pasa || falla "HTTP $c  $(head -c 150 /tmp/sesim_g.json)"
  c="$(http "$GW/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H "Content-Type: application/json" -d "{\"email\":\"$CORREO\",\"password\":\"$NUEVA\"}")"
  echo "    entra con la contrasena nueva -> HTTP $c (esperado 200)"; [ "$c" = 200 ] && pasa || falla "HTTP $c"
  c="$(http "$GW/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H "Content-Type: application/json" -d "{\"email\":\"$CORREO\",\"password\":\"$CLAVE\"}")"
  echo "    la contrasena anterior ya no sirve -> HTTP $c (esperado 400)"; [ "$c" = 400 ] && pasa || falla "HTTP $c"
fi

echo ""; echo "[G4] Una direccion de regreso fuera de la lista permitida no se respeta"
# GoTrue no manda dos correos seguidos al mismo destino antes de ~1 minuto (GOTRUE_SMTP_MAX_FREQUENCY): se espera para no confundir
# el correo anterior con el nuevo.
ESPERA="${ESPERA_RECOVER:-65}"; echo "    esperando ${ESPERA} s por el limite de frecuencia de correos de GoTrue..."; sleep "$ESPERA"
c="$(http -X POST "$GW/auth/v1/recover?redirect_to=https://sitio-ajeno.example/robo" -H "apikey: $ANON" -H "Content-Type: application/json" -d "{\"email\":\"$CORREO\"}")"
echo "    recover con redirect_to ajeno -> HTTP $c"
sleep 2
ENLACE2="$(python3 - "$MAILPIT" "$CORREO" <<'PY'
import sys, json, re, urllib.request, urllib.parse
base, correo = sys.argv[1], sys.argv[2]
def get(u):
    with urllib.request.urlopen(u, timeout=10) as r: return json.load(r)
try:
    ms = (get(base + "/api/v1/search?query=" + urllib.parse.quote("to:" + correo)).get("messages") or [])
    m = get(base + "/api/v1/message/" + ms[0]["ID"])      # el mas reciente va primero
    txt = ((m.get("Text") or "") + " " + (m.get("HTML") or "")).replace("&amp;", "&")
    f = re.findall(r'https?://[^\s"\'<>]*verify[^\s"\'<>]*', txt)
    print(f[0] if f else "")
except Exception:
    print("")
PY
)"
if [ "$c" != 200 ]; then falla "recover respondio HTTP $c (¿limite de frecuencia? repite en 1 minuto)"
elif [ -z "$ENLACE2" ] || [ "$ENLACE2" = "$ENLACE" ]; then falla "no llego un correo NUEVO a Mailpit"
elif echo "$ENLACE2" | grep -q "sitio-ajeno"; then falla "GoTrue conservo la direccion ajena en el enlace: revisa ADDITIONAL_REDIRECT_URLS"
else echo "    el enlace NO conserva la direccion ajena"; pasa; fi

echo ""; echo "[fin] Se da de baja la cuenta de prueba para no dejarla activa"
c="$(http -X POST "$GW/rest/v1/rpc/fn_dar_de_baja_usuario" -H "apikey: $ANON" -H "Authorization: Bearer $T_TIT" -H "Content-Type: application/json" -d "{\"p_id\":\"$ID_USUARIO\"}")"
echo "    baja de $CORREO -> HTTP $c"
echo ""; echo "==> resultado: $OK pasan, $MAL fallan."
[ "$MAL" -eq 0 ]
