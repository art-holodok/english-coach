# English Coach

Персональный репетитор английского: веб-приложение (PWA) для занятий с Mac и
телефона. Работает на домашнем сервере, доступ — только по защищённой сети
(ZeroTier), наружу сервер не публикуется.

| | |
|---|---|
| Домен | `https://en-coach.duckdns.org` (сертификат Let's Encrypt, DNS-01) |
| Статус | Этап 1 «Фундамент»: инфраструктура, дизайн-система, PWA — готовы; UI-оболочка в работе |
| Стек | Nuxt 4 (SSR) + Nuxt UI v4 (Tailwind 4) · NestJS + SQLite · Docker Compose · Caddy |

## Структура репозитория

```
apps/
  frontend/        Nuxt 4: страницы, layout'ы, компоненты, дизайн-токены
  backend/         NestJS: auth, users, files, health; SQLite + миграции
docker/
  compose.tutor.yml    прод-стек (caddy + frontend + backend)
  Dockerfile.*         образы сервисов
  caddy/               Caddyfile (TLS, /healthz)
scripts/           утилиты: бэкап, проверки UI и доступности, генерация иконок
e2e/               Playwright-тесты
docs/              документация (точка входа — docs/tutor/README.md)
tasks/             очередь задач и архив выполненных
archive/           устаревшее, оставлено как история (см. archive/README.md)
DESIGN.md          правила интерфейса (обязательны при любых UI-правках)
agents.md           карта и правила для AI-агентов
```

## Быстрый старт (локально)

```bash
npm install
npm run dev            # backend :3001 + frontend :3000
```

База в dev — SQLite с автоматической схемой; админ создаётся командой
`npm run create-admin`.

## Проверки

```bash
npm run typecheck         # типы frontend + backend
npm run test:e2e          # Playwright e2e (нужны запущенные сервисы)
npm run ui:check:local    # рендер страниц: ошибки консоли, упавшие запросы
npm run design:check:local # вид + доступность: 3 ширины × 2 темы + axe-core
```

## Деплой

Сервер: LXC-контейнер `en-coach-app` (192.168.9.165), код в `/srv/tutor`,
прод-стек — `docker/compose.tutor.yml`. Выкладка:

```bash
rsync -az --exclude .git --exclude node_modules --exclude docker/env --exclude docker/volumes \
  -e 'ssh -o BatchMode=yes' ./ tutor:/srv/tutor/
ssh tutor 'cd /srv/tutor/docker && docker compose --env-file env -f compose.tutor.yml up -d --build'
```

Подробности, приёмка и типовые проблемы — `docs/tutor/70-runbook.md`.

## Документация

- **Начать здесь:** `docs/tutor/README.md` → `docs/tutor/90-state.md` (где мы сейчас).
- Решения и архитектура: `docs/tutor/10-decisions.md`, `20-architecture.md`.
- Области кода: `docs/areas/` (frontend, backend, БД, auth, e2e).
- Правила интерфейса: `DESIGN.md`.
- Карта документации: `docs/context-index.md`.
