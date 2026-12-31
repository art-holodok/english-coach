# Planner — «План»: интенсивность, время, цель, анкета и репетитор

Этап 8.1 (`08.1_planner_activity`, 2026-12-14): **сколько сделано и сколько хочется** — интенсивность
считает сервер по таблицам модулей, время измеряет клиент, цель живёт в `settings.planner`, экран
`/plan` показывает день, неделю с двумя показателями, итоги и микс (ручной чек-лист не заводится).
Этап 8.2 (`08.2_planner_tutor`): **зачем** — анкета в `settings.planner.plan`, предложение плана
моделью (только черновик), дрейф-подсказка, строка о цели в промпте репетитора. Этап 9
(`plan_reading_activity`, 2026-12-21): **чтение** — шестой модуль (`reading`: дочитанная глава =
2 балла из `reading_events`), замер времени на `/reading/:id`, пятая доля микса. Этап 8.3
(`plan_skill_priorities`, 2026-12-21, D35): **приоритеты навыков** — вместо `focus` и ручного ввода
баллов/процентов шкала `0..10` по шести навыкам (`skills` в анкете); доли микса сервер считает сам
(`skillsToMix`), цель задаётся только предложением репетитора.

Контракт API — `backend-api-structure.md` §Planner; модуль — `backend-modules.md` §PlannerModule;
таблицы — `database-entities.md` §PlannerActivityTime и §Books (`reading_events`); экран и замер — `frontend-structure.md`; промпт — `chat.md`; шлюз — `llm.md`.

## Интенсивность (баллы усилия)

Правило — `apps/backend/src/planner/planner.intensity.ts` (чистые функции, без БД): веса —
константы, арифметика — `roundIntensity`, `reviewPoints`, `essayPoints`, `dayIntensity`.

| Действие | Источник | Баллы |
|---|---|---|
| Повторение карточки `self` / `choice` | `reviews` (`mode`, `reviewed_at`) | 1 |
| Повторение карточки `production` («своими словами», D26) | `reviews` | 3 |
| Задание упражнения (строка = задание попытки) | `exercise_attempts` (`created_at`) | 2 |
| Попытка учебникового упражнения (строка = попытка целиком) | `textbook_attempts` (`created_at`) | 2 (`TEXTBOOK_ATTEMPT_POINTS`, в модуль `exercises`) |
| Попытка сценария упражнения (строка = попытка целиком, три шага) | `scenario_attempts` (`created_at`) | 3 (`SCENARIO_ATTEMPT_POINTS`, в модуль `exercises`) |
| Попытка мини-отработки (строка = заход по теме) | `drill_attempts` (`created_at`) | 2 |
| Сообщение ученика в занятии | `session_messages` (`role = 'user'`) | 1 |
| Сочинение в статусе `submitted`/`reviewed` | `essays.word_count` | 0.15 за слово; пол `ESSAY_MIN_POINTS` = 3 (≈20 слов), потолок `ESSAY_MAX_POINTS` = 30 (≈200 слов) |
| Дочитанная глава книги (переход `chapterIndex` вперёд) | `reading_events` (`created_at`) | 2 (`READING_CHAPTER_POINTS`) |

- **Вес не зависит от правильности ответа** (`rating`/`correct`/`success`/понимание прочитанного
  не входят): усилие, а не оценка (D29); **черновик и `failed` не считаются**; округление до
  десятых — один раз в `roundIntensity()` (0.15 × 14 — `2.0999999999999996`); ответ дня —
  `{ intensity, byModule: { cards, exercises, essays, chat, drills, reading } }`.

## Календарные дни

Дни — **локальные для сервера** (`date(col, 'localtime')`, как в `AppOpensService`), `YYYY-MM-DD`;
«сегодня» берёт сам SQLite (`SELECT date('now','localtime')`); арифметика дат (`addDays`,
`diffDays`, `lastDates`) идёт в UTC-полночь: это «день, а не момент времени».

**Серия и пропуски** (`planner.intensity.ts`): `computeStreak(activeDays, today)` — дни подряд с
интенсивностью > 0 до сегодня **или вчера** (пустой сегодняшний день серию не рвёт);
`computeDaysWithoutStudy(activeDays, today)` — полные дни без активности от **первого дня с
активностью** до вчера (не было никогда — `0`). Набор `loadActiveDays` — тот же `UNION` тех же
источников и фильтров, что у подсчёта интенсивности (включая `textbook_attempts`,
`scenario_attempts` и `reading_events`).

