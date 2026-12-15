# 90 · Текущее состояние и следующий шаг

> Обновлён: **2026-12-14** — **решение владельца D32 (раздел «Упражнения»)**. Текущий
> `/exercises` (дневной набор на примитивах, D22) переезжает в «Карточки» как
> интерактивные режимы повторения; «Упражнения» становятся библиотекой интерактивных
> учебниковых упражнений (Мёрфи) с последующим конструктором сценария и ИИ-проверкой
> семантической близости. Код пока не менялся — только планы: `tutor/10-decisions.md`
> (D32), `tutor/40-scope.md` (этап 10), `areas/exercises.md` (пометка в начале).
>
> До этого, 2026-12-14 — **экран упражнений** (`07_exercises_screen_ui`, этап 7, D22:
> фронтенд на контракте из `06_exercises_scaffold_backend`, детали — `areas/exercises.md`).
> Экран `/exercises`: задания по одному (прогресс «Задание N из M», подсказка, рендерер по
> `renderer`, «Проверить»/`Enter` → «Верно»/«Неверно» + эталон → «Дальше»), итог
> `correct/total/percent` и «Ещё раз» (`GET /daily`); пустое состояние `no_lexemes` → «Пока
> нечего упражнять…» со ссылкой на `/dictionary`, скелетон, алерт с «Повторить». Проверка
> только серверная: **один** `POST /api/exercises/attempt` на всё прохождение, `attemptId`
> (uuid) — один на прохождение, повтор идемпотентен; ошибка сети — «Отправить ещё раз» без
> потери ответов. Пункт «Упражнения» в рейле включён (`app-nav.ts`, после «Карточек» перед
> «Словарём», `i-lucide-pen-line`), `soon: true` осталось только у «Плана»; секция
> «Упражнения» — на витрине `/design`. Контраст: `compoundVariants` в `app.config.ts` для
> `primary`/`outline` — `hover:bg-primary-soft` (было 4.2:1 в тёмной, стало 5.36 тёмная /
> 5.62 светлая), строка в `DESIGN.md` §8.
> e2e: `exercises-ui.spec.ts` (4 кейса: три примитива → итог 2/3 и ровно один `POST /attempt`,
> пустое состояние, клавиатура `1..4`/`Enter`, 390 без скролла), `/exercises` в `page-titles`
> и `shell-rail`; прогон 29 passed, `vue-tsc` чистый, приёмка вида PASS (12 конфигураций,
> axe 0 critical/serious). Код: `pages/exercises/index.vue`, `components/exercises/*`,
> `utils/exercises.ts`, `utils/app-nav.ts`, `app.config.ts`, `pages/design.vue`; доки —
> `areas/exercises.md`, `areas/frontend-structure.md`, `testing.md`, `DESIGN.md` §8.
>
> До этого, 2026-12-14 — **каркас упражнений, только бэкенд** (`06_exercises_scaffold_backend`,
> этап 7, D22: рецепты-данные + дневной набор + проверка попытки).
> Модель: две таблицы — `exercise_recipes` (рецепт = строка: `key` unique, `title_ru`,
> `renderer`, `steps_json`, `prompt_template`, `enabled`, `sort`) и `exercise_attempts`
> (одна строка на задание попытки: `attempt_id`, `item_id`, `recipe_key`, `lexeme_id`,
> `answer`, `correct`, `expected`, `created_at`; `UQ_exercise_attempts_attempt_item` по
> `(attempt_id, item_id)` — идемпотентность); миграция `1797300000000-AddExercises`.
> Новый модуль `apps/backend/src/exercises/`: `exercises.recipes.ts` (контракт: примитивы
> `mask`/`choice`/`typing`/`order`, материалы, схема шага, `parseRecipeSteps()`,
> `isStepCorrect()`), `exercises.build.ts` (чистые функции сборки, сид
> `date|recipeKey|lexemeId|stepIndex` → `itemId`), `exercises.service.ts` (сид рецептов
> `upsert` по `key` при старте, сборка дня, проверка попытки), `recipes.seed.ts` (три
> рецепта v1: `cloze_context`/`mask`, `order_sentence`/`order`, `translate_choice`/`choice`).
> Ручки под JWT: `GET /api/exercises/daily` (`{ date, reason?: 'no_lexemes', items }` — ≤10
> заданий, ≤2 на лексему, приоритет карточкам `learning`/`review`, **без правильных
> ответов**, набор детерминирован по `date`) и `POST /api/exercises/attempt`
> (`{ attemptId, startedAt?, answers[] }` → `{ results: [{ itemId, correct, expected }],
> correct, total, percent }`; идемпотентно по `attemptId`; мягкая проверка — те же
> `normalizeAnswer`/`isAnswerCorrect`, для `order` — последовательность слов). Дневной
> набор в БД не хранится: пересобирается при попытке по дате из `startedAt`. Модель не
> зовётся (v1 детерминированный). `/api/drills*` не тронут; фронт — задача 07
> (`07_exercises_screen_ui`, см. выше).
> e2e: `exercises.spec.ts` (3 кейса, чистый API): 401, `/daily` без эталона, `attempt`
> мягко и идемпотентно, `no_lexemes`. Доки: новый `areas/exercises.md` и
> `areas/database-entities-exercises.md` (таблицы вынесены из `database-entities-learning.md`,
> чтобы та осталась ≤ 300 строк); `areas/{backend-api-structure,backend-modules,database-structure,
> database-entities,database-entities-learning}.md`, `testing.md`, `context-index.md`,
> `tutor/10-decisions.md` (D22 — «Реализация»).
> Код: `exercises/*`, `migrations/1797300000000-AddExercises.ts`,
> `database/entities.ts`, `app.module.ts`.
>
> До этого, 2026-12-14 — **цикл сочинений** (`05_essays_full_cycle`, этап 6: таблица
> `essays`, тема от репетитора, разбор, слова из сочинения → карточки).
> Модель: новая таблица `essays` (миграция `1797200000000-AddEssays`) — тема (`topic ≤200`,
> `topic_source` `llm|manual`), текст целиком (`text ≤8000`, `word_count`), кэш статуса
> (`draft|submitted|reviewed|failed`), ссылка на задачу разбора `distill_job_id`,
> контекст задания (`hint`, `target_words` 80–150) и `feedback` модели. Миграция переносит
> легаси-сочинения из `distill_jobs` с сохранением `id = source_id` (иначе ошибки старого
> сочинения попали бы в чужую карточку), в postgres двигает последовательность.
> Новый модуль `apps/backend/src/essays/`: `POST /api/essays/topic` (профиль + «темы в
> фокусе» + последние темы, `LlmService.json` + Zod, `purpose: 'essay_topic'`, повтор на
> дефолтной модели при 404; без модели — честная деградация `503`/`429`/`502`), `POST
> /api/essays`, `PATCH /api/essays/:id` (только `draft`, иначе `409 essay_not_draft`),
> `POST /api/essays/:id/submit` (<30 слов → `400 essay_too_short`, `reviewed` без `force` →
> `409 essay_already_reviewed`, `{ force: true }` — новый разбор, `failed` — повтор,
> `pending` идемпотентен), `GET /api/essays` (список с `errorCount` и листанием), `GET
> /api/essays/:id` (текст, ошибки `error_events` `source='essay'` с подписями тем,
> `feedback`, `failure` русским текстом, `canRetry`), `DELETE` (физическое — уносит задачу
> и события), `POST /api/essays/:id/lexeme-candidates`. Статус на чтении считается из
> `distill_jobs` (истина), колонка — кэш; `DistillService.enqueueEssay`/`reenqueueEssay`,
> `applyEssayOutcome()` (статус + `feedback`), `resetFailedEssays()` на старте;
> `POST /api/progress/essay` остаётся для совместимости и теперь тоже пишет в `essays`.
> Извлечение лексики вынесено в общий `lexemes/lexeme-candidates.service.ts`
> (`source: 'session' | 'essay'`) — промпты не дублируются.
> Фронт: `/essays` (список, статусы, пустое состояние) и `/essays/:id` (тема + подсказка +
> `targetWords`, `UTextarea` ≤8000 со счётчиком, автосохранение черновика debounce 1,5 с
> только для `draft`, «Отправить на разбор» + `Cmd/Ctrl+Enter` + подтверждение <30 слов,
> опрос статуса раз в 4 с до `reviewed`/`failed` со стопом при уходе и лимитом 30 попыток,
> блок «тема · было → надо» + `feedback`, `failed` → «Попробовать снова», `reviewed` →
> «Разобрать снова» с `force`, удаление с подтверждением); общий диалог лексики
> `components/lexemes/ExtractionDialog.vue` (занятие — тонкая обёртка, источник в
> `ChatLexemeCandidates`); пункт «Сочинения» в рейле сразу после «Занятий»
> (`app/utils/app-nav.ts`). Исправлен SSR-баг `setInterval` в immediate-вотчере статуса
> (таймеры — только при `import.meta.client`).
> e2e: новая `essays.spec.ts` (14 кейсов: 11 API + 3 UI; 2 модельных скипаются без фейкового
> LLM), `helpers/fake-llm.ts` расширен сценариями `essay-topic`, `extraction`,
> `essay-distill`. Грабли — в `testing.md`: `waitForLoadState('networkidle')` в dev не
> наступает никогда из-за HMR-websocket Vite — ждать `waitForHydration`; `page.route` видит
> только клиентские запросы, поэтому список открывается `goto`, а сочинение — кликом по строке.
> Доки: новый `areas/essays.md`; `areas/{backend-api-structure,backend-modules,errors,lexemes,llm,
> database-structure,database-entities-learning,frontend-structure,chat}.md`, `testing.md`,
> `context-index.md`, `agents.md`, `tutor/10-decisions.md` (D29), `DESIGN.md` не менялся.
> Код: `essays/{essays.controller,essays.service,essays.module}.ts`, `essays/{dto,prompts,entities}/`,
> `essay.limits.ts`, `lexemes/lexeme-candidates.service.ts`, `errors/{distill.service,progress.controller}.ts`,
> миграция; `app/pages/essays/{index,[id]}.vue`, `app/components/essays/*`,
> `app/components/lexemes/ExtractionDialog.vue`, `app/utils/{essays,app-nav}.ts`.
>
> До этого, 2026-12-13 — **офлайн-повторения** (`04_offline_review_snapshot_outbox`, этап 5, D23).
> Снимок due-карточек: `GET /api/cards/snapshot` (JWT) — `{ generatedAt, newPerDay, cards: [{ id,
> direction, front, back, choices? }] }`, только узнавание, ≤ `QUEUE_LIMIT`, строится из `queue()`
> без `srsJson`/`state`/`options`. Идемпотентность: колонка `reviews.client_event_id` (nullable,
> уникальный индекс, миграция `1797100000000-AddReviewClientEventId`) + `clientEventId?` в обычном `POST
> /api/reviews` (два механизма: ключ и прежнее окно 5 с — для двух оценок одной карточки подряд окно
> не применяется). Пачка: `POST /api/reviews/batch` (≤50 событий, последовательно в одной транзакции,
> всегда `200 { applied, skipped }`, reasons — `duplicate`/`card_not_found`; 51 событие → `400
> invalid_batch`). Фронт: `utils/offline-cards.ts` (IndexedDB без библиотек — снимок с `version` =
> `buildId` и outbox `{ clientEventId, cardId, rating, mode, answeredAt }`, мягкая деградация),
> `composables/useReviewOutbox.ts` (пачки ≤50 по `answeredAt`, backoff 2→5→15→30→60 с, при `5xx` события
> не теряются, после успеха — один `GET /api/cards/queue`), `useOnline.ts` + `plugins/online.client.ts`
> (`useState('online')`). Экран `/cards`: снимок пишется при каждом успешном онлайн-ответе очереди
> (включая холодную SSR-загрузку — через `onMounted`), офлайн-ветки — баннер «Оценки сохранятся и
> отправятся…», «N оценок ждут связи», «Сначала откройте повторение с интернетом…», «На сегодня всё
> повторено», «Оценки не отправились» + «Отправить снова»; продукция офлайн недоступна с кнопками
> возврата. Оболочка: `public/sw.js` кэширует app-shell и `/cards`, версия кэша — `?v=<buildId>` из
> `plugins/pwa.client.ts`, `/api/**` не кэшируется, регистрация только в проде; `manifest.webmanifest`
> и `/sw.js` — `no-cache`.
> e2e: новая `cards-offline.spec.ts` (5 кейсов: 3 API + 2 UI), прогон — 18 passed / 4 skipped / 0 failed
> (кейс оболочки честно пропускается в dev — там воркер не регистрируется). Грабли стенда в
> `testing.md`: без `NO_PROXY='localhost,127.0.0.1,::1'` dev-прокси nitro ломает API (`502` на
> `/api/auth/login`); офлайн в dev проверяется программной эмуляцией (`context.setOffline`), а не
> DevTools Offline.
> Доки: новый `areas/cards-offline.md`; `areas/{cards,backend-api-structure,database-entities,database-structure,frontend-structure}.md`,
> `testing.md`, `context-index.md`, `tutor/10-decisions.md` (D23).
> Код: `cards/{cards.controller,cards.service}.ts`, `cards/dto/{create-review,review-batch}.dto.ts`,
> `cards/entities/review.entity.ts`, миграция; `app/utils/offline-cards.ts`,
> `app/composables/{useReviewOutbox,useOnline}.ts`, `app/plugins/{online,pwa}.client.ts`,
> `app/pages/cards/index.vue`, `app/utils/cards.ts`, `public/sw.js`, `server/routes/manifest.webmanifest.ts`.
>
> Старые записи «До этого» (2026-12-11…2026-12-13: приёмка этапа 2, перевод
> фрагмента, лексика из занятия, устойчивость моделей LLM, раздел «Настройки»,
> оболочка и заголовки, пример частой ошибки без примера, контраст плейсхолдеров
> и два `Esc`, выкладка на прод, продукция и офлайн-повторения) вынесены в `91-history.md`,
> более ранние (2026-12-03…2026-12-11) — в `92-history-earlier.md` — чтобы этот файл оставался коротким.
>
> Этот файл — «эстафетная палочка»: читать первым после `README.md`. Здесь только состояние и следующий шаг.
> Факты стенда, процедуры и траблшутинг — `70-runbook.md`. История сессий — журнал в `50-risks-and-questions.md`.

