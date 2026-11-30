# archive/ — что здесь и почему

Здесь лежит то, что **сейчас не используется**, но сохранено как история:
удалять жалко (знания, конфиги), держать в корне — мешает.

Появилось по итогам ревизии 2026-11-30. Восстанавливать — только осознанно,
через `git log`/`git mv` обратно.

## `deploy/` — прежние схемы деплоя

Проект начинался как шаблон `vibecode-setup` с деплоем через **GitLab CI**
(сборка образов в Registry → pull на сервере), **ansible** (nginx-proxy + acme),
**SOPS+age** для секретов стендов и **blue-green** без простоя.

Сейчас (решение D16, `docs/tutor/10-decisions.md`) — один сервер, один домен,
`docker/compose.tutor.yml`, деплой `rsync` + `docker compose up -d --build`,
TLS — Caddy с DNS-01. Всё прежнее стало мёртвым кодом и вводило в заблуждение.

| Что | Зачем было |
|---|---|
| `gitlab-ci.yml` | пайплайн GitLab CI (проект переехал на GitHub, CI не используется) |
| `deploy.sh`, `ansible/` | полный деплой «с нуля» через ansible-роли |
| `docker/deploy_ci.sh`, `deployci-test.sh`, `deploy_local.sh` | CI-деплой: Registry + расшифровка env + SSH |
| `docker/Dockerfile.ci-deploy` | образ для CI-деплоя |
| `docker/docker-compose.prod.yml`, `docker-compose.nginx-proxy.yml`, `nginx/` | прод-compose с nginx-proxy/acme |
| `docker/deploy_0downtime.sh` | blue-green слоты, edge-nginx, переключение upstream |
| `envs/` (бывший `.envs/`) | per-env секреты, зашифрованные SOPS+age |
| `scripts-encrypt.sh`, `scripts-decrypt.sh`, `scripts-lint-remote-scripts.sh` | обслуживание SOPS и CI |
| `docker/docker-compose.yml` | dev-стек с Postgres (сейчас SQLite) |
| `docker/docker-compose.e2e.yml` | e2e в Docker (сейчас Playwright локально) |
| `docker/docker-compose.minio.yml` | локальный MinIO для S3 (модуль files на этапе 1 не используется) |

Внимание: в `envs/` — несекретные параметры стендов (`public.yaml`) и примеры
структуры секретов. Приватных ключей там нет (`.agekey` был gitignore).

## `docs/` — документация шаблона

| Файл | Что это |
|---|---|
| `README-vibesetup.md` | README исходного шаблона (Nuxt 3, nginx-proxy, ansible) |
| `AGENTS-vibesetup.md` | прежний большой гайд для агентов |
| `agent-setup-nodejs.md` | запуск шаблона без Docker на сервере |
| `GETTING_STARTED-vibesetup.md` | старт шаблона с нуля |
| `deployment-vibesetup.md` | Docker/порты/env шаблона |
| `ci-deployment-gitlab.md` | описание GitLab-пайплайна |
| `blue-green-deploy.md` | описание blue-green деплоя |
| `migration_env_crypt.md` | гайд по SOPS+age и переносу шифрованных env |

Актуальная документация проекта — `docs/tutor/` и `docs/areas/`
(см. `docs/context-index.md`).

## `tz/` — ранние проектные документы

Планы и отчёты преобразования «календаря встреч» в шаблон и тестовые прогоны
(2026-11). Историческая ценность, к текущему коду отношения не имеет.