## Время (таблица `planner_activity_time`)

Время действий измеряет **клиент** и присылает `POST /api/planner/time` (`{ module, seconds }`).
Хранение — агрегат **«день + модуль»** (`UQ_planner_activity_time_day_module`): запись —
`INSERT ... ON CONFLICT DO UPDATE` (секунды складывает БД). `module` — фиксированный список
`cards | exercises | essays | chat | drills | reading` (чужой модуль → `400` с русским
сообщением); `seconds` — целое `1..3600` за запрос (клиент шлёт пачки ≤1800 с); `day` —
`date('now','localtime')` сервера; ответ — `{ ok: true, day, module, seconds }`, где `seconds` —
**накопленное за сегодня** по модулю.

## Цель — секция `settings.planner`

Цель — не новая таблица, а секция `planner` в `settings` (`key = 'planner'`, `value_json`):

```json
{ "dailyIntensity": 40, "mix": { "cards": 35, "exercises": 25, "essays": 15, "chat": 15, "reading": 10 } }
```

- `dailyIntensity` — целое `0..500`; **`0` = цель не задана** (дефолт), владелец может снять цель;
- `mix` — доли пяти модулей (`cards`, `exercises`, `essays`, `chat`, `reading`; отработок нет),
  целые `0..100`, сумма ровно **`0` (не задан) или `100`**; иначе `400` (`planner_mix_sum`); старый
  микс из четырёх долей (без `reading`) принимается — доля чтения остаётся `0`;
- `PATCH` **частичный**: можно прислать только `dailyIntensity` — микс останется как был, сумма
  проверяется по **итоговому** миксу; чтение санитизирует (битое → дефолт, несходящаяся сумма
  микса → нулевой микс); через `PATCH /api/settings` секция `planner` **не правится**.

## Анкета «зачем вы учите язык» (этап 8.2)

Подсекция `plan` секции `settings.planner` (не новая таблица и не `goalsJson` профиля; правило и
чистые функции — `planner/planner.plan.ts`).

```json
{ "kind": "level_up", "targetLevel": "B2", "deadline": "2026-03-15", "minutesPerDay": 20,
  "skills": { "vocabulary": 4, "grammar": 7, "speaking": 9, "writing": 2, "reading": 5,
              "listening": 8 },
  "proposed": { "dailyIntensity": 40,
  "mix": { "cards": 35, "exercises": 25, "essays": 15, "chat": 15, "reading": 10 },
  "rationale": "…по-русски…", "generatedAt": "2026-12-16T09:00:00.000Z" } }
```

- `kind` — `maintain` | `level_up` | `null` (не отвечено); `skills` — приоритеты шести навыков (см.
  ниже); `targetLevel` — ступень `CEFR_LADDER` (`A1…C2`), **только при `kind: 'level_up'`**
  (`400 planner_plan_target_level`, при смене режима снимается); `deadline` — `YYYY-MM-DD` строго
  в будущем (`400 planner_plan_deadline`); `minutesPerDay` — целое `5..480`
  (`400 planner_plan_minutes`); `proposed` — последнее предложение модели или `null`, **через
  `PATCH /api/planner/plan` не правится** (whitelist DTO), пишет его только `propose`.

Чтение санитизирует (`SettingsService.readPlan`): битое поле → дефолт (`kind: null`, нулевые
`skills`, `proposed: null`), чужая ступень/режим отброшены, несуществующая дата (`2026-02-31`) — не
дата. `PATCH /api/planner/plan` частичный (`null` — «стёр ответ»), `skills` — тоже частично;
сочетание полей (ступень только при `level_up`, срок в будущем) проверяет сервис после наложения.

## Приоритеты навыков (этап 8.3, D35)

Вместо прежнего `focus` и ручного ввода процентов — шкала намерений **`skills`**:
`vocabulary | grammar | speaking | writing | reading | listening`, каждое целое **`0..10`**
(`PLAN_SKILL_MIN/MAX`; `0` — «не сейчас», `10` — «очень хочу»). Подписи (`PLAN_SKILL_LABELS`):
«Словарный запас», «Грамматика», «Разговорная практика», «Письмо», «Чтение», «Понимание на слух».
Систему интересуют относительные значения.

- **Санитизация при чтении** (`readPlanSkills`): битое/вне границ/дробное → `0`; старый `focus`
  игнорируется, миграция данных не нужна (дефолт — нули).