## Где мы находимся

| Этап | Статус |
|---|---|
| Проектирование (D17–D28, архитектура, скоуп) | ✅ завершено |
| Этап 1 «Фундамент» — инфраструктура (compose, Caddy/DNS-01, бэкап) | ✅ развёрнуто на LXC: стек поднят, сертификат выпущен, бэкап по cron |
| Этап 1 «Фундамент» — ZeroTier (доступ с Mac/Android) | ✅ сеть поднята, A-запись переключена на ZT-IP, приёмка с устройств закрыта |
| Этап 1 «Фундамент» — дизайн-система (Nuxt UI v4, токены, витрина, a11y) | ✅ 2026-11-29: токены, роли, тема в cookie, `/design`, `design-check` — 18/18 зелёные |
| Этап 1 «Фундамент» — UI-оболочка (рейл, Cmd+K, счётчик открытий) | ✅ 2026-12-02: рейл + палитра команд + виджет недели, счётчик `app_opens` |
| Этап 1 «Фундамент» — оболочка без шапки, рейл в трёх состояниях | ✅ 2026-12-04 (`shell_rail_states`): шапки на `lg+` нет, «Найти»/тема/профиль в рейле, cookie `shell_rail` + SSR, e2e `shell-rail` (6 кейсов) — оболочка переделана 2026-12-05 (`01_mockup_shell_layout`: рейл 240, шапка-строка) |
| Этап 1 «Фундамент» — заголовки разделов и `title` вкладки | ✅ 2026-12-04 (`pages_single_title`): в пяти разделах один `h1` + одно описание (метки «Раздел» нет), `title` «<Раздел> · <бренд>» и заголовки вложенных экранов, e2e `page-titles` (2 кейса); пять затронутых спек зелёные |
| Этап 1 «Фундамент» — шапка виджета недели и его место | ✅ 2026-12-04 (`week_activity_home_only`): виджет только на `/`, шапка ~28px вместо ~52, лента занятия 128/96px, правой колонки в лейауте нет; e2e `shell-rail` (7 кейсов) |
| Этап 1 «Фундамент» — главная «Дашборд» по макету | ✅ 2026-12-04 (`today_home_mock`): `/` — дашборд 1:1 по `/preview` (`components/today/*`), данные из существующих API + `streak`, `weekCount`, `GET /api/lexemes/word-of-day`; гость видит публичную карточку; e2e `today-home` (6 кейсов) |
| Этап 1 «Фундамент» — компактный выход из админки | ✅ 2026-12-04 (`admin_logout_compact`): иконка выхода 36×36 рядом с логином в сайдбаре админки, широкой кнопки «Выйти» нет, `aria-label` «Выйти»; e2e в `basic.spec.ts` (4 кейса) |
| Этап 1 «Фундамент» — оболочка 1:1 по макету `/preview` | ✅ 2026-12-05 (`01_mockup_shell_layout`): рейл 240 виден всегда, шапка-строка (раздел и дата, поиск/⌘K, тема, аватар), профиль внизу рейла, скролл только в `<main>`, мобильный drawer (оверлей, `Escape`, возврат фокуса), состояния рейла и cookie `shell_rail` сняты, у корней страниц нет `mx-auto max-w-*`; e2e `shell-rail` (7 кейсов) переписан, визуальные эталоны пересозданы. **Пересмотрено 2026-12-08:** рейл снова в двух состояниях (240/64, шеврон + `Cmd/Ctrl+B`, cookie `shell_rail`), шапка — панель 54px одной высоты, описание раздела переехало в подсказку у названия |
| Читалка, часть 1 — раздел «Чтение» (библиотека, EPUB/FB2, прогресс) | ✅ 2026-12-03: модуль `books` + миграция `AddBooks`, `/reading` и `/reading/:id`, e2e `reading-library` |
| Читалка, часть 2 — «слово в контексте» (офлайн-словарь, `lexemes`) | ✅ 2026-12-03: `dict:fetch` + StarDict-клиент, поповер перевода, модуль `lexemes` + миграция `AddLexemes`, e2e `reader-word-lookup` |
| Карточки, часть 1 — FSRS-повторение и экран `/cards` | ✅ 2026-12-03: модули `cards` + `settings` + миграция `AddCards`, `ts-fsrs`, две карточки на слово (автосоздание + бэкфилл), `/cards`, e2e `cards-srs` (пакет 19 кейсов зелёный) |
| Карточки, часть 2 — раздел «Словарь» (`/dictionary`) | ✅ 2026-12-03: полный CRUD лексемы (ручное добавление с дедупликацией `LOWER(text)`, поиск/фильтры/сортировка, правка перевода без сброса FSRS, удаление вместе с карточками), миграция `AddLexemeManualSource`, e2e `dictionary` (5 кейсов зелёные; приёмка вида PASS на 390/768/1440 в обеих темах) |
| Карточки, часть 3 — офлайн-повторения (этап 5, D23) | ✅ 2026-12-13 (`04_offline_review_snapshot_outbox`): `GET /api/cards/snapshot`, `POST /api/reviews/batch` (≤50, идемпотентность по `reviews.client_event_id`), IndexedDB-снимок + outbox, офлайн-ветки `/cards`, service worker с app-shell и `/cards` (`?v=<buildId>`); e2e `cards-offline` (5 кейсов), прогон 18 passed / 4 skipped. Детали — `areas/cards-offline.md` |
| Этап 2 «Чат с профилем» — LLM-шлюз (фундамент, без UI) | ✅ 2026-12-03: модуль `llm` (`LlmClient` на undici + `ProxyAgent`, ретраи/таймауты/SSE/Zod), журнал `llm_calls` + миграция `AddLlmCalls`, дневной лимит токенов, `GET /api/llm/health` и `npm run llm:ping`, e2e `llm-health` (5 API-кейсов зелёные). Только `:free`-модели (D27) |
| Этап 2 «Чат с профилем» — занятия с репетитором и профиль ученика | ✅ 2026-12-03: модули `profile` (`learner_profile`, `GET/PATCH /api/profile`) и `chat` (`sessions`/`session_messages`, `POST /api/sessions/:id/messages` — SSE), миграция `AddChatSessionsProfile`, `PromptService` (профиль + окно 20 сообщений), `/chat` и `/chat/:id` с профиль-панелью, e2e `chat-sessions-profile` (9 кейсов зелёные; приёмка вида PASS на 390/768/1440 в обеих темах). Принято на живом провайдере 2026-12-11 (поток, ~5,4 с до полного ответа) |
| Этап 2 «Чат с профилем» — учёт ошибок и уровень, ядро (D29) | ✅ 2026-12-03: модуль `errors` (справочник 12 тем + журнал `error_events` + очередь `distill_jobs` + воркер `setInterval` 15 с), витрины `GET /api/progress`/`focus`/`errors`/`topics`, `POST /api/progress/essay` (202), `LevelService` с гистерезисом 3 сигналов, миграция `AddErrorTracking`, `level` в `PATCH /api/profile` — read-only, e2e `error-tracking` (7 кейсов зелёные) |
| Этап 2 «Чат с профилем» — экран «Прогресс», отработки и мягкая коррекция (D29) | ✅ 2026-12-04: `GET /api/progress` с `topics[]` (тренд, статус, спарклайн) и `level.change`, `GET /api/progress/errors?sinceDays`, `GET /api/drills`/`POST /api/drills/attempt`/`GET /api/drills/today` (рецепты сидом для 12 тем), миграция `AddDrillAttempts`, `/progress` и `/progress/drill/:topic`, карточка на «Дашборде», тумблер `chat.coaching` + блок «Темы в фокусе» в промпте, e2e `progress-drills` (6 кейсов зелёные); `error-tracking` (7) без регрессии; приёмка вида PASS (390/768/1440, axe 0) |
| Этап 1 «Фундамент» — кастомизация темы профилями (D30) | ✅ 2026-12-05 (`03_theme_profiles_server`): таблица `theme_profiles` + модуль `theme-profiles` (CRUD под JWT, лимит 3 → `409`, чужой id → `404`, белый список настроек), активный профиль — cookie `theme_profile` (id) на устройстве, SSR-применение на `<html>`, панель «Настройки вида» в шапке, фото 2 МБ (локальное хранилище без S3); e2e `theme-profiles` (9 кейсов: 3 API + 6 UI), визуальные эталоны на чистых темах пересозданы. Части 1–2 — то же число: `01_mockup_shell_layout`, `02_mockup_surfaces_tokens` |
| Этап 1 «Фундамент» — доводка вида по макету «Дашборд» (12 задач) | ✅ 2026-12-06: высота приветствия, кнопки-пилюли, top-3 «Что подтянуть», метка раздела убрана, «Сегодня» → «Дашборд», главная в `100svh` + компактный `short`, гибкая «Активность за неделю», изоляция профилей вида, футер панели вида вне скролла, три режима фона, `sr-only` `h1` в 5 разделах, компактный свитч на `/cards`; e2e и визуальные эталоны зелёные |
| Этап 2 «Чат с профилем» — сводка текущего вида на `/settings` | ✅ 2026-12-11 (`settings_appearance_summary`, только фронт): `components/settings/AppearanceSummary.vue` — чипы «профиль · тема · акцент · заливка + плотность · фон · шрифт» и бейдж «черновик» при несохранённых правках; только чтение `useThemeProfile`/`useThemeMode`, контролы — по-прежнему в штатной `ThemePanel` (D30); приёмка вида PASS (390/768/1440 × light/dark, axe 0), e2e `settings.spec.ts` +2 кейса (прогон `settings` + `theme-profiles` — 25 зелёных) |
| Этап 2 «Чат с профилем» — экран «Настройки» и выбор моделей LLM | ✅ 2026-12-11 (`settings_page_llm_model`): каталог 5 бесплатных моделей в коде (`llm-catalog.ts`), секция `settings.llm { brain, chat }` с валидацией (403 `llm_paid_model_forbidden`, 400 `llm_model_unknown`/`llm_model_no_json`) и санитизацией при чтении, 404 провайдера → `llm_model_unavailable` + повтор на дефолтной модели в чате и дистилляции; страница `/settings` (повторение, занятия, модели, аккаунт, вход в панель вида), e2e `settings` (4 кейса). **Выложено и принято 2026-12-11** на реальном провайдере |
| Этап 2 «Чат с профилем» — модель общения переехала в блок «Занятия» | ✅ 2026-12-11 (`settings_chat_model_in_lessons`, только фронт): селект `settings.llm.chat` — в `ChatMode.vue` рядом с режимом «Разбор»/«Свободный разговор», своя кнопка «Сохранить модель общения» и `PATCH { llm: { chat } }`; в `LlmModels.vue` осталась только «Основная модель» (`llm.brain`, кнопка «Сохранить основную модель», `PATCH { llm: { brain } }`), второго селекта общения на странице нет; описания блоков и `accountLinks` переписаны; e2e `settings.spec.ts` обновлён (4 теста зелёные) |
| Этап 3 «Лексика → карточки» — лексика из занятия | ✅ 2026-12-11 (`chat_lexeme_extraction`): `POST /api/sessions/:id/lexeme-candidates` (JWT, 404/400, коды шлюза → 503/429/502, `emptyReason`), промпт `lexemes/extraction.prompt.ts` (слова и чанки 2–4 слова, ≤10, усечение входа 12 000 символов), пост-обработка (пределы, дедуп, контекст — только реальное предложение из диалога), `exists`/`deleted` по ручным словам через `withDeleted`; кнопка на `/chat/:id`, диалог предпросмотра с чекбоксами и правкой, сохранение по одному `POST /api/lexemes`, тост «Добавлено N, уже было M», витрина `/design`; e2e `chat-lexeme-extraction` (6 кейсов). **Принято живьём 2026-12-11:** 6 кандидатов с реальными предложениями из диалога |
| Читалка, часть 3 — перевод предложения/абзаца (D31) | ✅ 2026-12-11 (`reader_sentence_paragraph_translation`): модуль `translation` + `POST /api/translate` (200, JWT), кэш `translations` (миграция `AddTranslations`, `sha256(kind + text + model)`, `cached: true` без токенов), модель `settings.llm.chat` с повтором на дефолтной при 404, промпт с защитой от инъекций; UI — «Перевести предложение» в поповере и «Перевести абзац» у абзаца + клиентский кэш сессии; e2e `reader-translation` (4 кейса), `reader-word-lookup` обновлена. **Принято живьём 2026-12-11:** 5,0 с свежий перевод, 77 мс `cached: true` на повторе |
| Этап 3 «Лексика → карточки» — устойчивость моделей LLM | ✅ 2026-12-11 (`llm_chat_model_resilience`): дефолт общения = проверенный `nvidia/nemotron-3.5-super-vl:free`, из каталога убран `meta/muse-ember-1.1:free` (несовместим с `reasoning: false`) — вместо него `nvidia/nemotron-3.5-lightning:free`; в шлюзе `429` — один короткий повтор → следующая модель, кулдаун модели 60 с с перебором по полному списку при полном кулдауне; `GET /api/llm/health` — секция `catalog` (модели каталога, `inModels`/`cooling`) с точным пингом; e2e `llm-catalog-resilience` (2 кейса), пакет 20 тестов зелёный. Кулдаун проверяется живьём, не e2e |
| Этап 6 «Сочинения» — цикл сочинений (D21/D26/D29) | ✅ 2026-12-14 (`05_essays_full_cycle`), **выложено на прод и принято живьём 2026-12-14** (миграции `AddReviewLlmRating`/`AddReviewClientEventId`/`AddEssays` накатились; тема по профилю, сочинение 133 слова → `reviewed` с 3 ошибками и отзывом, лексика с контекстом; SW на проде active, офлайн-перезагрузка `/cards` = 200): таблица `essays` + миграция `AddEssays` (перенос легаси-сочинений с сохранением `id = source_id`), модуль `essays` (`POST /api/essays/topic` — LLM + Zod, CRUD черновика, `submit` с порогом 30 слов и `force`, список/деталь с `errorCount` и подписями тем, физическое удаление, `lexeme-candidates`), статус считается из `distill_jobs` (колонка — кэш), общий `LexemeCandidatesService`, экраны `/essays` и `/essays/:id`, пункт «Сочинения» в рейле; e2e `essays` (14 кейсов) |
| Этап 7 «Упражнения (чанки)» — бэкенд (D22) | ✅ 2026-12-14 (`06_exercises_scaffold_backend`): таблицы `exercise_recipes` + `exercise_attempts` (миграция `AddExercises`), модуль `exercises` (сид 3 рецептов `upsert`-ом по `key`, `GET /api/exercises/daily` ≤10 заданий без эталона, `POST /api/exercises/attempt` с мягкой проверкой и идемпотентностью по `attemptId`), e2e `exercises` (3 кейса, API). Детали — `areas/exercises.md` |
| Этап 7 «Упражнения (чанки)» — экран (D22) | ✅ 2026-12-14 (`07_exercises_screen_ui`): экран `/exercises` (`pages/exercises/index.vue`, `components/exercises/*`, `utils/exercises.ts`) — задания по одному, рендереры `mask`/`choice`/`typing`/`order`, «Верно»/«Неверно» с эталоном, итог `correct/total/percent` и «Ещё раз»; один `POST /api/exercises/attempt` на всё прохождение с одним `attemptId` (uuid) на прохождение, проверка только серверная; пункт «Упражнения» в рейле включён (после «Карточек», перед «Словарём», `i-lucide-pen-line`), `soon: true` осталось только у «Плана»; секция «Упражнения» на витрине `/design`; контраст ховера `primary`/`outline` — `hover:bg-primary-soft` в `app.config.ts` (`DESIGN.md` §8); e2e `exercises-ui` (4 кейса), `/exercises` добавлен в `page-titles` и `shell-rail`, прогон 29 passed, приёмка вида PASS (12 конфигураций, axe 0). Детали — `areas/exercises.md` |
| Этапы 8–9 | ⬜ не начаты, задачами не заведены

