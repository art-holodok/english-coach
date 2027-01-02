# 91 · История состояния (архив «До этого»)

Вынесено из `90-state.md` (было > 300 строк): здесь прежние блоки «Обновлён / До этого»,
чтобы «эстафетная палочка» оставалась короткой. Свежие записи — в начале `90-state.md`,
более ранние (2026-12-11 и раньше) — `92-history-earlier.md`, подробный журнал по датам —
`50-risks-and-questions.md`, задачи — `../tasks/done/`.

Читать при раскопках «когда и почему это появилось». Актуальное состояние — только `90-state.md`.

---

> До этого, 2026-12-24 — **этап 10, шаг 10.1 закрыт (D32); на прод выложено 2026-12-24**.
> Дневной набор упражнений (`mask`/`choice`/`typing`/`order`) переехал в «Карточки»
> четвёртым режимом `exercises` (`components/exercises/ExerciseFlow.vue`, сегмент режимов
> на `/cards`; счётчики и настройки карточек в этом режиме скрыты, очередь не запрашивается);
> `/exercises` — заглушка «Учебниковые упражнения» под 10.2 (`areas/exercises.md`, `areas/cards.md`).
> Приёмка вида `design-tester` — PASS: 0 ошибок консоли/запросов, 0 critical/serious a11y,
> `overflowX` 0 на `/cards` в режиме упражнений и на `/exercises`; эталоны `cards-1440-light`
> и `design-1440-light` пересозданы. e2e: `exercises-ui` — 9 кейсов, `cards-srs` — 4 кнопки
> режима; попутно починены ожидание скелетонов `aria-busy` в `design-surfaces` и локатор
> в `exercises-ui`. Полный прогон `npm run test:e2e` — **209 passed / 0 failed / 4 skipped**
> (13.5 мин; skipped — `wired`-ветки без модели: `planner-plan`, `essays`,
> `cards-production`, `reader-translation`). Выкладка 10.1 на прод — rsync + `compose up -d --build`
> (2026-12-24).
>
> До этого, 2026-12-24 — **этап 9 «Бэкапы + e2e» закрыт; прод обновлён 2026-12-24**.
> Внешний слой бэкапа — restic 0.18.0 на `pi-agent` (`scripts/backup-restic.sh`, cron `30 4 * * *`,
> retention 14 дней / 8 недель / 12 месяцев + `prune`) и ежемесячный тест восстановления
> `scripts/restore-test.sh` (снимок → `integrity_check` + счётчики ключевых таблиц → временный
> backend на чистом томе `--network none` → `GET /api/health`); процедуры — `70-runbook.md` §5–§6.
> Проверено вживую: снимок `dd83c1b1` (18 файлов, 249.7 KiB; репозиторий 1.3M), restore-test —
> `integrity_check=ok`, `migrations=16`, `error_events=12`, `/api/health` = `{"status":"ok"}`.
> Выкладка на прод (rsync + `compose up -d --build`): накатились `AddExercises`, `AddPlanner`,
> `AddReadingEvents` (всего 16, последняя `AddReadingEvents`), контейнеры `healthy`, `/healthz` = `ok`;
> на прод выложены этапы 6–9 целиком (сочинения, упражнения на чанках, план 8.1/8.2/8.3,
> чтение в плане, приоритеты навыков, бэкапы restic). Прод-приёмка 2026-12-24:
> `ui:check:prod` PASS; `design-check --auth` — 10 разделов (60 конфигураций) PASS;
> `/design` гостем был FAIL (401 + контраст) — исправлено (`ProfileForm` проп `demo` без
> `GET /api/progress`; `RatingButtons` без `opacity-80`, контраст ≥ 5.98:1; зоны ≥36×36
> на `/login`, `/reading`, `/design`), после выкладки правок ожидается PASS. Полный
> прогон e2e (`npm run test:e2e`) — **204 passed / 0 failed / 4 skipped** (13.2 мин; skipped —
> условные ветки без модели/деградации). Визуальные эталоны пересозданы 2026-12-24
> (`npm run test:visual` — 6 passed). Финальные точечные правки перед закрытием этапа 9:
> `today/Greeting.vue` — колонке текста `min-w-0 grow` (рамка маски не зависит от длины сводки,
> вид тот же); `design-visual.spec.ts` — `/cards` снимается со стабом очереди/снимка
> (`page.route` + клиентский переход, детерминированно от dev-БД), `settle` усилен;
> `planner-ui.spec.ts` — `waitForHydration` ждёт `useNuxtApp().isHydrating === false`;
> `planner.spec.ts` — устойчив к короткому чужому сочинению дня (вспомогательная база ≥40 слов,
> `essayPoints`), `error-tracking.spec.ts` удаляет легаси-сочинение. Детали хвоста —
> `70-runbook.md` §8.
>
> До этого, 2026-12-21 — **приоритеты навыков в «Плане»** (`plan_skill_priorities`, D35):
> в анкете `settings.planner.plan` поле `focus` удалено, вместо него `skills`:
> `vocabulary|grammar|speaking|writing|reading|listening`, каждое целое `0..10` (0 — «не сейчас»,
> 10 — «очень хочу»), санитизация при чтении (битое → 0, старый `focus` игнорируется, миграция не
> нужна); `PATCH /api/planner/plan` — `skills` частично, `400` с русскими сообщениями, старый
> `focus` whitelist’ом → `200` и игнор. Микс из приоритетов — чистая `skillsToMix` (доля = балл /
> сумма измеримых; `vocabulary→cards`, `grammar→exercises`, `speaking→chat`, `writing→essays`,
> `reading→reading`; **у `listening` модуля нет** — в микс не входит; сумма 0 → нули), округление
> наибольшими остатками вынесено в `allocateShares` (общее с `normalizeProposalMix`);
> `prioritySkills` (топ-2, включая аудирование) — для `planGoalLine`. `propose` получает все 6
> навыков + «Доли по приоритетам»; контракт ответа не менялся. `skills` **не затирают** цель
> (`settings.mix`), цель меняет только `PATCH /api/planner/goal`. Фронт: новый
> `components/plan/SkillsPanel.vue` («Приоритеты», степпер −/+ 36×36, aria), `PlanSurvey.vue` —
> приоритеты вместо «Что важнее», `GoalForm.vue` — ручной ввод баллов и долей убран, цель
> показывается «Сегодня N % от цели дня» + `UProgress`, кнопки «Полегче»/«Амбициознее» (±20 %),
> `ProposalCard.vue` — без «Интенсивности в день»; `/design` обновлена. e2e: `planner-plan.spec.ts`
> и `planner-ui.spec.ts` переписаны (`helpers/fake-llm.ts` — `FakeLlmHit.text`); прогон 4 спек —
> 40 passed / 4 skipped (модельные ветки propose — с `LLM_BASE_URL=http://127.0.0.1:4010/v1`),
> `tsc`/`vue-tsc` чистые. Детали — `areas/planner.md`.
>
> До этого, 2026-12-21 — **чтение в «Плане»** (`plan_reading_activity`, модуль `reading`):
> `PLANNER_MODULES` = 6 (`reading` — дочитанная глава = 2 балла из журнала `reading_events`,
> миграция `1797500000000-AddReadingEvents`, пишет `BooksService.saveProgress` при переходе главы
> вперёд), `PLANNER_MIX_MODULES` = 5 (с чтением), `useActivityTime('reading')` на `/reading/:id`,
> `POST /api/planner/time` принимает `reading`; демо `/design` обновлено; e2e `planner`/
> `planner-plan`/`planner-ui` расширены — 35 passed / 0 failed / 3 skipped.
>
> До этого, 2026-12-16 — **этап 8.2 «Репетитор-планировщик»** (`08.2_planner_tutor`, D34):
> анкета `settings.planner.plan`, `GET/PATCH /api/planner/plan`, `POST /api/planner/plan/propose`
> (только черновик), `drift` в `/stats`, строка о цели в промпте (`planGoalLine`), UI на `/plan`.
> Ранее (2026-12-14): этап 8.1 (`08.1_planner_activity`, D33), решение D32, экран упражнений
> (`07_exercises_screen_ui`) — в `areas/*`, `10-decisions.md` и в `90-state.md`.
>
> До этого, 2026-12-14 — **этап 8.1 «Планировщик»: интенсивность и время, цель, экран `/plan`**
> (`08.1_planner_activity`, D33). Интенсивность (баллы усилия) сервер считает из уже
> существующих таблиц модулей (`planner/planner.intensity.ts`: карточка `self`/`choice` 1,
> `production` 3, задание упражнения 2, попытка отработки 2, реплика ученика 1, сочинение
> 0.15 за слово с полом 3 и потолком 30; вес не зависит от правильности ответа). Время
> действий измеряет клиент (`useActivityTime`: видимая вкладка, без простоя >60 с, флаш не
> чаще раза в 30 с и на уходе через `sendBeacon`, буфер 1800 с, офлайн — сброс) и присылает
> в новую таблицу `planner_activity_time` (миграция `1797400000000-AddPlanner`, агрегат
> «день + модуль»). Ручки под JWT: `GET /api/planner/stats` (сегодня, 7 дней с `byModule`,
> `streak`, `daysWithoutStudy`, `opens` D25 отдельной строкой), `POST /api/planner/time`,
> `GET/PATCH /api/planner/goal`. Цель — секция `settings.planner` (`dailyIntensity` 0..500,
> `0` = не задана; `mix` по 4 модулям, сумма 0 или 100), `planner_items` не заводится.
> Фронт: `/plan` (`pages/plan/index.vue`: Сегодня / Итоги / Неделя / Микс / Цель, скелетон,
> ошибка + «Повторить», «Пока тихо»), `components/plan/{WeekIntensity,GoalForm}.vue`,
> `utils/planner.ts`; пункт «План» в рейле включён (`soon` снят) — все 8 разделов активны;
> секция «План» на витрине `/design`. e2e: `planner` (API) и `planner-ui` (UI на стабах),
> `/plan` добавлен в `page-titles` и `shell-rail`. Детали — `areas/planner.md`.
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

