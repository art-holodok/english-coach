Учёт ошибок и прогресса ядро: журнал ошибок вместо ручного списка, автоматическая статистика и уровень под капотом — без участия пользователя (решение D29).

Предпосылки: `llm_gateway.md` (клиент + `LlmService.json` с Zod), `chat_sessions_profile.md` (сессии, сообщения, профиль). Экран прогресса и отработки — в `progress_and_error_drills.md`.

---

## Контекст (анализ кода)

- **D29** (`docs/tutor/10-decisions.md`): `error_topics` (закрытый справочник) + `error_events` (append-only журнал) → `progress_snapshots` (недельные агрегаты). `learner_profile.errors` больше не правится руками — витрина считается из журнала. Уровень вычисляется по свидетельствам с гистерезисом, история — в `level_history`.
- **D21** (профиль инжектится в промпт) и **D26** (продукция с LLM-оценкой) — источники ошибок: чат, продуктивные повторения, сочинения (позже), отработки.
- Контракт дистилляции и правила шума — новый раздел «Дистилляция ошибок и уровня» в `docs/tutor/30-ai-and-agents.md`: только коды из справочника, ≤5 событий на источник, `confidence < 0.6` не влияет на рекомендации, фоном, идемпотентно по `source_id`.
- Схема таблиц — `docs/tutor/20-architecture.md` (строки `error_topics`, `error_events`, `progress_snapshots`), модуль `errors/`.
- `LlmService.json({schema, messages})` из `llm_gateway` валидирует ответ Zod-схемой и пишет в `llm_calls` с `purpose` (использовать `purpose: 'distill'`), дневной лимит токенов общий.
- Только бесплатные модели → разбор должен быть одним коротким вызовом (max_tokens ~600) и никогда не блокировать ответ пользователю.
- Агрегаты считать в SQL (как `app_opens`), не в памяти; «сегодня»/календарные дни — SQLite `date(..., 'localtime')`.
- Сущности — `apps/backend/src/database/entities.ts`; миграции — `apps/backend/src/migrations/`; образцы модулей — `app-opens/`, `branding/`.

## Acceptance criteria

**Справочник и журнал**
- Сущность `ErrorTopicEntity` (`error_topics`): `code` (unique, snake_case), `labelRu`, `weight` (1..5, вклад в оценку уровня), `drillRecipeJson` (nullable), `active`. Наполняется сидом (миграция или `OnModuleInit`) — стартовый набор: `articles`, `prepositions`, `tense_present_perfect`, `tense_past_simple`, `word_order`, `collocations`, `plural_forms`, `spelling`, `punctuation`, `phrasal_verbs` (не меньше 10, с русскими подписями).
- Сущность `ErrorEventEntity` (`error_events`): `id`, `topicCode`, `excerpt` (≤200), `correction` (≤200), `confidence` (0..1), `source` (`chat|review|essay|drill`), `sourceId`, `createdAt`; индекс `(topicCode, createdAt)` и уникальность `(sourceId, source, topicCode, excerptHash)` — чтобы повторный разбор того же источника не плодил дубли.
- Сущность `ProgressSnapshotEntity` (`progress_snapshots`): `periodStart` (дата начала недели, unique), `levelJson` (оценки по навыкам: `grammar`, `vocabulary`, `writing`), `errorsJson` (агрегаты по темам), `createdAt`.

**Дистилляция (фоном)**
- После завершения ответа чата, после продуктивной оценки и после сочинения создаётся задача разбора в таблице `distill_jobs` (`source`, `sourceId` unique, `status` `pending|done|failed`, `attempts`, `lastError`).
- Воркер (простой `setInterval`/in-process цикл, без очередей) берёт `pending` и вызывает `LlmService.json` с промптом: текст пользователя за источник + компактный профиль + список кодов тем; схема Zod: `{ errors: [{topic, excerpt, correction, confidence}], level_signal?: 'lower'|'same'|'higher', lexicon_notes?: [...] }`.
- Пост-обработка: неизвестный `topic` → отбросить; больше 5 событий → оставить первые 5 по убыванию `confidence`; дубликаты по нормализованному `excerpt` схлопнуть; `excerpt`/`correction` обрезать по 200; `confidence < 0.6` сохраняется, но помечается (в агрегатах «фокуса» не участвует).
- Ошибка LLM не видна пользователю: `attempts` инкрементится, после 3 попыток `failed` (лог `warn`), повтор — при следующем запуске сервера/через сутки.
- Идемпотентность: повторный разбор того же `source + sourceId` не создаёт новых событий.

