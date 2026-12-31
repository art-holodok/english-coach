# Учёт ошибок и прогресса (`apps/backend/src/errors/`)

Журнал ошибок вместо ручного списка в профиле: справочник тем + append-only
события + вычисляемые витрины (уровень, «темы в фокусе», недельные срезы).
Пользователь ничего не вводит и не подтверждает — статистика и уровень
производятся автоматически. Задача — `tasks/todo/error_tracking_core.md`,
решение — **D29** (`docs/tutor/10-decisions.md`), контракт LLM —
`docs/tutor/30-ai-and-agents.md` §«Дистилляция ошибок и уровня».

Модуль `ErrorsModule` импортируют `ChatModule` (поставить задачу разбора),
`CardsModule` (то же плюс синхронная запись ошибок продукции — `recordErrors`,
и справочник тем для промпта грейдера) и `EssaysModule` (разбор сочинения,
«темы в фокусе» для темы и подписи тем в разборе); обратных зависимостей нет
(очередь живёт в БД, `essays.status` пишется напрямую).
Ядро учёта — `tasks/todo/error_tracking_core.md`; экран «Прогресс» и
мини-отработки — `tasks/todo/progress_and_error_drills.md` (ручки `/api/drills*`
и правило статуса темы живут в этом же модуле). Колонки и индексы таблиц —
`docs/areas/database-entities-learning.md`, экраны — `docs/areas/frontend-structure.md`.

## Ключевые файлы

| Файл | Роль |
|---|---|
| `errors/entities/error-topic.entity.ts` | `error_topics` — справочник: `code` (unique), `labelRu`, `weight` 1..5, `drillRecipeJson`, `active` |
| `errors/entities/error-event.entity.ts` | `error_events` — append-only журнал: тема, `excerpt`/`correction` (≤200), `confidence`, `source`, `sourceId`, `excerptHash` |
| `errors/entities/progress-snapshot.entity.ts` | `progress_snapshots` — недельные срезы (`periodStart` unique), `levelJson`, `errorsJson` |
| `errors/entities/distill-job.entity.ts` | `distill_jobs` — «очередь без брокера»: `source`+`sourceId` (unique), `status`, `attempts`, `lastError`, `wordCount`, `text` |
| `errors/error-topics.seed.ts` | 13 стартовых тем (код, русская подпись, вес) — **данные**, а не код; `vocabulary` («Лексика») добавлена для одиночных чанков сценария (10.3) |
| `errors/error-topics.service.ts` | Идемпотентный сид при старте (`ON CONFLICT(code) DO UPDATE`; ручной `drillRecipeJson` не затирается), выборки `active()`/`weights()`/`labels()` |
| `errors/distill.prompt.ts` | Сообщения промпта, `countWords()`, лимиты (`DISTILL_MAX_TOKENS` = 600, `EXCERPT_MAX` = 200, `CONFIDENCE_THRESHOLD` = 0.6) |
| `errors/distill.service.ts` | Постановка задач (`enqueue`, `enqueueEssay`, `reenqueueEssay`), `recordErrors()` — запись событий в обход очереди (продукция, D26), воркер `setInterval`, пост-обработка, ретраи, `applyEssayOutcome()` — статус и `feedback` сочинения |
| `errors/progress.service.ts` | SQL-агрегаты витрины, «фокус», тренд, недели, снапшоты, статус темы и правило «закрыто» |
| `errors/level.service.ts` | Сигналы уровня, гистерезис, оценки навыков 0..100 |
| `errors/progress.controller.ts` | `/api/progress*` под `JwtAuthGuard` |
| `errors/drill-recipe.ts` | Рецепт отработки (`parseDrillRecipe`), константы `DRILL_TASKS_MAX` = 5 / `DRILL_SUCCESS_RATE` = 0.8, `normalizeAnswer()`/`isAnswerCorrect()`, `shuffle()` |
| `errors/drills.service.ts` | Задания по теме, проверка попытки, события `source='drill'`, идемпотентность, карточка «Сегодня» |
| `errors/drills.controller.ts` | `/api/drills*` под `JwtAuthGuard` |
| `errors/entities/drill-attempt.entity.ts` | `drill_attempts` — журнал попыток (уникальность `(topic_code, started_at)`) |
| `errors/dto/progress.dto.ts` | `ListErrorsQueryDto` (topic/sinceDays/limit/offset), `CreateEssayDistillDto` |
| `errors/dto/drill.dto.ts` | `DrillTasksQueryDto` (`topic`), `AttemptDrillDto` (`topic`, `startedAt`, `answers[]`; `answer` ≤ 300) |
| `errors/errors.module.ts` | Сборка модуля; экспортирует `DistillService`, `ErrorTopicsService`, `LevelService` |
| `migrations/1796600000000-AddErrorTracking.ts` | 4 таблицы + `learner_profile.level_signals_json` |
| `migrations/1796700000000-AddDrillAttempts.ts` | `drill_attempts` + уникальный ключ `(topic_code, started_at)` |