- **`skillsToMix(skills)`** — микс под капотом: доля модуля = балл навыка / сумма баллов
  **измеримых** навыков (`PLAN_SKILL_MIX_MODULE`): `vocabulary → cards`, `grammar → exercises`,
  `speaking → chat`, `writing → essays`, `reading → reading`; отработки в миксе не участвуют.
  **У «понимания на слух» модуля нет** — в микс не попадает, только в промпт `propose` и в строку
  цели (и в будущие подборки этапа 11). Сумма измеримых `0` → микс не задан (нули).
- **`allocateShares(values, total)`** — округление наибольшими остатками (вынесено из
  `normalizeProposalMix`): общее для микса из приоритетов и пост-обработки ответа модели.
  **`prioritySkills(skills)`** — до двух самых высоких баллов (включая аудирование) для строки
  цели; все нули или все шесть равны → приоритетов нет.
- **`skills` не перезаписывают цель** (решение по контракту D35): сохранение анкеты не трогает
  `settings.mix`/`dailyIntensity`; цель меняет только `PATCH /api/planner/goal` из предложения.

## Предложение плана моделью (этап 8.2)

`POST /api/planner/plan/propose` → `{ dailyIntensity, mix, rationale, generatedAt }`. Вход — профиль
(уровень, цели-строки, частые ошибки), ответы анкеты и факт за **14 дней** (`PLAN_FACT_DAYS`: те же
SQL-агрегаты и веса, что у недели, окно-параметр). Промпт (`buildPlanProposalMessages`, роль
«репетитор-планировщик») просит строгий JSON; вызов — `LlmService.json` (`purpose: 'planner_plan'`,
Zod-схема `planProposalSchema`, модель `settings.llm.brain`, повтор на дефолтной при
`llm_model_unavailable`). Промпт получает все шесть навыков с баллами и строку «Доли по
приоритетам» (`skillsToMix`); если измеримых нет — «не заданы (все нули)»; контракт ответа не менялся.

Пост-обработка (`normalizePlanProposal`) доводит ответ до контракта `PATCH /goal`:
`dailyIntensity` — целое `0..500` (`normalizeProposalIntensity`); `mix` — пять целых `0..100` с
суммой ровно `100` методом **наибольших остатков** (`allocateShares`, `normalizeProposalMix`); `rationale` —
непустой, обрезан по `PLAN_RATIONALE_MAX` (400); мусор → `PLAN_PROPOSAL_FALLBACK` (20 баллов,
40/15/15/20/10).

- **Предложение не применяется само**: сохраняется в `plan.proposed` и возвращается черновиком;
  цель меняется только `PATCH /api/planner/goal` после «Сохранить цель».
- `kind: null` → `400 planner_plan_empty` («сначала ответьте на вопросы о цели»), модель не зовётся.
- Ошибки шлюза (`PLAN_LLM_ERRORS`) — `{ code, message, details }` как у сочинений:
  `llm_invalid_json` → `502`, `llm_budget_exceeded` → `429`, остальные (`llm_unavailable` и др.) →
  `503`; ответы анкеты и цель целы.

## Дрейф — подсказка по факту недели (этап 8.2)

`GET /api/planner/stats` отдаёт `drift: 'under' | 'over' | null` — `computeDrift`
(`planner.plan.ts`) по тем же 7 дням и цели: цель `0` → `null`; `≥5 из 7` дней (`DRIFT_MIN_DAYS`)
ниже `0.5 × цели` (`DRIFT_UNDER_RATIO`) → `under`; `≥5 из 7` выше `1.5 × цели` (`DRIFT_OVER_RATIO`)
→ `over`; иначе `null`. Цель при дрейфе **никогда не меняется автоматически** — только баннер с
«Пересобрать» (вызывает `propose`).

## Строка о цели в промпте репетитора (этап 8.2)

`ChatService` читает `settings.getPlanner()` и передаёт `plan` в `PromptOptions`; `PromptService`
добавляет **одну строку** через `planGoalLine`: «Цель ученика: поднять уровень до B2 к 15.03.2026,
приоритеты — разговорная практика и понимание на слух, около 20 минут в день.» (приоритеты —
`prioritySkills`, включая аудирование). При `kind: null` строки нет совсем. Фокус-темы из ошибок и
поведение `coaching` не меняются (`chat.md` §Промпт).

## API (все ручки под `JwtAuthGuard`)

