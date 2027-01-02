# Tasks Index

Источник истины и порядка задач — этот файл (см. `tasks/rules.md`). Порядок — сверху вниз в разделе **Todo**. Крупные задачи пронумерованы префиксом — выполнять по номеру.

## Todo
<!-- готовые к реализации задачи, порядок — сверху вниз -->

<!-- Этап 10 закрыт 2026-12-31: 10.1, 10.2 (выложены 2026-12-24) и 10.3 (конструктор сценария, принят 2026-12-31, на прод не выложен). Todo пуст; этап 11 — черновик видения (40-scope.md). -->


<!-- Этап 10 (после 8–9): «Упражнения» — интерактивные учебниковые + конструктор (D32). -->
<!-- Этап 11 (черновик, видение владельца): «Контент и навыки из внешних источников» — подборки статей/подкастов под уровень, проверка понимания, обсуждение; см. docs/tutor/40-scope.md. -->

<!-- Этап 12 (решение владельца 2027-01-01): «Голос» — 12.1 голосовой ввод (STT Groq), 12.2 озвучка (Piper Ryan + скорость голоса), 12.3 голосовой режим без текстового окна (круг, стоп-слова). -->
<!-- Этап 12 «Голос» закрыт 2027-01-02: 12.1, 12.2, 12.3 — Todo пуст; выложены на прод 2027-01-02 (вместе с шагом 10.3). -->


## NeedInfo
<!-- задачи, ожидающие ответа. Вопросы — внутри файла -->




## Errors
<!-- задачи, которые не удалось решить технически -->

## Done
<!-- выполненные задачи. Файл перенесён в done/, детали — внутри файла -->
- [12.3_voice_mode.md](done/12.3_voice_mode.md) — этап 12.3 (D24): голосовой режим (speech mode) двух видов — «С чатом» (лента видна, вместо композера `VoiceChatPanel` с мини-`VoiceOrb` 80px, распознанный текст автоотправляется и виден в ленте, ответ репетитора приходит текстом и озвучивается) и «Без чата» (экран `/voice/:id`, круг `VoiceOrb` ≤320px с амплитудой, `prefers-reduced-motion`); вход в любой вид сразу слушает; цикл listening→transcribing→thinking→speaking→listening, barge-in, probe-стоп-слова ~8 с (429 → деградация до тапа, сброс на новом входе), `settings.speech.stopWords` (дефолт 8 фраз, ≤20×≤40); кнопка скорости речи в шапке `/chat/:id` (`1.00×` → поповер-ползунок 0.7–1.3/0.05 → `PATCH /api/settings speech.ttsSpeed`); typecheck/build exit 0, unit 40 passed, e2e voice-mode 7 + chat-voice-mode 3 + регрессия 15 = 25 passed, design-check 12/12 + «С чатом» 390 без проблем, verifier pass (2027-01-02)

- [12.2_speech_tts.md](done/12.2_speech_tts.md) — этап 12.2 (D24): озвучка ответов репетитора локальным Piper `en_US-ryan-high` — `POST /api/speech/tts` (JWT, `audio/wav`, кэш `sha256(text+speed)` с `X-TTS-Cache: hit|miss`, 400/502/503, таймаут 15 с), `settings.speech.ttsSpeed` 0.7..1.3 шаг 0.05, переключатель «Озвучка» в шапке `/chat/:id` (localStorage), кнопка 36×36 у сообщения, автоозвучка после SSE, секция «Голос» в `/settings`, блок на `/design`; typecheck/build exit 0, unit 16 passed, e2e tts 10 passed / 1 skipped (fake-piper) и 4 passed / 7 skipped (`TTS_ENABLED=false`), chat-tts 5 passed, регрессия 27 passed, design-check 8/8 + `/design` 4/4 без проблем, живой Piper wav 22.05 кГц 3.8 с (2027-01-02)

- [12.1_speech_input.md](done/12.1_speech_input.md) — этап 12.1 (D24): голосовой ввод в чате — микрофон 36×36 в композере `/chat/:id`, серверный STT Groq `whisper-large-v3-turbo` (`POST /api/speech/transcriptions`, авто-язык, без автостопа, файл ≤25 МБ), текст дописывается в поле ввода, ошибки с «Повторить», блок на `/design`; typecheck/build exit 0, unit 6 passed, e2e 32 passed / 1 skipped (speech, chat-voice, регрессии), design-check 4/4 без проблем (2027-01-01)

