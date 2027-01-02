# Backend API Structure

**Оглавление** (читать по разделам: `grep -n '^## ' файл`; внутри API Endpoints — `###` домены):

- Описание
- Ключевые файлы
- API Endpoints
  - Auth
  - Users
  - Health
  - Version
  - App Opens
  - LLM
  - Translation
  - Books
  - Lexemes
  - Cards & Reviews
  - Settings
  - Chat & Profile
  - Progress & Errors
  - Essays
  - Exercises
  - Textbook Exercises
  - Scenario Exercises
  - Planner
  - Theme Profiles
  - Files
- Структура модулей
- Auth Guard
- Seeding
- Database
- Env / .env.local
- Common issues

## Описание

Nest.js API с глобальным префиксом `/api`. Модули: `AuthModule` (JWT авторизация), `UsersModule` (CRUD пользователей), `FilesModule` (загрузка/хранение файлов: S3 или локальный диск, если S3 не настроен), `BrandingModule` (брендинг), `AppOpensModule` (счётчик открытий приложения), `BooksModule` (библиотека книг EPUB/FB2, главы, прогресс чтения), `LexemesModule` (словарь слов из книг), `CardsModule` (карточки повторения, FSRS, оценки), `SettingsModule` (пользовательские настройки), `LlmModule` (шлюз к LLM: OpenRouter через прокси), `ProfileModule` (профиль ученика), `ChatModule` (занятия с репетитором, стриминг ответа), `ErrorsModule` (учёт ошибок, прогресс и автоматический уровень, фоновая дистилляция), `EssaysModule` (сочинения: тема от репетитора, черновик, разбор, лексика), `ExercisesModule` (упражнения на чанках: рецепты-данные, дневной набор, проверка попытки), `TextbookModule` (учебниковые упражнения: разбор текста моделью, CRUD, попытки), `ScenarioExercisesModule` (конструктор сценария по описанию: сборка моделью `scenario_build`, CRUD, попытка с точной и семантической проверкой `chunk_grade`), `PlannerModule` (план: интенсивность по модулям — включая `reading` из журнала `reading_events`, время активности, цель, анкета «зачем вы учите язык», предложение плана моделью и streak), `ThemeProfilesModule` (профили вида: кастомизация темы, ≤ 3 на пользователя), `HealthModule` (public healthcheck). База данных: SQLite (dev) / PostgreSQL (prod) через TypeORM.

## Ключевые файлы

