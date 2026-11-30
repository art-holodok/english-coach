# English Coach — Agent Guide

## Architecture

**Monorepo** (npm workspaces): **Nuxt 4 frontend (SSR)** + **Nuxt UI v4 (Tailwind 4)**,
**NestJS backend**, SQLite, Playwright e2e. В проде — три контейнера в одной
compose-сети: `caddy` (единственная точка входа, TLS + reverse proxy), `frontend`
(Nuxt/Nitro, порт **3000**) и `backend` (Nest API, порт **3001**, наружу не смотрит).
Nuxt проксирует `/api/**` → backend через серверный роут (адрес берётся из
`runtimeConfig`, а не из сборки).

Особенности проекта (отличают его от исходного шаблона):

- **Один пользователь**, доступ только через ZeroTier, сервер наружу не публикуется
  (решения D16/D19 в `docs/tutor/10-decisions.md`).
- TLS — **Caddy + DNS-01 (DuckDNS)**, без nginx-proxy и без проброса :80 из интернета.
- Прод-стек — `docker/compose.tutor.yml`; деплой — `rsync` + `docker compose up --build`.
- Всё устаревшее (GitLab CI, ansible, SOPS, blue-green) — в `archive/`, не использовать.

```
english-coach/
├── apps/
│   ├── backend/               # NestJS API (/api/auth, /api/users, /api/files, /api/health)
│   │   ├── src/
│   │   │   ├── main.ts        # Entry: global prefix 'api', cookie-parser, порт 3001
│   │   │   ├── app.module.ts  # Root module, seed первого админа
│   │   │   ├── database/      # TypeORM: SQLite (dev synchronize / prod миграции)
│   │   │   ├── auth/          # JWT: login (cookie auth_token), me, logout
│   │   │   ├── health/        # GET /api/health (публичный healthcheck)
│   │   │   ├── files/         # S3: presigned upload/download (на этапе 1 не используется)
│   │   │   ├── users/         # CRUD пользователей (только admin)
│   │   │   ├── branding/      # GET /api/branding (title/subtitle/favicon из env)
│   │   │   ├── migrations/    # Baseline-миграция + npm-скрипты migration:*
│   │   │   └── env.ts         # Env loader (.env → .env.local override)
│   │   └── data/              # SQLite-файл в dev
│   └── frontend/              # Nuxt 4 + Nuxt UI v4 (код приложения в app/)
│       ├── nuxt.config.ts     # modules: @nuxt/ui; colorMode (cookie); icon; порт dev-сервера
│       ├── app/
│       │   ├── app.vue        # Брендинг (useHead) + NuxtLayout/NuxtPage
│       │   ├── app.config.ts  # Роли цветов (primary=brand) и дефолты компонентов
│       │   ├── assets/css/main.css  # Токены: @theme static, шрифты, палитра, --ui-radius
│       │   ├── pages/         # index, login, design (витрина), admin/{index,files}
│       │   ├── layouts/       # default.vue (шапка), admin.vue (сайдбар)
│       │   ├── composables/   # useApi, useAuth, useBranding, useThemeMode
│       │   ├── utils/         # datetime.ts (даты с фиксированной таймзоной)
│       │   ├── middleware/    # auth.ts, guest.ts
│       │   └── plugins/       # color-mode-ssr.ts (тема в SSR), pwa.client.ts
│       ├── server/routes/
│       │   ├── api/[...path].ts        # Прокси /api/** → backend (runtimeConfig)
│       │   └── manifest.webmanifest.ts # PWA-манифест из брендинга
│       └── public/            # favicon, sw.js, offline.html, icons/*.png
├── docker/
│   ├── compose.tutor.yml      # ПРОД: caddy + frontend + backend
│   ├── Dockerfile.frontend    # Nuxt build → Nitro server (3000)
│   ├── Dockerfile.backend     # Nest build (3001)
│   ├── caddy/                 # Caddyfile (DNS-01 DuckDNS, /healthz)
│   ├── env.tutor.example      # Шаблон прод-секретов (docker/env — gitignored)
│   └── volumes/               # данные и бэкапы на сервере (gitignored)
├── e2e/                       # Playwright e2e (CDP или headless по env)
├── scripts/
│   ├── design-check.mjs       # вид + доступность (axe): 3 ширины × 2 темы
│   ├── ui-check.mjs           # ошибки консоли/запросов, скриншоты
│   ├── gen-pwa-icons.mjs      # PNG-иконки PWA без внешних зависимостей
│   ├── backup-sqlite.sh       # бэкап SQLite (.backup + integrity_check + gzip)
│   ├── log-runner.mjs         # запуск сервиса с логом в logs/<name>.log
│   └── kill-service.mjs       # остановка сервиса по PID-файлу
├── docs/                      # документация; актуальное — docs/tutor/, docs/areas/
├── tasks/                     # очередь задач (tasks/index.md)
├── archive/                   # устаревшее (см. archive/README.md)
├── DESIGN.md                  # правила интерфейса — обязательны при UI-правках
├── package.json               # Root workspace, все скрипты
└── agents.md                  # ← This file
```

