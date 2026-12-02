#!/bin/sh
# Back up the Hourglass database from the running container into ./data/backups.
# Usage: scripts/backup.sh            (keeps the newest 14; set BACKUP_KEEP to change)
set -eu
cd "$(dirname "$0")/.."
docker compose exec -T -e BACKUP_KEEP="${BACKUP_KEEP:-14}" hourglass node server/dist/backup.js