> До этого, 2026-12-13 — **продуктивное повторение, экран** (`03_cards_production_review_ui`, D26).
> Третий режим `production` в `composables/useCardsMode.ts` (cookie `cards-mode`, SSR без прыжка);
> `CARDS_MODE_OPTIONS` — один источник подписей для сегмента и витрины `/design`. Переключатель
> режима на `/cards` — сегмент из трёх кнопок-пилюль (`role="group"`, `aria-pressed`, `size="lg"`)
> вместо свитча: два свитча на один взаимоисключающий выбор могли бы включиться вместе — правило
> записано в `DESIGN.md` §5, старый эталон «компактный свитч на `/cards`» убран.
> Ход повторения — `components/cards/ProductionAnswer.vue`: `UTextarea` «Ваше определение своими
> словами» (≤2000, счётчик), `Enter` — «Проверить», `Shift+Enter` — перенос; `ReviewCard` получил
> `contextOnFront` (слово + контекст, оборот скрыт). Разбор: близость **словами**
> (`closenessLabel`: «по смыслу верно» / «частично верно» / «не про то»), `feedback`, ошибки
> строкой «тема · как было → как надо» (подписи — `GET /api/progress/topics`, без справочника — код).
> `CardsRatingButtons` показывает предложение модели предвыбранной кнопкой «Подтвердить: X» и три
> остальные оценки; итог — `POST /api/reviews` с `mode='production'`, `answer` и `llmRating` только
> при расхождении. Лимит: `productionRemaining === 0` → «Продуктивных повторов на сегодня не
> осталось — N из N» и кнопки переключения режима; `429 production_limit` перехватывается отдельно
> (не «ошибка сервера»). Деградация `503`/`llm_unavailable` — алерт «Репетитор сейчас недоступен»,
> текст ответа сохраняется, отправка повторяется. `answer`/`grade` живут на странице и сбрасываются
> при смене карточки; правка текста после проверки даёт подсказку «Ответ изменился» (хвостовые
> пробелы разбор не устаревают).
> e2e: новая `cards-production-ui.spec.ts` (4 кейса на `page.route`-стабах: ответ → разбор →
> подтверждение, переоценка, лимит, деградация; клавиатура поля — в первом), UI-часть
> `cards-srs.spec.ts` приведена к сегменту.
> Доки: `areas/{cards,frontend-structure}.md`, `DESIGN.md` §5, `testing.md`, `context-index.md`,
> `tutor/10-decisions.md` (D26).
> Код: `pages/cards/index.vue`, `components/cards/{ProductionAnswer,RatingButtons,ReviewCard}.vue`,
> `composables/useCardsMode.ts`, `utils/{cards,progress}.ts`, `pages/design.vue`.