## Commands

### Dev (user runs these manually)

| Command | Description |
|---------|-------------|
| `npm run dev:backend:log` | Start backend with logging → `logs/backend.log` (PID in `logs/backend.pid`) |
| `npm run dev:frontend:log` | Start frontend with logging → `logs/frontend.log` (PID in `logs/frontend.pid`) |
| `npm run kill:backend` | Kill backend and its process tree (reads `logs/backend.pid`) |
| `npm run kill:frontend` | Kill frontend and its process tree (reads `logs/frontend.pid`) |

Log files rotate at 10 MB: `backend.log` → `backend.1.log` → … → `backend.5.log` (deleted).

### Agent: DO NOT start services (default rule)

The user runs `dev:*:log` and `kill:*` commands manually. **Do NOT start backend or frontend yourself** — ask the user to run the command (e.g. `npm run dev:backend:log`) if a service needs to be running.

**Exception**: If the user explicitly asks you to start/stop a service in their message, then you may run the command yourself.

When debugging a problem, read the logs instead:
- `logs/backend.log` — current backend log
- `logs/frontend.log` — current frontend log
- Логи деплоя — вывод `docker compose` на сервере (`ssh tutor`), отдельных файлов нет
- `logs/backend.pid` / `logs/frontend.pid` — process IDs (if present, the service is running)

### Build & Prod

| Command | Description |
|---------|-------------|
| `npm install` | Install all workspace deps |
| `npm run build:frontend` | Build Nuxt → `apps/frontend/.output/` (Nitro server) |
| `npm run build:backend` | Build Nest → `apps/backend/dist/` |
| `npm run build` | Both builds |
| `npm run typecheck` | `nuxt typecheck` + `tsc --noEmit` (оба workspace) |
| `npm run start:prod` | Production backend (Nest, 3001) — frontend отдельным процессом (Nitro) |
| `npm run test:e2e` | Run Playwright tests against running app |
| `npm run db:reset` | Reset DB (dev: drop + synchronize) |
| `npm run db:recreate` | Recreate DB (prod-prep: drop + миграции) |
| `npm run migration:run` | Накатить pending-миграции (TypeORM CLI) |
| `npm run migration:revert` | Откатить последнюю миграцию |
| `npm run migration:generate -- src/migrations/Name` | Сгенерировать миграцию из diff |
| `npm run ui:check:local` | Рендер страниц: ошибки консоли, упавшие запросы, скриншоты |
| `npm run design:check:local` | Вид + доступность: 3 ширины × 2 темы, axe-core (WCAG A/AA) |
| `npm run design:check:prod` | То же на проде (резолв домена на LAN-IP) |

### Деплой на сервер (прод)

Сервер — LXC `en-coach-app` (192.168.9.165, `ssh tutor`), код в `/srv/tutor`,
стек — `docker/compose.tutor.yml`. Цикла CI нет: деплой = копирование кода + пересборка.

```bash
# 1) из корня репозитория
rsync -az --exclude .git --exclude node_modules --exclude .nuxt --exclude .output \
  --exclude docker/env --exclude docker/volumes \
  -e 'ssh -o BatchMode=yes' ./ tutor:/srv/tutor/

# 2) на сервере
ssh tutor 'cd /srv/tutor/docker && docker compose --env-file env -f compose.tutor.yml up -d --build'
```

Важно: `--env-file env` обязателен (секреты лежат в `docker/env`, а не в `.env`).
Простой при пересборке принят осознанно (D16), blue-green нет.
Проверка после деплоя: `curl --noproxy '*' https://en-coach.duckdns.org/healthz`
и `npm run design:check:prod` (из корня репозитория).

