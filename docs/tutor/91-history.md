# 91 · История состояния (архив «До этого»)

Вынесено из `90-state.md` (было > 300 строк): здесь прежние блоки «Обновлён / До этого»,
чтобы «эстафетная палочка» оставалась короткой. Свежие записи — в начале `90-state.md`,
более ранние (2026-12-11 и раньше) — `92-history-earlier.md`, подробный журнал по датам —
`50-risks-and-questions.md`, задачи — `../tasks/done/`.

Читать при раскопках «когда и почему это появилось». Актуальное состояние — только `90-state.md`.

---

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

> До этого, 2026-12-13 — **на прод выложены все правки 12 декабря, модель общения на проде
> переключена, список моделей почищен**. Выложено по процедуре `70-runbook.md` §8
> (`rsync` + `docker compose up -d --build`, без git на сервере): в проде теперь быстрый уход
> с `429`, кулдаун модели 60 с, чистый каталог, а также настройки (модель общения в «Занятиях»,
> типографика, сводка вида), шапка с названием 16px и форма частых ошибок без обязательного
> примера. В `docker/env` на сервере (копия `env.bak.20261213-090227`) `LLM_MODELS` приведён
> к рабочим моделям: `nvidia/nemotron-3.5-super-vl:free`, `nemotron-3.5-lightning`, `nemotron-3-ultra-550b-a55b`,
> затем gemma запасом; `meta/muse-ember-1.1:free` убран. В `/settings` на проде модель общения
> была `google/gemma-4-31b-it:free` (429 у провайдера) — переключена на
> `nvidia/nemotron-3.5-super-vl:free` (`brain` уже был такой). Живая проверка после выкладки:
> `GET /api/llm/health` — `ok: true` (super-vl 2417 мс, lightning 371 мс, ultra 698 мс; обе gemma — `ok: false`/429),
> реплика в занятии — `model=nvidia/nemotron-3.5-super-vl:free status=ok ms=1368` против 5,4–6,4 с
> до выкладки; домен `/healthz` и `/login` — 200, контейнеры `healthy`, миграции 13/13,
> `ui:check:prod` — 2/2 без ошибок, `design:check:prod` — 0 критичных a11y (18 конфигураций;
> 6 «проблем» — известные замечания витрины `/design` и декоративные круги за экраном).
> Побочно: локальный стенд разработки живёт без ключа OpenRouter (`apps/backend/.env`,
> `OPENROUTER_API_KEY=`), поэтому занятия на нём падают сразу — это конфигурация стенда, не код;
> старый `LLM_MODELS` в этом файле (llama-3.3-70b/gemma-2-9b/qwen-2.5-72b) — все три `404` у провайдера.
> Следующая пачка задач заведена в `tasks/index.md` (этапы 4–6: продуктивное повторение,
> офлайн-повторения, сочинения). Контраст плейсхолдеров и `Esc` в подсказках тем
> (`01_placeholders_contrast_and_esc`) — сделаны, см. блок выше.
