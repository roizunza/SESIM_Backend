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
| `scripts/migrar.sh --hasta N`, `MIGRAR_HASTA=N` en `scripts/levantar.sh` | Migrar solo hasta la N (en servidor nuevo: `MIGRAR_HASTA=250`) para poder cargar las capas antes de la 251. |
| `db/cargador/capas_oficiales.txt`, `extraer_capas_geoportal01.py`, `cargar_capas_extraidas.py` | **Opción B**: extracción limpia (solo lectura) de capas (87 del catálogo + `DSin01/02` + `Nat07`), geometrías, vínculos y fichas desde geoportal01, y carga en INFOCAM con alineación del catálogo; sin personas, perfiles, dictámenes ni mediciones. |
| `servicio-procesos/crear_cuentas_temporales.py`, `scripts/crear-cuentas-temporales.sh` | **Temporal**: alta de las 6 cuentas de arranque (1 Titular, 1 Administrador, 2 Auditores, 2 Capturistas) sin SMTP, con `<clave_base>N`. |
| Etiqueta | «Base de datos» → «Documento técnico» en el selector de anexos del drawer «Datos» y en la guía del perfil. |

## 0 · [Tu PC] Revisar y confirmar los cambios (tú haces el commit)

El primer paquete (contenedor web, producción, primer Titular, bucket) ya está en `origin/main` (commit `583be59`). Este segundo paquete agrega la **Opción B** y las **cuentas temporales** (26-dic-2026):

