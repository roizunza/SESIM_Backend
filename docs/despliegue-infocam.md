# Despliegue en INFOCAM (`svr-peotdu-app02`) — guía paso a paso

Servidor limpio entregado por INFOCAM (Ubuntu 26.04.1, Docker 29.10.2, Compose 5.8.1, Git 2.53.0; sin Node.js, Nginx ni Apache en el
anfitrión; puertos 80, 443, 8000, 8080, 3000 y 5432 libres). Dominio: `https://sesim.campeche.gob.mx`; el TLS lo termina el Nginx externo
de INFOCAM, que reenvía a esta máquina.

Etiquetas: **[Tu PC]** = tu equipo con Windows (repositorio `D:\SESIM\Back`). **[VM INFOCAM]** = el servidor `svr-peotdu-app02`.
Nunca pegues contraseñas, llaves ni el contenido de `.env` en un chat ni en un correo.

## Qué cambió en el repositorio (sin tocar el DER ni migraciones ya aplicadas)

| Pieza | Qué hace |
|---|---|
| `front/Dockerfile`, `front/nginx/default.conf`, `front/.dockerignore` | Contenedor **web**: compila el front con Node y lo sirve con Nginx. El mismo Nginx reenvía `/supabase/{auth,rest,storage}/v1/` al gateway y `/procesos/{invitacion,capas}/` a `servicio-procesos`. Studio, `pg/`, `graphql`, `realtime`, `functions`, `auth/v1/admin`, `/procesos/docs` y `/procesos/health` NO se publican (404). |
| `docker-compose.sesim.yml` | Servicio `web` (puerto `WEB_PORT`, por omisión 80). |
| `docker-compose.sesim.override.yml` | En producción el gateway (Envoy, que además expone Studio) solo escucha en `127.0.0.1:8000`. |
| `env/produccion.env.example` | URLs de `sesim.campeche.gob.mx`, sin SMTP real (marcador `.invalid`), `GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION=false` **temporal**. |
| `scripts/levantar.sh`, `scripts/verificar.sh` | Levantan/verifican también `web`; tras migrar verifican el bucket `evidencias`; en producción abortan si el gateway no está en loopback. |
| `scripts/verificar-bucket.sh`, `scripts/reparar-bucket-evidencias.sh` | Comprueban el bucket de la migración 226 y, si falta, lo crean aplicando solo ese bloque de la 226 (sin editarla ni tocar `core.schema_migraciones`). |
| `servicio-procesos/crear_primer_titular.py`, `scripts/crear-primer-titular.sh` | Alta del primer Administrador Titular sin SMTP y sin cuentas de prueba. |
| Etiqueta | «Base de datos» → «Documento técnico» en el selector de anexos del drawer «Datos» y en la guía del perfil. |

## 0 · [Tu PC] Revisar y confirmar los cambios (tú haces el commit)

```powershell
cd D:\SESIM\Back
git status
git diff --stat
# Agrega SOLO estos archivos (no uses 'git add -A': en tu carpeta hay otros archivos sin versionar, p. ej. los scripts de semaforizacion):
git add docker-compose.sesim.override.yml docker-compose.sesim.yml docs/ambientes.md env front/scripts/pruebas-b3p2-datos-reales.test.mjs front/scripts/pruebas-b3p3-cierre-front.test.mjs front/src/components/perfiles/administradora/AdministradorLayout.jsx front/src/lib/sesim/datosMedicion.js scripts/levantar.sh scripts/verificar.sh servicio-procesos/Dockerfile docs/despliegue-infocam.md front/.dockerignore front/Dockerfile front/nginx front/scripts/pruebas-b4-despliegue-infocam.test.mjs scripts/crear-primer-titular.sh scripts/reparar-bucket-evidencias.sh scripts/verificar-bucket.sh servicio-procesos/crear_primer_titular.py servicio-procesos/pruebas/prueba_primer_titular.py
git status --short    # lo que siga con '??' quedo fuera del commit a proposito
# Los scripts nuevos deben quedar ejecutables en el repositorio (Windows no guarda ese permiso):
git update-index --chmod=+x scripts/verificar-bucket.sh scripts/reparar-bucket-evidencias.sh scripts/crear-primer-titular.sh
git ls-files -s scripts/verificar-bucket.sh scripts/reparar-bucket-evidencias.sh scripts/crear-primer-titular.sh   # deben empezar con 100755
git commit -m "Despliegue INFOCAM: contenedor web, produccion sin SMTP, primer Titular, verificacion del bucket de evidencias, etiqueta Documento tecnico"
git push origin main
git log -1 --oneline        # anota este numero de commit
```

