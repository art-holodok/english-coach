Читалка книг на английском: загрузка файла книги (EPUB, FB2) и чтение с сохранением прогресса. Часть 1 из двух — **только чтение**, без перевода и словаря (они во второй задаче `reader_word_lookup.md`).

---

## Контекст (анализ кода)

- Рейл и палитра команд строятся из одного списка — `apps/frontend/app/utils/app-nav.ts` (`APP_SECTIONS`, шесть пунктов, все кроме «Сегодня» с `soon: true`). Оболочка — `apps/frontend/app/layouts/app.vue`: `UButton` по `APP_SECTIONS`, `disabled` при `soon`, `pageTitle` и палитра подхватывают пункт автоматически, если у него есть `to`.
- Парсеров epub/fb2 в проекте нет: `apps/frontend/package.json` — только Nuxt UI + Vue; `apps/backend/package.json` — Nest, TypeORM, S3 SDK. Нужны новые зависимости на бэкенде (не на фронте: книгу парсим на сервере, чтобы прогресс жил на сервере и браузер не тащил парсер).
- S3-модуль (`apps/backend/src/files/`) в деплое **не подключён**: в `docker/compose.tutor.yml` и `docker/env.tutor.example` нет `S3_*`, MinIO нет. Файлы кладём на локальный диск: бэкенду смонтирован `./volumes/data:/data` (`compose.tutor.yml`), SQLite — `./data/database.sqlite` (`DB_SQLITE_PATH`). Значит книги — в `<dirname(DB) или /data>/books/`.
- БД: сущности перечисляются в одном месте — `apps/backend/src/database/entities.ts` (`ENTITIES`); миграции — `apps/backend/src/migrations/` (последняя `1796192077384-AddAppOpens.ts`), в dev `DB_SYNCHRONIZE=true` (synchronize), в prod — `migrationsRun` (см. `database/database.module.ts`). Значит правка сущностей в dev применяется сама, а в задачу входит сгенерированная миграция.
- Id: в проекте сейчас везде `@PrimaryGeneratedColumn()` numeric (`app_opens`, `users`, `files`) — переиспользуем этот же паттерн, а не UUID из D11, чтобы не расходиться с существующим кодом (D11 — цель архитектуры, а не факт репозитория).
- API: глобальный `JwtAuthGuard` + `@Public()` (`apps/backend/src/auth/`), префикс `/api` задаётся в `main.ts`; формат ошибок и DTO — `class-validator` (см. `apps/backend/src/branding/`, `app-opens/`). Фронт ходит через `useApi()` (`apps/frontend/app/composables/useApi.ts`, SSR-aware, cookie пробрасывается).
- Правила интерфейса — `DESIGN.md` (только токены/семантические классы `bg-default`, `text-muted`, `border-default`; новый элемент сначала на витрине `/design`). Проверки — `npm run ui:check:*`, `npm run design:check:*` (`docs/testing.md`).

## Acceptance criteria

**Хранение и парсинг (бэкенд)**
- `POST /api/books` (multipart, поле `file`, лимит 25 МБ) принимает `.epub` и `.fb2`. Результат: файл сохранён на диск (`BOOKS_DIR`, по умолчанию рядом с БД), в БД — книга (название, автор, формат, размер, дата) и её главы по порядку.
- Неподдерживаемый формат/расширение → 400 `{ code, message }`; файл больше лимита → 413; битый архив/XML → 400 с понятным сообщением; книга без извлекаемого текста → 400 и файл не остаётся на диске.
- EPUB: `META-INF/container.xml` → OPF → spine; главы — по документам spine в порядке чтения, заголовок главы из `<title>`/первого `h1..h3`, если есть. FB2: `<body><section>` рекурсивно → главы; поддержать кодировку windows-1251 (`iconv-lite`), base64-body, `<poem>/<epigraph>/<cite>` как абзацы.
- HTML глав санитизируется до безопасного минимума (`p, h1–h4, em, i, strong, b, blockquote, br, hr, ul, ol, li`), остальное — в текст. Никаких `<script>`, `on*`, `src`/`href` на внешние URL.
- Защита от zip-bomb: суммарный распакованный объём ограничен (например, 100 МБ) и число файлов ограничено; при превышении — 400.
- `GET /api/books` — библиотека (id, title, author, format, chapters, progress-процент, updatedAt). `GET /api/books/:id` — метаданные + оглавление (номера и заголовки глав, **без** тела). `GET /api/books/:id/chapters/:index` — `{ index, title, html, total }`. `DELETE /api/books/:id` — мягкое удаление (`deletedAt`), файл с диска можно оставить.
- `PATCH /api/books/:id/progress` — `{ chapterIndex, charOffset, percent }`, `GET /api/books/:id/progress` — текущее состояние. Одна запись прогресса на книгу (пользователь один), обновляется с обеих устройств (Mac/Android) — при открытии читалка встаёт на сохранённую позицию.
- Все ручки — под JWT (без `@Public()`), чужие/удалённые книги → 404.
- Сгенерирована миграция (`npm run migration:generate`), добавленная в `migrations/`; `ENTITIES` дополнен.