## Поток данных

```
источник (реплика / оценка / сочинение)
  → distill_jobs (pending)            ← void enqueue(...), без await в HTTP-хендлере
  → воркер (setInterval) → LlmService.json({ purpose: 'distill' })
  → пост-обработка → error_events (append-only)
  → сигнал уровня → learner_profile.level_signals_json (гистерезис 3 подряд)
  → витрины: GET /api/progress (расчёт из error_events) + progress_snapshots (недельный срез)
```

### Хуки постановки задачи

| Источник | Где | `sourceId` | Что разбирается |
|---|---|---|---|
| `chat` | `chat.service.ts` после сохранения ответа ассистента | id реплики **ученика** | её `content` |
| `review` | `cards.service.ts` после записи `reviews` при `mode = 'production'` | id записи `reviews` | `answer` из DTO оценки (поле добавлено в `CreateReviewDto`, ≤2000) |
| `essay` | `POST /api/essays/:id/submit` (`EssaysService.submit`) — основной путь; легаси `POST /api/progress/essay` | `essays.id` (из таблицы, а не из журнала задач) | текст сочинения целиком; `sourceId` ошибок = id сочинения, поэтому `GET /api/essays/:id` показывает их без отдельной связки |
| `scenario` | `POST /api/scenario-exercises/:id/attempt` (`ScenarioExercisesService.attempt`) | `scenario_attempts.id` | неверные ответы `chunk_gap` сценария (тема `collocations` для многословных чанков, `vocabulary` для одиночных); `excerpt` = ответ ученика, `correction` = эталон |

Отдельный путь — **сразу, без очереди**: `POST /api/reviews` в режиме
`production` (D26) пишет в `error_events` то, что нашёл градер смысла, ещё до
ответа экрану — `DistillService.recordErrors({ source: 'review', sourceId, errors })`.
`sourceId` тот же (id записи `reviews`), `excerptHash` считается той же функцией,
поэтому последующий фоновый разбор того же ответа (`void enqueue(...)` остаётся
страховкой) дублей не создаст — их держит уникальный индекс
`(sourceId, source, topicCode, excerptHash)`.

Везде `void enqueue(...)` — ответ пользователю никогда не ждёт модель; ошибка
постановки только пишется в лог (`warn`). Постановка идемпотентна по
`(source, sourceId)`: повторный хук второй строки не создаёт.

### Сочинение: источник правды и кэш

Сочинение живёт в своей таблице (`essays`, `docs/areas/essays.md`), поэтому id
источника приходит снаружи: `enqueueEssay(essayId, text)` больше не выдумывает
`MAX(source_id)+1` (тот выдавал id из пространства задач, и ошибки легаси-сочинения
могли попасть в чужую карточку).

- `reenqueueEssay()` — «Разобрать снова»/«Попробовать снова»: снимает прежнюю
  задачу (уникальный ключ `(source, sourceId)` иначе не дал бы поставить новую) и
  ставит новую с `attempts = 0`; ошибки журнала остаются, дубли отсекает тот же
  `excerptHash`.
- `applyEssayOutcome(job, 'reviewed' | 'failed', feedback?)` — итог разбора в кэш
  `essays.status`; `feedback` пишется только при успехе (у `failed` отзыва нет).
  Прямая запись в таблицу, а не вызов `EssaysService`: `EssaysModule` уже
  импортирует `ErrorsModule`, обратная зависимость дала бы цикл.
- Статус на чтении всегда считается из задачи (`pending → submitted`,
  `done → reviewed`, `failed → failed`): ошибка записи кэша экран не обманет.
- `requeueFailed()` на старте **не воскрешает** задачи сочинений, которых нет в
  `essays` (удалённые и легаси-задачи): разбирать нечего, а каждый рестарт тратил
  бы на них три попытки. `resetFailedEssays()` возвращает `failed → submitted`
  тем, чьи задачи вернулись в `pending`.

### Воркер

- `setInterval` 15 с + первый проход через ~2.5 с после старта; in-process, без
  Redis/BullMQ (D7/D16), батч 5 задач за проход, `unref()` на таймерах.
