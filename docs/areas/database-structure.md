# Database Structure

## Описание

TypeORM + **SQLite** (и dev, и прод — D7). Два режима работы:
- **Dev**: `DB_SYNCHRONIZE=true` → `synchronize: true` (быстрая итерация, миграции не запускаются).
- **Prod**: `DB_SYNCHRONIZE=false` → `synchronize: false`, `migrationsRun: true` (pending-миграции накатываются при старте Nest).

`DB_TYPE=postgres` — опциональность, унаследованная от шаблона `vibecode-setup` (включая `ensure-database.ts`). В текущем проекте **не используется** (D7: SQLite везде); код ветки оставлен как задел.

Сущности: User (авторизация/управление), File (мета файлов в файловом сервисе), AppOpen (счётчик открытий), четыре таблицы библиотеки чтения — Books / BookChapter / ReadingProgress / ReadingEvent, словарь слов из книг — Lexeme (семантика — `docs/areas/books.md` и `docs/areas/lexemes.md`), карточки повторения — Card / Review, пользовательские настройки — Setting (семантика, FSRS и API — `docs/areas/cards.md`), журнал вызовов LLM — LlmCall (расход токенов и дневной лимит, `apps/backend/src/llm/`), профиль ученика — LearnerProfile и занятия — Session / SessionMessage (семантика и API — `docs/areas/chat.md`), учёт ошибок — ErrorTopic / ErrorEvent / ProgressSnapshot / DistillJob (семантика и API — `docs/areas/errors.md`), сочинения — Essay (тема, текст, статус-кэш, `feedback`; семантика — `docs/areas/essays.md`), профили вида — ThemeProfile (кастомизация темы, D30 — `docs/areas/backend-api-structure.md` §Theme Profiles), время активности — PlannerActivityTime (`planner_activity_time`, агрегат «день + модуль» — `docs/areas/planner.md`).

## Ключевые файлы

| Файл | Роль |
|------|------|
| `apps/backend/src/database/database.module.ts` | TypeORM config (режимы via `DB_SYNCHRONIZE`; диалект via `DB_TYPE`, дефолт sqlite) |
| `apps/backend/src/database/ensure-database.ts` | Унаследовано из шаблона: автосоздание БД при старте через maintenance-базу `postgres`. Для sqlite — no-op, в проекте не используется |
| `apps/backend/src/database/entities.ts` | Единый `ENTITIES` — общий для Nest-модуля, DataSource и reset-db |
| `apps/backend/src/database/datetime.ts` | `parseDbDate()` / `toSqlDateTime()` — единое представление дат колонок `datetime` (SQLite пишет локальное время строкой, с мс): им пользуются карточки и словарь, чтобы `due` и «сегодня» считались одинаково |
| `apps/backend/src/data-source.ts` | Standalone DataSource для TypeORM CLI (synchronize:false, migrationsRun:false) |
| `apps/backend/src/migrations/` | Папка миграций (`InitSchema`, `AddFileEntity`, `AddAppOpens`, `AddBooks`, `AddLexemes`, `AddLexemeManualSource`, `AddCards`, `AddLlmCalls`, `AddChatSessionsProfile`, `AddErrorTracking`, `AddDrillAttempts`, `AddThemeProfiles`, `AddReviewLlmRating`, `AddReviewClientEventId`, `AddEssays`, `AddExercises`, `AddTextbookExercises`, `AddPlanner`, `AddReadingEvents`) |
| `apps/backend/src/database/reset-db.ts` | Dev-утилита: db:reset (drop + synchronize) |
| `apps/backend/src/database/recreate-db.ts` | Prod-prep: db:recreate (drop + накат миграций с нуля) |
| `apps/backend/src/users/entities/user.entity.ts` | User entity |
| `apps/backend/src/files/entities/file.entity.ts` | File entity |
| `apps/backend/src/books/entities/` | Book / BookChapter / ReadingProgress / ReadingEvent entity (`reading_events` — журнал дочитанных глав этапа 9, `IDX_reading_events_created_at`) |
| `apps/backend/src/lexemes/entities/lexeme.entity.ts` | Lexeme entity (словарь слов из книг) |
| `apps/backend/src/cards/entities/` | Card / Review entity (карточки и журнал оценок FSRS) |
| `apps/backend/src/settings/entities/setting.entity.ts` | Setting entity (настройки `key → value_json`) |
| `apps/backend/src/llm/entities/llm-call.entity.ts` | LlmCall entity (журнал вызовов LLM: модель, назначение, токены, статус) |
| `apps/backend/src/profile/entities/learner-profile.entity.ts` | LearnerProfile entity (одна строка: уровень, история, сигналы уровня, цели, частые ошибки, методика) |
| `apps/backend/src/chat/entities/` | Session / SessionMessage entity (занятия и реплики диалога) |
| `apps/backend/src/errors/entities/` | ErrorTopic / ErrorEvent / ProgressSnapshot / DistillJob entity (учёт ошибок и очередь разбора, D29) |
| `apps/backend/src/essays/entities/essay.entity.ts` | Essay entity (сочинения: тема/`topic_source`, текст, `word_count`, `status` — кэш разбора, `distill_job_id`, `hint`/`target_words`, `feedback`) |
| `apps/backend/src/theme-profiles/entities/theme-profile.entity.ts` | ThemeProfile entity (профили вида: `user_id`, `name`, `settings_json`; ≤ 3 на пользователя) |
| `apps/backend/src/planner/entities/activity-time.entity.ts` | PlannerActivityTime entity (`planner_activity_time`: `day`, `module`, `seconds` — агрегат «день + модуль» для времени активности этапа 8.1) |