**Интерфейс (фронтенд)**
- Новый пункт рейла «Чтение» (`i-lucide-book-open`) — **второй** после «Сегодня», активный (`to: '/reading'`); пункты «Занятия»… «План» остаются с `soon`. Палитра Cmd+K подхватывает раздел без правок в `app.vue`.
- `/reading` — библиотека: список книг с процентом прочитанного и кнопкой «Читать», зона загрузки (кнопка выбора файла + drag&drop на `lg+`), состояния: пусто («Загрузите первую книгу»), загрузка (прогресс/спиннер), ошибка (текст из `message`), успех (книга появляется в списке).
- `/reading/:id` — читалка: одна колонка текста с комфортной мерой (не шире ~68ch), заголовок главы, навигация «назад/вперёд» и оглавление (drawer на телефоне, панель/селект на десктопе), возврат в библиотеку. Кнопка «Продолжить» из библиотеки открывает сохранённую позицию.
- Настройки чтения в читалке: размер шрифта (3–5 ступеней), межстрочный интервал, ширина колонки, шрифт с засечками вкл/выкл. Хранятся в cookie (SSR без мигания) или localStorage — на выбор реализатора, но переживают перезагрузку и навигацию между главами.
- Прогресс: позиция (глава + смещение) сохраняется с debounce (не чаще ~1 раза в 2–3 с и при уходе со страницы), процент пересчитывается по главам; в библиотеке он виден.
- Вид: только токены и семантические классы; крупный тап-таргет (≥36×36, на 768 тоже); тёмная и светлая темы; клавиатура — стрелки/PageDown для прокрутки, `Esc` закрывает оглавление; фокус видимый.
- Новые визуальные элементы (пункт рейла, карточка книги, панель настроек, поповер главы) сначала показаны на витрине `/design` рядом с существующими образцами.
- `npx vue-tsc --noEmit` в `apps/frontend` и `npx tsc --noEmit` в `apps/backend` — без ошибок.

## Подсказки по реализации

- Правки: бэкенд — новый модуль `apps/backend/src/books/` (по образцу `app-opens/`: `entities/`, `dto/`, `*.controller.ts`, `*.service.ts`, `*.module.ts`), строка в `app.module.ts` и `ENTITIES`; фронт — `apps/frontend/app/pages/reading/index.vue`, `apps/frontend/app/pages/reading/[id].vue`, компоненты в `app/components/reading/` (карточка книги, зона загрузки, настройки, оглавление), правка `utils/app-nav.ts` и витрины `pages/design.vue`.
- Зависимости бэкенда: `fflate` (zip, без нативных модулей) + `fast-xml-parser` (XML) + `sanitize-html` + `iconv-lite`. Не тащить `epub2`/`cheerio` — лишний вес. Multer уже есть (`@types/multer` в devDeps, `@nestjs/platform-express`).
- Хранение файла: `BOOKS_DIR` (env-фолбэк — `join(dirname(DB_SQLITE_PATH), 'books')`), имя файла — `<bookId>.<ext>`; запись через `fs.promises`, при ошибке парсинга — `unlink`.
- Главы в БД: таблица `book_chapters` (book_id, index, title, html), `text`-колонки; читалка тянет по одной главе — книги по 500 страниц не отправляем целиком.
- Прогресс: `reading_progress` (book_id unique, chapter_index, char_offset, percent, updated_at). Для восстановления позиции достаточно смещения внутри главы (символы текста, а не пиксели) — не привязываться к `scrollTop`.
- FK/каскады: SQLite + TypeORM, `onDelete: 'CASCADE'` для глав от книги; мягкое удаление — `@DeleteDateColumn` на книге (главы остаются).
- Ошибки — через `BadRequestException`/`NotFoundException` с `{ code, message }` в теле (посмотреть, как это уже оформлено в `main.ts`/`branding`).
- Витрина `/design`: показать пункт рейла и карточку книги в обоих темах; макетная страница `/preview` — не источник стилей.
- Не делать в этой задаче: перевод, словарь, добавление слов, офлайн-чтение, закладки/заметки, полки/теги, аудио. Абзац и слово — в `reader_word_lookup.md`.

