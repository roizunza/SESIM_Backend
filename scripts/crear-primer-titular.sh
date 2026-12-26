#!/usr/bin/env bash
# Crea la PRIMERA cuenta de Administrador Titular de un ambiente nuevo (produccion incluida), sin SMTP y sin cuentas de
# prueba. Envuelve servicio-procesos/crear_primer_titular.py, que pide la contrasena por teclado (sin eco).
#
# Uso:   bash scripts/crear-primer-titular.sh "correo@dominio.gob.mx" "Nombre Apellido"
#
# - Debe correrse en una terminal interactiva (pide la contrasena dos veces). No la pases por argumentos ni la pegues en un chat.
# - Se niega a correr si ya hay un Administrador Titular activo (despues, las altas son por invitacion desde la plataforma).
# - Requiere el ambiente arriba (levantar.sh) y la imagen de servicio-procesos reconstruida despues del 25-dic-2026
#   (levantar.sh ya la reconstruye).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/_ambiente.sh

[ -f .env ] || { echo "Falta .env" >&2; exit 1; }
if [ "$#" -ne 2 ] || [ -z "$1" ] || [ -z "$2" ]; then
  echo 'Uso: bash scripts/crear-primer-titular.sh "correo@dominio.gob.mx" "Nombre Apellido"' >&2
  exit 2
fi
[ -t 0 ] || { echo "ABORTADO: necesito una terminal interactiva para pedir la contrasena (sin eco). No la pases por una tuberia." >&2; exit 1; }

# Sin -T: reserva TTY para que getpass funcione.
compose exec servicio-procesos python crear_primer_titular.py --correo "$1" --nombre "$2"