- Модель: `LlmService.json({ schema, messages, temperature: 0, maxTokens: 600, purpose: 'distill', model })`,
  где `model` — `settings.llm.brain` («мозг программы», только модели с `supportsJson`).
  Если модель снята (404 → `llm_model_unavailable`) — один повтор на дефолтной
  модели каталога с `warn`, без `attempts + 1` (см. `docs/areas/llm.md`).
  Схема мягкая по форме (free-модели отвечают частично): `{ errors[], level_signal?, lexicon_notes?, feedback? }`.
  Общий отзыв (`feedback`) просит только источник `essay` (`DistillService.process`
  передаёт `{ feedback: true }`), предел — `DISTILL_FEEDBACK_MAX` = 600.
- Пост-обработка (чистая функция `postProcessDistillation`):
  неизвестный `topic` → отбросить; пустой `excerpt` → отбросить; дубли по
  нормализованному `excerpt` схлопнуть (оставить более уверенный);
  `excerpt`/`correction` обрезать по 200; больше 5 событий → 5 самых уверенных.
- `confidence < 0.6` **сохраняется** в журнал, но не идёт в «фокус» и в оценку уровня.
- Ошибка LLM: `attempts + 1`, после 3 попыток `status = failed` + `warn`-лог;
  на старте сервера `requeueFailed()` возвращает `failed` в `pending` (ретрай).
- Запись событий — `orIgnore` по уникальному ключу
  `(sourceId, source, topicCode, excerptHash)`: повторный разбор дублей не плодит.
- В логах — только `source`, `sourceId`, число событий, `dropped`, `ms`,
  `status`, код шлюза. Тексты владельца не логируются (D27).

## API

Все ручки под JWT (это личные данные). Детали полей — в JSDoc
`errors/progress.service.ts` и `errors/drills.service.ts`.

| Method | Endpoint | Ответ |
|---|---|---|
| GET | `/api/progress` | `{ level: { overall, grammar, vocabulary, writing, history[], change: { grammar, vocabulary, writing } }, focus[], topics[], weekly[], totals: { events, sessions, words, lexemes, weekEvents }, windowDays }` |
| GET | `/api/progress/focus` | `[{ code, labelRu, per100Words, trend: 'up'\|'down'\|'flat', events, lastSeen }]` (≤2) |
| GET | `/api/progress/errors?topic=&sinceDays=&limit=&offset=` | `{ items: [{ id, topic, topicLabelRu, excerpt, correction, confidence, source, sourceId, createdAt }], total, limit, offset }` (`sinceDays` 1..365, `limit` 1..100 дефолт 20, `offset` ≥ 0) |
| GET | `/api/progress/topics` | `[{ code, labelRu, weight, active }]` — справочник для фильтров |
| POST | `/api/progress/essay` | `{ text }` → **202** `{ ok, source, sourceId }`; пустой/длинный текст → 400. **Легаси:** теперь создаёт строку в `essays` (`topic = 'Сочинение без темы'`), новый экран — `docs/areas/essays.md` |
| GET | `/api/drills?topic=<code>` | `{ topic: { code, labelRu }, tasks: [{ eventId, templateIndex, excerpt, source: 'event'\|'template' }] }` — до 5 заданий, **без** `correction`; пустой `topic` → 400, неизвестная/неактивная тема → 404 |
| POST | `/api/drills/attempt` | `{ topic, startedAt, answers: [{ eventId?, templateIndex?, answer }] }` → `{ topic, results: [{ eventId, templateIndex, excerpt, correct, expected, yourAnswer }], score, correct, total, percent, success, closed }` |
| GET | `/api/drills/today` | `{ topic: { code, labelRu } \| null, date, lastDrillDate, drilledToday }` — тема для отработки на сегодня и отметка дня |

## Агрегаты

- **Окно** — 30 дней; **затухание** — полураспад 30 дней
  (`decayFactor = 0.5^(возраст_дней/30)`; группировка по дню в SQL, коэффициент
  в JS — сборка SQLite без `pow()` тоже работает).
- **Нормировка** — «событий на 100 слов письма»; знаменатель — `SUM(word_count)`
  из `distill_jobs` за окно (`countWords()` считается при постановке), поэтому
  сообщения и сочинения перечитывать не нужно.
