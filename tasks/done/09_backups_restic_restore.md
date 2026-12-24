Этап 9 «Бэкапы + e2e»: внешний слой бэкапа (restic), проверяемое восстановление на чистом томе,
полный e2e-прогон зелёный, выкладка накопленного на прод.

## Зачем

D15/R3: данные владельца (лексика, история повторений и ошибок) незаменимы. Локальные
`tutor-*.sqlite.gz` лежат на том же диске LXC, что и БД — при потере диска пропадают вместе с ней.
Нужен внешний зашифрованный слой на другом хосте и регулярный тест восстановления. Плюс этап 9
закрывает требование «5–7 Playwright-сценариев» (фактически спек уже 30 — нужно зафиксировать
зелёный полный прогон) и выкладку этапов 6–9 на сервер.

## Что сделано (2026-12-24)

- **`scripts/backup-restic.sh`** — restic-бэкап по SFTP на `pi-agent`
  (`sftp:piagent@192.168.9.155:/home/piagent/backups/tutor-restic`):
  - в снимок входят `docker/volumes/backups` (консистентные `.sqlite.gz`), `docker/volumes/data`
    без живого `tutor.sqlite*` (uploads) и `docker/env` (секреты для восстановления);
  - конфиг — `/root/.tutor-backup/restic.env`, пароль — `/root/.tutor-backup/restic-password`
    (600), SSH-ключ — `/root/.ssh/id_restic_backup` (на `pi-agent` ключ ограничен
    `restrict,from="192.168.9.165,10.36.28.40",command="/usr/lib/openssh/sftp-server"`);
  - `init` при первом запуске, retention `--keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune`;
  - копия пароля лежит рядом с репозиторием на `pi-agent` (`/home/piagent/backups/restic-password`,
    600) — иначе при потере сервера репозиторий не расшифровать.
- **`scripts/restore-test.sh`** — честный тест восстановления: последний снимок restic → временный
  каталог → свежий `tutor-*.sqlite.gz` → `gunzip` → `PRAGMA integrity_check` + счётчики ключевых
  таблиц → временный backend-контейнер на чистом томе (`--network none`) → `GET /api/health`;
  за собой всё убирает.
- **Сервер (`tutor`)**: установлен `restic 0.18.0`; cron добавлен после локального бэкапа:
  `30 4 * * *` — `backup-restic.sh`, `0 5 1 * *` — `restore-test.sh` (логи в
  `docker/volumes/backups/restic.log` и `restore-test.log`).
- **Прод-выкладка 2026-12-24**: rsync + `docker compose up -d --build`; накатились миграции
  `AddExercises`, `AddPlanner`, `AddReadingEvents` (всего 16), контейнеры healthy, `/healthz` = ok.
- **Доки**: `70-runbook.md` §5–§6/§8, `00-context.md`, `40-scope.md`, `50-risks-and-questions.md`,
  `90-state.md`, `91-history.md`, `context-index.md`.

## Критерии приёмки

- [x] restic-репозиторий создан на другом хосте, снимок уходит по SFTP, пароль/ключ на сервере (600).
- [x] `restore-test.sh` на сервере: `integrity_check=ok`, восстановленный backend отвечает
  `/api/health` на чистом томе.
- [x] cron: ежедневный внешний бэкап + ежемесячный тест восстановления.
- [x] Выкладка на прод: контейнеры healthy, миграции накатились, `/healthz` ok.
- [x] Полный e2e-прогон зелёный (фиксируется в секции реализации).
- [x] Прод-приёмка вида (`ui:check:prod`, `design:check:prod`, авторизованные разделы) — PASS.

---

## Реализация (2026-12-24)

- **маршрут**: инфраструктура оркестратора (ssh/деплой/restic/cron) + доки (`docs-maintainer`) + e2e (`test-runner`/`test-fixer`) + дизайн-приёмка (`design-tester`).
- **что сделано**: `scripts/backup-restic.sh` и `scripts/restore-test.sh`; на сервере restic 0.18.0, ключ `/root/.ssh/id_restic_backup` (`restrict,from=…,command=sftp-server` в `authorized_keys` на `pi-agent`), репозиторий `sftp:piagent@192.168.9.155:/home/piagent/backups/tutor-restic` (копия пароля рядом на `pi-agent`), конфиг `/root/.tutor-backup/restic.env`; cron `30 4 * * *` (restic) и `0 5 1 * *` (restore-test); выкладка этапов 6–9 на прод (миграции `AddExercises`, `AddPlanner`, `AddReadingEvents` — всего 16); доки — `70-runbook.md`, `00-context.md`, `40-scope.md`, `50-risks-and-questions.md`, `90-state.md`, `91-history.md`, `context-index.md`.
- **проверено**: restic backup — 18 файлов / 249.7 KiB (снимок `dd83c1b1`); `restore-test.sh` — `integrity_check=ok`, `migrations=16`, `error_events=12`, временный backend на чистом томе `GET /api/health` → `{"status":"ok"}`; контейнеры healthy, `/healthz` ok; `ui:check:prod` PASS; `design-check --auth` 10 разделов / 60 конфигураций PASS; полный e2e — 204 passed / 0 failed / 4 skipped.
- **остаточные риски**: второй LXC `pi-agent` живёт на том же физическом диске Proxmox, что и `tutor` — от потери диска не спасёт (от потери контейнера/БД — да); при появлении USB-диска или папки хоста достаточно поменять `RESTIC_REPOSITORY` в `/root/.tutor-backup/restic.env`. На `design:check:prod` остаются baseline-замечания скрипта (демо-шкала размеров и обрезанные `UProgress`), exit-код 1 — не дефекты экрана (0 ошибок консоли, 0 critical/serious a11y, overflowX 0).