| Файл | Роль |
|------|------|
| `apps/backend/src/main.ts` | Entry point: bootstrap (перед стартом Nest — `ensureDatabaseExists()`: автосоздание БД для postgres), cookie-parser, CORS, global prefix 'api', порт 3001 (чистый API, статика не раздаётся) |
| `apps/backend/src/env.ts` | Загрузчик env: `.env` → `.env.local` (override), внешнее окружение — наивысший приоритет |
| `apps/backend/src/app.module.ts` | Root module: DatabaseModule, AuthModule, UsersModule, BrandingModule, FilesModule, AppOpensModule, BooksModule, LexemesModule, SettingsModule, CardsModule, LlmModule, ProfileModule, ChatModule, ErrorsModule, EssaysModule, ExercisesModule, TextbookModule, ScenarioExercisesModule, PlannerModule, ThemeProfilesModule |
| `apps/backend/src/auth/` | JWT auth module |
| `apps/backend/src/users/` | User CRUD module |
| `apps/backend/src/files/` | Files module (S3-хранилище, presigned-URL, прямая загрузка; без S3 — локальный диск `data/uploads`) |
| `apps/backend/src/app-opens/` | Счётчик открытий приложения: запись открытия (public) + статистика по дням (public) |
| `apps/backend/src/books/` | Библиотека книг: загрузка EPUB/FB2, парсеры, главы, прогресс чтения и журнал дочитанных глав (`reading_events`, пишет `saveProgress` при переходе главы вперёд) (JWT) |
| `apps/backend/src/lexemes/` | Словарь: список с поиском/фильтрами/прогрессом, ручное добавление, правка, мягкое удаление (JWT) |
| `apps/backend/src/cards/` | Карточки повторения: очередь дня, оценки FSRS, снимок для офлайна и пачка оценок, бэкфилл карточек для лексем (JWT) |
| `apps/backend/src/settings/` | Пользовательские настройки (`GET/PATCH /api/settings`): лимит карточек, режим занятий, выбранные модели LLM (JWT) |
| `apps/backend/src/llm/` (+ `src/cli/llm-ping.ts`) | Шлюз к LLM: `LlmClient` (undici + `ProxyAgent`, ретраи, таймауты, SSE, JSON+Zod), `LlmService` (журнал `llm_calls`, дневной лимит, health), конфиг из env, CLI-проверка `npm run llm:ping --workspace=apps/backend`. Только `:free`-модели (D27). Детали — `docs/areas/llm.md` |
| `apps/backend/src/profile/` | Профиль ученика (`learner_profile`, одна строка): `GET/PATCH /api/profile`, история уровней дописывается при смене уровня (JWT) |
| `apps/backend/src/chat/` | Занятия: `sessions`/`session_messages`, список/детали/переименование/мягкое удаление, `POST /api/sessions/:id/messages` — ответ модели потоком SSE; `PromptService` собирает промпт из профиля, `ChatLexemeExtractionService` — кандидаты в словарь из занятия (`POST /api/sessions/:id/lexeme-candidates`, читает `LexemeEntity` только для отметок «уже есть»/«было удалено») (JWT). Детали — `docs/areas/chat.md` |
| `apps/backend/src/errors/` | Учёт ошибок и прогресса (D29): `error_topics`/`error_events`/`progress_snapshots`/`distill_jobs`/`drill_attempts`, фоновый воркер дистилляции, `GET /api/progress*`, мини-отработки `GET /api/drills`/`POST /api/drills/attempt`/`GET /api/drills/today`, `LevelService` с гистерезисом. Детали — `docs/areas/errors.md` |
| `apps/backend/src/essays/` | Сочинения (этап 6): `essays` (тема, текст, статус-кэш, `distill_job_id`, `hint`/`target_words`, `feedback`), `POST /api/essays/topic` (LLM + Zod, `purpose: 'essay_topic'`), CRUD черновика, `submit` (фоном через `DistillService.enqueueEssay`), `lexeme-candidates` (общий `LexemeCandidatesService`). Детали — `docs/areas/essays.md` |
| `apps/backend/src/exercises/` | Упражнения на чанках (D22, этап 7): `exercise_recipes` (рецепт-данные, сид `upsert` при старте) и `exercise_attempts` (ответы построчно), `GET /api/exercises/daily` (≤10 заданий без правильных ответов, `no_lexemes` на пустом словаре), `POST /api/exercises/attempt` (мягкая проверка, `percent`, идемпотентность по `attemptId`). Детерминированно, без модели; `/api/drills*` не затронут. Детали — `docs/areas/exercises.md` |
| `apps/backend/src/textbook/` | Учебниковые упражнения (D32, этап 10.2): `textbook_exercises` и `textbook_attempts` (уникальный `attempt_id`), `POST /api/textbook-exercises/parse` (разбор текста моделью, `purpose: 'textbook_parse'`, черновик не сохраняется), CRUD библиотеки (список со статистикой, `GET /:id` без ответов, `GET /:id/manage` с ответами, `PATCH`, `DELETE` с попытками), `POST /:id/attempt` (проверка на сервере, нормализация, идемпотентность по `attemptId`). Детали — `docs/areas/textbook-exercises.md` |
| `apps/backend/src/scenario-exercises/` | Конструктор сценария (D32, этап 10.3): `scenario_exercises` (`stages_json` = этапы + общие пункты) и `scenario_attempts` (уникальный `attempt_id`), `POST /api/scenario-exercises/propose` (модель `purpose: 'scenario_build'`, черновик не сохраняется), CRUD, `GET /:id` без эталонов/переводов, `POST /:id/attempt` (точная проверка `bank_fill`/`chunk_gap` + LLM `chunk_grade` `{ close, feedback }`, деградация `unavailable` не 500, идемпотентность, лексемы+карточки, `error_events` `source=scenario`, темы в промпте репетитора). Детали — `docs/areas/scenario-exercises.md` |
| `apps/backend/src/planner/` | «План» (этапы 8.1 + 8.2 + 8.3 + 9): `planner.intensity.ts` (веса интенсивности, включая `READING_CHAPTER_POINTS` = 2, `TEXTBOOK_ATTEMPT_POINTS` = 2 и `SCENARIO_ATTEMPT_POINTS` = 3, и чистые функции дней), `planner.plan.ts` (анкета, приоритеты `skills` и `skillsToMix`/`allocateShares`/`prioritySkills`, `computeDrift`, промпт/пост-обработка предложения, строка о цели), `planner.service.ts` (SQL-агрегаты по `reviews`/`exercise_attempts`/`textbook_attempts`/`scenario_attempts`/`drill_attempts`/`essays`/`session_messages`/`reading_events`, `planner_activity_time`, `settings.planner`), `GET /api/planner/stats`, `POST /api/planner/time`, `GET/PATCH /api/planner/goal`, `GET/PATCH /api/planner/plan`, `POST /api/planner/plan/propose` (все под JWT). Детали — `docs/areas/planner.md` |
| `apps/backend/src/theme-profiles/` | Профили вида (D30): `theme_profiles`, `GET/POST/PATCH/DELETE /api/theme-profiles` под JWT, лимит 3 (`409 PROFILE_LIMIT`), белый список настроек (`theme-tune.ts` — зеркало `app/utils/theme-tune.ts`). Активный профиль хранится на клиенте (cookie, `id`) |
| `apps/backend/src/translation/` | Перевод предложения/абзаца в читалке (D31): `POST /api/translate` под JWT, кэш `translations` (`sha256(kind + text + model)`), модель — `settings.llm.chat`, `purpose: 'translate'`. Детали — `docs/areas/llm.md` §«Перевод фрагмента» |
| `apps/backend/src/database/database.module.ts` | TypeORM config (SQLite/PostgreSQL) |
| `apps/backend/src/database/datetime.ts` | `parseDbDate()` / `toSqlDateTime()` — общий разбор/формат дат колонок `datetime` (SQLite хранит локальное время строкой, с мс); используется `CardsModule` и `LexemesModule`, чтобы `due`/«сегодня» считались одинаково |

## API Endpoints

### Auth

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| POST | `/api/auth/login` | — | Login → `{ access_token }` |
| GET | `/api/auth/me` | JWT | Current user info → `{ id, login, role }` |
| PATCH | `/api/auth/password` | JWT | Change password |

**Login request**: `{ login: string, password: string }`
**Login response**: `{ access_token: string }` (expires in 24h)

`GET /api/auth/me` отдаёт объект из `JwtStrategy.validate`: `{ id, login, role }`.
`role` (`admin` / `user`) берётся из записи пользователя — по ней фронтенд решает,
показывать ли пункт «Админка» в оболочке (`useAuth().isAdmin`).

### Users

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/users/count` | — | User count (public) |
| GET | `/api/users` | JWT | All users |
| GET | `/api/users/:id` | JWT | Single user |
| POST | `/api/users` | JWT | Create user |
| PATCH | `/api/users/:id` | JWT | Update user |
| DELETE | `/api/users/:id` | JWT | Delete user |

### Health

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/health` | — | Healthcheck (public). Используется compose-healthcheck'ами и скриптом деплоя без простоя (`docker/deploy_0downtime.sh`) |

**Create user request**: `{ login: string, password: string, role?: 'admin' | 'user' }`
**User response**: `{ id, login, role, createdAt, updatedAt }` (no passwordHash)