> До этого, 2026-12-13 — **продуктивное повторение, бэкенд** (`02_cards_production_grading`, D26).
> Новая ручка `POST /api/reviews/production` (JWT) `{ cardId, answer }` → `200`
> `{ suggestedRating, closeness 0..1, feedback, errors[{ topicCode, excerpt, correction, confidence }] }` —
> только **предложение** модели: в FSRS и `reviews` ничего не пишет (решение за владельцем).
> Контракт с моделью целиком — `apps/backend/src/cards/production.prompt.ts`: промпт «смысл
> важнее формы» (синоним/парафраз → `good`/`easy`, опечатка → не `again`), мягкая Zod-схема
> и пост-обработка (неизвестный `fsrs_rating` → `again`, `closeness` зажимается, `feedback` ≤300,
> ≤3 ошибки, `topicCode` только из `error_topics`, `excerpt` вырезается **из ответа владельца**,
> `correction` ≤200, дубли схлопываются). Модель — `settings.llm.brain`, `temperature: 0`,
> `maxTokens: 400`, `purpose: 'review_production'`; заготовка разбора живёт в памяти 2 ч (≤200 шт.),
> чтобы «проверить» и «поставить оценку» обошлись одним вызовом.
> Право переоценки: `POST /api/reviews` с `mode='production'` пишет итоговую оценку владельца и
> `reviews.llm_rating` (новая nullable-колонка, миграция `1797000000000-AddReviewLlmRating` +
> индекс `(mode, reviewed_at)`), FSRS применяется один раз. Ошибки продукции уходят в
> `error_events` сразу (`DistillService.recordErrors`, `source='review'`, `sourceId`=id оценки),
> фоновый `enqueue` остаётся страховкой — дублей не даёт тот же `excerptHash`. Дневной лимит
> `settings.cards.productionPerDay` (дефолт 5, 0..50, `0` = выключено, битое → дефолт):
> `GET /api/cards/queue` отдаёт `productionPerDay`/`productionRemaining` (одним SQL),
> при исчерпании **обе** ручки — `429 production_limit`. Без модели — `503` с русским текстом,
> узнавание не затронуто.
> e2e: новая спека `cards-production.spec.ts` (9 API-кейсов; 3 модельных требуют фейкового
> провайдера — `e2e/tests/helpers/fake-llm.ts` + `LLM_BASE_URL=http://127.0.0.1:4010/v1`),
> в `cards-srs.spec.ts` — `hideDevOverlay()` (dev-бейдж Nuxt перехватывал клик по «Далее»).
> Доки: `areas/{cards,backend-api-structure,backend-modules,errors,llm,database-entities,database-entities-learning,database-structure,env-vars}.md`,
> `testing.md`, `tutor/{10-decisions,30-ai-and-agents}.md`.
> Код: `cards/{cards.service,cards.controller,cards.module,production.prompt}.ts`, `cards/dto/*`,
> `cards/entities/review.entity.ts`, `errors/distill.service.ts`, `settings/*`, миграция.
> **Экран продукции тогда ещё не был сделан** — его сделала `03_cards_production_review_ui` (см. блок выше).