## Сущности

Все таблицы с колонками и ограничениями — **`database-entities.md`** и
**`database-entities-learning.md`** (там же семантика
«только дописывается»/«append-only»).

## Режимы и миграции

| Режим | `DB_SYNCHRONIZE` | Поведение | Где |
|-------|-------------------|----------|-----|
| Dev | `true` (default) | `synchronize: true`, миграции не запускаются | локально, e2e |
| Prod | `false` | `synchronize: false`, `migrationsRun: true` — pending-миграции накатываются при старте Nest | `docker/env`, `compose.tutor.yml` |

npm-скрипты (зеркальные в корне и в `apps/backend`):

| Скрипт | Что делает |
|---|---|
| `migration:generate -- src/migrations/Name` | сгенерировать миграцию из diff сущностей |
| `migration:create` | пустая миграция |
| `migration:run` / `migration:revert` | накатить / откатить (TypeORM CLI через `data-source.ts`) |
| `db:reset` | dev: drop + `synchronize` |
| `db:recreate` | prod-prep: drop + накат миграций с нуля (отказывается работать на дефолтном dev-SQLite) |

Сборка: `nest build` компилирует `src/migrations/` → `dist/migrations/`; `database.module.ts` резолвит их через
`join(__dirname, '..', 'migrations', '*.{ts,js}')` — работает и в dev, и в prod-образе.

### Как добавить изменение схемы

1. Изменить сущность (`apps/backend/src/users/entities/` и т.п., регистрация — `database/entities.ts`).
2. `npm run migration:generate -- src/migrations/AddX`.
3. Проверить сгенерированный код (Table API, диалект-агностик).
4. Dev — применится сам через `synchronize`; prod — накатится при старте Nest.

Проверка дрейфа схемы: `npm run db:recreate` → `npm run migration:generate -- src/migrations/_check`
должен дать «No changes» (файл `_check` потом удалить).

### Baseline-миграции