### Version

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/version` | — | Версия приложения + SHA коммита (public). Проверка деплоя |

**Version response**: `{ version: string, commit: string | null, build: number }` — версия из `package.json`, SHA из `APP_COMMIT_SHA` (CI проставляет автоматически), build — хардкод в контроллере

### App Opens

Оба эндпоинта публичные (без JWT): открытие отмечает браузер ещё до логина, статистику читает виджет «открытия за неделю». Персональных данных нет — только факт и время открытия.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| POST | `/api/app-opens` | — | Записать открытие (тело не читается) → `{ ok: true }` |
| GET | `/api/app-opens/stats` | — | Статистика открытий → `{ total, week, today, streak, days }` |

**Stats response**: `{ total: number, week: number, today: number, streak: number, days: { date: string, count: number }[] }`

- `week` — сумма за последние 7 календарных дней **включая сегодня**; `today` — за сегодня.
- `streak` — серия календарных дней с хотя бы одним открытием, заканчивающаяся
  сегодня или вчера (если сегодня ещё не открывали, вчерашняя серия не рвётся).
  Считается рекурсивным CTE по датам открытий, в память строки не выгружаются.
- `days` — всегда ровно 7 элементов, от 6 дней назад до сегодня (дни без открытий — `count: 0`), `date` — `YYYY-MM-DD` в локальной зоне сервера.
- Агрегаты и разбивка считаются в SQL (SQLite `date()` / `datetime()`), строки таблицы в память не тянутся; «сегодня» и группировка используют одно представление времени, поэтому ответ не зависит от таймзоны Node.

### LLM

Шлюз к LLM (`LlmModule`): единая точка выхода в модель (чат, перевод абзаца, оценки, чанки); только `:free`-модели, трафик — через прокси VPN-gateway (D27), UI нет.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/llm/health` | JWT | `{ ok, proxyConfigured, models: [{ id, ok, ms, error? }], catalog?: [{ id, ok, ms, error?, inModels, cooling }], budget: { used, limit } }` — `catalog` пингует модели каталога `/settings`, чтобы «мёртвый» выбор владельца был виден в health |

Клиент (ретраи, таймауты, стрим, Zod), журнал `llm_calls`, дневной лимит, коды
ошибок (`llm_unavailable`, `llm_budget_exceeded`, ...) — **`docs/areas/llm.md`**.

### Translation

Перевод предложения и абзаца в читалке (`TranslationModule`, решение D31): слово
переводит офлайн-словарь, а фрагмент текста — своя модель через `LlmService`.
Все ручки под JWT: запрос тратит дневной лимит токенов и отправляет фрагмент
провайдеру. Промпт, кэш и пост-обработка — **`docs/areas/llm.md`** §«Перевод фрагмента».

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| POST | `/api/translate` | JWT | `{ kind: 'sentence' \| 'paragraph', text }` → **200** `{ translation, cached, model }` |

`text` 1..4000 символов, тримится до проверки длины; неизвестный `kind`,
пустой/длинный текст → `400` с русским сообщением. Повторный перевод того же
текста той же моделью отдаётся из `translations` с `cached: true` и токенов не
тратит. Ошибки шлюза — `{ code, message, details? }`: `llm_unavailable` /
`llm_model_unavailable` / `llm_aborted` → `503`, `llm_budget_exceeded` → `429`,
`llm_invalid_json` → `502`.

### Books

Все эндпоинты под JWT (`JwtAuthGuard` на контроллере). Книга — личная библиотека, анонимно не видна.
Детали контрактов, парсеры, лимиты и коды ошибок — **`docs/areas/books.md`**.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| POST | `/api/books` | JWT | Загрузка книги (multipart `file`, `.epub`/`.fb2`, до 25 МБ) → элемент библиотеки |
| GET | `/api/books` | JWT | Библиотека → `{ items }` с процентом прочитанного |
| GET | `/api/books/:id` | JWT | Метаданные + оглавление (без тела глав) + прогресс |
| GET | `/api/books/:id/chapters/:index` | JWT | Одна глава `{ index, title, html, length, total }` |
| GET | `/api/books/:id/progress` | JWT | Текущая позиция чтения |
| PATCH | `/api/books/:id/progress` | JWT | Сохранить позицию `{ chapterIndex, charOffset, percent }`; при переходе `chapterIndex` вперёд — строка `reading_events` (интенсивность «Плана») |
| DELETE | `/api/books/:id` | JWT | Мягкое удаление (`deletedAt`) |

Файлы книг лежат на диске (`BOOKS_DIR`, в деплое `/data/books`), в БД — метаданные, главы и прогресс.
Ошибки — `{ code, message }` (`unsupported_format`, `bad_archive`, `bad_xml`, `no_text`, `book_not_found`, `chapter_not_found`, 413 при превышении размера).

### Lexemes