> До этого, 2026-12-13 — **контраст плейсхолдеров и «два `Esc`» в подсказках тем**
> (`01_placeholders_contrast_and_esc`): плейсхолдеры полей давали 2.63:1 в светлой теме и
> 3.74:1 в тёмной (норма `DESIGN.md` §2 — 4.5:1). Правка — слой роли, а не компонентов: токен
> `--ui-text-dimmed` в `main.css` теперь `slate-600` (светлая, 7.58:1 на панели, ≥ 6.78:1 на
> остальных светлых поверхностях) и `slate-400` (тёмная, 6.79:1 на своём фоне поля, минимум
> 5.52:1 на `surface-row`); на наборах `fill-pine`/`fill-plum` роль поднята до `slate-300`
> (там же, где `--ui-text-muted`). Основной текст и `--ui-text-muted` не тронуты —
> плейсхолдер остался приглушённым. В форме профиля (`ProfileForm.vue`) добавлена `Esc`-ловушка:
> при открытом списке тем `Esc` гасится на поле (`preventDefault` + `stopPropagation`) и
> закрывает только список, панель — вторым нажатием; стрелки/`Enter` не затронуты.
> e2e: `settings.spec.ts` +1 кейс (контраст плейсхолдера в двух темах — палитра команд и пустое
> поле витрины `/design`, через `getComputedStyle(el, '::placeholder')`, плюс контроль, что
> значение поля и `text-muted` остались AA), `chat-sessions-profile.spec.ts` +1 кейс («два `Esc`»);
> итого в спеках 9 и 13 кейсов.
> Доки: `DESIGN.md` §2/§3/§6.1/§8, `areas/frontend-structure.md`, `areas/chat.md`, `testing.md`.
> Код: `apps/frontend/app/assets/css/main.css`, `apps/frontend/app/components/chat/ProfileForm.vue`,
> `e2e/tests/{settings,chat-sessions-profile}.spec.ts`.


