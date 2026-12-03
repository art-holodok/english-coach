# Учёт ошибок и прогресса (`apps/backend/src/errors/`)

Журнал ошибок вместо ручного списка в профиле: справочник тем + append-only
события + вычисляемые витрины (уровень, «темы в фокусе», недельные срезы).
Пользователь ничего не вводит и не подтверждает — статистика и уровень
производятся автоматически. Задача — `tasks/todo/error_tracking_core.md`,
решение — **D29** (`docs/tutor/10-decisions.md`), контракт LLM —
`docs/tutor/30-ai-and-agents.md` §«Дистилляция ошибок и уровня».

Модуль `ErrorsModule` импортируют `ChatModule` и `CardsModule` — только чтобы
поставить задачу разбора; обратных зависимостей нет (очередь живёт в БД).
Экран «Прогресс» и мини-отработки — отдельная задача `progress_and_error_drills`,
здесь их нет (готовы только данные). Колонки и индексы таблиц —
`docs/areas/database-entities.md`.

## Ключевые файлы

| Файл | Роль |
|---|---|
| `errors/entities/error-topic.entity.ts` | `error_topics` — справочник: `code` (unique), `labelRu`, `weight` 1..5, `drillRecipeJson`, `active` |
| `errors/entities/error-event.entity.ts` | `error_events` — append-only журнал: тема, `excerpt`/`correction` (≤200), `confidence`, `source`, `sourceId`, `excerptHash` |
| `errors/entities/progress-snapshot.entity.ts` | `progress_snapshots` — недельные срезы (`periodStart` unique), `levelJson`, `errorsJson` |
| `errors/entities/distill-job.entity.ts` | `distill_jobs` — «очередь без брокера»: `source`+`sourceId` (unique), `status`, `attempts`, `lastError`, `wordCount`, `text` |
| `errors/error-topics.seed.ts` | 12 стартовых тем (код, русская подпись, вес) — **данные**, а не код |
| `errors/error-topics.service.ts` | Идемпотентный сид при старте (`ON CONFLICT(code) DO UPDATE`; ручной `drillRecipeJson` не затирается), выборки `active()`/`weights()`/`labels()` |
| `errors/distill.prompt.ts` | Сообщения промпта, `countWords()`, лимиты (`DISTILL_MAX_TOKENS` = 600, `EXCERPT_MAX` = 200, `CONFIDENCE_THRESHOLD` = 0.6) |
| `errors/distill.service.ts` | Постановка задач (`enqueue`, `enqueueEssay`), воркер `setInterval`, пост-обработка, ретраи |
| `errors/progress.service.ts` | SQL-агрегаты витрины, «фокус», тренд, недели, снапшоты |
| `errors/level.service.ts` | Сигналы уровня, гистерезис, оценки навыков 0..100 |
| `errors/progress.controller.ts` | `/api/progress*` под `JwtAuthGuard` |
| `errors/dto/progress.dto.ts` | `ListErrorsQueryDto` (topic/limit/offset), `CreateEssayDistillDto` |
| `errors/errors.module.ts` | Сборка модуля; экспортирует `DistillService`, `ErrorTopicsService`, `LevelService` |
| `migrations/1796600000000-AddErrorTracking.ts` | 4 таблицы + `learner_profile.level_signals_json` |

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
| `essay` | `POST /api/progress/essay` | выдаёт сам журнал задач | `text` из тела |

Везде `void enqueue(...)` — ответ пользователю никогда не ждёт модель; ошибка
постановки только пишется в лог (`warn`). Постановка идемпотентна по
`(source, sourceId)`: повторный хук второй строки не создаёт.

### Воркер

- `setInterval` 15 с + первый проход через ~2.5 с после старта; in-process, без
  Redis/BullMQ (D7/D16), батч 5 задач за проход, `unref()` на таймерах.