| Method | Endpoint | Тело / ответ |
|---|---|---|
| GET | `/api/planner/stats` | `{ today: { date, intensity, seconds, goalIntensity }, goal: { dailyIntensity, mix }, days: [{ date, intensity, seconds, byModule }] (ровно 7, от 6 дней назад до сегодня, пустые — нули), streak, daysWithoutStudy, opens: { week, today, streak }, drift }` |
| POST | `/api/planner/time` | `{ module, seconds }` → `{ ok, day, module, seconds }`; `400` на чужой модуль и `seconds` вне `1..3600` |
| GET | `/api/planner/goal` | `{ dailyIntensity, mix }` |
| PATCH | `/api/planner/goal` | частично `{ dailyIntensity?, mix? }` → новая цель; `400` на границы и сумму микса |
| GET | `/api/planner/plan` | `{ kind, targetLevel?, deadline?, minutesPerDay?, skills, proposed }` (анкета 8.2 + 8.3) |
| PATCH | `/api/planner/plan` | частично ответы анкеты (`null` — «стёр ответ»), `skills` частично; `400` на чужие значения и навык вне `0..10`, ступень не при `level_up` (`planner_plan_target_level`), срок не в будущем (`planner_plan_deadline`), минуты вне `5..480` (`planner_plan_minutes`); неизвестное поле (в т.ч. старый `focus`) whitelist отбрасывает → `200` без изменений; `proposed` не правится |
| POST | `/api/planner/plan/propose` | **`200`** (`@HttpCode(200)` — ручка только считает и возвращает предложение, ничего не создаёт) `{ dailyIntensity, mix, rationale, generatedAt }` — предложение модели; `400 planner_plan_empty` при `kind: null`; `502`/`503`/`429` на ошибки шлюза (`code` шлюза); цель не меняется |

`opens` приходит из `AppOpensService` как есть и показывается **отдельной строкой**: метрика D25
«открыл приложение» не подменяется метрикой «позанимался» (`streak` и `daysWithoutStudy` — по
интенсивности > 0).
## Экран `/plan`

`apps/frontend/app/pages/plan/index.vue` (middleware `auth` + `shell`, два `useAsyncData` —
`planner-stats` и `planner-plan`, скрытый `h1` «План», `title` «План · бренд»; описание раздела — в
`utils/app-nav.ts`). Блоки-панели:

1. **Сегодня** — `intensityLabel(today.intensity)` (баллы — факт) и цель: при `goalIntensity > 0` —
   «N % от цели дня» + `UProgress` (не больше 100 %), при `0` — «цель не задана» без полосы;
   отдельной строкой — время в приложении сегодня (`minutesLabel(today.seconds)`).
2. **Итоги** — «Дней подряд с занятиями» (`streak`), «Дней без занятий» (`daysWithoutStudy`),
   «Открытий за неделю» (`opens.week`, D25) — три строки `.surface-row`.
3. **Неделя** — `components/plan/WeekIntensity.vue`: у каждого дня **два показателя** —
   интенсивность (баллы, `bg-primary`) и время (минуты, `bg-accented`), **у каждой метрики своя
   шкала** (общего курса «балл ↔ минута» нет), высота — доля от максимума недели с полом 6 %;
   `role="img"` + `aria-label` со всеми числами (как в `WeekActivity`), сводка сверху словами,
   легенда, 7 колонок `flex-1 min-w-0` — на 390 без горизонтального скролла.
4. **Микс разделов** — фактические доли недели по **интенсивности** (`weekMixShares`) против
   цели: `UProgress` на каждый из пяти модулей (включая «Чтение»), «N % · цель M %», при
   незаданном миксе — только факт.
5. **Зачем вы учите язык** — `components/plan/PlanSurvey.vue`: режим (пилюли «Поддерживать
   уровень» / «Поднять уровень»), «до какого уровня» (`CEFR_LADDER`, только при `level_up`),
   срок, минуты в день (5..480) и панель **«Приоритеты»** — `components/plan/SkillsPanel.vue`:
   шесть навыков, степпер «−/+» (`size="lg" square`, зона 36×36, `aria-label` с названием навыка),
   число между кнопками, `role="group"`; поля `size="lg"`, сохранение `PATCH /api/planner/plan`.
   «Предложить план» (активна, когда `kind` отвечен) сохраняет анкету, `POST /propose` → карточка
   `ProposalCard.vue` (`rationale`, доли, дата; дневной нагрузки в баллах нет) и событие
   `proposed` → черновик `GoalForm`. Состояния: скелетон, «Анкета не загрузилась» + «Повторить»,
   LLM-ошибка — алерт «План не собрался».