Кроме оболочки есть **шесть** рабочих разделов продукта — **«Чтение»** (`/reading`),
**«Карточки»** (`/cards`), **«Упражнения»** (`/exercises`), **«Словарь»** (`/dictionary`),
**«Занятия»** (`/chat`) и **«Сочинения»** (`/essays`).
Чтение: загрузка EPUB/FB2, разбор на главы на сервере, чтение с настройками
типографики и синхроном прогресса между устройствами, тап по слову → перевод из
локального офлайн-словаря → «В словарь» (`lexemes` с контекстом-предложением),
a по действию — перевод предложения или абзаца через свой LLM-шлюз (D31, кэш
`translations`; наружу уходит только выбранный фрагмент).
Карточки:
каждое слово с переводом автоматически получает две карточки (`word_tr`/`tr_word`),
экран повторения показывает одну за раз, оценка уходит в FSRS (`ts-fsrs`),
интервалы и счётчики дня считает сервер, дневной лимит новых
(`settings.cards.newPerDay`, дефолт 10) правится из экрана. Словарь: список своих
слов и чанков со счётчиками и статусами (вычисляются из карточек), ручное
добавление с переводом и контекстом, поиск/фильтры/сортировка в URL, правка
перевода (FSRS не сбрасывается) и удаление (вместе с карточками). Занятия:
список занятий и диалог с репетитором — ответ приходит потоком (SSE), история
хранится на сервере (диалог переживает перезагрузку и другое устройство), а
системный промпт собирается из постоянного профиля ученика (уровень, цели,
частые ошибки, методика) — новый чат не начинается с нуля. Кнопка «Лексика из
занятия» превращает диалог в словарь: предпросмотр слов и чанков с переводом и
предложением-контекстом, сохранение — теми же ручными словами. Сочинения:
репетитор предлагает тему по уровню и слабым темам (подсказка и объём в придачу),
текст сохраняется целиком и правится до отправки, разбор идёт фоном и возвращается
блоком «тема · было → надо» плюс общий отзыв; текст можно разобрать заново, а
при неудаче — попробовать снова (текст цел). Кнопка «Слова из сочинения» ведёт в
тот же словарь тем же предпросмотром. Упражнения: дневной набор из ваших слов
собирается сам (≤10 заданий, без правильных ответов в данных — их знает только
сервер), задания идут по одному на примитивах `mask` (пропуск в предложении из
книги), `choice` (выбор перевода), `typing` (ввод) и `order` (сборка
предложения); после ответа — «Верно»/«Неверно» с эталоном, в конце итог
`correct/total/percent`; вся попытка уходит одним `POST /api/exercises/attempt`
и идемпотентна по `attemptId`. Учёт ошибок и
уровень (D29) работает целиком: после ответа чата, продуктивной оценки и
сочинения фоновый воркер разбирает текст модели, собирает журнал `error_events`,
считает «темы в фокусе» и сдвигает уровень после 3 совпадающих сигналов. Экран
«Прогресс» (`/progress`, вход — меню профиля и карточка на «Дашборде», в рейл не
добавлен) показывает три навыка с изменением за месяц, неделю, счётчики и список
тем со спарклайном и статусом (проблема / улучшается / закрыто); деталь темы —
свои примеры `excerpt → correction` с фильтром периода и кнопкой «Отработать
5 минут» → `/progress/drill/:topic` (по одному заданию, «было / стало», итог).
В чате — тумблер «Разбор» / «Свободный разговор» (`settings.chat.coaching`): во
втором режиме промпт не получает фокус и правила коррекции. Уровень в форме
профиля — только для чтения. **Настройки** (`/settings`, вход — меню профиля)
собирают владельческие решения в одном месте: лимит новых карточек, режим
занятий вместе с моделью общения (блок «Занятия»), основную модель разбора
(блок «Модели»; каталог — в коде, выбор — в `settings.llm`), смену пароля и
сводку текущего вида с входом в штатную панель вида; текст экрана — не мельче
14px, заголовки блоков — 16px (`DESIGN.md` §3, проверка — `settings.spec.ts`). Детали —
`docs/areas/books.md`, `docs/areas/lexemes.md`, **`docs/areas/cards.md`**,
**`docs/areas/chat.md`**, **`docs/areas/errors.md`**, **`docs/areas/essays.md`** и
**`docs/areas/exercises.md`**; данные —
`docs/areas/database-entities.md`/`docs/areas/database-entities-learning.md`, эндпоинты — `docs/areas/backend-api-structure.md`. Единственный неактивный раздел —
**«План»** (с бейджем «скоро»), его наполняет этап 8.

