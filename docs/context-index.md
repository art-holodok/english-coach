# Context Index

## Проект: персональный репетитор английского (актуальное)

Документация **нашего** проекта живёт в `docs/tutor/`. Остальные файлы каталога (кроме `lifespace/`) описывают исходный шаблон `vibecode-setup` и остаются как референс.

| Файл | Область | Когда использовать |
|------|---------|-------------------|
| `tutor/README.md` | Обзор проекта, как продолжить | Точка входа — читать первым |
| `tutor/00-context.md` | Владелец, боли, устройства, ограничения | Понять «почему так» |
| `tutor/10-decisions.md` | Журнал решений D1–D25 (перенятые + новые) | Перед изменением архитектуры |
| `tutor/20-architecture.md` | Топология, модули, данные, офлайн-механика | Проектирование модулей |
| `tutor/30-ai-and-agents.md` | LLM, learner profile, pi-worker, инструменты | Работа с AI-частью |
| `tutor/40-scope.md` | Этапы v1, приёмка, вне скоупа, отложенные фичи | Планирование задач |
| `tutor/50-risks-and-questions.md` | Риски, чеклисты, открытые вопросы | Перед стартом и на развилках |
| `tutor/60-owner-guide.md` | Руководство владельца без техники | Что можно самому, когда звать агента |
| `tutor/70-runbook.md` | Чек-лист эксплуатации: LXC, DuckDNS, запуск, бэкапы | При деплое |
| `tutor/90-state.md` | **Текущее состояние и следующий шаг** | В начале каждой сессии |

## Lifespace (архив, 2026-11-25)

Проект повернул к репетитору; каталог `lifespace/` сохранён как история решений D1–D16 (инфраструктура перенята, модули finance/notes/vault отложены). Читайте при вопросах «почему было решено так в lifespace» или при возврате к идеям расширения.

| Файл | Область |
|------|---------|
| `lifespace/README.md` | Обзор + пометка об архиве |
| `lifespace/10-decisions.md` | Журнал D1–D16 |
| `lifespace/20-architecture.md`, `30-integrations.md`, `40-scope.md`, `50-risks-and-questions.md` | Топология, интеграции, скоуп, риски (исторические) |

## Шаблон (референс)

| Файл | Область | Когда использовать |
|------|---------|-------------------|
| `GETTING_STARTED.md` | Запуск с нуля | Новому разработчику/агенту для старта |
| `project-overview.md` | Общая архитектура | Понимание стека и структуры |
| `deployment.md` | Docker, порты, env | Деплой (deploy.sh, ansible, docker-compose, MinIO), контейнеризация, конфиги |
| `areas/ci-deployment.md` | CI-деплой | GitLab CI (build → deploy, образ ci-deploy), секреты SOPS+age, deploy_ci.sh, маркеры DEPLOY-* |
| `migration_env_crypt.md` | Per-env шифрование секретов (SOPS+age) | Портабельный гайд: ключи per-стенд в `.envs/<env>/`, скрипты encrypt/decrypt, GitLab Variables, миграция в другой проект |
| `areas/blue-green-deploy.md` | Prod-деплой без простоя | Blue-green слоты (blue/green), edge-nginx, deploy_0downtime.sh, .active-slot, rollback, Telegram-нотификации |
| `agents.md` | Сводка для субагентов | Быстрая навигация и правила |
| `areas/backend-api-structure.md` | Backend API (auth, users, files) | CRUD пользователей, JWT auth, S3-файлы |
| `areas/auth-structure.md` | Аутентификация | JWT, login/logout, guard |
| `areas/database-structure.md` | База данных | TypeORM сущности (User, File), миграции |
| `areas/frontend-structure.md` | Frontend (Nuxt 3 SSR) | Роутинг (history), useApi (SSR), cookie-auth, страницы |
| `areas/nuxt-migration.md` | Гайд миграции на Nuxt | Перенос Vite SPA → Nuxt 3 SSR (референс для форков) |
| `areas/e2e-testing-structure.md` | E2E-тесты | Playwright, headless/CDP, новые тесты |
| `areas/admin-panel.md` | Админ-панель | AdminLayout, ManageUsers + ManageFiles, навигация |
| `migrations.md` | Миграции БД | Режимы, npm-скрипты, baseline + AddFileEntity |
| `testing-guide.md` | Руководство по тестированию | Запуск тестов, написание, проблемы |