- Модель: `LlmService.json({ schema, messages, temperature: 0, maxTokens: 600, purpose: 'distill' })`.
  Схема мягкая по форме (free-модели отвечают частично): `{ errors[], level_signal?, lexicon_notes? }`.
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
`errors/progress.service.ts`.

| Method | Endpoint | Ответ |
|---|---|---|
| GET | `/api/progress` | `{ level: { overall, grammar, vocabulary, writing, history[] }, focus[], weekly[], totals: { events, sessions, words }, windowDays }` |
| GET | `/api/progress/focus` | `[{ code, labelRu, per100Words, trend: 'up'\|'down'\|'flat', events, lastSeen }]` (≤2) |
| GET | `/api/progress/errors?topic=&limit=&offset=` | `{ items: [{ id, topic, topicLabelRu, excerpt, correction, confidence, source, sourceId, createdAt }], total, limit, offset }` (limit 1..100, дефолт 20) |
| GET | `/api/progress/topics` | `[{ code, labelRu, weight, active }]` — справочник для фильтров |
| POST | `/api/progress/essay` | `{ text }` → **202** `{ ok, source, sourceId }`; пустой/длинный текст → 400 |

## Агрегаты

- **Окно** — 30 дней; **затухание** — полураспад 30 дней
  (`decayFactor = 0.5^(возраст_дней/30)`; группировка по дню в SQL, коэффициент
  в JS — сборка SQLite без `pow()` тоже работает).
- **Нормировка** — «событий на 100 слов письма»; знаменатель — `SUM(word_count)`
  из `distill_jobs` за окно (`countWords()` считается при постановке), поэтому
  сообщения и сочинения перечитывать не нужно.
- **«Темы в фокусе»** — правило, не LLM: топ-2 по взвешенной частоте при
  ≥3 уверенных событиях за окно и тренде не `down`; при равенстве — по `weight`.
- **Тренд** — частота на 100 слов за 7 дней против предыдущих 7 (не число
  событий: иначе «написал больше» выглядело бы как «стало хуже»).
- **Недели** — 8 точек (`periodStart` — понедельник, `date(..., 'weekday 0', '-6 days')`),
  `per100Words` + `delta` к предыдущей неделе.
- **Снапшоты** — при запросе витрины дописывается срез текущей недели
  (`orIgnore` по unique `period_start`): история не перезаписывается.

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

- `learner_profile.errors` пока остаётся ручным списком: витрина профиля
  переедет на журнал в `progress_and_error_drills`.
- «Темы в фокусе» в промпт чата ещё не подмешаны — эндпоинт
  `/api/progress/focus` готов, подключение (не больше одного замечания за
  сессию) — следующая задача.
- `drill_recipe_json` у тем пуст: мини-отработки появятся вместе с экраном.
- Сочинения как сущность (`essays`) нет — `source = 'essay'` работает от
  `POST /api/progress/essay`, `sourceId` выдаёт `distill_jobs`.

## Проверка

- `npx tsc --noEmit` (backend) — чисто.
- `npm run test:e2e -- error-tracking` — 7 кейсов (чистый API, браузер не нужен):
  401 на всех `/api/progress*`, форма справочника (≥10 тем, snake_case, русские
  подписи, вес 1..5), форма и идемпотентность витрины, правило фокуса,
  листание/фильтр/границы журнала, 202 + `sourceId` у сочинения, read-only
  `level` в `PATCH /api/profile`. Живой разбор не требуется: без ключа воркер
  уходит в `llm_unavailable` → ретраи, журнал может быть пустым.
- `npm run test:e2e -- chat-sessions-profile` (9 кейсов) обновлена под read-only
  `level`. Как устроено и как гонять — `docs/testing.md`.
- Ручной сценарий (нужен живой провайдер): текст с ошибкой в артикле → после
  ответа `distill_jobs` в `done` и событие `articles`; три сообщения → тема в
  `focus`; `grep -rn "excerpt" logs/backend.log` — текстов владельца нет.