Подробности, приёмка и разбор проблем — `docs/tutor/70-runbook.md`.

## Environment Variables

Прод-секреты живут в **`docker/env`** на сервере (gitignored, права 600);
шаблон — `docker/env.tutor.example`. Compose читает его через `--env-file env`.
Значения в контейнер backend попадают из этого же файла, поэтому `BRAND_TITLE`,
`ADMIN_*`, `JWT_SECRET`, `DUCKDNS_TOKEN` правятся там, а не в `apps/backend/.env`.

### Backend (`apps/backend/.env`)

**`.env.local` (не под версионным контролем)** переопределяет значения из `.env`. Создаётся рядом с `.env`, игнорируется git (корневой `.gitignore`: `.env.local`, `.env.*.local`). Сюда кладут локальные креды (S3/MinIO и т.п.). Шаблон: `apps/backend/.env.local.example`. Внешнее окружение (прод-контейнер, systemd) имеет наивысший приоритет — dotenv его не перезаписывает.

| Variable | Default | Description |
|----------|---------|-------------|
| `DB_TYPE` | `sqlite` | `sqlite` or `postgres` |
| `DB_SYNCHRONIZE` | `true` | `true` = synchronize (dev), `false` = migrations (prod) |
| `DB_SQLITE_PATH` | `./data/database.sqlite` | SQLite file path |
| `DB_HOST` | `localhost` | PostgreSQL host |
| `DB_PORT` | `5432` | PostgreSQL port |
| `DB_USERNAME` | `postgres` | PostgreSQL user |
| `DB_PASSWORD` | `postgres` | PostgreSQL password |
| `DB_DATABASE` | `app_db` | PostgreSQL database name |
| `PORT` | `3001` | Backend (внутренний API) port (переопределяется в `.env.local`) |
| `JWT_SECRET` | `dev-secret-change-me` | **Change in production!** |
| `ADMIN_LOGIN` | `admin` | First admin (empty DB only) |
| `ADMIN_PASSWORD` | `admin` | First admin (empty DB only) |
| `CORS_ORIGIN` | `http://localhost:3000` | CORS allowed origins (Nuxt-origin) |
| `COOKIE_SECURE` | (empty) | Cookie-auth: secure=true в проде (HTTPS). Auto: false в dev. |
| `S3_ENDPOINT` | (empty) | S3-совместимое хранилище endpoint (напр. `https://s3.amazonaws.com`, MinIO) |
| `S3_PUBLIC_URL` | = `S3_ENDPOINT` | Endpoint для presigned-URL'ов (публичный домен, если отличается) |
| `S3_REGION` | `us-east-1` | Регион S3 |
| `S3_BUCKET` | (empty) | Имя бакета |
| `S3_ACCESS_KEY` | (empty) | Access key id |
| `S3_SECRET_KEY` | (empty) | Secret access key |
| `S3_KEY_PREFIX` | (empty) | Префикс-папка для рандомных ключей (напр. `uploads/`) |
| `S3_UPLOAD_EXPIRES` | `600` | Срок действия presigned PUT, сек |
| `S3_DOWNLOAD_EXPIRES` | `86400` | Срок действия presigned GET, сек |
| `S3_FORCE_PATH_STYLE` | `true` | `forcePathStyle` для S3Client (true для MinIO/самохоста) |

### Frontend (`apps/frontend/.env`)

Порты обоих сервисов задаются через `PORT` в `apps/<service>/.env.local`
(переопределяет `.env`; шаблон — `.env.local.example` в папке сервиса). При смене
порта backend обновите и `NUXT_API_BASE` у frontend (и наоборот — `CORS_ORIGIN` у backend).

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | Порт dev-сервера frontend (nuxt dev; только для dev — в проде используется `NITRO_PORT`) |
| `NUXT_PUBLIC_API_BASE` | `/api` | Клиентский base (через Nitro прокси) |
| `NUXT_API_BASE` | `http://localhost:3001/api` | Серверный base при SSR (прямой fetch к backend) |

