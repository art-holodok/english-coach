Замер чтения в «Плане»: модуль `reading` в интенсивности и времени, чтение в целевом миксе.
Сейчас читалка — единственный активный раздел, который не попадает в «План»: интенсивность
считается по карточкам, упражнениям, сочинениям, чату и отработкам, время меряется на 5 экранах
без `/reading/:id`. Это первая ступень видения владельца «контент и навыки из внешних источников»
(этап 11, черновик в `docs/tutor/40-scope.md`): чтение становится измеримым навыком ещё до
подборок статей и тестов на понимание.

---

## Контекст (анализ кода, 2026-12-21)

- **Интенсивность** — `apps/backend/src/planner/planner.intensity.ts`: `PLANNER_MODULES` (фиксированный
  список `cards|exercises|essays|chat|drills`), веса — константы с комментариями (`REVIEW_POINTS`,
  `EXERCISE_ITEM_POINTS`, `DRILL_ATTEMPT_POINTS`, `CHAT_MESSAGE_POINTS`, `essayPoints`), чистые функции
  (`dayIntensity`, `computeStreak`, …). Агрегаты в `planner.service.ts` — `UNION` тех же источников,
  локальные дни `date(..., 'localtime')`, окно-параметр уже есть (`PLAN_FACT_DAYS` = 14).
- **Время** — таблица `planner_activity_time` (агрегат «день + модуль», upsert `ON CONFLICT`),
  `POST /api/planner/time` валидирует модуль по списку. Клиент: `composables/useActivityTime.ts`,
  подключён к `/cards`, `/exercises`, `/essays/:id`, `/chat/:id`, `/progress/drill/:topic` — вызов до
  первого `await` в `<script setup>`.
- **Читалка** — `apps/backend/src/books/`: `books`, `book_chapters`, `reading_progress`
  (**одна строка на книгу**: `chapterIndex`, `charOffset`, `percent`, `updatedAt` — перезаписывается,
  истории переходов нет). Переводы слов — офлайн-словарь, лукапы не пишутся в БД. Экраны
  `/reading`, `/reading/:id`.
- **Микс** — `PLANNER_MIX_MODULES` = 4 модуля (`cards`, `exercises`, `essays`, `chat`; отработки в миксе
  нет), доли 0..100, сумма 0 или 100 (`400 planner_mix_sum`). Цель — секция `settings.planner`
  (`dailyIntensity`, `mix`, подсекция `plan` с анкетой и `proposed`).
- **Фронт** — `utils/planner.ts` (типы `PlannerModule`/`PlannerMixModule`, `PLANNER_MODULES`,
  `PLANNER_MIX_LABELS`, `weekMixShares`), `components/plan/WeekIntensity.vue` (ось `byModule`),
  `GoalForm.vue` (поля микса), витрина `/design`.
- **e2e** — `planner.spec.ts` (интенсивность по каждому модулю на своих данных, `POST /time`,
  микс), `planner-ui.spec.ts`.

## Acceptance criteria

- **Модуль `reading` в списке модулей плана**: `PLANNER_MODULES` становится 6-элементным
  (`cards|exercises|essays|chat|drills|reading`, порядок существующих сохраняется),
  фронтовый `PLANNER_MODULES`/подписи синхронны; `POST /api/planner/time` принимает `reading`.
- **Интенсивность чтения считается на сервере** из событий чтения. Продукт-правило: **дочитанная
  глава = 2 балла** (сопоставимо с заходом отработки/упражнением). Источник событий: переход к
  следующей главе в `reading_progress` сейчас перезаписывается без истории — завести лёгкий журнал
  (например, `reading_events`: строка на переход главы, `book_id`, `chapter_index`, `created_at`;
  миграция с номером больше `1797400000000-AddPlanner`), либо, если найдётся существующий журнал
  переходов, — использовать его и таблицу не плодить. Скролл внутри главы и повторные апдейты того же
  `chapterIndex` — не события. Веса — константы с комментариями, правильность в вес не входит.
- **Время чтения мерится**: `useActivityTime('reading')` подключён на `/reading/:id` (до первого
  `await`), правила замера те же (видимая вкладка, простой, `sendBeacon` на уходе).
- **Чтение в миксе**: `PLANNER_MIX_MODULES` + `reading` → 5 модулей, валидация суммы 0|100 та же;
  `GET /api/planner/stats` отдаёт `byModule` с `reading`; фронт: `WeekIntensity`, `weekMixShares`,
  поле «Чтение» в `GoalForm`, `PLANNER_MIX_LABELS`, типы `utils/planner.ts`.
- **Витрина `/design`**: обновить демо, если оно показывает модули/микс.
- **Без регрессий**: существующие 5 модулей считаются как раньше; e2e `planner`, `planner-ui`,
  `planner-plan`, `reading-library`, `reader-word-lookup` зелёные.