## Следующий шаг

1. **Этап 6 выложен на прод и принят живьём (2026-12-14).** Коммиты этапа 6 (`1a3c997`,
   `ab4dcb0`, `b853d0b`, `0fe3edf`, `3e3e372`) на сервере, миграции
   `AddReviewLlmRating`/`AddReviewClientEventId`/`AddEssays` накатились сами. Живая приёмка:
   тема сочинения пришла по профилю, сочинение 133 слова → `reviewed` с 3 ошибками и отзывом,
   лексика — с реальным контекстом; SW на проде active, офлайн-перезагрузка `/cards` = 200.
   Плюс фикс `scripts/design-check.mjs` (`65329a7`): логин через fetch внутри страницы, поэтому
   `--auth` работает на проде с `--resolve` (прод-приёмка `/essays` и `/cards` залогиненной —
   0 проблем, 0 критичных a11y).
2. **Этап 7 «Упражнения (чанки)» закрыт** (2026-12-14): бэкенд-каркас
   (`06_exercises_scaffold_backend` — `exercise_recipes` + `exercise_attempts`, `GET /api/exercises/daily`,
   `POST /api/exercises/attempt`, три рецепта в сиде, e2e `exercises`) и экран
   (`07_exercises_screen_ui` — `/exercises` на примитивах `mask`/`choice`/`typing`/`order`,
   один `POST /attempt` на прохождение с `attemptId`, пункт «Упражнения» в рейле; e2e
   `exercises-ui` — 4 кейса, приёмка вида PASS; детали — `docs/areas/exercises.md`).
   Задачи этапов 6–7 (`01…07`) — в `tasks/done/`, Todo в `tasks/index.md` пуст.
   На прод этап 7 ещё не выкладывался.