### E2E (`e2e/.env`)
| Variable | Default | Description |
|----------|---------|-------------|
| `BROWSER_PORT` | `9222` | Chrome remote debugging port |
| `REMOTE_CHROME_HOST` | `localhost` | Chrome host for CDP |
| `E2E_BASE_URL` | `http://localhost:3000` | App URL (Nuxt SSR edge) |
| `E2E_API_URL` | `http://localhost:3001/api` | API URL (backend Nest) |

**REMOTE_DEBUGGING_URL** is derived: `http://${REMOTE_CHROME_HOST}:${BROWSER_PORT}`

## Key Design Decisions

1. **Два сервиса + edge**: frontend (Nuxt 4 SSR/Nitro, 3000) + backend (Nest API, 3001, внутренний), вход — Caddy (443). Прокси `/api/**` реализован серверным роутом `server/routes/api/[...path].ts`: адрес backend читается из `runtimeConfig` в момент запроса (routeRules «запекали» его при сборке). Nest не раздаёт статику — чистый API. См. `docs/areas/frontend-structure.md`.

2. **API prefix**: `setGlobalPrefix('api')` + `@Controller('auth')` / `@Controller('users')` — все API routes на `/api/*`.

3. **Database**: TypeORM, по умолчанию SQLite (dev и прод, файл в volume). Два режима: dev — `synchronize: true`, прод — миграции (`DB_SYNCHRONIZE=false`, `migrationsRun: true`). Postgres-коннектор остался в коде как опция, но в проде не используется. CLI: `migration:generate/run/revert`, `db:recreate`.

4. **E2E via CDP**: Tests connect to an already-running Chrome via `connectOverCDP`. No headless browser — tests run in your actual browser. Launch Chrome with `--remote-debugging-port=9222`.

5. **Playwright fixtures**: Custom `connectedBrowser` and `connectedPage` fixtures manage the CDP connection. Pages ARE closed after each test to keep the browser clean.

6. **JWT Auth (cookie + Bearer)**: httpOnly cookie `auth_token` (ставит `/api/auth/login`) **И** Bearer-заголовок — обратно-совместимо. Guard `@UseGuards(JwtAuthGuard)` принимает оба. 24h expiry. `POST /api/auth/logout` чистит cookie.

7. **Role-based access**: Roles `admin` and `user`. Only `admin` can CRUD users.

8. **Роутинг и тема (Nuxt 4)**: file-based routing, real history (`/admin`, `/login`), публичная часть — SSR (`useAsyncData`/`useHead`). Тема — cookie `nuxt-color-mode` + класс `light/dark` на `<html>` уже в SSR (`plugins/color-mode-ssr.ts`); в компонентах используется `useThemeMode()`, а не `useColorMode()` (на сервере значение ещё не разрешено).

9. **Дизайн-система**: Nuxt UI v4 (MIT) + токены. Экраны не задают цвета/отступы вручную: слой 1 — `app/assets/css/main.css` (`@theme static`, иначе Tailwind 4 вырезает оттенки и тёмная тема ломается), слой 2 — `app/app.config.ts` (роли `primary=brand`, `neutral=slate`, дефолты), слой 3 — страницы. Правила и грабли — `DESIGN.md`; витрина — `/design`; проверка — `npm run design:check:local`.

10. **Seeding**: First admin created automatically on empty DB (from `ADMIN_LOGIN` / `ADMIN_PASSWORD` env vars).

## API Endpoints

### Auth

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/auth/login` | Login → `{ access_token }` + ставит httpOnly cookie `auth_token` |
| GET | `/api/auth/me` | Current user (JWT из cookie или Bearer) |
| PATCH | `/api/auth/password` | Change password (JWT required) |
| POST | `/api/auth/logout` | Clears httpOnly cookie `auth_token` |

### Users

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/users` | All users (admin only) |
| GET | `/api/users/:id` | Single user (admin only) |
| POST | `/api/users` | Create user (admin only) |
| PATCH | `/api/users/:id` | Update user (admin only) |
| DELETE | `/api/users/:id` | Delete user (admin only) |
| GET | `/api/users/count` | User count (public, no auth) |
| GET | `/api/health` | Public healthcheck (`health/health.controller.ts`) — для compose-healthcheck'ов и деплоя |
| GET | `/api/version` | Version + commit SHA (public, проверка деплоя) |

### Files