- **«Темы в фокусе»** — правило, не LLM: топ-2 по взвешенной частоте при
  ≥3 уверенных событиях за окно и тренде не `down`; при равенстве — по `weight`.
  Лимит жёсткий (`FOCUS_MAX = 2`): это правило ядра D29 про число тем для
  отработок, и `GET /api/progress/focus` держит те же два элемента.
- **Витрина «Что подтянуть» — не фокус.** Блок на «Сегодня» берёт **top-3 по
  `topics[]`** и считается на клиенте (`utils/today.ts`, `topWeakSpots`):
  отброс `status === 'closed'` и `events === 0`, сортировка по `events` (по
  убыванию), при равенстве — по `per100Words`; `focus` — только фолбэк для
  ответов/кэшей без `topics`. Оба лимита живут независимо: `focus` (≤2) — для
  отработок и экрана `/progress`, витрина (3) — для показа частот; числа берутся
  из ответа API и на клиенте не пересчитываются.
- **Тренд** — частота на 100 слов за 7 дней против предыдущих 7 (не число
  событий: иначе «написал больше» выглядело бы как «стало хуже»).
- **Недели** — 8 точек (`periodStart` — понедельник, `date(..., 'weekday 0', '-6 days')`),
  `per100Words` + `delta` к предыдущей неделе.
- **Снапшоты** — при запросе витрины дописывается срез текущей недели
  (`orIgnore` по unique `period_start`): история не перезаписывается.
- **Итоги сводки** (`totals`) — `events`/`sessions`/`words` за окно, `lexemes`
  (слов в словаре без мягко удалённых) и `weekEvents` (события за 7 дней) — счётчики
  экрана «Прогресс».
- **Темы (`topics[]`)** — все темы с событиями за окно плюс закрытые (даже если они
  выпали из окна). Строка: `per100Words` (за окно), `currentPer100Words`/
  `previousPer100Words` (7 vs 7 — из этого складывается «4,1 → 2,3 на 100 слов»),
  `trend`, `status`, `events`/`confidentEvents`, `lastSeen`, `closedAt` и
  `sparkline` — восемь недель частоты для картинки тренда.
- **Статус темы** — `problem` (тема в фокусе: ≥3 уверенных события и тренд не `down`),
  `improving` (ошибки есть, но реже или ниже порога), `closed` (см. ниже).
  Сортировка: сначала фокус (в его порядке), затем закрытые в конце, внутри — по
  частоте. Правило статуса — `progress.service.ts` (`buildTopics`).

### Правило «закрыто»

Тема считается закрытой, если **последняя** отработка по ней была без ошибок
(`correct = total`: 80 % — это «идёт на поправку», а не «закрыто») и после неё в
`error_events` не появилось ни одного события этой темы. Граница — момент записи
попытки (`drill_attempts.created_at`), а не `startedAt` от клиента: события этой
же попытки попадают в ту же секунду и в «после» не идут. История ошибок не
удаляется — закрытие влияет только на витрину, а любая новая ошибка темы снимает
статус (`closedTopics()` в `progress.service.ts`).

## Мини-отработки (v1 «исправь предложение»)

Собственный мини-сценарий на **своих же ошибках** — общего движка упражнений
(этап 7) пока нет:

- `tasks(topic)` — берёт до 40 свежих событий темы, схлопывает дубли по
  нормализованному `excerpt`, перемешивает и оставляет 5. Если событий меньше —
  добирает шаблонами из `error_topics.drill_recipe_json` (рецепты заведены сидом
  для всех 12 тем; `templateIndex` — адрес задания в рецепте).
- Правильные ответы в заданиях **не отдаются** (`expected` приходит только в
  ответе попытки): иначе упражнение превращается в переписывание.
- Проверка мягкая к оформлению и строгая к смыслу: `normalizeAnswer()` — `trim` →
  нижний регистр → схлопывание пробелов → снятие финальной пунктуации; сравнение
  с `correction` **и** с `accept[]` из рецепта (артикль можно опустить, «don't» =
  «do not»).
- Успех — `score ≥ 0.8` (`DRILL_SUCCESS_RATE`). Ответ `correct = false` пишет
  **новое событие** журнала (`source = 'drill'`, `confidence = 1`, `sourceId` — id
  попытки), поэтому неисправленная ошибка остаётся в статистике.
- Идемпотентность — уникальный ключ `(topic_code, started_at)` в `drill_attempts`:
  повторная отправка возвращает записанный ответ (`replay`), а не второй комплект
  событий; гонка двух запросов разрешается тем же ключом.
