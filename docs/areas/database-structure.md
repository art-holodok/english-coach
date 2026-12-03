# Database Structure

## Описание

TypeORM + **SQLite** (и dev, и прод — D7). Два режима работы:
- **Dev**: `DB_SYNCHRONIZE=true` → `synchronize: true` (быстрая итерация, миграции не запускаются).
- **Prod**: `DB_SYNCHRONIZE=false` → `synchronize: false`, `migrationsRun: true` (pending-миграции накатываются при старте Nest).

`DB_TYPE=postgres` — опциональность, унаследованная от шаблона `vibecode-setup` (включая `ensure-database.ts`). В текущем проекте **не используется** (D7: SQLite везде); код ветки оставлен как задел.

Сущности: User (авторизация/управление), File (мета файлов в файловом сервисе), AppOpen (счётчик открытий), три таблицы библиотеки чтения — Books / BookChapter / ReadingProgress, словарь слов из книг — Lexeme (семантика — `docs/areas/books.md` и `docs/areas/lexemes.md`), карточки повторения — Card / Review, пользовательские настройки — Setting (семантика, FSRS и API — `docs/areas/cards.md`), журнал вызовов LLM — LlmCall (расход токенов и дневной лимит, `apps/backend/src/llm/`), профиль ученика — LearnerProfile и занятия — Session / SessionMessage (семантика и API — `docs/areas/chat.md`).

## Ключевые файлы

| Файл | Роль |
|------|------|
| `apps/backend/src/database/database.module.ts` | TypeORM config (режимы via `DB_SYNCHRONIZE`; диалект via `DB_TYPE`, дефолт sqlite) |
| `apps/backend/src/database/ensure-database.ts` | Унаследовано из шаблона: автосоздание БД при старте через maintenance-базу `postgres`. Для sqlite — no-op, в проекте не используется |
| `apps/backend/src/database/entities.ts` | Единый `ENTITIES` — общий для Nest-модуля, DataSource и reset-db |
| `apps/backend/src/database/datetime.ts` | `parseDbDate()` / `toSqlDateTime()` — единое представление дат колонок `datetime` (SQLite пишет локальное время строкой, с мс): им пользуются карточки и словарь, чтобы `due` и «сегодня» считались одинаково |
| `apps/backend/src/data-source.ts` | Standalone DataSource для TypeORM CLI (synchronize:false, migrationsRun:false) |
| `apps/backend/src/migrations/` | Папка миграций (`InitSchema`, `AddFileEntity`, `AddAppOpens`, `AddBooks`, `AddLexemes`, `AddLexemeManualSource`, `AddCards`, `AddLlmCalls`, `AddChatSessionsProfile`) |
| `apps/backend/src/database/reset-db.ts` | Dev-утилита: db:reset (drop + synchronize) |
| `apps/backend/src/database/recreate-db.ts` | Prod-prep: db:recreate (drop + накат миграций с нуля) |
| `apps/backend/src/users/entities/user.entity.ts` | User entity |
| `apps/backend/src/files/entities/file.entity.ts` | File entity |
| `apps/backend/src/books/entities/` | Book / BookChapter / ReadingProgress entity |
| `apps/backend/src/lexemes/entities/lexeme.entity.ts` | Lexeme entity (словарь слов из книг) |
| `apps/backend/src/cards/entities/` | Card / Review entity (карточки и журнал оценок FSRS) |
| `apps/backend/src/settings/entities/setting.entity.ts` | Setting entity (настройки `key → value_json`) |
| `apps/backend/src/llm/entities/llm-call.entity.ts` | LlmCall entity (журнал вызовов LLM: модель, назначение, токены, статус) |
| `apps/backend/src/profile/entities/learner-profile.entity.ts` | LearnerProfile entity (одна строка: уровень, история, цели, частые ошибки, методика) |
| `apps/backend/src/chat/entities/` | Session / SessionMessage entity (занятия и реплики диалога) |

## Сущности

### User

Таблица `user` — авторизация и управление пользователями.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| login | string | unique, not null |
| passwordHash | string | not null |
| role | varchar | default 'user', values: 'admin', 'user' |
| createdAt | datetime | — |
| updatedAt | datetime | — |

### File

Таблица `file` — метаданные файлов в S3. Создаётся при прямой загрузке (`inStorage=true`) и при запросе presigned-upload (`inStorage=false`, подтверждается через `update-meta`).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| fileKey | varchar(512) | unique, not null |
| originalName | varchar | nullable |
| size | varchar | nullable (строка — байты) |
| contentType | varchar | nullable |
| inStorage | boolean | default false |
| userId | integer | nullable |
| createdAt | datetime | — |
| updatedAt | datetime | — |

### Books / BookChapter / ReadingProgress

Библиотека чтения (семантика и API — `docs/areas/books.md`). Текст глав хранится
**в БД** (санитизированный HTML), исходный файл книги — на диске (`BOOKS_DIR`,
в деплое `/data/books`, тот же том, что SQLite).