Словарь слов из книг: тап по слову в читалке → «В словарь» → строка с
контекстом-предложением. Все ручки под JWT (словарь — личные данные), к `userId`
не привязаны (владелец один). Детали, словарь-артефакт и поповер —
**`docs/areas/lexemes.md`**.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/lexemes` | JWT | `{ items, total, counts }`: без удалённых, `query`/`status`/`source`/`sort`, `limit` 1..200 (дефолт 50), `offset` |
| GET | `/api/lexemes/word-of-day` | JWT | «Слово дня» главной: `{ text, translation, context }` или `null` (словарь пуст). Детерминированно: смещение = номер локального дня от эпохи `%` число слов; предпочитаются слова с переводом |
| POST | `/api/lexemes` | JWT | Добавить слово → **201** (новая строка) / **200** (уже была, `existing: true`) |
| PATCH | `/api/lexemes/:id` | JWT | Правка `translation`/`context` → элемент словаря |
| DELETE | `/api/lexemes/:id` | JWT | Мягкое удаление (вместе с карточками) → `{ ok: true }` |

**Create request (из книги)**: `{ text, translation?, context, sourceBookId, sourceChapterIndex, sourceOffset }`
**Create request (вручную)**: `{ text, translation, context? }` — без `sourceBookId`
**Lexeme response**: `{ id, text, translation, context, source, sourceBookId, bookId, bookTitle, sourceChapterIndex, sourceOffset, status, createdAt, progress, recentReviews }`

`status` (`new | learning | mature`) и `progress` (`status`, `wordTrState`, `trWordState`,
`nextDueAt`, `maxIntervalDays`, `reviews`, `lastReviewedAt`) считаются из карточек
одним агрегатом — в `lexemes` статус не хранится. `recentReviews` — до 5 последних
оценок (`{ reviewedAt, rating, direction, mode }`). `bookId`/`bookTitle` приходят только
для неудалённой книги (ссылка «Открыть в книге»). `context` у ручных слов может быть пустым.

Идемпотентность: книжное слово — уникальный ключ
`(sourceBookId, sourceChapterIndex, sourceOffset, text)`; ручное — `LOWER(text)` среди
строк с `source_book_id IS NULL` (частичный индекс `UQ_lexemes_manual_text`). Повтор
не создаёт дубликат (200, `existing: true`), мягко удалённая строка «оживляется».
`PATCH` не трогает `text` (400 на присланный `text`) и не сбрасывает FSRS: лицо и
оборот карточек считаются из лексемы при выдаче. Ошибки — `{ code, message }`:
`book_not_found` (404), `lexeme_not_found` (404), `invalid_lexeme` / `nothing_to_update`
(400, пределы ручного ввода и правки), 400 — валидация DTO.

### Cards & Reviews

Повторение слов из словаря: очередь дня, снимок для офлайна, оценка карточки и пачка
офлайн-оценок. Все ручки под JWT (что владелец учит и как часто ошибается — личные
данные). Модель карточек, FSRS-детали, счётчики дня, идемпотентность и экран —
**`docs/areas/cards.md`**; офлайн-механика (outbox, service worker) —
**`docs/areas/cards-offline.md`**.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/cards/queue` | JWT | Очередь на сегодня → `{ due, newTotal, newRemaining, done, newPerDay, productionPerDay, productionRemaining, nextDueAt, cards }` |
| GET | `/api/cards/snapshot` | JWT | Снимок для офлайна (D23) → `{ generatedAt, newPerDay, cards: [{ id, direction, front, back, choices? }] }` — только узнавание, ≤50 карточек, без `srsJson`/`state`/`options` |
| POST | `/api/reviews` | JWT | Оценка карточки → **201**; повтор в окне 5 с или с тем же `clientEventId` → **200** `duplicate: true`; в `mode='production'` при исчерпанном лимите → **429** `production_limit` |
| POST | `/api/reviews/batch` | JWT | Пачка офлайн-оценок (≤50 событий) → **200** `{ applied, skipped }`; применяется последовательно в одной транзакции |
| POST | `/api/reviews/production` | JWT | Оценка смысла продуктивного ответа → **200** `{ suggestedRating, closeness, feedback, errors }` (в FSRS ничего не пишет); **429** `production_limit`, **503** — модель недоступна |

**Queue**: до 50 карточек — сначала просроченные (`dueAt <= now`, по `dueAt`),
затем новые (по `createdAt`) в пределах `newPerDay` за локальный день. Карточка:
`{ id, direction: 'word_tr' | 'tr_word', state, lexeme: { text, translation, context }, choices, options }`.
`options` — четыре оценки с `dueAt`, готовой подписью интервала (`label`) и
`scheduledDays`; `choices` — правильный перевод + 3 дистрактора (или `null`, если
дистракторов не хватило).

**Create review request**: `{ cardId, rating: 'again' | 'hard' | 'good' | 'easy', mode?: 'self' | 'choice' | 'production', answer?: string, llmRating?: 'again' | 'hard' | 'good' | 'easy', clientEventId?: uuid }`
**Response**: `{ card: { id, direction, state, dueAt }, review: { id, rating, mode, reviewedAt, elapsedDays, llmRating }, duplicate, counters }`.

`clientEventId` (uuid, D23) — ключ идемпотентности офлайн-события: повтор с тем же ключом
возвращает **200** с прежней записью и не двигает FSRS; без ключа работает прежнее окно 5 с.

**Snapshot** («только узнавание», D23) строится из той же `queue()`: `front`/`back` уже
посчитаны по `direction`, `choices` — варианты выбора, FSRS-полей и сроков нет. Фронт кладёт
его в IndexedDB и читает без сети — `docs/areas/cards-offline.md`.

**Batch** (`POST /api/reviews/batch`): тело — массив событий
`[{ clientEventId, cardId, rating, mode?: 'self'|'choice', answeredAt?: ISO }]` или обёртка
`{ events: [...] }`; >50 событий или нарушение формата → **400** `invalid_batch`.
Ответ всегда **200**: `applied: [{ clientEventId, reviewId, card: { id, direction, state, dueAt }, counters }]`
и `skipped: [{ clientEventId, reason: 'duplicate' | 'card_not_found' }]` (`skipped` — не ошибка).
События применяются по порядку в одной транзакции, `answeredAt` пишется в `reviewed_at`.

`answer` (≤2000) — письменный ответ в `mode = 'production'`; ошибки, найденные
градером смысла, пишутся в журнал **сразу** (`source = 'review'`, D29), а полный
ответ дополнительно уходит в фоновый разбор (`void enqueue(...)` — страховка).
`llmRating` — предложение модели, если владелец переоценил себя: `rating` остаётся
итоговой оценкой (её и применяет FSRS), `llmRating` хранится в колонке
`reviews.llm_rating`. См. `docs/areas/errors.md`, `docs/areas/cards.md`.

**Production grade** (`POST /api/reviews/production`, тело `{ cardId, answer }`) —
только предложение: `{ suggestedRating: 'again'|'hard'|'good'|'easy', closeness: 0..1,
feedback, errors: [{ topicCode, excerpt, correction, confidence }] }`. В FSRS не
пишет: итоговую оценку владелец ставит через `POST /api/reviews` (D26).

Ошибки — `{ code, message }`: `card_not_found` (404 — нет карточки или лексема
удалена), `production_limit` (429 — дневной лимит `cards.productionPerDay`),
коды шлюза `llm_*` (503/502 — «репетитор недоступен»); 400 — валидация DTO
(`cardId` ≤ 0/не число, `answer` пустой или длиннее 2000 — пустой ответ не
оценивается как `again`). Создавать карточки руками не нужно: они
появляются при добавлении лексемы с переводом (+ бэкфилл при старте).