---

## Статус этапов на 2027-01-02 — полная таблица (перенесено из `90-state.md`)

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
| Этап 8 «Планировщик» — шаг 8.1: интенсивность и время, цель, экран `/plan` (D33) | ✅ 2026-12-14 (`08.1_planner_activity`): модуль `planner` (`planner.intensity.ts` — веса и чистые функции дней, SQL-агрегаты по `reviews`/`exercise_attempts`/`drill_attempts`/`essays`/`session_messages`), таблица `planner_activity_time` (миграция `AddPlanner`), `GET /api/planner/stats`, `POST /api/planner/time`, `GET/PATCH /api/planner/goal` (цель — секция `settings.planner`), экран `/plan` (`components/plan/*`), замер времени `useActivityTime` на пяти экранах, пункт «План» в рейле включён, секция «План» на `/design`; e2e `planner` + `planner-ui`. Детали — `areas/planner.md` |
| Этап 8 «Планировщик» — шаг 8.2: репетитор-планировщик (D34) | ✅ 2026-12-16 (`08.2_planner_tutor`): анкета `settings.planner.plan` (`GET/PATCH /api/planner/plan`), предложение плана моделью (`POST /api/planner/plan/propose`, `purpose: planner_plan`, черновик), `drift` в `/stats`, строка о цели в промпте, UI на `/plan` (`PlanSurvey`, `ProposalCard`, `GoalForm.draft`, дрейф-баннер), витрина `/design`; e2e `planner-plan` + расширен `planner-ui` (42 passed / 0 failed / 3 skipped). На прод выложено 2026-12-24 |
| Чтение в «Плане» (`plan_reading_activity`, модуль `reading`) | ✅ 2026-12-21: модуль `reading` в интенсивности (дочитанная глава = `READING_CHAPTER_POINTS` = 2), журнал `reading_events` (миграция `1797500000000-AddReadingEvents`, `ReadingEventEntity`; пишет `BooksService.saveProgress` при переходе главы вперёд), `PLANNER_MODULES` = 6, `PLANNER_MIX_MODULES` = 5 (с чтением), `POST /api/planner/time` принимает `reading`, `useActivityTime('reading')` на `/reading/:id`, поле «Чтение» в форме цели, демо `/design`; e2e `planner` + `planner-plan` + `planner-ui` расширены (35 passed / 0 failed / 3 skipped). На прод выложено 2026-12-24 |
| Приоритеты навыков в «Плане» (`plan_skill_priorities`, D35) | ✅ 2026-12-21: в `settings.planner.plan` `focus` → `skills` (6 навыков `0..10`, санитизация → 0, `focus` игнорируется); `PATCH /api/planner/plan` — `skills` частично, русские `400`, старый `focus` — whitelist `200`; `skillsToMix`/`allocateShares`/`prioritySkills`, аудирование без модуля; `propose` получает все 6 навыков и «Доли по приоритетам»; `planGoalLine` — приоритеты; фронт: `SkillsPanel.vue`, `GoalForm.vue` без ручного ввода («Полегче»/«Амбициознее» ±20 %), `ProposalCard.vue` без баллов; e2e `planner-plan`/`planner-ui` переписаны — 40 passed / 4 skipped. На прод выложено 2026-12-24 |
| Этап 9 «Бэкапы + e2e» | ✅ закрыт 2026-12-24: внешний restic 0.18.0 на `pi-agent` (`scripts/backup-restic.sh`, cron `30 4 * * *`, retention 14 дней / 8 недель / 12 месяцев + `prune`) и ежемесячный `scripts/restore-test.sh` (cron `0 5 1 * *`, проверка на чистом томе), e2e по разделам (`docs/testing.md`); полный прогон `npm run test:e2e` — 204 passed / 0 failed / 4 skipped (13.2 мин; skipped — условные ветки без модели/деградации). Проверено вживую: снимок `dd83c1b1` (18 файлов, 249.7 KiB; репозиторий 1.3M), `integrity_check=ok`, `migrations=16`, `error_events=12`, `/api/health` = `{"status":"ok"}`. Детали — `70-runbook.md` §5–§6 |
| Этап 10 «Упражнения» — шаг 10.1: перенос примитивов в «Карточки» (D32) | ✅ закрыт 2026-12-24: дневной набор упражнений — четвёртый режим `exercises` на `/cards` (`components/exercises/ExerciseFlow.vue`), `/exercises` — заглушка под 10.2 (пункт рейла остался, описание «Учебниковые упражнения (Мёрфи)»); приёмка вида PASS (0 ошибок, axe 0 critical/serious, overflowX 0), эталоны `cards-1440-light`/`design-1440-light` пересозданы; e2e `exercises-ui` 9 кейсов, `cards-srs` 4 кнопки; полный прогон 209 passed / 0 failed / 4 skipped; на прод выложено 2026-12-24 |
| Этап 10 «Упражнения» — шаг 10.2: учебниковые упражнения (Мёрфи) (D32) | ✅ закрыт 2026-12-24: `/exercises` — библиотека (счётчики попыток, удаление), `/exercises/new` — вставка текста и разбор моделью с предпросмотром (typing при пустом банке, drag/тап при непустом), `/exercises/:id` — прохождение, разбор ошибок и итог; секция на `/design`; приёмка `design-tester` PASS (0 ошибок, axe 0 critical/serious, overflowX 0 на `/exercises`, `/exercises/new`, `/exercises/:id` bank/typing, `/design`; контраст алертов `variant="outline"` 5.07:1); e2e `textbook-exercises-ui` (9 кейсов), `exercises-ui` (8), `page-titles` +вложенные экраны, `waitForHydration` (`isHydrating === false`); полный прогон 232 passed / 0 failed / 5 skipped; выложено на прод 2026-12-24 (`AddTextbookExercises`) |
| Этап 10 «Упражнения» — шаг 10.3: конструктор сценария (D32) | ✅ закрыт 2026-12-31: `ScenarioExercisesModule` (`propose` через LLM `scenario_build`, `chunk_grade`, идемпотентная попытка, деградация модели без 500), лексемы+карточки, `error_events`, темы в промпте репетитора, +3 балла в «План»; `/exercises/constructor`, `/exercises/scenario/:id`, секция «Сценарии» на `/exercises`, блок на `/design`; e2e 17 passed / 1 skipped, design-check 6/6 без проблем; **выложен на прод 2027-01-02** (коммит `01771ef`; `/exercises/constructor` = 200) |
| Этап 12 «Голос» — шаг 12.2: озвучка ответов локальным Piper (D24) | ✅ 2027-01-02: `POST /api/speech/tts` (JWT, `audio/wav`, кэш wav с `X-TTS-Cache`, Piper `--length-scale 1/speed`, 400/502/503, русские тексты), `settings.speech.ttsSpeed` (0.7..1.3, шаг 0.05, `/settings` → «Голос»); переключатель «Озвучка» в шапке `/chat/:id` (localStorage) + автоозвучка после SSE, кнопка «Озвучить» 36×36 у ответа, «Стоп»/новое сообщение/уход глушат, тихий тост при ошибке; блок «Озвучка» на `/design`; голос `en_US-ryan-high` + `piper-tts==1.9.3` в образе (`scripts/fetch-piper-voice.mjs`, `Dockerfile.backend`), `TTS_ENABLED=true` в `docker/env`. Тесты: e2e `tts` (заглушка `fake-piper.sh`) + `chat-tts`, unit `useSpeechOutput`/`tts-validation`; живьём на стенде: wav 174 КБ, 4.04 с, синтез 2.6 с, STT Groq совпал. **выложено на прод 2027-01-02** (живой синтез на проде: 159 276 байт, 3.61 с, 2.6 с синтеза, повтор `hit`; обратный STT совпал) |
| Этап 12 «Голос» — шаг 12.3: голосовой режим в чате (D24) | ✅ 2027-01-02: два вида по решению владельца — меню «Голосовой режим» в шапке `/chat/:id` → «С чатом» (лента видна, вместо композера `VoiceChatPanel`: мини-`VoiceOrb` 80px, статус `aria-live`, «Настройки голоса», крестик/`Esc`; распознанный текст автоотправляется через `useChatStream` и виден в ленте, ответ приходит текстом и озвучивается) и «Без чата» (`/voice/:id`, полноэкранный, `layout:false`, `VoiceOrb` ≤320px, `prefers-reduced-motion`); `useVoiceSession` (цикл idle→listening→transcribing→thinking→speaking→listening, barge-in, пустой текст, ошибки шагов, 503 TTS → «Озвучка недоступна» без озвучки; `sendMessage`/`abortMessage` для переиспользования ленты/SSE), probe-стоп-слова ~8 с, `settings.speech.stopWords` (дефолт 8 фраз, ≤20 × ≤40 символов), панель «Настройки голоса», ползунок `ttsSpeed` на `/voice/:id`; кнопка скорости в шапке `/chat/:id` (`1.00×`, поповер-ползунок 0.7–1.3/0.05 → `PATCH /api/settings { speech: { ttsSpeed } }`, ошибка → тост), применяется к ручной/авто/голосовой озвучке. Тесты: unit `useVoiceSession`/`stopWords`/`stop-words-validation`, UI e2e `voice-mode.spec.ts` + `chat-voice-mode.spec.ts`; доки `DESIGN.md` §5, `areas/speech.md`, `areas/chat.md`, `frontend-structure.md`. **Выложено на прод 2027-01-02** (коммит `01771ef`, `/voice/:id` и меню в шапке чата в проде) |

