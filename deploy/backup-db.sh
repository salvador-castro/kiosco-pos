#!/usr/bin/env bash
# Backup diario de la base del kiosco a Google Drive (rclone). En el VPS no queda copia.
#
#   crontab -e  →  15 3 * * * $HOME/kiosco-pos/deploy/backup-db.sh >> $HOME/kiosco-backup.log 2>&1
#
# Requisitos (README, "Despliegue en el VPS"):
#   - ~/.pgpass con la contraseña del rol kiosco (chmod 600): la clave no va en la línea de comandos.
#   - un remoto de rclone a Drive (por defecto "drive"). La carpeta es SOLO para estos backups:
#     se borran los de más de KIOSCO_BACKUP_DIAS días.
set -euo pipefail

DB="${KIOSCO_DB:-kiosco}"
DB_USER="${KIOSCO_DB_USER:-kiosco}"
REMOTO="${KIOSCO_BACKUP_REMOTO:-drive:kiosco-pos/backups}"
DIAS="${KIOSCO_BACKUP_DIAS:-14}"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
archivo="$tmp/kiosco-$(date +%Y%m%d-%H%M).dump"

pg_dump --host=localhost --username="$DB_USER" --no-password --format=custom --no-owner \
  --file="$archivo" "$DB"
rclone copy "$archivo" "$REMOTO"
rclone delete "$REMOTO" --min-age "${DIAS}d" --include 'kiosco-*.dump'
echo "$(date '+%Y-%m-%d %H:%M:%S') ✔ $(basename "$archivo") ($(du -h "$archivo" | cut -f1)) → $REMOTO"