- [design_theme_palettes_refine.md](done/design_theme_palettes_refine.md) — настройки вида: цвета палитр и пяти акцентов переведены на шкалы Radix Colors (поверхности/холсты — нейтрали с хромой ≤ 0.02 вместо насыщенных 700–900 Tailwind, «Сад» в тёмной — `#272a29`/`#141c18`, акценты — ступени 9–11 в четырёх ролях), удалён костыль `fill-pine/fill-plum`, дефолт «чистых тем» не менялся; возвращён ползунок «Прозрачность стекла» 5–45% (`glassAlpha` 55–95%, дефолт 72, фронт + серверное зеркало), сводка «Стекло, 28%»; e2e 39 passed (theme-profiles 22 + theme-tokens 8 + settings 9), эталоны не изменились, design-check 42/0, полный e2e 250 passed / 1 failed (cards-production — dev-БД очередь 48/50, не связано) (2027-01-01)

- [design_theme_palettes.md](done/design_theme_palettes.md) — настройки вида: курируемые палитры вместо свободных ползунков — `ThemeTune` из пяти полей (`palette` + `accent` из списка набора + `pattern` + `glass` 72% + `font`), таблица `PALETTE_DEFS` (заливка + тонировка холста + допустимые акценты на обе темы, без новых цветов), нормализация старой формы JSON без миграции БД; `ThemePanel` из пяти блоков без ползунков/фото/режимов фона, сводка на `/settings` (набор · узор · стекло), секция «Палитры» на `/design`; e2e 37 passed (theme-profiles 20 + theme-tokens 8 + settings 9), полный e2e 256 passed / 6 skipped, design-check 42/0, эталоны не изменились (2027-01-01)

- [10.3_scenario_constructor.md](done/10.3_scenario_constructor.md) — этап 10.3 (D32): конструктор сценария по описанию словами — `ScenarioExercisesModule` (`propose` через LLM `scenario_build`, `chunk_grade` для семантики, идемпотентная попытка, деградация модели без 500), незнакомые чанки → словарь/карточки, неверные ответы → журнал ошибок, темы → промпт репетитора, +3 балла в «План»; `/exercises/constructor`, `/exercises/scenario/:id`, секция «Сценарии» на `/exercises`, блок на `/design`; e2e 17 passed / 1 skipped, design-check 6/6 без проблем (2026-12-31)
- [10.2b_textbook_exercises_ui.md](done/10.2b_textbook_exercises_ui.md) — этап 10.2b (D32): экран `/exercises` — библиотека, `/exercises/new` (вставка текста → разбор моделью → предпросмотр с эталонами → сохранение), `/exercises/:id` (прохождение: ввод в пропуски и банк слов drag/тап, разбор, итог, повтор с тем же `attemptId`), секция на `/design`; design-tester PASS, полный e2e 232 passed / 0 failed / 5 skipped, выложено на прод (2026-12-24)

- [10.2a_textbook_exercises_backend.md](done/10.2a_textbook_exercises_backend.md) — этап 10.2a (D32): бэкенд учебниковых упражнений — модуль `textbook`, таблицы `textbook_exercises`/`textbook_attempts` (миграция `AddTextbookExercises`), `/api/textbook-exercises/*` (`parse` через LLM purpose `textbook_parse`, CRUD, `attempt` с проверкой/идемпотентностью), +2 балла в «План»; e2e `textbook-exercises` (13 passed / 1 skipped), затронутые спеки 58 passed / 0 failed / 5 skipped (2026-12-24)

- [10.1_primitive_exercises_to_cards.md](done/10.1_primitive_exercises_to_cards.md) — этап 10.1 (D32): режим «Упражнения» в «Карточках» (четвёртый в сегменте `cards-mode`, `ExerciseFlow.vue`, офлайн-блок «К самооценке»), `/exercises` — заглушка «Учебниковые упражнения»; design-tester PASS, полный e2e 209 passed / 0 failed / 4 skipped, выложено на прод (2026-12-24)

