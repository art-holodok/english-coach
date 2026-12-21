# Planner — «План»: интенсивность, время, цель, анкета и репетитор

Этап 8.1 (задача `08.1_planner_activity`, 2026-12-14): **сколько сделано и сколько хочется**.
Интенсивность считается на сервере по уже существующим таблицам модулей, время измеряет
клиент, цель хранится в `settings.planner`, экран `/plan` показывает день, неделю с двумя
показателями, итоги и микс. Ручной чек-лист (`planner_items` из `docs/tutor/20-architecture.md`)
не заводится — план задаётся целью и миксом.

Этап 8.2 (`08.2_planner_tutor`, «репетитор-планировщик»): **зачем** — анкета «зачем вы учите
язык» в подсекции `settings.planner.plan`, предложение плана моделью (только черновик),
дрейф-подсказка по факту недели и одна строка о цели в промпте репетитора.

Контракт API — `backend-api-structure.md` §Planner; структура модуля — `backend-modules.md`
§PlannerModule; таблица — `database-entities.md` §PlannerActivityTime; экран и замер на
клиенте — `frontend-structure.md`; промпт — `chat.md`; шлюз к модели — `llm.md`.

## Интенсивность (баллы усилия)

Правило продукта живёт в одном файле — `apps/backend/src/planner/planner.intensity.ts`
(чистые функции, без БД): веса — константы с комментариями, арифметика — функции
(`roundIntensity`, `reviewPoints`, `essayPoints`, `dayIntensity`).

| Действие | Источник | Баллы |
|---|---|---|
| Повторение карточки `self` / `choice` | `reviews` (`mode`, `reviewed_at`) | 1 |
| Повторение карточки `production` («своими словами», D26) | `reviews` | 3 |
| Задание упражнения (строка = задание попытки) | `exercise_attempts` (`created_at`) | 2 |
| Попытка мини-отработки (строка = заход по теме) | `drill_attempts` (`created_at`) | 2 |
| Сообщение ученика в занятии | `session_messages` (`role = 'user'`) | 1 |
| Сочинение в статусе `submitted`/`reviewed` | `essays.word_count` | 0.15 за слово; пол `ESSAY_MIN_POINTS` = 3 (≈20 слов), потолок `ESSAY_MAX_POINTS` = 30 (≈200 слов) |

- **Вес не зависит от правильности ответа** (`rating`, `correct`, `success` в веса не входят):
  это усилие, а не оценка (D29 — интерфейс не «кричит» о слабых местах).
- **Черновик и `failed` не считаются**: пока текст не отправлен, работа не завершена.
- Округление до десятых — один раз в `roundIntensity()` (0.15 × 14 в двоичной арифметике —
  это `2.0999999999999996`).
- Ответ дня — `{ intensity, byModule: { cards, exercises, essays, chat, drills } }`.

## Календарные дни

Дни — **локальные для сервера** (`date(col, 'localtime')`, как в `AppOpensService`), формат
`YYYY-MM-DD`; «сегодня» берёт сам SQLite (`SELECT date('now','localtime')`) — `new Date()` для
границ дня не используется. Арифметика над датами (`addDays`, `diffDays`, `lastDates`) идёт в
UTC-полночь: это «день, а не момент времени» (тот же приём — `app/utils/datetime.ts`).

**Серия и пропуски** (чистые функции в `planner.intensity.ts`):

- `computeStreak(activeDays, today)` — дни подряд с интенсивностью > 0, заканчивающиеся
  сегодня **или вчера**: пустой сегодняшний день серию вчера не рвёт (день ещё не кончился);
- `computeDaysWithoutStudy(activeDays, today)` — полные дни без активности до сегодня, в окне
  от **первого дня с активностью** до вчера; если активности не было никогда — `0`
  (это «считать нечего», а не «сто дней прогулов»).

Набор «дней с активностью» (`loadActiveDays`) — тот же `UNION` тех же источников и фильтров,
что у подсчёта интенсивности: серия не опирается на день, который в интенсивность не попал.