3. **Следующий этап — 8 «Планировщик»:** план занятий, `streak`, дни без занятий,
   счётчик открытий владельцу (задача ещё не заведена); затем этап 9 «Бэкапы + e2e».
   Плюс новая цель по упражнениям (**D32**, этап 10 в `40-scope.md`): перенос текущих
   примитивов в «Карточки» → интерактивные учебниковые упражнения (Мёрфи) → конструктор
   сценария с ИИ-проверкой и связью с карточками/занятиями/профилем.
4. **Эксплуатационные хвосты (не блокеры):** следить за `429` free-моделей (шлюз
   делает один короткий повтор и уходит на следующую модель, а получившая `429`
   остывает 60 с — R20; состояние моделей каталога видно в секции `catalog` у
   `GET /api/llm/health`; на проде 2026-12-13 работали super-vl/lightning/ultra, обе gemma — `429`)
   и за `LLM_DAILY_TOKEN_LIMIT` там же;
   живая приёмка вида (свой профиль на телефоне и ноутбуке, фото фона, чистые темы)
   с устройства — по-прежнему не пройдена. `UPLOADS_DIR` на проде не задан: фото
   профилей и файлы админки лягут на `/data/uploads` (тот же том, что SQLite, — входит
   в бэкап). Пригодится `S3_*`, если файлов станет много.