```powershell
cd D:\SESIM\Back
git status
git diff --stat
# Agrega SOLO estos archivos (no uses 'git add -A': en tu carpeta hay otros archivos sin versionar, p. ej. los scripts de semaforizacion):
git add scripts/migrar.sh scripts/levantar.sh servicio-procesos/Dockerfile docs/despliegue-infocam.md db/cargador/capas_oficiales.txt db/cargador/extraer_capas_geoportal01.py db/cargador/cargar_capas_extraidas.py servicio-procesos/crear_cuentas_temporales.py servicio-procesos/pruebas/prueba_cuentas_temporales.py scripts/crear-cuentas-temporales.sh front/scripts/pruebas-b4p2-opcion-b-cuentas.test.mjs
git status --short    # lo que siga con '??' quedo fuera del commit a proposito
git update-index --chmod=+x scripts/crear-cuentas-temporales.sh
git ls-files -s scripts/crear-cuentas-temporales.sh   # debe empezar con 100755
git commit -m "Despliegue INFOCAM: migrar --hasta, extraccion y carga limpia de capas (opcion B), cuentas temporales de arranque"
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

## 3 · [VM INFOCAM] Levantar (hasta la migración 250)

```bash
cd ~/SESIM_Backend
MIGRAR_HASTA=250 bash scripts/levantar.sh
```

La primera vez tarda varios minutos (construye `db`, `servicio-procesos` y `web`). Orden interno: base de datos → servicios → espera del esquema `storage` → migraciones **hasta la 250** (`migrar.sh --hasta 250`) → verificación del bucket `evidencias` → resumen. Con `MIGRAR_HASTA=250` la base queda con la 099→250 aplicadas y **sin tocar la 251**, que necesita datos (ver 3.1). Más adelante, para aplicar la 251→265, basta `bash scripts/migrar.sh` (sin `--hasta`).

La llave `ANON_KEY` queda **dentro del paquete del front** (es pública por diseño, pero se fija al compilar). Si algún día regeneras claves, reconstruye la imagen: `docker compose -f docker-compose.sesim.yml --env-file .env build --no-cache web && docker compose -f docker-compose.sesim.yml --env-file .env up -d web`.

### 3.1 · Opción B (decidida): base limpia + carga de capas y geometrías desde geoportal01

**Por qué hace falta.** La **251** (`E4SegVial01/02 → DSin01/02`) exige que existan las capas `DSin01` y `DSin02` y que sus elementos en `core.capa_vector` coincidan en número y kilómetros con los de `E4SegVial01/02`. Ninguna migración crea esas capas ni los elementos del catálogo (se cargaron fuera de las migraciones). En una base vacía la 251 se detiene con `ERROR:  251: faltan capas …; no se cambia nada.`

**Qué archivos de origen hacen falta: ninguno nuevo.** La ruta B lee **directamente la base de geoportal01** (solo lectura). Los archivos originales (`Arquitectura de datos\data\capa_vector_atributos.csv.gz`, `data\GEOJSON`, `SESIM_dataset_2026-12-07\capas\DSin01.geojson` y `DSin02.geojson`) solo servirían para la ruta antigua (`cargar_geometrias_ciclo9.py`), que no se usa aquí.

**Qué se extrae y qué NO** (formato de extracción 2, autorizado por Rocío el 26-dic-2026):

* Capas: las 87 del catálogo (lista en `db/cargador/capas_oficiales.txt`, idéntica a la migración 212) más las **[extra]** que ninguna migración crea: `DSin01`, `DSin02` y **`Nat07`** («Curvas de nivel», INEGI 2024; ~79,478 elementos; 1 geometría de largo cero, defecto de origen). **`E1Det09` («Prueba migracion 252») NO viaja.**
* Sus elementos de `core.capa_vector` con su mismo id, los polígonos de `core.unidad_territorial_geom`, el historial `capa_version` de las capas [extra] **sin la columna de usuario** y los vínculos capa–indicador de las capas [extra] (`Nat07` hoy tiene 0).
* **Alineación del catálogo.** El cargador pone en las 87 capas del catálogo lo que hoy vive en geoportal01: `n_elementos`, `estatus`, `activo`, `metadatos_extra` (la ficha), `simbologia`, y (autorizado por Rocío el 27-dic-2026, tras ver el ensayo real) `titulo` y `proposito`. Solo toca las que difieren, en la misma transacción, y deja una fila en `core.capa_version` (sin usuario) con los campos alineados. En esta carga se esperan cambios en `E1Det01` (1,019 → 909 elementos) y en el estatus de 21 capas (`vigente_publico` en el público); la cifra real la imprime el ensayo.
* **No se alinean** `responsable`, `conjunto_datos`, `id_instrumento`, `archivo`, `grupos`, `nomenclatura`: el ensayo informa cuántas capas difieren en cada uno (bloque 4b). Si `tipo_geometria` o `srid_origen` difieren, el cargador aborta.
* **Nunca** se leen `auth.users`, `core.perfil`, invitaciones, dictámenes, mediciones, evidencias, hallazgos, rechazos, bitácora ni Storage; solo se cuentan y el conteo queda en `manifest.json`. Cualquier capa de geoportal01 que no esté en la lista queda fuera y se nombra en el manifiesto.

**Secuencia exacta**

1. **[VM INFOCAM]** Pasos 1–3 de esta guía: clonar, generar `.env`, y `MIGRAR_HASTA=250 bash scripts/levantar.sh`. Comprobar: `bash scripts/migrar.sh --estado` → *Aplicadas: 78* (24 de `initdb` + 54), la última es la 250; `bash scripts/verificar-bucket.sh` → OK.
2. **[geoportal01]** Actualizar el repositorio y extraer (solo lectura; la carpeta de salida debe ser nueva):

   ```bash
   cd ~/SESIM_Backend && git pull --ff-only origin main
   python3 db/cargador/extraer_capas_geoportal01.py --salida ~/extraccion_capas_infocam
   cd ~/extraccion_capas_infocam && sha256sum -c SHA256SUMS      # todo debe decir OK
   ```

   Al final imprime capas extraídas, elementos de `capa_vector` y «filas que se dejaron fuera sin leerlas». Anota esos números. Una extracción hecha con el extractor anterior (formato 1) no sirve: el cargador la rechaza.
3. **Llevar la carpeta de geoportal01 a svr-peotdu-app02 sin usar el disco de tu PC** (con las dos VPN encendidas):

   ```bash
   # [geoportal01]  un solo archivo es más fácil de verificar
   cd ~ && tar cf extraccion_capas_infocam.tar extraccion_capas_infocam && sha256sum extraccion_capas_infocam.tar
   ```

   ```powershell
   # [Tu PC]  PowerShell: la copia pasa por la memoria de tu PC, no se guarda. Pide primero la contraseña de geoportal01 y luego la de app02.
   scp -3 argeo_externo1@192.168.100.57:extraccion_capas_infocam.tar adm-app02@172.19.108.113:
   ```

   **Plan B** (si `scp -3` no existe o el servidor tiene desactivado SFTP). Usa `cmd` porque la tubería de PowerShell corrompe datos binarios; las dos contraseñas se piden casi a la vez:

   ```powershell
   cmd /c 'ssh argeo_externo1@192.168.100.57 "cat extraccion_capas_infocam.tar" | ssh adm-app02@172.19.108.113 "cat > extraccion_capas_infocam.tar"'
   ```

   Antes de usar tu PC, prueba si geoportal01 alcanza app02 directo (**[geoportal01]**: `timeout 5 bash -c '</dev/tcp/172.19.108.113/22' && echo alcanza`); si alcanza, `scp` desde geoportal01 evita tu PC. No instales llaves SSH en los servidores para esto: es un cambio de acceso. Verifica en la VM:

   ```bash
   # [VM INFOCAM]
   sha256sum extraccion_capas_infocam.tar          # debe ser igual al de geoportal01
   tar xf extraccion_capas_infocam.tar && cd extraccion_capas_infocam && sha256sum -c SHA256SUMS
   ```
4. **[VM INFOCAM]** Ensayo (no guarda nada) y, si cuadra, carga real:

   ```bash
   cd ~/SESIM_Backend
   python3 db/cargador/cargar_capas_extraidas.py --entrada ~/extraccion_capas_infocam             # ENSAYO: deshace al final
   python3 db/cargador/cargar_capas_extraidas.py --entrada ~/extraccion_capas_infocam --aplicar   # guarda (todo o nada)
   ```

   Se niega a correr si la última migración no es exactamente la 250, si `core.capa_vector` o `core.unidad_territorial_geom` ya traen filas, si falta alguna de las 87 capas o si `DSin01/02/Nat07` ya existen. Verifica por capa que lo cargado = lo extraído = `n_elementos` de geoportal01 = `n_elementos` de `core.capa` ya alineado, y muestra el **pronóstico de la 251** (elementos y km de `E4SegVial01/02` contra `DSin01/02`): deben salir iguales antes de seguir. Lee el bloque 4 (qué capas se alinearon) y el 4b (qué campos de ficha difieren y no se alinean) y **compáralos con lo que esperas** antes de usar `--aplicar`. Si algo no cuadra, aborta y no guarda nada.
5. **[VM INFOCAM]** Terminar las migraciones y verificar:

   ```bash
   bash scripts/migrar.sh              # aplica la 251 → 265
   bash scripts/migrar.sh --estado     # Aplicadas: 91   Pendientes: 0
   bash scripts/verificar.sh
   bash scripts/verificar-bucket.sh    # bucket 'evidencias' (migración 226)
   ```
6. **Rásters:** ver 3.2. El paso `--fase rasters` del cargador solo copia filas que existan en `rast.capa_raster` de geoportal01; hoy ahí no hay ninguna, así que **no se usa**.

**Qué no se llevó (a propósito).** `auth.users`, perfiles, invitaciones, dictámenes, mediciones, evidencias, bitácora previa (la auditoría automática de las capas cargadas queda como «sistema», sin usuario), capas que no están en la lista (p. ej. `E1Det09`).

### 3.2 · Los dos GeoTIFF (`DTp03` y `DTts03`): mudarlos, sin publicarlos todavía

Son rásters privados de CONEVAL 2021 (distancia tridimensional a la carretera pavimentada, en metros, y tiempo de traslado al centro de servicio más cercano, en minutos). Hoy **ningún componente los lee**: `rast.capa_raster` y `rast.capa_raster_clase` existen (migración 257) pero están vacías, sin permisos para `anon` ni `authenticated`, y no hay cargador, servicio de teselas ni soporte en el front. Para mostrarlos en la interfaz falta todo eso (ver el informe del 26-dic-2026). Mientras tanto se mudan los archivos para no dejar nada pendiente en la VM de Argeomática:

1. **[geoportal01]** Verificar que están íntegros contra el manifiesto del paquete y empacar solo lo oficial (nunca los `*-1.csv`):

   ```bash
   cd ~/carga_paquete/SESIM_dataset_2026-12-07
   awk -F, '$1 ~ /^rasters\/(R4_Distancia_CarrPav_CONEVAL_2021_EPSG4326\.tif|R04_TiempoCentroServicio_CONEVAL_2021_EPSG4326\.tif|rasters_parametros\.csv|DTp03_leyenda\.csv|DTts03_leyenda\.csv)$/ {gsub(/\r/,"",$3); print $3"  "$1}' MANIFIESTO_SHA256.csv > /tmp/rasters.sha256
   wc -l /tmp/rasters.sha256        # deben ser 5
   sha256sum -c /tmp/rasters.sha256  # 5 líneas con OK
   tar cf ~/rasters_sesim.tar rasters/R4_Distancia_CarrPav_CONEVAL_2021_EPSG4326.tif rasters/R04_TiempoCentroServicio_CONEVAL_2021_EPSG4326.tif rasters/rasters_parametros.csv rasters/DTp03_leyenda.csv rasters/DTts03_leyenda.csv
   cp /tmp/rasters.sha256 ~/rasters_sesim.sha256 && ls -l ~/rasters_sesim.tar ~/rasters_sesim.sha256
   ```
2. **[Tu PC]** Copiar sin guardar en tu disco (mismo método y plan B del paso 3.1.3), los dos archivos:

   ```powershell
   scp -3 argeo_externo1@192.168.100.57:rasters_sesim.tar adm-app02@172.19.108.113:
   scp -3 argeo_externo1@192.168.100.57:rasters_sesim.sha256 adm-app02@172.19.108.113:
   ```
3. **[VM INFOCAM]** Guardarlos **fuera de la raíz web** y de lo que montan los contenedores (el contenedor `web` solo sirve su carpeta interna; esta carpeta no se monta en ninguno), con permisos cerrados, y verificar:

   ```bash
   mkdir -p ~/rasters_sesim && chmod 700 ~/rasters_sesim
   tar xf ~/rasters_sesim.tar -C ~/rasters_sesim && cd ~/rasters_sesim
   sha256sum -c ~/rasters_sesim.sha256      # 5 líneas con OK (bytes esperados de cada .tif: 59,762,250)
   ls -l rasters/
   ```

No se registran en la base ni se montan en ningún contenedor hasta que se decida quién los ve y se escriba el servicio que los dibuje.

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

## 5 · [VM INFOCAM] Crear cuentas de arranque (sin SMTP, sin cuentas de prueba)

Elige **una** de las dos rutas (no las dos: ambas se niegan si ya hay un Titular activo).

### 5.A · Seis cuentas temporales (arranque decidido el 26-dic-2026)

```bash
cd ~/SESIM_Backend
bash scripts/crear-cuentas-temporales.sh
```

Pide una **clave base** dos veces por teclado (sin eco; mínimo 10 caracteres; sin espacios en los extremos; no puede ser un correo). Crea, en una sola operación todo-o-nada, estas seis cuentas (ámbito estatal) con la contraseña `<clave_base>` + su número:

| N | Correo | Rol |
|---|---|---|
| 1 | `sesimadmintitular@gmail.com` | Administrador Titular |
| 2 | `sesimadmin@gmail.com` | Administrador |
| 3 | `sesimauditor1@gmail.com` | Auditor |
| 4 | `sesimauditor2@gmail.com` | Auditor |
| 5 | `sesimcapturista1@gmail.com` | Capturista |
| 6 | `sesimcapturista2@gmail.com` | Capturista |

Ejemplo: si la clave base fuera `X`, la cuenta 3 entra con `X3`. Al terminar imprime solo la tabla **correo + rol + número**; la clave base **no se imprime, no se guarda en ningún archivo ni en el repositorio** y no pasa por argumentos ni variables de entorno. Se niega si ya existe un Administrador Titular activo o si alguno de los seis correos ya existe, y si GoTrue o la base fallan a la mitad retira lo creado (no queda nada a medias). No corre `seed_dev.py` (que se niega en producción) y no necesita correo. Debes tener `APP_ENV=produccion` en el `.env`.

Avisos de seguridad: **quien conozca una contraseña conoce las otras cinco** (solo cambia el número final); por eso estas cuentas son temporales. No las uses para datos reales más allá del arranque, no las compartas por chat ni por correo, y retira las de Gmail en cuanto INFOCAM entregue los correos institucionales.

**Paso limpio para dar de baja las temporales (cuando haya correos oficiales)**

1. Entra como Titular temporal (cuenta 1) → Administración → Usuarios/Invitaciones → emite una invitación al **Titular definitivo** (rol Administrador Titular). El enlace se muestra **una sola vez**; entrégalo por otro medio.
2. El Titular definitivo canjea la invitación (abre el enlace, fija su contraseña) y entra.
3. El Titular definitivo da de alta con invitaciones a las personas definitivas (Administrador, Auditores, Capturistas).
4. Una vez comprobado que cada persona definitiva entra, el Titular definitivo pulsa **«Dar de baja»** en cada cuenta temporal (las 6). La baja es **lógica**: el perfil queda inactivo y GoTrue bloquea el inicio de sesión; no se borra nada (la bitácora y las capturas hechas conservan su autor). Un Titular no puede darse de baja a sí mismo ni dar de baja al último Titular activo, por eso el Titular definitivo debe existir y estar activo antes de bajar la cuenta 1.
5. Los seis correos temporales quedan ocupados (no se pueden reutilizar para otra invitación); es lo esperado.
6. Comprobación **[VM INFOCAM]**: `docker exec supabase-db psql -U postgres -c "select u.email, p.rol, p.activo from core.perfil p join auth.users u on u.id = p.id_usuario order by p.rol, u.email"` — las 6 temporales deben decir `f` en `activo`. No verificado en el servidor real.

### 5.B · Un solo Titular con correo institucional (alternativa)

```bash
cd ~/SESIM_Backend
bash scripts/crear-primer-titular.sh "correo.institucional@campeche.gob.mx" "Nombre Apellido"
```

Pide la contraseña **dos veces por teclado** (sin eco; mínimo 10 caracteres; no puede ser el correo). Se niega si ya existe un Titular activo o el correo ya existe. Las demás personas se dan de alta con invitaciones desde la plataforma (el enlace de la invitación se muestra una sola vez en pantalla y se entrega por otro medio, porque no hay correo todavía).

## 6 · Pruebas en vivo

1. **[VM INFOCAM]** `curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1/healthz` → `200`. `curl -s http://127.0.0.1/supabase/ -o /dev/null -w "%{http_code}\n"` → `404`.
2. **[Tu PC]** navegador en `https://sesim.campeche.gob.mx/`: carga el portal público y el mapa (necesita Internet: ver «Dependencias externas»).
3. Entrar con el Titular creado en el paso 5 (cuenta 1 de 5.A, o la de 5.B) → Administración.
4. Cambiar la contraseña con la sesión abierta (funciona con `REQUIRE_REAUTHENTICATION=false`).
5. Emitir una invitación de prueba a otra cuenta propia, copiar el enlace, abrirlo en una ventana privada y canjearlo.
6. Subir un anexo (PDF, JPG o PNG de hasta 10 MB) a una medición: en el selector debe verse **«Documento técnico»**.
7. **[VM INFOCAM]** `docker compose -f docker-compose.sesim.yml --env-file .env logs --tail 30 web`: el token de la invitación debe aparecer como `[token]`, no completo.