`books` — загруженная книга. `deleted_at` — мягкое удаление: строка и главы
остаются, TypeORM сам исключает их из обычных выборок.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| title | varchar(512) | not null |
| author | varchar(512) | not null, default '' |
| format | varchar(16) | not null, `epub` \| `fb2` |
| file_name | varchar(255) | default '', имя файла в `BOOKS_DIR` (`<id>.<ext>`) |
| file_size | integer | default 0, байты |
| chapter_count | integer | default 0 (библиотека не джойнит главы ради счётчика) |
| created_at / updated_at | datetime | — |
| deleted_at | datetime | nullable — мягкое удаление |

`book_chapters` — главы по порядку чтения. Уникальность `(book_id, chapter_index)`,
каскад от книги, индекс `IDX_book_chapters_book_id`.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| book_id | integer | FK → `books.id`, `ON DELETE CASCADE` |
| chapter_index | integer | not null, с нуля; unique вместе с `book_id` |
| title | varchar(512) | default '' |
| html | text | санитизированный HTML (белый список тегов, без атрибутов) |
| length | integer | default 0 — длина текста в символах (процент и восстановление позиции) |

`reading_progress` — одна строка на книгу (`book_id` unique): глава + смещение в
символах + процент. К `userId` не привязана (владелец один), каскад от книги.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| book_id | integer | unique, FK → `books.id`, `ON DELETE CASCADE` |
| chapter_index | integer | default 0 |
| char_offset | integer | default 0 — смещение внутри главы в символах |
| percent | real | default 0, 0–100 |
| updated_at | datetime | — |

### Lexeme

Словарь слов из книг (семантика и API — `docs/areas/lexemes.md`). Владелец один,
к `user_id` не привязан. Удаление мягкое (`deleted_at`): строка остаётся в БД,
история и статистика по словам не теряются.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| text | varchar(255) | not null — слово/фраза в нормализованном виде |
| translation | text | nullable — компактный перевод (~300 символов, без HTML) |
| context | text | not null — предложение, в котором встретилось слово |
| source_book_id | integer | nullable — книга-источник (проверяется в сервисе); `NULL` — слово добавлено вручную |
| source_chapter_index | integer | default 0 |
| source_offset | integer | default 0 — смещение выделения в тексте главы, в символах |
| status | varchar(16) | default `new` (FSRS-состояние живёт в `cards`, см. `docs/areas/cards.md`) |
| created_at | datetime | — |
| deleted_at | datetime | nullable — мягкое удаление |

Уникальный ключ `UQ_lexemes_source` по `(source_book_id, source_chapter_index,
source_offset, text)`: повторный тап по тому же слову в том же месте не создаёт
дубликат (API отдаёт 200 с существующей записью).

Ручные слова (`source_book_id IS NULL`) в этом ключе не сталкиваются — в SQLite и
PostgreSQL `NULL` не равен `NULL`, поэтому их уникальность держит **частичный
уникальный индекс** `UQ_lexemes_manual_text` по `LOWER(text) WHERE source_book_id IS
NULL` (миграция `1796400000000-AddLexemeManualSource.ts`): повторная отправка формы
«Добавить слово» не создаёт дубликат. То же слово из книги и из ручного ввода —
разные записи (у них разный контекст).

Статус изучения (`new | learning | mature`) в таблице не хранится: колонка `status` —
историческая заглушка, а реальный статус считается из `cards`/`reviews` в
`LexemesService` (один агрегат на список).

### Card

Таблица `cards` — карточка повторения, **производная** от лексемы (D20). Одна
лексема даёт две карточки: `word_tr` и `tr_word`. Карточки руками не правятся:
меняется лексема или методика генерации. FSRS и API — `docs/areas/cards.md`.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| lexeme_id | integer | not null, индекс `IDX_cards_lexeme_id` |
| direction | varchar(16) | not null, `word_tr` \| `tr_word`; unique вместе с `lexeme_id` |
| deck | varchar(32) | default `default` (деки/теги — отдельная задача) |
| srs_json | text | nullable — снимок карточки `ts-fsrs` целиком (даты внутри — строки) |
| due_at | datetime | nullable, индекс `IDX_cards_due_at` — проекция снимка для выборок |
| state | varchar(16) | default `new` — проекция снимка: `new`/`learning`/`review`/`relearning` |
| created_at | datetime | — |
| deleted_at | datetime | nullable — мягкое удаление (пропадает из очереди, история оценок остаётся) |

### Review