## Проверка

- `npx tsc --noEmit` (в `apps/backend`) и `npx vue-tsc --noEmit` (в `apps/frontend`) — без ошибок.
- Ручной сценарий (основной агент или `test-runner`, стенд поднимает основной агент): загрузить реальный EPUB и FB2 → книга в библиотеке, текст читается, навигация по главам работает, позиция сохраняется после перезагрузки, вторая вкладка/устройство открывает ту же позицию; загрузить `.txt` и битый zip → 400 с текстом ошибки.
- `npm run ui:check:*` и `npm run design:check:*` — без новых ошибок (витрина и `/reading`).
- E2E (по желанию, отдельным проходом `e2e-writer`): загрузка файла из `e2e/fixtures/` → открытие книги → переключение главы.

---

## Реализация (batch, 2026-12-03)

- **Что сделано**: новый модуль `books` на бэкенде (сущности `books`/`book_chapters`/`reading_progress`, миграция `AddBooks`, парсеры EPUB через `fflate`+`fast-xml-parser` и FB2 через `iconv-lite`, санитайз `sanitize-html`, лимиты 25 МБ файл / 100 МБ распакованного, хранение в `BOOKS_DIR`), все ручки `/api/books*` под JWT. Фронт: раздел «Чтение» в рейле, `/reading` (библиотека, загрузка + drag&drop, удаление через `UModal`), `/reading/:id` (колонка ≤68ch, навигация глав, оглавление, настройки типографики в cookie, прогресс с debounce и восстановлением позиции), блок «Чтение» на витрине `/design`.
- **Файлы**: `apps/backend/src/books/**`, `apps/backend/src/migrations/1796283536439-AddBooks.ts`, `apps/backend/src/{app.module.ts,database/entities.ts,package.json,.env}`, `apps/frontend/app/pages/reading/**`, `apps/frontend/app/components/reading/**`, `apps/frontend/app/composables/useReaderPrefs.ts`, `apps/frontend/app/utils/{reading.ts,app-nav.ts}`, `apps/frontend/app/layouts/app.vue`, `apps/frontend/app/pages/design.vue`, `e2e/tests/reading-library.spec.ts`, `e2e/tests/helpers/book-fixtures.ts`, `e2e/.env`, docs.
- **E2E**: `e2e/tests/reading-library.spec.ts` — 8 тестов зелёно (6 API + 2 браузерных).
- **Docs**: обновлены (`docs/areas/books.md` новый, `backend-api-structure.md`, `database-structure.md`, `env-vars.md`, `frontend-structure.md`, `testing.md`, `tutor/70-runbook.md`, `tutor/90-state.md`, `context-index.md`, `agents.md`).
- **Коммит**: `c48ed06`.
- **Проверка**: `tsc --noEmit` (backend), `vue-tsc --noEmit` (frontend), миграция применяется на чистой БД, приёмка вида PASS (3 итерации: гидрация, тап-таргеты, выравнивание колонки, `UModal`+Esc), e2e зелёно.
- **Замечено на будущее**: baseline-находки шапки/рейла (тап-таргеты 32px, `label-content-name-mismatch` кнопки «Найти») — вне этой задачи; в dev-БД остались демо-книги id 2 и 4 для ручной проверки.
