Упражнения на чанках (этап 7, D22) — **только бэкенд**: каркас data-driven упражнений
и три типа на примитивах, которые собираются «по рецепту» на текущей лексике владельца.
Фронтенд-экран — задача `07_exercises_screen_ui.md`.

---

## Контекст (анализ кода, 2026-12-14)

- **D22 (`docs/tutor/10-decisions.md`)**: тип упражнения = **запись-рецепт**, а не код:
  JSON-схема шагов + (опционально) prompt-шаблон + ключ рендерера из небольшого набора
  примитивов. Новая методика = новый рецепт на существующем рендерере → правка данных,
  без нового кода.
- **Уже есть узкий прообраз**: мини-отработки ошибок `apps/backend/src/errors/drill-recipe.ts`
  + `drills.service.ts` (`GET /api/drills`, `POST /api/drills/attempt`, `GET /api/drills/today`) —
  одно задание «исправь предложение», рецепт лежит в `error_topics.drill_recipe_json`,
  мягкая проверка `normalizeAnswer()` / `isAnswerCorrect()` (регистр, пробелы, финальная
  пунктуация не считаются ошибкой). **Их не ломаем**: это отдельная фича (ошибки → отработка
  на `/progress`), у неё свой контракт и свои e2e (`progress-drills`).
- **Лексика**: `lexemes` (`text`, `translation`, `context` — реальное предложение, где
  встретилось слово/фраза, `deleted_at` для мягкого удаления); карточки — `cards` (FSRS,
  `state`: `new`/`learning`/`review`), по две на лексему (`word_tr`/`tr_word`).
- **Шлюз LLM** — `LlmService.json<T>()`; в v1 упражнения **детерминированные, без модели**:
  всё собирается из данных лексемы (контекст-предложение, перевод) и других слов словаря.
  Поле под prompt-шаблон рецепта оставляем в схеме, но в этой задаче модель не зовём.
- **Фронт**: в рейле уже стоит заглушка `{ label: 'Упражнения', icon: 'i-lucide-pen-line', soon: true }`
  (`apps/frontend/app/utils/app-nav.ts`) — включит задача 07.
- **Словарь/карточки**: `docker/env`-независимо; миграции нумеруются timestamp
  (`1797300000000-AddExercises.ts` — следующий свободный).
- На витрине `/design` и в `DESIGN.md` новых компонентов пока не требуется — экран в 07.

## Acceptance criteria

- **Рецепты — данные, а не код.** Таблица `exercise_recipes` + миграция `AddExercises`:
  `key` (уникальный slug), `title_ru`, `renderer` (ключ примитива), `steps_json` (схема шагов),
  `prompt_template` (nullable, резерв под LLM-рецепты), `enabled` (bool), `sort`, `created_at`,
  `updated_at`. Сид-файл `apps/backend/src/exercises/recipes.seed.ts` синхронизируется в БД
  при старте (upsert по `key`, выключенные рецепты не удаляются). Добавление типа = строка
  в сиде + существующий рендерер, **без правки сервиса/контроллера**.
- **Набор примитивов (renderer) — фиксированный, описан контрактом шага**: `mask` (пропуск
  в предложении), `choice` (выбор из 4 вариантов), `typing` (ввод с мягкой проверкой),
  `order` (перестановка слов). Контракт шага: `{ renderer, prompt: { before, after } |
  { question, options } | { words }, answer?, accept? }`; в API заданий **правильный ответ
  не отдаётся**.
- **Три рецепта в сиде (v1, все детерминированные):**
  1. `cloze_context` — реальное предложение из `lexemes.context` с пропуском целевого слова
     (`before`/`after`), выбор из 4 вариантов (правильное слово + 3 других английских слова из
     словаря), подсказка — перевод лексемы; если `context` пуст или слово в нём не найдено —
     рецепт пропускает лексему;
  2. `order_sentence` — перемешанные слова предложения `lexemes.context` (только если в
     предложении 4–12 слов и целевое слово входит в него);
  3. `translate_choice` — перевод лексемы RU→EN выбором из 4 английских вариантов
     (дистракторы — другие лексемы словаря); только для лексем с непустым `translation`.
- **Ежедневный набор:** `GET /api/exercises/daily` (JWT) →
  `{ date, reason?: 'no_lexemes', items: [{ itemId (uuid), recipeKey, renderer, lexemeId,
  prompt, steps }] }`. ≤ **10** заданий; подбор — по текущей лексике (не удалённые,
  приоритет карточкам в `learning`/`review`, затем свежие `new`); одна лексема — не больше
  двух заданий в наборе; если лексики мало, заданий меньше; лексики нет — `items: []` и
  `reason: 'no_lexemes'` (не 500).
- **Проверка попытки:** `POST /api/exercises/attempt` (JWT)
  `{ attemptId (uuid), startedAt, answers: [{ itemId, answer }] }` →
  `{ results: [{ itemId, correct, expected }], correct, total, percent }`; проверка мягкая —
  как `normalizeAnswer()`/`isAnswerCorrect()` из `errors/drill-recipe.ts` (регистр, лишние
  пробелы, финальная пунктуация не ошибка; для `order` сравнивается последовательность слов);
  идемпотентность по `attemptId` (повтор возвращает прежний результат и не плодит записи);
  ответы и итог пишутся в `exercise_attempts` (одна строка на ответ: `attempt_id`,
  `item_id`, `recipe_key`, `lexeme_id`, `answer`, `correct`, `created_at`, уникальный
  индекс `(attempt_id, item_id)`).
