# archive/ — что здесь и почему

Здесь лежит то, что **сейчас не используется**, но сохранено как история:
удалять жалко (знания, конфиги), держать в корне и в `docs/` — мешает: агент читает
`docs/` как источник истины и натыкается на устаревшие инструкции.

Ревизия: 2026-11-30. Восстанавливать — только осознанно, через `git log` / `git mv` обратно.

**Актуальная документация:** `README.md`, `agents.md`, `DESIGN.md`, `docs/tutor/`, `docs/areas/`,
`docs/testing.md`, `docs/context-index.md`.

## `vibesetup/` — документация шаблона `vibecode-setup`

Проект начинался как шаблон «Nest.js + Vue 3 SPA» с деплоем через GitLab CI, ansible,
nginx-proxy, SOPS+age и blue-green. Стек сменился на Nuxt 4 + Nuxt UI v4 + SQLite + Caddy
(решения D7, D13→D28, D16, D19), деплой — `rsync` + `docker compose up -d --build`
(см. `docs/tutor/70-runbook.md`). Всё ниже описывает прежний стек и **неприменимо к текущему**.

| Файл | Что это | Чем заменено сейчас |
|---|---|---|
| `README-vibesetup.md` | README исходного шаблона (порты 3000/5173, nginx-proxy, ansible) | `README.md`, `agents.md` |
| `GETTING_STARTED-vibesetup.md` | старт шаблона с нуля, docker-compose профили | `README.md` (быстрый старт), `docs/tutor/70-runbook.md` |
| `agent-setup-nodejs.md` | запуск шаблона на сервере без Docker (systemd/pm2/nohup) | Docker Compose, `docs/tutor/70-runbook.md` |
| `deployment-vibesetup.md` | Docker/порты/env шаблона, nginx-proxy, ansible | `docs/areas/env-vars.md`, `docs/tutor/70-runbook.md` |
| `ci-deployment-gitlab.md` | GitLab CI + SOPS+age | отменено D16 |
| `blue-green-deploy.md` | blue-green слоты, edge-nginx | отменено D16 (простой допустим) |
| `migration_env_crypt.md` | механика SOPS+age, миграция ключей | не используется, секреты — `docker/env` на сервере |
| `project-overview.md` | «архитектура» шаблона: Vue 3 SPA, hash-router, Tailwind 3, PostgreSQL prod | `docs/tutor/20-architecture.md`, `docs/areas/` |
| `subagents-summary.md` | прежняя сводка для субагентов (навигация + правила) | `agents.md` + `docs/context-index.md` |
| `backend-agents.md`, `frontend-agents.md` | гайды шаблона по `apps/*` (static serve, SPA fallback, `routeRules`-прокси, `pages/` без `app/`) | `docs/areas/backend-api-structure.md`, `docs/areas/frontend-structure.md` |
| `nuxt-migration.md` | гайд миграции Vite SPA → Nuxt 3 SSR (миграция выполнена) | текущий фронт описан в `docs/areas/frontend-structure.md` |

Единственное, что оттуда может пригодиться: `/api/version` (version + commit SHA) — уже описано
в `docs/areas/backend-api-structure.md`.

## `deploy/` — прежние схемы деплоя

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

Внимание: в `envs/` — несекретные параметры стендов (`public.yaml`) и примеры структуры секретов.
Приватных ключей там нет (`.agekey` был в gitignore).

## `tz/` — ранние проектные документы

| Файл | Что это |
|---|---|
| `structure.md` | **исходный промпт**, из которого выросла структура `docs/` (`context-index`, `areas/*`, `testing-guide`, `deployment`, `agents.md`) — отсюда и наследие в виде «доков шаблона» в `docs/` |
| `cleanup.md`, `cleanup-plan.md` | план превращения «календаря встреч» в шаблон + разбивка по агентам |
| `booking-service.md` | ТЗ на сервис бронирования (эпоха календаря) |
| `test-errors.md`, `test-fails.md`, `update-design-tests.md` | отчёты по e2e-падениям и правке тестов после редизайна (эпоха календаря) |

Историческая ценность, к текущему коду отношения не имеет.

## `lifespace/` — проектная документация предыдущего проекта

`lifespace_manager` (личный workspace: заметки, финансы, vault) — проект, из которого вырос
репетитор. Здесь живут решения D1–D16 и архитектура, на которые ссылается
`docs/tutor/10-decisions.md` («перенятые из lifespace»). Читать только для истории решений;
актуальное — `docs/tutor/`.