## 1 · [VM INFOCAM] Comprobar el servidor y clonar

```bash
docker --version && docker compose version && git --version
docker ps                       # debe funcionar SIN sudo; si dice "permission denied", pide a INFOCAM agregar tu usuario al grupo docker
df -h /var/lib/docker           # espacio libre (las imágenes y la base crecen)
ss -ltn | grep -E ':(80|443|8000|8080|3000|5432)\b' || echo "puertos libres"

git clone <URL-del-repositorio> ~/SESIM_Backend
cd ~/SESIM_Backend
git log -1 --oneline            # debe ser el commit del paso 0
ls -l scripts/*.sh | head -40   # los .sh deben tener la x; si no: chmod +x scripts/*.sh
```

## 2 · [VM INFOCAM] Generar claves NUEVAS (nunca copies un `.env` de otro ambiente)

```bash
cd ~/SESIM_Backend
ls -a | grep -x .env && echo "YA HAY .env: no sigas, revísalo" || true
bash scripts/generar-claves.sh produccion       # crea .env desde env/produccion.env.example y genera las claves
chmod 600 .env
grep -c cambia_esto .env                        # debe dar 0 (si no, falta una clave; avisa antes de seguir)
# Solo valores NO secretos, para revisar:
grep -E '^(APP_ENV|WEB_PORT|WEB_BIND_ADDR|API_GW_BIND_ADDR|SITE_URL|SUPABASE_PUBLIC_URL|API_EXTERNAL_URL|ADDITIONAL_REDIRECT_URLS|DISABLE_SIGNUP|SMTP_HOST|GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION)=' .env
```

Guarda una copia del `.env` en el gestor de contraseñas institucional (fuera del servidor). **No vuelvas a correr `generar-claves.sh` después de que la base arrancó una vez**: `POSTGRES_PASSWORD` queda fijada en el volumen de datos.

Si INFOCAM necesita que la web escuche en otro puerto (por ejemplo, 8080), edita `WEB_PORT` en `.env` **antes** de levantar (o después, y corre `docker compose -f docker-compose.sesim.yml --env-file .env up -d web`). El Nginx externo debe reenviar a ese puerto de esta máquina.

## 3 · [VM INFOCAM] Levantar

```bash
cd ~/SESIM_Backend
bash scripts/levantar.sh
```

La primera vez tarda varios minutos (construye `db`, `servicio-procesos` y `web`). Orden interno: base de datos → servicios → espera del esquema `storage` → migraciones (`migrar.sh`) → verificación del bucket `evidencias` → resumen.

La llave `ANON_KEY` queda **dentro del paquete del front** (es pública por diseño, pero se fija al compilar). Si algún día regeneras claves, reconstruye la imagen: `docker compose -f docker-compose.sesim.yml --env-file .env build --no-cache web && docker compose -f docker-compose.sesim.yml --env-file .env up -d web`.

### 3.1 · ⚠ La migración 251 necesita datos que NO vienen en el repositorio (decisión pendiente)