4. **Переход на дизайн макета `/preview` закрыт целиком** (2026-12-05, три части в
   `tasks/done/`: `01_mockup_shell_layout`, `02_mockup_surfaces_tokens`,
   `03_theme_profiles_server`). По запросу владельца — **аудит дизайна** существующего
   интерфейса (`design-reviewer`, находки P0–P3 без правок; порядок —
   `.pi/skills/design-review/SKILL.md`).
5. **Проход 2026-12-06 закрыт**: 12 задач владельца по макету «Дашборд» разобраны,
   все файлы в `tasks/done/`, Todo в `tasks/index.md` пуст (коммиты `6a1f777…6b08f34`).
6. Хвосты этапа 1 закрыты 2026-12-02: код выложен на LXC (оболочка, счётчик,
   дизайн-система; миграция `AddAppOpens` применилась сама), брендинг —
   «English Coach» (prod `BRAND_TITLE`, dev `.env` поправлен). Всё остальное по
   этапу 1 (сертификат, `/healthz`, `/api/health`, HTTPS через ZT, бэкап +
   восстановление, автозапуск, PWA на проде, swap хоста — Q4) — `70-runbook.md` §4.

## Открытые вопросы

Открыты: **Q3** (бюджет на платный LLM для голоса — этап v2), **Q6** (описания упражнений — этап 7).
Закрыты: Q1 (импорт Quizlet), Q2/Q7/Q8 (DuckDNS + домен), Q5 (Docker в LXC), Q9 (LLM-egress, D27).
Статусы и формулировки — `50-risks-and-questions.md` (единственный источник).