Кроме оболочки есть **восемь** рабочих разделов продукта — **«Чтение»** (`/reading`),
**«Карточки»** (`/cards`), **«Упражнения»** (`/exercises`), **«Словарь»** (`/dictionary`),
**«Занятия»** (`/chat`), **«Сочинения»** (`/essays`) и **«План»** (`/plan`) — все пункты
рейла активны (последним включён «План», `soon` снят).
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
и идемпотентна по `attemptId`. Учебниковые упражнения (`/exercises`, шаг 10.2):
текст из учебника разбирается моделью в пункты с пропусками, сохраняется в библиотеку,
проходится на экране (ввод текста или банк слов с drag/тапом), проверка на сервере,
разбор и итог. Учёт ошибок и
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
**`docs/areas/chat.md`**, **`docs/areas/errors.md`**, **`docs/areas/essays.md`**,
**`docs/areas/exercises.md`**, **`docs/areas/textbook-exercises.md`** и **`docs/areas/planner.md`**; данные —
`docs/areas/database-entities.md`/`docs/areas/database-entities-learning.md`, эндпоинты — `docs/areas/backend-api-structure.md`.
План: интенсивность (баллы усилия — карточка 1/3, задание 2, отработка 2, реплика 1,
сочинение 0.15 за слово, дочитанная глава 2) считается на сервере, время меряет клиент; на `/plan` —
день против цели, неделя с двумя показателями, серия дней, дни без занятий, счётчик открытий
(D25) отдельной строкой, микс разделов, анкета с приоритетами навыков (шкала 0..10), предложение плана
репетитором (только черновик), дрейф-подсказка и цель по-человечески (прогресс в %, без ручного
ввода баллов и процентов).