## Время (таблица `planner_activity_time`)

Время действий ниоткуда не выводится — его измеряет **клиент** и присылает
`POST /api/planner/time` (`{ module, seconds }`). Хранение — агрегат **«день + модуль»**
(одна строка на пару, `UQ_planner_activity_time_day_module`), поэтому таблица не растёт от
каждого тика таймера: запись — `INSERT ... ON CONFLICT DO UPDATE` (секунды складывает БД,
гонки двух вкладок не создают дублей).

- `module` — фиксированный список `cards | exercises | essays | chat | drills` (ось графика и
  микса; чужой модуль → `400` с русским сообщением);
- `seconds` — целое `1..3600` за запрос (клиент шлёт пачки ≤1800 с — свой потолок буфера);
- `day` — `date('now','localtime')` сервера, `updated_at` — `datetime('now')`;
- ответ — `{ ok: true, day, module, seconds }`, где `seconds` — **накопленное за сегодня** по
  этому модулю (чтобы клиент и тесты видели результат прибавления).

## Цель — секция `settings.planner`

Цель — не новая таблица, а секция `planner` в `settings` (`key = 'planner'`, `value_json`):

```json
{ "dailyIntensity": 40, "mix": { "cards": 40, "exercises": 30, "essays": 10, "chat": 20 } }
```

- `dailyIntensity` — целое `0..500`; **`0` = цель не задана** (дефолт), владелец может снять цель;
- `mix` — доли четырёх модулей (`cards`, `exercises`, `essays`, `chat`; отработок в миксе нет),
  целые `0..100`, сумма ровно **`0` (микс не задан) или `100`**; иначе `400` (код
  `planner_mix_sum`, русское сообщение);
- `PATCH` **частичный**: можно прислать только `dailyIntensity` — микс останется как был;
  сумма проверяется по **итоговому** миксу (присланное поверх сохранённого);
- чтение санитизирует: битое/вне границ → дефолт, несходящаяся сумма микса → нулевой микс
  (как у остальных секций `SettingsService`);
- через `PATCH /api/settings` секция `planner` **не правится** — у цели своя ручка.

## Анкета «зачем вы учите язык» (этап 8.2)

Подсекция `plan` той же секции `settings.planner` (не новая таблица и не `goalsJson` профиля:
владелец один, анкета — его настройки; правило и чистые функции — `planner/planner.plan.ts`).

```json
{ "kind": "level_up", "targetLevel": "B2", "deadline": "2026-03-15",
  "minutesPerDay": 20, "focus": "speaking",
  "proposed": { "dailyIntensity": 40, "mix": { "cards": 40, "exercises": 30, "essays": 20, "chat": 10 },
                "rationale": "…по-русски…", "generatedAt": "2026-12-16T09:00:00.000Z" } }
```

- `kind` — `maintain` (поддерживать уровень) | `level_up` (поднять) | `null` (не отвечено);
- `targetLevel` — ступень `CEFR_LADDER` (`A1…C2`), **только при `kind: 'level_up'`** (ступень при
  другом режиме → `400 planner_plan_target_level`; при смене режима ступень снимается);
- `deadline` — дата `YYYY-MM-DD` строго в будущем (сегодняшний локальный день сервера; иначе
  `400 planner_plan_deadline`);
- `minutesPerDay` — целое `5..480` (`PLAN_MINUTES_MIN`/`MAX`), иначе `400 planner_plan_minutes`;
- `focus` — `speaking` | `grammar` | `both` | `null`;
- `proposed` — последнее предложение модели (`PlannerProposal`) или `null`; **через
  `PATCH /api/planner/plan` не правится** (whitelist DTO), пишет его только `propose`.

Чтение санитизирует (`SettingsService.readPlan`): битое поле → дефолт (`kind: null`, `focus: null`,
`proposed: null`), чужая ступень/режим/приоритет отброшены, несуществующая дата (`2026-02-31`) —
не дата. `PATCH /api/planner/plan` частичный: присланные поля накладываются на сохранённые,
`null` — осознанное «стёр ответ» (анкету можно пройти заново). Сочетание полей проверяет сервис
после наложения (ступень только при `level_up`, срок в будущем).

