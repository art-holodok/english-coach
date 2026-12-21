# Database entities — таблицы проекта

Таблицы библиотеки, словаря и карточек (TypeORM-сущности) с колонками и
ограничениями. Вторая половина схемы — занятия, профиль, ошибки/прогресс и
настройки — в **`database-entities-learning.md`**.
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

`reading_events` (этап 9, `migrations/1797500000000-AddReadingEvents.ts`) — лёгкий журнал
**дочитанных глав** (вход в интенсивность «Плана» как модуль `reading`, семантика —
`docs/areas/planner.md`). Строку пишет только сервер (`BooksService.saveProgress`)
при переходе `chapterIndex` **вперёд**; скролл в той же главе и возврат назад — не события.
Удаления книги каскадное (мягкое удаление книги историю оставляет).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| book_id | integer | not null, FK → `books.id`, `ON DELETE CASCADE` |
| chapter_index | integer | default 0 — номер главы, в которую перешли (с нуля) |
| created_at | datetime | default `datetime('now')` (UTC), индекс `IDX_reading_events_created_at` |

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
| mode | varchar(16) | not null, `self` \| `choice` \| `production`; индекс `IDX_reviews_mode_reviewed_at` (`mode`, `reviewed_at`) — дневной лимит продукции |
| rating | varchar(16) | not null, `again` \| `hard` \| `good` \| `easy` |
| reviewed_at | datetime | not null, индекс `IDX_reviews_reviewed_at` — счётчики дня |
| elapsed_days | integer | default 0 — целых суток с предыдущей оценки (для новой — с `created_at` карточки) |
| llm_rating | varchar(16) | nullable — что предложила модель в продуктивном режиме (D26); `rating` остаётся итоговой оценкой владельца (`migrations/1797000000000-AddReviewLlmRating.ts`) |
| client_event_id | varchar(64) | nullable, уникальный индекс `UQ_reviews_client_event_id` — ключ идемпотентности офлайн-события (uuid с клиента, D23); `NULL` у онлайн-оценок и не конфликтует в уникальном индексе (`migrations/1797100000000-AddReviewClientEventId.ts`) |

## PlannerActivityTime

Таблица `planner_activity_time` — время активности «Плана» (этап 8.1; семантика, API и экран —
`docs/areas/planner.md`, миграция `migrations/1797400000000-AddPlanner.ts`).

Единица хранения — **агрегат «день + модуль»**, а не событие: одна строка на пару
`(day, module)`, поэтому таблица не растёт от каждого тика таймера на клиенте. Запись —
`INSERT ... ON CONFLICT (day, module) DO UPDATE` (`PlannerService.addTime`) — секунды
складывает БД.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| day | varchar(10) | not null — календарный день сервера `YYYY-MM-DD` (`date('now','localtime')`) |
| module | varchar(16) | not null — `cards` \| `exercises` \| `essays` \| `chat` \| `drills` \| `reading` |
| seconds | integer | not null, default 0 — секунды активного времени за день в модуле |
| updated_at | datetime | not null — когда строку обновили (`datetime('now')`) |

Уникальный индекс `UQ_planner_activity_time_day_module` по `(day, module)` — не только
ограничение, но и рабочий ключ `ON CONFLICT`. **Интенсивность в БД не хранится** — она
всегда пересчитывается из `reviews`, `exercise_attempts`, `drill_attempts`, `essays`,
`session_messages`, `reading_events` (`planner.intensity.ts`), поэтому смена весов миграции не требует.

## Занятия, ошибки, упражнения и служебные таблицы

`settings`, `llm_calls`, `learner_profile`, `sessions`/`session_messages` и таблицы
учёта ошибок (D29) — в **`database-entities-learning.md`**: они описывают занятия,
прогресс и уровень, а не библиотеку/словарь. Упражнения на чанках (D22: `exercise_recipes`,
`exercise_attempts`) — **`database-entities-exercises.md`**; контракт —
`docs/areas/exercises.md`. Время активности «Плана» (`planner_activity_time`) — выше,
семантика — `docs/areas/planner.md`.
