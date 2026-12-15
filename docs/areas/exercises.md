# Упражнения на чанках (`apps/backend/src/exercises/` + `/exercises`)

> **Планы (2026-12-14, D32).** Раздел переосмыслен: текущий дневной набор на примитивах
> переезжает в «Карточки» как интерактивные режимы повторения; сам раздел «Упражнения»
> станет библиотекой интерактивных учебниковых упражнений (Мёрфи: пропуски, формы,
> предлоги/артикли, перетаскивание слов) с последующим конструктором сценария. Ниже —
> описание текущего модуля как есть (актуально до переноса); подробности — D32 и
> `../tutor/40-scope.md`.

Упражнения по текущей лексике владельца: дневной набор заданий, проверка попытки и
экран `/exercises`. Бэкенд — этап 7, задача `tasks/todo/06_exercises_scaffold_backend.md`;
экран — задача `tasks/todo/07_exercises_screen_ui.md` (раздел «Экран `/exercises`» ниже).

Главное решение — **D22** (`docs/tutor/10-decisions.md`): тип упражнения — это
**рецепт-данные**, а не код. Рецепт = строка в `exercise_recipes` (`renderer` из
фиксированного набора примитивов + `steps_json`). Новая методика на существующем
примитиве = новая строка в сиде `recipes.seed.ts`, **без правки сервиса и
контроллера**. Код меняется только когда нужен новый примитив отрисовки.

Упражнения v1 **детерминированные**: собираются из данных лексемы (`text`,
`translation`, `context`) и других слов словаря, модель не зовётся. Поле
`prompt_template` в схеме оставлено под будущие LLM-рецепты (`NULL`).

Мини-отработки ошибок (`GET/POST /api/drills*`, `docs/areas/errors.md`) — **отдельная
фича** со своим контрактом (`error_topics.drill_recipe_json`, `drill_attempts`), эта
задача её не меняет. Общее у них только правило мягкого сравнения ответа.

## Ключевые файлы

| Файл | Роль |
|---|---|
| `exercises/exercises.controller.ts` | `GET /api/exercises/daily`, `POST /api/exercises/attempt` (обе под `JwtAuthGuard`) |
| `exercises/exercises.service.ts` | Сид рецептов (`onModuleInit`), сборка дневного набора, проверка и запись попытки, идемпотентность по `attemptId` |
| `exercises/exercises.recipes.ts` | Контракт: набор примитивов (`EXERCISE_RENDERERS`), материалы, схема шага (`ExerciseRecipeStep`), форма задания для API (`ExerciseItem`), `parseRecipeSteps()`, `isStepCorrect()`, лимиты `EXERCISES_DAILY_MAX` = 10 и `EXERCISES_PER_LEXEME_MAX` = 2 |
| `exercises/exercises.build.ts` | Сборка задания — **чистые функции** от `(date, рецепт, лексема, пул лексем)`: `seededRandom()`, `exerciseItemId()`, `findWordInContext()`, `buildExerciseStep()`, `buildExerciseItem()`, `toPublicExerciseItem()`, `isItemAnswerCorrect()` |
| `exercises/recipes.seed.ts` | Сид рецептов v1 (`cloze_context`, `order_sentence`, `translate_choice`) — источник правды о рецептах |
| `exercises/entities/exercise-recipe.entity.ts` | Таблица `exercise_recipes` |
| `exercises/entities/exercise-attempt.entity.ts` | Таблица `exercise_attempts` (одна строка на задание попытки) |
| `exercises/dto/exercise.dto.ts` | `AttemptExerciseDto` (`attemptId` uuid, `startedAt?` ISO, `answers[]` 1..10), `ExerciseAnswerDto` (`itemId`, `answer?` ≤ `EXERCISE_ANSWER_MAX` = 300) |
| `migrations/1797300000000-AddExercises.ts` | Обе таблицы + индексы (диалект-агностик, сид в миграцию не входит) |

Колонки и индексы — `docs/areas/database-entities-exercises.md` §ExerciseRecipe /
§ExerciseAttempt; регистрация сущностей — `database/entities.ts`, модуля — `app.module.ts`.

## Примитивы и контракт шага