Studio (administración de la base) no está publicado. Desde tu PC, con túnel SSH: `ssh -L 8000:127.0.0.1:8000 <usuario>@svr-peotdu-app02` y abre `http://localhost:8000` (usuario y contraseña: `DASHBOARD_USERNAME` y `DASHBOARD_PASSWORD` del `.env`).

## Respaldo externo en OneDrive institucional (PENDIENTE de confirmación de TI; no hay código de `rclone` todavía)

`scripts/respaldar.sh` guarda solo en `~/respaldos` del mismo servidor (retención de 30 días). Antes de configurar la copia externa conviene comprobar, **sin cambiar nada**, qué permite el servidor y el tenant:

```bash
# [VM INFOCAM]  solo lectura / conectividad
for h in login.microsoftonline.com gobcampeche-my.sharepoint.com graph.microsoft.com; do
  printf "%s  DNS: " "$h"; getent hosts "$h" | head -1 | cut -d' ' -f1 || echo FALLA
  printf "   HTTPS (cualquier codigo HTTP = hay salida): "; curl -sS -o /dev/null -m 10 -w "%{http_code}\n" "https://$h/" || echo "SIN SALIDA"
done
env | grep -i proxy | sed -E 's#//[^@/]*@#//***@#'     # ¿hay proxy? (oculta usuario y clave si traen)
command -v rclone age gpg; df -h ~; date -u
```

