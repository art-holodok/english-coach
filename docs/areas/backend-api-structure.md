# Backend API Structure

## Описание

Nest.js API с глобальным префиксом `/api`. Модули: `AuthModule` (JWT авторизация), `UsersModule` (CRUD пользователей), `FilesModule` (загрузка/хранение файлов в S3), `BrandingModule` (брендинг), `AppOpensModule` (счётчик открытий приложения), `BooksModule` (библиотека книг EPUB/FB2, главы, прогресс чтения), `LexemesModule` (словарь слов из книг), `CardsModule` (карточки повторения, FSRS, оценки), `SettingsModule` (пользовательские настройки), `LlmModule` (шлюз к LLM: OpenRouter через прокси), `ProfileModule` (профиль ученика), `ChatModule` (занятия с репетитором, стриминг ответа), `HealthModule` (public healthcheck). База данных: SQLite (dev) / PostgreSQL (prod) через TypeORM.

## Ключевые файлы

| Файл | Роль |
|------|------|
| `apps/backend/src/main.ts` | Entry point: bootstrap (перед стартом Nest — `ensureDatabaseExists()`: автосоздание БД для postgres), cookie-parser, CORS, global prefix 'api', порт 3001 (чистый API, статика не раздаётся) |
| `apps/backend/src/env.ts` | Загрузчик env: `.env` → `.env.local` (override), внешнее окружение — наивысший приоритет |
| `apps/backend/src/app.module.ts` | Root module: DatabaseModule, AuthModule, UsersModule, BrandingModule, FilesModule, AppOpensModule, BooksModule, LexemesModule, SettingsModule, CardsModule |
| `apps/backend/src/auth/` | JWT auth module |
| `apps/backend/src/users/` | User CRUD module |
| `apps/backend/src/files/` | Files module (S3-хранилище, presigned-URL, прямая загрузка) |
| `apps/backend/src/app-opens/` | Счётчик открытий приложения: запись открытия (public) + статистика по дням (public) |
| `apps/backend/src/books/` | Библиотека книг: загрузка EPUB/FB2, парсеры, главы, прогресс чтения (JWT) |
| `apps/backend/src/lexemes/` | Словарь: список с поиском/фильтрами/прогрессом, ручное добавление, правка, мягкое удаление (JWT) |
| `apps/backend/src/cards/` | Карточки повторения: очередь дня, оценки FSRS, бэкфилл карточек для лексем (JWT) |
| `apps/backend/src/settings/` | Пользовательские настройки (`GET/PATCH /api/settings`), сейчас дневной лимит новых карточек (JWT) |
| `apps/backend/src/llm/` (+ `src/cli/llm-ping.ts`) | Шлюз к LLM: `LlmClient` (undici + `ProxyAgent`, ретраи, таймауты, SSE, JSON+Zod), `LlmService` (журнал `llm_calls`, дневной лимит, health), конфиг из env, CLI-проверка `npm run llm:ping --workspace=apps/backend`. Только `:free`-модели (D27). Детали — `docs/areas/llm.md` |
| `apps/backend/src/profile/` | Профиль ученика (`learner_profile`, одна строка): `GET/PATCH /api/profile`, история уровней дописывается при смене уровня (JWT) |
| `apps/backend/src/chat/` | Занятия: `sessions`/`session_messages`, список/детали/переименование/мягкое удаление, `POST /api/sessions/:id/messages` — ответ модели потоком SSE; `PromptService` собирает промпт из профиля (JWT). Детали — `docs/areas/chat.md` |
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
| GET | `/api/app-opens/stats` | — | Статистика открытий → `{ total, week, today, days }` |

**Stats response**: `{ total: number, week: number, today: number, days: { date: string, count: number }[] }`

- `week` — сумма за последние 7 календарных дней **включая сегодня**; `today` — за сегодня.
- `days` — всегда ровно 7 элементов, от 6 дней назад до сегодня (дни без открытий — `count: 0`), `date` — `YYYY-MM-DD` в локальной зоне сервера.
- Агрегаты и разбивка считаются в SQL (SQLite `date()` / `datetime()`), строки таблицы в память не тянутся; «сегодня» и группировка используют одно представление времени, поэтому ответ не зависит от таймзоны Node.

### LLM

