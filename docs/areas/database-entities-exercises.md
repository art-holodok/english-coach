# Database entities — упражнения на чанках

Таблицы упражнений (D22, этап 7): рецепты-данные и история попыток. Остальные
таблицы — `database-entities.md` (библиотека, словарь, карточки) и
`database-entities-learning.md` (занятия, профиль, ошибки/прогресс, настройки);
режимы БД и миграции — `database-structure.md`; семантика и контракт —
`docs/areas/exercises.md`.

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
