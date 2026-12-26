# Imagen WEB de produccion del front de SESIM: compila con Node y sirve dist/ con Nginx.
# El servidor NO necesita Node ni Nginx instalados: todo vive en la imagen. Cero Vite en produccion.
#
#   docker compose -f docker-compose.sesim.yml --env-file .env build web      (lo hace scripts/levantar.sh)
#
# Etapa 1 (compilar). Variables de COMPILACION (el front las lee en import.meta.env al construir, no al correr):
#   VITE_SUPABASE_URL      "/supabase"  mismo origen que la pagina: Nginx lo reenvia al gateway (sin CORS ni puertos internos expuestos)
#   VITE_PROCESOS_URL      "/procesos"  idem, hacia servicio-procesos
#   VITE_SUPABASE_ANON_KEY ANON_KEY del .env del backend (clave PUBLICA: va dentro del JavaScript que baja el navegador).
#                          Obligatoria: la pasa docker-compose.sesim.yml desde ANON_KEY. Si se regeneran las claves hay que
#                          RECONSTRUIR la imagen (build --no-cache web), porque la clave queda grabada en los archivos compilados.
FROM node:22-alpine AS compilar
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG VITE_SUPABASE_URL=/supabase
ARG VITE_PROCESOS_URL=/procesos
ARG VITE_SUPABASE_ANON_KEY
# Sin la clave el front compilaria "sin backend" y fallaria en el navegador: mejor no construir.
RUN test -n "$VITE_SUPABASE_ANON_KEY" || { echo "ERROR: falta VITE_SUPABASE_ANON_KEY (build arg). Corre el build con el .env del backend: docker compose --env-file .env build web" >&2; exit 1; }
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL \
    VITE_PROCESOS_URL=$VITE_PROCESOS_URL \
    VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY
RUN npm run build

# Etapa 2 (servir). Solo dist/ + nginx: sin Node, sin codigo fuente, sin .env.
FROM nginx:1.27-alpine
COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=compilar /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
