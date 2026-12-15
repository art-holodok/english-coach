# Database entities — занятия, ошибки, настройки

Вторая половина схемы: настройки, вызовы LLM, кэш переводов, профиль ученика,
занятия и учёт ошибок/прогресса (D29). Библиотека, словарь и карточки —
**`database-entities.md`**; упражнения на чанках (D22: `exercise_recipes`,
`exercise_attempts`) — **`database-entities-exercises.md`**; режимы БД и миграции —
`database-structure.md`; семантика модулей — `docs/areas/<module>.md` (`chat.md`,
`errors.md`, `llm.md`, `exercises.md`).

## Setting

Таблица `settings` — пары «ключ → JSON». Часть поведения принадлежит владельцу,
а не коду. Сейчас пять разделов: `cards`, `chat`, `drills`, `llm`, `planner`.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| key | varchar(64) | not null, unique (`UQ_settings_key`) |
| value_json | text | not null — JSON-строка раздела настроек |

Содержимое разделов (`SettingsService`):

| key | `value_json` | Кто правит |
|---|---|---|
| `cards` | `{ newPerDay: 10, productionPerDay: 5 }` — лимиты новых карточек (1..200) и продуктивных повторов (0..50, `0` — выключено) в день | владелец на `/cards` и `/settings` |
| `chat` | `{ coaching: true }` — «Разбор» / «Свободный разговор»: во втором режиме промпт не получает «темы в фокусе» (D29) | владелец тумблером в занятии |
| `drills` | `{ last: { articles: '2026-12-04' } }` — когда тему отрабатывали (`YYYY-MM-DD`, Москва) | только сервер (`POST /api/drills/attempt`) |
| `llm` | `{ brain: 'nvidia/nemotron-3.5-super-vl:free', chat: 'nvidia/nemotron-3.5-super-vl:free' }` — id моделей из каталога (`llm-catalog.ts`); битое/чужое/без-JSON («мозг») значение читается дефолтом | владелец на `/settings` |
| `planner` | `{ dailyIntensity: 0, mix: { cards: 0, exercises: 0, essays: 0, chat: 0 } }` — цель «Плана»: баллы в день (`0..500`, `0` = не задана) и доли разделов (`0..100`, в сумме `0` или `100`) | владелец на `/plan` (`PATCH /api/planner/goal`, не через `PATCH /api/settings`) |

Валидация значений — в `SettingsService`: при чтении битое или выходящее за
границы значение заменяется дефолтом, поэтому ручная правка БД не ломает экран.
Раздела `drills` нет в `PATCH /api/settings` — клиент отметки не правит
(`whitelist: true` его отбрасывает); `planner` тоже вне `PATCH /api/settings` — у цели
своя ручка и своя проверка суммы микса (`docs/areas/planner.md`).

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

## Translation

Таблица `translations` — кэш переводов предложений и абзацев (модуль
`apps/backend/src/translation/`, решение D31). Зачем: перевод делает LLM, каждое
обращение тратит дневной лимит токенов, а один и тот же абзац читается не один
раз; кэш в памяти не пережил бы рестарт контейнера. Пишет **только сервер**
(`POST /api/translate`): клиент присылает текст, а не перевод.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| hash | varchar(64) | not null, unique (`UQ_translations_hash`) — `sha256(kind + text + model)` |
| kind | varchar(16) | not null — `sentence` \| `paragraph` |
| text | text | not null — нормализованный запрос (пробелы схлопнуты): то, что ушло модели |
| translation | text | not null — готовый перевод простым текстом (без markdown) |
| model | varchar(128) | not null — модель, которая перевела (при снятой — запасная каталога) |
| created_at | datetime | default `datetime('now')` (UTC) |

Модель в ключе — намеренно: разные модели переводят по-разному, и после смены
модели в `/settings` старый перевод не должен выдаваться как новый. Повторный
запрос того же `hash` — `cached: true` без вызова модели. Приватность (R9):
здесь лежит только фрагмент, который владелец сам попросил перевести; глава
целиком не сохраняется. Устройство, промпт и коды ошибок — `docs/areas/llm.md`.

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
| errors_json | text | default `[]` — `[{ kind, example, lastSeen }]`, до 50 записей; ручной слой, отдельно от автоматического журнала `error_events` (`docs/areas/chat.md`) |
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
| drill_recipe_json | text | nullable — рецепт мини-отработки `{ items: [{ excerpt, correction, accept? }] }`; заполнен сидом для всех 12 тем, сид его не затирает |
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

## DrillAttempt