- [09_backups_restic_restore.md](done/09_backups_restic_restore.md) — этап 9: внешний restic-бэкап на `pi-agent` (SFTP, `backup-restic.sh`), тест восстановления на чистом томе (`restore-test.sh`), cron, выкладка этапов 6–9 на прод (миграции `AddExercises`/`AddPlanner`/`AddReadingEvents`), прод-приёмка, доки (2026-12-24)
- [09_acceptance_fixes.md](done/09_acceptance_fixes.md) — доводка после приёмки: `POST /planner/plan/propose` → `200`, `/design` без 401 в демо (`ProfileForm demo`), контраст `RatingButtons` 4.41→5.98/6.29, зоны ≥36×36 (`/login`, `/reading`, `/design`); design-tester PASS (2026-12-24)
- [09_e2e_green.md](done/09_e2e_green.md) — полный e2e зелёный: чистка сочинения в `error-tracking.spec`, устойчивость `planner.spec` к полу сочинений, гидрация в `planner-ui`, детерминированный снимок `/cards` на стабе очереди, `Greeting` `grow`, эталоны пересозданы; 204 passed / 0 failed / 4 skipped (2026-12-24)

- [plan_skill_priorities.md](done/plan_skill_priorities.md) — этап 9: приоритеты навыков 1–10 вместо баллов и процентов: `skills` в анкете вместо `focus`, микс под капотом (`skillsToMix`, наибольшие остатки), GoalForm без ручного ввода («N % от цели», «Полегче»/«Амбициознее»), панель «Приоритеты» `SkillsPanel`, аудирование в промпты без модуля, D35; e2e переписаны (40 passed / 4 skipped), приёмка вида PASS (2026-12-21)

- [plan_reading_activity.md](done/plan_reading_activity.md) — чтение в «Плане»: 6-й модуль `reading` в интенсивности (дочитанная глава = 2 балла, журнал `reading_events`, миграция `AddReadingEvents`, пишет `BooksService.saveProgress` при переходе главы вперёд) и времени (`useActivityTime('reading')` на `/reading/:id`), чтение в миксе (5 модулей), поле «Чтение» в форме цели, демо `/design`; e2e расширены (35 passed / 0 failed / 3 skipped), приёмка вида PASS (2026-12-21)

- [08.2_planner_tutor.md](done/08.2_planner_tutor.md) — этап 8.2: репетитор-планировщик — анкета «зачем учите язык» в `settings.planner.plan` (`GET/PATCH /api/planner/plan`), предложение цели и микса моделью `POST /api/planner/plan/propose` (Zod + пост-обработка, rationale, черновик в форму цели), `drift` в `stats` (только подсказка), строка о цели в промпте репетитора, панель анкеты и карточка на `/plan`, секция на `/design`; e2e `planner-plan` + `planner-ui`, 42 passed, design-tester PASS (2026-12-21)

- [08.1_planner_activity.md](done/08.1_planner_activity.md) — этап 8.1: модуль `planner` (интенсивность по весам модулей из существующих таблиц, время в `planner_activity_time`, `GET /api/planner/stats`, `POST /api/planner/time`, `GET/PATCH /api/planner/goal` в `settings.planner`), экран `/plan` (сегодня/цель, недельный график с двумя показателями, streak по активности, дни без занятий, открытия, микс, форма цели), замер активного времени на 5 экранах, пункт «План» в рейле, секция на `/design`; e2e `planner` + `planner-ui`, 36 passed (2026-12-15)

- [07_exercises_screen_ui.md](done/07_exercises_screen_ui.md) — этап 7: упражнения на чанках, фронтенд — раздел «Упражнения» в рейле, экран `/exercises` с рендерерами `mask`/`choice`/`typing`/`order`, один `POST /attempt` на прохождение с `attemptId`, итог дня и пустые состояния, секция на витрине `/design`, контраст ховера `primary outline` через `bg-primary-soft` (2026-12-14)

- [06_exercises_scaffold_backend.md](done/06_exercises_scaffold_backend.md) — этап 7: упражнения на чанках, бэкенд — рецепты-данные `exercise_recipes` + примитивы `mask`/`choice`/`typing`/`order`, `GET /api/exercises/daily`, `POST /api/exercises/attempt` с мягкой проверкой, попытки в `exercise_attempts` (2026-12-14)