## Предложение плана моделью (этап 8.2)

`POST /api/planner/plan/propose` → `{ dailyIntensity, mix, rationale, generatedAt }`. Вход — профиль
(уровень, цели-строки, частые ошибки), ответы анкеты и факт за **14 дней** (`PLAN_FACT_DAYS`: те же
SQL-агрегаты и веса, что у недели, окно-параметр; интенсивность и время по модулям, `streak`,
среднее в день, текущая цель). Промпт (`buildPlanProposalMessages`, роль «репетитор-планировщик»)
просит строгий JSON; вызов — `LlmService.json` (`purpose: 'planner_plan'`, Zod-схема
`planProposalSchema`, модель `settings.llm.brain`, повтор на дефолтной при
`llm_model_unavailable`).

Пост-обработка (`normalizePlanProposal`) доводит ответ до контракта `PATCH /goal`:
`dailyIntensity` — целое `0..500` (`normalizeProposalIntensity`); `mix` — четыре целых `0..100` с
суммой ровно `100` методом **наибольших остатков** (`normalizeProposalMix`); `rationale` —
непустой, обрезан по `PLAN_RATIONALE_MAX` (400); мусор → `PLAN_PROPOSAL_FALLBACK` (20 баллов,
50/20/15/15).

- **Предложение не применяется само**: сохраняется в `plan.proposed` и возвращается на экран
  черновиком. Цель меняется только `PATCH /api/planner/goal` после «Сохранить цель».
- `kind: null` → `400 planner_plan_empty` («сначала ответьте на вопросы о цели»), модель не зовётся.
- Ошибки шлюза (`PLAN_LLM_ERRORS`) — `{ code, message, details }` как у сочинений: `llm_invalid_json` →
  `502`, `llm_budget_exceeded` → `429`, `llm_unavailable`/`llm_model_unavailable`/
  `llm_paid_model_forbidden` → `503`; ответы анкеты и цель целы.

## Дрейф — подсказка по факту недели (этап 8.2)

`GET /api/planner/stats` отдаёт `drift: 'under' | 'over' | null` — чистая функция `computeDrift`
(`planner.plan.ts`) по тем же 7 дням и цели: цель `0` (не задана) → `null`; `≥5 из 7` дней
(`DRIFT_MIN_DAYS`) ниже `0.5 × цели` (`DRIFT_UNDER_RATIO`) → `under`; `≥5 из 7` выше `1.5 × цели`
(`DRIFT_OVER_RATIO`) → `over`; иначе `null`. Цель при дрейфе **никогда не меняется автоматически** —
на экране только баннер с «Пересобрать» (вызывает `propose`).

## Строка о цели в промпте репетитора (этап 8.2)

`ChatService` читает `settings.getPlanner()` и передаёт `plan` в `PromptOptions`; `PromptService`
добавляет **одну строку** через `planGoalLine`: «Цель ученика: поднять уровень до B2 к 15.03.2026,
приоритет — разговорная практика, около 20 минут в день.». При `kind: null` строки нет совсем.
Фокус-темы из ошибок и поведение `coaching` не меняются (`chat.md` §Промпт).

## API (все ручки под `JwtAuthGuard`)

