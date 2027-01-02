# Frontend Structure (Nuxt 4 SSR)

**Оглавление** (читать по разделам: `grep -n '^## ' файл` → `sed -n 'A,Bp'`):

- Описание
- Структура
- PWA (установка на телефон + офлайн)
- Счётчик открытий приложения
- Дизайн-система — где что лежит
- Роуты (file-based, history)
- Оболочка приложения (layout `app`, рейл, палитра команд)
- Макет `/preview` (примерка вида)
- API-клиент (useApi)
- Auth Flow (cookie-based, httpOnly + visible-флаг)
- Брендинг (SSR-safe)
- Тема (без FOUC)
- Composables: SSR-правила (module-level → keyed-singleton)
- Данные + loading (паттерн)
- Runtime config
- Порты и env-файлы (.env.local)
- Команды
- Common issues

## Описание

Nuxt 4 (Vue 3 + Nitro-сервер, SSR, history-роутинг) + **Nuxt UI v4** (Tailwind 4). Публичная страница (`/`)
рендерится на сервере: счётчик пользователей и брендинг приходят в HTML с сервера
(через `useAsyncData` + `useHead`). Админка: `/admin` (CRUD пользователей) и
`/admin/files` (управление файлами в S3), `/design` — витрина компонентов.
Раздел «Чтение»: `/reading` (библиотека книг) и `/reading/:id` (читалка) —
подробности в `docs/areas/books.md`; слово в контексте (словарь и поповер) —
`docs/areas/lexemes.md`. Раздел «Карточки»: `/cards` (экран повторения, четыре режима
— `self`/`choice`/`production`/`exercises`) — `docs/areas/cards.md`; раздел «Словарь»: `/dictionary` (список слов, ручное
добавление, правка, удаление) — `docs/areas/lexemes.md`; раздел «Занятия»:
`/chat` (список занятий) и `/chat/:id` (чат с репетитором, стриминг ответа,
панель профиля: уровень в ней — только для чтения, D29, правится цели/ошибки/методика;
в частых ошибках достаточно темы, а поле «Тема» — autocomplete с подсказками из журнала) — `docs/areas/chat.md`.
Раздел «Сочинения»: `/essays` (список) и `/essays/:id` (текст, автосохранение, отправка
на разбор, разбор и слова из сочинения) — `docs/areas/essays.md`.
Раздел «Упражнения»: `/exercises` — библиотека учебниковых упражнений
(Мёрфи, шаг 10.2b, D32; `docs/areas/textbook-exercises.md`) и секция «Сценарии»
конструктора (шаг 10.3, D32; `/exercises/constructor`, `/exercises/scenario/:id`,
`docs/areas/scenario-exercises.md`); дневной набор на примитивах `mask`/`choice`/`typing`/`order` —
четвёртый режим «Карточек» (`ExerciseFlow`) — `docs/areas/exercises.md`.
Раздел «Настройки»: `/settings` (повторение, режимы занятий, голос/скорость озвучки, модели LLM, аккаунт, сводка вида
+ вход в панель вида) —
без отдельного doc-файла: данные и API — `docs/areas/cards.md`/`chat.md`/`llm.md`, на этой
странице только их общий экран.
Авторизация — JWT в httpOnly cookie (`auth_token`), обратно-совместимая с Bearer.

Frontend — отдельный сервис на порту **3000** (edge, за nginx-proxy). Backend
(Nest) — на **3001** (внутренний API); Nuxt проксирует `/api/**` → backend
через `routeRules`. Порты — дефолты; в dev переопределяются через `PORT` в
`.env.local` соответствующего сервиса (см. «Порты и env-файлы», без правок кода).

## Структура

