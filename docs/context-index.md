# Context Index — карта документации

Точка входа — `../agents.md` (правила + карта), затем `tutor/README.md` → `tutor/90-state.md`
(где мы сейчас). Этот файл — что где лежит и что читать под конкретную задачу.

## Как читать большие доки

Целиком не читать: `DESIGN.md`, `docs/testing.md`, `docs/testing/e2e-specs.md`,
`docs/areas/frontend-structure.md`, `docs/areas/backend-api-structure.md`,
`docs/areas/backend-modules.md`, `docs/tutor/70-runbook.md`, `docs/tutor/10-decisions.md`.
В начале каждого — **оглавление**; нужный раздел достаётся так:

```bash
grep -n '^## ' docs/areas/frontend-structure.md      # список разделов с номерами строк
sed -n '204,369p' docs/areas/frontend-structure.md    # только нужный раздел
```

Исключение — `docs/tutor/90-state.md` (~8k символов): читается целиком, он для этого и сокращён.
Короткий срез «тема → файл» — таблица ниже.

## Документация проекта

| Файл | Область | Когда |
|------|---------|-------|
| `../README.md` | Обзор, быстрый старт, деплой (кратко) | Первый контакт |
| `../agents.md` | Карта и жёсткие правила для AI-агентов | Перед работой агента |
| `../DESIGN.md` | Правила интерфейса: токены, роли, состояния, проверки (§1–9 с оглавлением) | Любая UI-правка |
| `design-ideas.md` | Backlog идей по виду (не задачи) | Когда ищешь, что улучшить в виде |
| `tutor/README.md` | Обзор проектной части, как продолжить | Точка входа в проектную часть |
| `tutor/00-context.md` | Владелец, боли, устройства, ограничения | Понять «почему так» |
| `tutor/10-decisions.md` | Журнал решений D1–D35 | Перед изменением архитектуры |
| `tutor/20-architecture.md` | Топология, модули, данные, офлайн-механика | Проектирование модулей |
| `tutor/30-ai-and-agents.md` | LLM, learner profile, pi-worker, инструменты | Работа с AI-частью |
| `tutor/40-scope.md` | Этапы v1, приёмка, вне скоупа | Планирование задач |
| `tutor/50-risks-and-questions.md` | Риски, чек-листы, открытые вопросы, журнал | Перед стартом и на развилках |
| `tutor/60-owner-guide.md` | Руководство владельца без техники | Что можно самому |
| `tutor/70-runbook.md` | Эксплуатация и деплой: LXC, DNS/ZT, запуск, приёмка, бэкапы (§5–6), траблшутинг, деплой (§8) | При деплое и инцидентах |
| `tutor/90-state.md` | Текущее состояние и следующий шаг (короткий, ~8k) | В начале каждой сессии |
| `tutor/91-history.md` | Архив «До этого» + полная таблица статусов этапов (на 2027-01-02) | Понять, откуда взялось старое поведение |
| `tutor/92-history-earlier.md` | Ранний архив «До этого» (2026-12-03…2026-12-12) | История глубже недели |
| `testing.md` | Проверки: что есть, запуск e2e, визуальный эталон, два стиля, правила, грабли, ui-check/design-check, чек-лист (каталог спеков — `testing/e2e-specs.md`) | Перед сдачей кода |
| `testing/e2e-specs.md` | Каталог e2e-спеков: дерево `e2e/` и заметки по каждому спеку (искать: `grep -n '<имя>.spec'`) | Понять или поправить конкретный спек |
| `areas/env-vars.md` | Переменные окружения (backend / frontend / e2e / прод) | Добавление или поиск переменной |
| `areas/frontend-structure.md` | Frontend: структура `app/`, роуты, оболочка, тема, PWA, composables, дизайн-токены, `useActivityTime` | Работа с UI, правки стилей |
| `areas/backend-api-structure.md` | NestJS: эндпоинты всех модулей, guard'ы, seeding, env | Работа с API |
| `areas/backend-modules.md` | NestJS: структура модулей (сервисы, DTO, сущности, миграции) | Изменения в модулях |
| `areas/auth-structure.md` | JWT, cookie-auth, guard'ы | Вход/доступ |
| `areas/database-structure.md` | TypeORM: режимы БД, миграции, seeding, скрипты | Изменения схемы |
| `areas/database-entities.md` | Таблицы библиотеки (+ `reading_events`), словаря, карточек, `planner_activity_time` | Добавление/правка сущности |
| `areas/database-entities-learning.md` | Таблицы занятий, профиля, ошибок (+ `drill_attempts`), настроек, `llm_calls`, `translations`, `theme_profiles` | Ошибки/прогресс/чат, `settings`, перевод |
| `areas/database-entities-exercises.md` | Таблицы упражнений: `exercise_recipes`/`exercise_attempts`, `textbook_*`, `scenario_*` | Схема упражнений |
| `areas/llm.md` | Шлюз к LLM: `LlmClient`, ретраи/429/кулдаун, каталог и выбор моделей, перебор, журнал `llm_calls`, лимит, `GET /api/llm/health`, перевод (`POST /api/translate`), фейковый провайдер e2e | Вызовы моделей, ошибки шлюза, перевод |
| `areas/books.md` | Библиотека чтения: API книг, парсеры EPUB/FB2, `/reading`, `reading_events`, перевод в читалке | Работа с читалкой |
| `areas/lexemes.md` | Слово в контексте и словарь: офлайн-словарь StarDict, `lookup`, API `lexemes`, `/dictionary`, кандидаты из занятия/сочинения | Перевод слова и словарь |
| `areas/cards.md` | Карточки: модель, FSRS, очередь, оценки, продукция D26 («Своими словами»), настройки, `/cards` (4 режима: `self`/`choice`/`production`/`exercises`) | Карточки и повторение |
| `areas/cards-offline.md` | Офлайн-повторения D23: snapshot, batch, IndexedDB-снимок и outbox, `/cards` без сети, service worker | Офлайн, outbox, SW |
| `areas/chat.md` | Занятия: `learner_profile`, `sessions`, `session_messages`, SSE-реплика, промпт и темы в фокусе, `chat.coaching`, лексика из занятия, `/chat`, `/chat/:id` | Чат, профиль, голос в чате |
| `areas/errors.md` | Учёт ошибок и прогресс D29: `error_topics`/`error_events`, `distill_jobs`, `GET /api/progress*`, `/api/drills*`, `LevelService` | Ошибки, прогресс, отработки |
| `areas/essays.md` | Сочинения (этап 6): таблица `essays`, ручки `/api/essays*`, статусы, общий `LexemeCandidatesService`, `/essays`, `/essays/:id` | Сочинения |
| `areas/exercises.md` | Упражнения на чанках D22: рецепты, примитивы, `/api/exercises/*`, режим «Упражнения» в «Карточках» | Упражнения на чанках |
| `areas/textbook-exercises.md` | Учебниковые упражнения D32 (10.2): `textbook_*`, `/api/textbook-exercises/*`, контракт `TextbookItem`, UI `/exercises*`, вклад в «План» | Учебниковые упражнения |
| `areas/scenario-exercises.md` | Конструктор сценария D32 (10.3): `scenario_*`, `/api/scenario-exercises/*`, `propose`, попытка с `chunk_grade`, побочные эффекты, UI | Конструктор сценария |
| `areas/speech.md` | Голос D24: STT Groq (12.1), TTS Piper (12.2), голосовой режим (12.3), `stopWords`/`ttsSpeed`, тесты | Голосовые функции |
| `areas/planner.md` | «План» (8.1–8.3, 9): веса интенсивности, `stats`/`time`/`goal`, анкета и `skills` 0..10 D35, `propose`, `/plan`, `useActivityTime` | План, интенсивность, цель |
| `areas/admin-panel.md` | Админ-панель: layout, роуты, навигация | Правки админки |

