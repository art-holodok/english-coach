#!/usr/bin/env bash
# =============================================================================
# Бэкап SQLite персонального репетитора.
#
# Зачем: история лексики и повторений незаменима (R3). `.backup` — единственный
# корректный способ снять копию при активных записях (WAL); `cp` может дать
# битый файл. См. D15 в docs/tutor/10-decisions.md.
#
# Запуск вручную:   ./scripts/backup-sqlite.sh
# Запуск по cron:   15 4 * * * cd /srv/tutor && ./scripts/backup-sqlite.sh >> docker/volumes/backups/backup.log 2>&1
#
# Требует: docker compose, запущенный сервис backend (sqlite3 CLI внутри образа).
# =============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$ROOT_DIR/docker/compose.tutor.yml}"
# --env-file обязателен: compose ищет .env, а секреты лежат в docker/env.
ENV_FILE="${ENV_FILE:-$ROOT_DIR/docker/env}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/docker/volumes/backups}"
DB_PATH_IN_CONTAINER="${DB_PATH_IN_CONTAINER:-/data/tutor.sqlite}"
KEEP_DAYS="${KEEP_DAYS:-14}"

mkdir -p "$BACKUP_DIR"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="tutor-$STAMP.sqlite"
TARGET="/backups/$FILE"

compose() {
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

echo "[$(date -Is)] backup: /data/tutor.sqlite -> $TARGET"

# 1. Консистентная копия средствами SQLite (WAL-safe).
compose exec -T backend sqlite3 "$DB_PATH_IN_CONTAINER" ".backup '$TARGET'"

# 2. Проверка целостности копии — битый бэкап хуже отсутствующего.
INTEGRITY="$(compose exec -T backend sqlite3 "$TARGET" "PRAGMA integrity_check;")"
if [ "$INTEGRITY" != "ok" ]; then
  echo "[$(date -Is)] ERROR: integrity_check вернул: $INTEGRITY" >&2
  exit 1
fi

# 3. Сжатие.
gzip -f "$BACKUP_DIR/$FILE"
echo "[$(date -Is)] OK: $FILE.gz ($(du -h "$BACKUP_DIR/$FILE.gz" | cut -f1))"

# 4. Ротация локальных копий.
find "$BACKUP_DIR" -name 'tutor-*.sqlite.gz' -mtime "+$KEEP_DAYS" -print -delete

# 5. Внешний слой (restic на USB/хост Proxmox) — когда будет настроен (этап 9):
#    restic backup "$BACKUP_DIR" --tag tutor
# Отдельно и обязательно: раз в месяц проверять восстановление:
#    gunzip -c <file>.sqlite.gz > /tmp/restore.sqlite
#    sqlite3 /tmp/restore.sqlite "PRAGMA integrity_check; SELECT count(*) FROM lexemes;"