- [05_essays_full_cycle.md](done/05_essays_full_cycle.md) — этап 6: таблица `essays` и модуль `/api/essays`, тема от репетитора по профилю, разбор через дистилляцию, экран `/essays`, слова из сочинения в карточки (2026-12-13)
- [04_offline_review_snapshot_outbox.md](done/04_offline_review_snapshot_outbox.md) — офлайн-повторения (D23): `GET /api/cards/snapshot`, IndexedDB-снимок и outbox, `POST /api/reviews/batch` с `clientEventId`, сервис-воркер (2026-12-13)
- [03_cards_production_review_ui.md](done/03_cards_production_review_ui.md) — продуктивное повторение, фронтенд: режим «Своими словами» на `/cards`, разбор модели, право переоценки, лимит дня, деградация (2026-12-13)
- [02_cards_production_grading.md](done/02_cards_production_grading.md) — продуктивное повторение, бэкенд: `POST /api/reviews/production` (LLM по смыслу), `reviews.llm_rating`, ошибки письма сразу в `error_events`, лимит `productionPerDay` (2026-12-13)
- [01_placeholders_contrast_and_esc.md](done/01_placeholders_contrast_and_esc.md) — контраст плейсхолдеров ≥4.5:1 в обеих темах через токен `--ui-text-dimmed`, первое `Esc` в списке тем закрывает только список (2026-12-13)

- [profile_error_examples_optional.md](done/profile_error_examples_optional.md) — в частых ошибках пример необязателен, поле «Тема» подсказывает темы из журнала репетитора (`GET /api/progress`) (2026-12-12)
- [header_section_title_size.md](done/header_section_title_size.md) — название раздела в шапке 16px/20px вместо 14px, высота шапки остаётся 54px, инвариант проверяется e2e (2026-12-12)
- [settings_appearance_summary.md](done/settings_appearance_summary.md) — блок «Внешний вид» на `/settings`: живая сводка профиля/темы/акцента/заливки/фона/шрифта чипами + бейдж «черновик» вместо пустой карточки (2026-12-12)
- [settings_typography_readability.md](done/settings_typography_readability.md) — на `/settings` заголовки блоков 16px, описания и пояснения 14px, строки аккаунта 16px; правило зафиксировано в `DESIGN.md` §3 (2026-12-12)
- [settings_chat_model_in_lessons.md](done/settings_chat_model_in_lessons.md) — выбор «Модели для общения» перенесён в блок «Занятия», в «Моделях» осталась только основная модель, контрол один (2026-12-12)
- [llm_chat_model_resilience.md](done/llm_chat_model_resilience.md) — убран `llm_unavailable` и 5–6-секундные ретраи: дефолт `nemotron-3.5-super-vl:free`, один короткий повтор при 429 и сразу резерв, кулдаун 60 с, каталог без несовместимых с `reasoning:false`, секция `catalog` в health (2026-12-12)
- [deploy_stage2_acceptance.md](done/deploy_stage2_acceptance.md) — выкладка этапа 2 на LXC, `LLM_MODELS`/`LLM_DAILY_TOKEN_LIMIT`, живая приёмка на провайдере (перевод, чат, лексика, ошибки, отработки), фикс «думающих» моделей и 429 (2026-12-11)
- [reader_sentence_paragraph_translation.md](done/reader_sentence_paragraph_translation.md) — перевод предложения/абзаца через LLM-шлюз, кэш `translations` по sha256, кнопки в поповере и у абзаца (2026-12-11)
- [chat_lexeme_extraction.md](done/chat_lexeme_extraction.md) — «Лексика из занятия»: POST /api/sessions/:id/lexeme-candidates, диалог предпросмотра с правкой, сохранение в словарь + карточки (2026-12-11)
- [settings_page_llm_model.md](done/settings_page_llm_model.md) — страница «Настройки»: повторение/занятия/модели/аккаунт/вид, каталог 5 free-моделей, `llm.brain`/`llm.chat` в `settings`, fallback при 404 (2026-12-11)
- [cards_mode_switch_compact.md](done/cards_mode_switch_compact.md) — свитч «С выбором ответа»: трек 36×20, зона клика 36×36, без `description` (2026-12-06)
- [section_remove_visible_title.md](done/section_remove_visible_title.md) — в 5 разделах `h1` скрыт (`sr-only`), видимым остаётся описание (2026-12-06)
- [remove_theme_bg_mode.md](done/remove_theme_bg_mode.md) — три режима фона («Цвет»/«Узор»/«Фото»), `theme` оставлен legacy-значением (2026-12-06)
- [theme_panel_save_overlap.md](done/theme_panel_save_overlap.md) — «Сохранить» вынесена в фиксированный футер панели вида, скроллится только тело (2026-12-06)
- [theme_profile_isolation.md](done/theme_profile_isolation.md) — профили вида изолированы: новый профиль из чистых тем, сброс темы при входе/выходе, e2e на смену аккаунта (2026-12-06)
- [week_activity_panel_scale.md](done/week_activity_panel_scale.md) — «Активность за неделю» растягивается на высоту правой колонки (пол 96px, 182/172/104px по окнам) (2026-12-06)
- [home_fit_viewport.md](done/home_fit_viewport.md) — главная фиксируется в `100svh`: цепочка высот, компактный `short`, прокрутка только внутри панели (2026-12-06)
- [rename_today_dashboard.md](done/rename_today_dashboard.md) — раздел «Сегодня» → «Дашборд» (рейл, шапка, палитра, title вкладки), маршрут и иконка те же (2026-12-06)
- [greeting_remove_section_label.md](done/greeting_remove_section_label.md) — метка «Сегодня» убрана из панели приветствия, название раздела остаётся в шапке/рейле (2026-12-06)
- [weak_spots_top3.md](done/weak_spots_top3.md) — «Что подтянуть»: top-3 тем из `progress.topics` с числом ошибок и частотой, фокус ≤2 не тронут (2026-12-06)
- [pill_buttons.md](done/pill_buttons.md) — все `UButton` с полным скруглением (`app.config.ts`), локальные радиусы на кнопках запрещены, e2e-инвариант в `design-surfaces` (2026-12-06)
- [home_greeting_metrics.md](done/home_greeting_metrics.md) — приветствие на главной по высоте/отступам макета: `short:py-2.5`, `h1 text-lg`, подзаголовок скрыт, кнопки 32/36px (2026-12-06)