```
apps/frontend/                  # Nuxt 4: код приложения в app/, server/ и public/ — в корне
├── nuxt.config.ts              # modules (@nuxt/ui), runtimeConfig, colorMode, icon, порт dev-сервера
├── tsconfig.json               # extends .nuxt/tsconfig.json
├── app/
│   ├── app.vue                 # Корень: брендинг (useHead) + ThemeBackdrop + NuxtLayout/NuxtPage (обёртка `isolate`)
│   ├── app.config.ts           # Смысловой слой дизайн-системы: роли цветов + дефолты компонентов
│   ├── assets/css/main.css     # Токены (@theme static) + наборы вида продукта: шрифты, палитра Radix Colors, радиусы,
│   │                           #   заливка поверхностей и плотность, фоны/узоры, 5 акцентов, 4 шрифта
│   ├── assets/css/mock.css     # Макетный слой /preview: импортируется страницей (в продукте не подключается)
│   ├── pages/
│   │   ├── index.vue           # Раздел «Дашборд» (`/`): гостю — публичная карточка (SSR user count), вошедшему — дашборд по макету (components/today/*); `title` вкладки — «Дашборд · <бренд>»
│   │   ├── login.vue           # Форма входа (middleware: guest)
│   │   ├── design.vue          # Витрина компонентов и состояний (эталон вида; секция «Учебниковые упражнения» — пропуск-инпут, банк и слоты, разбор)
│   │   ├── preview.vue         # Макет оболочки + панель примерки вида (см. «Макет /preview»)
│   │   ├── reading/
│   │   │   ├── index.vue       # Библиотека книг: карточки, загрузка, удаление
│   │   │   └── [id].vue        # Читалка: глава, оглавление, настройки, прогресс, поповер слова
│   │   ├── cards/
│   │   │   └── index.vue       # Экран повторения: счётчики дня, карточка, четыре режима (сегмент; в «Упражнениях» — `ExerciseFlow`), лимит, офлайн-режим (снимок + outbox, D23)
│   │   ├── exercises/
│   │   │   ├── index.vue       # Библиотека учебниковых упражнений (10.2b, D32): карточки из `GET /api/textbook-exercises` (title/source, бейдж `bank`/`typing`, «N пунктов · M пропусков», попытки/лучший %), пустое состояние с CTA, удаление с подтверждением в `UModal`
│   │   │   ├── new.vue         # Добавление: textarea ≤20 000 → «Разобрать» (`POST /parse`) → предпросмотр черновика (`TextbookDraftPreview`) → «Сохранить» (`POST /`) → `/exercises/:id`; ошибка модели — русский текст + «Повторить»
│   │   │   ├── [id].vue        # Прохождение: пропуски inline (`segments`), `typing` (`<input>` с aria «Пропуск N») или `bank` (чипы, тап «слово → пропуск», desktop HTML5 DnD, возврат тапом/`Backspace`), один `POST /:id/attempt` с `attemptId`, разбор (верно/неверно + эталон, итог «Верно N из M · P%»), «Ещё раз» (новый `attemptId`), «К списку»; ошибка сети — повтор с тем же `attemptId`; удаление с подтверждением
│   │   │   ├── constructor.vue # Конструктор сценария (10.3, D32): описание словами + материал (≤20 000) + опциональный выбор учебникового упражнения как источника предложений → «Собрать» (`POST /api/scenario-exercises/propose`, черновик) → предпросмотр (`ScenarioDraftPreview`) → «Сохранить сценарий» (`POST /`) → `/exercises/scenario/:id`; ошибка модели — русский текст + «Повторить»
│   │   │   ├── scenario/
│   │   │   │   └── [id].vue    # Прохождение сценария: шаг 1 `bank_fill` (банк слов тап/drag, «Проверить»), шаг 2 `chunk_pick` (чанки-кнопки, по умолчанию все отмечены, «Дальше»), шаг 3 `chunk_gap` (пропуски на месте отмеченных, ввод, «Проверить» → один `POST /:id/attempt` с `attemptId`), разбор с семантической оценкой и эталонами, итог «Верно N из M · P%», алерт недоступности семантики, «Ещё раз» (новый `attemptId`), «К списку»; ошибка сети — повтор с тем же `attemptId`
│   │   ├── dictionary/
│   │   │   └── index.vue       # Словарь: счётчики, поиск/фильтры в URL, строки с деталью, форма, удаление
│   │   ├── chat/
│   │   │   ├── index.vue       # Занятия: список, «Новое занятие», пустое состояние, настройки профиля
│   │   │   └── [id].vue        # Занятие: лента, композер (Enter/Shift+Enter, микрофон голосового ввода), «Стоп», тумблер «Разбор», автоскролл, ошибка + «Повторить», меню «Голосовой режим» («С чатом» / «Без чата»), панель `VoiceChatPanel` вида «С чатом» вместо композера, кнопка-поповер скорости речи
│   │   ├── voice/
│   │   │   └── [id].vue        # Голосовой режим «Без чата» (12.3): полноэкранный экран (`layout: false`), круг `VoiceOrb`, статус `aria-live`, скорость и «Настройки голоса»
│   │   ├── essays/
│   │   │   ├── index.vue       # Сочинения: список (тема, дата, статус, ошибки), пустое состояние, «Новое сочинение»
│   │   │   └── [id].vue        # Сочинение: тема/подсказка/объём, автосохранение черновика, отправка, опрос разбора, удаление
│   │   ├── progress/
│   │   │   ├── index.vue       # «Прогресс»: сводка навыков, неделя, счётчики, список тем, деталь темы
│   │   │   └── drill/
│   │   │       └── [topic].vue # Мини-отработка: по одному заданию, Enter — проверить/далее, итог
│   │   ├── plan/
│   │   │   └── index.vue       # «План» (этапы 8.1 + 8.2 + 8.3 + 9): сегодня/цель, дрейф-баннер, итоги (streak, дни без занятий, открытия), неделя с двумя показателями, микс из пяти разделов (с «Чтением»), анкета «Зачем вы учите язык» (приоритеты навыков 0..10, + карточка предложения → черновик цели), цель без ручного ввода (прогресс в % от цели, «Полегче»/«Амбициознее»); два `useAsyncData` (`planner-stats`, `planner-plan`)
│   │   ├── settings.vue        # «Настройки» (`/settings`): повторение, занятия (режим + модель общения), модели LLM, аккаунт, вид (один `useAsyncData`)
│   │   └── admin/
│   │       ├── index.vue       # Пользователи: UTable + форма (layout: admin)
│   │       └── files.vue       # Файлы S3: загрузка, фильтр, пагинация (layout: admin)
│   ├── layouts/
│   │   ├── default.vue         # Шапка публичных страниц (Nuxt UI: UButton, UColorModeButton)
│   │   ├── app.vue             # Оболочка: рейл 240/64 + шапка-панель + Cmd+K + «активность» (см. «Оболочка»)
│   │   └── admin.vue           # Сайдбар админки (sticky lg+, drawer на телефоне)
│   ├── components/
│   │   ├── AppCommandPalette.vue # Палитра команд: UModal + UCommandPalette (Cmd+K / Ctrl+K)
│   │   ├── SubpageHeader.vue   # Шапка вложенного экрана (одна на 8 экранов): стрелка назад (`backLabel`), `h1` 20px (`title`), слоты `eyebrow`/`meta`/`actions` и описание (DESIGN.md §5)
│   │   ├── ThemePanel.vue      # Панель «Настройки вида»: профили ≤ 3, набор (6 палитр), акцент из набора, узор, панели (сплошные/стекло + прозрачность 5–45%), шрифт (UPopover)
│   │   ├── ThemeBackdrop.vue   # Слой фона профиля (тонирование холста и узор палитры): fixed, -z-10, pointer-events-none
│   │   ├── WeekActivity.vue    # Виджет «Активность за неделю»: только представление, данные — пропом `stats`
│   │   ├── today/              # Главная по макету: Dashboard (данные), Greeting, Stats, Plan, Sessions, Word, WeakSpots
│   │   ├── reading/            # BookCard, UploadZone, ChapterList, SettingsPanel, TextBody, WordPopover
│   │   ├── cards/              # ReviewCard (в т.ч. contextOnFront), RatingButtons (предложение модели), ChoiceOptions, ProductionAnswer (поле и разбор), SettingsPanel
│   │   ├── exercises/          # ExerciseFlow (поток режима «Упражнения» в «Карточках»), ExerciseCard (обвязка задания), ChoiceAnswer, MaskAnswer, TypingAnswer, OrderAnswer (рендереры примитивов), ExerciseResult («Верно»/«Неверно» + эталон)
│   │   ├── textbook/           # TextbookCard (строка-ссылка библиотеки + удаление), TextbookDraftPreview (черновик: title/source/instruction + пункты с эталонами бледным и alternatives), TextbookSentence (пункт с пропусками inline из `segments`), TextbookGap (пропуск: `<input>` typing / слот bank / разбор верно-неверно), TextbookWordBank (чипы банка: `aria-pressed`, `used`, dragstart), TextbookSummary (итог «Верно N из M · P%»)
│   │   ├── scenario/           # ScenarioCard (строка-ссылка сценария + удаление), ScenarioDraftPreview (черновик сценария: этапы, банк, пункты с эталонами бледным, чипы чанков с переводом), ScenarioChunkText (предложение с чанками-кнопками для шага `chunk_pick`, `aria-pressed`, тап/Enter)
│   │   ├── dictionary/         # StatusBadge, LexemeRow, LexemeDetail, LexemeForm, FormDialog
│   │   ├── chat/               # Message (+ кнопка SpeakButton 36×36 у ответа), Markdown (без v-html), TypingIndicator, Composer (+ микрофон), VoiceButton (36×36, состояния записи), SpeechToggle (переключатель «Озвучка» в шапке, 36×36, aria-pressed), SpeakButton (idle/loading/playing), ProfileForm, ProfilePanel, CoachingToggle, LexemeCandidates (+ обёртка LexemeExtractionDialog)
│   │   ├── voice/              # VoiceOrb (круг-кнопка голосового режима: состояния, амплитуда, reduced-motion + подписи; `size="lg"` 45vmin / `size="sm"` 80px), VoiceChatPanel (панель вида «С чатом»: мини-круг, статус, «Настройки голоса», выход), VoiceSettingsPanel (стоп-слова через запятую → `settings.speech.stopWords`)
│   │   ├── essays/             # Row (строка-ссылка), StatusBadge, TopicDialog (тема от репетитора или своя), TopicForm, ReviewBlock («тема · было → надо», feedback, failed), LexemeDialog (обёртка)
│   │   ├── lexemes/            # ExtractionDialog — общий диалог предпросмотра лексики для занятия и сочинения (endpoint/title/source пропами)
│   │   ├── settings/           # CardsLimit, ChatMode, SpeechSpeed (секция «Голос»: скорость озвучки), LlmModels, PasswordForm, AppearanceSummary — блоки экрана /settings
│   │   ├── progress/           # SummaryPanel, TopicRow, TopicDetail, Sparkline, ErrorEventRow, DrillQuestion, DrillResultItem
│   │   ├── plan/               # WeekIntensity (недельный график: два показателя на день, `role="img"` + `aria-label`, скелетон), SkillsPanel («Приоритеты»: шесть навыков 0..10, степпер −/+ 36×36, `aria-label`, `v-model:skills`), GoalForm (цель без ручного ввода — прогресс дня в % + `UProgress`, доли словами; черновик `draft` из предложения → «Сохранить цель» / «Полегче»/«Амбициознее» ±20 %; `PATCH /api/planner/goal`, `demo`), PlanSurvey (анкета + панель приоритетов, `PATCH /api/planner/plan` + `POST …/propose`, `demo`), ProposalCard (карточка предложения: `rationale`, доли, дата; без баллов)
│   ├── composables/
│   │   ├── useApi.ts           # SSR-aware $fetch: client=/api (прокси), server=http://backend:3001/api
│   │   ├── useAuth.ts          # Cookie-auth (useCookie), login/logout/fetchUser, isAdmin (роль из /auth/me)
│   │   ├── useBranding.ts      # useAsyncData + useHead (title/favicon, SSR)
│   │   ├── useReaderPrefs.ts   # Типографика читалки в cookie `reading-prefs` (SSR без мигания)
│   │   ├── useCardsMode.ts     # Режим повторения в cookie `cards-mode` (`self` / `choice` / `production` / `exercises`), `CARDS_MODE_OPTIONS` — сегмент на /cards и витрине
│   │   ├── useOnline.ts        # Есть ли сеть: `useState('online')` + события `online`/`offline` (слушатели — в плагине)
│   │   ├── useReviewOutbox.ts  # Офлайн-оценки (D23): outbox → `POST /api/reviews/batch`, пачки ≤50, backoff, `onFlushed`
│   │   ├── useChatStream.ts    # Стриминг ответа репетитора: fetch + ReadableStream + AbortController (SSE)
│   │   ├── useSpeechRecorder.ts # Голосовой ввод (12.1, D24): getUserMedia + MediaRecorder, таймер, `POST /api/speech/transcriptions`, «Повторить» с сохранённым Blob; отдаёт `stream` для probe/амплитуды (12.3)
│   │   ├── useSpeechOutput.ts  # Озвучка ответов (12.2, D24): `POST /api/speech/tts`, blob URL + Audio, idle/loading/playing, stop, одна озвучка за раз, переключатель в localStorage (`tts-enabled`), тихий onError; отдаёт `audioElement` для амплитуды (12.3)
│   │   ├── useVoiceSession.ts  # Голосовой режим (12.3, D24): стейт-машина `idle`/`listening`/`transcribing`/`thinking`/`speaking`/`error`, barge-in, probe-стоп-слова (8 с, 429 → деградация), автоотправка SSE (или `sendMessage`/`abortMessage` страницы для вида «С чатом»), автоозвучка и автозапись после `ended`, ошибки шагов, `AnalyserNode`-уровень
│   │   ├── useActivityTime.ts  # Замер активного времени (этап 8.1): видимая вкладка, без простоя >60 с, флаш ≤ раз в 30 с и на уходе (`sendBeacon`), буфер 1800 с, офлайн — сброс; `POST /api/planner/time`; подключён на `/cards` (модуль `cards`, включая режим «Упражнения»), `/essays/:id`, `/chat/:id`, `/progress/drill/:topic` и `/reading/:id` (`reading`, этап 9); `/exercises`, `/exercises/new` и `/exercises/:id` время не пишут (на `/exercises/:id` замер пока НЕ подключён — 10.2b; минуты не считаются, баллы — только от попыток через `textbook_attempts`, 10.2a)
│   │   ├── useThemeProfile.ts  # Профили вида: cookie `theme_profile` (id) + черновик `theme_draft`, CRUD `/api/theme-profiles`
│   │   └── useThemeMode.ts     # Тема: cookie → isDark/toggle (совпадает на сервере и клиенте)
│   ├── utils/
│   │   ├── datetime.ts         # formatDate/formatDateTime/formatWeekdayShort/hourOfDay с фиксированной таймзоной (SSR-safe)
│   │   ├── plural.ts           # `pluralRu(count, one, few, many)` — русское согласование числа на всё приложение (слово/глава/ошибка)
│   │   ├── today.ts            # Подписи главной: приветствие по часу, «слово/слова/слов», «фраза/слово», подсветка слова, нормировка полосок
│   │   ├── app-opens.ts        # Тип ответа /api/app-opens/stats (виджет недели + «дней подряд» на главной)
│   │   ├── reading.ts          # Типы ответов /api/books + chapterLabel() + chaptersLabel() («2 главы»)
│   │   ├── lexemes.ts          # Типы ответов /api/lexemes (прогресс, счётчики), lexemeKey(), кандидаты лексики из занятия и тексты ошибок извлечения
│   │   ├── translation.ts      # POST /api/translate: типы, ключ и клиентский кэш переводов сессии (предложение/абзац)
│   │   ├── dictionary.ts       # Подписи статусов/источников, пределы формы, пункты фильтров и сортировки
│   │   ├── cards.ts            # Типы ответов /cards/queue, /reviews, /reviews/production, /settings + подписи оценок, cardFront/cardBack, closenessLabel/closenessColor, REVIEW_ANSWER_MAX, `emptyCardsQueue`
│   │   ├── offline-cards.ts    # Офлайн (D23): снимок и outbox в IndexedDB без библиотек, `newClientEventId`, `snapshotToQueue`, `awaitingSyncLabel`
│   │   ├── chat.ts             # Типы `/api/sessions*` и `/api/profile`
│   │   ├── speech.ts           # Голосовой ввод (12.1), озвучка (12.2) и голосовой режим (12.3): `SpeechPhase`/`SpeechOutputPhase`/`VoiceState`, русские тексты ошибок/состояний, выбор MIME записи, формат таймера, `appendSpeechText`, `speechErrorForStatus`, `ttsErrorForStatus`, скорость 0.7..1.3/шаг 0.05 + `formatTtsSpeed`, `VOICE_TEXTS`/`VOICE_ORB_LABELS`/`VOICE_STATE_CAPTIONS`, стоп-слова (`STOP_WORDS_DEFAULT`, `normalizeStopWords`, `parseStopWordsText`, `findStopPhrase`/`hasStopPhrase`/`removeStopPhrases`), пределы профиля, подсказки тем для формы (`profileTopicSuggestions`), накопитель SSE
│   │   ├── essays.ts           # Типы `/api/essays*`, пределы (8000/200/30 слов), подписи/иконки/цвета статусов, `countEssayWords`, интервалы автосохранения и опроса, русские тексты ошибок темы/отправки
│   │   ├── exercises.ts        # Типы `/api/exercises/*` (набор дня, попытка, разбор), подписи примитивов, `isExerciseAnswerReady`, `exerciseVerdict`, `EXERCISE_LOW_SCORE_HINT`, `newAttemptId()`
│   │   ├── textbook.ts         # Типы `/api/textbook-exercises/*` (`TextbookSummary`, `TextbookDraft`, `TextbookExerciseView`/`Managed`, `TextbookItemView`, `TextbookAttemptResult`, `TextbookBlankResult`), лимиты (`TEXTBOOK_TEXT_MAX` = 20 000 и др.), подписи вида (`TEXTBOOK_KIND_LABELS`, `TEXTBOOK_KIND_HINTS`), `textbookKindLabel`, `textbookCountsLabel`, `textbookAttemptsLabel`, `textbookBlankCount`/`textbookBlanksTotal`/`textbookBlankNumbers`, `emptyTextbookList`/`emptyTextbookAnswers`, `textbookRemainingLabel`, `textbookResultTitle`, русские тексты ошибок (`textbookParseErrorText`, `textbookSaveErrorText`, `textbookAttemptErrorText`)
│   │   ├── scenario.ts         # Типы `/api/scenario-exercises/*` (`ScenarioDraft`/`ScenarioStage`/`ScenarioItem`/`ScenarioChunk`, `ScenarioManaged`/`View`, `ScenarioSummary`/`ScenarioList`, `ScenarioAttemptResult`/`ScenarioChunkResult`), лимиты (`SCENARIO_TITLE_MAX` 200, `SCENARIO_DESCRIPTION_MAX` 4000, `SCENARIO_MATERIAL_MAX` 20 000, `SCENARIO_ANSWER_MAX` 200, `SCENARIO_LIST_LIMIT` 100), подписи этапов, `scenarioChunkGap` (пропуски на месте отмеченных чанков), `scenarioAllChunkIds`, `scenarioChunkResultsByItem`, `scenarioCountsLabel`/`scenarioAttemptsLabel`, `emptyScenarioList`/`emptyScenarioAnswers`, `scenarioResultTitle`, русские тексты ошибок (`scenarioProposeErrorText`, `scenarioSaveErrorText`, `scenarioAttemptErrorText`)
│   │   ├── planner.ts          # Типы `/api/planner/*` (`PlannerStats`/`PlannerDay`/`PlannerGoal`/`PlannerPlan`/`PlanSkill`/`PlanSkills`/`PlannerProposal`/`PlannerDrift`), `PLANNER_MODULES` (6, включая `reading`)/`PLANNER_MIX_MODULES` (5, включая `reading`)/`PLANNER_MIX_LABELS` («Чтение»), границы `0..500`, `5..480`, `PLAN_SKILL_MIN..MAX` (0..10), `emptyPlannerStats`/`emptyPlannerPlan`/`emptyPlanSkills`/`normalizePlannerPlan`/`normalizePlanSkills`/`normalizeProposal`, `PLAN_KINDS`/`PLAN_SKILLS`/`PLAN_TARGET_LEVELS`/подписи (`PLAN_SKILL_LABELS`), `driftHint`, `planDateLabel`/`proposalDateLabel`, `intensityLabel`/`pointsWord`/`minutesLabel`, `weekMixPoints`/`weekMixShares`/`mixSum`, `plannerErrorText`
│   │   ├── progress.ts         # Типы `/api/progress*` и `/api/drills*` (в т.ч. `ErrorTopicRef` — подписи тем), подписи/иконки/цвета статусов тем, формат «на 100 слов», точки спарклайна
│   │   ├── markdown.ts         # Markdown-минимум ответов репетитора: структура (не HTML), экранирование через Vue
│   │   ├── theme-tune.ts       # Настройки вида профиля: палитры (clean/mist/garden/sand/lilac/graphite), белый список (зеркало сервера), DEFAULT_TUNE, `normalizeTune` (+ нормализация старой формы JSON, glassAlpha 55–95), `tuneToHtmlClasses/InlineStyle/Backdrop`
│   │   ├── lookup.ts           # «Слово в контексте»: нормализация, слово под тапом, предложение, леммы
│   │   ├── stardict-core.ts    # Разбор StarDict (.idx/.syn) и поиск — чистый код, без DOM
│   │   ├── stardict.ts         # Загрузка словаря, gzip через DecompressionStream, санитайз статьи
│   │   └── app-nav.ts          # Разделы оболочки (8 пунктов; активны все: «Дашборд», «Чтение», «Занятия», «Сочинения», «Карточки», «Упражнения», «Словарь», «План» — `soon` снят на этапе 8.1) + типы палитры команд
│   ├── middleware/
│   │   ├── auth.ts             # Защита /admin и /reading: редирект /login без cookie
│   │   ├── shell.ts            # /, /design, /reading: вошедшему — оболочка (app), гостю — прежний вид
│   │   └── guest.ts            # /login: редирект /admin, если уже авторизован
│   └── plugins/
│       ├── color-mode-ssr.ts   # Класс light/dark на <html> уже в SSR (без мигания)
│       ├── theme-profile.ts    # Классы и переменные профиля вида на <html> в SSR (после цветовой темы)
│       ├── pwa.client.ts       # Регистрация `/sw.js?v=<buildId>` — только в проде
│       ├── online.client.ts    # Слушатели `online`/`offline` → `useState('online')` (только браузер)
│       └── app-opens.client.ts # Отметка «приложение открыли»: один POST за сессию (client-only)
├── server/routes/
│   ├── api/[...path].ts        # Прокси /api/** → backend (адрес из runtimeConfig, а не из сборки)
│   └── manifest.webmanifest.ts # PWA-манифест: имя из брендинга, иконки, display: standalone
└── public/
    ├── favicon.svg             # Favicon (дефолт useBranding)
    ├── sw.js                   # Service worker: офлайн-обёртка, /api не кэшируется, /dict/** в отдельном кэше
    ├── offline.html            # Офлайн-заглушка (инлайн-CSS)
    ├── dict/en-ru/             # Офлайн-словарь StarDict (АРТЕФАКТ: npm run dict:fetch, в git нет)
    ├── mock/bg-photo.jpg       # Демо-фон для режима «Изображение» на /preview
    └── icons/*.png             # Иконки PWA 192/512/maskable/apple-touch (scripts/gen-pwa-icons.mjs)
```

## PWA (установка на телефон + офлайн)

Даёт «установить приложение» на Android/iOS и показ страницы вместо ошибки
браузера при пропаже сети. Ключевые части:

| Файл | Роль |
|---|---|
| `server/routes/manifest.webmanifest.ts` | манифест генерируется на сервере из `GET /api/branding` (имя = `BRAND_TITLE`) + иконки + `display: standalone`; отдаётся с `no-cache` |
| `public/sw.js` | service worker: навигация — network-first с фолбэком на кэш страницы, затем `/offline.html`; `/cards` кладётся в кэш на `install` (app-shell для офлайн-повторения, D23); статика (`/_nuxt/`, иконки) — stale-while-revalidate; `/api/**` **не кэшируется никогда**; `/dict/**` — отдельный кэш с версией словаря (`DICT_VERSION`), cache-first + тихое обновление (офлайн-перевод — `docs/areas/lexemes.md`) |
| `public/offline.html` | офлайн-заглушка, всё инлайном |
| `plugins/pwa.client.ts` | регистрация SW только в проде (`import.meta.dev` → выход); ставит версию кэша — хеш сборки в адресе скрипта: `/sw.js?v=<buildId>` |
| `scripts/gen-pwa-icons.mjs` | PNG-иконки без внешних зависимостей (SDF + суперсэмплинг, PNG через zlib) |

Версия кэша берётся из `searchParams` адреса скрипта (`?v=<buildId>`): каждая сборка
получает новый кэш, старый удаляется в `activate`, а константу в `sw.js` поднимать не
нужно. Caddy отдаёт `/sw.js` и `/manifest.webmanifest` с `Cache-Control: no-cache`.
Офлайн-повторение (снимок + outbox в IndexedDB) — `docs/areas/cards-offline.md`.

## Счётчик открытий приложения

Метрика D25 («ежедневные открытия»): даёт понять, открывают ли приложение каждый день.
Данные — на бэкенде (`app_opens`, `POST /api/app-opens`, `GET /api/app-opens/stats`, см.
`docs/areas/backend-api-structure.md`); фронтенд только отмечает факт открытия.

| Файл | Роль |
|---|---|
| `plugins/app-opens.client.ts` | client-only плагин: `POST /api/app-opens` **один раз за сессию браузера** |

- Флаг в `sessionStorage` (`app-opens:session`) ставится **до** запроса: повторный запуск
  плагина (гидрация, hot reload, возврат на вкладку) лишнюю строку не создаёт.
- SSR ничего не пишет (плагин `.client`), поэтому пре-рендер страницы не накручивает счётчик.
- `sessionStorage` бывает недоступен (приватный режим) — тогда открытие просто не пишется.
- Ошибки сети/`4xx` глотаются (`try/catch` + `.catch`): метрика фоновая, пользователь их не видит.

## Дизайн-система — где что лежит

Правила (токены, роли, контраст, состояния, грабли) — **`DESIGN.md`**, здесь только карта файлов:

| Слой | Файл |
|---|---|
| Токены (`@theme static`) | `app/assets/css/main.css` — шрифты, палитра, радиусы, роли тем |
| Поверхности (классы) | `app/assets/css/main.css`, `@layer components`: `.surface-panel` / `.surface-row` / `.surface-hover` + токены `--surface-panel-*`, `--surface-row-*`, `--surface-hover-bg`, `--radius-panel/row` |
| Роли и дефолты компонентов | `app/app.config.ts` — `ui.colors` и `ui.card` (карточка получает вид панели один раз на весь `UCard`, а не на экранах) |
| Наборы вида (заливка, фоны, узоры, акценты, шрифты) | `app/assets/css/main.css`, блок «Наборы вида» — вне `@layer` (см. ниже) |
| Витрина-эталон вида | `app/pages/design.vue` (`/design`) — в т. ч. образцы панели, строки с ховером, карточки, шесть палитр, плотности заливки, узоров, акцентов и шрифтов |
| Профили вида (кастомизация) | `app/utils/theme-tune.ts` → `composables/useThemeProfile.ts` → `plugins/theme-profile.ts` → `components/ThemePanel.vue` / `ThemeBackdrop.vue` (карта — следующая секция) |
| Тема в SSR | `plugins/color-mode-ssr.ts` + `app/composables/useThemeMode.ts` |

Правило одно: **панель экрана и карточка — один слой** (радиус 28px, граница, внутренняя
световая грань); ручную панель делают классом `.surface-panel`, строку — `.surface-row`,
ховер строки/ссылки — `.surface-hover`, а не `hover:bg-elevated/60`. Экран вид карточки
не переопределяет. Подробности и грабли — `DESIGN.md` §1; совпадение чисел с токенами
держит e2e `design-surfaces` (`docs/testing.md`).

**Плейсхолдеры полей — тоже текст за порог 4.5:1.** Их цвет задаёт роль
`--ui-text-dimmed` (`slate-600` светлая / `slate-400` тёмная; новые поверхности
палитр Radix держат порог без подъёма роли), а не `placeholder:text-*` на экранах; правила —
`DESIGN.md` §2. Контраст меряет e2e `settings.spec.ts` (цвет через
`getComputedStyle(el, '::placeholder')` в обеих темах), потому что `axe`
`::placeholder` не видит.

### Наборы вида: заливка, фоны, узоры, акценты, шрифты (задача 02)

Всё «макетное» разнообразие перенесено из `mock.css` в продуктовые токены и классы
`main.css` — **без префикса `mock-`** и числами макета. `mock.css` продукт не
импортирует: его подключает сама страница примерки (`pages/preview.vue`), поэтому
`/preview` остаётся независимым эталоном для сверки, а не источником вида продукта.

| Что | Токены | Классы (ставятся на `<html>`) |
|---|---|---|
| Заливка поверхностей и её плотность | `--surface-fill`, `--surface-fill-alpha`, `--surface-row-alpha` (= `calc(--surface-fill-alpha * 0.72)`), `--surface-fill-a` (= `color-mix` заливки с плотностью), `--surface-panel-bg` = `--surface-fill`, `--surface-row-bg`; цвета — `--color-palette-*-fill(-dark)` (Radix Colors) | `fill-theme`, `fill-mist`, `fill-sand`, `fill-mint`, `fill-lilac` (светлая), `fill-graphite`, `fill-night`, `fill-pine`, `fill-plum` (тёмная) |
| Полупрозрачные поверхности («стекло») | те же | `.surface-glass` (на корне; панель и `.surface-fill` — `blur(24px)`, строка — `blur(12px)`, поля ввода/селекты — `blur(12px)`); плотность `--surface-fill-alpha` — 55–95% из `glassAlpha` профиля (дефолт 72%), `glass: false` — 100%; плотность берут панель, строка, карточка `UCard` (outline), `.surface-fill` и поля ввода; поповеры/модалки/меню остаются сплошными |
| Цвет холста | `--wash-a`, `--wash-b`, `--page-bg-tint`, `--page-bg-tint-mix`; цвета — `--color-palette-*-wash(-dark)` и база `--color-palette-*-canvas(-dark)` (каждый `wash-*` ставит и `--page-bg-tint`) | `wash-plain`, `wash-lavender`, `wash-mint`, `wash-sand`, `wash-sky`, `wash-graphite` (светлая), `wash-indigo`, `wash-pine`, `wash-amber`, `wash-berry` (тёмная) + `.page-bg-tint` |
| Узоры фона | `--pattern-opacity`, `--wash-a` (краска) | `pattern-dots`, `pattern-grid`, `pattern-diagonal`, `pattern-rings`, `pattern-grain` + базовый `.pattern` (opacity + `pointer-events: none`) |
| Акцент | `--accent-ink`, `--accent-solid` (+ `--ui-primary`) | `accent-indigo`, `accent-teal`, `accent-green`, `accent-brown`, `accent-orange`, а также `.accent-ink` (текст) и `.accent-solid` (залитая кнопка) |
| Шрифт | `--font-sans` | `font-rubik` (дефолт), `font-manrope`, `font-nunito`, `font-jakarta` |
| Коричневый акцент | `--color-brown-300…700` в `@theme static` | `accent-brown` |

- **Дефолт без настроек = «чистые темы»**: `--surface-fill` = `--ui-bg` (светлая) /
  `slate-800` (тёмная), плотность `100%` (панель сплошная, `backdrop-filter` нет),
  `--pattern-opacity: 0` (слой узора не рисуется), акцент и шрифт — текущие продуктовые,
  холст — текущий. Ни один класс по умолчанию не применён; визуальные эталоны
  (`test:visual`) от переноса не меняются.
- **Почему блок «Наборы вида» лежит вне `@layer components`**: роли темы
  (`--ui-primary` и т.п.) объявлены в `main.css` **без слоя** — `:where(:root:not(.dark))`.
  Любое правило из `@layer` проигрывает unlayered-правилу независимо от специфичности,
  поэтому классы, которые ставятся на `<html>` (туда же, где роли), в слое просто не
  сработали бы. По той же причине `.accent-ink`/`.accent-solid` вне слоя: утилита
  `text-primary` лежит в слое утилит, и unlayered-класс её перебивает.
- **Дефолты наборов — с нулевой специфичностью** (`:where(:root)`, `:where(:root.dark)`):
  тогда класс настройки или инлайновое значение перебивают дефолт независимо от порядка
  правил в файле. Тёмные значения записаны как `.класс:where(.dark, .dark *)`, а не
  `.dark .класс`: класс стоит на `<html>`, а он не является потомком самого себя.
- **«Стекло»** включает флаг `glass` профиля классом `.surface-glass` на корне
  (и `--surface-fill-alpha: <glassAlpha>%`, плотность 55–95%, дефолт 72%):
  CSS не умеет сравнивать проценты, поэтому включение — отдельный класс (его
  ставит `plugins/theme-profile.ts` по активному профилю), а не значение
  переменной. При `glass: false` — сплошные 100%; ползунок «Прозрачность стекла»
  в панели даёт 5–45% (28% по умолчанию = плотность 72%). Без `backdrop-filter`
  (`@supports not (…)`) остаётся сплошная заливка.
- **Пять акцентов проходят AA в обеих темах** (цвета — шкалы Radix Colors в
  `--color-accent-<id>-*`): мелкий текст `--accent-ink` на подложке и на
  поверхности ≥ 4.5:1, белый текст на `--accent-solid` (светлая) и тёмный
  `slate-900` (тёмная) ≥ 4.5:1, `--ui-primary` на поверхности ≥ 3:1. Проверка —
  `scripts/design-check.mjs --accent <indigo|teal|green|brown|orange>`: класс
  `accent-*` ставится на `<html>` до замеров axe (снимки получают суффикс
  `-accent-<id>`). Костыль `.fill-pine/.fill-plum:is(.dark…)` с подъёмом текста
  до `slate-300` удалён — новые тёмные поверхности Radix держат AA сами.
- **`.surface-panel`/`.surface-row` читают заливку из токенов**: при `100%` фон —
  сплошной `--surface-fill` (плюс `--surface-panel-border`/`--surface-panel-ring` как
  раньше), ниже — `color-mix(in oklab, var(--surface-fill) var(--surface-fill-alpha),
  transparent)`. Строка всегда легче панели: доля — `--surface-row-alpha`. Формула строки
  посчитана на самом элементе, поэтому плотность, заданная в поддереве (образец на
  витрине, предпросмотр в панели), работает локально.
- **Витрина `/design`** показывает наборы собой (секция «Поверхности»: шесть
  палитр плиткой (`[data-palette]`, цвета — шкалы Radix Colors), плотность
  100/72/18% для витрины (в профилях вида при стекле плотность 55–95%,
  ползунок «Прозрачность стекла» 5–45%), пять узоров, кружки пяти акцентов с
  названиями и парой «текст на подложке + залитая кнопка», четыре шрифта):
  классы ставятся на образцы, глобально ничего не включается.
- **Витрина `/design` у гостя без запросов и ошибок консоли**: у `ChatProfileForm`
  (`components/chat/ProfileForm.vue`) есть проп `demo?: boolean` — в демо
  `loadSuggestedTopics()`/`GET /api/progress` не зовутся (под JWT дали бы `401` в консоль),
  поле «Тема» — ручной ввод; `pages/design.vue` монтирует
  `<ChatProfileForm :profile="demoProfile" demo />`. Образцы кнопок на витрине (`size="md"`)
  добирают зону до 36px `max-lg:min-h-9` (так же в `pages/login.vue` «Вернуться на главную»
  и `pages/reading/index.vue` «Выбрать файл» — `DESIGN.md` §5).

### Слои профиля вида: токены → профиль → панель → оболочка/фон (D30)

Карта, где что живёт. Правила (что можно менять, гейты, грабли) — `DESIGN.md`
§1–2, §4, §6; контракт API — `docs/areas/backend-api-structure.md`.

| Слой | Файл | Роль |
|---|---|---|
| 1. Токены и наборы | `app/assets/css/main.css` (блок «Наборы вида», вне `@layer`) | дефолт «чистых тем» + классы `fill-*`, `wash-*`, `pattern-*`, `accent-*`, `font-*`, `.surface-glass`, токены `--surface-fill(-alpha)`, `--accent-*` |
| 2. Модель и белый список | `app/utils/theme-tune.ts` | `DEFAULT_TUNE` (+ `glassAlpha: 72`), `normalizeTune` (принимает и старую форму JSON; `glassAlpha` 55–95, строки-числа, мусор/старая форма → база), `tuneToHtmlClasses`/`tuneToInlineStyle`/`tuneToBackdrop`, палитры `PALETTES`/`PALETTE_DEFS` (заливка + тонировка + допустимые акценты для обеих тем), `isCleanTune` (при `glass: false` альфа не важна); **зеркало** серверного `theme-profiles/theme-tune.ts` (списки правятся в двух файлах) |
| 3. Состояние | `app/composables/useThemeProfile.ts` | cookie `theme_profile` (id активного), черновик `theme_draft`, CRUD `/api/theme-profiles`, ошибки человеческим текстом, `resetThemeSession` (сброс при входе/выходе); источник для SSR — `useState` |
| 4. Применение | `app/plugins/theme-profile.ts` → `useHead({ htmlAttrs })` | классы и inline-переменные на `<html>` **уже в SSR**; на чистых темах — ничего (нет ни классов, ни атрибута `style`) |
| 5. Правка | `app/components/ThemePanel.vue` + кнопка в шапке `layouts/app.vue` | пять блоков (Набор, Акцент, Узор, Панели + ползунок «Прозрачность стекла» 5–45%, Шрифт) и профили (≤ 3), «Сохранить» + черновик |
| 6. Фон | `app/components/ThemeBackdrop.vue` в `app.vue` | тонирование холста и узор палитры отдельным слоем |

- **Почему фон — отдельный слой, а не классы на `<html>`**: `.page-bg-tint` и
  `pattern-*` красят фон самого элемента, а `<html>` перекрыт непрозрачным `body`;
  `.pattern` вдобавок задаёт `opacity` — на корне документа полупрозрачной стала
  бы вся страница. Поэтому фон рисует `ThemeBackdrop`: `fixed inset-0` (без
  горизонтального скролла), `pointer-events-none` (клики не перехватывает),
  `aria-hidden` (декорация), `-z-10`. Обёртка `isolate` в `app.vue` создаёт один
  контекст наложения на всё приложение — без неё `-z-10` ушёл бы под фон `body`.
- **Почему плагин, а не компонент**: классы на `<html>` нужны на каждой странице
  (рабочие разделы, `/login`, гостевая `/`, админка), в том числе там, где панели
  нет; только клиентские классы дали бы вспышку чистых тем и mismatch гидрации.
- **Гость видит чистые темы**: профили принадлежат пользователю (`user_id`), ручки
  под JWT, поэтому на `/login` и гостевой `/` профиль не применяется и лишний
  запрос не делается — это следствие модели данных, а не баг.
- **Профили не делятся видом между собой**: `createProfile` при активном профиле
  отправляет `DEFAULT_TUNE` (иначе правки профиля A молча уезжали в новый B), а
  текущий черновик берёт только когда профиль не выбран. Вход и выход аккаунта
  вызывают `resetThemeSession` (`useAuth`): cookie `theme_profile`/`theme_draft` и
  `useState` — общие на браузер, а профили — на пользователя; при входе список
  грузится заново, активный id остаётся (чужой отфильтрует `activeProfile`).
- `/preview` по-прежнему независим: свой `Tune`, свой cookie `preview-tune`, свой
  `mock.css`; продуктовый `theme-tune` — своя модель из курируемых палитр
  (`palette` + `accent` + `pattern` + `glass` + `glassAlpha` + `font`) с
  нормализацией старой формы JSON. Сверка — глазами, импортов в обе стороны нет.

### Правило CSS-слоёв: `mock.css` — только `/preview` и **без `@layer`**

Регрессия 2026-12-05 (задача 02), стоит помнить перед любой правкой стилей:

- **Подключение**: `nuxt.config.ts` → `css: ['~/assets/css/main.css']` — это единственный глобальный
  файл. `mock.css` импортирует **только страница** (`pages/preview.vue`: `import '~/assets/css/mock.css'`),
  глобально он не подключён нигде и в продукт не попадает.
- **Его правила обязаны быть unlayered** (сейчас так и есть, «ВАЖНО» в шапке файла). Обёртка
  `@layer components { … }` в нём **фиксировала порядок слоёв** (`theme → components → base →
  properties → utilities`) для всего документа: в dev `mock.css` попадает в документ раньше
  `main.css`, и preflight из `base` (`* { border: 0 solid }`) гасил все `border` продукта —
  `.surface-panel`, `.surface-row`, `.surface-card`, `.surface-muted`, `.input-base`,
  `.btn-secondary` — на **всех** страницах, хотя `mock.css` там даже не подключён.
- **Канонический порядок в продукте**: `theme → base → components → utilities` — его задают
  импорты `main.css` (`@import "tailwindcss"` + `@import "@nuxt/ui"`). Ни один файл,
  подключаемый отдельно (`<link>`, `import` в компоненте), не должен объявлять свой `@layer`:
  порядок объявляется один раз на документ — тем, кто сделал это первым.
- **Цена unlayered**: утилиты Tailwind такие классы не перебивают. На элементе с классом из
  `mock.css` не задавайте утилиту того же свойства (границы, фон, радиус, `backdrop-filter`,
  `opacity`) — на `/preview` таких сочетаний нет. В `main.css` по той же причине вне слоя лежат
  «Наборы вида» и `.accent-ink`/`.accent-solid` (см. ниже).
- **Проверка, что не вернулось**: e2e `theme-tokens.spec.ts` (кейс `/` вошедшим — рамка 1px у
  `.surface-panel`) и `design-surfaces.spec.ts`; запуск — `docs/testing.md`.

Числа наборов держит e2e `theme-tokens.spec.ts` (8 кейсов: дефолт, плотность, акценты, шрифты,
узор, главная вошедшим, контраст/axe всех шести палитр × двух тем; форматы цветов — через пробник, не под `rgb`), поверхности —
`design-surfaces.spec.ts` — подробности в `docs/testing.md`.

Проверка перед сдачей — `npm run design:check:local` (3 страницы × 390/768/1440 × light/dark + axe).
Авторизованные разделы (`/cards`, `/chat`, …) гостевой прогон не открывает — для них `npm run design:check:local:auth`.
Пиксельную регрессию вида (отступы, радиусы, поверхности) держит отдельный слой —
`npm run test:visual` (6 снимков-эталонов; пересоздание — `npm run test:visual:update`).
Как запускать и что означают ошибки — `docs/testing.md`.

## Роуты (file-based, history)

| Path | Page | Layout | Auth |
|------|------|--------|------|
| `/` | `app/pages/index.vue` | `default` гостю / `app` вошедшему (`middleware/shell`) | No |
| `/login` | `app/pages/login.vue` | `default` | guest |
| `/reading` | `app/pages/reading/index.vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/reading/:id` | `app/pages/reading/[id].vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/cards` | `app/pages/cards/index.vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/exercises` | `app/pages/exercises/index.vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/exercises/new` | `app/pages/exercises/new.vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/exercises/:id` | `app/pages/exercises/[id].vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/dictionary` | `app/pages/dictionary/index.vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/chat` | `app/pages/chat/index.vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/chat/:id` | `app/pages/chat/[id].vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/voice/:id` | `app/pages/voice/[id].vue` | нет (`layout: false`, полноэкранный) | Yes (`middleware/auth`) |
| `/essays` | `app/pages/essays/index.vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/essays/:id` | `app/pages/essays/[id].vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/progress` | `app/pages/progress/index.vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/progress/drill/:topic` | `app/pages/progress/drill/[topic].vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/plan` | `app/pages/plan/index.vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/settings` | `app/pages/settings.vue` | `app` (`middleware/shell`) | Yes (`middleware/auth`) |
| `/admin` | `app/pages/admin/index.vue` | `admin` | Yes (`middleware/auth`) |
| `/admin/files` | `app/pages/admin/files.vue` | `admin` | Yes (`middleware/auth`) |
| `/design` | `app/pages/design.vue` | `default` гостю / `app` вошедшему | No (витрина дизайн-системы) |
| `/preview` | `app/pages/preview.vue` | нет (`layout: false`) | No (макет-примерка) |

Хеш-роутинга нет: переходы — real history (`/admin`, `/login`).

## Оболочка приложения (layout `app`, рейл, палитра команд)

Рабочее место авторизованного — по макету `/preview` (`mockup_shell_layout`): слева
рейл 240px (свёрнутый — 64px) с разделами курса, сверху шапка-панель (раздел и дата слева,
поиск, тема и аватар справа). Прокручивается только контент (`<main>`), шапка и рейл
неподвижны. Своих колонок у оболочки нет: виджет «Активность за неделю» живёт только
на главной (`/`, задача `week_activity_home_only`). Гость на тех же маршрутах видит
прежний публичный вид — маршрут один, вид разный.

**Dev-стенд = продукт: Nuxt DevTools отключён** (`devtools: { enabled: false }`
в `nuxt.config.ts`). Онбординг DevTools держал в `<body>` абсолютную подсветку,
которая вылезала за низ окна и давала `documentElement.scrollHeight` на 24px
больше окна — при полностью помещающемся контенте появлялась полоса прокрутки
страницы. В проде этого узла нет, поэтому отключаем и в dev (e2e-хелперы
`hideDevOverlay` остаются на случай, если DevTools включат обратно).

| Файл | Роль |
|---|---|
| `layouts/app.vue` | композиция оболочки: рейл (240/64), шапка-панель, контент, вызов палитры; меню профиля (`accountLinks`) — «Прогресс» и «Настройки» (`i-lucide-settings` → `/settings`): их название и описание автоматически попадают в шапку и палитру `Cmd+K` |
| `middleware/shell.ts` | вошедшему ставит лейаут `app`, гостю оставляет `default`; страницы включают его через `definePageMeta({ middleware: ['auth', 'shell'] })` |
| `utils/app-nav.ts` | Разделы — **все 8 активны** (`Дашборд`, `Чтение`, `Занятия`, `Сочинения`, `Карточки`, `Упражнения`, `Словарь`, `План`; `soon` снят у «Плана» на этапе 8.1) + `sectionPathMatches()` + типы палитры. Это **единственный источник** подписи и описания раздела: из `APP_SECTIONS` их берут рейл, шапка-панель (`description` → подсказка у названия) и палитра команд, поэтому текст меняется одной строкой, а страницы его не дублируют. Раздел `/` называется «Дашборд» (был «Сегодня»), маршрут `/` и иконка `i-lucide-sparkles` не менялись. «Сочинения» стоят **сразу после «Занятий»**: это второй способ поработать с репетитором (сначала разговор, потом письменный текст). «Упражнения» (`i-lucide-pen-line`) стоят после «Карточек» и до «Словаря»: это второй шаг повторения (слова в деле), а словарь — вход в повторение, а не отчёт после него; описание раздела с D32 — «Учебниковые упражнения (Мёрфи): вставьте текст из учебника — приложение разберёт его на пропуски и эталоны, а вы пройдёте упражнение и получите разбор», экран `/exercises` — библиотека учебниковых упражнений (шаг 10.2b). «План» (`i-lucide-calendar-check`) — последний пункт: отчёт по усилию за день и неделю |
| `components/AppCommandPalette.vue` | `UModal` + `UCommandPalette`: группы «Разделы» и «Действия» |
| `components/WeekActivity.vue` | виджет «Активность за неделю» — представление без своих запросов: обязательный проп `stats` (`AppOpensStats \| null`) и `loading`; запрос `/app-opens/stats` объявлен один раз в `Dashboard`, поэтому ключа `app-opens-stats` в компоненте нет (иначе Nuxt предупреждает `NUXT_E3004`); вставлен разделом внутри панели (`embedded`) и там **гибкий по высоте**: корень `flex min-h-0 flex-1 flex-col`, шапка `shrink-0`, график `flex-1` с полом 96px (`week_activity_panel_scale`, подробности — ниже) |
| `components/today/*` | Экран «Дашборд» по макету: `Dashboard` (данные: `/progress` один раз, `/cards/queue`, `/sessions?limit=5`, `/lexemes/word-of-day`, `/app-opens/stats`), `Greeting`, `Stats`, `Plan`, `Sessions`, `Word`, `WeakSpots` |
| `components/today/WeakSpots.vue` | блок «Что подтянуть»: до трёх строк (`WEAK_SPOTS_COUNT = 3`) — подпись темы, «N ошибок», «4,1 / 100 слов» и полоска, нормированная к максимуму `per100Words` из показанных строк. Строки считает `topWeakSpots(topics, focus)` из `utils/today.ts`: источник — `progress.topics` (сортировка по `events`, при равенстве — по `per100Words`, отброс `status === 'closed'` и `events === 0`), `progress.focus` — только фолбэк, если `topics` в ответе нет. Пустое состояние и загрузка — те же три строки-прочерка/скелетона |
| `components/today/Greeting.vue` | панель-приветствие одной строкой (`surface-panel shrink-0 px-4 py-3.5 sm:px-5 short:py-2.5`): метка «Сегодня», `h1` с приветствием, строка-сводка и справа два действия — «Продолжить» (`:to="continueTo"`) и «Карточки» (`/cards`, `max-sm:hidden`); кнопки — размер `md` (32px) с `max-lg:min-h-9` (36px); каждый элемент строки держит `shrink-0`, иначе панель сжималась флексом. Колонка текста — `min-w-0 grow`: тянется на свободное место строки (текст слева, кнопки справа — вид тот же), и её ширина не зависит от длины счётчика слов — иначе у маски визуального эталона (`design-visual.spec.ts`) «плывёт» правый край. Только раскладка: тексты приходят пропами `greeting`/`subtitle`, час суток считает страница |
| `components/ThemeToggle.vue` | единственный переключатель темы: `size="lg"` (36×36), русские `aria-label`/`title`, `useThemeMode()`; используется в `app`/`default`/`admin` и на витрине |
| `components/ThemePanel.vue` | панель «Настройки вида» (`UPopover` 288px): пять блоков — «Набор» (6 плиток палитр, `PALETTES`/`PALETTE_DEFS`), «Акцент» (кружки только из `paletteAccents` набора; недопустимый при смене набора сбрасывает `normalizeTune` на дефолт набора), «Узор» (`PATTERNS`), «Панели» («Сплошные»/«Стекло» → `glass`; при стекле — `USlider` «Прозрачность стекла», `aria-label` «Прозрачность стекла», 5–45%, `modelValue = 100 − glassAlpha`, подпись `NN%`, дефолт 28%, подсказка «28% — как сейчас; выше 45% панели теряют читаемость»; изменение → `updateTune({ glassAlpha: 100 − значение })`), «Шрифт» (`FONTS`) — плюс профили (≤ 3), «Сохранить» и черновик; открывается кнопкой в шапке (`aria-label` «Настройки вида»). Удалённых контролов (заливка, свободный ползунок плотности, режим фона, цвет/насыщенность холста, цвет/прозрачность узора, фото) нет. Раскладка — flex-колонка `flex max-h-[70vh] w-72 flex-col`: скроллится **только тело настроек** (`min-h-0 flex-1 overflow-y-auto p-3.5`), подвал с «Сохранить» — `shrink-0` вне скролла (без `sticky` и отрицательных отступов), поэтому не перекрывает контролы (`theme_panel_save_overlap`) |

- **Компактный режим по высоте окна — вариант `short`** (`@custom-variant short
  (@media (max-height: 820px))` в `main.css`): окно ноутбука ниже 900px, и
  компоновка уплотняется сама, иначе контент не помещается. На «Дашборде» цепочка
  такая: панель приветствия теряет вертикальные отступы (`short:py-2.5` — 10px
  вместо 14px), `h1` уходит с `text-xl` на `text-lg`, строка-сводка скрывается
  (`short:hidden`), действия остаются в той же строке. Пересчёт — только
  CSS-классами, JS-слушателя `resize` нет.
- **Цепочка высот главной (фиксируется в экране).** `<main>` оболочки уже
  занимает остаток экрана (`min-h-0 flex-1 overflow-y-auto`), поэтому корень
  `components/today/Dashboard.vue` — `flex min-h-0 flex-col gap-3 lg:h-full
  lg:gap-4 short:gap-2` (`lg:h-full`, а не `h-full`: ниже `lg` высота
  свободная, иначе флекс сжимал бы панель вместо прокрутки страницы); приветствие и
  `TodayStats` — `shrink-0` (высоту диктует содержимое); панель —
  `grid lg:min-h-0 lg:flex-1 lg:grid-cols-3 lg:grid-rows-[minmax(0,1fr)]
  lg:overflow-hidden`
  (`grid-rows-[minmax(0,1fr)]` обязателен: без него строка сетки растёт по
  содержимому и вылезает за `<main>`), колонки — `lg:min-h-0`. Внутри левой
  колонки высоту делят `TodayPlan` (`shrink-0`) и `TodaySessions`
  (`lg:flex-1 lg:min-h-0`; ниже `lg` — обычный блок с высотой по содержимому).
- **Правая колонка — прокручиваемая, с аффордансом.** Правая колонка панели
  (`TodayWord` → `TodayWeakSpots` → `WeekActivity`) — `lg:overflow-y-auto`:
  предохранитель на случай, когда высоты не хватило (низкое окно, длинный
  контекст слова, крупный шрифт). Прокрутка должна быть доступна не только мышью, поэтому
  у области есть аффорданс (`DESIGN.md` §5): `tabindex="0"` + `role="region"`
  с `aria-label` («Слово дня, что подтянуть и активность за неделю»; без этого
  axe валится на `scrollable-region-focusable` — область не пролистать с
  клавиатуры), кольцо `focus-visible:ring-2 … focus-visible:ring-inset` по роли
  и тонкий видимый скроллбар — класс `.surface-scroll` в `main.css`
  (`scrollbar-width: thin`, цвет `--ui-border-accented`). Ничего не скрыто и не
  обрезано: раздел, который не влез, остаётся достижимым прокруткой.
- **«Активность за неделю» — гибкий раздел правой колонки, а не плашка 96px**
  (`week_activity_panel_scale`). Цепочка высот: обёртка в `Dashboard.vue` —
  `mt-auto flex min-h-0 flex-1 flex-col px-4 py-3 sm:px-5 short:py-2`; корень
  виджета (`embedded`) — `flex min-h-0 flex-1 flex-col`; график —
  `mt-2 flex min-h-24 flex-1 items-end gap-2`. Фиксированного `h-24` больше нет:
  96px остались только **полом** (`min-h-24`), выше него график забирает остаток
  правой колонки, поэтому его низ совпадает с низом панели по внутреннему
  отступу, а не висит вверху. `mt-auto` прижимает раздел к низу, если правая
  колонка ниже левой. Замеры высоты контейнера графика: 182px при 1440×900,
  172 при 1440×800, 104 при 1024×768, 96 (пол) на 390 и 768, где стек и цепочка
  высот не включается. Столбики — проценты от высоты этого блока (`barHeight`,
  минимум 6%), так что растут пропорционально; скелетон загрузки и прочерк «—»
  используют те же классы высоты — экран не «прыгает». В самостоятельном виде
  (без `embedded`) остаются прежние `h-24`: у панели в обычном потоке высота
  свободная, и процентным столбикам нужна определённая высота.
- **Шапка виджета не переносится:** `h2` — `min-w-0 truncate`, счётчик «N откр.» —
  `shrink-0 whitespace-nowrap`. В узкой правой колонке (201px на 1024×768) перенос
  в две строки стоил ~20px и выталкивал график за низ панели, поэтому сжимается
  название, а число остаётся целым; полный заголовок доступен через
  `aria-labelledby`. Тот же приём — у подписей «Что подтянуть» в макете.
- **Где допускается прокрутка.** Только *внутри* панели: список занятий
  (`TodaySessions`, `lg:overflow-y-auto` на `<ul>`) или правая колонка панели.
  Ни `document.documentElement`, ни `<main>` полосы прокрутки на макетных
  высотах (1024×768 … 1440×900) не получают — это и есть критерий задачи
  `home_fit_viewport`; замеры `scrollHeight`/`clientHeight` держит e2e
  (`today-home`/`shell-rail`, `docs/testing.md`). На **390 и 768** (стек, ширина
  ниже `lg`) цепочка высот не включается: у корня нет `lg:h-full`/`lg:min-h-0`,
  у панели нет `lg:flex-1`, у колонок нет `lg:overflow-y-auto` — страница
  прокручивается как раньше, целиком, без горизонтального скролла.
- **Сколько строк занятий видно:** данные всегда одни (`/sessions?limit=5`),
  в компактном режиме строки с индексом > 1 скрываются (`short:hidden`, как в
  макете), а на `lg` сам `<ul>` имеет `lg:overflow-y-auto` и `lg:min-h-0`: если строки
  не влезают — прокручивается список, а не `<main>`. Это и есть выбранный
  вариант из задачи `home_fit_viewport` (второй допустимый — только внутренний
  скролл без скрытия строк — отклонён: расходился бы с макетом).
- **Компактный режим в блоках главной** (`short`, окно ≤ 820px по высоте): все
  разделы панели (`Plan`, `Sessions`, `Word`, `WeakSpots` и обёртка
  `WeekActivity`) меняют `py-3 … sm:px-5` на `short:py-2`, `Word` и
  `WeakSpots` дополнительно сжимают интервалы (`short:mt-1.5/2`,
  `short:space-y-2`), полоса показателей (`TodayStats`) — тоже `short:py-2`.
  Порядок классов в CSS предсказуем и проверен по собранному `entry.*.css`: блок
  `@media (height<=820px)` идёт после брейкпоинтов (`sm` — `@media
  (width>=40rem)`), поэтому `short:py-*` перекрывает `sm:p-*`. Обратное
  (полагаться на `!important` или на порядок классов в атрибуте) не нужно.
- **Разделов продукта — восемь, и все активны:** в рейле 8 пунктов. «Дашборд» (`/`,
  `i-lucide-sparkles`), «Чтение» (`/reading`, `i-lucide-book-open`), «Занятия» (`/chat`,
  `i-lucide-message-circle`, между «Чтением» и «Сочинениями»), «Сочинения» (`/essays`,
  `i-lucide-feather`, сразу после «Занятий»), «Карточки» (`/cards`, `i-lucide-layers`),
  «Упражнения» (`/exercises`, `i-lucide-pen-line`, после «Карточек» и до «Словаря»; описание — «Учебниковые упражнения (Мёрфи)», сам экран — библиотека учебниковых упражнений, шаг 10.2b),
  «Словарь» (`/dictionary`, `i-lucide-library-big`) и «План» (`/plan`,
  `i-lucide-calendar-check`, последний — включён на этапе 8.1, `soon` снят). Новый
  раздел добавляется снятием `soon` и полем `to` в `utils/app-nav.ts` — рейл и
  палитра подхватывают сами. Экран `/exercises` (библиотека учебниковых упражнений, 10.2b) — `docs/areas/textbook-exercises.md`, а режим «Упражнения» в «Карточках» — `docs/areas/exercises.md`,
  `/plan` — `docs/areas/planner.md`.
- **Вложенные пути:** активность пункта считает `sectionPathMatches(to, path)`:
  `/reading/12` подсвечивает «Чтение» (у самих страниц название раздела — скрытый `h1`).
- **Шапка — панель** (`surface-panel px-4 py-2`, 54px на всех разделах): слева
  название текущего раздела (по маршруту, `<p tabindex="0">` — наведение и фокус
  показывают описание раздела подсказкой; в контенте название не дублируется, там
  скрытый `h1`). Размер названия — `text-base font-medium leading-5` (16px при строке
  20px, `header_section_title_size`): было `text-sm` (14px), и шапка читалась как
  служебная строка. Межстрочный интервал задан **вместе** с размером — у `text-base`
  по умолчанию `leading-6` (24px), и шапка выросла бы до 58px; с `leading-5` строка
  остаётся 20px и инвариант 54px держится. Под названием — дата дня по-русски
  (`text-xs` — 12px; `Среда, 3 декабря`; строку считает сервер и передаёт через
  `useState` — гидрация без рассинхрона; на `<sm` скрыта через `hidden sm:block`),
  справа поле поиска (`surface-row` 208px, `⌘K` открывает ту же палитру), кнопка
  «Настройки вида» (`ThemePanel`, `i-lucide-sliders-horizontal`), `ThemeToggle` и
  аватар 32px. Высота строки — высота текста (36px: название 20px + дата 16px):
  иконочных кнопок 36px рядом с названием нет (с ними шапка «прыгала» между
  разделами), а вычисленные размеры названия (≥16px/20px) и «одна строка, не вылезает
  за шапку на 1440 и 390» держит `shell-rail.spec.ts`.
  `Escape` в оболочке объявлен **только пока открыт мобильный drawer**
  (`usingInput`): `defineShortcuts` на совпадении делает `preventDefault()`, и безусловный
  обработчик съедал `Escape` у слоёв reka-ui — панель «Настройки вида» не закрывалась
  с клавиатуры. Пока закрывать нечего, `Escape` остаётся поповерам. Тот же конфликт
  решается **на месте**, когда слой вложен в страницу: подсказки темы в форме профиля
  (`ProfileForm.vue`) гасят `Esc` на поле (`stopPropagation`) и закрывают только список —
  второй `Esc` уходит страничному шорткату.
- **Профиль внизу рейла:** аватар 28px, имя и роль (`Администратор`/`Ученик` — уровень
  бэкенд пока не отдаёт); меню профиля (`Прогресс`, `Витрина`, `Админка`, `Выйти`)
  открывается с него, поэтому выход ровно в одном месте.
- **Заголовок страницы — один и скрытый** (`pages_single_title`, `section_remove_visible_title`):
  в пяти разделах (`/reading`, `/chat`, `/cards`, `/dictionary`, `/progress`) `h1`
  с названием остаётся в DOM, но визуально скрыт (`sr-only`); видимого
  абзаца-описания в контенте нет — название **и** описание живут в шапке оболочки
  (`description` в `utils/app-nav.ts` → подсказка у названия). Ритм страницы —
  **контент → 16px (`space-y-4`) → контент**, метки-надзаголовка «Раздел» нет.
  Кнопки действий (`Добавить слово`, `Настройки профиля`, `К занятиям`) остаются
  отдельной строкой над контентом, прижаты вправо (`ml-auto`). У вложенных экранов
  (`reading/[id]`, `chat/[id]`, `progress/drill/[topic]`) `h1` видимый и крупный —
  там это имя книги/занятия/темы, а не раздела. `title` вкладки —
  `<Раздел> · <бренд>`, бренд — из `useBranding().title` (`BRAND_TITLE`, не хардкод);
  у вложенных экранов — по содержимому: `Чтение · <книга> · <бренд>`,
  `<название занятия> · <бренд>`, `Прогресс · <тема> · <бренд>`.
- **Рейл на `lg+`: два состояния** (`surface-panel p-2.5`) — `expanded` 240px
  (`lg:w-60`) и `icons` 64px (`lg:w-16`). Переключают шеврон на строке «Разделы»
  (`aria-expanded`, подпись «Свернуть меню до иконок» / «Развернуть меню») и
  `Cmd/Ctrl+B` (`meta_b` в `defineShortcuts`). Состояние — cookie `shell_rail`
  (`expanded`/`icons`, год, `sameSite=lax`), читается на сервере, поэтому ширина
  приходит уже нужной (чужое/старое значение = `expanded`). В свёрнутом виде
  подписи — `sr-only` + тултип справа, бейдж «скоро» скрыт (текст уходит в
  тултип), пункты центрированы при той же высоте 36px, профиль — только аватар.
  Третьего состояния («спрятать») нет. На `<lg` рейл — выезжающая колонка
  (`fixed left-3.5 inset-y-3.5`) и всегда развёрнут: открывается «бургером» в шапке,
  закрывается оверлеем, `Escape` и сменой маршрута, фокус возвращается на «бургер».
  `visibility` на телефоне нужна, чтобы пункты закрытой колонки не ловили Tab.
- **Геометрия и скролл:** корень оболочки `h-[100svh] overflow-hidden`, контейнер
  `mx-auto max-w-[104rem] p-3.5 sm:p-4 lg:p-5 gap-3 lg:gap-4`, прокручивается только
  `<main class="overflow-y-auto">`. Корневые обёртки страниц поэтому без `mx-auto max-w-*`:
  ширину держат панели, узкие блоки внутри — свои `max-w-*`.
- **Высота экрана занятия** (`pages/chat/[id].vue`) — `h-full` от `<main>` оболочки:
  арифметики «вьюпорт минус шапка и отступы» больше нет, поэтому смена отступов
  оболочки ленту не ломает.
- **Раздел «Чтение»:** страницы `/reading` (библиотека) и `/reading/:id` (читалка),
  компоненты — `components/reading/`, настройки — `useReaderPrefs` (cookie `reading-prefs`).
  На `/reading/:id` подключён `useActivityTime('reading')` (время — в «План»; дочитанные главы
  пишет сервер). Устройство раздела, API и прогресс — `docs/areas/books.md`,
  словарь и поповер — `docs/areas/lexemes.md`, перевод предложения/абзаца —
  `docs/areas/llm.md` §«Перевод фрагмента».
- **Раздел «Карточки»:** `/cards` — одна карточка за раз, четыре режима `self`/`choice`/
  `production`/`exercises` одним сегментом кнопок (`CARDS_MODE_OPTIONS`; `DESIGN.md` §5 — сегмент,
  а не свитчи), счётчики дня, лимит новых в слайд-овере. Данные —
  `useAsyncData('cards-queue')`, режим — cookie `cards-mode` (`useCardsMode`, SSR рисует
  выбранный режим сразу), интервалы FSRS и счётчики приходят готовыми с сервера. Продукция (D26):
  `ProductionAnswer` (поле + разбор модели) и `RatingButtons` с предвыбранным
  предложением; текст ответа и разбор живут на странице, при `503`/лимите экран
  деградирует, а не теряет написанное. Четвёртый режим «Упражнения» (D32, 10.1) монтирует
  `components/exercises/ExerciseFlow.vue` и прячет счётчики/настройки карточек; без сети — блок
  «Упражнения офлайн недоступны» + «К самооценке». Время экрана — `useActivityTime('cards')`.
  У подписи интервала в `RatingButtons` нет
  `opacity-80`: полный `text-inverted` на `primary` — 5.98:1 тёмная / 6.29:1 светлая
  (было 4.41:1 — axe serious на `/design` и `/cards` снят). API, модель и состояния экрана —
  `docs/areas/cards.md`, поток упражнений — `docs/areas/exercises.md`.
- **Раздел «Упражнения»:** `/exercises` — библиотека учебниковых упражнений (D32, 10.2b):
  карточки из `GET /api/textbook-exercises` (`components/textbook/TextbookCard.vue`), CTA
  «Добавить упражнение» → `/exercises/new` (вставка текста → разбор моделью → черновик),
  `/exercises/:id` — прохождение с пропусками inline (`typing` или `bank`) и разбором
  после одного `POST /:id/attempt`. Компоненты — `components/textbook/*`, утилиты —
  `utils/textbook.ts`; секция «Учебниковые упражнения» есть на `/design`.
  `useActivityTime('exercises')` на `/exercises/:id` **пока не подключён** — минуты не
  считаются, баллы в «План» идут только от попыток (`textbook_attempts`, 10.2a). API и поток —
  `docs/areas/textbook-exercises.md`.
- **Раздел «Сочинения»:** `/essays` (список) и `/essays/:id` (текст и разбор),
  компоненты — `components/essays/`, типы/пределы/подписи — `utils/essays.ts`, API и
  модель — `docs/areas/essays.md`. Список: строка целиком — ссылка (`Row.vue`),
  статус — бейдж со словом и иконкой (`StatusBadge.vue`, цвет и подпись из
  `utils/essays.ts`), число ошибок — только когда они есть; создание — диалог
  «Новое сочинение» (`TopicDialog.vue`: тема от репетитора или своя, без модели
  остаётся ручной ввод). Экран сочинения: автосохранение черновика (debounce
  `ESSAY_DRAFT_SAVE_DEBOUNCE_MS` = 1,5 с, только `draft`, досылка перед уходом),
  `UTextarea` ≤8000 со счётчиком (`countEssayWords` — те же правила, что `countWords()`
  на сервере), «Отправить на разбор» с `Cmd/Ctrl+Enter` и подтверждением <30 слов,
  опрос статуса раз в `ESSAY_POLL_INTERVAL_MS` = 4 с до `reviewed`/`failed`
  (останавливается при уходе и после `ESSAY_POLL_MAX_ATTEMPTS` = 30 → «идёт дольше
  обычного» + «Проверить»), блок разбора `ReviewBlock.vue` («тема · было → надо»,
  `feedback`, `failed` → «Попробовать снова», `reviewed` → «Разобрать снова» с
  `force: true`), удаление с подтверждением. Опрос статуса запускает
  `immediate`-вотчер **только** при `import.meta.client`: `setInterval` в SSR
  запрещён (Nuxt ругается на глобальные таймеры).
- **Раздел «Словарь»:** `/dictionary` — счётчики (всего/новые/в повторении/освоенные),
  поиск с debounce 250 мс, фильтры по статусу и источнику, сортировка; состояние —
  в query-параметрах URL (`q`, `status`, `source`, `sort`), данные — один
  `useAsyncData` с ключом от них. Строка слова раскрывает деталь (контекст целиком,
  источник со ссылкой «Открыть в книге», последние 5 оценок, правка/удаление);
  форма — `UDrawer` на телефоне и `UModal` на десктопе (`Esc` закрывает —
  страничный шорткат, фокус — внутрь диалога). Компоненты —
  `components/dictionary/`, типы — `utils/lexemes.ts`, подписи и пределы —
  `utils/dictionary.ts`, API — `docs/areas/lexemes.md`.
- **Раздел «Настройки»:** `/settings` — один экран из шести блоков (повторение,
  занятия, голос, модели LLM, аккаунт, внешний вид), задачи `settings_page_llm_model`,
  `settings_chat_model_in_lessons` и `12.2_speech_tts`.
  Вход — только меню профиля («Настройки», `i-lucide-settings`), в рейле пункта нет.
  Данные — один `useAsyncData('app-settings')` на `GET /api/settings`; каждый блок
  сохраняет через `PATCH` и заменяет `data` целиком (сервер возвращает полный
  объект), поэтому дублей в БД нет: блоки правят те же ключи `cards`/`chat`/`llm`,
  что и `/cards` и чат. Компоненты — `components/settings/` (`CardsLimit` — 1..200,
  `ChatMode` — «Разбор»/«Свободный разговор» и селект «Модель для общения и
  заданий» (`llm.chat`) с кнопкой «Сохранить модель общения», `LlmModels` — только
  «Основная модель» (`llm.brain`) с кнопкой «Сохранить основную модель»,
  `SpeechSpeed` — секция «Голос»: ползунок «Скорость речи» 0.7–1.3 (шаг 0.05,
  дефолт 1.0) → `PATCH { speech: { ttsSpeed } }`, кнопка «Сохранить скорость»;
  `PasswordForm` — `PATCH /api/auth/password`), типы — `AppSettings`/`emptySettings()`
  в `utils/cards.ts` (третьего типа нет). **Типографика экрана** — по шкале
  `DESIGN.md` §3: `h2` блоков `text-base` (16px, `font-medium`), описания под ними и
  пояснения компонентов — `text-sm` (14px), строки аккаунта — `text-base`; практически
  здесь запрет на `text-xs` у пояснений, которые читает владелец (задача
  `settings_typography_readability`). Меряется не классом, а `getComputedStyle` в
  `e2e/tests/settings.spec.ts`. **Модель общения — часть занятий:** её
  контрол стоит рядом с режимом в блоке «Занятия» и существует в одном месте;
  в «Моделях» его нет намеренно (два селекта одной настройки разъезжались бы по
  значению). `PATCH` частичный: смена модели не сбрасывает режим и наоборот.
  «Внешний вид» — компактная **сводка** текущего вида
  (`components/settings/AppearanceSummary.vue`: профиль или «Чистые темы», тема,
  набор, акцент, узор (если не «Нет»), «Стекло, NN%» (если включено; NN —
  прозрачность = 100 − плотность, `title` «Стекло панелей»), шрифт, бейдж
  «черновик» при несохранённых правках) и кнопка «Открыть настройки вида»: она
  поднимает общий `useState('theme:panel-open')`, который читает штатная
  `ThemePanel` в шапке (контролы вида здесь не дублируются). Сводка только читает
  состояние (`useThemeProfile` → `useState`, заполнен SSR), поэтому обновляется без
  запросов — в том числе после закрытия панели; подписи — из
  `utils/theme-tune.ts` (`PALETTE_LABELS`, `ACCENT_LABELS`, `PATTERN_LABELS`,
  `FONT_LABELS`), своих копий в странице нет.
  Форма — чипы `flex flex-wrap` (`UBadge size="lg"` — 14px, потому что несут
  значение: `ui.badge` глобально остаётся 12px для меток, `DESIGN.md` §3), а не
  таблица строк: на 1440 высота секции 167–201px, на 390 — 224–258px, подписи
  переносятся, горизонтального скролла нет; у секции `self-start`, чтобы она не
  растягивалась по высоте соседнего «Аккаунта».
  Если в ответе нет секции `llm` (старый
  бэкенд), страница не падает в 500: блок «Модели» показывает `UAlert` +
  «Повторить», в «Занятиях» вместо селекта — пояснение, остальное добирается из
  `emptySettings()`.
- **Два лимита тем на «Дашборде» — не один:** `focus` (`progress.focus`) — темы для
  отработок, их по правилу D29 **не больше двух** (на бэке `FOCUS_MAX = 2`; он
  кормит экран `/progress` и его отработки), а витрина «Что
  подтянуть» — **top-3 по `progress.topics`**: это витрина частот, у неё свой лимит
  (`WEAK_SPOTS_COUNT`), и на `focus` она не опирается — иначе две строки и прочерк
  вместо третьей ошибки. Числа берутся из ответа `/api/progress`, на клиенте ничего
  не пересчитывается; `FOCUS_MAX` менять нельзя (правило ядра D29), меняется только
  источник строк витрины. Подробности агрегатов — `docs/areas/errors.md`.
- **Раздел «Прогресс» и «Настройки» в рейле не появляются намеренно** (D29: прогресс смотрят по
  запросу): входы — пункты «Прогресс» и «Настройки» в меню профиля (низ рейла в `layouts/app.vue`, на
  телефоне — аватар в шапке); блока «Отработка дня» на «Дашборде» нет — его сняли
  по решению владельца (в макете `/preview` такого раздела не было). `/progress` — сводка (три навыка с
  изменением за месяц, строка недели, счётчики), список тем (спарклайн, статус
  без «красных двоек», первые две — в фокусе, остальные под «Показать все») и
  деталь темы с примерами `excerpt → correction`; `/progress/drill/:topic` —
  отработка по одному заданию. Данные — один `useAsyncData` (`/api/progress`);
  компоненты — `components/progress/`, типы и подписи — `utils/progress.ts`, API и
  правила статусов — `docs/areas/errors.md`.
- **Сервисные ссылки**: «Витрина» (`/design`) всем, «Админка» (`/admin`) — только
  администратору: роль приходит из `GET /api/auth/me` (`useAuth().isAdmin`). Админка живёт
  в своём лейауте (`admin.vue`) — оболочку с ней не смешиваем.
- **Горячая клавиша**: Cmd+K (на не-Mac — Ctrl+K) открывает палитру команд —
  `defineShortcuts({ meta_k: … })`; своих слушателей `keydown` нет, `meta_k` сам
  превращается в Ctrl+K. Стрелки/Enter/Esc — работа `UCommandPalette` и модального окна,
  фокус после закрытия возвращается на прежний элемент (фокус-ловушка Nuxt UI).
- **Мобильный рейл**: ниже `lg` рейл выезжает по «бургеру» в шапке (`fixed left-3.5
  inset-y-3.5`), закрывается по Esc, клику по оверлею и смене маршрута, фокус
  возвращается на «бургер»; пока открыт — контент под ним не прокручивается,
  закрытый рейл невидим (`visibility`) и не ловит Tab.
- **Вид**: только компоненты Nuxt UI и семантические классы (`bg-default`, `bg-elevated`,
  `border-default`, `text-muted`); макетные классы `mock.css` в оболочку не переносятся
  (`DESIGN.md` §1–2). Виджет — на `useAsyncData` с постоянным ключом: данные приходят
  в HTML с сервера, повторного запроса при гидрации нет; ошибка API — прочерк, не падение.

## Макет `/preview` (примерка вида)

Пустой макет оболочки: приложение целиком (меню, шапка, карточки, состояния) до
появления настоящих разделов. Данных не запрашивает, бэкенд не нужен, `layout: false`.

| Файл | Роль |
|---|---|
| `app/pages/preview.vue` | композиция макета + панель примерки (`UPopover`, `chipClass()`, `aria-pressed`) |
| `app/assets/css/mock.css` | макетная палитра: `fill-*`, `wash-*`, `mock-bg-tint`, `mock-pattern-*`, `accent-*` (+ `accent-solid`, `accent-ink`), `font-*`, `--mock-page-bg`. Правила — **вне `@layer`**, см. «Правило CSS-слоёв» выше |
| `public/mock/bg-photo.jpg` | демо-фон режима «Изображение» |

`mock.css` подключается **самой страницей** (`import '~/assets/css/mock.css'` в
`preview.vue`), а не через `main.css` и не глобально (`nuxt.config.ts` → `css: ['~/assets/css/main.css']`):
в продукте этого файла нет, поэтому классы `mock-*` ни на один продуктовый экран не попадают
(перенос значений — блок «Наборы вида» в `main.css`, имена без префикса `mock-`). Его правила при этом
**намеренно вне `@layer`** — иначе они задавали бы порядок слоёв всему документу и гасили `border`
продукта (регрессия 2026-12-05, разбор — «Правило CSS-слоёв» выше).

**Дефолт — две чистые темы**: белый холст со светлыми карточками и чёрный холст с
графитовыми карточками (`fill: theme` / `night`), плотность 100% (поверхности непрозрачные),
узора нет, акцент — фирменный индиго, шрифт Rubik. Всё остальное (цвет фона, насыщенность,
узоры, плотность, шрифт) — необязательная примерка; к дефолтам возвращает кнопка
«Вернуть чистые темы» в панели (`resetTune()` → `normalizeTune(DEFAULT_TUNE)`).

Контракт «страница ↔ стили»: **цвета — только в `mock.css`**, в `.vue` hex нет
(`DESIGN.md` §2); страница выбирает вариант классом и передаёт числа CSS-переменными
(`--mock-fill-alpha`, `--mock-row-alpha`, `--mock-pattern-opacity`).

- Переменные заливки: `--mock-fill` (цвет панели), `--mock-fill-alpha` (плотность панели),
  `--mock-row-alpha` (плотность строки `.glass-row`, 0.72 от общей), `--wash-a` / `--wash-b`
  (пара цвета фона, она же краска узора).
- **Плотность заливки — одна настройка на все цвета.** Отдельного пресета «Стекло» нет:
  класс `fill-*` задаёт только цвет, а ползунок «Плотность заливки» (100% — чистый цвет,
  ниже — стекло) подставляет `--mock-fill-alpha` для текущей темы (дефолты: светлая 55%,
  тёмная 18%). Тёмные пресеты на пару ступеней светлее холста, иначе при 18% панель
  сливается с фоном.
- Фон: `pattern` (по умолчанию: слой узора своим цветом и прозрачностью) / `image`
  (фото + затемнение). Режима «Разводы» и размытых пятен нет. Слои снизу вверх:
  `.mock-bg-tint` (**ровный цвет**: `--wash-a` выбранного цвета фона, смешанный с
  `--mock-page-bg` в доле `--mock-bg-tint-mix`; градиента-«разводов» больше нет) →
  узор или фото → контент. Контейнер `pointer-events-none`, `fixed`, `-z-10`.
  Долю смеси задаёт ползунок «Насыщенность фона» (`bgSaturation`, 0–100%, дефолт 20%).
  «Белый» (светлая) и «Чёрный» (тёмная) — чистый холст: `wash-plain` даёт 100% и ползунок
  игнорирует; в списке «Цвет узора» этих вариантов нет (узор цветом холста не виден).
  Декоративного размытого пятна в шапке (было `bg-primary/15 blur-2xl` у кнопки «Карточки»)
  нет — владелец принял его за дефект отрисовки.
- Нейтральный тон **не настраивается**: наборов `neutral-*` нет, холст берётся из
  `--mock-page-bg` (slate-300 / slate-950), остальная нейтраль — из темы (`app.config.ts`).
- Акценты: в светлой теме яркие ступени (`-500`), в тёмной — их светлые варианты (`-400`).
  На каждый акцент три переменные: `--ui-primary` (кружки, иконки, заливки),
  `--mock-accent-ink` (мелкий текст на `bg-primary/10` — класс `accent-ink`),
  `--mock-accent-solid` (заливка кнопок с белым текстом — класс `accent-solid`;
  у бирюзового/зелёного/оранжевого яркая ступень для белого текста не проходит AA).
  «Чёрный / белый» заменён бирюзовым (`teal`); старый id `black` в cookie → `teal`.
- Узоры — только градиенты и SVG-маска, без картинок: `dots`, `grid`, `diagonal`,
  `rings`, `grain`, `none` (только цвет холста); цвет — `--wash-a` выбранного цвета узора.
  В панели «Цвет узора» и «Прозрачность узора» показываются только при выбранном узоре
  (`pattern !== 'none'`), иначе настройки не влияют ни на что и только забивают панель.

Настройки — cookie `preview-tune` (`useCookie` + `watch` с `deep`). У светлой и тёмной
темы **свои значения**; панель показывает набор и выбор текущей темы.

| Поле | Смысл |
|---|---|
| `accent` | акцент (бирюзовый вместо прежнего «чёрный / белый»); нейтрального тона в модели нет |
| `fill: { light, dark }` | цвет заливки: `theme` + пастель (светлая) / глубокие тона (тёмная) |
| `fillDensity: { light, dark }` | плотность заливки, 0–100% на тему (100% — чистый цвет) |
| `bg` | `pattern` / `image` |
| `bgColor: { light, dark }` | пара цветов фона (+ `plain` = белый/чёрный холст) |
| `bgSaturation` | насыщенность фона 0–100% (доля цвета фона в холсте), дефолт 20% |
| `pattern`, `patternColor: { light, dark }`, `patternAlpha` | тип узора, цвет (из набора фона своей темы), прозрачность 0–100% |
| `font` | шрифт-кандидат |

`normalizeTune(raw)` при чтении cookie: слияние с дефолтами, неизвестные id → дефолт,
проценты клампятся в 0–100. Значения первой итерации переводятся, а не сбрасываются:
`bg: 'washes'` → `pattern`, `fill: 'glass'` → `theme`, `glassAlpha` читается как
`fillDensity`, `accent: 'black'` → `teal`; поле `neutral` из старого cookie игнорируется. Старый или
частично заполненный cookie страницу не ломает, SSR и гидрация стабильны. Загруженное изображение живёт только в памяти вкладки
(`URL.createObjectURL`), в cookie не пишется.

Идеи по виду, которые сознательно не реализованы (шум на фоне вместо пятна и др.) —
`docs/design-ideas.md` (backlog, не задачи).

## API-клиент (useApi)

Прокси `/api/**` → backend — файл `server/routes/api/[...path].ts`: адрес берётся из
`runtimeConfig.apiBase` в момент запроса (а не из `routeRules`, которые выполняются
на этапе сборки и «запекают» адрес в бандл).


`composables/useApi.ts` — обёртка над `$fetch`:
- **Клиент**: `baseURL = runtimeConfig.public.apiBase` (`/api`) — браузер → свой
  origin → Nitro проксирует `/api/**` → backend (routeRules).
- **Сервер (SSR)**: `baseURL = runtimeConfig.apiBase` (`http://backend:3001/api`)
  — прямой server-to-server fetch, мимо CORS.
- При SSR проксирует `useRequestHeaders(['cookie'])` на backend (чтобы защищённые
  эндпоинты работали под SSR).
- Пути передаются БЕЗ `/api` (baseURL его содержит): `request('/users/count')`.

## Auth Flow (cookie-based, httpOnly + visible-флаг)

Два cookie (ставит backend на `/api/auth/login`):
- `auth_token` — httpOnly JWT (защищён от XSS; браузер отправляет автоматически на /api).
- `auth_logged_in` — visible-флаг `1` (без секрета; для UI «залогинен?» без сетевого запроса).

1. Форма → `useAuth().login()` → `POST /api/auth/login` → backend ставит оба cookie
   (и возвращает `{ access_token }` для обратной совместимости).
2. `useCookie('auth_logged_in')` — readable на клиенте (флаг); `useCookie('auth_token')`
   читается только на сервере (httpOnly).
3. `middleware/auth.ts`: проверяет флаг (клиент) / токен (сервер) + `user` state;
   при отсутствии user валидирует через `fetchUser()` (cookie отправляется автоматически).
4. `logout()` → `POST /api/auth/logout` (clearCookie оба) + локальная очистка.
5. Bearer-auth обратно совместим — старые клиенты/e2e работают через заголовок.

## Брендинг (SSR-safe)

`useBranding` грузит `GET /api/branding` через `useAsyncData` и применяет
`useHead({ title, link: [{ rel: 'icon', href }] })` — `<title>` и favicon приходят
в HTML с сервера (не пустой дефолт до гидратации).

## Тема (без FOUC)

- Выбор хранится в cookie `nuxt-color-mode` (`colorMode.storage = 'cookie'`).
- `plugins/color-mode-ssr.ts` ставит `class="light|dark"` на `<html>` **в SSR-ответе**
  (значение берётся из cookie — на сервере `useColorMode()` ещё не разрешён).
- В компонентах используем `useThemeMode()`, а не `useColorMode()`: иначе сервер и
  клиент рендерят разную тему → «Hydration completed but contains mismatches».
- Переключатель — `components/ThemeToggle.vue` (36×36, русские `aria-label`); он же
  в админке и на витрине `/design`.

### Профиль вида на `<html>` (поверх темы)

- Плагин `plugins/theme-profile.ts` в том же SSR-проходе ставит на `<html>` классы
  наборов (`accent-*`, `fill-*`, `font-*`, `.surface-glass`) и числовые переменные
  (доля тонировки `--page-bg-tint-mix`, плотность стекла `--surface-fill-alpha`
  из `glassAlpha`, прозрачность узора `--pattern-opacity`) из активного профиля — до первого кадра,
  поэтому нет ни вспышки чистых тем, ни «Hydration completed but contains
  mismatches».
- `class` и `style` идут через `useHead({ htmlAttrs })`: unhead склеивает их с
  классом `light`/`dark` из `color-mode-ssr.ts`.
- На «чистых темах» (`theme_profile` нет или id битый/удалён) атрибута `style` нет
  вовсе, классов наборов тоже — вид задают дефолтные токены `main.css`.
- Источник состояния на рендере — `useState`, cookie — только хранилище для
  следующих заходов; список профилей грузится на SSR один раз для вошедшего.
- Фон (тонирование холста и узор палитры) — не на `<html>`, а слоем `ThemeBackdrop`
  в `app.vue`: карта и причины — секция «Слои профиля вида» выше.

## Composables: SSR-правила (module-level → keyed-singleton)

Nuxt-композаблы (`useState`, `computed` на их основе, `useCookie`, `useHead` и др.)
требуют активного Nuxt-контекста (setup/plugin/middleware). Вызывать их **на уровне
модуля** (вне функции) нельзя — SSR падает с «A composable that requires
access to the Nuxt instance was called outside of a plugin, Nuxt hook, Nuxt
middleware, or Vue setup function».

Поэтому `useThemeMode.ts` и `useAuth.ts` используют **keyed-singleton-геттеры**,
вызываемые лениво внутри composable-функции (где контекст уже есть):

```ts
// ❌ module-level — SSR-краш
const isDark = computed(() => theme.value === 'dark');
export { isDark };

// ✅ keyed-singleton, вызывается внутри Nuxt-контекста
function themeState() { return useState<ThemePreference>('theme', () => 'system'); }
export function useIsDarkTheme() {
  const theme = themeState();
  return computed(() => theme.value === 'dark');
}
```

`plugins/theme.server.ts` вызывает `useIsDarkTheme()` **внутри тела плагина**
(`defineNuxtPlugin(() => { ... })`), а не импортирует module-level ref.

## Данные + loading (паттерн)

Раньше на админ-страницах данные копировались в `ref` через `watchEffect`, а спиннер
жил в отдельном `ref`. Это давало рассинхрон первого рендера: сервер уже показывал
строки, клиент начинал со «загрузки» → hydration mismatch.

Сейчас — один источник правды, без копирования:

```ts
const { data, status, refresh } = await useAsyncData('key', fetcher, {
  default: () => [] as Item[],
});

const items = computed(() => data.value ?? []);        // данные
const loading = computed(() => status.value === 'pending'); // флаг
await refresh();                                        // перезагрузка
```

Правило: состояние экрана вычисляется из `useAsyncData` (`data` / `status`),
а не дублируется в `ref` + `watch`.

## Runtime config

| Переменная | Контекст | Значение |
|---|---|---|
| `NUXT_PUBLIC_API_BASE` | client | `/api` (отн., через Nitro прокси) |
| `NUXT_API_BASE` | server (SSR) | `http://backend:3001/api` (dev: `http://localhost:3001/api`) |

Чтобы вынести frontend на отдельный сервер — сменить `NUXT_API_BASE` на публичный
URL backend (без правок кода).

## Порты и env-файлы (.env.local)

- `nuxt.config.ts` сам грузит `apps/frontend/.env.local` через dotenv (`override: true`) —
  Nuxt CLI (c12) подгружает только `.env`. Схема — та же, что у backend (`apps/backend/src/env.ts`).
- `devServer.port` берётся из `PORT` (fallback 3000) — **только для `nuxt dev`**;
  в проде порт задаёт `NITRO_PORT` (Docker/Nitro).
- Без правок кода настраиваются в `apps/frontend/.env` (под git) или `.env.local`
  (не под git, шаблон `apps/frontend/.env.local.example`): `PORT`,
  `NUXT_API_BASE`, `NUXT_PUBLIC_API_BASE`.
- При смене порта backend (`PORT` в `apps/backend/.env.local`) обновите
  `NUXT_API_BASE` у frontend (и `CORS_ORIGIN` у backend). После изменений
  перезапустите dev-сервер (`npm run kill:frontend` → `npm run dev:frontend:log`).

## Команды

| Команда | Описание |
|---|---|
| `npm run dev:frontend` | `nuxt dev` (порт из `PORT`, fallback 3000) |
| `npm run dict:fetch` | скачать офлайн-словарь читалки в `public/dict/en-ru` (пиненый zip + sha256; `-- --force` — перекачать); после этого работает поиск слова и e2e-часть `reader-word-lookup` |
| `npm run build:frontend` | `nuxt build` → `.output/` (Nitro server) |
| `npm run typecheck:frontend` | `nuxt typecheck` (vue-tsc --noEmit) |
| `npm run design:check:local` | вид + доступность: 3 страницы × 3 ширины × 2 темы, axe-core, скриншоты |
| `npm run design:check:local:auth` | то же с логином админом (`--auth`): `/cards`, `/dictionary`, `/reading`, `/progress`, `/chat` вместо редиректа на `/login` |
| `npm run design:check:prod` | то же на проде |
| `npm run ui:check:local` | быстрая проверка консоли/запросов без axe |
| `npm run test:visual` | визуальный эталон: 6 снимков `toHaveScreenshot` (пиксели, а не DOM); эталоны `e2e/tests/design-visual.spec.ts-snapshots/` в git |
| `npm run test:visual:update` | осознанно перезаписать эталоны вида (с предупреждением в выводе) |

## Common issues

1. **SSR падает на `document is not defined`** — доступ к `document`/`window`/
   `localStorage` только в `import.meta.client` / `typeof window !== 'undefined'`.
2. **SSR-краш «composable called outside...»** — `useState`/`computed` на уровне
   модуля. См. «Composables: SSR-правила»: выноси в keyed-геттеры внутри функции.
3. **Бесконечный спиннер / данные не появляются** — не дублируй `data` в `ref`:
   см. «Данные + loading (паттерн)».
4. **FOUC темы** — тема должна храниться в cookie, а класс на `<html>` приходить
   в SSR (`plugins/color-mode-ssr.ts`); в компонентах — `useThemeMode()`.
5. **404 на `/favicon.svg` + Vue Router warn** — favicon должен лежать в
   `apps/frontend/public/favicon.svg` (Nuxt отдаёт `public/` автоматически).
6. **401 на /admin под SSR** — cookie не проксируется: проверь `useApi` (useRequestHeaders).
7. **CORS на клиенте** — `CORS_ORIGIN` backend должен включать origin Nuxt.
8. **SW не регистрируется в dev** — так и задумано (`import.meta.dev`); проверять
   установку нужно на собранном приложении (`npm run build` + `node .output/server/index.mjs`)
   или на проде.
9. **После правки `sw.js` у клиента старое поведение** — не сменился `buildId`
   (кэш версионируется по адресу `/sw.js?v=<buildId>`); в dev воркер вообще
   не регистрируется — проверять на собранном приложении или на проде.
10. **Прозрачные кнопки в тёмной теме** — палитра объявлена не через `@theme static`,
    Tailwind 4 вырезал оттенки, на которые ссылается тема.
11. **Иконки не рисуются** — не установлена коллекция (`@iconify-json/lucide`) или
    сработал `fallbackToApi` (внешний запрос); путь эндпоинта не должен попадать в `/api/**`.
12. **Значения на сервере и в браузере разошлись** — даты форматируй через
    `utils/datetime.ts`, таблицы с async-данными держи в `<ClientOnly>`.
13. **`setInterval` упал при SSR** — таймеры только при `import.meta.client`: Nuxt
    ругается на глобальные таймеры на сервере. Пример — опрос статуса разбора в
    `/essays/:id` (`immediate`-вотчер статуса с проверкой `import.meta.client`).