Набор примитивов отрисовки (`EXERCISE_RENDERERS`, фиксированный): `mask`, `choice`,
`typing`, `order`. Материал задания (`EXERCISE_MATERIALS`): `context_cloze`
(`lexemes.context` с пропуском), `context_sentence` (предложение целиком),
`translation_to_text` (перевод → английское слово). Эталон (`answer`) берётся из
`lexeme.text` или `context.sentence`, подсказка — только `lexeme.translation`
(подсказка самим словом выдала бы ответ).

Шаг в API — `{ renderer, prompt }`, где `prompt` — один из наборов полей:

| Renderer | `prompt` | Смысл |
|---|---|---|
| `mask` | `{ before, after, options, hint? }` | Пропуск в предложении, выбор варианта |
| `choice` | `{ question, options, hint? }` | Вопрос + варианты |
| `order` | `{ words, hint? }` | Слова предложения в перемешанном порядке |
| `typing` | `{ question, hint? }` | Ввод с клавиатуры (в v1 рецептов нет) |

**Правильного ответа (`answer` / `accept`) в `GET /daily` нет** — эталон остаётся на
сервере до `POST /attempt`, иначе упражнение превращается в переписывание.

## Рецепты v1 (сид)

| `key` | `renderer` | Материал | Условие применимости |
|---|---|---|---|
| `cloze_context` | `mask` | `context_cloze` | слово найдено в `lexemes.context`, набралось 4 варианта |
| `order_sentence` | `order` | `context_sentence` | слово в контексте, в предложении 4–12 слов |
| `translate_choice` | `choice` | `translation_to_text` | непустой `lexemes.translation`, набралось 4 варианта |

Дистракторы — другие английские слова словаря; если их не хватает, рецепт **пропускает
лексему** (заглушек вместо задания нет). В `context_cloze` эталон — **форма из
контекста** (`wielded`), словарная форма (`wield`) уходит в `accept`.

Сид (`ExercisesService.seed()`, `onModuleInit`) идемпотентен, `upsert` по `key`:
подпись/рендерер/шаги/`sort` — из сида; `prompt_template`, заданный руками в БД,
не затирается (`COALESCE`); `enabled` — «выключено» в БД сильнее сида (рецепт,
выключенный владельцем, после рестарта сам не включится); строки, которых в сиде
больше нет, **не удаляются** (на `recipe_key` ссылается история попыток). Ошибка
сида API не валит — пишется `warn`, набор просто окажется пустым. Битый или пустой
`steps_json` — рецепт пропускается с `warn`.

## Дневной набор: `GET /api/exercises/daily`

JWT. Ответ: `{ date, reason?: 'no_lexemes', items: [{ itemId, recipeKey, renderer,
lexemeId, prompt, steps }] }`.

- `date` — `todayDate()` (Москва, `SettingsService`), по ней же набор пересобирается в попытке.
- ≤ **10** заданий (`EXERCISES_DAILY_MAX`); подбор по текущей лексике (мягко удалённые
  отсекает TypeORM), пул — до 200 свежих лексем.
- Приоритет: слова, чьи карточки в `learning`/`review`/`relearning`, затем свежие `new`.
- Порядок рецептов — по `sort`, окно сдвигается на номер лексемы (`index + offset`),
  чтобы при трёх рецептах в набор попадали все три типа; одна лексема — **не больше
  двух** заданий (`EXERCISES_PER_LEXEME_MAX`). Рецепт, которому лексема не подошла,
  просто пропускается.
- Лексики нет → `{ date, reason: 'no_lexemes', items: [] }` (не 500).
- Детерминизм: сид `date|recipeKey|lexemeId|stepIndex` → `itemId` (uuid-подобный хэш)
  и перемешивание вариантов/слов. Повторный `GET /daily` в тот же день и при том же
  словаре даёт тот же набор.

Дневной набор **в БД не хранится** (выбранный вариант): он детерминированно
пересобирается при `POST /attempt`, поэтому `itemId` — ключ, а не ссылка.

## Попытка: `POST /api/exercises/attempt`

JWT. Тело: `{ attemptId (uuid), startedAt?, answers: [{ itemId, answer? }] }`.
Ответ: `{ results: [{ itemId, correct, expected }], correct, total, percent }`
(`percent` = `round(correct / total * 100)`, 0 при пустой попытке).