| Method | Endpoint | Тело / ответ |
|---|---|---|
| GET | `/api/planner/stats` | `{ today: { date, intensity, seconds, goalIntensity }, goal: { dailyIntensity, mix }, days: [{ date, intensity, seconds, byModule }] (ровно 7, от 6 дней назад до сегодня, пустые — нули), streak, daysWithoutStudy, opens: { week, today, streak }, drift }` |
| POST | `/api/planner/time` | `{ module, seconds }` → `{ ok, day, module, seconds }`; `400` на чужой модуль и `seconds` вне `1..3600` |
| GET | `/api/planner/goal` | `{ dailyIntensity, mix }` |
| PATCH | `/api/planner/goal` | частично `{ dailyIntensity?, mix? }` → новая цель; `400` на границы и сумму микса |
| GET | `/api/planner/plan` | `{ kind, targetLevel?, deadline?, minutesPerDay?, focus, proposed }` (анкета 8.2) |
| PATCH | `/api/planner/plan` | частично ответы анкеты (`null` — «стёр ответ») → анкета; `400` на чужие значения, ступень не при `level_up` (`planner_plan_target_level`), срок не в будущем (`planner_plan_deadline`), минуты вне `5..480` (`planner_plan_minutes`); `proposed` не правится |
| POST | `/api/planner/plan/propose` | `{ dailyIntensity, mix, rationale, generatedAt }` — предложение модели; `400 planner_plan_empty` при `kind: null`; `502`/`503`/`429` на ошибки шлюза (`code` шлюза); цель не меняется |

`opens` приходит из `AppOpensService` как есть и показывается **отдельной строкой**: метрика
D25 «открыл приложение» не подменяется метрикой «позанимался» — `streak` и `daysWithoutStudy`
считаются по интенсивности > 0.

## Экран `/plan`

`apps/frontend/app/pages/plan/index.vue` (middleware `auth` + `shell`, два `useAsyncData` —
`planner-stats` и `planner-plan`, скрытый `h1` «План», `title` «План · бренд»; описание раздела —
в `utils/app-nav.ts`, оно же в подсказке шапки). Блоки-панели:

1. **Сегодня** — `intensityLabel(today.intensity)` и цель: при `goalIntensity > 0` —
   «из N баллов» + `UProgress` (не больше 100 %), при `0` — «цель не задана» без полосы;
   отдельной строкой — время в приложении сегодня (`minutesLabel(today.seconds)`).
2. **Итоги** — «Дней подряд с занятиями» (`streak`), «Дней без занятий» (`daysWithoutStudy`),
   «Открытий за неделю» (`opens.week`, D25) — три строки `.surface-row`.
3. **Неделя** — `components/plan/WeekIntensity.vue`: у каждого дня **два показателя** —
   интенсивность (баллы, `bg-primary`, сегодня — полная роль) и время (минуты, `bg-accented`),
   **у каждой метрики своя шкала** (общего курса «балл ↔ минута» нет), высота — доля от
   максимума недели с полом 6 %; `role="img"` + `aria-label` со всеми числами (как в
   `WeekActivity`), сводка сверху словами, легенда, 7 колонок `flex-1 min-w-0` — на 390 без
   горизонтального скролла.
4. **Микс разделов** — фактические доли недели по **интенсивности** (`weekMixShares`) против
   цели: `UProgress` на модуль, «N % · цель M %», при незаданном миксе — только факт.
5. **Зачем вы учите язык** — `components/plan/PlanSurvey.vue`: режим (кнопки-пилюли
   «Поддерживать уровень» / «Поднять уровень»), «до какого уровня» (список `CEFR_LADDER`,
   только при `level_up`), срок (дата), минуты в день (5..480), «что важнее»
   (`speaking`/`grammar`/`both`), `UFormField` с описаниями, поля `size="lg"`, сохранение
   `PATCH /api/planner/plan` (событие `saved` подставляется в `useAsyncData`);
   «Предложить план» (активна, когда `kind` отвечен) — перед запросом сохраняет анкету,
   `POST /propose` → карточка `ProposalCard.vue` (`rationale`, числа, дата) и событие
   `proposed` → черновик `GoalForm` (проп `draft`): числа подставляются, но цель меняется
   только «Сохранить цель»; последнее `proposed` хранится на сервере и видно до следующего.
   Свои состояния: скелетон, ошибка загрузки — `UAlert` «Анкета не загрузилась» + «Повторить»,
   LLM-ошибка — русский алерт «План не собрался» (экран цел).
