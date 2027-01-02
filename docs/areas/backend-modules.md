# Backend modules — структура модулей

Из чего состоит каждый Nest-модуль: сервисы, DTO, сущности, миграции.
Эндпоинты, guard'ы, seeding и env — **`backend-api-structure.md`**;
семантика домена — `docs/areas/<area>.md` (например, ошибки — `errors.md`).

**Оглавление** (модули: `grep -n '^### ' файл` → `sed -n 'A,Bp' файл`):

- Структура модулей
  - AuthModule
  - UsersModule
  - FilesModule
  - BooksModule
  - LexemesModule
  - CardsModule
  - SettingsModule
  - ProfileModule / ChatModule
  - ErrorsModule
  - EssaysModule
  - ExercisesModule
  - TextbookModule
  - ScenarioExercisesModule
  - ThemeProfilesModule
  - PlannerModule
  - AppOpensModule

## Структура модулей

### AuthModule

- `auth.service.ts` — `validateLogin()`, `validateJwtPayload()`, `changePassword()`
- `auth.controller.ts` — `/login`, `/me`, `/password`
- `jwt.strategy.ts` — Passport JWT strategy (reads `sub` from token)
- `jwt-auth.guard.ts` — Guard for protected routes, respects `@Public()`
- `public.decorator.ts` — `@Public()` decorator to skip auth guard

### UsersModule

- `users.service.ts` — `findAll()`, `findOne()`, `create()`, `update()`, `remove()`, `count()`, `changePassword()`
- `users.controller.ts` — CRUD endpoints + `GET /users/count` (public)
- `entities/user.entity.ts` — User table (login, passwordHash, role, createdAt, updatedAt)

### FilesModule