Все эндпоинты под JWT. `fileKey` передаётся через query (`?fileKey=...`) для поддержки ключей со слэшами. Прямая загрузка — multipart-поле `file`.

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/files` | Список файлов (фильтр `search` по fileKey, пагинация `limit`/`offset`) → `{ items, total }` (JWT) |
| POST | `/api/files` | Прямая загрузка файла (multipart `file`) → `{ fileKey, fileId }` (создаёт `FileEntity`, `inStorage=true`) |
| POST | `/api/files/presigned-upload` | Запрос presigned PUT-URL (создаёт `FileEntity`, `inStorage=false`, без объекта-маркера) → `{ url, fileKey, fileId }` |
| POST | `/api/files/update-meta` | Подтянуть size/contentType из `headObject`, поставить `inStorage=true` |
| GET | `/api/files/presigned-url?fileKey=&disposition=&expiresIn=&filename=` | Presigned GET-URL → `{ url }` |
| GET | `/api/files/stream?fileKey=` | Стрим файла (`inline` Content-Disposition) |
| GET | `/api/files/download?fileKey=` | Скачивание файла (`attachment` Content-Disposition) |
| DELETE | `/api/files?fileKey=` | Удалить объект в S3 + запись в БД |

## Docker

Прод-стек — один compose-файл: `docker/compose.tutor.yml` (проект `english-tutor`).

```bash
# на сервере (обязателен --env-file: секреты в docker/env, а не в .env)
cd /srv/tutor/docker
docker compose --env-file env -f compose.tutor.yml up -d --build
docker compose --env-file env -f compose.tutor.yml ps        # health статусы
docker compose --env-file env -f compose.tutor.yml logs -f caddy
```

Состав: `caddy` (порты 80/443, лимит 128 МБ, healthcheck на admin-API :2019),
`frontend` (3000, лимит 512 МБ, healthcheck `/`), `backend` (3001, лимит 512 МБ,
healthcheck `/api/health`, volumes: `./volumes/data` — SQLite, `./volumes/backups`).
Сети: `app-net` (внутренняя) и `agent-net` (задел под pi-worker, этап 6).
`docker.sock` ни в один контейнер не монтируется (D19).

Dockerfile'ы (split, multi-stage):
- **`Dockerfile.frontend`**: deps → `nuxt build` → production (Nitro, 3000).
  Копируем из стадии deps **весь `/app`**: npm в workspace раскладывает часть
  пакетов (`@nuxt/ui`) в `apps/frontend/node_modules` — иначе сборка падает
  с `NUXT_B8017`.
- **`Dockerfile.backend`**: deps → `nest build` → production (3001, SQLite-драйвер).

Устаревшие схемы (dev-compose с Postgres, e2e в Docker, MinIO, blue-green,
nginx-proxy) перенесены в `archive/deploy/docker/` — см. `archive/README.md`.

## Writing E2E Tests

Tests import from `../fixtures` (NOT from `@playwright/test` directly):

```typescript
import { test, expect } from '../fixtures';
const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

test('example', async ({ connectedPage }) => {
  await connectedPage.goto(`${BASE_URL}/`);
  // Use full URLs — baseURL doesn't apply with CDP connected pages
  expect(await connectedPage.locator('h1').first().textContent()).toContain('VibeSetup UI');
});
```

History-роутинг (без `#`): URL как `/admin`, `/login`. Cookie-auth: Playwright context хранит cookie после `POST /api/auth/login` автоматически.

You do not need to run e2e test after every change. Only when user asks you

## Browser Work: Delegate to Subagent

**NEVER call `chrome_devtools_*` tools directly.** All browser work (navigation, screenshots, DOM inspection, console logs, network requests, performance tracing) MUST be delegated to the `browser-checker` subagent via the `subagent` tool.

```typescript
// ✅ Correct — delegate to subagent
subagent({
  agent: "browser-checker",
  task: "Navigate to http://localhost:3000 and take a screenshot"
})

// ❌ WRONG — never call chrome_devtools_* directly
chrome_devtools_navigate_page({ url: "http://localhost:3000" })
```

## Subagents

Project-local subagents (stored in `.pi/agents/`). Call with `@<name> <message>`.