La **251** (renumeración `E4SegVial01/02 → DSin01/02`) comprueba que existan las capas `DSin01` y `DSin02` y que sus elementos en `core.capa_vector` coincidan con los de `E4SegVial01/02`. Esas capas y los 490,224 elementos geográficos **no se crean con migraciones** (las capas `DSin*` no aparecen en ninguna migración anterior a la 251 y los elementos se cargan fuera de las migraciones: el cargador del Ciclo 9, `db/cargador/cargar_geometrias_ciclo9.py`, usa archivos que viven fuera del repositorio; de dónde salieron `DSin01/02` en geoportal01 no consta en el repositorio). En una base vacía, `levantar.sh` se detiene en la 251 con:

```
ERROR:  251: faltan capas (E4SegVial01, E4SegVial02, DSin01 o DSin02); no se cambia nada.
```

Qué pasa en ese caso (probado en una emulación local, ver el informe): quedan aplicadas la 099→250, la 251 no cambia nada (corre en una transacción), y al cargar los datos y volver a correr `bash scripts/migrar.sh` se aplican la 251→265. Pero **cómo llevar los datos a INFOCAM es una decisión tuya** (no la tomé):

* **Opción A — copia de la base de geoportal01.** Se respalda y se restaura la base completa (esquema + datos). Trae todo lo que ya existe, incluidas cuentas (`auth.users`) y perfiles de prueba, que habría que depurar antes de abrir al público. *No verificado.*
* **Opción B — base limpia + carga de datos.** Se migra hasta la 250, se cargan capas y elementos con el cargador y se migra el resto. Requiere los archivos de origen del cargador (`capa_vector_atributos.csv.gz` y los GeoJSON) y saber cómo se crearon `DSin01/02` en geoportal01. *No verificado.*

Hasta que decidas, el resto de esta guía (verificación, bucket, primer Titular, pruebas) se puede hacer con la base en el estado 099→250.

## 4 · [VM INFOCAM] Verificar

```bash
cd ~/SESIM_Backend
bash scripts/verificar.sh            # servicios, puertos, web, proxy y bucket
bash scripts/verificar-bucket.sh     # solo el bucket 'evidencias' (migración 226)
bash scripts/migrar.sh --estado      # aplicadas / pendientes
docker compose -f docker-compose.sesim.yml --env-file .env ps
```

Si el bucket falta o está mal configurado (pasa si el esquema `storage` aún no existía cuando corrió la 226):

```bash
bash scripts/reparar-bucket-evidencias.sh      # idempotente; vuelve a verificar al terminar
```

## 5 · [VM INFOCAM] Crear el primer Administrador Titular (sin SMTP, sin cuentas de prueba)

```bash
cd ~/SESIM_Backend
bash scripts/crear-primer-titular.sh "correo.institucional@campeche.gob.mx" "Nombre Apellido"
```

Pide la contraseña **dos veces por teclado** (sin eco; mínimo 10 caracteres; no puede ser el correo). Se niega si ya existe un Titular activo o el correo ya existe. No corre `seed_dev.py`, que se niega a correr en producción. Las demás personas se dan de alta con invitaciones desde la plataforma (el enlace de la invitación se muestra una sola vez en pantalla y se entrega por otro medio, porque no hay correo todavía).

## 6 · Pruebas en vivo

1. **[VM INFOCAM]** `curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1/healthz` → `200`. `curl -s http://127.0.0.1/supabase/ -o /dev/null -w "%{http_code}\n"` → `404`.
2. **[Tu PC]** navegador en `https://sesim.campeche.gob.mx/`: carga el portal público y el mapa (necesita Internet: ver «Dependencias externas»).
3. Entrar con el Titular creado en el paso 5 → Administración.
4. Cambiar la contraseña con la sesión abierta (funciona con `REQUIRE_REAUTHENTICATION=false`).
5. Emitir una invitación de prueba a otra cuenta propia, copiar el enlace, abrirlo en una ventana privada y canjearlo.
6. Subir un anexo (PDF, JPG o PNG de hasta 10 MB) a una medición: en el selector debe verse **«Documento técnico»**.
7. **[VM INFOCAM]** `docker compose -f docker-compose.sesim.yml --env-file .env logs --tail 30 web`: el token de la invitación debe aparecer como `[token]`, no completo.