### Settings

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/settings` | JWT | `{ cards: { newPerDay: 10, productionPerDay: 5 }, chat: { coaching: true }, drills: { last }, llm: { brain, chat, catalog } }` — сохранённые значения поверх дефолтов; `llm.catalog` (5 моделей) — только чтение |
| PATCH | `/api/settings` | JWT | Частичное обновление (`cards`, `chat`, `llm`) → полный объект настроек |

`newPerDay` — целое 1..200 (вне границ — 400); `productionPerDay` — целое 0..50
(`0` — продуктивные повторы выключены, дефолт 5). `chat.coaching` — `true`/`false`
(«Разбор» / «Свободный разговор», D29: во втором режиме в промпт не попадают
темы в фокусе и правила коррекции). `llm.brain`/`llm.chat` — id моделей из
каталога (`apps/backend/src/llm/llm-catalog.ts`): платная → 403
`llm_paid_model_forbidden`, id вне каталога → 400 `llm_model_unknown`, без
`supportsJson` в роли `brain` → 400 `llm_model_no_json`; `llm.catalog` в `PATCH`
игнорируется. Раздел `drills` читается, но не правится:
отметки «тема отработана сегодня» ставит только сервер (`POST
/api/drills/attempt`). Неизвестные разделы и ключи отбрасываются (`whitelist` в
`ValidationPipe`); битое значение в БД при чтении заменяется дефолтом.

### Chat & Profile

Занятия с репетитором (`ChatModule`) и профиль ученика (`ProfileModule`). Все
ручки под JWT: это личные данные, а отправка реплики тратит дневной лимит
токенов. События SSE, промпт, пределы полей и экраны — **`docs/areas/chat.md`**.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/profile` | JWT | Профиль; если строки нет — создаёт пустую (идемпотентно) |
| PATCH | `/api/profile` | JWT | Частичная правка `goals`/`errors`/`method`; `level` — **только чтение**, тихо игнорируется (200, D29) |
| POST | `/api/sessions` | JWT | Новое занятие `{ title? }`, без заголовка — «Занятие <дата>» |
| GET | `/api/sessions?limit&offset` | JWT | `{ items: [{ id, title, occurredAt, messageCount, lastMessageAt }], total, weekCount }` — `weekCount` — занятия за 7 календарных дней (включая сегодня), без удалённых |
| GET | `/api/sessions/:id` | JWT | Занятие + `messages` по порядку |
| PATCH | `/api/sessions/:id` | JWT | Только `title` |
| DELETE | `/api/sessions/:id` | JWT | Мягкое удаление → `{ ok, id }` |
| POST | `/api/sessions/:id/messages` | JWT | Реплика `{ content, retry? }` → **поток SSE** (`start`/`delta`/`done`/`error`) |
| POST | `/api/sessions/:id/lexeme-candidates` | JWT | Кандидаты в словарь из занятия → `{ candidates: [{ text, translation, context, exists, deleted }], emptyReason }` (200; в `lexemes` ничего не пишет). 404 — занятие не найдено/удалено, 400 — нечисловой id, 503/429/502 — отказ модели |

Ошибки **до** открытия потока (404 на чужое занятие, 400 на тело) приходят
обычным JSON; внутри потока — событие `error { code, message }` с кодами шлюза
(`llm_unavailable`, `llm_budget_exceeded`, ...). Пределы: сообщение 1..8000,
`title` ≤ 200, цели ≤ 20×200, ошибок ≤ 50 (`kind` 1..40, `example` ≤ 200), методика ≤ 2000.

`POST /api/sessions/:id/lexeme-candidates` — единственная ручка чата, которая
**не пишет** ни в `sessions`, ни в `lexemes`: читает занятие, зовёт модель
(`purpose: 'extract'`) и отдаёт предпросмотр; сохранение — клиент через
`POST /api/lexemes` (`docs/areas/lexemes.md`), коды → `503`/`429`/`502` (`docs/areas/llm.md`).

### Progress & Errors