| Subagent | Invoke | When to use |
|----------|--------|-------------|
| `browser-checker` | `@browser-checker проверь страницу` | **All browser work** — navigation, screenshots, console logs, DOM inspection, network analysis. Never call chrome_devtools_* tools yourself; delegate to this subagent. |
| `docs-maintainer` | `@docs-maintainer обнови docs` | **After any code changes** — compares code with `docs/` and updates affected doc files. Use with a description of what changed, or without one to auto-detect drift. |
| `test-runner` | `@test-runner запусти тесты` | **Run e2e tests and return a compact report** — all tests, a specific file, or filtered by pattern. Returns pass/fail summary with error details. Does NOT fix code — only reports. |
| `test-fixer` | `@test-fixer почини тесты` | **Fix broken e2e tests** — runs the test, analyzes the error, fixes the root cause in code, re-runs, and returns the final report. Use after `test-runner` identifies failures. |

### browser-checker workflow

```text
User: проверь как выглядит публичная страница
Agent: subagent({ agent: "browser-checker", task: "Navigate to http://localhost:3000, take screenshot of public page" })
Subagent: opens browser → takes screenshot → checks console → reports findings
```

### docs-maintainer workflow

```text
User: добавь новый эндпоинт POST /api/users/import
Agent: <implements the endpoint>
User: @docs-maintainer обнови docs
Subagent: reads new code → updates docs/areas/backend-api-structure.md → lists changes
```

Without a description the subagent reads the code itself and compares it with existing docs.

### test-runner workflow

```text
User: запусти e2e тесты
Agent: subagent({ agent: "test-runner", task: "Запусти все e2e тесты и верни отчёт" })
Subagent: npx playwright test → reads output → returns summary table (passed/failed/skipped with error details)
```

To run a specific test file:
```text
Agent: subagent({ agent: "test-runner", task: "Запусти tests/basic.spec.ts и верни отчёт" })
```

To filter by name:
```text
Agent: subagent({ agent: "test-runner", task: "Запусти тесты с pattern 'login' через --grep" })
```

### test-fixer workflow

```text
User: тесты падают, почини
Agent: subagent({ agent: "test-fixer", task: "Запусти все e2e тесты, найди причины падений и исправь" })
Subagent: runs test → reads error output → fixes code → re-runs → returns final report
```

The fixer runs tests, analyzes failures, fixes the root cause (in test files or application code), re-runs, and confirms everything passes. If it needs more context about business logic, it reads `agents.md` and asks clarifying questions.

## Common Issues

- **`EADDRINUSE` on port 3001 (backend)**: Run `npm run kill:backend` (uses PID file) or find PID with `netstat -ano | grep :3001`
- **`EADDRINUSE` on port 3000 (frontend/Nuxt)**: Run `npm run kill:frontend` or find PID with `netstat -ano | grep :3000`
- **Frontend not built**: `npm run build:frontend` → `apps/frontend/.output/` (Nitro). Backend больше не раздаёт статику.
- **`/api` 404 или 502 в браузере**: прокси живёт в `apps/frontend/server/routes/api/[...path].ts` — проверь `NUXT_API_BASE` (адрес backend) и что backend healthy. Локально `localhost` может резолвиться в `::1` — используй `127.0.0.1`.
- **Прозрачные кнопки в тёмной теме**: палитра объявлена не через `@theme static` (Tailwind 4 вырезал оттенки) — см. `DESIGN.md`.
- **«Hydration completed but contains mismatches»**: разные данные на сервере и клиенте — даты (`utils/datetime.ts`), тема (`useThemeMode`), таблицы с async-данными (`<ClientOnly>`).
- **Иконки не рисуются / уходят в сеть**: нужна коллекция `@iconify-json/lucide` и `icon.localApiEndpoint = '/_icons'` (путь `/api/_nuxt_icon` перехватывается прокси).
- **Перед сдачей UI**: `npm run design:check:local` (0 ошибок консоли, 0 critical a11y).
- **401 на /admin под SSR**: cookie не проксируется — проверь `useApi` (`useRequestHeaders(['cookie'])`).
- **CDP connection fails**: Chrome must be launched with `--remote-debugging-port=9222`
- **Tests can't navigate**: Use full URLs (not relative) — `baseURL` from config doesn't apply to CDP-connected pages
- **Check logs for errors**: `logs/backend.log` and `logs/frontend.log` — agent reads these; to start/stop a service, ask the user to run `npm run dev:*:log` / `npm run kill:*` (unless the user explicitly told you to do it)
