# Database entities — упражнения

Таблицы упражнений: рецепты-данные и история попыток на чанках (D22, этап 7) и
учебниковые упражнения (D32, этап 10.2). Остальные таблицы —
`database-entities.md` (библиотека, словарь, карточки) и
`database-entities-learning.md` (занятия, профиль, ошибки/прогресс, настройки);
режимы БД и миграции — `database-structure.md`; семантика и контракт —
`docs/areas/exercises.md` и `docs/areas/textbook-exercises.md`.

## ExerciseRecipe

Таблица `exercise_recipes` — рецепты упражнений (D22): **данные, а не код**.
Строка = тип упражнения: `renderer` (примитив отрисовки) + `steps_json` (схема
шагов). Сид — `recipes.seed.ts` (`upsert` по `key` при старте API, в миграцию не
входит).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| key | varchar(60) | not null, уникальный индекс `UQ_exercise_recipes_key` — он же `recipeKey` в API и `exercise_attempts.recipe_key` |
| title_ru | varchar(120) | not null — подпись по-русски |
| renderer | varchar(16) | not null — `mask` \| `choice` \| `typing` \| `order` (набор фиксирован в `EXERCISE_RENDERERS`) |
| steps_json | text | default `'[]'` — JSON-массив `ExerciseRecipeStep[]` (материал, источник эталона, `optionCount`, `accept`, `requires`) |
| prompt_template | text | nullable — резерв под LLM-рецепты (в v1 `NULL`); заданный руками в БД сид не затирает |
| enabled | boolean | default true — `false`: рецепт не попадает в дневной набор, строка и история остаются |
| sort | integer | default 0 — порядок обхода при сборке набора |
| created_at / updated_at | datetime | default `datetime('now')` |

Правила:

- сид обновляет подпись/рендерер/шаги/`sort` по `key` и **не удаляет** строки,
  которых в сиде больше нет (на `key` ссылается история попыток);
- `enabled = false`, выставленный в БД, сильнее сида — после рестарта рецепт сам не
  включится;
- битый `steps_json` — рецепт пропускается сервисом с `warn`, а не валит API.

## ExerciseAttempt

Таблица `exercise_attempts` — история ответов в упражнениях, **построчно** (одна
строка на задание попытки, в отличие от `drill_attempts`). Так видно, какой рецепт и
какая лексема «не идут», без пересчёта.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| attempt_id | varchar(64) | not null, индекс `IDX_exercise_attempts_attempt_id` (поиск попытки при повторе); uuid с клиента — ключ идемпотентности |
| item_id | varchar(64) | not null — uuid задания из `GET /api/exercises/daily` (дневной набор в БД не хранится); unique вместе с `attempt_id` (`UQ_exercise_attempts_attempt_item`) |
| recipe_key | varchar(60) | not null — ключ рецепта (`exercise_recipes.key`) |
| lexeme_id | integer | default 0 — лексема, на которой собрано задание |
| answer | text | default `''` — ответ как пришёл (сырой текст) |
| correct | boolean | default false — результат мягкой проверки на момент ответа |
| expected | text | nullable — эталон на момент ответа: повтор по `attemptId` обязан отдать тот же разбор, даже если слово удалили или наступил следующий день |
| created_at | datetime | default `datetime('now')`, индекс `IDX_exercise_attempts_created_at` |

Правило: повторная отправка того же `attemptId` не плодит строки (уникальный индекс
`(attempt_id, item_id)` ловит и гонку двух одинаковых запросов) — сервис отдаёт
записанный разбор.

## TextbookExercise

Таблица `textbook_exercises` — учебниковые упражнения (D32, этап 10.2): текст из
учебника, разобранный в пункты с пропусками. Отдельная таблица, а не
`exercise_recipes`: у упражнения свои текст и эталоны. Попытки — в
`textbook_attempts`.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| title | varchar(200) | not null — заголовок |
| source | varchar(200) | nullable — источник («Murphy Unit 5») |
| instruction | varchar(2000) | nullable — задание словами |
| bank_json | text | nullable — JSON-массив слов банка (≤ 40) для перетаскивания; `NULL` (или `[]`) ⇒ `kind = 'typing'` |
| items_json | text | not null default `'[]'` — JSON-массив `TextbookItem[]` (`id` `i1..iN`, `segments`, `answers`, `alternatives?`) |
| created_at | datetime | default `datetime('now')`, индекс `IDX_textbook_exercises_created_at` (список «свежие сверху») |
| updated_at | datetime | default `datetime('now')` — когда правили |

