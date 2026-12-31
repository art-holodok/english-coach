# Конструктор сценария упражнения (D32, этап 10.3)

Владелец описывает методику словами и даёт материал (предложения/текст) —
модель собирает многошаговый сценарий на **одних и тех же предложениях**,
владелец проверяет черновик, сохраняет и проходит три шага: подстановка слов
из банка → выбор незнакомых чанков → ввод чанков по памяти. Проверка точная
(нормализация как у учебниковых упражнений) плюс семантическая через LLM для
несовпавших чанков. Результаты уходят дальше по разделам: незнакомые чанки —
в словарь и карточки, неверные ответы — в журнал ошибок, темы сценария — в
промпт репетитора, попытка — в «План».

Модуль — `ScenarioExercisesModule` (`apps/backend/src/scenario-exercises/`).
Соседние области: `docs/areas/textbook-exercises.md` (нормализация и
примитивы), `docs/areas/lexemes.md`, `docs/areas/errors.md`,
`docs/areas/planner.md`, `docs/areas/llm.md`.

## Ключевые файлы

| Файл | Роль |
|---|---|
| `scenario.controller.ts` | Ручки `/api/scenario-exercises/*` под `JwtAuthGuard` на контроллере |
| `scenario.service.ts` | `propose()`, `list()`, `view()`, `manage()`, `create()`, `remove()`, `attempt()`, `latestPromptTheme()` |
| `scenario.contract.ts` | Типы и лимиты, строгая `parseStrictScenarioDraft`, мягкая `normalizeScenarioDraft`, чтение `stages_json`/`result_json`, `isScenarioBankAnswerCorrect`/`isScenarioChunkExact` |
| `scenario.prompt.ts` | Промпты и Zod-схемы `scenario_build` и `chunk_grade`, `postProcessChunkGrade` |
| `dto/scenario.dto.ts` | `ProposeScenarioDto`, `CreateScenarioExerciseDto`, `AttemptScenarioDto` (русские сообщения) |
| `entities/scenario-exercise.entity.ts` | Таблица `scenario_exercises` |
| `entities/scenario-attempt.entity.ts` | Таблица `scenario_attempts` |
| `migrations/1797700000000-AddScenarioExercises.ts` | Обе таблицы + индексы, dialect-agnostic, up/down |

Колонки и индексы — `docs/areas/database-entities-exercises.md`; запись модуля
— `docs/areas/backend-modules.md`; эндпоинты — `docs/areas/backend-api-structure.md`.

## Контракт сценария и лимиты

```ts
interface ScenarioDraft {
  title: string;              // ≤ 200
  description: string;        // ≤ 4000
  stages: ScenarioStage[];    // ровно [bank_fill, chunk_pick, chunk_gap]
  items: ScenarioItem[];      // 1..30, ОДНИ для всех этапов
}
interface ScenarioStage {
  type: 'bank_fill' | 'chunk_pick' | 'chunk_gap';
  instruction: string | null; // ≤ 2000
  bank?: string[];            // только у bank_fill: 1..40 слов по ≤ 80
}
interface ScenarioItem {
  id: string;                 // i1..iN
  text: string;               // полное предложение, ≤ 2000
  segments: string[];         // bank_fill: segments.length = answers.length + 1
  answers: string[];          // эталоны bank_fill, 1..6 по ≤ 200
  chunks: ScenarioChunk[];    // c1..cN сквозные, 1..12 на сценарий
}
interface ScenarioChunk {
  id: string; text: string; translation: string | null;
  start: number; end: number; // позиции в item.text (end — исключительно)
}
```

- `items` общие для трёх этапов — «те же предложения» гарантируется структурой.
- `stages_json` в БД хранит `{ stages, items }` (отдельной колонки `items_json` нет).
- Лимиты входа: описание `SCENARIO_DESCRIPTION_MAX` = 4000, материал
  `SCENARIO_MATERIAL_MAX` = 20 000; заголовок/описание/пункты/чанки — как выше.
- `chunk.translation` просится у модели в промпте (русский перевод): без него
  чанк в словарь не попадёт. Чанк — точная подстрока `text`, без пересечений и
  повторов по сценарию.
- `GET /:id` отдаёт `items` **без** `answers` и **без** `translation` у чанков
  (только id/текст/позиции); `GET /:id/manage` — с эталонами и переводами.

## API (все под JWT)