- `1740613433000-InitSchema.ts` — вся схема каркаса (таблица `user`).
- `1787755508525-AddFileEntity.ts` — таблица `file` (мета файлов, S3-совместимое хранилище).
- `1796192077384-AddAppOpens.ts` — таблица `app_opens` (+ индекс по `occurred_at`).
- `1796283536439-AddBooks.ts` — `books`, `book_chapters`, `reading_progress` (+ `IDX_book_chapters_book_id`).
- `1796290802339-AddLexemes.ts` — `lexemes` (+ `UQ_lexemes_source`).
- `1796400000000-AddLexemeManualSource.ts` — `lexemes.source_book_id` → nullable + частичный уникальный индекс `UQ_lexemes_manual_text` по `LOWER(text) WHERE source_book_id IS NULL` (ручные слова из раздела «Словарь»).
- `1796300000000-AddCards.ts` — `cards`, `reviews`, `settings` (+ `UQ_cards_lexeme_direction`, `IDX_cards_lexeme_id`, `IDX_cards_due_at`, `IDX_reviews_lexeme_id`, `IDX_reviews_card_id`, `IDX_reviews_reviewed_at`, `UQ_settings_key`).
- `1796321838373-AddLlmCalls.ts` — `llm_calls` (+ `IDX_llm_calls_created_at`) — журнал вызовов LLM и дневной лимит токенов.
- `1796500000000-AddChatSessionsProfile.ts` — `learner_profile`, `sessions`, `session_messages` (+ `IDX_sessions_occurred_at`, `IDX_session_messages_session_id`) — профиль ученика и занятия с репетитором.
- `1796600000000-AddErrorTracking.ts` — `error_topics`, `error_events`, `progress_snapshots`, `distill_jobs` (+ `IDX_error_topics_code`, `IDX_error_events_topic_created`, `UQ_error_events_source_topic_excerpt`, `IDX_progress_snapshots_period_start`, `UQ_distill_jobs_source`, `IDX_distill_jobs_status`) и `learner_profile.level_signals_json` — учёт ошибок, прогресс и уровень (D29).
- `1796700000000-AddDrillAttempts.ts` — `drill_attempts` (+ уникальный ключ `(topic_code, started_at)`) — идемпотентность мини-отработок.
- `1796800000000-AddThemeProfiles.ts` — `theme_profiles` (`id`, `user_id` FK → `user` `ON DELETE CASCADE`, `name` varchar(40), `settings_json` text default `'{}'`, `created_at`/`updated_at`; индекс `IDX_theme_profiles_user_id`) — профили вида (D30). Один файл, диалект-агностик (SQLite/Postgres ветки), `down` снимает индекс и таблицу. Колонки — `database-entities-learning.md` §ThemeProfile.
- `1797000000000-AddReviewLlmRating.ts` — `reviews.llm_rating` varchar(16) nullable (предложение модели в продукции, D26) + `IDX_reviews_mode_reviewed_at` (`mode`, `reviewed_at`) для дневного лимита `cards.productionPerDay`. Диалект-агностик (`ALTER TABLE ADD COLUMN` в обеих ветках).
- `1797100000000-AddReviewClientEventId.ts` — `reviews.client_event_id` varchar(64) nullable + уникальный индекс `UQ_reviews_client_event_id` (идемпотентность офлайн-пачек, D23). SQLite не умеет `UNIQUE` в `ADD COLUMN`, поэтому уникальность — отдельным индексом.
- `1797200000000-AddEssays.ts` — таблица `essays` (+ `IDX_essays_created_at`, `IDX_essays_status`) — сочинения (этап 6). Колонки — `database-entities-learning.md` §Essay, семантика — `docs/areas/essays.md`. В `up` есть **данные**: легаси-сочинения из `distill_jobs` (`source = 'essay'`) переносятся с сохранением `id = source_id` (иначе ошибки старого сочинения попали бы в чужую карточку); в postgres после переноса двигается последовательность (`setval`), в SQLite `AUTOINCREMENT` учитывает явные вставки сам. `down` снимает индексы и таблицу (перенесённые строки не возвращаются в `distill_jobs`).
- `1797300000000-AddExercises.ts` — `exercise_recipes` (`key` unique `UQ_exercise_recipes_key`, `title_ru`, `renderer`, `steps_json`, `prompt_template`, `enabled`, `sort`) и `exercise_attempts` (`UQ_exercise_attempts_attempt_item` по `(attempt_id, item_id)`, `IDX_exercise_attempts_attempt_id`, `IDX_exercise_attempts_created_at`) — упражнения на чанках (D22, этап 7). Сид рецептов в миграцию не входит (его делает `ExercisesService.onModuleInit`). Диалект-агностик, `down` снимает индексы и таблицы. Колонки — `database-entities-exercises.md` §ExerciseRecipe/§ExerciseAttempt, семантика — `docs/areas/exercises.md`.
- `1797500000000-AddReadingEvents.ts` — таблица `reading_events` (`book_id` FK → `books` `ON DELETE CASCADE`, `chapter_index` integer default 0, `created_at` datetime default `datetime('now')`, индекс `IDX_reading_events_created_at`) — журнал дочитанных глав чтения в «Плане» (этап 9). Пишет только `BooksService.saveProgress` при переходе `chapterIndex` вперёд; `down` снимает индекс и таблицу. Колонки — `database-entities.md` §Books/ReadingProgress, семантика — `docs/areas/planner.md`.
- `1797600000000-AddTextbookExercises.ts` — `textbook_exercises` (`title`, `source`, `instruction`, `bank_json`, `items_json`, `created_at`/`updated_at`, `IDX_textbook_exercises_created_at`) и `textbook_attempts` (`exercise_id`, `attempt_id` unique `UQ_textbook_attempts_attempt_id`, `correct`/`total`/`percent`, `answers_json`, `created_at`; `IDX_textbook_attempts_exercise_id`, `IDX_textbook_attempts_created_at`) — учебниковые упражнения (D32, этап 10.2). Диалект-агностик (SQLite/Postgres ветки), `down` снимает индексы и таблицы. Колонки — `database-entities-exercises.md` §TextbookExercise/§TextbookAttempt, семантика — `docs/areas/textbook-exercises.md`.
- `1797400000000-AddPlanner.ts` — таблица `planner_activity_time` (`day` varchar(10), `module` varchar(16), `seconds` integer default 0, `updated_at`; уникальный индекс `UQ_planner_activity_time_day_module` по `(day, module)` — рабочий ключ для `INSERT ... ON CONFLICT DO UPDATE`). Время активности «Плана» (этап 8.1); `planner_items` и таблицы под интенсивность не заводятся (интенсивность пересчитывается из таблиц модулей). Диалект-агностик (SQLite/Postgres ветки), `down` снимает индекс и таблицу. Колонки — `database-entities.md` §PlannerActivityTime, семантика — `docs/areas/planner.md`.

