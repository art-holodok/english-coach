# Database entities — таблицы проекта

Все таблицы схемы SQLite (TypeORM-сущности) с колонками и ограничениями.
Режимы БД, миграции, утилиты и правила изменения схемы — **`database-structure.md`**;
семантика модулей — `docs/areas/<module>.md`.

## User

Таблица `user` — авторизация и управление пользователями.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| login | string | unique, not null |
| passwordHash | string | not null |
| role | varchar | default 'user', values: 'admin', 'user' |
| createdAt | datetime | — |
| updatedAt | datetime | — |

## File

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

## Books / BookChapter / ReadingProgress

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

## Lexeme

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

Уникальность ручных слов (`source_book_id IS NULL`) держит частичный индекс
`UQ_lexemes_manual_text` по `LOWER(text)` (в SQLite/PostgreSQL `NULL` не равен
`NULL`) — подробности в `docs/areas/lexemes.md`.

Статус изучения (`new | learning | mature`) в таблице не хранится: колонка `status` —
историческая заглушка, а реальный статус считается из `cards`/`reviews` в
`LexemesService` (один агрегат на список).

## Card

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

## Review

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

## Setting

Таблица `settings` — пары «ключ → JSON». Часть поведения принадлежит владельцу,
а не коду; сейчас единственный ключ — `cards` (`{ newPerDay }`).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| key | varchar(64) | not null, unique (`UQ_settings_key`) |
| value_json | text | not null — JSON-строка раздела настроек |

Валидация значений — в `SettingsService`: при чтении битое или выходящее за
границы значение заменяется дефолтом, поэтому ручная правка БД не ломает экран.

## LlmCall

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

## LearnerProfile

Таблица `learner_profile` — ровно одна строка (`id = 1`): профиль владельца.
Из неё собирается системный промпт репетитора (`docs/areas/chat.md`).

| Column | Type | Constraints |
|--------|------|-------------|
| id | integer (PK) | всегда `1` |
| level | varchar(4) | nullable — текущий уровень CEFR (`A1`…`C2`, `B1+`); **только для чтения**, пишет `LevelService` (D29) |
| level_history_json | text | default `[]` — `[{ level, confirmedAt, note?, reason? }]`, только дописывается |
| level_signals_json | text | default `[]` — последние сигналы уровня `[{ signal, source, sourceId, reason, at }]`; накопилось 3 одинаковых подряд — уровень сдвинулся, список очищен |
| goals_json | text | default `[]` — массив целей (строки) |
| errors_json | text | default `[]` — `[{ kind, example, lastSeen }]`, до 50 записей; пока ручной (переедет на `error_events` в `progress_and_error_drills`) |
| method_json | text | default `{}` — методика (`{ notes }`) |
| updated_at | datetime | обновляется при правке |

## Session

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

## SessionMessage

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

## ErrorTopic

Таблица `error_topics` — **справочник** закрытого списка тем (D29). Это данные, а
не код: LLM разрешено возвращать только коды отсюда. Наполняется идемпотентным
сидом при старте (`ON CONFLICT(code) DO UPDATE`), поэтому новую тему добавляют
правкой `errors/error-topics.seed.ts`, без миграции и без пересчёта истории.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| code | varchar(40) | not null, unique (`IDX_error_topics_code`) — snake_case, уходит в LLM |
| label_ru | varchar(80) | not null — подпись для экрана и фильтров |
| weight | integer | default 3, 1..5 — вклад темы в оценку уровня |
| drill_recipe_json | text | nullable — рецепт мини-отработки (D22), пока `NULL`; сид его не затирает |
| active | boolean | default true — `false`: новые события не принимаются, старые не считаются |

## ErrorEvent

Таблица `error_events` — append-only журнал ошибок (D29). Не правится и не
удаляется: из него считаются витрина и уровень, как `reviews` считаются из
оценок (D20/D23).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| topic_code | varchar(40) | not null — код из `error_topics` |
| excerpt | varchar(200) | default '' — фраза владельца, как было |
| correction | varchar(200) | default '' — как надо |
| confidence | real | default 0.5, 0..1; `< 0.6` — в фокус и оценку уровня не идёт |
| source | varchar(16) | `chat` \| `review` \| `essay` \| `drill` |
| source_id | integer | not null — id реплики / оценки / сочинения внутри вида |
| excerpt_hash | varchar(40) | not null — SHA-1 нормализованного `excerpt` (идемпотентность) |
| created_at | datetime | default `datetime('now')` (UTC), индекс `IDX_error_events_topic_created` по `(topic_code, created_at)` |

Уникальность `UQ_error_events_source_topic_excerpt` по
`(source_id, source, topic_code, excerpt_hash)`: повторный разбор того же
источника дублей не создаёт (вставка идёт с `orIgnore`).

## ProgressSnapshot

Таблица `progress_snapshots` — недельные срезы прогресса (D29). Таблица **только
дополняется**: `period_start` уникален, вставка `orIgnore`, поэтому история
прогресса никогда не перезаписывается.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| period_start | date | not null, unique (`IDX_progress_snapshots_period_start`) — понедельник недели `YYYY-MM-DD` |
| level_json | text | default `{}` — `{ grammar, vocabulary, writing }`, числа 0..100 |
| errors_json | text | default `[]` — топ тем недели `[{ code, events, confidenceAvg }]` |
| created_at | datetime | default `datetime('now')` (UTC) |

## DistillJob

Таблица `distill_jobs` — «очередь» фонового разбора без брокера (D29). Состояние
живёт в таблице, поэтому рестарт сервера не теряет разбор; воркер —
`setInterval` в процессе backend (`errors/distill.service.ts`).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| source | varchar(16) | `chat` \| `review` \| `essay` \| `drill`; unique вместе с `source_id` (`UQ_distill_jobs_source`) |
| source_id | integer | not null — id источника внутри вида |
| status | varchar(16) | default `pending`, `pending` \| `done` \| `failed`; индекс `IDX_distill_jobs_status` |
| attempts | integer | default 0 — растёт на каждой ошибке LLM (3 → `failed`) |
| last_error | text | nullable — код/короткая причина, без текста владельца |
| word_count | integer | default 0 — длина текста в словах: знаменатель «событий на 100 слов» |
| text | text | default '' — текст владельца для разбора (обрезан при постановке, ≤8000) |
| created_at / updated_at | datetime | `created_at` ставит БД (UTC), `updated_at` — приложение |