- [03_theme_profiles_server.md](done/03_theme_profiles_server.md) — профили вида на сервере (≤3, `409` на 4-й), активный профиль в cookie на устройстве с SSR-применением, панель «Настройки вида» в шапке, фото фона 2 МБ (`POST /api/files`, локальный fallback без S3), `DESIGN.md` §1–2 + D30, e2e `theme-profiles` (2026-12-05)
- [02_mockup_surfaces_tokens.md](done/02_mockup_surfaces_tokens.md) — поверхности по макету: токены `main.css` (заливка + плотность/blur, `wash-*`, `.page-bg-tint`, `pattern-*`, 5 акцентов AA, 4 шрифта), `mock.css` только для `/preview`, витрина `/design`, e2e `theme-tokens` (2026-12-05)
- [01_mockup_shell_layout.md](done/01_mockup_shell_layout.md) — оболочка строго по макету `/preview`: рейл 240px всегда виден, шапка-строка (раздел/дата/поиск/тема/аватар), профиль внизу рейла, скролл только в `main`, мобильный drawer; состояния рейла удалены, e2e `shell-rail` (2026-12-05)
- [03_design_visual_baseline.md](done/03_design_visual_baseline.md) — скриншот-эталоны Playwright (6 снимков: `/`, `/cards`, `/design`), `npm run test:visual` / `test:visual:update` (2026-12-04)
- [02_design_surfaces_all_screens.md](done/02_design_surfaces_all_screens.md) — поверхности макета на всех экранах: UCard через `app.config.ts` (28px, грань вместо тени), ручные панели, строки/ховер, e2e `design-surfaces` (2026-12-04)
- [01_design_check_auth.md](done/01_design_check_auth.md) — design-check: режим `--auth` (логин админом через cookie, креды из env/`.env`), скрипт `design:check:local:auth`, доки (2026-12-04)

- [admin_logout_compact.md](done/admin_logout_compact.md) — админка: иконка выхода 36×36 рядом с логином вместо широкой кнопки, e2e в `basic` (2026-12-04)
- [today_home_mock.md](done/today_home_mock.md) — «Сегодня» 1:1 по макету `/preview` (приветствие, 4 показателя, план, занятия, слово дня, «что подтянуть», активность), бэкенд `streak`/`weekCount`/`word-of-day`, e2e `today-home` (2026-12-04)