6. **Цель** — `components/plan/GoalForm.vue`: `UFormField` с описанием (что такое балл),
   поля `size="lg"`, черновики строками (поле можно стереть), проверка границ и суммы микса
   на клиенте, кнопка-пилюля «Сохранить цель» (блокируется, пока черновик не изменился) и
   состояния «Цель сохранена» / алерт «Цель не сохранилась»; ответ `PATCH` подставляется в
   `data` (`saved` → `onGoalSaved`), чтобы «Сегодня» пересчиталось без перезагрузки.

Состояния экрана: **скелетон** первой загрузки (панели той же формы; обновление не мигает),
**ошибка** — `UAlert` «План не открылся» + «Повторить» (`refresh()`), **тишина**
(`weekPoints <= 0 && today.intensity <= 0`) — алерт «Пока тихо» с подсказкой и ссылкой на
`/exercises`, при этом панели показывают честные нули. Тексты ошибок — `plannerErrorText()`
(`message` от `class-validator` приходит массивом).

Типы и помощники экрана — `apps/frontend/app/utils/planner.ts`: `PlannerStats`/`PlannerDay`/
`PlannerGoal`/`PlannerModule`/`PlannerMixModule`, `PLANNER_MIX_LABELS`, `PLANNER_MODULES`,
`PLANNER_DAILY_INTENSITY_MIN/MAX` (0/500 — те же, что в DTO), `emptyPlannerStats()`,
`intensityText()`/`intensityLabel()`/`pointsWord()` (русское согласование, запятая руками —
не `toLocaleString`, иначе расходится SSR и клиент), `minutesOf()`/`minutesLabel()`,
`weekPoints()`, `weekMixPoints()`, `weekMixShares()`, `mixSum()`, `plannerErrorText()`;
для 8.2 — `PlannerPlan`/`PlanKind`/`PlanFocus`/`PlannerProposal`/`PlannerDrift`,
`PLAN_KINDS`/`PLAN_FOCUSES`/`PLAN_TARGET_LEVELS`/`PLAN_MINUTES_MIN..MAX`, подписи
`PLAN_KIND_LABELS`/`PLAN_FOCUS_LABELS`, `emptyPlannerPlan()`, `normalizePlannerPlan()`,
`normalizeProposal()`, `planAnswered()`, `driftHint()`, `planDateLabel()`/`proposalDateLabel()`.

Дрейф-баннер над панелями: при `drift ≠ null` и заданной цели — `UAlert` «План стоит пересмотреть»
с текстом `driftHint()` («великоват/маловат — пересобрать?») и кнопкой «Пересобрать» —
вызывает `propose()` анкеты; без нажатия ничего не меняется.

Витрина `/design` — секция «План»: `PlanWeekIntensity` (неделя с активностью, пустая неделя,
скелетон), `PlanGoalForm` в режиме `demo` (цель задана / не задана), `PlanSurvey` (пустая и
заполненная анкета, `demo`) и `PlanProposalCard` (карточка предложения) — запросов на сервер нет.

## Замер времени на клиенте (`useActivityTime`)

`apps/frontend/app/composables/useActivityTime.ts` — `useActivityTime(module)` вызывается **до
первого `await`** в `<script setup>`; на SSR ничего не делает (`import.meta.client`).

| Экран | Модуль |
|---|---|
| `/cards` | `cards` |
| `/exercises` | `exercises` |
| `/essays/:id` | `essays` |
| `/chat/:id` | `chat` |
| `/progress/drill/:topic` | `drills` |

Правила замера:

- **только видимая вкладка** (`document.visibilityState === 'visible'`);
- **без простоя**: ~60 с (`IDLE_MS`) без `keydown`/`pointerdown`/`input` — счёт стоит;
  любое действие возобновляет;
- **не чаще одного запроса в 30 с** (`FLUSH_MS`) на экран; тик накопления — 1 с;
- **на уходе** — `pagehide`/`beforeunload`/`visibilitychange` (в фон)/`onBeforeUnmount`,
  через `navigator.sendBeacon` (фолбэк — `$fetch` с `keepalive`);
- **потолки**: буфер `MAX_BUFFER_SECONDS` = 1800 с, один запрос ≤ `MAX_REQUEST_SECONDS` = 3600 с
  (как `@Max(3600)` в DTO);