- `today()` — первая тема из `focus()` и отметка `settings.drills.last[topic]`
  (`YYYY-MM-DD`, Москва): после любой попытки повторный `today()` в тот же день
  отдаёт `drilledToday: true`.
- В логах — только `topic`, `total`, `correct`, `success`, `closed`; текстов нет.

## Уровень под капотом

1. Каждый разбор даёт сигнал: `level_signal` от модели **и** сигнал по плотности
   ошибок с весами тем (`ERROR_RATE_HIGH` = 12, `ERROR_RATE_LOW` = 4 на 100 слов).
   Расходятся — считается `same` (`combineLevelSignals`).
2. Сигналы копятся в `learner_profile.level_signals_json` (последние 6).
3. Уровень сдвигается на одну ступень (`A1..C2`, лестница `CEFR_LADDER`), только
   когда **3 подряд** сигнала совпали и они не `same`; каждая смена дописывает
   `{ level, confirmedAt, reason }` в `levelHistoryJson` (до 50 записей) и
   очищает сигналы.
4. `skillScores()` даёт три числа 0..100 (`grammar`/`vocabulary`/`writing`) — база
   от ступени минус плотность ошибок; они попадают в `progress_snapshots.levelJson`.

Уровень пользователь не вводит: `PATCH /api/profile` **не принимает** `level` —
поле тихо игнорируется (`whitelist: true`, ответ 200, уровень и история не
меняются), на форме профиля селект `disabled` с подписью «Определяется
автоматически по вашим занятиям». Ручными остаются `goals`, `errors`, `method`.

## Границы текущего шага

- `learner_profile.errors` остаётся ручным списком — это отдельный слой (то, что
  владелец сам отметил), а не витрина журнала; экран «Прогресс» работает от
  `error_events` и профиль не переписывает. Пример в записи необязателен
  (достаточно темы), а в форме профиля поле «Тема» **подсказывает** темы журнала
  (`events > 0`, не `closed`) — журнал остаётся источником подсказки, но не
  подменяет ручной список (см. `docs/areas/chat.md`).
- Мини-отработка — самостоятельный сценарий, не общий движок упражнений с
  рецептами (этап 7): рецепт здесь — набор фраз с `accept[]`, без шагов,
  подсказок и типов заданий.
- Сочинение — это своя сущность (`essays`, этап 6): `source = 'essay'` работает от
  `POST /api/essays/:id/submit` (и легаси `POST /api/progress/essay`), `sourceId` =
  `essays.id`; `essays.status` — кэш разбора, а отзыв модели — колонка `feedback`
  (см. `docs/areas/essays.md`). Общее извлечение лексики живёт в
  `lexemes/lexeme-candidates.service.ts` (источник `session` | `essay`).
- Ручного закрытия темы нет: «закрыто» — всегда следствие успешной отработки.

## Проверка

- `npx tsc --noEmit` (backend) — чисто.
- `npm run test:e2e -- error-tracking` — 7 кейсов (чистый API, браузер не нужен):
  401 на всех `/api/progress*`, форма справочника (≥10 тем, snake_case, русские
  подписи, вес 1..5), форма и идемпотентность витрины, правило фокуса,
  листание/фильтр/границы журнала, 202 + `sourceId` у сочинения, read-only
  `level` в `PATCH /api/profile`. Живой разбор не требуется: без ключа воркер
  уходит в `llm_unavailable` → ретраи, журнал может быть пустым.
- `npm run test:e2e -- progress-drills` — 6 кейсов (5 API + 1 UI): 401 на
  `/api/drills*`, задания без `correction` и границы `topic` (400/404),
  проверка попытки с идемпотентностью и записью событий `source='drill'`,
  `/api/drills/today` и `settings`, форма `topics[]` в `GET /api/progress`,
  экран `/progress` (сводка или пустое состояние, переход в отработку).
- `npm run test:e2e -- chat-sessions-profile` (13 кейсов: 9 API + 4 UI) обновлена под
  read-only `level` и необязательный пример в частых ошибках (тема без примера
  сохраняется, пустая тема — `400`). Как устроено и как гонять — `docs/testing.md`.
- Ручной сценарий (нужен живой провайдер): текст с ошибкой в артикле → после
  ответа `distill_jobs` в `done` и событие `articles`; три сообщения → тема в
  `focus`; `grep -rn "excerpt" logs/backend.log` — текстов владельца нет.
  Затем «Отработать 5 минут» → 4 из 5 верно → тема «улучшается», повторный
  `GET /api/drills/today` — `drilledToday: true`; повтор с 1 верным →
  снова «проблема» и новые события.