| Method | Endpoint | Поведение |
|---|---|---|
| POST | `/api/scenario-exercises/propose` | `{ description, material }` → **200** черновик `ScenarioDraft` от модели, **не сохраняется**; `400` на пустое/длинное; ошибки шлюза `429`/`502`/`503` с русским текстом |
| GET | `/api/scenario-exercises` | `{ items: [{ id, title, description, stages, itemsCount, chunksCount, attemptsCount, bestPercent, lastAttemptAt }] }` — свежие сверху, ≤ 100 |
| POST | `/api/scenario-exercises` | **201** сохранённый сценарий с эталонами; строгая валидация контракта, русские `400` |
| GET | `/api/scenario-exercises/:id` | Для прохождения: `{ id, title, description, stages, items }` — **без** `answers`/`translation`; `404 scenario_not_found` |
| GET | `/api/scenario-exercises/:id/manage` | То же с эталонами и переводами чанков |
| DELETE | `/api/scenario-exercises/:id` | **200** `{ ok: true, id }`; физически удаляет сценарий и его попытки |
| POST | `/api/scenario-exercises/:id/attempt` | **201** разбор попытки; идемпотентна по `attemptId`; см. ниже |

### Сборка моделью (`POST /propose`)

- Модель — `settings.llm.brain`, `purpose: 'scenario_build'`; при
  `llm_model_unavailable` — один повтор на `fallbackModel('brain', …)`.
- В промпт уходит описание, материал и уровень ученика (`ProfileService`).
- Ответ модели **мягко** прижимается к контракту (`normalizeScenarioDraft`):
  этапы собираются в каноническом порядке (недостающие инструкции — `null`),
  банк обрезается до 40 слов и при пустом добирается из эталонов, пунктов
  ≤ 30, пропусков ≤ 6 (выравнивание `segments`, пустые эталоны выбрасываются),
  чанки — только реальные подстроки `text`, без пересечений/дублей, ≤ 12,
  `id` пунктов `i1..iN` и чанков `c1..cN`. Нет валидных пунктов/чанков —
  `502 llm_invalid_json` с русским текстом.
- Коды шлюза: `llm_budget_exceeded` → `429`, `llm_unavailable` /
  `llm_model_unavailable` / `llm_paid_model_forbidden` → `503`,
  `llm_invalid_json` → `502`; ответ `{ code, message, details }`.

### Попытка (`POST /:id/attempt`)

Тело: `{ attemptId (uuid), bankAnswers?: [{ itemId, answers: string[] }], pickedChunks?: string[], chunkAnswers?: [{ chunkId, answer }] }`.

- `pickedChunks` — id отмеченных **незнакомых** чанков; `undefined` значит «все
  отмечены» (поведение по умолчанию). Неизвестный id → `400 scenario_chunk_not_found`.
- `bank_fill` проверяется точно: `normalizeTextbookAnswer` (`trim`, нижний
  регистр, `ё→е`, пробелы, типографские апострофы → `'`), верно только полное
  совпадение с эталоном.
- `chunk_gap` для каждого отмеченного чанка:
  1. пустой ответ — неверно, `method: 'empty'`, без вызова модели;
  2. точное совпадение — верно, `method: 'exact'`, **без вызова модели**;
  3. несовпадение — LLM `purpose: 'chunk_grade'` по образцу D26: на вход
     эталон, ответ и предложение-контекст, на выходе `{ close, feedback }`
     (`close` понимается как булево/`да`/`верно`/`1`, `feedback` ≤ 300);
     `method: 'semantic'`, `correct = close`, `feedback` модели (с дефолтом);
  4. **деградация модели — не `500`**: если `chunk_grade` не ответил/вернул не
     JSON, ответ **засчитывается неверным**, `method: 'unavailable'`,
     `close: false`, русский `feedback` («семантическая проверка недоступна…»),
     а в ответе `stages.chunk_gap.semanticUnavailable: true`. Точная проверка и
     остальные ответы при этом работают штатно; попытка записывается.
- `correct`/`total` = все пропуски `bank_fill` + все отмеченные чанки;
  `percent = round(correct / total * 100)` (0 при пустом наборе).
- Ответ:
  `{ attemptId, correct, total, percent, stages: { bank_fill: { items: [{ itemId, correct, answers: [{ index, given, correct, expected }] }] }, chunk_pick: { pickedChunks }, chunk_gap: { items: [{ itemId, chunks: [{ chunkId, itemId, expected, given, correct, method, close, feedback }] }], semanticUnavailable } } }`.
- **Идемпотентность** — уникальный `attempt_id`: повтор возвращает
  `result_json` и не плодит строк; гонка ловится уникальным индексом. В
  `answers_json` хранятся присланные ответы, в `result_json` — полный разбор.

### Побочные эффекты (после записи попытки, их сбой не отменяет разбор)

1. **Незнакомые чанки → словарь и карточки.** Каждый отмеченный чанк с
   непустым переводом добавляется через `LexemesService.create` (ручное слово:
   дедуп по `LOWER(text)`, контекст — предложение `item.text` ≤ 400, перевод
   ≤ 400); карточки создаёт тот же механизм D20 (`ensureForLexeme`).
