# Planner — «План»: интенсивность, время, цель и экран `/plan`

Этап 8.1 (задача `08.1_planner_activity`, 2026-12-14): **сколько сделано и сколько хочется**.
Интенсивность считается на сервере по уже существующим таблицам модулей, время измеряет
клиент, цель хранится в `settings.planner`, экран `/plan` показывает день, неделю с двумя
показателями, итоги и микс. Ручной чек-лист (`planner_items` из `docs/tutor/20-architecture.md`)
в шаге 8.1 **не заводится** — план задаётся целью и миксом; подбор цели репетитором —
шаг 8.2 (`tasks/todo/08.2_planner_tutor.md`).

Контракт API — `backend-api-structure.md` §Planner; структура модуля — `backend-modules.md`
§PlannerModule; таблица — `database-entities.md` §PlannerActivityTime; экран и замер на
клиенте — `frontend-structure.md`.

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

## API (все ручки под `JwtAuthGuard`)

| Method | Endpoint | Тело / ответ |
|---|---|---|
| GET | `/api/planner/stats` | `{ today: { date, intensity, seconds, goalIntensity }, goal: { dailyIntensity, mix }, days: [{ date, intensity, seconds, byModule }] (ровно 7, от 6 дней назад до сегодня, пустые — нули), streak, daysWithoutStudy, opens: { week, today, streak } }` |
| POST | `/api/planner/time` | `{ module, seconds }` → `{ ok, day, module, seconds }`; `400` на чужой модуль и `seconds` вне `1..3600` |
| GET | `/api/planner/goal` | `{ dailyIntensity, mix }` |
| PATCH | `/api/planner/goal` | частично `{ dailyIntensity?, mix? }` → новая цель; `400` на границы и сумму микса |

`opens` приходит из `AppOpensService` как есть и показывается **отдельной строкой**: метрика
D25 «открыл приложение» не подменяется метрикой «позанимался» — `streak` и `daysWithoutStudy`
считаются по интенсивности > 0.

## Экран `/plan`

`apps/frontend/app/pages/plan/index.vue` (middleware `auth` + `shell`, один `useAsyncData`
`planner-stats`, скрытый `h1` «План», `title` «План · бренд»; описание раздела — в
`utils/app-nav.ts`, оно же в подсказке шапки). Блоки-панели:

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
5. **Цель** — `components/plan/GoalForm.vue`: `UFormField` с описанием (что такое балл),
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
`weekMixPoints()`, `weekMixShares()`, `mixSum()`, `plannerErrorText()`.

Витрина `/design` — секция «План»: `PlanWeekIntensity` (неделя с активностью, пустая неделя,
скелетон) и `PlanGoalForm` в режиме `demo` (цель задана / не задана; запроса на сервер нет).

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
| Битое значение в `settings.planner` | читается как дефолт (`0` / нулевой микс), не `500` |
| Нет активности | нули и подсказка, а не пустой экран |

## Тесты

- `e2e/tests/planner.spec.ts` — API: `401`, интенсивность по каждому модулю на своих данных,
  `POST /time` прибавляет и валидирует, форма `GET /stats` (7 дней, `streak`,
  `daysWithoutStudy`, `opens`), `PATCH /goal` (валидация и сохранение), «нет активности» — нули.
- `e2e/tests/planner-ui.spec.ts` — UI на `page.route`-моках `stats`/`goal`: `/plan` с целью,
  двумя показателями дня, серией и днями без занятий; сохранение цели; ошибка + «Повторить»;
  390 без горизонтального скролла.
- `/plan` добавлен в `page-titles` и `shell-rail` (пункт «План» активен). Команды прогона —
  `docs/testing.md`.

## Чего здесь нет (следующие шаги)

- **8.2 «Репетитор-планировщик»** (`tasks/todo/08.2_planner_tutor.md`): подбор цели и микса
  моделью по профилю/сроку/факту, корректировка, отражение плана в промпте занятий.
- **Ручной чек-лист `planner_items`** — не заводится (см. шапку и миграцию `AddPlanner`).
- Хранение интенсивности в БД — не нужно: она всегда пересчитывается из таблиц модулей
  (миграция данных при смене весов не требуется).