Preguntas para TI/INFOCAM antes de proponer cambios: tipo de enlace (ver o editar; cualquiera, organización o personas), si la cuenta tiene MFA y si es compartida, si se puede autorizar una aplicación (o `rclone`) en el tenant, si `app02` puede salir a Microsoft, si se permite guardar ahí respaldos con datos de producción, y frecuencia y retención deseadas. Los respaldos llevan hashes de contraseñas y evidencias: se cifrarían antes de subirlos (llave pública en el servidor, privada fuera), nunca en claro dentro de OneDrive.

## Limitaciones conocidas (pendientes de terceros, no se resolvieron aquí)

* **Sin SMTP**: la recuperación de contraseña por correo («olvidé mi contraseña», `/auth/v1/recover`) **no funciona** hasta que INFOCAM entregue un SMTP. Mientras tanto una contraseña olvidada solo se restablece con intervención de quien administra el servidor. Cuando lo entreguen: llenar `SMTP_*` en `.env`, poner `GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION=true` y `docker compose -f docker-compose.sesim.yml --env-file .env up -d auth`.
* **Cabeceras HSTS y CSP**: no se ponen en este Nginx; corresponden al Nginx externo de INFOCAM (que termina TLS). Pendiente de acordar.
* **Respaldos**: `scripts/respaldar.sh` guarda solo en el mismo servidor (`~/respaldos`). Falta destino fuera del servidor (OneDrive aún no disponible). Hasta entonces, una falla del disco pierde también los respaldos.
* **Dependencias externas del navegador**: el front carga la hoja de estilos de Leaflet desde `unpkg.com`, tipografías de Google Fonts y teselas base de ArcGIS Online. Los equipos de las personas usuarias necesitan Internet para ver bien el mapa; autoalojarlas es un cambio futuro.
* **Cuentas de prueba**: no se siembran en producción. El calendario de días inhábiles debe cargarlo el Administrador Titular; la persona publicadora definitiva está pendiente de la Secretaría.
* **Imágenes base** (`node:22-alpine`, `nginx:1.27-alpine`): se descargan de Docker Hub al construir; si INFOCAM bloquea Docker Hub la construcción falla y habría que pedir un espejo.
* **Supavisor** está declarado en el compose vendorizado pero `levantar.sh` no lo arranca; no uses `docker compose up` sin lista de servicios (intentaría publicar el 5432).

## Revertir (en tu PC, antes del commit; solo toca los archivos de este segundo paquete)

```powershell
git restore scripts/migrar.sh scripts/levantar.sh servicio-procesos/Dockerfile docs/despliegue-infocam.md     # archivos que ya existian: vuelven al ultimo commit
git clean -n db/cargador/capas_oficiales.txt db/cargador/extraer_capas_geoportal01.py db/cargador/cargar_capas_extraidas.py servicio-procesos/crear_cuentas_temporales.py servicio-procesos/pruebas/prueba_cuentas_temporales.py scripts/crear-cuentas-temporales.sh front/scripts/pruebas-b4p2-opcion-b-cuentas.test.mjs      # lista lo que borraria (sin borrar)
git clean -f db/cargador/capas_oficiales.txt db/cargador/extraer_capas_geoportal01.py db/cargador/cargar_capas_extraidas.py servicio-procesos/crear_cuentas_temporales.py servicio-procesos/pruebas/prueba_cuentas_temporales.py scripts/crear-cuentas-temporales.sh front/scripts/pruebas-b4p2-opcion-b-cuentas.test.mjs      # borra esos archivos nuevos (solo si estas segura)
```