## Seeding

При `OnModuleInit` в `AppModule`: если в таблице `user` нет записей — создаётся первый админ (role='admin') из `ADMIN_LOGIN` / `ADMIN_PASSWORD` env vars.

Отдельно `ErrorTopicsService` (`apps/backend/src/errors/`, `OnModuleInit`) наполняет
справочник `error_topics` идемпотентным сидом по `code` (`ON CONFLICT DO UPDATE`,
ручной `drill_recipe_json` не затирается): без него разбор ошибок отбросит все
темы, но чат и повторение продолжат работать.

## Утилиты БД

```bash
npm run db:reset      # Dev: drop all tables + recreate via synchronize
npm run db:recreate   # Prod-prep: drop + накат миграций с нуля (отказывает на дефолтном dev-SQLite)
npm run migration:run  # Накатить pending-миграции (через TypeORM CLI)
npm run migration:revert  # Откатить последнюю миграцию
```

## Common issues

1. **SQLite vs PostgreSQL types**: если включить `DB_TYPE=postgres`, типы дат сериализуются иначе
2. **DB not ready**: `synchronize` занимает мгновение — смотри `logs/backend.log`
3. **Миграции не найдены в prod**: убедитесь, что `nest build` компилирует `src/migrations/` → `dist/migrations/` (tsconfig `include: ["src/**/*"]`)