Шлюз к LLM (`LlmModule`): единая точка выхода в модель (чат, перевод абзаца, оценки, чанки); только `:free`-модели, трафик — через прокси VPN-gateway (D27), UI нет.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/llm/health` | JWT | `{ ok, proxyConfigured, models: [{ id, ok, ms, error? }], budget: { used, limit } }` |

Клиент (ретраи, таймауты, стрим, Zod), журнал `llm_calls`, дневной лимит, коды
ошибок (`llm_unavailable`, `llm_budget_exceeded`, ...) — **`docs/areas/llm.md`**.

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
| PATCH | `/api/books/:id/progress` | JWT | Сохранить позицию `{ chapterIndex, charOffset, percent }` |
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

Повторение слов из словаря: очередь дня и оценка карточки. Обе ручки под JWT
(что владелец учит и как часто ошибается — личные данные). Модель карточек,
FSRS-детали, счётчики дня, идемпотентность и экран — **`docs/areas/cards.md`**.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/cards/queue` | JWT | Очередь на сегодня → `{ due, newTotal, newRemaining, done, newPerDay, nextDueAt, cards }` |
| POST | `/api/reviews` | JWT | Оценка карточки → **201**; повтор в окне 5 с → **200** `duplicate: true` |

**Queue**: до 50 карточек — сначала просроченные (`dueAt <= now`, по `dueAt`),
затем новые (по `createdAt`) в пределах `newPerDay` за локальный день. Карточка:
`{ id, direction: 'word_tr' | 'tr_word', state, lexeme: { text, translation, context }, choices, options }`.
`options` — четыре оценки с `dueAt`, готовой подписью интервала (`label`) и
`scheduledDays`; `choices` — правильный перевод + 3 дистрактора (или `null`, если
дистракторов не хватило).

**Create review request**: `{ cardId, rating: 'again' | 'hard' | 'good' | 'easy', mode?: 'self' | 'choice' }`
**Response**: `{ card: { id, direction, state, dueAt }, review: { id, rating, mode, reviewedAt, elapsedDays }, duplicate, counters }`.

Ошибки — `{ code, message }`: `card_not_found` (404 — нет карточки или лексема
удалена), 400 — валидация DTO. Создавать карточки руками не нужно: они
появляются при добавлении лексемы с переводом (+ бэкфилл при старте).

### Settings

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/settings` | JWT | `{ cards: { newPerDay: 10 } }` — сохранённые значения поверх дефолтов |
| PATCH | `/api/settings` | JWT | Частичное обновление → полный объект настроек |

`newPerDay` — целое 1..200 (вне границ — 400). Неизвестные разделы и ключи
отбрасываются (`whitelist` в `ValidationPipe`); битое значение в БД при чтении
заменяется дефолтом.

### Chat & Profile

Занятия с репетитором (`ChatModule`) и профиль ученика (`ProfileModule`). Все
ручки под JWT: это личные данные, а отправка реплики тратит дневной лимит
токенов. События SSE, промпт, пределы полей и экраны — **`docs/areas/chat.md`**.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/profile` | JWT | Профиль; если строки нет — создаёт пустую (идемпотентно) |
| PATCH | `/api/profile` | JWT | Частичная правка `level`/`goals`/`errors`/`method`; смена `level` дописывает историю |
| POST | `/api/sessions` | JWT | Новое занятие `{ title? }`, без заголовка — «Занятие <дата>» |
| GET | `/api/sessions?limit&offset` | JWT | `{ items: [{ id, title, occurredAt, messageCount, lastMessageAt }], total }` |
| GET | `/api/sessions/:id` | JWT | Занятие + `messages` по порядку |
| PATCH | `/api/sessions/:id` | JWT | Только `title` |
| DELETE | `/api/sessions/:id` | JWT | Мягкое удаление → `{ ok, id }` |
| POST | `/api/sessions/:id/messages` | JWT | Реплика `{ content, retry? }` → **поток SSE** (`start`/`delta`/`done`/`error`) |

Ошибки **до** открытия потока (404 на чужое занятие, 400 на тело) приходят
обычным JSON; внутри потока — событие `error { code, message }` с кодами шлюза
(`llm_unavailable`, `llm_budget_exceeded`, ...). Пределы: сообщение 1..8000,
`title` ≤ 200, цели ≤ 20×200, ошибок ≤ 50 (`kind` 1..40, `example` ≤ 200), методика ≤ 2000.

### Files

Все эндпоинты под JWT. `fileKey` передаётся через query (`?fileKey=...`) для поддержки ключей со слэшами (напр. `uploads/abc_.png`). Прямая загрузка — multipart-поле `file`.

| Method | Endpoint | Auth | Описание |
|--------|----------|------|----------|
| GET | `/api/files` | JWT | Список файлов (фильтр `search` по fileKey — подстрока, пагинация `limit`/`offset`) → `{ items, total }` |
| POST | `/api/files` | JWT | Прямая загрузка (multipart `file`, рандомное имя) → `{ fileKey, fileId }` (`inStorage=true`) |
| POST | `/api/files/presigned-upload` | JWT | Presigned PUT-URL (создаёт `FileEntity`, `inStorage=false`) → `{ url, fileKey, fileId }` |
| POST | `/api/files/update-meta` | JWT | Подтянуть size/contentType из `headObject`, поставить `inStorage=true` |
| GET | `/api/files/presigned-url?fileKey=&disposition=&expiresIn=&filename=` | JWT | Presigned GET-URL → `{ url }` |
| GET | `/api/files/stream?fileKey=` | JWT | Стрим файла (`inline` Content-Disposition) |
| GET | `/api/files/download?fileKey=` | JWT | Скачивание (`attachment` Content-Disposition) |
| DELETE | `/api/files?fileKey=` | JWT | Удалить объект в S3 + запись в БД |