6. **Цель** — `components/plan/GoalForm.vue` **без ручного ввода** (D35): цель показывается как
   «Сегодня N % от цели дня» + `UProgress` и доли словами; при незаданной — подсказка. Черновик
   (`draft` из `proposed`) даёт «Сохранить цель» (блокируется, пока не изменился) и кнопки
   «Полегче»/«Амбициознее» (±20 % с округлением, не ниже 1) вместо ввода чисел; «Цель сохранена» /
   «Цель не сохранилась»; ответ `PATCH` подставляется в `data` (`saved` → `onGoalSaved`).

Состояния экрана: **скелетон** первой загрузки (панели той же формы; обновление не мигает),
**ошибка** — `UAlert` «План не открылся» + «Повторить» (`refresh()`), **тишина**
(`weekPoints <= 0 && today.intensity <= 0`) — алерт «Пока тихо» с подсказкой и ссылкой на
`/exercises`, панели показывают честные нули. Тексты ошибок — `plannerErrorText()` (`message` от
`class-validator` приходит массивом).

Типы и помощники экрана — `apps/frontend/app/utils/planner.ts`: `PlannerStats`/`PlannerDay`/
`PlannerGoal`/`PlannerModule`/`PlannerMixModule`, `PLANNER_MIX_LABELS`, `PLANNER_MODULES`,
`PLANNER_DAILY_INTENSITY_MIN/MAX` (0/500 — те же, что в DTO), `emptyPlannerStats()`,
`intensityText()`/`intensityLabel()`/`pointsWord()` (русское согласование, запятая руками —
не `toLocaleString`, иначе расходится SSR и клиент), `minutesOf()`/`minutesLabel()`,
`weekPoints()`, `weekMixPoints()`, `weekMixShares()`, `mixSum()`, `plannerErrorText()`;
`PlannerPlan`/`PlanKind`/`PlanSkill`/`PlanSkills`/`PlannerProposal`/`PlannerDrift`,
`PLAN_KINDS`/`PLAN_SKILLS`/`PLAN_SKILL_MIN..MAX`/`PLAN_TARGET_LEVELS`/`PLAN_MINUTES_MIN..MAX`,
подписи `PLAN_KIND_LABELS`/`PLAN_SKILL_LABELS`, `emptyPlannerPlan()`/`emptyPlanSkills()`/
`normalizePlannerPlan()`/`normalizePlanSkills()`, `normalizeProposal()`, `planAnswered()`,
`driftHint()`, `planDateLabel()`/`proposalDateLabel()`.

Дрейф-баннер над панелями: при `drift ≠ null` и заданной цели — `UAlert` «План стоит пересмотреть»
с `driftHint()` и кнопкой «Пересобрать» (вызывает `propose()`); без нажатия ничего не меняется.
Витрина `/design` — секция «План»: `PlanWeekIntensity` (неделя, пустая неделя, скелетон),
`PlanGoalForm` (`demo`, цель задана / не задана / с черновиком), `PlanSurvey` (`demo`, панель
приоритетов) и `PlanProposalCard` — запросов на сервер нет.

## Замер времени на клиенте (`useActivityTime`)

`apps/frontend/app/composables/useActivityTime.ts` — `useActivityTime(module)` вызывается **до
первого `await`** в `<script setup>`; на SSR ничего не делает (`import.meta.client`). Правила:
**только видимая вкладка** (`document.visibilityState === 'visible'`); **без простоя** (~60 с
`IDLE_MS` без `keydown`/`pointerdown`/`input`); **не чаще одного запроса в 30 с** (`FLUSH_MS`),
тик 1 с; **на уходе** — `pagehide`/`beforeunload`/`visibilitychange`/`onBeforeUnmount` через
`navigator.sendBeacon` (фолбэк — `$fetch` с `keepalive`); **потолки**: буфер
`MAX_BUFFER_SECONDS` = 1800 с, запрос ≤ `MAX_REQUEST_SECONDS` = 3600 с; **офлайн не копим**
(`online === false` → сброс: у офлайн-режима `/cards` (D23) нет outbox времени); **ошибка
отправки экран не ломает** — алертов нет, секунды возвращаются в буфер с потолком, параллельно
не больше одного запроса.