2. **Неверные ответы `chunk_gap` → `error_events`** через
   `DistillService.recordErrors` (`source: 'scenario'`, `sourceId` = id строки
   попытки). Тема — ближайшая из `error_topics`: многословный чанк →
   `collocations`, одиночное слово → `vocabulary` («Лексика», добавлена в сид).
   `excerpt` = ответ ученика, `correction` = эталон чанка, `confidence` 0.8
   (семантически неверно) / 0.6 (модель недоступна), дедуп по `excerptHash`.
3. **Темы сценария → промпт репетитора.** `ScenarioExercisesService.latestPromptTheme()`
   берёт последний сценарий (название, описание и до 5 чанков с переводом);
   `ChatService` передаёт его в `PromptService` (`options.scenario`), и системный
   промпт занятия получает секцию «Темы недавнего упражнения-сценария (можно
   обсудить в занятии)» — независимо от `chat.coaching`, без отдельного экрана.

В логи не пишутся ни описание/материал, ни ответы — только счёт и id (D27).

## «План»

Попытка сценария — `SCENARIO_ATTEMPT_POINTS` = **3** балла в модуль
`exercises` (`planner/planner.intensity.ts`, SQL-агрегат по `scenario_attempts`
в `planner/planner.service.ts`, `loadActiveDays` тоже её учитывает). Удаление
сценария физически удаляет попытки — вклад исчезает. Подробности —
`docs/areas/planner.md`.

## UI

Раздел «Упражнения» (`/exercises`): библиотека учебниковых упражнений +
секция **«Сценарии»** (`ScenarioCard`, `GET /api/scenario-exercises`, удаление в
`UModal`) и кнопка **«Конструктор»** (`/exercises/constructor`).

| Файл | Роль |
|---|---|
| `pages/exercises/constructor.vue` | Описание словами + материал (≤20 000) + опциональный выбор учебникового упражнения (`GET /api/textbook-exercises`, его предложения собираются в материал через ` ___ `) → «Собрать» (`POST /propose`) → предпросмотр → «Сохранить сценарий» (`POST /`) → `/exercises/scenario/:id`; ошибка модели — русский текст + «Повторить», поля не теряются |
| `pages/exercises/scenario/[id].vue` | Прохождение 3 шагов: `bank_fill` (банк слов drag/тап на `TextbookWordBank`/`TextbookSentence`, «Проверить»), `chunk_pick` (подсвеченные чанки-кнопки, по умолчанию все, «Дальше»), `chunk_gap` (пропуски на месте отмеченных, ввод, «Проверить» → один `POST /:id/attempt`); разбор, итог «Верно N из M · P%», `semanticUnavailable`-алерт, «Ещё раз», «К списку» |
| `pages/exercises/index.vue` | Кнопка «Конструктор», секция «Сценарии» с попытками/лучшим %, удаление в `UModal` |
| `components/scenario/ScenarioChunkText.vue` | Предложение с чанками-кнопками (`aria-pressed`, зона ≥36×36, тап/Enter переключает отметку) |
| `components/scenario/ScenarioDraftPreview.vue` | Предпросмотр черновика: название/описание, карточки этапов, банк, пункты с эталонами бледным, чипы чанков с переводом |
| `components/scenario/ScenarioCard.vue` | Строка-ссылка списка сценариев + удаление |
| `utils/scenario.ts` | Типы ответов, лимиты, подписи, `scenarioChunkGap`, `scenarioAllChunkIds`, `scenarioChunkResultsByItem`, русские тексты ошибок |
| `pages/design.vue` | Секция «Конструктор сценария»: карточка этапов, чипы чанков (отмеченный/нет), состояния семантической проверки |

Клавиатура: банк слов — кнопки-чипы, слоты-кнопки и `Backspace` (возврат
последнего слова), чанки — кнопки с `aria-pressed`, поля ввода — обычные
`<input>` (16px, без зума). На 390 длинные названия/чанки переносятся, без
горизонтального скролла.

## Тесты

- `e2e/tests/scenario-exercises.spec.ts` (API, 12 кейсов; модельные — через
  фейковый LLM `scenario_build`/`chunk_grade`): закрытость 401, `propose`
  (400/200/пост-обработка/502/деградация), CRUD, попытка (нормализация,
  идемпотентность, семантика close/far, деградация `unavailable` не 500),
  побочные эффекты (лексема с контекстом, `error_events`, промпт репетитора,
  «План» +3 и удаление).
- `e2e/tests/scenario-exercises-ui.spec.ts` (UI, 6 кейсов на `page.route`-
  стабах): секция «Сценарии» и удаление, конструктор (выбор учебникового
  упражнения → материал → черновик → сохранение), ошибка модели и повтор,
  прохождение 3 шагов с одним `POST /attempt`, семантический разбор и «Ещё
  раз» с новым `attemptId`, повтор после обрыва сети с тем же `attemptId`,
  390 без горизонтального скролла.