**List query**: `search?`, `limit?` (1..200), `offset?` (≥0)
**Presigned-upload request**: `{ originalFileName?, contentType?, fileKey?, expiresIn? (1..3600) }`
**Presigned-download query**: `fileKey`, `disposition?` (`inline`|`attachment`), `expiresIn?`, `filename?`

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
- `files.controller.ts` — все эндпоинты `/api/files/*` (JWT)
- `entities/file.entity.ts` — таблица `file` (fileKey unique, originalName, size, contentType, inStorage, userId, createdAt, updatedAt)
- `s3.config.ts` — `loadS3ConfigFromEnv()` (читает `S3_*` env, `useFactory` в модуле)
- `file.utils.ts` — `buildContentDisposition()` (RFC 5987 кодирование имён)
- `dto/` — `ListFilesQueryDto`, `PresignedUploadRequestDto`, `PresignedDownloadQueryDto`, `UpdateFileMetaRequestDto`
- AWS SDK v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`), без sharp/ресайза

### BooksModule

- `books.service.ts` — `importBook()`, `list()`, `getDetail()`, `getChapter()`, `getProgress()`, `saveProgress()`, `remove()` (мягкое удаление); `MAX_BOOK_BYTES` = 25 МБ
- `books.controller.ts` — все эндпоинты `/api/books/*` (JWT)
- `books.storage.ts` — `booksDir()`, `saveBookFile()`, `removeBookFile()`; файл книги `<id>.<ext>`
- `parsing/` — `epub.parser.ts` (container → OPF → spine), `fb2.parser.ts` (sections, кодировки), `html.util.ts` (санитайз до белого списка тегов), `types.ts` (`BookParseError` с `code`)
- `entities/` — `books`, `book_chapters`, `reading_progress`
- Миграция: `migrations/1796283536439-AddBooks.ts`
- Зависимости: `fflate`, `fast-xml-parser`, `sanitize-html`, `iconv-lite`

### LexemesModule

- `lexemes.service.ts` — `create()` (книжное слово / ручное, идемпотентно: 201/200, «оживление» мягко удалённой строки, гонка отдаёт первую запись), `list()` (один `LEFT JOIN cards` + `GROUP BY`: прогресс, статус, `min(due_at)`; поиск `LIKE ... ESCAPE` по `text`/`translation`, фильтры `status`/`source`, сортировка `created|alpha|due`; `counts` — отдельный агрегат по всему словарю), `getItem()`, `update()` (перевод и контекст, `text` неизменяем), `remove()` (мягкое удаление слова **и** его карточек через `CardsService.removeForLexeme`)
- `lexemes.controller.ts` — `GET/POST/PATCH/DELETE /api/lexemes` (JWT); **201** — создали, **200** — уже было (`existing: true` в теле)
- `dto/` — `CreateLexemeDto` (общий, книжный `text` ≤ 255; пределы ручного ввода — в сервисе: `text` ≤ 120, `translation` ≤ 400 обязателен, `context` ≤ 400), `UpdateLexemeDto` (`translation`/`context`, `text` запрещён), `ListLexemesQueryDto` (`query`, `status`, `source`, `sort`, `limit`, `offset`)
- `entities/lexeme.entity.ts` — таблица `lexemes` (+ `UQ_lexemes_source`; `source_book_id` nullable — ручные слова)
- `BookEntity` инжектится только для проверки источника (404 `book_not_found`); `CardsService` — создание/удаление карточек
- Миграции: `migrations/1796290802339-AddLexemes.ts` (таблица), `migrations/1796400000000-AddLexemeManualSource.ts` (nullable `source_book_id` + частичный уникальный индекс по `LOWER(text)` для ручных слов)
- Даты `due` в списке и очереди сравниваются через `database/datetime.ts` (`toSqlDateTime`, с миллисекундами) — другого форматирования времени в модулях словаря/карточек нет
- Порог «освоенного» слова (`MATURE_INTERVAL_DAYS` = 21 день) — константа сервиса

### CardsModule

- `cards.service.ts` — `ensureForLexeme()` (идемпотентное создание двух карточек, зовётся из `LexemesService`), `backfill()` (`OnModuleInit`, пачками по 200), `queue()` (due + новые в пределах лимита, максимум 50), `createReview()` (FSRS в транзакции, `elapsedDays`, окно идемпотентности 5 с), `counters()` (один SQL-агрегат), дистракторы для режима выбора
- `cards.controller.ts` — `GET /api/cards/queue` и `POST /api/reviews` (JWT); оценка живёт здесь же — она относится к карточке
- `srs.ts` — обёртка над `ts-fsrs@6.0.1`: `DefaultScheduler` (`desiredRetention: 0.9`, `enableFuzz: false`), сериализация состояния в `srs_json`/обратно (даты — `Date`), `rating` → `Rating`, интервалы для кнопок через `preview()`
- `dto/create-review.dto.ts` — `cardId`, `rating`, `mode?`
- `entities/card.entity.ts` / `entities/review.entity.ts` — таблицы `cards` / `reviews`
- `LexemeEntity` инжектится только на чтение (очередь, бэкфилл) — обратной зависимости от `LexemesModule` нет
- Миграция: `migrations/1796300000000-AddCards.ts` (`cards`, `reviews`, `settings`)
- Зависимость: `ts-fsrs@6.0.1` (объявляет Node ≥ 24; в Docker/dev Node 22 — работает с предупреждением, см. `docs/areas/cards.md`)

### SettingsModule

- `settings.service.ts` — `get()`/`getCards()` (дефолты поверх сохранённого, битое значение → дефолт), `update()` (частично, только известные ключи; границы 1..200)
- `settings.controller.ts` — `/api/settings` (JWT)
- `dto/update-settings.dto.ts` — `{ cards?: { newPerDay?: number } }`
- `entities/setting.entity.ts` — таблица `settings` (`key` unique, `value_json`)
- Сервис экспортируется: его читает `CardsModule` (дневной лимит), дальше прочитает методика

### ProfileModule / ChatModule

- `profile/` — `GET/PATCH /api/profile`: `get()` создаёт строку `id = 1`, если её нет; `update()` частичный (смена `level` дописывает `level_history_json`). Уровни и пределы — `dto/update-profile.dto.ts`, таблица — `entities/learner-profile.entity.ts`
- `chat/` — `chat.service.ts` (создание/список/детали/переименование/мягкое удаление + `streamReply()`), `prompt.service.ts` (`HISTORY_WINDOW` = 20), `sse.ts` (заголовки и запись событий), `chat.controller.ts` (`POST :id/messages` — `@Res()`), `dto/session.dto.ts` (`MESSAGE_MAX` = 8000, `SESSION_TITLE_MAX` = 200, `retry?`)
- Миграция: `migrations/1796500000000-AddChatSessionsProfile.ts` (`learner_profile`, `sessions`, `session_messages`)

### AppOpensModule

- `app-opens.service.ts` — `register()` (вставка строки с временем БД `datetime('now')`, ошибка записи не пробрасывается) и `getStats()` (два SQL-агрегата: итоги + 7 дней через рекурсивный CTE)
- `app-opens.controller.ts` — `POST /api/app-opens` (public, тело не читается) и `GET /api/app-opens/stats` (public)
- `entities/app-open.entity.ts` — таблица `app_opens` (`id`, `occurred_at` + индекс по нему, `source` varchar(16) default `web`)
- Миграция: `migrations/1796192077384-AddAppOpens.ts` (таблица + `IDX_app_opens_occurred_at`)

## Auth Guard

Все user endpoints защищены `@UseGuards(JwtAuthGuard)`. Guard извлекает user из JWT payload (`sub` = user.id). Публичные маршруты помечены `@Public()`.

## Seeding

При старте (OnModuleInit): если нет пользователей в БД — создаётся первый админ (role='admin') из `ADMIN_LOGIN` / `ADMIN_PASSWORD` env vars.

## Database

SQLite везде (D7: `DB_TYPE=sqlite`, `DB_SQLITE_PATH=./data/database.sqlite`), режимы
`DB_SYNCHRONIZE=true` (dev, `synchronize`) / `false` (prod, `migrationsRun`);
PostgreSQL — опциональность шаблона, в проекте не используется. **Владелец фактов
о схеме** — `docs/areas/database-structure.md` (сущности, `ENTITIES`, миграции).

## Env / .env.local

Механизм: базовый `.env` под версионным контролем; `.env.local` (не под git) переопределяет его (`override: true`), внешнее окружение (прод-контейнер, systemd) имеет наивысший приоритет — dotenv его не перезаписывает. Загрузчик — `apps/backend/src/env.ts` (заменил `import 'dotenv/config'` во всех точках входа). Сами переменные (`S3_*`, LLM, JWT, брендинг) — **`docs/areas/env-vars.md`**.

## Common issues

1. **`EADDRINUSE` on port 3000**: `npm run kill:backend`
2. **JWT expired**: token expires in 24h, re-login
3. **CORS blocked**: set `CORS_ORIGIN` in backend `.env`
4. **DB not ready**: `synchronize` занимает мгновение — смотри `logs/backend.log`