- `file.service.ts` — `uploadFileWithRandomName()`, `uploadFile()`, `getFileStream()`, `deleteFile()`, `getSignedDownloadUrl()` (presigned GET), `getPresignedUploadUrl()` (presigned PUT без объекта-маркера), `updateFileMeta()`, `getFileSize()`, `getFileInfo()`, `listFiles()`
- `files.controller.ts` — все эндпоинты `/api/files/*` (JWT); лимиты загрузки: тело до `MAX_UPLOAD_BYTES` (100 МБ), а для `image/*` — только png/jpeg/webp (`ALLOWED_IMAGE_TYPES`) и не больше `MAX_IMAGE_BYTES` (2 МБ → `413`, чужой тип → `400` с русским текстом)
- `entities/file.entity.ts` — таблица `file` (fileKey unique, originalName, size, contentType, inStorage, userId, createdAt, updatedAt)
- `s3.config.ts` — `loadS3ConfigFromEnv()` (читает `S3_*` env, `useFactory` в модуле), `isS3Configured()` — выбор режима
- `local-storage.ts` — локальный резерв: `uploadsDir()` (по умолчанию `apps/backend/data/uploads`), `saveLocalFile()`, `createLocalReadStream()`, `localFileSize()`, `removeLocalFile()`; используется, когда S3 не настроен (dev/e2e), presigned-ручки тогда → `501`
- `file.utils.ts` — `buildContentDisposition()` (RFC 5987 кодирование имён)
- `dto/` — `ListFilesQueryDto`, `PresignedUploadRequestDto`, `PresignedDownloadQueryDto`, `UpdateFileMetaRequestDto`
- AWS SDK v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`), без sharp/ресайза

### BooksModule

- `books.service.ts` — `importBook()`, `list()`, `getDetail()`, `getChapter()`, `getProgress()`, `saveProgress()`, `remove()` (мягкое удаление); `MAX_BOOK_BYTES` = 25 МБ
- `books.controller.ts` — все эндпоинты `/api/books/*` (JWT)
- `books.storage.ts` — `booksDir()`, `saveBookFile()`, `removeBookFile()`; файл книги `<id>.<ext>`
- `parsing/` — `epub.parser.ts` (container → OPF → spine), `fb2.parser.ts` (sections, кодировки), `html.util.ts` (санитайз до белого списка тегов), `types.ts` (`BookParseError` с `code`)
- `entities/` — `books`, `book_chapters`, `reading_progress`, `reading_events` (журнал дочитанных глав: `saveProgress` пишет строку при переходе `chapterIndex` вперёд; скролл/повтор/возврат — не события; ошибка журнала не ломает прогресс)
- Миграции: `migrations/1796283536439-AddBooks.ts`, `migrations/1797500000000-AddReadingEvents.ts` (`reading_events`, этап 9)
- Зависимости: `fflate`, `fast-xml-parser`, `sanitize-html`, `iconv-lite`

### LexemesModule

- `lexemes.service.ts` — `create()` (книжное слово / ручное, идемпотентно: 201/200, «оживление» мягко удалённой строки, гонка отдаёт первую запись), `list()` (один `LEFT JOIN cards` + `GROUP BY`: прогресс, статус, `min(due_at)`; поиск `LIKE ... ESCAPE` по `text`/`translation`, фильтры `status`/`source`, сортировка `created|alpha|due`; `counts` — отдельный агрегат по всему словарю), `getItem()`, `update()` (перевод и контекст, `text` неизменяем), `remove()` (мягкое удаление слова **и** его карточек через `CardsService.removeForLexeme`)
- `lexeme-candidates.service.ts` — `LexemeCandidatesService` — **общее** извлечение лексики из текста: `extract({ source: 'session' \| 'essay', text, sentences, label })`, мягкая Zod-схема ответа (`items`/`words`/`candidates`), пост-обработка (пределы, дубли, контекст — только реальное предложение источника), отметки `exists`/`deleted` по ручным словам (`withDeleted`), `dialogueSentences()`; экспортируется модулем — его читают `ChatModule` (`ChatLexemeExtractionService`) и `EssaysModule`
- `lexemes.controller.ts` — `GET/POST/PATCH/DELETE /api/lexemes` (JWT); **201** — создали, **200** — уже было (`existing: true` в теле)
- `dto/` — `CreateLexemeDto` (общий, книжный `text` ≤ 255; пределы ручного ввода — в сервисе: `text` ≤ 120, `translation` ≤ 400 обязателен, `context` ≤ 400), `UpdateLexemeDto` (`translation`/`context`, `text` запрещён), `ListLexemesQueryDto` (`query`, `status`, `source`, `sort`, `limit`, `offset`)
- `entities/lexeme.entity.ts` — таблица `lexemes` (+ `UQ_lexemes_source`; `source_book_id` nullable — ручные слова)
- `BookEntity` инжектится только для проверки источника (404 `book_not_found`); `CardsService` — создание/удаление карточек
- Миграции: `migrations/1796290802339-AddLexemes.ts` (таблица), `migrations/1796400000000-AddLexemeManualSource.ts` (nullable `source_book_id` + частичный уникальный индекс по `LOWER(text)` для ручных слов)
- Даты `due` в списке и очереди сравниваются через `database/datetime.ts` (`toSqlDateTime`, с миллисекундами) — другого форматирования времени в модулях словаря/карточек нет
- Порог «освоенного» слова (`MATURE_INTERVAL_DAYS` = 21 день) — константа сервиса

### CardsModule

- `cards.service.ts` — `ensureForLexeme()` (идемпотентное создание двух карточек, зовётся из `LexemesService`), `backfill()` (`OnModuleInit`, пачками по 200), `queue()` (due + новые в пределах лимита, максимум 50), `snapshot()` (D23: компактный снимок для офлайна из `queue()` — без `srsJson`/`state`/`options`), `createReview()` (FSRS в транзакции, `elapsedDays`, два механизма идемпотентности: `clientEventId` и окно 5 с, `llm_rating`, лимит продукции → `429`), `applyBatch()` (офлайн-пачка ≤50 событий — последовательно в одной транзакции, `applied`/`skipped`), общий `writeReview()`/`duplicateResult()`, `gradeProduction()` / `gradeAnswer()` (D26: оценка смысла через `LlmService.json`, заготовка в памяти на 2 ч / ≤200 записей), `counters()` (один SQL-агрегат, включая `productionToday`), `productionRemaining()`, дистракторы для режима выбора
- `cards.controller.ts` — `GET /api/cards/queue`, `GET /api/cards/snapshot`, `POST /api/reviews`, `POST /api/reviews/batch`, `POST /api/reviews/production` (JWT); оценка живёт здесь же — она относится к карточке
- `production.prompt.ts` — весь контракт продукции (D26): промпт «смысл важнее формы» (синоним → `good`/`easy`, опечатка → не `again`), `productionResponseSchema` (Zod, мягкая по форме: все поля необязательные, числа принимаются строкой), `postProcessProduction()` (неизвестный `fsrs_rating` → `again`, `closeness` 0..1, `feedback` ≤300, ≤3 ошибки, `topic` только из справочника, `excerpt` вырезается из ответа владельца, `correction` ≤200, дубли схлопнуты), `productionGradeView()`, `PRODUCTION_MAX_TOKENS` = 400
- `srs.ts` — обёртка над `ts-fsrs@6.0.1`: `DefaultScheduler` (`desiredRetention: 0.9`, `enableFuzz: false`), сериализация состояния в `srs_json`/обратно (даты — `Date`), `rating` → `Rating`, интервалы для кнопок через `preview()`
- `dto/create-review.dto.ts` — `cardId`, `rating`, `mode?` (`self`/`choice`/`production`), `answer?` (≤2000), `llmRating?` (предложение модели при переоценке), `clientEventId?` (uuid — ключ идемпотентности офлайн-события)
- `dto/review-batch.dto.ts` — пачка офлайн-оценок (D23): `ReviewBatchEventDto` (`clientEventId` uuid, `cardId`, `rating`, `mode?` только `self`/`choice`, `answeredAt?` ISO), `REVIEW_BATCH_LIMIT` = 50, `parseReviewBatch()` (массив или `{ events }`, свой разбор вместо глобального `ValidationPipe`)
- `dto/grade-production.dto.ts` — `cardId`, `answer` (тримится, 1..2000; пустой или из пробелов — `400`)
- `entities/card.entity.ts` / `entities/review.entity.ts` — таблицы `cards` / `reviews`
- `LexemeEntity` инжектится только на чтение (очередь, бэкфилл, промпт продукции) — обратной зависимости от `LexemesModule` нет
- Импорты модуля: `SettingsModule` (лимиты дня), `LlmModule` (грейдер смысла), `ErrorsModule` (`DistillService.recordErrors` — ошибки продукции сразу в журнал, `ErrorTopicsService` — справочник тем для промпта)
- Миграции: `migrations/1796300000000-AddCards.ts` (`cards`, `reviews`, `settings`), `migrations/1797000000000-AddReviewLlmRating.ts` (`reviews.llm_rating` + индекс `(mode, reviewed_at)`), `migrations/1797100000000-AddReviewClientEventId.ts` (`reviews.client_event_id` + уникальный индекс, D23)
- Зависимость: `ts-fsrs@6.0.1` (объявляет Node ≥ 24; в Docker/dev Node 22 — работает с предупреждением, см. `docs/areas/cards.md`)

### SettingsModule

- `settings.service.ts` — `get()`/`getCards()`/`getChat()`/`getDrills()`/`getPlanner()`/`savePlanner()` (дефолты поверх сохранённого, битое значение → дефолт), `update()` (частично, только известные ключи; границы 1..200), `markDrillDone()` (пишет `drills.last[topic] = YYYY-MM-DD`, зовётся только сервером), `todayDate()` (часовой пояс экранов)
- `settings.controller.ts` — `/api/settings` (JWT)
- `dto/update-settings.dto.ts` — `{ cards?: { newPerDay?: number, productionPerDay?: number }, chat?: { coaching?: boolean } }`; `drills` намеренно нет — клиент отметки не правит
- `entities/setting.entity.ts` — таблица `settings` (`key` unique, `value_json`)
- Секция `planner` — цель «Плана» (`{ dailyIntensity, mix, plan }`, границы `PLANNER_DAILY_INTENSITY_MIN/MAX` = 0..500, `PLANNER_MIX_TOTAL` = 100) и подсекция `plan` (анкета «зачем вы учите язык» + последнее предложение модели; `readPlan()` санитизирует каждое поле — битое → `kind: null`/нулевые `skills`/`proposed: null`, старый `focus` игнорируется); её читает и пишет `PlannerModule` (`savePlanner()`), из `PATCH /api/settings` она намеренно исключена (свои проверки — сумма микса, срок в будущем)
- Сервис экспортируется: его читают `CardsModule` (дневной лимит), `ChatModule` (тумблер `chat.coaching` и анкета цели для промпта), `ErrorsModule` (отметка `drills.last`) и `PlannerModule` (цель, микс и анкета «Плана»)

### ProfileModule / ChatModule

- `profile/` — `GET/PATCH /api/profile`: `get()` создаёт строку `id = 1`, если её нет; `update()` частичный и **без `level`** (поле только для чтения, D29: присланное тихо отбрасывается `whitelist`). История уровней и `level_signals_json` пополняются `LevelService` (`errors/level.service.ts`). Пределы — `dto/update-profile.dto.ts`, таблица — `entities/learner-profile.entity.ts`
- `chat/` — `chat.service.ts` (создание/список/детали/переименование/мягкое удаление + `streamReply()`: читает `settings.chat.coaching`, при включённом разборе тянет `ProgressService.focus()` и передаёт в промпт, всегда читает `settings.getPlanner()` → `plan` в `PromptOptions` (одна строка о цели при заполненной анкете), пишет `debug`-лог состава промпта без текстов; после ответа ассистента — `void distill.enqueue({ source: 'chat', sourceId: userMessage.id, ... })`), `prompt.service.ts` (`HISTORY_WINDOW` = 20; блок «Темы в фокусе» ≤2 + правила мягкой коррекции, только при `coaching`; одна строка «Цель ученика: …» через `planGoalLine()`, при `kind: null` строки нет), `sse.ts` (заголовки и запись событий), `chat.controller.ts` (`POST :id/messages` — `@Res()`), `dto/session.dto.ts` (`MESSAGE_MAX` = 8000, `SESSION_TITLE_MAX` = 200, `retry?`)
- Миграция: `migrations/1796500000000-AddChatSessionsProfile.ts` (`learner_profile`, `sessions`, `session_messages`)

### ErrorsModule

- `distill.service.ts` — `enqueue()`/`enqueueEssay()`/`reenqueueEssay()` (идемпотентно по `(source, sourceId)`; повтор сочинения снимает прежнюю задачу), `recordErrors()` (запись событий **сразу**, без очереди — так продукция D26 кладёт ошибки в журнал до фонового разбора), воркер `setInterval` (15 с, первый проход ~2.5 с, батч 5), `postProcessDistillation()` (неизвестная тема/пустой excerpt отброшены, дубли схлопнуты, ≤5 событий, обрезка 200), `applyEssayOutcome()` (статус и `feedback` сочинения), ретраи 1→3 → `failed`, `requeueFailed()` на старте (не воскрешает задачи удалённых сочинений), `resetFailedEssays()`; в логах нет текстов владельца
- `error-topics.service.ts` — идемпотентный сид 12 тем с рецептами отработок (`ON CONFLICT(code) DO UPDATE`, `drill_recipe_json` не затирается), `active()`/`weights()`/`labels()`
- `progress.service.ts` — SQL-агрегаты (тема × день) + затухание в JS (`0.5^(age/30)`), нормировка по `distill_jobs.word_count`, тренд 7 vs 7, недели (8 точек), спарклайн, статусы тем (`buildTopics`), снапшоты только дописываются, `closedTopics()` — правило «закрыто» (последняя попытка без ошибок и ни одного события после неё)
- `level.service.ts` — `signalFromErrorRate()`, `combineLevelSignals()`, гистерезис 3 подряд, `stepLevel()` по `CEFR_LADDER`, `skillScores()` 0..100
- `drill-recipe.ts` — `DRILL_TASKS_MAX` = 5, `DRILL_SUCCESS_RATE` = 0.8, `parseDrillRecipe()`, `normalizeAnswer()`/`isAnswerCorrect()` (регистр, пробелы, финальная пунктуация + `accept[]`), `shuffle()`
- `drills.service.ts` — `tasks()` (пул 40 событий → дубли схлопнуты → перемешать → 5, добор шаблонами из `drill_recipe_json`), `attempt()` (идемпотентность по `(topic, startedAt)`, проверка, события `source='drill'`, `closed`, `settings.markDrillDone`), `today()`; в логах — только `topic`/числа
- `progress.controller.ts` — `/api/progress*` (JWT); `POST /api/progress/essay` — легаси: отвечает `202` без `await` модели, но создаёт строку в `essays` (новый экран — `EssaysModule`/`docs/areas/essays.md`)
- `drills.controller.ts` — `/api/drills*` (JWT), `GET` намеренно без `correction` в ответе
- `dto/progress.dto.ts` — `ListErrorsQueryDto` (topic/`sinceDays`/limit/offset), `CreateEssayDistillDto` (`text` ≤8000)
- `dto/drill.dto.ts` — `DrillTasksQueryDto`, `AttemptDrillDto` (`answers[]` по `eventId` **или** `templateIndex`, `answer` ≤ 300)
- Миграции: `migrations/1796600000000-AddErrorTracking.ts` (4 таблицы + `learner_profile.level_signals_json`), `migrations/1796700000000-AddDrillAttempts.ts` (`drill_attempts` + уникальный ключ `(topic_code, started_at)`)

### EssaysModule

- `essays.service.ts` — `topic()` (профиль + `ProgressService.focus()` + последние 5 тем → `LlmService.json`, схема Zod, один повтор на дефолтной модели при `llm_model_unavailable`), `list()` (два агрегата на страницу), `create()`/`update()` (текст считается в `wordCount`, правка только `draft`), `submit()` (порог 30 слов, идемпотентность `pending`, `409` на `reviewed`, `force`), `detail()` (статус из задачи, ошибки с подписями тем, `failure`, `canRetry`), `remove()` (физическое удаление со задачей и событиями), `lexemeCandidates()` (общий `LexemeCandidatesService`, `source: 'essay'`)
- `essays.controller.ts` — `POST /api/essays/topic`, `GET/POST /api/essays`, `GET/PATCH/DELETE /api/essays/:id`, `POST /api/essays/:id/submit`, `POST /api/essays/:id/lexeme-candidates` (JWT на контроллере)
- `prompts/topic.prompt.ts` — сообщения темы (строгий JSON: `topic`/`hint`/`target_words`), `TOPIC_MAX_TOKENS` = 500, `TOPIC_TEMPERATURE` = 0.8, `trimHint()`, `normalizeTargetWords()`
- `essay.limits.ts` — пределы в одном месте (`ESSAY_TEXT_MAX` = 8000 = `DISTILL_TEXT_MAX`, `ESSAY_TOPIC_MAX` 200, `ESSAY_HINT_MAX` 400, `ESSAY_MIN_WORDS` 30, 80–150 для `targetWords`, `ESSAY_RECENT_TOPICS` 5)
- `dto/essay.dto.ts` — `CreateEssayDto`, `UpdateEssayDto`, `SubmitEssayDto` (`force`), `ListEssaysQueryDto` (limit 1..100, дефолт 30)
- `entities/essay.entity.ts` — таблица `essays`; миграция `migrations/1797200000000-AddEssays.ts` (таблица + перенос легаси-сочинений из `distill_jobs` с сохранением `id = source_id`)
- Импорты: `ErrorsModule` (очередь, фокус, подписи тем), `LexemesModule` (кандидаты), `LlmModule`/`ProfileModule`/`SettingsModule` (модель — `settings.llm.brain`); обратной зависимости нет (статус пишет `DistillService` напрямую в таблицу)
- Детали — `docs/areas/essays.md`

### ExercisesModule

Каркас упражнений на чанках (D22, этап 7); детали и контракт — `docs/areas/exercises.md`.

- `exercises.service.ts` — `seed()` (идемпотентный `upsert` рецептов по `key` из `recipes.seed.ts`, зовётся из `onModuleInit`; ошибка сида API не валит; `prompt_template` из БД не затирается, `enabled` в БД сильнее сида, лишние строки не удаляются), `daily()` (до 10 заданий: приоритет карточкам `learning`/`review`/`relearning`, затем свежие `new`; одна лексема — ≤2 задания; пустой словарь → `reason: 'no_lexemes'`), `attempt()` (сначала `replay()` по `attemptId`, затем пересборка набора за сегодня/дату из `startedAt` → эталон по `itemId`, мягкая проверка, построчная запись; гонка ловится по уникальному индексу)
- `exercises.controller.ts` — `GET /api/exercises/daily`, `POST /api/exercises/attempt` (оба под `JwtAuthGuard` на контроллере)
- `exercises.recipes.ts` — контракт: `EXERCISE_RENDERERS` (`mask`/`choice`/`typing`/`order`), `EXERCISE_MATERIALS` (`context_cloze`/`context_sentence`/`translation_to_text`), `ExerciseRecipeStep`, `ExerciseItem`/`ExerciseItemPrompt`/`ExerciseStepView`, `parseRecipeSteps()` (мусор в `steps_json` отбрасывает шаг, а не валит API), `isStepCorrect()` (для `order` — последовательность слов, остальное через `isAnswerCorrect()`), `EXERCISES_DAILY_MAX` = 10, `EXERCISES_PER_LEXEME_MAX` = 2
- `exercises.build.ts` — чистые функции сборки: `seededRandom()`, `exerciseItemId()` (uuid-подобный хэш от `date|recipeKey|lexemeId|stepIndex`), `findWordInContext()`, `buildExerciseStep()`, `buildExerciseItem()` (`null` — рецепт пропускает лексему), `toPublicExerciseItem()` (срезает `expected`/`accept`), `isItemAnswerCorrect()`; `DEFAULT_OPTION_COUNT` = 4, `DEFAULT_CONTEXT_WORDS_MIN/MAX` = 4/12
- `recipes.seed.ts` — 3 рецепта v1: `cloze_context` (`mask`), `order_sentence` (`order`), `translate_choice` (`choice`); `promptTemplate` в v1 `null`
- `entities/exercise-recipe.entity.ts` — таблица `exercise_recipes` (`key` unique, `renderer`, `steps_json`, `prompt_template`, `enabled`, `sort`)
- `entities/exercise-attempt.entity.ts` — таблица `exercise_attempts` (одна строка на задание попытки; `UQ_exercise_attempts_attempt_item` по `(attempt_id, item_id)` — идемпотентность; `expected` — эталон на момент ответа)
- `dto/exercise.dto.ts` — `AttemptExerciseDto` (`attemptId` uuid, `startedAt?` ISO, `answers[]` 1..10), `ExerciseAnswerDto` (`itemId`, `answer?` ≤ `EXERCISE_ANSWER_MAX` = 300)
- Миграция: `migrations/1797300000000-AddExercises.ts` (обе таблицы + индексы, сид в неё не входит)
- Импорты: только `LexemeEntity` и `CardEntity` (на чтение); `LlmModule` не нужен — v1 детерминированный. Обратных зависимостей нет, модуль самодостаточный

### TextbookModule

Учебниковые упражнения (D32, этап 10.2); семантика и контракт — `docs/areas/textbook-exercises.md`.

- `textbook.service.ts` — `parse()` (модель `settings.llm.brain`, `purpose: 'textbook_parse'`, один повтор на `fallbackModel('brain', …)`; черновик не сохраняется; ошибки шлюза → `502`/`429`/`503` с русским текстом), `list()` (≤ 100 свежих + один SQL-агрегат попыток: `attemptsCount`/`bestPercent`/`lastAttemptAt`), `view()` (`GET /:id` — без `answers`/`alternatives`), `manage()` (`GET /:id/manage` — с эталонами), `create()`/`update()`/`remove()` (строгая валидация `bank`/`items`, `id` → `i1..iN`; `remove()` физически уносит попытки), `attempt()` (проверка всех пунктов на сервере, нормализация `trim`/lower/`ё→е`/пробелы/`’→'`, эталон + `alternatives`, идемпотентность по `attemptId`, гонка ловится уникальным индексом)
- `textbook.controller.ts` — `POST /api/textbook-exercises/parse` (200), `GET/POST /api/textbook-exercises` (201), `GET /:id`, `GET /:id/manage`, `PATCH /:id`, `DELETE /:id`, `POST /:id/attempt` (201); `JwtAuthGuard` на контроллере
- `textbook.contract.ts` — контракт (`TextbookItem { id, segments, answers, alternatives? }`, `segments.length = answers.length + 1`), лимиты (`TEXTBOOK_TEXT_MAX` 20 000, `TEXTBOOK_ITEMS_MAX` 60, `TEXTBOOK_BLANKS_PER_ITEM_MAX` 6, `TEXTBOOK_BANK_MAX` 40, `TEXTBOOK_ANSWER_MAX` 200, `TEXTBOOK_SEGMENT_MAX` 2000, `TEXTBOOK_LIST_LIMIT` 100), `parseStrictBank`/`parseStrictItems`, мягкая `normalizeParsedDraft`, `readStoredItems`/`readStoredBank`/`readStoredAttemptItems`, `normalizeTextbookAnswer`, `isTextbookBlankCorrect`, `textbookKind`
- `textbook.prompt.ts` — `buildTextbookParseMessages()`, `textbookParseSchema` (Zod, мягкая по полям), `TEXTBOOK_PARSE_TEMPERATURE` = 0.2, `TEXTBOOK_PARSE_MAX_TOKENS` = 4000
- `dto/textbook.dto.ts` — `ParseTextbookDto`, `CreateTextbookExerciseDto`, `UpdateTextbookExerciseDto`, `AttemptTextbookDto` (русские сообщения)
- `entities/textbook-exercise.entity.ts` / `entities/textbook-attempt.entity.ts` — таблицы `textbook_exercises` / `textbook_attempts`
- Миграция: `migrations/1797600000000-AddTextbookExercises.ts` (обе таблицы + индексы)
- Импорты: `LlmModule`, `SettingsModule`; обратных зависимостей нет — «План» читает `textbook_attempts` напрямую SQL-агрегатом

### ScenarioExercisesModule

Конструктор сценария упражнения (D32, этап 10.3); семантика и контракт — `docs/areas/scenario-exercises.md`.

- `scenario.service.ts` — `propose()` (модель `settings.llm.brain`, `purpose: 'scenario_build'`, один повтор на `fallbackModel('brain', …)`, мягкая пост-обработка `normalizeScenarioDraft`, черновик не сохраняется; ошибки шлюза → `502`/`429`/`503`), `list()` (≤ 100 свежих + SQL-агрегат попыток), `view()` (`GET /:id` — без `answers`/`translation`), `manage()` (`GET /:id/manage` — с эталонами), `create()` (строгая `parseStrictScenarioDraft`), `remove()` (физически с попытками), `attempt()` (точная проверка `bank_fill`/`chunk_gap`, LLM `chunk_grade` для несовпавших с деградацией `unavailable` не `500`, идемпотентность по `attemptId`, побочные эффекты: `LexemesService.create` для отмеченных чанков с переводом, `DistillService.recordErrors` `source: 'scenario'` для неверных ответов), `latestPromptTheme()` (последний сценарий и до 5 чанков для `PromptService`)
- `scenario.controller.ts` — `POST /api/scenario-exercises/propose` (200), `GET/POST /api/scenario-exercises` (201), `GET /:id`, `GET /:id/manage`, `DELETE /:id`, `POST /:id/attempt` (201); `JwtAuthGuard` на контроллере
- `scenario.contract.ts` — типы `ScenarioDraft`/`ScenarioStage`/`ScenarioItem`/`ScenarioChunk`/`ScenarioAttemptResult`, лимиты (`SCENARIO_DESCRIPTION_MAX` 4000, `SCENARIO_MATERIAL_MAX` 20 000, `SCENARIO_ITEMS_MAX` 30, `SCENARIO_CHUNKS_MAX` 12, `SCENARIO_BANK_MAX` 40, `SCENARIO_BLANK...`/`ANSWER_MAX`/`SEGMENT_MAX` — как у textbook), `parseStrictScenarioDraft`, `normalizeScenarioDraft`, `serializeScenario`, `readStoredScenario`, `readStoredAttemptResult`, `isScenarioBankAnswerCorrect`/`isScenarioChunkExact` (нормализация из `textbook.contract.ts`)
- `scenario.prompt.ts` — `buildScenarioBuildMessages()`/`scenarioBuildSchema` (`scenario_build`), `buildChunkGradeMessages()`/`chunkGradeSchema`/`postProcessChunkGrade` (`chunk_grade`, `{ close, feedback }` по образцу D26), температуры/лимиты токенов
- `dto/scenario.dto.ts` — `ProposeScenarioDto`, `CreateScenarioExerciseDto`, `AttemptScenarioDto` (русские сообщения)
- `entities/scenario-exercise.entity.ts` / `entities/scenario-attempt.entity.ts` — таблицы `scenario_exercises` / `scenario_attempts`
- Миграция: `migrations/1797700000000-AddScenarioExercises.ts` (обе таблицы + индексы)
- Импорты: `LlmModule`, `SettingsModule`, `ProfileModule` (уровень в промпт сборки), `LexemesModule`, `ErrorsModule`; экспортирует `ScenarioExercisesService` (его использует `ChatModule` для тем в промпте); обратной зависимости нет, «План» читает `scenario_attempts` SQL-агрегатом
- `ChatModule` импортирует `ScenarioExercisesModule`; `PromptService` получил опцию `scenario` (секция «Темы недавнего упражнения-сценария»); `ErrorTopicsService` сидит тему `vocabulary` («Лексика») для одиночных чанков

### ThemeProfilesModule

- `theme-profiles.service.ts` — `list()` (порядок `id ASC`, отдаёт `{ items, limit }`), `create()` (`THEME_PROFILE_LIMIT = 3` — счёт после `trim`, 4-й → `409 { code: 'PROFILE_LIMIT' }`), `update()` (`name?`/`settings?`, настройки сливаются с текущими), `remove()`; чужой/несуществующий id → `404 THEME_PROFILE_NOT_FOUND`; везде `where: { id, userId }` — изоляция по пользователю
- `theme-profiles.controller.ts` — `GET/POST/PATCH/DELETE /api/theme-profiles` (JWT на контроллере); «сделать активным» ручки нет — активный профиль живёт на устройстве (cookie `theme_profile`)
- `theme-tune.ts` — белый список настроек и `normalizeThemeTune()`/`parseThemeTune()` (`DEFAULT_TUNE`): неизвестное или битое → дефолт. **Зеркало** фронтового `app/utils/theme-tune.ts` — при правке контракта меняются оба файла
- `dto/create-theme-profile.dto.ts` / `dto/update-theme-profile.dto.ts` — `name` (1–40 после `trim`), `settings` — `Record<string, unknown>` (намеренно не вложенный DTO: мусор в настройках — не `400`, а дефолт)
- `entities/theme-profile.entity.ts` — таблица `theme_profiles` (`user_id` FK → `user` CASCADE, индекс `IDX_theme_profiles_user_id`, `name` varchar(40), `settings_json` text)
- Миграция: `migrations/1796800000000-AddThemeProfiles.ts`
- Профили не трогают `files`: фото (`settings.photo = { fileId, url }`) при удалении профиля остаётся

### PlannerModule

«План» — этапы 8.1 (`08.1_planner_activity`), 8.2 (`08.2_planner_tutor`), 8.3 (`plan_skill_priorities`) и 9 (`plan_reading_activity`); семантика и экран — `docs/areas/planner.md`.

- `planner.intensity.ts` — **чистые функции без БД**: веса (`REVIEW_POINTS` self/choice 1, production 3; `EXERCISE_ITEM_POINTS` 2; `DRILL_ATTEMPT_POINTS` 2; `CHAT_MESSAGE_POINTS` 1; `ESSAY_POINT_PER_WORD` 0.15 + `ESSAY_MIN_POINTS` 3 / `ESSAY_MAX_POINTS` 30; `READING_CHAPTER_POINTS` 2 — дочитанная глава, этап 9), `PLANNER_MODULES` (`cards|exercises|essays|chat|drills|reading`), `PLANNER_MIX_MODULES` (`cards|exercises|essays|chat|reading`), `dayIntensity()`, `roundIntensity()` (до десятых), `addDays()`/`diffDays()`/`lastDates()` (календарные дни `YYYY-MM-DD`, арифметика в UTC-полночь), `computeStreak()`, `computeDaysWithoutStudy()`
- `planner.plan.ts` — **чистые правила 8.2 + 8.3**: анкета (`PLAN_KINDS`/`PLAN_SKILLS` `0..10`/`PLAN_TARGET_LEVELS` = `CEFR_LADDER`, границы `5..480`, `0..500`, `PLAN_MIX_TOTAL` = 100) и её проверка (`isPlanKind`/`readPlanSkills`/`isPlanTargetLevel`/`isPlanDate`/`readPlanMinutes`/`isPlanMix`, `emptyPlannerPlan()`/`emptyPlanSkills()`, `readProposal()`), приоритеты → микс (`PLAN_SKILL_MIX_MODULE`, `skillsToMix()`, `allocateShares()` — наибольшие остатки, `prioritySkills()` — топ-2 для строки цели, `PLAN_SKILL_LABELS`), `computeDrift()` (`DRIFT_MIN_DAYS` = 5, `DRIFT_UNDER_RATIO` = 0.5, `DRIFT_OVER_RATIO` = 1.5), `buildPlanProposalMessages()` (роль «репетитор-планировщик», температура 0.4, `PLAN_PROPOSAL_MAX_TOKENS` 500, окно факта `PLAN_FACT_DAYS` = 14, все 6 навыков + «Доли по приоритетам»), `normalizePlanProposal()`/`normalizeProposalIntensity()`/`normalizeProposalMix()` (сумма микса 100 через `allocateShares`) и `planGoalLine()` (одна строка в промпт репетитора с приоритетами)
- `planner.service.ts` — `getStats()` (шесть коротких SQL-агрегатов параллельно — включая `reading_events` + `SettingsService.getPlanner()` + `AppOpensService.getStats()`; `date(col, 'localtime')`, «сегодня» — `SELECT date('now','localtime')`; + `drift` по `computeDrift`), `addTime()` (`INSERT ... ON CONFLICT (day, module) DO UPDATE` — секунды складывает БД), `getGoal()`, `updateGoal()` (частичное наложение на сохранённое, сумма микса `0` или `100`, иначе `400 planner_mix_sum`; анкета не трогается), `getPlan()`, `updatePlan()` (частичный патч с `null` — «стёр ответ», `skills` — частично наложением; сочетание полей: ступень только при `level_up`, срок строго в будущем), `proposePlan()` (`kind: null` → `400 planner_plan_empty`; факт за 14 дней — те же агрегаты с окном; `LlmService.json` со схемой `planProposalSchema`, `purpose: 'planner_plan'`, модель `settings.llm.brain` + повтор `fallbackModel('brain', …)`; `PLAN_LLM_ERRORS` → `{ code, message, details }` 502/503/429; сохраняет в `plan.proposed`, цель не меняет)
- `planner.controller.ts` — `GET /api/planner/stats`, `POST /api/planner/time`, `GET/PATCH /api/planner/goal`, `GET/PATCH /api/planner/plan`, `POST /api/planner/plan/propose` (JWT на контроллере)
- `dto/add-time.dto.ts` — `AddTimeDto` (`module` из `PLANNER_MODULES` — 6 модулей с `reading`, `seconds` целое 1..3600)
- `dto/update-goal.dto.ts` — `UpdatePlannerGoalDto` (`dailyIntensity?` 0..500, `mix?` — `PlannerMixDto`, доли по 0..100)
- `dto/update-plan.dto.ts` — `UpdatePlannerPlanDto` (`kind?`, `targetLevel?`, `deadline?` `YYYY-MM-DD`, `minutesPerDay?` 5..480, `skills?` — `PlanSkillsDto`: шесть навыков частично, каждый целое `0..10`, русские сообщения; форма и границы; сочетание полей — сервис; `focus` удалён)
- `entities/activity-time.entity.ts` — таблица `planner_activity_time` (`day`, `module`, `seconds`, `updated_at`; `UQ_planner_activity_time_day_module`)
- Миграция: `migrations/1797400000000-AddPlanner.ts` (таблица + уникальный индекс; `planner_items` не заводится; анкета и предложение — в `settings.planner.plan`, новых таблиц нет)
- Импорты: `SettingsModule` (цель, микс, анкета, `settings.llm.brain`), `AppOpensModule` (счётчик открытий, D25), `ProfileModule` (уровень, цели-строки, ошибки — только чтение для промпта предложения), `LlmModule` (`LlmService.json`, D27). Таблицы модулей (в т. ч. `reading_events`) читаются агрегатами напрямую — своих сущностей у них не дублируем; обратных зависимостей нет

### AppOpensModule

- `app-opens.service.ts` — `register()` (вставка строки с временем БД `datetime('now')`, ошибка записи не пробрасывается) и `getStats()` (два SQL-агрегата: итоги + 7 дней через рекурсивный CTE)
- `app-opens.controller.ts` — `POST /api/app-opens` (public, тело не читается) и `GET /api/app-opens/stats` (public)
- `entities/app-open.entity.ts` — таблица `app_opens` (`id`, `occurred_at` + индекс по нему, `source` varchar(16) default `web`)
- Миграция: `migrations/1796192077384-AddAppOpens.ts` (таблица + `IDX_app_opens_occurred_at`)