Правило: **у каждого факта один владелец**. Инфраструктура — `tutor/70-runbook.md`,
правила вида — `DESIGN.md`, переменные — `areas/env-vars.md`, тесты — `testing.md` +
`testing/e2e-specs.md`. Остальные файлы ссылаются, а не пересказывают.

## Типовые задачи → куда смотреть

| Задача | Читать (по разделам) |
|---|---|
| Новая/изменённая ручка API | `areas/backend-api-structure.md` → `areas/backend-modules.md` → нужный `areas/<модуль>.md` |
| Сущность/миграция | `areas/database-structure.md` → `areas/database-entities*.md` → `areas/backend-modules.md` |
| Экран/компонент/стиль | `DESIGN.md` (нужный §) → `areas/frontend-structure.md` (Роуты, Структура) → профильный `areas/<домен>.md` |
| Голос (STT/TTS/режим) | `areas/speech.md` → `areas/chat.md` (§ голос) |
| Карточки / офлайн | `areas/cards.md`, `areas/cards-offline.md` |
| Упражнения | `areas/exercises.md` → `areas/textbook-exercises.md` / `areas/scenario-exercises.md` |
| План и интенсивность | `areas/planner.md` |
| Ошибки и прогресс | `areas/errors.md` |
| LLM-шлюз, перевод | `areas/llm.md` |
| Тесты и проверки | `testing.md` → `testing/e2e-specs.md` (нужный спек грепом) |
| Деплой, инцидент | `tutor/70-runbook.md` §8 (деплой), §10 (траблшутинг) |
| Где мы и что дальше | `tutor/90-state.md` (целиком) |

## Правила актуальности

- Документ правится **в том же коммите**, что и код: `areas/*` — про изменения кода,
  `testing.md`/`testing/e2e-specs.md` — про новые спеки, `90-state.md` — про состояние,
  `DESIGN.md` — про правила вида.
- Новый спек/модуль/экран → сначала строка в `testing/e2e-specs.md` / `areas/*`, потом код.
- Перед сдачей: `npm run docs:check` — ссылки на файлы существуют, все `docs/areas/*.md`
  и `e2e/tests/*.spec.ts` перечислены, модули бэкенда и страницы фронта упомянуты в доках.

## Очередь задач

`../tasks/index.md` (порядок), `../tasks/rules.md` (процесс, статусы, конвенции).

## Архив

`../archive/` — то, что не используется, но сохранено как история. Состав и причины — `../archive/README.md`.

| Папка | Что внутри |
|---|---|
| `archive/vibesetup/` | документация и гайды шаблона `vibecode-setup` (Vue 3 SPA, ansible, GitLab CI, SOPS, nginx-proxy, blue-green) — заменено текущим стеком |
| `archive/deploy/` | скрипты и конфиги прежних схем деплоя (CI, ansible, blue-green, MinIO, Postgres-стек) |
| `archive/tz/` | ранние ТЗ и отчёты (календарь встреч; исходный промпт структуры `docs/`) |
| `archive/lifespace/` | проект-предшественник: решения D1–D16, архитектура, скоуп |

Восстанавливать — только осознанно, через `git log` / `git mv`.