- **e2e**: расширить `planner.spec.ts` (интенсивность чтения на своих данных — дочитанные главы;
  `POST /time` с `reading`; микс из 5 модулей), `planner-ui.spec.ts` (новое поле в форме цели/микс).
- **Доки**: `docs/areas/planner.md` (модуль `reading`, вес главы, событие чтения), `database-entities.md`
  (новая таблица, если заводится), `backend-api-structure.md`, `frontend-structure.md`, `testing.md`,
  `context-index.md`, `docs/tutor/90-state.md`.

## Подсказки по реализации

- Новый источник в `UNION` агрегатов `planner.service.ts` — тот же фильтр `'localtime'`, что у остальных;
  вес главы — константа `READING_CHAPTER_POINTS = 2` рядом с остальными весами.
- Событие «дочитанная глава» пишет `BooksService` при переходе `chapterIndex` вперёд (не клиент
  отдельно) — тогда офлайн-скролл и ручные правки прогресса не плодят баллы.
- Миграция: номер больше `1797400000000`, сущность зарегистрировать в `database/entities.ts`.
- Если контракт существующего кода расходится с описанным — не подгонять под догадку, вернуть `NEEDINFO`.

## Проверка

- `npx tsc --noEmit` в `apps/backend`, `npx vue-tsc --noEmit` в `apps/frontend`.
- `npm run test:e2e -- e2e/tests/planner.spec.ts e2e/tests/planner-ui.spec.ts e2e/tests/planner-plan.spec.ts e2e/tests/reading-library.spec.ts e2e/tests/reader-word-lookup.spec.ts`.
- Приёмка вида (`design-tester`): `/plan` и `/design` после правок, 390/768/1440, светлая/тёмная.
- Доки обновляет `docs-maintainer`.

---

## Реализация (2026-12-21)

- **Маршрут**: полный — несколько областей (миграция и новая сущность `reading_events`, агрегаты `planner.service.ts`, `BooksService`, DTO, `planner.plan.ts`, 4 файла фронта, витрина `/design`), поэтому не fast lane.
- **Что сделано**: `PLANNER_MODULES` = 6 (`+reading`), `PLANNER_MIX_MODULES` = 5 (`+reading`), `READING_CHAPTER_POINTS = 2` в `planner.intensity.ts`; новая таблица `reading_events` (`book_id`, `chapter_index`, `created_at`, миграция `1797500000000-AddReadingEvents`, `ReadingEventEntity` в `database/entities.ts` и `BooksModule`); `BooksService.saveProgress` пишет событие только при переходе `chapterIndex` вперёд (скролл, повтор и возврат назад — не события, ошибка журнала прогресс не ломает); источник `reading_events` в `UNION` агрегатов интенсивности и активных дней; `POST /api/planner/time` принимает `reading`; `useActivityTime('reading')` на `/reading/:id`; `utils/planner.ts` (`PLANNER_MIX_LABELS.reading = 'Чтение'`, `weekMixShares`, нулевые миксы), пятое поле «Чтение» в `GoalForm.vue` (сетка 1/2/5 колонок), демо `/design` и `PlanSurvey.vue` с 5 долями; старый 4-дольный микс читается (чтение 0).
- **Проверено**: `tsc --noEmit` (backend) и `vue-tsc --noEmit` (frontend) чисто; `design-tester` PASS — `/plan` и `/design`, 12 конфигураций (390/768/1440 × light/dark), консоль 0, requestfailed 0, axe critical/serious 0, горизонтального скролла 0, снимков 0 (4 кадра удалены после PASS); e2e `planner` 5/5, `planner-ui` 10/10, `planner-plan` 7 passed/3 skipped (фейк-LLM не подключён в окружении — скип условный), `reading-library` 8/8, `reader-word-lookup` 3/3 — итого 35 passed / 0 failed / 3 skipped.
- **Доки**: `docs/areas/planner.md`, `database-entities.md`, `database-structure.md`, `backend-api-structure.md`, `backend-modules.md`, `frontend-structure.md`, `books.md`, `docs/testing.md`, `docs/context-index.md`, `docs/tutor/10-decisions.md` (D33: вес главы), `docs/tutor/90-state.md`.
- **Коммит**: см. следующий коммит (хеш дописывается отдельно).
- **Остаточные риски**: повторное чтение главы после возврата назад даёт новое событие (2 балла) — если нужно «глава один раз за книгу», это дедуп по `(book_id, chapter_index)`; старые сохранённые предложения модели с 4-дольным миксом читаются как `proposed: null` (цель не затронута); на прод не выкладывалось.