- [week_activity_home_only.md](done/week_activity_home_only.md) — «Активность за неделю» только на «Сегодня», шапка виджета 28px в одну строку, высота ленты занятия 128/96px, e2e в `shell-rail` (2026-12-04)

- [pages_single_title.md](done/pages_single_title.md) — один `h1` на раздел и одна строка описания, ритм 8/16px, `title` вкладки «Раздел · бренд», e2e `page-titles` (2026-12-04)

- [shell_rail_states.md](done/shell_rail_states.md) — оболочка: шапки на `lg+` нет, рейл в трёх состояниях (256/64/0) с cookie и SSR, hover/Tab-раскрытие, «Найти»/тема/профиль в рейле, мобильная полоса 44px, e2e `shell-rail` (2026-12-04)

- [progress_and_error_drills.md](done/progress_and_error_drills.md) — экран «Прогресс» (навыки, темы, тренды, свои примеры), мини-отработки «исправь предложение» на реальных ошибках, карточка на «Сегодня», мягкая коррекция в чате с тумблером «Разбор», e2e `progress-drills` (2026-12-03)

- [error_tracking_core.md](done/error_tracking_core.md) — журнал ошибок и уровень под капотом (D29): `error_topics`/`error_events`, фоновая дистилляция с пост-обработкой, агрегаты «на 100 слов» с затуханием, «темы в фокусе», `LevelService` с гистерезисом, e2e `error-tracking` (2026-12-03)

- [chat_sessions_profile.md](done/chat_sessions_profile.md) — чат с репетитором: профиль ученика, занятия и сообщения, SSE-стриминг через Nitro, промпт из профиля + 20 сообщений, экраны `/chat`, `/chat/:id`, «Занятия» активны, e2e `chat-sessions-profile` (2026-12-03)

- [llm_gateway.md](done/llm_gateway.md) — шлюз к OpenRouter через прокси VPN-gateway (D27): только `:free`-модели, стрим + JSON-Zod, журнал `llm_calls`, дневной лимит, `GET /api/llm/health`, `npm run llm:ping`, e2e `llm-health` (2026-12-03)

- [cards_intake_and_list.md](done/cards_intake_and_list.md) — карточки/словарь, часть 2: раздел «Словарь» (`/dictionary`) — CRUD `lexemes`, поиск/фильтры/сортировка в URL, форма добавления/правки, soft delete с карточками, e2e `dictionary` (2026-12-03)

- [cards_srs_review.md](done/cards_srs_review.md) — карточки, часть 1: FSRS (`ts-fsrs`), две карточки на лексему, лимит новых, режим выбора, экран `/cards` (2026-12-03)

- [reader_word_lookup.md](done/reader_word_lookup.md) — читалка, часть 2: офлайн-словарь en-ru, тап по слову → перевод, «В словарь» → `lexemes` с контекстом-предложением (2026-12-03)

- [reader_library_and_reading.md](done/reader_library_and_reading.md) — читалка, часть 1: раздел «Чтение», загрузка EPUB/FB2, парсинг в главы, `/reading` и `/reading/:id`, типографика, прогресс (2026-12-03)

- [nav_link_tap_target.md](done/nav_link_tap_target.md) — ссылка «Компоненты» в шапке: `size="lg"` → 144×36 на 768 (порог 36×36 соблюдён), шапка не переполняется (`layouts/default.vue`) — fast lane (2026-12-02)

- [shell_rail_and_command_palette.md](done/shell_rail_and_command_palette.md) — этап 1 закрыт: оболочка (рейл, Cmd+K палитра, мобильный drawer), виджет «активность за неделю» на `app_opens`, чистые темы в токенах, `role` в `/api/auth/me` (2026-12-02)
- [theme_toggle_tap_target.md](done/theme_toggle_tap_target.md) — кнопка темы: один компонент `ThemeToggle` (36×36, русская подпись) во всех лейаутах и на витрине (2026-12-02)
- [preview_continue_button_contrast.md](done/preview_continue_button_contrast.md) — `/preview`: кнопка «Продолжить» снова с заливкой (убран цикл custom property в `accent-solid`) (2026-12-02)