Studio (administración de la base) no está publicado. Desde tu PC, con túnel SSH: `ssh -L 8000:127.0.0.1:8000 <usuario>@svr-peotdu-app02` y abre `http://localhost:8000` (usuario y contraseña: `DASHBOARD_USERNAME` y `DASHBOARD_PASSWORD` del `.env`).

## Limitaciones conocidas (pendientes de terceros, no se resolvieron aquí)

* **Sin SMTP**: la recuperación de contraseña por correo («olvidé mi contraseña», `/auth/v1/recover`) **no funciona** hasta que INFOCAM entregue un SMTP. Mientras tanto una contraseña olvidada solo se restablece con intervención de quien administra el servidor. Cuando lo entreguen: llenar `SMTP_*` en `.env`, poner `GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION=true` y `docker compose -f docker-compose.sesim.yml --env-file .env up -d auth`.
* **Cabeceras HSTS y CSP**: no se ponen en este Nginx; corresponden al Nginx externo de INFOCAM (que termina TLS). Pendiente de acordar.
* **Respaldos**: `scripts/respaldar.sh` guarda solo en el mismo servidor (`~/respaldos`). Falta destino fuera del servidor (OneDrive aún no disponible). Hasta entonces, una falla del disco pierde también los respaldos.
* **Dependencias externas del navegador**: el front carga la hoja de estilos de Leaflet desde `unpkg.com`, tipografías de Google Fonts y teselas base de ArcGIS Online. Los equipos de las personas usuarias necesitan Internet para ver bien el mapa; autoalojarlas es un cambio futuro.
* **Cuentas de prueba**: no se siembran en producción. El calendario de días inhábiles debe cargarlo el Administrador Titular; la persona publicadora definitiva está pendiente de la Secretaría.
* **Imágenes base** (`node:22-alpine`, `nginx:1.27-alpine`): se descargan de Docker Hub al construir; si INFOCAM bloquea Docker Hub la construcción falla y habría que pedir un espejo.
* **Supavisor** está declarado en el compose vendorizado pero `levantar.sh` no lo arranca; no uses `docker compose up` sin lista de servicios (intentaría publicar el 5432).

## Revertir (en tu PC, antes del commit; solo toca los archivos de este despliegue)

```powershell
git restore docker-compose.sesim.override.yml docker-compose.sesim.yml docs/ambientes.md env front/scripts/pruebas-b3p2-datos-reales.test.mjs front/scripts/pruebas-b3p3-cierre-front.test.mjs front/src/components/perfiles/administradora/AdministradorLayout.jsx front/src/lib/sesim/datosMedicion.js scripts/levantar.sh scripts/verificar.sh servicio-procesos/Dockerfile
git clean -n docs/despliegue-infocam.md front/.dockerignore front/Dockerfile front/nginx front/scripts/pruebas-b4-despliegue-infocam.test.mjs scripts/crear-primer-titular.sh scripts/reparar-bucket-evidencias.sh scripts/verificar-bucket.sh servicio-procesos/crear_primer_titular.py servicio-procesos/pruebas/prueba_primer_titular.py      # lista lo que borraria (sin borrar)
git clean -f docs/despliegue-infocam.md front/.dockerignore front/Dockerfile front/nginx front/scripts/pruebas-b4-despliegue-infocam.test.mjs scripts/crear-primer-titular.sh scripts/reparar-bucket-evidencias.sh scripts/verificar-bucket.sh servicio-procesos/crear_primer_titular.py servicio-procesos/pruebas/prueba_primer_titular.py      # borra esos archivos nuevos (solo si estas segura)
```