| Экран | Модуль |
|---|---|
| `/cards` | `cards` |
| `/exercises` | `exercises` |
| `/essays/:id` | `essays` |
| `/chat/:id` | `chat` |
| `/progress/drill/:topic` | `drills` |
| `/reading/:id` | `reading` (этап 9) |

## Состояния и ошибки

| Ситуация | Поведение |
|---|---|
| Нет JWT | `401` на всех ручках `planner` |
| `module` вне списка, `seconds` не целое / `< 1` / `> 3600` | `400` из `dto/add-time.dto.ts` |
| `dailyIntensity` не целое или вне `0..500` | `400` |
| Сумма `mix` не `0` и не `100` (пять долей) | `400`, `code: 'planner_mix_sum'` |
| Битое значение в `settings.planner` | читается как дефолт (`0` / нулевой микс / `kind: null`, нулевые `skills`, `proposed: null`), не `500` |
| `kind`/`targetLevel` вне списков, `targetLevel` при `kind ≠ level_up`, `deadline` — не дата или не в будущем, `minutesPerDay` не целое или вне `5..480`, навык `skills` не целое или вне `0..10` | `400` с русским сообщением (коды `planner_plan_target_level` / `planner_plan_deadline` / `planner_plan_minutes`; форма — `dto/update-plan.dto.ts`); старый `focus` в теле — whitelist → `200` без изменений |
| `propose` при `kind: null` | `400 planner_plan_empty` («сначала ответьте на вопросы о цели»), модель не зовётся |
| Модель/шлюз недоступны (`propose`) | `502` на `llm_invalid_json`, `429` на `llm_budget_exceeded`, `503` на `llm_unavailable`/`llm_model_unavailable`/`llm_paid_model_forbidden`; анкета и цель целы |
| `propose` ответил странными числами | доводятся до контракта `PATCH /goal` (`0..500`, сумма `100`, непустое `rationale`) — `normalizePlanProposal` |
| Дрейф при `drift ≠ null` | только баннер; цель сама не меняется никогда |
| Нет активности | нули и подсказка, а не пустой экран |

## Тесты

- `e2e/tests/planner.spec.ts` — API: `401`, интенсивность по каждому модулю на своих данных
  (включая `reading`: скролл/возврат назад — не события), `POST /time` (в т. ч. `reading`),
  `GET /stats` (7 дней, шесть модулей в `byModule`, `streak`, `daysWithoutStudy`, `opens`),
  `PATCH /goal` (пять долей, старый четырёхдольный микс принимается), «нет активности» — нули.
- `e2e/tests/planner-plan.spec.ts` — API 8.2 + 8.3: `401` на все ручки; `GET/PATCH plan` (форма с
  `skills`, частичность, `null` стирает, русские `400`, навык вне `0..10`, старый `focus` — `200`
  и игнор, `proposed` не правится); `propose` через фейковый LLM (`planReply`): в промпте все
  шесть навыков и «Доли по приоритетам» (только аудирование → «не заданы»), запись в `proposed`
  без изменения цели, пост-обработка до контракта, `400` на пустую анкету, `502`/`503`, skip без
  стейбла; `drift` — `under`/`over`/`null`.
- `e2e/tests/planner-ui.spec.ts` — UI на `page.route`-моках `stats`/`goal`/`plan`/`propose`:
  `/plan` с целью, двумя показателями, серией, днями без занятий и миксом; **цель без ручных
  чисел** (прогресс в %, «Полегче»/«Амбициознее», «Сохранить цель»); панель приоритетов в анкете
  (один `PATCH` с `skills`); «Предложить план» → карточка + черновик → «Сохранить цель»;
  дрейф-подсказка → «Пересобрать»; ошибка модели; 390 без скролла.
- `/plan` добавлен в `page-titles` и `shell-rail` (пункт «План» активен). Команды прогона —
  `docs/testing.md`.

## Чего здесь нет (следующие шаги)

- **Ручной чек-лист `planner_items`** — не заводится; интенсивность в БД не хранится (пересчёт
  из таблиц модулей, смена весов миграции не требует).
- Автоправка цели при дрейфе — сознательно нет: только подсказка и пересборка владельцем.
- Журнал `reading_events` — только переход главы вперёд (этап 9); модуля для аудирования
  (`listening`) нет — оно уходит только в промпты и в будущие подборки этапа 11.