Учёт ошибок и вычисляемый уровень (`ErrorsModule`, D29). Все ручки под JWT:
личные данные владельца. Статистика — производная: считается из журнала
`error_events`, руками не редактируется. Детали (окно, затухание, правило
«фокуса», статусы тем, правило «закрыто», отработки) — **`docs/areas/errors.md`**.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/progress` | JWT | `level` (`overall`, `grammar`/`vocabulary`/`writing`, `history`, `change`), `focus`, `topics` (частота, тренд, `status`, `sparkline`), `weekly`, `totals` (`events`/`sessions`/`words`/`lexemes`/`weekEvents`), `windowDays` |
| GET | `/api/progress/focus` | JWT | «Темы в фокусе» (≤2) — то же подмножество, что в витрине |
| GET | `/api/progress/errors?topic&sinceDays&limit&offset` | JWT | Журнал: примеры «как было → как надо», источник, дата (`sinceDays` 1..365, `limit` 1..100, дефолт 20) |
| GET | `/api/progress/topics` | JWT | Справочник тем: `{ code, labelRu, weight, active }` |
| POST | `/api/progress/essay` | JWT | `{ text }` → **202** `{ ok, source, sourceId }`: легаси-постановка разбора сочинения (создаёт строку в `essays`); новый экран — `docs/areas/essays.md` |
| GET | `/api/drills?topic=<code>` | JWT | До 5 заданий темы **без** правильных ответов (`eventId` или `templateIndex`); пустой `topic` — 400, неизвестная — 404 |
| POST | `/api/drills/attempt` | JWT | Проверка попытки `{ topic, startedAt, answers[] }` → `{ results[], score, correct, total, percent, success, closed }`; идемпотентна по `(topic, startedAt)` |
| GET | `/api/drills/today` | JWT | Тема для отработки на сегодня: `{ topic, date, lastDrillDate, drilledToday }` |

Фоновый воркер (`setInterval` 15 с, in-process) разбирает `distill_jobs` через
`LlmService.json({ purpose: 'distill' })`; хуки постановки — после ответа чата,
после продуктивной оценки, из `POST /api/essays/:id/submit` и легаси
`POST /api/progress/essay`. Нигде нет `await` дистилляции в HTTP-хендлере.

### Essays

Сочинения (этап 6). Все ручки под JWT: текст сочинения — личные данные. Детали
(модель, статусы, разбор, лексика, грабли) — **`docs/areas/essays.md`**.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| POST | `/api/essays/topic` | JWT | `{ topic, hint, targetWords }` — задание от репетитора по профилю, «темам в фокусе» и последним темам; без модели — `503`/`429`/`502` (экран оставляет ручной ввод) |
| GET | `/api/essays?limit&offset` | JWT | Список: `{ items: [{ id, topic, topicSource, status, wordCount, errorCount, createdAt, updatedAt }], total, limit, offset }` |
| POST | `/api/essays` | JWT | Новый черновик `{ topic, text?, topicSource?, hint?, targetWords? }` → `EssayDetail` |
| GET | `/api/essays/:id` | JWT | Сочинение + разбор: `text`, `hint`, `targetWords`, `feedback`, `errors[]` с `topicLabelRu`, `failure` (русский текст), `canRetry` |
| PATCH | `/api/essays/:id` | JWT | Правка черновика; после отправки — `409 essay_not_draft` |
| POST | `/api/essays/:id/submit` | JWT | `{ force? }` → `EssayDetail`; `<30` слов — `400 essay_too_short`, `reviewed` — `409 essay_already_reviewed`, `force` — новая задача разбора |
| POST | `/api/essays/:id/lexeme-candidates` | JWT | `{ candidates, emptyReason }` — тот же контракт, что у занятия, источник `essay` |
| DELETE | `/api/essays/:id` | JWT | Физическое удаление вместе с задачей разбора и событиями журнала |

`status` (`draft`/`submitted`/`reviewed`/`failed`) на чтении вычисляется из
`distill_jobs` (истина), колонка `essays.status` — кэш для списка.

### Exercises

Упражнения на чанках (D22, этап 7). Все ручки под JWT: задания собираются из личной
лексики владельца, попытка пишет историю ответов. Детали (рецепты-данные, примитивы
`mask`/`choice`/`typing`/`order`, детерминизм набора, мягкая проверка) —
**`docs/areas/exercises.md`**. Мини-отработки ошибок `GET/POST /api/drills*` —
отдельная фича (`docs/areas/errors.md`) и этой задачей не тронуты.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/exercises/daily` | JWT | `{ date, reason?: 'no_lexemes', items: [{ itemId, recipeKey, renderer, lexemeId, prompt, steps }] }` — ≤10 заданий, ≤2 на лексему, **без правильных ответов**; пустой словарь → `items: []` и `reason: 'no_lexemes'` (не 500) |
| POST | `/api/exercises/attempt` | JWT | `{ attemptId, startedAt?, answers: [{ itemId, answer? }] }` → `{ results: [{ itemId, correct, expected }], correct, total, percent }`; идемпотентна по `attemptId` (повтор отдаёт записанный разбор) |

Проверка мягкая — те же правила, что у мини-отработок (`normalizeAnswer` /
`isAnswerCorrect` из `errors/drill-recipe.ts`: регистр, лишние пробелы, финальная
пунктуация не ошибка); для `order` сравнивается последовательность слов. Ошибки —
400 с русским текстом (битый `attemptId`, `answers` не массив/пуст, неизвестный
`itemId` из набора дня, `answer` > 300), 401 — без JWT. Дневной набор в БД не
хранится: он пересобирается по `date` + рецепт + лексема, `itemId` — ключ.

### Textbook Exercises

Учебниковые упражнения (Мёрфи, D32, этап 10.2). Все ручки под JWT: библиотека
упражнений владельца, текст учебника уходит в модель только через шлюз. Детали
контракта, нормализации и пост-обработки — **`docs/areas/textbook-exercises.md`**.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| POST | `/api/textbook-exercises/parse` | JWT | `{ text }` (≤ 20 000) → **200** черновик `{ title, source, instruction, bank, items }` от модели (`settings.llm.brain`, `purpose: 'textbook_parse'`); **не сохраняется**; `400` на пустой/длинный текст; ошибки шлюза `502`/`429`/`503` с русскими сообщениями |
| GET | `/api/textbook-exercises` | JWT | `{ items: [{ id, title, source, instruction, kind: 'bank'\|'typing', itemsCount, blanksCount, attemptsCount, bestPercent, lastAttemptAt }] }` — свежие сверху, ≤ 100 |
| POST | `/api/textbook-exercises` | JWT | **201** упражнение с эталонами; `bank: null` ⇒ `typing`; строгая валидация `items`/`bank`, `400` с русскими сообщениями |
| GET | `/api/textbook-exercises/:id` | JWT | Для прохождения: `{ id, title, source, instruction, kind, bank, items: [{ id, segments }] }` — **без ответов**; `404` `textbook_not_found` |
| GET | `/api/textbook-exercises/:id/manage` | JWT | Для правки: то же + `answers`/`alternatives`; `404` |
| PATCH | `/api/textbook-exercises/:id` | JWT | **200** с эталонами; частичная правка `title`/`source`/`instruction`/`bank`/`items`; невалидное — `400` с русскими сообщениями; `404` |
| DELETE | `/api/textbook-exercises/:id` | JWT | **200** `{ ok: true, id }`; физически удаляет упражнение и его попытки; `404` |
| POST | `/api/textbook-exercises/:id/attempt` | JWT | **201** `{ attemptId, correct, total, percent, items: [{ itemId, correct, answers: [{ index, given, correct, expected }] }] }`; проверка на сервере (нормализация + `alternatives`), идемпотентна по `attemptId`, неизвестный `itemId` → `400`; отсутствующие пункты — неверные |

### Scenario Exercises

