#!/usr/bin/env bash
# =============================================================================
# Тест восстановления из внешнего бэкапа (этап 9, D15).
#
# Зачем: бэкап, который никогда не восстанавливали — не бэкап. Скрипт делает
# честный прогон на чистом каталоге:
#   1) забирает последний restic-снимок во временный каталог (свежая копия, а не
#      локальные файлы);
#   2) находит в нём свежий `tutor-*.sqlite.gz`, распаковывает;
#   3) проверяет `PRAGMA integrity_check` и наличие/непустоту ключевых таблиц;
#   4) поднимает временный backend-контейнер с этой копией на чистом томе
#      (`--network none`, порт наружу не публикуется) и ждёт `GET /api/health`.
#
# Запуск по cron (раз в месяц, как требует D15):
#   0 5 1 * * cd /srv/tutor && ./scripts/restore-test.sh >> docker/volumes/backups/restore-test.log 2>&1
# Запуск вручную: ./scripts/restore-test.sh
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
BACKEND_IMAGE="${BACKEND_IMAGE:-english-tutor-backend}"
CONTAINER_NAME="tutor-restore-test-$$"
REMOTE_DATA="${ROOT_DIR}/docker/volumes/data"

if [ ! -f "$PASSWORD_FILE" ]; then
  echo "[$(date -Is)] ERROR: нет файла пароля restic: $PASSWORD_FILE" >&2
  exit 1
fi

sftp_command="ssh -i $SSH_KEY -o BatchMode=yes -o StrictHostKeyChecking=accept-new $SSH_HOST -s sftp"
restic_cmd() {
  restic -r "$REPOSITORY" --password-file "$PASSWORD_FILE" -o "sftp.command=$sftp_command" "$@"
}

TMP_DIR="$(mktemp -d /tmp/tutor-restore-test.XXXXXX)"
cleanup() {
  docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "[$(date -Is)] restore-test: забираем последний снимок из restic"
restic_cmd restore latest --tag tutor --host "$(hostname)" --target "$TMP_DIR"

SNAPSHOT_GZ="$(find "$TMP_DIR" -name 'tutor-*.sqlite.gz' | sort | tail -1 || true)"
if [ -z "$SNAPSHOT_GZ" ]; then
  echo "[$(date -Is)] ERROR: в снимке не найден ни один tutor-*.sqlite.gz" >&2
  exit 1
fi
echo "[$(date -Is)] restore-test: копия из снимка — ${SNAPSHOT_GZ#"$TMP_DIR"}"

DATA_COPY="$TMP_DIR/clean-volume"
mkdir -p "$DATA_COPY"
gunzip -c "$SNAPSHOT_GZ" > "$DATA_COPY/tutor.sqlite"

# integrity_check — на хосте (sqlite3 есть по runbook §0.1).
INTEGRITY="$(sqlite3 "$DATA_COPY/tutor.sqlite" 'PRAGMA integrity_check;')"
if [ "$INTEGRITY" != "ok" ]; then
  echo "[$(date -Is)] ERROR: integrity_check восстановленной копии: $INTEGRITY" >&2
  exit 1
fi

# Ключевые таблицы должны существовать; у непустых — ненулевые счётчики.
COUNTS="$(sqlite3 "$DATA_COPY/tutor.sqlite" "
  SELECT 'lexemes=' || count(*) FROM lexemes;
  SELECT 'cards=' || count(*) FROM cards;
  SELECT 'reviews=' || count(*) FROM reviews;
  SELECT 'essays=' || count(*) FROM essays;
  SELECT 'error_events=' || count(*) FROM error_events;
  SELECT 'migrations=' || count(*) FROM migrations;
")"
echo "[$(date -Is)] restore-test: integrity_check=ok, строки: $(echo "$COUNTS" | tr '\n' ' ')"
MIGRATIONS="$(sqlite3 "$DATA_COPY/tutor.sqlite" 'SELECT count(*) FROM migrations;')"
if [ "$MIGRATIONS" -lt 1 ]; then
  echo "[$(date -Is)] ERROR: в восстановленной БД нет таблицы migrations" >&2
  exit 1
fi

# Чистый том + временный backend без сети: проверяем, что приложение стартует
# на восстановленной БД и отвечает health-эндпоинтом.
if docker image inspect "$BACKEND_IMAGE" >/dev/null 2>&1; then
  echo "[$(date -Is)] restore-test: поднимаем временный backend на чистом томе"
  docker run -d --rm --name "$CONTAINER_NAME" \
    --network none \
    --env-file "$ROOT_DIR/docker/env" \
    -e DB_SQLITE_PATH=/data/tutor.sqlite \
    -e DB_SYNCHRONIZE=false \
    -v "$DATA_COPY:/data" \
    "$BACKEND_IMAGE" >/dev/null

  HEALTH=""
  for _ in $(seq 1 30); do
    if HEALTH="$(docker exec "$CONTAINER_NAME" wget -qO- http://127.0.0.1:3001/api/health 2>/dev/null)"; then
      break
    fi
    sleep 1
  done
  if [ -z "$HEALTH" ]; then
    echo "[$(date -Is)] ERROR: временный backend не ответил /api/health; логи:" >&2
    docker logs --tail=30 "$CONTAINER_NAME" >&2 || true
    exit 1
  fi
  echo "[$(date -Is)] restore-test: /api/health на чистом томе — $HEALTH"
  docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
else
  echo "[$(date -Is)] restore-test: образа $BACKEND_IMAGE нет — ограничились проверкой SQLite"
fi

echo "[$(date -Is)] OK: восстановление из внешнего бэкапа проверено"
