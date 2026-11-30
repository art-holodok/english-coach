# Context Index — карта документации

## Проект: персональный репетитор английского (актуальное)

Точка входа — `tutor/README.md`, затем `tutor/90-state.md` (где мы сейчас).

| Файл | Область | Когда использовать |
|------|---------|-------------------|
| `../README.md` | Обзор проекта, структура, быстрый старт, деплой | Первый контакт |
| `../agents.md` | Карта и жёсткие правила для AI-агентов | Перед работой агента |
| `../DESIGN.md` | Правила интерфейса (токены, роли, состояния, проверки) | Любая UI-правка |
| `tutor/README.md` | Обзор проекта, как продолжить | Точка входа в проектную часть |
| `tutor/00-context.md` | Владелец, боли, устройства, ограничения | Понять «почему так» |
| `tutor/10-decisions.md` | Журнал решений D1–D27 | Перед изменением архитектуры |
| `tutor/20-architecture.md` | Топология, модули, данные, офлайн-механика | Проектирование модулей |
| `tutor/30-ai-and-agents.md` | LLM, learner profile, pi-worker, инструменты | Работа с AI-частью |
| `tutor/40-scope.md` | Этапы v1, приёмка, вне скоупа | Планирование задач |
| `tutor/50-risks-and-questions.md` | Риски, чек-листы, открытые вопросы | Перед стартом и на развилках |
| `tutor/60-owner-guide.md` | Руководство владельца без техники | Что можно самому, когда звать агента |
| `tutor/70-runbook.md` | Чек-лист эксплуатации: LXC, DuckDNS, запуск, бэкапы | При деплое и инцидентах |
| `tutor/90-state.md` | **Текущее состояние и следующий шаг** | В начале каждой сессии |
| `agents.md` | Сводка для субагентов, правила запуска | Работа через субагентов |
| `testing-guide.md` | Тесты, ui-check, design-check, CDP | Перед сдачей кода |
| `areas/env-vars.md` | Все переменные окружения (backend / frontend / e2e / прод) | Добавление или поиск переменной |
| `areas/frontend-structure.md` | Frontend: Nuxt 4, Nuxt UI, тема, PWA, прокси API | Работа с UI |
| `areas/backend-api-structure.md` | NestJS: auth, users, files, health | Работа с API |
| `areas/auth-structure.md` | JWT, cookie-auth, guard'ы | Вход/доступ |
| `areas/database-structure.md` | TypeORM-сущности, миграции, SQLite | Изменения схемы |
| `areas/e2e-testing-structure.md` | Playwright, CDP, структура тестов | Новые тесты |
| `areas/admin-panel.md` | Админ-панель: layout, роуты, навигация | Правки админки |
| `project-overview.md` | Архитектура в целом | Понимание стека |
| `migrations.md` | Режимы БД (synchronize / миграции) | Работа со схемой |

## Архив

Всё устаревшее — в `../archive/` (GitLab CI, ansible, SOPS, nginx-proxy,
blue-green, документация шаблона, ранние планы в `tz/`). Причина и состав —
`archive/README.md`. Восстанавливать только осознанно.

История решений до поворота к репетитору — `lifespace/` (проект lifespace_manager,
каталог оставлен как история D1–D16).
