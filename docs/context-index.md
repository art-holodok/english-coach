# Context Index — карта документации

Точка входа — `../agents.md` (правила + карта), затем `tutor/README.md` → `tutor/90-state.md`
(где мы сейчас). Этот файл — полный перечень того, что читать под конкретную задачу.

## Документация проекта

| Файл | Область | Когда использовать |
|------|---------|-------------------|
| `../README.md` | Обзор, быстрый старт, деплой (кратко) | Первый контакт |
| `../agents.md` | Карта и жёсткие правила для AI-агентов | Перед работой агента |
| `../DESIGN.md` | Правила интерфейса: токены, роли, состояния, проверки | Любая UI-правка |
| `design-ideas.md` | Backlog идей по виду (не задачи): шум на фоне, дрейф, пресеты вида | Когда ищешь, что улучшить в виде |
| `tutor/README.md` | Обзор проекта, как продолжить | Точка входа в проектную часть |
| `tutor/00-context.md` | Владелец, боли, устройства, ограничения | Понять «почему так» |
| `tutor/10-decisions.md` | Журнал решений D1–D35 (D13 заменено D28; D30 — кастомизация темы профилями, D31 — перевод предложения/абзаца через свой LLM-шлюз, D32 — учебниковые упражнения, D33 — интенсивность и время «Плана», D34 — репетитор-планировщик, D35 — приоритеты навыков 0..10 вместо баллов/процентов) | Перед изменением архитектуры |
| `tutor/20-architecture.md` | Топология, модули, данные, офлайн-механика | Проектирование модулей |
| `tutor/30-ai-and-agents.md` | LLM, learner profile, pi-worker, инструменты | Работа с AI-частью |
| `tutor/40-scope.md` | Этапы v1, приёмка, вне скоупа | Планирование задач |
| `tutor/50-risks-and-questions.md` | Риски, чек-листы, открытые вопросы, журнал | Перед стартом и на развилках |
| `tutor/60-owner-guide.md` | Руководство владельца без техники | Что можно самому, когда звать агента |
| `tutor/70-runbook.md` | **Эксплуатация:** LXC, DuckDNS, ZeroTier, запуск, приёмка, бэкапы (§5: cron + restic на `pi-agent`, §6: `restore-test.sh`), траблшутинг, деплой (§8: rsync, миграции, логи LLM, 429, buildkit) | При деплое и инцидентах |
| `tutor/90-state.md` | Текущее состояние и следующий шаг (свежие записи «Обновлён») | В начале каждой сессии |
| `tutor/91-history.md` | Архив блоков «До этого» из `90-state.md` (2026-12-11…2026-12-13) | Когда нужно понять, откуда взялось старое поведение |
| `tutor/92-history-earlier.md` | Ранний архив «До этого» (2026-12-03…2026-12-12): этап 2, читалка, настройки, лексика из занятия | Когда нужно поднять историю по датам глубже недели |
| `testing.md` | Тесты: e2e (Playwright, включая `cards-srs`/`cards-production`/`cards-production-ui` — повторение, продукция на API и режим «Своими словами» на `page.route`-стабах, `cards-offline` — офлайн-снимок, outbox и экран без сети, фейковый провайдер через `LLM_BASE_URL`, `theme-tokens` — наборы вида, `theme-profiles` — профили и панель, `settings` — раздел настроек, сводка вида в блоке «Внешний вид», выбор моделей по своим блокам (общение — в «Занятиях», основная — в «Моделях») и контраст плейсхолдеров в двух темах (`axe` их не видит), `llm-catalog-resilience` — каталог моделей и его согласованность с health, `reader-translation` — перевод предложения/абзаца, `chat-lexeme-extraction` — лексика из занятия и `essays` — цикл сочинений: тема → черновик → разбор → слова, `exercises` — упражнения на чанках: дневной набор и попытка без эталона, `exercises-ui` — режим «Упражнения» в «Карточках» на `page.route`-стабах: сегмент, три примитива → итог 2/3 и один POST /attempt, пустое состояние, клавиатура, офлайн-кейс, кейс заглушки `/exercises`, 390 без скролла, `textbook-exercises` — API учебниковых упражнений, `textbook-exercises-ui` — их UI (10.2b; контур), `planner` — «План» (этапы 8.1 + 9): API интенсивности (включая дочитанные главы `reading`), времени и цели, `planner-plan` — репетитор-планировщик (этап 8.2): API анкеты/предложения/дрейфа через фейковый LLM, `planner-ui` — экран `/plan` на стабах `stats`/`goal`/`plan`/`propose` с анкетой, панелью приоритетов (0..10), целью без ручных чисел, карточкой предложения, дрейф-подсказкой и полем «Чтение»), ui-check, design-check (гостем и с `--auth`, `--accent`), визуальный эталон-скриншоты (снимаются на чистых темах), грабли окружения (включая `NO_PROXY` для dev-прокси и эмуляцию офлайна) | Перед сдачей кода |
| `areas/env-vars.md` | Все переменные окружения (backend / frontend / e2e / прод) | Добавление или поиск переменной |
| `areas/frontend-structure.md` | Frontend: структура `app/`, страницы/разделы (в т.ч. `/settings`, `components/settings/*`, `/plan` — `pages/plan/index.vue`, `components/plan/*`, учебниковые упражнения — `pages/exercises/*`, `components/textbook/*`, `utils/textbook.ts`), composables (`useActivityTime`), PWA (service worker, версия кэша из `buildId`), прокси API, дизайн-токены, правило CSS-слоёв (`mock.css` только на `/preview` и вне `@layer`) и слои профиля вида (токены → `theme-tune`/`useThemeProfile` → плагин → панель → `ThemeBackdrop`) | Работа с UI, правки стилей |
| `areas/backend-api-structure.md` | NestJS: эндпоинты (в т.ч. профили вида `/api/theme-profiles`, перевод `/api/translate`, учебниковые упражнения `/api/textbook-exercises/*` и план `/api/planner/*`), guard'ы, seeding, env | Работа с API |
| `areas/backend-modules.md` | NestJS: структура модулей (сервисы, DTO, сущности, миграции) | Изменения в модулях |
| `areas/auth-structure.md` | JWT, cookie-auth, guard'ы | Вход/доступ |
| `areas/database-structure.md` | TypeORM: режимы БД, миграции, seeding, скрипты | Изменения схемы |
| `areas/database-entities.md` | Таблицы библиотеки (включая журнал дочитанных глав `reading_events` этапа 9), словаря, карточек и времени активности (`planner_activity_time`) (колонки, ограничения, индексы) | Добавление/правка сущности |
| `areas/database-entities-learning.md` | Таблицы занятий, профиля, учёта ошибок (включая `drill_attempts`), настроек, `llm_calls`, кэша переводов `translations` и `theme_profiles` | Ошибки/прогресс/чат, `settings`, профили вида, перевод фрагмента |
| `areas/database-entities-exercises.md` | Таблицы упражнений: `exercise_recipes`/`exercise_attempts` (D22) и `textbook_exercises`/`textbook_attempts` (D32: `textbook_attempts.attempt_id` уникальный) — колонки и индексы | Схема упражнений, колонки и индексы |
| `areas/llm.md` | Шлюз к LLM: `LlmClient` (прокси, ретраи, отдельная политика `429` и кулдаун модели 60 с, таймауты, SSE, Zod, `reasoning: { enabled: false }`), каталог моделей в коде и выбор владельца (`settings.llm`, `llm_model_unavailable`), перебор `[явная модель, …LLM_MODELS]` при 429/5xx/404, журнал `llm_calls` (`chat`/`distill`/`extract`/`translate`/`review_production`/`planner_plan`/`textbook_parse`), дневной лимит, маппинг кодов в HTTP у потребителей, перевод фрагмента (`POST /api/translate` и кэш `translations`), `GET /api/llm/health` (в т.ч. секция `catalog`), `npm run llm:ping`, фейковый провайдер для e2e (`LLM_BASE_URL`) | Вызовы моделей, ошибки шлюза, перевод абзаца/предложения, расход токенов |
| `areas/books.md` | Библиотека чтения: API книг, парсеры EPUB/FB2, хранение файлов, `/reading`, журнал дочитанных глав `reading_events` (его пишет `saveProgress`), перевод фрагмента в читалке (что и когда уходит наружу) | Работа с читалкой |
| `areas/lexemes.md` | Слово в контексте и словарь: офлайн-словарь StarDict (слово никуда не уходит), `lookup`/поповер, API `lexemes`, раздел `/dictionary` (список, ручное добавление, правка, удаление), «Перевести предложение», входы лексики — из занятия и из сочинения (общий `lexeme-candidates.service.ts`) | Перевод слова и работа со словарём |
| `areas/cards.md` | Карточки повторения: модель, FSRS (`ts-fsrs`), очередь дня, оценки, **продуктивное повторение (D26): `POST /api/reviews/production`, оценка смысла, лимит `productionPerDay`, `reviews.llm_rating`, режим «Своими словами» и его состояния**, настройки, `/cards` (четыре режима: `self`/`choice`/`production`/`exercises`; в режиме «Упражнения» — `ExerciseFlow`, время — модуль `cards`) | Работа с карточками/повторением |
| `areas/cards-offline.md` | Офлайн-повторения (D23): `GET /api/cards/snapshot`, `POST /api/reviews/batch`, `reviews.client_event_id`, IndexedDB-снимок и outbox (`utils/offline-cards.ts`, `useReviewOutbox`), состояния `/cards` без сети, service worker и версия кэша `?v=<buildId>`, границы офлайн-зоны (продукция — только онлайн) | Офлайн, outbox, service worker |
| `areas/chat.md` | Занятия с репетитором: `learner_profile` (тема частой ошибки обязательна, пример — нет; поле «Тема» подсказывает темы журнала), `sessions`, `session_messages`, `POST /api/sessions/:id/messages` (SSE), промпт из профиля + «темы в фокусе» и правила коррекции (тумблер `chat.coaching`), `POST /api/sessions/:id/lexeme-candidates` — лексика из занятия, экраны `/chat` и `/chat/:id` | Работа с чатом и профилем |
| `areas/errors.md` | Учёт ошибок, прогресс и отработки (D29): справочник `error_topics`, журнал `error_events`, очередь `distill_jobs` и фоновый воркер, синхронная запись ошибок продукции (`recordErrors`), `GET /api/progress*` (темы, тренды, статусы, спарклайн), правило «закрыто», `GET/POST /api/drills*`, гистерезис `LevelService` | Сбор ошибок, прогресс, отработки, автоматический уровень |
| `areas/essays.md` | Сочинения (этап 6): таблица `essays` (тема, текст, статус-кэш, `feedback`), ручки `/api/essays*` (`topic`, CRUD черновика, `submit`, `lexeme-candidates`), статусы `draft/submitted/reviewed/failed` и связь с `distill_jobs`/`error_events`, общее извлечение лексики (`session` \| `essay`), экраны `/essays` и `/essays/:id` | Тема от репетитора, разбор сочинения, слова из текста |
| `areas/exercises.md` | Упражнения на чанках (D22, этап 7; с D32/10.1 дневной набор живёт в «Карточках» как режим `exercises` — `components/exercises/ExerciseFlow.vue`; `/exercises` с 10.2b — библиотека учебниковых упражнений, см. `areas/textbook-exercises.md`): рецепты-данные `exercise_recipes` + сид (`cloze_context`/`order_sentence`/`translate_choice`), примитивы `mask`/`choice`/`typing`/`order`, `GET /api/exercises/daily` (≤10 заданий, ≤2 на лексему, `no_lexemes`, детерминизм по `date`), `POST /api/exercises/attempt` (мягкая проверка, `percent`, идемпотентность по `attemptId`, `exercise_attempts`), поток режима «Упражнения» (две фазы — прохождение и разбор, один POST на прохождение, клавиатура `1..4`/`Enter`/`Backspace`, секция на `/design`), `/api/drills*` не затронут | Упражнения, рецепты, попытки, режим «Упражнения» |
| `areas/textbook-exercises.md` | Учебниковые упражнения (D32, этап 10.2): `textbook_exercises`/`textbook_attempts`, ручки `/api/textbook-exercises/*` под JWT (`POST /parse` — модель, `settings.llm.brain`, `purpose: textbook_parse`, черновик не сохраняется; список со статистикой; `GET /:id` без ответов; `GET /:id/manage` с эталонами; `POST`/`PATCH`/`DELETE`; `POST /:id/attempt` — проверка на сервере, нормализация, `alternatives`, идемпотентность по `attemptId`), контракт `TextbookItem { id, segments, answers, alternatives? }` (`segments.length = answers.length + 1`), UI 10.2b (`pages/exercises/*` — библиотека `/exercises`, `/exercises/new`, прохождение `/exercises/:id`, `components/textbook/*`, `utils/textbook.ts`, секция «Учебниковые упражнения» на `/design`; `useActivityTime('exercises')` не подключён), вклад в «План» (2 балла за попытку в `exercises`) | Учебниковые упражнения: парсинг текста, CRUD, попытки, UI |
| `areas/planner.md` | «План» (этапы 8.1 + 8.2 + 8.3 + 9): веса интенсивности (`planner.intensity.ts`: карточка 1/3, задание 2, попытка учебникового упражнения 2 (`TEXTBOOK_ATTEMPT_POINTS`), отработка 2, реплика 1, сочинение 0.15/слово с полом 3 и потолком 30, дочитанная глава книги 2 из журнала `reading_events`), календарные дни, `GET /api/planner/stats` (7 дней, `byModule` по 6 модулям с `reading`, `streak`, `daysWithoutStudy`, `opens` D25, `drift`), `POST /api/planner/time` (в т. ч. `module: reading`) и таблица `planner_activity_time`, цель в `settings.planner` (`dailyIntensity 0..500`, `mix` из 5 долей с `reading` в сумме 0/100), анкета «зачем вы учите язык» (`settings.planner.plan`, `GET/PATCH /api/planner/plan`, приоритеты `skills` 0..10), `skillsToMix`/`allocateShares`/`prioritySkills` (аудирование без модуля), предложение плана моделью (`POST /api/planner/plan/propose`, `purpose: planner_plan`, только черновик), строка о цели в промпте репетитора, экран `/plan` (GoalForm без ручного ввода, SkillsPanel), замер времени `useActivityTime` | План, интенсивность, время активности, цель, анкета, приоритеты навыков, репетитор-планировщик, экран `/plan` |
| `areas/admin-panel.md` | Админ-панель: layout, роуты, навигация | Правки админки |

Правило: у каждого факта один владелец. Инфраструктура — `tutor/70-runbook.md`,
правила вида — `DESIGN.md`, переменные — `areas/env-vars.md`, тесты — `testing.md`.
Остальные файлы ссылаются, а не пересказывают.

## Очередь задач

`../tasks/index.md` (порядок), `../tasks/rules.md` (процесс, статусы, конвенции).

## Архив

`../archive/` — то, что не используется, но сохранено как история. Состав и причины — `../archive/README.md`.

| Папка | Что внутри |
|---|---|
| `archive/vibesetup/` | документация и гайды шаблона `vibecode-setup` (Vue 3 SPA, ansible, GitLab CI, SOPS, nginx-proxy, blue-green) — заменено текущим стеком |
| `archive/deploy/` | скрипты и конфиги прежних схем деплоя (CI, ansible, blue-green, MinIO, Postgres-стек) |
| `archive/tz/` | ранние ТЗ и отчёты (календарь встреч; исходный промпт структуры `docs/`) |
| `archive/lifespace/` | проект-предшественник: решения D1–D16, архитектура, скоуп |

Восстанавливать — только осознанно, через `git log` / `git mv`.