- [preview_tune_cleanup.md](done/preview_tune_cleanup.md) — макет `/preview`: яркие акценты в светлой теме, бирюзовый вместо «чёрный/белый», без «Серого тона», ровный фон без разводов, настройки узора только при выбранном узоре (`preview.vue`, `mock.css`) (2026-12-02)
- [app_opens_counter.md](done/app_opens_counter.md) — счётчик открытий `app_opens`: таблица + миграция, публичные `POST /api/app-opens` и `GET /api/app-opens/stats` (7 дней в SQL), плагин записи раз в сессию, API-спека (2026-12-02)

- [preview_fill_and_patterns_refine.md](done/preview_fill_and_patterns_refine.md) — макет `/preview`: плотность заливки вместо «стекла», только узоры, рабочий цвет фона, файл идей `docs/design-ideas.md` (`preview.vue`, `mock.css`) (2026-12-01)

- [theme_fills_and_patterns.md](done/theme_fills_and_patterns.md) — макет `/preview`: «стекло» как заливка в обеих темах + ползунок прозрачности, раздельные наборы заливки/фона по темам, режимы и узоры фона с цветом (`preview.vue`, `mock.css`) (2026-12-01)

### Каркас и инструменты (эпоха шаблона `vibecode-setup`)

Файлы — в `done/`, отчёты о реализации сохранены как история.

- [01_transfer_task_mechanics.md](done/01_transfer_task_mechanics.md) — перенос механики очереди задач: `tasks/` + 4 скилла + сабагенты `code-solver`/`e2e-writer`, доработка e2e-инфры
- [02_strip_business_functionality.md](done/02_strip_business_functionality.md) — убрать бизнес-функционал (reminders, telegram-settings), оставить каркас: auth + users + публичный счётчик
- [03_db_migrations_dual_mode.md](done/03_db_migrations_dual_mode.md) — два режима БД (`DB_SYNCHRONIZE`), `data-source.ts`, baseline-миграция, npm-скрипты `migration:*`/`db:*`
- [04_admin_panel_horizontal_menu.md](done/04_admin_panel_horizontal_menu.md) — админ-панель с горизонтальным меню, `useBranding`, `ThemeToggle`, публичный `GET /api/branding`
- [s3_file_service.md](done/s3_file_service.md) — модуль `files/` на S3 SDK v3 (upload/delete/stream/presigned + `FileEntity`)
- [ssr_and_portable_deploy.md](done/ssr_and_portable_deploy.md) — миграция frontend на Nuxt SSR (history-роутинг, cookie-auth) + разделение на два сервиса

### Схемы деплоя, отменённые D16

Реализованы и работали в эпоху шаблона; после перехода на один сервер + `docker compose` **не используются**.
Скрипты и конфиги — `archive/deploy/`, обоснование — `docs/tutor/10-decisions.md` (D16) и `archive/README.md`.

- [05_ansible_local_deploy.md](done/05_ansible_local_deploy.md) — ansible на сервере: Docker/compose + общий nginx-proxy + acme
- [ci_two_stage_deploy.md](done/ci_two_stage_deploy.md) — деплой в 2 этапа через GitLab CI (build → Registry → deploy)
- [sops_encrypted_envs.md](done/sops_encrypted_envs.md) — SOPS+age: секреты деплоя зашифрованы в git
- [zero_downtime_deploy.md](done/zero_downtime_deploy.md) — blue-green слоты frontend+backend без простоя

### Служебные файлы

- [tasks_list_raw.md](done/tasks_list_raw.md) — исходный список замечаний владельца (2026-12-06); разложен в 12 задач: `home_greeting_metrics` … `home_fit_viewport`
- [design_remarks_raw.md](done/design_remarks_raw.md) — исходный список замечаний по дизайну оболочки (2026-12-04); разложен в 5 задач: `shell_rail_states`, `pages_single_title`, `week_activity_home_only`, `today_home_mock`, `admin_logout_compact`
- [questions_closed.md](done/questions_closed.md) — вопросы по декомпозиции первых задач (все закрыты, ответы внесены в файлы задач)
- [small_tasks_raw.md](done/small_tasks_raw.md) — исходный короткий список идей (для `task-list-converter`)