Таблица `drill_attempts` — журнал мини-отработок (D29,
`progress_and_error_drills`). Нужна для трёх вещей: идемпотентность попытки,
правило «закрыто» и история попыток без пересчёта. События ошибок пишутся
отдельно — в `error_events` (`source = 'drill'`, `source_id` = id попытки).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| topic_code | varchar(40) | not null — код темы из `error_topics` |
| started_at | varchar(40) | not null — ISO-время начала попытки от клиента; unique вместе с `topic_code` (`UQ_drill_attempts_topic_started`) |
| score | real | default 0 — доля верных 0..1 |
| correct / total | integer | default 0 — «4 из 5» |
| success | boolean | default false — `score ≥ 0.8` |
| closed | boolean | default false — тема закрыта этой и последующими попытками |
| results_json | text | default `[]` — ответ по каждому заданию (`eventId`/`templateIndex`, `excerpt`, `correct`, `expected`, `yourAnswer`) |
| created_at | datetime | default `datetime('now')` — граница правила «закрыто»; индекс `IDX_drill_attempts_topic_created` по `(topic_code, created_at)` |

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

## Essay

Таблица `essays` — сочинения (этап 6). Текст владельца **хранится целиком** (это
его история), а разбор остаётся производной: ошибки живут в append-only
`error_events` (`source = 'essay'`, `source_id = essays.id`), поэтому прогресс и
«темы в фокусе» видят сочинение без отдельной связки. Семантика, ручки и статусы —
`docs/areas/essays.md`; миграция `1797200000000-AddEssays.ts` (переносит легаси-
сочинения из `distill_jobs` с сохранением `id = source_id`).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| topic | varchar(200) | default `''` — тема; пустая — только у легаси-сочинений (`POST /api/progress/essay` темы не передавал) |
| topic_source | varchar(16) | default `manual`; `llm` \| `manual` — тему придумал репетитор или вписал владелец |
| text | text | default `''` — текст целиком, ≤8000 символов (столько же уходит в разбор) |
| word_count | integer | default 0 — слова: счётчик экрана и порог «≥30 слов» |
| status | varchar(16) | default `draft`; `draft` \| `submitted` \| `reviewed` \| `failed` — **кэш** разбора (истина — в `distill_jobs`); индекс `IDX_essays_status` |
| distill_job_id | integer | nullable — id задачи разбора; `null` — сочинение ещё не отправляли |
| hint | varchar(400) | nullable — подсказка репетитора к теме (контекст задания, модель её не разбирает) |
| target_words | integer | nullable — объём задания 80–150; `null` — тема была ручной |
| feedback | text | nullable — общий отзыв модели (≤600), только у успешного разбора; отдельная колонка, а не строка журнала |
| created_at / updated_at | datetime | `created_at` — вставка, `updated_at` — правка/отправка/итог разбора; индекс `IDX_essays_created_at` (список свежих сверху) |

Ограничения и правила:

- `status` — **кэш**: `GET /api/essays/:id` вычисляет его из `distill_jobs` по
  `distill_job_id`, а колонку обновляет `DistillService` по итогу; расхождение
  возможно только коротко (после сбоя записи), и экран покажет правду;
- задача «своя» только если её id равен `distill_job_id`: у легаси-сочинений id
  пересекаются с пространством `distill_jobs`;
- уникального ключа по теме нет: сочинений может быть сколько угодно;
- удаление **физическое** (`DELETE /api/essays/:id`) вместе с задачей и событиями
  журнала: `excerpt` — дословные фрагменты удалённого текста.

## ThemeProfile

Таблица `theme_profiles` — профили вида (кастомизация темы, D30). На сервере лежат
**только наборы настроек**: «активный» профиль не хранится — устройство помнит его
`id` в cookie `theme_profile`, поэтому на телефоне и на ноутбуке может быть разный
вид при одних и тех же профилях.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| user_id | integer | not null, FK → `user(id)` `ON DELETE CASCADE` (`FK_theme_profiles_user_id`); индекс `IDX_theme_profiles_user_id` (по нему строится список) |
| name | varchar(40) | not null — 1–40 символов **после** `trim` (проверяет DTO) |
| settings_json | text | default `'{}'` — JSON `ThemeTune` (акцент, заливка и её плотность по темам, фон, узор, шрифт, `photo`) |
| created_at / updated_at | datetime | `created_at` — вставка, `updated_at` — правка (`PATCH`); список упорядочен по `id ASC` |

Ограничения и правила:

- **не больше 3 профилей на пользователя** — считает сервер (`ThemeProfilesService.create`),
  не UI; 4-й `POST` → `409 PROFILE_LIMIT`;
- чужой профиль не читается и не правится: все запросы идут с `where: { id, userId }`,
  ответ — `404`, а не `403` (не подтверждаем существование чужих записей);
- `settings_json` — свободная JSON-строка (как `settings.value_json`): корректность
  обеспечивает сервис при чтении (битое/неизвестное → дефолт «чистых тем», не `500`);
- `settings.photo = { fileId, url }` ссылается на файл из `file`; **при удалении
  профиля файл не удаляется** — на него может ссылаться другой профиль (и несколько
  устройств). Очистка сиротских файлов — отдельная задача, не эта.