Конструктор сценария упражнения (D32, этап 10.3). Все ручки под JWT: описание,
материал и ответы владельца личные, а `propose` и `attempt` тратят токены
модели. Детали контракта, деградации LLM и побочных эффектов —
**`docs/areas/scenario-exercises.md`**.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| POST | `/api/scenario-exercises/propose` | JWT | `{ description, material }` → **200** черновик `{ title, description, stages[bank_fill, chunk_pick, chunk_gap], items }` от модели (`settings.llm.brain`, `purpose: 'scenario_build'`); **не сохраняется**; `400` на пустое/длинное (описание ≤ 4000, материал ≤ 20 000); ошибки шлюза `502`/`429`/`503` с русскими сообщениями |
| GET | `/api/scenario-exercises` | JWT | `{ items: [{ id, title, description, stages, itemsCount, chunksCount, attemptsCount, bestPercent, lastAttemptAt }] }` — свежие сверху, ≤ 100 |
| POST | `/api/scenario-exercises` | JWT | **201** сценарий с эталонами и переводами чанков; строгая валидация контракта, `400` с русскими сообщениями |
| GET | `/api/scenario-exercises/:id` | JWT | Для прохождения: `{ id, title, description, stages, items: [{ id, text, segments, chunks: [{ id, text, start, end }] }] }` — **без** `answers` и `translation`; `404 scenario_not_found` |
| GET | `/api/scenario-exercises/:id/manage` | JWT | То же с эталонами и переводами чанков |
| DELETE | `/api/scenario-exercises/:id` | JWT | **200** `{ ok: true, id }`; физически удаляет сценарий и его попытки; `404` |
| POST | `/api/scenario-exercises/:id/attempt` | JWT | **201** `{ attemptId, correct, total, percent, stages: { bank_fill: { items }, chunk_pick: { pickedChunks }, chunk_gap: { items, semanticUnavailable } } }`; `bank_fill`/`chunk_gap` точно (нормализация как у textbook), несовпавшие чанки — LLM `purpose: 'chunk_grade'` (`{ close, feedback }`); деградация модели — не `500`, `method: 'unavailable'`, ответ неверный; идемпотентна по `attemptId`; неизвестный `itemId`/`chunkId` → `400`; побочные эффекты — лексемы+карточки, `error_events` (`source: 'scenario'`), темы в промпте репетитора |

### Planner

«План» (этапы 8.1 `08.1_planner_activity`, 8.2 `08.2_planner_tutor`, 8.3 `plan_skill_priorities`, 9 `plan_reading_activity`). Все ручки под JWT — это данные владельца.
Интенсивность (баллы усилия) сервер считает сам из таблиц модулей (включая `reading_events` —
дочитанная глава = 2 балла), время действий присылает клиент пачками. Правило весов, форма ответа, анкета и экран — **`docs/areas/planner.md`**.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/planner/stats` | JWT | `{ today: { date, intensity, seconds, goalIntensity }, goal: { dailyIntensity, mix }, days: [{ date, intensity, seconds, byModule }] (ровно 7, от 6 дней назад до сегодня, пустые — нули), streak, daysWithoutStudy, opens: { week, today, streak }, drift }`; `drift` — `under \| over \| null` по правилу `computeDrift` (цель сама не меняется) |
| POST | `/api/planner/time` | JWT | `{ module, seconds }` → `{ ok: true, day, module, seconds }` (накоплено за сегодня по модулю); `module` из `cards\|exercises\|essays\|chat\|drills\|reading`, `seconds` целое `1..3600`, иначе `400` с русским сообщением |
| GET | `/api/planner/goal` | JWT | `{ dailyIntensity, mix: { cards, exercises, essays, chat, reading } }` |
| PATCH | `/api/planner/goal` | JWT | Частично `{ dailyIntensity?, mix? }` → новая цель; `dailyIntensity` целое `0..500` (`0` — не задана), пять долей `0..100` в сумме `0` или `100` (старый микс из четырёх долей без `reading` принимается, доля чтения `0`), иначе `400` (`code: 'planner_mix_sum'` на сумму) |
| GET | `/api/planner/plan` | JWT | `{ kind: 'maintain'\|'level_up'\|null, targetLevel?, deadline?, minutesPerDay?, skills: { vocabulary, grammar, speaking, writing, reading, listening } (0..10), proposed }` — анкета «зачем вы учите язык» (этап 8.2 + 8.3: вместо `focus` — шкала приоритетов, D35) и последнее предложение модели |
| PATCH | `/api/planner/plan` | JWT | Частично ответы анкеты (`null` — «стёр ответ») и `skills` (частично, каждый навык целое `0..10`) → анкета; `400` с русским сообщением: `kind`/`targetLevel` вне списков, навык не целое или вне `0..10`, `targetLevel` при `kind ≠ level_up` (`planner_plan_target_level`), `deadline` не дата или не в будущем (`planner_plan_deadline`), `minutesPerDay` не целое или вне `5..480` (`planner_plan_minutes`); неизвестное поле (в т.ч. старый `focus`) `whitelist` отбрасывает → `200` без изменений; `proposed` не правится; `skills` не перезаписывают цель |
| POST | `/api/planner/plan/propose` | JWT | **`200`** (`@HttpCode(200)` — ничего не создаёт, только расчёт) `{ dailyIntensity, mix, rationale, generatedAt }` — предложение модели по профилю, анкете (все 6 навыков + «Доли по приоритетам» из `skillsToMix`) и факту 14 дней, доведённое до контракта `PATCH /goal` (0..500, `mix` из пяти долей в сумме 100 методом наибольших остатков — `allocateShares`); сохраняется в `plan.proposed`, **цель не меняется**; `400 planner_plan_empty` при `kind: null`; ошибки шлюза — `{ code, message, details }`: `llm_invalid_json` → `502`, `llm_budget_exceeded` → `429`, остальные → `503` |

`streak` и `daysWithoutStudy` считаются по интенсивности > 0 (пустой сегодняшний день серию
вчера не рвёт); `opens` — счётчик открытий приложения (D25) отдельной строкой, метрики не
смешиваются. Цель и анкета хранятся в секции `planner` таблицы `settings`; через
`PATCH /api/settings` они не правятся.

### Theme Profiles

Профили вида — сохранённая кастомизация темы (D30). Все ручки под JWT и работают
только со строками своего `user_id`; чужой профиль отвечает `404`, как
несуществующий (`403` не выдаёт, что запись есть). «Активный» профиль на сервере
**не** хранится — устройство помнит только его `id` (cookie `theme_profile`).

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/theme-profiles` | JWT | `{ items: [{ id, name, settings, createdAt, updatedAt }], limit: 3 }`, порядок `id ASC` |
| POST | `/api/theme-profiles` | JWT | `{ name, settings? }` → **201** + профиль; 4-й → **409** `{ code: 'PROFILE_LIMIT', message: 'Достигнут лимит 3 профиля' }` |
| PATCH | `/api/theme-profiles/:id` | JWT | `{ name?, settings? }` → обновлённый профиль; чужой id → **404** (`THEME_PROFILE_NOT_FOUND`) |
| DELETE | `/api/theme-profiles/:id` | JWT | **204** без тела; чужой id → **404** |