**Агрегаты и «темы в фокусе»**
- `GET /api/progress` → `{ level: { overall, grammar, vocabulary, writing, history: [...] }, focus: [{ code, labelRu, per100Words, trend, events, lastSeen }], weekly: [{ periodStart, per100Words, delta }], totals: { events, sessions, words } }`. Считается SQL-агрегатами за 30 дней с весовым затуханием (полураспад 30 дней), нормировка — «событий на 100 слов письма» (знаменатель: суммарная длина текстов пользователя из источников за окно).
- «Темы в фокусе» — правило, не LLM: топ-2 по взвешенной частоте при `events >= 3`, `confidence >= 0.6` и неотрицательном тренде; при равенстве — по `weight`. `GET /api/progress/focus` отдаёт то же подмножество (используется чатом и «Сегодня»).
- `GET /api/progress/errors?topic=&limit=&offset=` — события темы с примерами (excerpt → correction), источником и датой; `GET /api/progress/topics` — справочник с подписями (для фильтров и UI).
- Недельный снапшот: пересчёт при запросе `/api/progress`, если последний снапшот старше 7 дней (или ночным таймером) — `progress_snapshots` только дополняется, история не переписывается.

**Уровень под капотом**
- `LevelService` считает `level_signal` из свидетельств (сигналы дистилляции + доля ошибок по весам тем) и применяет **гистерезис**: новая ступень (`A1..C2`) принимается после 3 совпадающих сигналов подряд, иначе остаётся текущая; каждая смена дописывает `{ level, confirmedAt, reason }` в `levelHistoryJson` профиля.
- Пользователь уровень не вводит и не подтверждает. `PATCH /api/profile` больше не принимает `level` (поле только для чтения); ручное редактирование остаётся у `goals`/`method`.
- Признак «уровень по навыкам» — три числа в `progress_snapshots.levelJson`, обновляются раз в неделю тем же расчётом.

**Прочее**
- Все ручки под JWT; миграция сгенерирована, `ENTITIES` дополнен.
- В логах — только `source`, `sourceId`, число событий, `ms`, `status` (без текстов пользователя).
- `npx tsc --noEmit` — без ошибок.

## Подсказки по реализации

- Модуль `apps/backend/src/errors/`: `entities/` (три), `error-topics.seed.ts`, `distill.service.ts` (очередь + воркер), `progress.service.ts` (агрегаты), `level.service.ts`, `progress.controller.ts`.
- Триггер дистилляции — после сохранения ответа ассистента в чате (`chat`), после записи `reviews` с `mode=production` (`review`), после сохранения сочинения (`essay`, появится позже — эндпоинт уже поддержать). Вызов — `void distill.enqueue(...)`, никогда не `await` в HTTP-хендлере.
- Знаменатель «на 100 слов»: хранить длину текста источника в `distill_jobs` (посчитанную при постановке) — тогда агрегаты не требуют перечитывать сообщения.
- Затухание: `SUM(confidence * exp(-ln(2) * ageDays / 30))`; в SQLite `exp` может отсутствовать в сборке — считать коэффициент в JS для 30-дневного окна по дням (30 строк) и умножать, либо использовать `pow(0.5, ageDays/30.0)` (проверить наличие `pow`; иначе — таблица коэффициентов).
- Гистерезис: хранить последние 3 сигнала в `levelHistoryJson` (или отдельной колонке `levelSignalsJson`), сравнивать «3 одинаковых».
- Сид справочника — идемпотентный (`upsert` по `code`), чтобы новые коды добавлялись без пересоздания таблицы.
- Не делать: экран прогресса и отработки (`progress_and_error_drills`), правку ошибок руками, «удалить ошибку», пересчёт исторических событий при смене справочника, экспорт.

## Проверка

- `npx tsc --noEmit` (backend) — без ошибок.
- Ручной сценарий: написать в чате текст с ошибкой в артикле → после ответа появляется `distill_jobs` (done) и `error_events` с `topic=articles`, `excerpt`, `correction`; повторить 3 раза в разных сообщениях → `GET /api/progress` показывает тему `articles` в `focus`; проверить, что одна сессия не даёт больше 5 событий и что `confidence < 0.6` не попадает в `focus`.
- Проверить нормировку: одинаковое число ошибок при вдвое большем объёме текста даёт вдвое меньший `per100Words`.
- Уровень: три одинаковых `level_signal` подряд → в `levelHistoryJson` появилась запись; два сигнала → уровня не меняет.
- Ошибка LLM (временно пустой `LLM_MODELS`) → `distill_jobs.attempts` растёт, пользователь ничего не видит, после 3 попыток `failed`.
- `grep -rn "excerpt" logs/backend.log` — тексты пользователя в логах отсутствуют.