Порядок в `ExercisesService.attempt()`:

1. **Идемпотентность**: есть строки `exercise_attempts` с этим `attemptId` → отдаём
   записанный разбор (`replay()`), ничего не пишем. Гонка двух одинаковых запросов
   ловится по уникальному индексу `(attempt_id, item_id)` → тоже `replay()`.
2. **Эталон**: дневной набор пересобирается для сегодняшней даты и для даты из
   `startedAt` (упражнение могли начать до полуночи); `itemId` → задание.
3. **Мягкая проверка** (`isStepCorrect()`): правила `normalizeAnswer()` /
   `isAnswerCorrect()` из `errors/drill-recipe.ts` — регистр, лишние пробелы и
   финальная пунктуация не ошибка. Для `order` сравнивается **последовательность
   слов** (перестановка — ошибка).
4. **Запись**: одна строка на ответ (`attempt_id`, `item_id`, `recipe_key`,
   `lexeme_id`, `answer`, `correct`, `expected`, `created_at`). `expected` — эталон на
   момент ответа: повтор по `attemptId` обязан отдать тот же разбор, даже если слово
   удалили или наступил следующий день.

Отказы (400, русский текст): битый/пустой `attemptId` (не uuid), `answers` не массив
или пуст, `answer` длиннее 300, `itemId` не из набора дня («Задание не найдено в
наборе — обновите экран упражнений»), в попытке нет ни одного валидного задания.
Пустой `answer` — не 400, а неверный ответ. 401 — без JWT. Ошибка, не связанная с
попыткой, не глотается. В логи пишется только счёт (`заданий=N верных=M`), без
текстов владельца и ответов (D27).

## Экран `/exercises` (фронтенд, задача 07)

Пункт «Упражнения» в рейле активен (`/exercises`, `i-lucide-pen-line`, после «Карточек»,
до «Словаря»), описание раздела — в `utils/app-nav.ts` (его берут шапка и палитра).
`title` вкладки — «Упражнения · <бренд>», название и описание в контенте не дублируются
(скрытый `h1` — `pages_single_title`).

| Файл | Роль |
|---|---|
| `apps/frontend/app/pages/exercises/index.vue` | Экран: `useAsyncData('exercises-daily')` → `GET /api/exercises/daily`; состояние прохождения (`index`, `answers` по `itemId`, `draft`, `attemptId`, `startedAt`), разбор, итог, `defineShortcuts` (`1..4`, `Enter`, `Backspace`) |
| `components/exercises/ExerciseCard.vue` | Обвязка задания: метка примитива (`EXERCISE_RENDERER_LABELS`), подсказка-перевод, вопрос; тело (рендерер и кнопка) — слотом, годится и для прохождения, и для разбора |
| `components/exercises/ChoiceAnswer.vue` | `choice` (и `mask` с `options`): кнопки-варианты `outline` с номером клавиши (`aria-keyshortcuts`), выбранный — акцентная рамка + `aria-pressed`; без оценки до разбора |
| `components/exercises/MaskAnswer.vue` | `mask`: `before` + слот пропуска + `after`; есть `options` — выбор, нет — поле ввода |
| `components/exercises/TypingAnswer.vue` | `typing`: `UInput size="lg"` в `UFormField` с описанием, `maxlength` = `EXERCISE_ANSWER_MAX` |
| `components/exercises/OrderAnswer.vue` | `order`: слова-чипы вразброс, клик ставит слово в ответ, клик по поставленному возвращает; повторяющиеся слова разводятся по индексам |
| `components/exercises/ExerciseResult.vue` | Разбор задания: «Верно»/«Неверно» + эталон `expected` и ответ владельца (`break-words`) |
| `utils/exercises.ts` | Типы контракта (`ExerciseItem`, `ExerciseDailySet`, `ExerciseAttemptResult`, …), `isExerciseRenderer`, `exercisePromptOf`, `isExerciseAnswerReady`, `orderAnswerWords`, `exerciseVerdict`, `EXERCISE_LOW_SCORE_HINT`, `newAttemptId()` |