`name` — 1–40 символов после `trim` (иначе `400`). `settings` проверяются
**белым списком** (`theme-profiles/theme-tune.ts`): неизвестный акцент/набор/
шрифт/режим, отсутствующие поля, битый JSON — заменяются дефолтом («чистые темы»),
а не дают `500`; ответ всегда содержит полный корректный объект. `PATCH settings`
сливается с текущими значениями профиля (можно прислать только изменённое). Лимит
считает сервер (`count` после `trim`), поэтому его не обойти вторым устройством.
Фото фона в `settings.photo` — `{ fileId, url }`; сам файл живёт в `files` и при
удалении профиля **не удаляется** (на него может ссылаться другой профиль).

### Files

Все эндпоинты под JWT. `fileKey` передаётся через query (`?fileKey=...`) для поддержки ключей со слэшами (напр. `uploads/abc_.png`). Прямая загрузка — multipart-поле `file`.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/files` | JWT | Список файлов (фильтр `search` по fileKey — подстрока, пагинация `limit`/`offset`) → `{ items, total }` |
| POST | `/api/files` | JWT | Прямая загрузка (multipart `file`, рандомное имя) → `{ fileKey, fileId }` (`inStorage=true`); изображения — 2 МБ и только png/jpeg/webp |
| POST | `/api/files/presigned-upload` | JWT | Presigned PUT-URL (создаёт `FileEntity`, `inStorage=false`) → `{ url, fileKey, fileId }` |
| POST | `/api/files/update-meta` | JWT | Подтянуть size/contentType из `headObject` (локально — `stat`), поставить `inStorage=true` |
| GET | `/api/files/presigned-url?fileKey=&disposition=&expiresIn=&filename=` | JWT | Presigned GET-URL → `{ url }` |
| GET | `/api/files/stream?fileKey=` | JWT | Стрим файла (`inline` Content-Disposition) |
| GET | `/api/files/download?fileKey=` | JWT | Скачивание (`attachment` Content-Disposition) |
| DELETE | `/api/files?fileKey=` | JWT | Удалить объект в хранилище + запись в БД |

**Хранилище — S3 или локальный диск.** Если `S3_ENDPOINT`/`S3_BUCKET`/
`S3_ACCESS_KEY`/`S3_SECRET_KEY` заданы — S3, как раньше. Если хотя бы одно пусто
(dev/e2e без MinIO) — файлы пишутся в `UPLOADS_DIR` (по умолчанию
`apps/backend/data/uploads`) с тем же `FileEntity`; `stream`/`download`/`DELETE`
работают так же. Только presigned-ручки в локальном режиме отвечают **`501`**
с текстом «Хранилище S3 не настроено» (клиенту — `POST /api/files` + `stream`).
Подробности — `docs/areas/env-vars.md`.

**Лимиты загрузки.** Потолок тела у multer — 100 МБ (страховка от гигантских тел; этим
эндпоинтом грузит и админка `/admin/files`). Правило для изображений действует только на
`image/*`: не больше **2 МБ** (иначе `413` «Файл больше 2 МБ — уменьшите изображение») и
только `png`/`jpeg`/`webp` (иначе `400` «Такой формат изображения не подойдёт — загрузите
PNG, JPEG или WebP»). Клиент проверяет то же до отправки (`PHOTO_MAX_BYTES`,
`PHOTO_TYPES`), но сервер не верит клиенту.

**List query**: `search?`, `limit?` (1..200), `offset?` (≥0)
**Presigned-upload request**: `{ originalFileName?, contentType?, fileKey?, expiresIn? (1..3600) }`
**Presigned-download query**: `fileKey`, `disposition?` (`inline`|`attachment`), `expiresIn?`, `filename?`

## Структура модулей

Модули изнутри (сервисы, DTO, миграции, сущности) — **`backend-modules.md`**.

## Auth Guard

Все user endpoints защищены `@UseGuards(JwtAuthGuard)`. Guard извлекает user из JWT payload (`sub` = user.id). Публичные маршруты помечены `@Public()`.

## Seeding

При старте (OnModuleInit): если нет пользователей в БД — создаётся первый админ (role='admin') из `ADMIN_LOGIN` / `ADMIN_PASSWORD` env vars.

## Database

SQLite везде (D7: `DB_TYPE=sqlite`, `DB_SQLITE_PATH=./data/database.sqlite`), режимы
`DB_SYNCHRONIZE=true` (dev, `synchronize`) / `false` (prod, `migrationsRun`);
PostgreSQL — опциональность шаблона, в проекте не используется. **Владелец фактов
о схеме** — `docs/areas/database-structure.md` (режимы, `ENTITIES`, миграции) и
`docs/areas/database-entities.md` и `docs/areas/database-entities-learning.md` (таблицы и колонки).

## Env / .env.local

Механизм: базовый `.env` под версионным контролем; `.env.local` (не под git) переопределяет его (`override: true`), внешнее окружение (прод-контейнер, systemd) имеет наивысший приоритет — dotenv его не перезаписывает. Загрузчик — `apps/backend/src/env.ts` (заменил `import 'dotenv/config'` во всех точках входа). Сами переменные (`S3_*`, LLM, JWT, брендинг) — **`docs/areas/env-vars.md`**.

## Common issues

1. **`EADDRINUSE` on port 3000**: `npm run kill:backend`
2. **JWT expired**: token expires in 24h, re-login
3. **CORS blocked**: set `CORS_ORIGIN` in backend `.env`
4. **DB not ready**: `synchronize` занимает мгновение — смотри `logs/backend.log`