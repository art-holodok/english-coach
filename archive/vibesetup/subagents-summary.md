# Agents Summary

Сводка для субагентов: что читать перед работой над конкретной областью.

## Быстрая навигация

| Файл | Область | Когда использовать |
|------|---------|-------------------|
| `project-overview.md` | Общая архитектура | Новому агенту для понимания стека |
| `tutor/README.md`, `tutor/90-state.md` | Проект и текущее состояние | **Читать первым** |
| `../agents.md` (корень) | Краткая карта и жёсткие правила | Быстрый вход для агента |
| `areas/env-vars.md` | Переменные окружения | Значения и добавление env |
| `areas/backend-api-structure.md` | Backend API (auth, users, files) | CRUD пользователей, JWT auth, S3-файлы |
| `areas/auth-structure.md` | Аутентификация | JWT, login/logout, guard |
| `areas/database-structure.md` | База данных | TypeORM сущности (User, File), миграции |
| `areas/frontend-structure.md` | Frontend (Nuxt 4 + Nuxt UI v4) | Страницы, дизайн-система, тема, PWA, useApi (SSR), cookie-auth |
| `areas/nuxt-migration.md` | Гайд миграции на Nuxt | Перенос Vite SPA → Nuxt 3 SSR (референс) |
| `areas/e2e-testing-structure.md` | E2E-тесты | Playwright, CDP, новые тесты |
| `areas/admin-panel.md` | Админ-панель | AdminLayout, роуты, навигация |
| `testing-guide.md` | Руководство по тестированию | Запуск тестов, написание |
| `tutor/70-runbook.md` | Эксплуатация | Деплой на LXC (rsync + compose), TLS, бэкапы, типовые проблемы |

## Субагенты

Проект использует субагентов для автоматизации рутинных задач. Вызываются через `@<name> <сообщение>`.

| Субагент | Вызов | Назначение |
|----------|-------|------------|
| `browser-checker` | `@browser-checker проверь страницу` | Вся интерактивная браузерная работа: навигация, скриншоты, DOM/сеть/консоль. **Только этот субагент** — `chrome-devtools_*` напрямую не вызывать. |
| `docs-maintainer` | `@docs-maintainer обнови docs` | Обновляет `docs/` после изменений в коде. Сравнивает текущий код с документацией и вносит точечные правки. Вызывать после каждой задачи. |
| `test-runner` | `@test-runner запусти тесты` | Запускает e2e тесты и возвращает отчёт (pass/fail с ошибками). Не чинит код — только отчёт. |
| `test-fixer` | `@test-fixer почини тесты` | Запускает тесты, анализирует ошибки, чинит root cause в коде, перезапускает, подтверждает passing. |

### Как вызывать

```text
# Проверка страницы в браузере:
@browser-checker открой http://localhost:3000 и сделай скриншот публичной страницы

# Обновление документации после изменений:
@docs-maintainer обнови docs, я добавил новый эндпоинт

# Без описания (сам находит рассхождения):
@docs-maintainer проверь и обнови docs

# Запуск всех тестов:
@test-runner запусти все e2e тесты

# Запуск конкретного файла:
@test-runner запусти tests/basic.spec.ts

# Починить падающие тесты:
@test-fixer почини тесты

```

## Правила

1. **Не запускайте сервисы** — используйте `logs/backend.log` и `logs/frontend.log` для дебага.
2. **Браузер — только через `@browser-checker`.** MCP-сервер `chrome-devtools` (`--headless --isolated --slim`)
   даёт три инструмента: `chrome-devtools_navigate`, `chrome-devtools_screenshot`, `chrome-devtools_evaluate`.
   Всё остальное (клики, формы, DOM, сеть) — через `evaluate`. Эмуляции viewport нет → мобильная вёрстка
   проверяется только приближённо (см. `.pi/agents/browser-checker.md`).
3. **Субагент с MCP-тулами обязан запускаться в фоне** (`async: true`): foreground-дети не подгружают
   ambient-расширения, и `chrome-devtools_*` в их тулсете отсутствуют (известная грабля, ловилась на
   `school_angara_website`). Запуск в фоне — иначе агент отчитается «инструмент недоступен».
   MCP-браузер видит только локальный стенд; **прод — через `npm run ui:check:prod`**
   (`scripts/ui-check.mjs`, резолвит домен в LAN-IP сервера, скриншоты в `screenshots/`).
4. **Скриншоты** — в `screenshots/<что-проверял>-<YYYYMMDD-HHMM>.png`; каталог в `.gitignore`.
5. **E2E-тесты импортируйте от `@playwright/test`** напрямую, используйте `{ page }` fixture.
6. **Всегда используйте полные URL** в E2E (не относительные пути).
7. **Не коммитьте `.env.local`, `*.sqlite`, `logs/`, `test-results/`** — см. `.gitignore`. `.env.local` переопределяет `.env` (креды S3/MinIO); шаблон `apps/backend/.env.local.example`.
8. **JWT-secret**: замените `dev-secret-change-me` в production.
9. **Порядок маршрутов**: статические пути (`users/count`, `users`) ДО параметризованных (`:id`).
10. **После изменений в коде** — вызывайте `@docs-maintainer` для обновления документации.

## Контекстные файлы

Каждый файл в `areas/` содержит:
- Назначение области (2-3 предложения)
- Ключевые файлы и их роль
- Входные/выходные данные (API, props, events)
- Зависимости от других областей
- Частые ошибки
- Чек-лист при изменениях
