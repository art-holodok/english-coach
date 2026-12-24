#!/usr/bin/env bash
# =============================================================================
# Внешний слой бэкапа (этап 9): restic-репозиторий на другом хосте.
#
# Зачем: локальные `tutor-*.sqlite.gz` в `docker/volumes/backups` лежат на том же
# диске LXC, что и БД — при потере диска они пропадут вместе с ней (R3, D15).
# Restic кладёт зашифрованные снимки в отдельный репозиторий по SFTP на
# `pi-agent` (`192.168.9.155`, второй LXC на том же хосте Proxmox — отдельный
# диск и отдельная ОС). Когда появится USB-диск или папка хоста — достаточно
# поменять `RESTIC_REPOSITORY` в `/root/.tutor-backup/restic.env`.
#
# Что входит в снимок:
#   - `docker/volumes/backups` — консистентные .backup-копии SQLite (сам скрипт
#     пишет их ежедневно в 04:15, см. `scripts/backup-sqlite.sh`);
#   - `docker/volumes/data/uploads` — загруженные файлы (без живой БД: её
#     копировать на ходу нельзя, для этого `.backup`);
#   - `docker/env` — секреты стека (без них восстановленный бэкенд не поднять).
#
# Конфиг (создаётся на сервере, не в git): `/root/.tutor-backup/restic.env`
#   RESTIC_REPOSITORY=sftp:piagent@192.168.9.155:/home/piagent/backups/tutor-restic
#   RESTIC_PASSWORD_FILE=/root/.tutor-backup/restic-password
#   RESTIC_SSH_KEY=/root/.ssh/id_restic_backup
#
# Запуск по cron (после SQLite-бэкапа):
#   30 4 * * * cd /srv/tutor && ./scripts/backup-restic.sh >> docker/volumes/backups/restic.log 2>&1
# Запуск вручную: ./scripts/backup-restic.sh
# =============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG_FILE="${RESTIC_CONFIG_FILE:-/root/.tutor-backup/restic.env}"
if [ -f "$CONFIG_FILE" ]; then
  # shellcheck disable=SC1090
  source "$CONFIG_FILE"
fi

REPOSITORY="${RESTIC_REPOSITORY:-sftp:piagent@192.168.9.155:/home/piagent/backups/tutor-restic}"
PASSWORD_FILE="${RESTIC_PASSWORD_FILE:-/root/.tutor-backup/restic-password}"
SSH_KEY="${RESTIC_SSH_KEY:-/root/.ssh/id_restic_backup}"
SSH_HOST="${RESTIC_SSH_HOST:-piagent@192.168.9.155}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/docker/volumes/backups}"
DATA_DIR="${DATA_DIR:-$ROOT_DIR/docker/volumes/data}"
APP_ENV_FILE="${APP_ENV_FILE:-$ROOT_DIR/docker/env}"
KEEP_DAILY="${RESTIC_KEEP_DAILY:-14}"
KEEP_WEEKLY="${RESTIC_KEEP_WEEKLY:-8}"
KEEP_MONTHLY="${RESTIC_KEEP_MONTHLY:-12}"

if [ ! -f "$PASSWORD_FILE" ]; then
  echo "[$(date -Is)] ERROR: нет файла пароля restic: $PASSWORD_FILE" >&2
  exit 1
fi
if [ ! -f "$SSH_KEY" ]; then
  echo "[$(date -Is)] ERROR: нет SSH-ключа для restic: $SSH_KEY" >&2
  exit 1
fi

sftp_command="ssh -i $SSH_KEY -o BatchMode=yes -o StrictHostKeyChecking=accept-new $SSH_HOST -s sftp"

restic_cmd() {
  restic -r "$REPOSITORY" --password-file "$PASSWORD_FILE" -o "sftp.command=$sftp_command" "$@"
}

echo "[$(date -Is)] restic: $REPOSITORY"

# Репозиторий создаётся при первом запуске (пароль уже лежит в файле).
if ! restic_cmd cat config >/dev/null 2>&1; then
  echo "[$(date -Is)] restic: инициализируем новый репозиторий"
  restic_cmd init
fi

# Живые файлы SQLite не берём: консистентная копия — .backup в BACKUP_DIR.
restic_cmd backup \
  "$BACKUP_DIR" \
  "$DATA_DIR" \
  "$APP_ENV_FILE" \
  --tag tutor \
  --host "$(hostname)" \
  --exclude "$DATA_DIR/tutor.sqlite" \
  --exclude "$DATA_DIR/tutor.sqlite-wal" \
  --exclude "$DATA_DIR/tutor.sqlite-shm" \
  --exclude "$BACKUP_DIR/restic.log"

# Ротация: 14 дней, 8 недель, 12 месяцев + чистка неиспользуемых блоков.
restic_cmd forget \
  --tag tutor \
  --host "$(hostname)" \
  --keep-daily "$KEEP_DAILY" \
  --keep-weekly "$KEEP_WEEKLY" \
  --keep-monthly "$KEEP_MONTHLY" \
  --prune

echo "[$(date -Is)] OK: снимок в restic готов"