Таблица `reviews` — журнал оценок (append-only). Ссылается и на лексему, и на
карточку: история повторений слова переживает перегенерацию карточек (D20).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| lexeme_id | integer | not null, индекс `IDX_reviews_lexeme_id` |
| card_id | integer | nullable, индекс `IDX_reviews_card_id` (окно идемпотентности) |
| direction | varchar(16) | not null — направление карточки на момент оценки |
| mode | varchar(16) | not null, `self` \| `choice` |
| rating | varchar(16) | not null, `again` \| `hard` \| `good` \| `easy` |
| reviewed_at | datetime | not null, индекс `IDX_reviews_reviewed_at` — счётчики дня |
| elapsed_days | integer | default 0 — целых суток с предыдущей оценки (для новой — с `created_at` карточки) |

### Setting

Таблица `settings` — пары «ключ → JSON». Часть поведения принадлежит владельцу,
а не коду; сейчас единственный ключ — `cards` (`{ newPerDay }`).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| key | varchar(64) | not null, unique (`UQ_settings_key`) |
| value_json | text | not null — JSON-строка раздела настроек |

Валидация значений — в `SettingsService`: при чтении битое или выходящее за
границы значение заменяется дефолтом, поэтому ручная правка БД не ломает экран.

### LlmCall

Таблица `llm_calls` — журнал вызовов LLM (шлюз `apps/backend/src/llm/`).
Персональных данных нет: только модель, назначение, токены, время и статус —
ни промптов, ни ответов, ни ключа.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| model | varchar(128) | not null — id модели (`...:free`); при отказе до вызова — `-` |
| purpose | varchar(32) | not null — `chat` \| `translate` \| `grade` \| `extract` \| `json` \| `health` \| `ping` |
| tokens_in | integer | default 0 — токены промпта |
| tokens_out | integer | default 0 — токены ответа |
| duration_ms | integer | default 0 — длительность вызова |
| status | varchar(16) | default `ok`, значения `ok` / `error` |
| error_code | varchar(64) | nullable — код шлюза (`llm_unavailable`, `llm_invalid_json`, ...) |
| created_at | datetime | default `datetime('now')` (UTC), индекс `IDX_llm_calls_created_at` |

Строка пишется на **каждый** вызов, включая неуспешный: 429/5xx и ответы, не
прошедшие Zod, тоже расходуют квоту провайдера. Дневной лимит
(`LLM_DAILY_TOKEN_LIMIT`) считается SQL-суммой `tokens_in + tokens_out` за
`date(created_at, 'localtime')` — то же представление времени, что у `app_opens`.

Смысл полей, коды ошибок, health и журналирование — `docs/areas/llm.md`.

### LearnerProfile

Таблица `learner_profile` — ровно одна строка (`id = 1`): профиль владельца.
Из неё собирается системный промпт репетитора (`docs/areas/chat.md`).

| Column | Type | Constraints |
|--------|------|-------------|
| id | integer (PK) | всегда `1` |
| level | varchar(4) | nullable — стартовый уровень CEFR (`A1`…`C2`, `B1+`); начальная калибровка |
| level_history_json | text | default `[]` — `[{ level, confirmedAt, note? }]`, только дописывается |
| goals_json | text | default `[]` — массив целей (строки) |
| errors_json | text | default `[]` — `[{ kind, example, lastSeen }]`, до 50 записей |
| method_json | text | default `{}` — методика (`{ notes }`) |
| updated_at | datetime | обновляется при правке |

JSON-поля хранятся текстом (как `settings.value_json`): состав свободный, а при
чтении битое значение заменяется пустым, поэтому ручная правка БД не ломает ни
экран, ни промпт.

### Session

Таблица `sessions` — занятие (разговор с репетитором).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| kind | varchar(16) | default `chat` (позже `essay` / `speaking-text`) |
| title | varchar(200) | заголовок из первого сообщения (~60 символов) либо «Занятие <дата>» |
| summary_json | text | nullable — резюме занятия (пишется позже) |
| occurred_at | datetime | когда занятие было; обновляется каждой репликой, индекс `IDX_sessions_occurred_at` |
| created_at | datetime | default `datetime('now')` |
| deleted_at | datetime | nullable — мягкое удаление |

### SessionMessage

Таблица `session_messages` — реплики занятия.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| session_id | integer | not null, индекс `IDX_session_messages_session_id` |
| role | varchar(16) | `user` / `assistant` / `system` |
| content | text | текст реплики (markdown-минимум разбирает клиент) |
| tokens_in | integer | nullable — `NULL`, если провайдер не прислал `usage` |
| tokens_out | integer | nullable — то же |
| interrupted | boolean | default `false` — ответ оборвался, текст частичный |
| created_at | datetime | default `datetime('now')` |

Порядок записи: реплика ученика — **до** вызова модели, ответ — по завершении;
обрыв сохраняет частичный текст с `interrupted = true` (иначе вопрос остался бы
без ответа, а потраченные токены — без следа).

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

## Seeding

При `OnModuleInit` в `AppModule`: если в таблице `user` нет записей — создаётся первый админ (role='admin') из `ADMIN_LOGIN` / `ADMIN_PASSWORD` env vars.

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