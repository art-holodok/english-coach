# English Coach

Персональный репетитор английского: веб-приложение (PWA) для занятий с Mac и
телефона. Работает на домашнем сервере, доступ — только по защищённой сети
(ZeroTier), наружу сервер не публикуется.

| | |
|---|---|
| Домен | `https://en-coach.duckdns.org` (сертификат Let's Encrypt, DNS-01) |
| Статус | Этап 1 «Фундамент»: инфраструктура, дизайн-система, PWA и оболочка по макету — готовы; этап 2 «Чат с профилем» — код готов, ждёт живой приёмки |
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
npm run test:visual       # визуальный эталон вида: 6 снимков (`/`, `/cards`, `/design`)
npm run test:visual:update # осознанно перезаписать эталоны вида (после правки вида)
npm run ui:check:local    # рендер страниц: ошибки консоли, упавшие запросы
npm run design:check:local # вид + доступность: 3 ширины × 2 темы + axe-core
npm run design:check:local:auth # то же по авторизованным разделам (логин админом, `--auth`)
```

## Деплой

Сервер: LXC-контейнер `en-coach-app` (192.168.9.165), код в `/srv/tutor`,
прод-стек — `docker/compose.tutor.yml`, без CI (D16): `rsync` + сборка на сервере, короткий простой принят.
Озвучка (12.2): образ backend собирается с `piper-tts==1.9.3` и голосом
`en_US-ryan-high` (качается при сборке, ~120 МБ), в `docker/env` нужен
`TTS_ENABLED=true`; кэш wav — `/data/tts` на томе данных (`docs/areas/speech.md`).

Выкладка, приёмка, бэкапы и типовые проблемы — **`docs/tutor/70-runbook.md`** (единственный источник по эксплуатации);
факты стенда — §0.1 того же файла.

## Документация

- **Начать здесь:** `docs/tutor/README.md` → `docs/tutor/90-state.md` (где мы сейчас).
- Решения и архитектура: `docs/tutor/10-decisions.md`, `docs/tutor/20-architecture.md`.
- Области кода: `docs/areas/` (frontend, backend, БД, auth, admin, env).
- Тесты и проверки: `docs/testing.md`. Правила интерфейса: `DESIGN.md`.
- Карта документации: `docs/context-index.md`. Агентам — `agents.md`.
