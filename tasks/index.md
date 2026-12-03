# Tasks Index

Источник истины и порядка задач — этот файл (см. `tasks/agents.md`). Порядок — сверху вниз в разделе **Todo**. Крупные задачи пронумерованы префиксом — выполнять по номеру.

## Todo

1. [reader_library_and_reading.md](todo/reader_library_and_reading.md) — читалка, часть 1: новый раздел «Чтение» в рейле, загрузка EPUB/FB2, парсинг книги в главы на сервере, `/reading` и `/reading/:id`, настройки типографики, синхрон прогресса чтения (миграция `books`/`book_chapters`/`reading_progress`)
2. [reader_word_lookup.md](todo/reader_word_lookup.md) — читалка, часть 2: офлайн-словарь en-ru (koreader-dicts, StarDict→клиент), тап по слову → перевод, «В словарь» → `lexemes` с контекстом-предложением; абзац — неактивная кнопка до LLM
3. [cards_srs_review.md](todo/cards_srs_review.md) — карточки, часть 1: FSRS (`ts-fsrs`), две карточки на лексему (слово→перевод и перевод→слово), дневной лимит новых в `settings` (дефолт 10), режим выбора из вариантов, экран повторения `/cards`; продукция — позже с LLM
4. [cards_intake_and_list.md](todo/cards_intake_and_list.md) — карточки/словарь, часть 2: отдельный раздел «Словарь» в рейле — список слов и чанков, ручное добавление с переводом и контекстом, поиск/фильтры, правка перевода, удаление
5. [llm_gateway.md](todo/llm_gateway.md) — шлюз к OpenRouter через прокси VPN-gateway (D27), только `:free`-модели, live-стрим и JSON-Zod, журнал `llm_calls`, дневной лимит токенов, `GET /api/llm/health`; без UI
6. [chat_sessions_profile.md](todo/chat_sessions_profile.md) — чат с репетитором: профиль (уровень/цели/ошибки — вручную), сессии и сообщения, SSE-стриминг через Nitro, промпт из профиля + последние 20 сообщений, экраны `/chat`, `/chat/:id`; раздел «Занятия» становится активным
7. [error_tracking_core.md](todo/error_tracking_core.md) — журнал ошибок (`error_topics`/`error_events`), фоновая дистилляция после сессий, агрегаты «на 100 слов» с затуханием, «темы в фокусе», автоматический уровень с гистерезисом (D29)
8. [progress_and_error_drills.md](todo/progress_and_error_drills.md) — экран «Прогресс» (темы, тренды, свои примеры), мини-отработки «исправь предложение» на реальных ошибках, карточка на «Сегодня», мягкая коррекция в чате с тумблером «Разбор»

## NeedInfo
<!-- задачи, ожидающие ответа. Вопросы — внутри файла -->

## Errors
<!-- задачи, которые не удалось решить технически -->

## Done
<!-- выполненные задачи. Файл перенесён в done/, детали — внутри файла -->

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

- [questions_closed.md](done/questions_closed.md) — вопросы по декомпозиции первых задач (все закрыты, ответы внесены в файлы задач)
- [small_tasks_raw.md](done/small_tasks_raw.md) — исходный короткий список идей (для `task-list-converter`)