- **офлайн не копим**: `online.value === false` → накопленное сбрасывается (у офлайн-режима
  `/cards` (D23) нет outbox для времени — потеря замера допустима);
- **ошибка отправки экран не ломает**: алертов нет, секунды возвращаются в буфер с потолком
  (не копятся бесконечно), параллельно идёт не больше одного запроса.

## Состояния и ошибки

| Ситуация | Поведение |
|---|---|
| Нет JWT | `401` на всех ручках `planner` |
| `module` вне списка, `seconds` не целое / `< 1` / `> 3600` | `400`, русское сообщение из `dto/add-time.dto.ts` |
| `dailyIntensity` не целое или вне `0..500` | `400` |
| Сумма `mix` не `0` и не `100` | `400`, `code: 'planner_mix_sum'` |
| Битое значение в `settings.planner` | читается как дефолт (`0` / нулевой микс / `kind: null`, `focus: null`, `proposed: null`), не `500` |
| `kind`/`targetLevel`/`focus` вне списков, `targetLevel` при `kind ≠ level_up`, `deadline` — не дата или не в будущем, `minutesPerDay` не целое или вне `5..480` | `400` с русским сообщением (коды `planner_plan_target_level` / `planner_plan_deadline` / `planner_plan_minutes`; форма — `dto/update-plan.dto.ts`) |
| `propose` при `kind: null` | `400 planner_plan_empty` («сначала ответьте на вопросы о цели»), модель не зовётся |
| Модель/шлюз недоступны (`propose`) | `502` на `llm_invalid_json`, `429` на `llm_budget_exceeded`, `503` на `llm_unavailable`/`llm_model_unavailable`/`llm_paid_model_forbidden`; анкета и цель целы |
| `propose` ответил странными числами | доводятся до контракта `PATCH /goal` (`0..500`, сумма `100`, непустое `rationale`) — `normalizePlanProposal` |
| Дрейф при `drift ≠ null` | только баннер; цель автоматически не меняется никогда |
| Нет активности | нули и подсказка, а не пустой экран |

## Тесты

- `e2e/tests/planner.spec.ts` — API: `401`, интенсивность по каждому модулю на своих данных,
  `POST /time` прибавляет и валидирует, форма `GET /stats` (7 дней, `streak`,
  `daysWithoutStudy`, `opens`), `PATCH /goal` (валидация и сохранение), «нет активности» — нули.
- `e2e/tests/planner-plan.spec.ts` — API 8.2: `401` на все ручки; `GET/PATCH plan` (форма,
  частичность, `null` стирает, русские `400`, `proposed` через `PATCH` не правится); `propose`
  через фейковый LLM (`planReply`: `ok` / `out-of-bounds` / `malformed`): сохранение в
  `proposed` без изменения цели, пост-обработка до контракта, `400` на пустую анкету, `502`
  на невалидный JSON, деградация `503`-семейства без модели, skip без стейбла; `drift` —
  `under`/`over`/`null` по правилу (цель не меняется).
- `e2e/tests/planner-ui.spec.ts` — UI на `page.route`-моках `stats`/`goal`/`plan`/`propose`:
  `/plan` с целью, двумя показателями дня, серией и днями без занятий; сохранение цели;
  анкета с сохранением; «Предложить план» → карточка + черновик в форме цели; дрейф-подсказка →
  «Пересобрать»; ошибка модели; 390 без горизонтального скролла.
- `/plan` добавлен в `page-titles` и `shell-rail` (пункт «План» активен). Команды прогона —
  `docs/testing.md`.

## Чего здесь нет (следующие шаги)

- **Ручной чек-лист `planner_items`** — не заводится (см. шапку и миграцию `AddPlanner`).
- Хранение интенсивности в БД — не нужно: она всегда пересчитывается из таблиц модулей
  (миграция данных при смене весов не требуется).
- Автоматическая правка цели при дрейфе — сознательно нет: только подсказка и пересборка владельцем.