- **Валидация:** 401 без JWT; 400 на пустой/битый `attemptId`, `answers` не массив,
  неизвестный `itemId` в ответе → 400 с русским сообщением (либо `correct: false` —
  выбрать одно и закрепить в e2e); неизвестный рецепт/выключенный рецепт в `/daily` не попадает.
- **Старые ручки не трогаем:** `GET/POST /api/drills*` работают как раньше (e2e
  `progress-drills` зелёный); `error_events`/`error_topics` эта задача не меняет.
- **e2e** (пишет `e2e-writer`): `e2e/tests/exercises.spec.ts` — 401; `/daily` собирает
  задания по рецептам на своих лексемах (создать 3–4 слова/фразы с `context` и `translation`,
  проверить: `renderer` из набора, в `prompt` нет правильного ответа, лексемы — свои,
  ≤10 заданий, `no_lexemes` на пустом словаре); `attempt` — все верные → `percent: 100`,
  ошибка → `correct: false` + `expected`, мягкая проверка (регистр/пробел/точка), повтор
  того же `attemptId` идемпотентен; `order` принимает правильный порядок слов.
- `npx tsc --noEmit` в `apps/backend`; миграция накатывается на копии прод-базы.

## Подсказки по реализации

- Новый модуль `apps/backend/src/exercises/`: `exercises.module.ts`, `exercises.controller.ts`,
  `exercises.service.ts`, `exercises.recipes.ts` (типы рецепта/шага), `recipes.seed.ts`,
  `entities/exercise-recipe.entity.ts`, `entities/exercise-attempt.entity.ts`,
  `dto/*.dto.ts`; миграция `apps/backend/src/migrations/1797300000000-AddExercises.ts`;
  регистрация сущностей в `database/entities.ts`, модуля — в `app.module.ts`.
- Генерацию задания делайте **чистыми функциями** от `(рецепт, лексема, пул лексем)` —
  их же проверит e2e через API; `itemId` — uuid, сам item в БД не храним (набор на день
  детерминирован по `date` + id лексем, либо строится заново — тогда в попытке сверяйте
  ответ по `steps`/`answer` из запроса? **Не** принимайте ответ без эталона: проще хранить
  дневной набор в памяти/БД или пересобирать детерминированно по `date`+`lexemeId` —
  выберите вариант и обоснуйте в сводке).
- Мягкое сравнение: переиспользуйте `normalizeAnswer`/`isAnswerCorrect` (импорт из
  `errors/drill-recipe.ts` или вынести в `common/`), не копируйте правила.
- Дистракторы: случайные, но стабильные в рамках дня (сид по `date`+`lexemeId`), чтобы
  повторный `GET /daily` в тот же день давал тот же набор.
- Русские тексты, логи без текстов владельца; никаких `console.log` с ответами.

## Проверка

- `npx tsc --noEmit` в `apps/backend`; `npm run migration:run` на копии прод-базы.
- Ручной сценарий на стенде (curl, `NO_PROXY='localhost,127.0.0.1,::1'`, креды из `e2e/.env`):
  создать 3–4 лексемы с `context`/`translation` → `GET /api/exercises/daily` → прогнать
  `POST /api/exercises/attempt` (верный/неверный ответ, повтор `attemptId`).
- `npm run test:e2e -- e2e/tests/exercises.spec.ts e2e/tests/progress-drills.spec.ts`.
- Обновить `docs/areas/` (новый `docs/areas/exercises.md`, ссылки в `backend-api-structure.md`,
  `backend-modules.md`, `database-entities*.md`) — делает `docs-maintainer`.

---

## Реализация (batch, 2026-12-14)

- **Что сделано**: модуль `apps/backend/src/exercises/` — сущности `exercise_recipes`/`exercise_attempts`, миграция `1797300000000-AddExercises`, сид трёх рецептов (`cloze_context`/`mask`, `order_sentence`/`order`, `translate_choice`/`choice`) с upsert по `key`; `GET /api/exercises/daily` (≤10 заданий, ≤2 на лексему, приоритет `learning`/`review`, `no_lexemes`, детерминированно по `date`+`lexemeId`, `itemId` — стабильный uuid-хэш, правильный ответ в API не отдаётся); `POST /api/exercises/attempt` (201) с мягкой проверкой через `normalizeAnswer`/`isAnswerCorrect`, идемпотентностью по `attemptId`, эталон пишется в `exercise_attempts.expected`; JWT-гард, 400 с русскими сообщениями на битый `attemptId`/`answers`/неизвестный `itemId`. `/api/drills*` не тронут.
- **Файлы**: `apps/backend/src/exercises/**` (controller, module, service, build, recipes, recipes.seed, entities, dto), `apps/backend/src/migrations/1797300000000-AddExercises.ts`, `apps/backend/src/database/entities.ts`, `apps/backend/src/app.module.ts`, `e2e/tests/exercises.spec.ts`, `docs/areas/exercises.md`, `docs/areas/database-entities-exercises.md`, `docs/areas/backend-api-structure.md`, `docs/areas/backend-modules.md`, `docs/areas/database-entities*.md`, `docs/areas/database-structure.md`, `docs/testing.md`, `docs/context-index.md`, `docs/tutor/10-decisions.md`, `docs/tutor/90-state.md`.
- **E2E**: `e2e/tests/exercises.spec.ts` — 3 теста зелено (API-стиль); регресс `e2e/tests/progress-drills.spec.ts` — 6 зелено.
- **Docs**: обновлены (см. файлы выше).
- **Коммит**: `86b9d08`.
- **Проверка**: `npx tsc --noEmit` в `apps/backend` OK; миграция накатана на временной sqlite; e2e 9/9 зелено.