## Запись из 90-state от 2027-01-02 (перенесено)

> Обновлён: **2027-01-02** — **шаг 12.3 «Голосовой режим в чате» (D24) + шаг 12.2 «Озвучка ответов» приняты и выложены на прод** (той же выкладкой уехал и шаг 10.3).
> Голосовой режим двух видов: меню «Голосовой режим» в шапке `/chat/:id` → **«С чатом»** (лента видна,
> вместо композера панель `VoiceChatPanel`: мини-`VoiceOrb` 80px, статус `aria-live`, «Настройки голоса»,
> крестик/`Esc`; распознанный текст автоотправляется и виден в ленте, ответ приходит текстом и озвучивается)
> и **«Без чата»** — `/voice/:id` (большой круг, без ленты). Цикл hands-free (тап → запись → транскрибация →
> автоотправка в занятие → озвучка → снова запись), barge-in, probe-стоп-слова (~8 с, 429 → деградация),
> `settings.speech.stopWords` (≤20 фраз × ≤40 символов) и `ttsSpeed`; рядом с «Озвучкой» в шапке — кнопка
> скорости (`1.00×`) с поповером-ползунком → `PATCH /api/settings`.
> Тесты: unit `useVoiceSession`/`stopWords`/`stop-words-validation`, UI e2e `voice-mode.spec.ts` + `chat-voice-mode.spec.ts`;
> `POST /api/speech/tts` синтезирует ответ в wav (кэш с `X-TTS-Cache`), в чате — переключатель «Озвучка» в шапке
> (localStorage, автоозвучка после SSE), кнопка «Озвучить» 36×36 у ответа и «Стоп»/новое сообщение/уход глушат звук;
> скорость 0.7–1.3 (шаг 0.05) — `/settings` → «Голос» (`settings.speech.ttsSpeed`); блок «Озвучка» на `/design`.
> Тесты 12.2: e2e `tts` (с заглушкой `fake-piper.sh`) и `chat-tts` (5 UI), unit `useSpeechOutput`/`tts-validation`.
> Детали — `areas/speech.md`; выкладка — пересборка frontend/backend (`piper-tts==1.9.3` + голос в образе) и `TTS_ENABLED=true` в `docker/env`.
> **Выложено на прод 2027-01-02** (коммит `01771ef`, пересборка frontend/backend, миграций нет): контейнеры healthy,
> `/healthz` = ok; `settings.speech` на проде — дефолт (`ttsSpeed: 1`, 8 стоп-фраз), PATCH с 21 фразой → 400
> («speech.stopWords: не больше 20 фраз»); страницы `/chat/7` и `/voice/7` — 200 (`Голосовой режим · Hello. · English Coach`);
> `ui:check:prod` exit 0; `design:check:prod` — 18 конфигураций, 0 critical/serious a11y, 0 ошибок консоли (замечания только
> на `/design` — штатно). Живая голосовая приёмка (микрофон/слух, 3–4 реплики, стоп-слово голосом) — за владельцем.
>
> До этого, 2026-12-31 — **этап 10 закрыт: шаг 10.3 «Конструктор сценария» принят (D32); выложен на прод 2027-01-02**.
> Владелец описывает методику словами и даёт материал → `POST /api/scenario-exercises/propose`
> собирает моделью черновик на одних и тех же предложениях (`bank_fill` → `chunk_pick` →
> `chunk_gap`) → предпросмотр → сохранение → прохождение с точной и семантической (LLM
> `chunk_grade`) проверкой; незнакомые чанки уходят в словарь и карточки, неверные ответы — в
> журнал ошибок, темы сценария — в промпт репетитора, попытка — в «План» (+3 балла модуля
> `exercises`). Экраны `/exercises/constructor`, `/exercises/scenario/:id`, секция «Сценарии» на
> `/exercises`, блок на `/design`. Детали — `areas/scenario-exercises.md`.
> `npm run typecheck` и `npm run build` — зелёные; новые e2e `scenario-exercises` (API, 12) и
> `scenario-exercises-ui` (UI, 6) — 17 passed / 0 failed / 1 skipped; `design-check --auth` на
> `/exercises`, `/exercises/constructor`, `/exercises/scenario/:id` (390/1440, светлая) — 6/6 без
> проблем (0 ошибок консоли, 0 critical/serious axe, overflowX 0). Полный `npm run test:e2e` не
> прогонялся; `design-visual` даёт 3 падения (245–253 px, 0.01%) на `/` 1440 и `/cards` 1440 —
> дрейф даты в шапке, эталоны не пересоздавались.
>
> До этого, 2026-12-24 — **шаг 10.2 закрыт** (учебниковые упражнения Мёрфи: `/exercises`,
> `/exercises/new`, `/exercises/:id`, выложено на прод) — детали в `areas/textbook-exercises.md`,
> `areas/exercises.md`, `91-history.md`.
>
> До этого, 2026-12-24 — **шаг 10.1 закрыт** (перенос примитивов в «Карточки») — полная запись в `91-history.md`.
>
> До этого, 2026-12-24 — **этап 9 «Бэкапы + e2e» закрыт, прод обновлён этапами 6–9** (restic,
> restore-test, прод-приёмка) — полная запись вынесена в `91-history.md`.
>
> До этого (2026-12-21) — **чтение в «Плане»** (`plan_reading_activity`) и **приоритеты навыков**
> (`plan_skill_priorities`, D35) — полные записи вынесены в `91-history.md`.
>
> Этот файл — «эстафетная палочка»: читать первым после `README.md`. Здесь только состояние и следующий шаг.
> Факты стенда, процедуры и траблшутинг — `70-runbook.md`. История сессий — журнал в `50-risks-and-questions.md`.
