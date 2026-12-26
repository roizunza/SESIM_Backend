#!/usr/bin/env bash
# TEMPORAL (26-dic-2026): crea las SEIS cuentas de arranque de INFOCAM (1 Titular, 1 Administrador, 2 Auditores, 2 Capturistas) sin SMTP y sin
# seed_dev.py. Envuelve servicio-procesos/crear_cuentas_temporales.py, que pide una CLAVE BASE por teclado (sin eco) y asigna <clave_base>1, <clave_base>2...
#
# Uso:   bash scripts/crear-cuentas-temporales.sh
#
# - Terminal interactiva obligatoria: la clave base no se pasa por argumentos, variables, archivos ni tuberias, ni se pega en un chat.
# - Se niega si ya hay un Administrador Titular activo o si alguno de los seis correos ya existe.
# - Es ALTERNATIVO a crear-primer-titular.sh (que crea solo el Titular): usa uno u otro, no los dos.
# - Requiere el ambiente arriba (levantar.sh) y la imagen de servicio-procesos reconstruida despues del 26-dic-2026 (levantar.sh ya la reconstruye).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/_ambiente.sh

[ -f .env ] || { echo "Falta .env" >&2; exit 1; }
[ -t 0 ] || { echo "ABORTADO: necesito una terminal interactiva para pedir la clave base (sin eco). No la pases por una tuberia." >&2; exit 1; }

# Sin -T: reserva TTY para que getpass funcione.
compose exec servicio-procesos python crear_cuentas_temporales.py