## Чего не делать на этом шаге

- Не начинать конструктор упражнений (он — этап 10, D32) и не добавлять «пока заодно» финансы/заметки (R2); упражнения/сочинения/план — только по `40-scope.md`.
- Не публиковать сервер наружу и не пробрасывать 80/443 на публичный IP; A-запись — только на ZT-IP.
- Не монтировать `docker.sock` ни в один контейнер.
- Не коммитить `docker/env`, `docker/volumes/`, ID ZeroTier-сети.

## Как продолжить завтра

```bash
ssh tutor                                                       # доступ (192.168.9.165)
cd /srv/tutor/docker && docker compose --env-file env -f compose.tutor.yml ps
curl -sS --noproxy '*' https://en-coach.duckdns.org/healthz      # ok
docker compose --env-file env -f compose.tutor.yml logs --tail=30 caddy | grep -i cert
```

Выкладка правок из репозитория на сервер (на сервере **нет** git-репозитория — только rsync; единственный
источник процедуры и всех тонкостей — `70-runbook.md` §8):

```bash
cd /srv/projects/english-coach
rsync -az --delete --exclude .git --exclude node_modules --exclude docker/env \
  --exclude docker/volumes --exclude logs --exclude screenshots --exclude test-results \
  --exclude playwright-report --exclude .nuxt --exclude 'apps/frontend/.nuxt' \
  --exclude 'apps/frontend/.output' --exclude 'apps/backend/dist' \
  -e 'ssh -o BatchMode=yes' ./ tutor:/srv/tutor/
ssh tutor 'cd /srv/tutor/docker && docker compose --env-file env -f compose.tutor.yml up -d --build'
```