Правила: `items`/`bank` проходят строгую валидацию при записи (`POST`/`PATCH`)
и устойчиво читаются из БД (`readStoredItems`/`readStoredBank`, битое — отбрасывается).
Удаление упражнения (`DELETE /:id`) физически удаляет и его попытки.

## TextbookAttempt

Таблица `textbook_attempts` — история прохождения учебниковых упражнений, **одна
строка на попытку целиком** (в отличие от `exercise_attempts`).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| exercise_id | integer | not null, индекс `IDX_textbook_attempts_exercise_id` — `textbook_exercises.id` (попытки удаляются сервисом вместе с упражнением) |
| attempt_id | varchar(64) | not null, уникальный индекс `UQ_textbook_attempts_attempt_id` — uuid клиента, ключ идемпотентности |
| correct | integer | not null default 0 — верных пропусков |
| total | integer | not null default 0 — всего пропусков на момент попытки |
| percent | integer | not null default 0 — `round(correct / total * 100)` |
| answers_json | text | not null default `'[]'` — разбор `TextbookItemResult[]` (что ввели, верно ли, эталон) для повтора по `attemptId` |
| created_at | datetime | default `datetime('now')`, индекс `IDX_textbook_attempts_created_at` (свежие попытки; агрегат «Плана») |

Правило: повторная отправка того же `attemptId` не создаёт строку — сервис отдаёт
записанный разбор из `answers_json`; гонка ловится уникальным `attempt_id`.
Попытки читает SQL-агрегат «Плана» (`planner/planner.service.ts`, 2 балла в модуль
`exercises` — `docs/areas/planner.md`).

## ScenarioExercise

Таблица `scenario_exercises` — сценарий конструктора (D32, этап 10.3): описание
методики словами, собранное моделью в три этапа на общих предложениях.
Попытки — в `scenario_attempts`.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| title | varchar(200) | not null — название сценария |
| description | varchar(4000) | not null default `''` — описание методики словами |
| stages_json | text | not null default `'{}'` — JSON `{ stages, items }`: три этапа (`bank_fill` с `bank`, `chunk_pick`, `chunk_gap`) и общий массив пунктов (`id` `i1..iN`, `text`, `segments`, `answers`, `chunks[{ id `c1..cN`, text, translation, start, end }]`) |
| created_at | datetime | default `datetime('now')`, индекс `IDX_scenario_exercises_created_at` (список «свежие сверху») |
| updated_at | datetime | default `datetime('now')` — когда правили |

## ScenarioAttempt

Таблица `scenario_attempts` — история прохождения сценариев, **одна строка на
попытку целиком** (три шага).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| exercise_id | integer | not null, индекс `IDX_scenario_attempts_exercise_id` — `scenario_exercises.id` (попытки удаляются сервисом вместе со сценарием) |
| attempt_id | varchar(64) | not null, уникальный индекс `UQ_scenario_attempts_attempt_id` — uuid клиента, ключ идемпотентности |
| answers_json | text | not null default `'{}'` — присланные ответы (`bankAnswers`, `pickedChunks`, `chunkAnswers`) |
| result_json | text | not null default `'{}'` — полный разбор `ScenarioAttemptResult` для повтора по `attemptId` |
| correct | integer | not null default 0 — верных ответов (пропуски `bank_fill` + отмеченные чанки) |
| total | integer | not null default 0 — всего проверяемых ответов |
| percent | integer | not null default 0 — `round(correct / total * 100)` |
| created_at | datetime | default `datetime('now')`, индекс `IDX_scenario_attempts_created_at` (свежие попытки; агрегат «Плана») |

Правило: повторная отправка того же `attemptId` не создаёт строку — сервис отдаёт
записанный разбор из `result_json`; гонка ловится уникальным `attempt_id`.
Попытки читает SQL-агрегат «Плана» (`planner/planner.service.ts`, 3 балла в модуль
`exercises` — `docs/areas/planner.md`).
