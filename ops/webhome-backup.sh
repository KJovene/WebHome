#!/bin/sh
# Sauvegarde en ligne de la base SQLite de WebHome (à lancer sur le VPS, par cron).
#
#   ops/webhome-backup.sh <préfixe-uuid-coolify>
#   WEBHOME_UUID=<préfixe-uuid-coolify> ops/webhome-backup.sh
#
# Le conteneur est retrouvé par le préfixe de l'uuid de l'application Coolify (son nom change à chaque
# déploiement). Copie cohérente via better-sqlite3 `.backup()` dans /app/data/backups/webhome-AAAA-MM-JJ.db
# (dans le volume) ; les 7 plus récentes sont gardées.
set -eu

UUID="${1:-${WEBHOME_UUID:-}}"
if [ -z "$UUID" ]; then
  echo "usage: $0 <uuid-coolify>   (ou WEBHOME_UUID=<uuid>)" >&2
  exit 2
fi

C=$(docker ps -qf "name=^$UUID" | head -1)
if [ -z "$C" ]; then
  echo "webhome-backup: aucun conteneur en cours dont le nom commence par '$UUID'" >&2
  exit 1
fi

F="webhome-$(date -u +%F).db"
docker exec "$C" mkdir -p /app/data/backups
docker exec "$C" node -e "
const D = require('better-sqlite3');
const db = new D('/app/data/webhome.db', { readonly: true });
db.backup('/app/data/backups/$F').then(() => db.close(), (e) => { console.error(e); process.exit(1); });
"
docker exec "$C" sh -c "ls -1t /app/data/backups/webhome-*.db | tail -n +8 | xargs -r rm -f"
echo "webhome-backup: /app/data/backups/$F"