Миграции применяются автоматически при старте backend (`migrationsRun: true`), руками ничего запускать не надо.
Проверка после выкладки (smoke, миграции, `ui:check:prod`, `design:check:prod`) — `70-runbook.md` §8.

Приёмка и типовые проблемы — `70-runbook.md` §4 и §7.

## Промпт для нового чата

```
Проект english-coach — персональный репетитор английского (Nuxt 4 + Nuxt UI v4, NestJS + SQLite,
Caddy, Docker Compose на LXC; доступ только через ZeroTier).
Прочитай agents.md, затем docs/tutor/README.md → 90-state.md → 10-decisions.md → 70-runbook.md.
Этап 1 «Фундамент» закрыт: инфраструктура развёрнута и проверена, PWA и дизайн-система готовы,
UI-оболочка (рейл, Cmd+K, счётчик app_opens) сделана. Раздел «Чтение» работает целиком:
загрузка EPUB/FB2, читалка с прогрессом и «слово в контексте» (офлайн-словарь en-ru,
«В словарь» → lexemes). Раздел «Карточки»: FSRS-повторение и экран `/cards`
(две карточки на слово, дневной лимит новых, три режима — самооценка, выбор, «своими словами»).
Раздел «Словарь» (`/dictionary`): список слов/чанков со статусами и счётчиками,
ручное добавление с дедупликацией, поиск/фильтры/сортировка, правка перевода и удаление.
Этап 2: LLM-шлюз (`llm`) и занятия с репетитором (`/chat`, `/chat/:id`, профиль
ученика, ответ потоком SSE) — выложены на LXC и приняты живьём 2026-12-11; там же
приняты настройки с выбором моделей, лексика из занятия и перевод фрагмента в читалке.
Следующий шаг — этапы 3+ по `40-scope.md` — `90-state.md`.
Продолжи с раздела «Следующий шаг» в 90-state.md.
По завершении обнови 90-state.md (состояние) и 50-risks-and-questions.md (журнал, риски).
LLM-трафик — только через прокси VPN-gateway (D27), РФ-посредники запрещены.
```

## Где искать детали

| Что | Файл |
|---|---|
| Факты стенда (CT, IP, ZT, сертификаты, бэкапы), процедуры, деплой | `70-runbook.md` |
| Решения и их обоснования (D1–D31) | `10-decisions.md` |
| Архитектура, модель данных, офлайн-механика | `20-architecture.md` |
| Этапы, приёмка, вне скоупа | `40-scope.md` |
| Риски, чек-листы, открытые вопросы, журнал | `50-risks-and-questions.md` |
| Правила интерфейса | `../../DESIGN.md` |
| Код: frontend / API / БД / auth / admin / env | `../areas/` (библиотека чтения — `../areas/books.md`, словарь/слово в контексте — `../areas/lexemes.md`, карточки — `../areas/cards.md`, занятия и профиль — `../areas/chat.md`, шлюз к LLM — `../areas/llm.md`, ошибки/прогресс/уровень — `../areas/errors.md`, сочинения — `../areas/essays.md`, упражнения — `../areas/exercises.md`) |
| Тесты и проверки | `../testing.md` |