**Контраст выбранного варианта.** Выбранный вариант — контурная акцентная кнопка
(`variant="outline"`, `color="primary"`) с `text-primary` на панели: в покое 4.9:1,
а дефолтный ховер Nuxt UI (`hover:bg-primary/10`) опускал его до 4.2:1 в тёмной теме.
Поэтому у этой роли в `app.config.ts` ховер/нажатие — плотный тон
`hover:bg-primary-soft active:bg-primary-soft` (5.36:1 тёмная / 5.62:1 светлая),
а не полупрозрачная подложка (`DESIGN.md` §2, §8). Правка роли, не экрана —
то же действует на витрине `/design` и на всех кнопках `variant="outline"` с акцентом.

**Две фазы.** Сначала прохождение: задания по одному, «Задание N из M» + полоса
прогресса, рендерер по `renderer`; «Проверить» (`Enter`) запоминает ответ в `answers` и
ведёт дальше, на последнем — отправляет попытку. Затем разбор: по заданию за раз
«Верно»/«Неверно» + эталон (`expected`), «Дальше» (`Enter`), после последнего итог
`correct/total/percent` и «Ещё раз» (новый `GET /daily` и **новый** `attemptId`).

**Один `POST /api/exercises/attempt` на всё прохождение** (выбранный вариант): ручка
идемпотентна по `attemptId` и на повтор возвращает записанный разбор, игнорируя новые
ответы, — отправка «по одному ответу» тем же `attemptId` вернула бы разбор первого
задания. Один запрос даёт сразу все эталоны и не плодит строки в `exercise_attempts`
при повторе после обрыва связи. `attemptId` (uuid, `newAttemptId()`) генерируется один
раз на прохождение; `startedAt` — момент старта (сервер пересобирает набор и на эту дату).
Ошибка сети — `UAlert` «Ответы не отправились» + «Отправить ещё раз» тем же `attemptId`
с теми же ответами.

**Проверка только серверная**: эталона в `prompt`/`steps` нет, локального сравнения на
клиенте не существует. Неизвестный `renderer` (новая версия бэкенда) отфильтровывается
(`isExerciseRenderer`) — показать его нечем, а `POST` с чужим `itemId` сервер отклонил бы
400-м.

**Клавиатура** (`defineShortcuts`, `layoutIndependent`): `1..4` — выбор варианта
(как клик; фокус снимается, чтобы `Enter` стал «Проверить»), `Enter` — «Проверить» /
«Дальше» (на кнопке/ссылке повторяет её клик — `defineShortcuts` гасит нативную
активацию; в поле ввода шорткат выключен `usingInput` и `Enter` отправляет форму сам,
без двойной отправки), `Backspace` — вернуть последнее слово в `order`. В итоге шорткатов
нет: «Ещё раз» — осознанное действие. Готовность «Проверить» — `isExerciseAnswerReady`
(для `order` — расставлены **все** слова).

**Состояния**: первая загрузка — скелетон (`USkeleton`); `reason: 'no_lexemes'` или пустой
список — карточка «Пока нечего упражнять» + ссылка на `/dictionary` (не ошибка); ошибка
`GET /daily` — `UAlert` + «Повторить»; `percent` < 60 — нейтральная подсказка
(`EXERCISE_LOW_SCORE_HINT`), без «провала». В разборе `mask` показывается предложением
целиком с верным словом в пропуске. Витрина `/design` показывает карточку задания, все
четыре рендерера и оба состояния `ExerciseResult` (секция «Упражнения»).

## Тесты

`e2e/tests/exercises.spec.ts` (только API, 3 кейса): 401 без JWT; `/daily` собирает
задания по рецептам без правильных ответов, `attempt` проверяет мягко и идемпотентно
(включая `order`); `no_lexemes` на пустом словаре.

`e2e/tests/exercises-ui.spec.ts` (UI, `page.route`-моки `GET /daily` и `POST /attempt`):
прохождение набора из трёх примитивов (`choice` → «Верно», `typing` → «Неверно» +
эталон, `order` → «Верно»), итог `2/3` и ровно один `POST /attempt` с `attemptId` и всеми
ответами; пустое состояние (`no_lexemes`); клавиатура (`1..4`, `Enter`); 390 без
горизонтального скролла. Устройство и грабли — `docs/testing.md`.
