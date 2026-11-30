# English Coach — Agent Guide

Краткая карта проекта для AI-агентов: что где лежит, что можно и нельзя,
куда идти за подробностями. Подробности **не дублируются здесь** — на них даны ссылки.

## Что это за проект

Персональный репетитор английского (один владелец). Nuxt 4 SSR + Nuxt UI v4
(Tailwind 4) на фронте, NestJS + SQLite на бэке, три контейнера
(`caddy` + `frontend` + `backend`) в `docker/compose.tutor.yml`. Доступ — только
через ZeroTier, наружу сервер не публикуется (D16/D19).

## Как общаться с владельцем

Владелец — не разработчик: объясняй по-функциональному (что было, что получили, зачем,
что не работает), термины — дозированно и с пояснением, названия файлов/команд/агентов —
сохраняй, но с одной фразой «что это делает». Детали — по запросу.

## Порядок чтения

| Что | Зачем |
|---|---|
| `docs/tutor/README.md` → `docs/tutor/90-state.md` | **Где мы сейчас.** Читать первым, обновлять в конце сессии |
| `docs/tutor/10-decisions.md` | Решения D1–D27. Не противоречить; менять — только новым решением |
| `DESIGN.md` | Правила интерфейса (токены, роли, состояния, проверки) |
| `docs/areas/` | Устройство конкретной области кода (см. таблицу ниже) |
| `docs/context-index.md` | Полная карта документации |

## Структура репозитория

```
apps/backend/          NestJS: auth, users, files, branding, health, миграции
apps/frontend/         Nuxt 4: код приложения — в app/ (pages, layouts, composables,
                       utils, plugins), server/routes/ — прокси /api и PWA-манифест
docker/                compose.tutor.yml (прод), Dockerfile.*, caddy/
scripts/               design-check, ui-check, бэкап SQLite, запуск/остановка сервисов
docs/                  документация (tutor/ — проект, areas/ — код, testing.md)
tasks/                 очередь задач (tasks/index.md, правила — tasks/agents.md)
archive/               устаревшее (vibesetup/, deploy/, tz/, lifespace/) — не использовать
DESIGN.md              правила интерфейса
```

## Где что искать

| Тема | Документ |
|---|---|
| Переменные окружения (backend / frontend / e2e / прод) | `docs/areas/env-vars.md` |
| API-эндпоинты, модули, guard'ы | `docs/areas/backend-api-structure.md` |
| Схема БД, режимы (synchronize / миграции) | `docs/areas/database-structure.md` |
| Frontend: структура `app/`, composables, тема, PWA, прокси | `docs/areas/frontend-structure.md` |
| Аутентификация (JWT, cookie) | `docs/areas/auth-structure.md` |
| Админ-панель | `docs/areas/admin-panel.md` |
| Тесты: e2e, ui-check, design-check, грабли окружения | `docs/testing.md` |
| Деплой, эксплуатация, бэкапы, типовые проблемы | `docs/tutor/70-runbook.md` |
| Субагенты и их вызовы | `.pi/agents/*.md` (описания), `tasks/agents.md` (роли в очереди) |

## Команды

| Команда | Что делает |
|---|---|
| `npm run dev` / `dev:backend:log` / `dev:frontend:log` | Запуск сервисов (3001 / 3000) |
| `npm run kill:backend` / `kill:frontend` | Остановка по PID-файлу из `logs/` |
| `npm run build` | Сборка frontend (`apps/frontend/.output`) + backend (`dist`) |
| `npm run typecheck` | Типы обоих сервисов |
| `npm run test:e2e` | Playwright (нужны запущенные сервисы) |
| `npm run ui:check:local` | Рендер страниц: ошибки консоли, упавшие запросы |
| `npm run design:check:local` | Вид + доступность: 3 ширины × 2 темы, axe-core |
| `npm run migration:run` / `migration:revert` / `migration:generate` | Миграции TypeORM |

**Правило про сервисы:** по умолчанию агент их **не запускает** — просит
пользователя (`npm run dev:*:log`) и читает `logs/*.log`. Исключение — если
пользователь явно попросил запустить/остановить.

## Правила работы

1. **UI.** Только компоненты Nuxt UI и токены: никаких hex-цветов и произвольных
   отступов в `.vue`. Новый элемент сначала на витрине `/design`.
   Перед сдачей — `npm run design:check:local` (0 ошибок консоли, 0 critical a11y).
   Грабли (тёмная тема, контраст, иконки, hydration) — в `DESIGN.md`.
2. **Данные.** Состояние экрана вычисляется из `useAsyncData` (`data`/`status`),
   не дублируется в `ref` + `watch`. Даты — через `app/utils/datetime.ts`
   (фиксированная таймзона, иначе рассинхрон сервер/клиент).
3. **Тема.** Cookie `nuxt-color-mode` + класс на `<html>` в SSR; в компонентах
   `useThemeMode()`, не `useColorMode()`.
4. **Секреты.** `docker/env`, `docker/volumes/`, `e2e/.env` — не коммитить.
   Сервер наружу не публиковать, `docker.sock` в контейнеры не монтировать.
5. **Архив.** `archive/` — мёртвый код (GitLab CI, ansible, SOPS, nginx-proxy,
   blue-green). Не использовать и не восстанавливать без явной просьбы.
6. **Задачи.** Очередь — `tasks/index.md`; процесс и статусы — `tasks/agents.md`.

## Ключевые решения (кратко)

- Два сервиса + Caddy как единственная точка входа; TLS — Let's Encrypt по DNS-01 (DuckDNS).
- Прокси `/api/**` — серверный роут с адресом из `runtimeConfig` (не `routeRules`:
  те «запекают» адрес при сборке).
- БД — SQLite; dev — `synchronize`, прод — миграции.
- Деплой — `rsync` + `docker compose --env-file env -f compose.tutor.yml up -d --build`;
  простоя не избегаем (D16). Подробности — `docs/tutor/70-runbook.md`.
- LLM-трафик — только через прокси VPN-gateway (D27), РФ-посредники запрещены.

Полный список решений и обоснований — `docs/tutor/10-decisions.md`.
