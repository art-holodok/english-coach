# Books & Reading (библиотека чтения)

## Описание

Раздел «Чтение»: загрузка книги (EPUB или FB2), разбор её на главы на сервере,
чтение по одной главе и синхрон прогресса между устройствами. Сделано всё: чтение,
**«слово в контексте»** (тап по слову → перевод из локального офлайн-словаря →
«В словарь») и **перевод предложения/абзаца** по действию владельца через LLM-шлюз
(D31, кэш `translations`). Закладок, полок и аудио нет.

Приватность: слово переводится офлайн и никуда не уходит; для предложения и
абзаца уходит **только выбранный фрагмент** (≤ 4000 символов), глава целиком —
никогда. Устройство перевода — `docs/areas/llm.md`, UI — `docs/areas/lexemes.md`.

- Бэкенд — модули `apps/backend/src/books/` (`BooksModule`) и
  `apps/backend/src/lexemes/` (`LexemesModule`), все ручки под JWT.
- Словарь, поповер и `lexemes` — отдельный файл `docs/areas/lexemes.md`.
- Фронтенд — страницы `/reading` (библиотека) и `/reading/:id` (читалка).
- Колонки таблиц и миграция — `docs/areas/database-entities.md`; переменные
  окружения — `docs/areas/env-vars.md`; тесты — `docs/testing.md`.

## Ключевые файлы

| Файл | Роль |
|------|------|
| `apps/backend/src/books/books.controller.ts` | Все ручки `/api/books/*` под `JwtAuthGuard` |
| `apps/backend/src/books/books.service.ts` | Загрузка (разбор → БД → диск), библиотека, главы, прогресс (пишет `reading_events` при переходе главы вперёд), мягкое удаление; `MAX_BOOK_BYTES` = 25 МБ |
| `apps/backend/src/books/books.storage.ts` | `booksDir()` (`BOOKS_DIR` → папка `books/` рядом с SQLite), `saveBookFile()`, `removeBookFile()` |
| `apps/backend/src/books/parsing/epub.parser.ts` | EPUB: `META-INF/container.xml` → OPF → spine → главы |
| `apps/backend/src/books/parsing/fb2.parser.ts` | FB2: рекурсивный обход `<body><section>`, кодировки (`iconv-lite`), base64-body |
| `apps/backend/src/books/parsing/html.util.ts` | Санитайз HTML главы до белого списка тегов + `stripTags`/`textLength` |
| `apps/backend/src/books/parsing/types.ts` | `ParsedBook`/`ParsedChapter`, `BookParseError` (код + сообщение) |
| `apps/backend/src/books/dto/update-progress.dto.ts` | Валидация тела `PATCH /api/books/:id/progress` |
| `apps/backend/src/books/entities/` | `book.entity.ts`, `book-chapter.entity.ts`, `reading-progress.entity.ts`, `reading-event.entity.ts` (журнал дочитанных глав — модуль `reading` «Плана») |
| `apps/frontend/app/pages/reading/index.vue` | Библиотека: карточки, загрузка (кнопка + drag&drop на `lg+`), удаление |
| `apps/frontend/app/pages/reading/[id].vue` | Читалка: колонка ≤68ch, навигация по главам, оглавление, настройки, автосохранение позиции, замер времени `useActivityTime('reading')` |
| `apps/frontend/app/components/reading/` | `BookCard.vue`, `UploadZone.vue`, `ChapterList.vue`, `SettingsPanel.vue`, `TextBody.vue` (эмитит `pick`, кнопка «Перевести абзац» и слот перевода), `WordPopover.vue` (перевод слова — `docs/areas/lexemes.md`, действие «Перевести предложение») |
| `apps/frontend/app/utils/translation.ts` | Вызов `POST /api/translate` и клиентский кэш переводов на сессию |
| `apps/backend/src/translation/` | Перевод фрагмента через шлюз: `POST /api/translate`, кэш `translations` (D31) |
| `apps/frontend/app/composables/useReaderPrefs.ts` | Настройки типографики в cookie `reading-prefs` (SSR без мигания) |
| `apps/frontend/app/utils/reading.ts` | Типы ответов API + `chapterLabel()` |
| `e2e/tests/reading-library.spec.ts` | 6 API-кейсов + 2 браузерных |
| `e2e/tests/helpers/book-fixtures.ts` | Генераторы EPUB/FB2/битого архива/.txt прямо в тесте; текст главы с словами для поиска — для `reader-word-lookup.spec.ts` |

## API

Все ручки под JWT (`JwtAuthGuard` на контроллере). Ошибки — `{ code, message }`:
`code` для логики, `message` — готовый текст для интерфейса. Владелец в
приложении один, поэтому книги и прогресс **не привязаны к `userId`**:
с Mac и с Android читается одна и та же позиция. Словарь слов из книг
(`/api/lexemes`) — отдельный модуль, его контракт — `docs/areas/lexemes.md`.

| Method | Endpoint | Описание |
|--------|----------|----------|
| POST | `/api/books` | Загрузка книги (multipart, поле `file`, до 25 МБ) → элемент библиотеки |
| GET | `/api/books` | Библиотека → `{ items: BookListItem[] }` (новые сверху) |
| GET | `/api/books/:id` | Метаданные + оглавление + прогресс (`BookDetail`) |
| GET | `/api/books/:id/chapters/:index` | Одна глава `{ index, title, html, length, total }` |
| GET | `/api/books/:id/progress` | Текущая позиция (`ReadingProgress`) |
| PATCH | `/api/books/:id/progress` | Сохранить позицию `{ chapterIndex, charOffset, percent }` |
| DELETE | `/api/books/:id` | Мягкое удаление → `{ ok: true }` |

**BookListItem** (ответ `POST` и элемент `GET /api/books`):
`{ id, title, author, format: 'epub'|'fb2', chapters, percent, chapterIndex, createdAt, updatedAt }`
(`percent` — 0–100 с одним знаком; `updatedAt` — время последнего чтения, иначе загрузки).

**BookDetail**: `{ id, title, author, format, size, chapters: { index, title }[], progress, createdAt, updatedAt }` —
оглавление **без тела** глав, чтобы книга на 500 страниц не уезжала в браузер целиком.

**ReadingProgress**: `{ chapterIndex, charOffset, percent, updatedAt }`. Позиция — глава +
смещение **в символах текста**, а не `scrollTop`: она не зависит от кегля и ширины
окна, поэтому одинаково открывается на телефоне и ноутбуке. `percent` считает
читалка (сервер не знает, сколько текста прокручено на экране) и клампится в 0–100;
`chapterIndex` клампится в `[0, chapterCount-1]`. Одна строка прогресса на книгу:
повторный `PATCH` обновляет её, гонка двух устройств на первой вставке решается
повтором через `update`.

**Журнал дочитанных глав (`reading_events`, этап 9).** При `PATCH /progress`, когда
`chapterIndex` уходит **вперёд**, `BooksService.saveProgress` пишет строку в `reading_events`
(`book_id`, `chapter_index`, `created_at`; миграция `1797500000000-AddReadingEvents`). Скролл
внутри главы, повторное сохранение того же `chapterIndex` и возврат назад — не события.
Ошибка записи журнала не ломает сохранение позиции (предупреждение в лог). Из журнала
«План» считает модуль `reading`: дочитанная глава = `READING_CHAPTER_POINTS` = 2 балла
(`docs/areas/planner.md`).

### Коды ошибок

| Код | HTTP | Когда |
|---|---|---|
| `no_file` | 400 | в multipart нет поля `file` |
| `unsupported_format` | 400 | расширение не `.epub`/`.fb2` и содержимое не опознано (`.txt`, `.pdf`) |
| `file_too_large` | 413 | файл больше 25 МБ (лимит стоит и у multer — он обрывает чтение тела раньше) |
| `bad_archive` | 400 | EPUB — не zip / нет `container.xml` / нет OPF в архиве |
| `archive_too_large` | 400 | сработала защита от zip-bomb |
| `bad_xml` | 400 | битый XML: OPF повреждён, FB2 не является `FictionBook`, в FB2 нет тела |
| `bad_encoding` | 400 | FB2: не удалось определить кодировку текста |
| `no_text` | 400 | в книге не нашлось ни одной главы с текстом (файл на диск не кладётся) |
| `parse_failed` | 400 | неожиданная ошибка разбора (страховка, пишется в лог) |
| `save_failed` | 500 | не удалось записать главы/файл; запись книги откатывается |
| `book_not_found` | 404 | книги нет или она мягко удалена |
| `chapter_not_found` | 404 | в книге нет главы с таким `index` |

## Разбор файлов

Парсеры — чистые функции: получают буфер, отдают нормализованные главы; БД и диск
трогает только `BooksService`. Зависимости: `fflate` (zip), `fast-xml-parser`
(XML), `sanitize-html`, `iconv-lite`. Никаких `epub2`/`cheerio`.

**EPUB**: `META-INF/container.xml` → путь к OPF → манифест (`id` → файл) → spine
(порядок чтения) → каждый документ spine становится главой; навигационные
документы пропускаются. Заголовок главы — из `<title>`/первого `h1..h3`, иначе пустой.

**FB2**: `<body><section>` рекурсивно → главы; поддержаны кодировка windows-1251
и прочие однобайтовые (через `iconv-lite`), `<base64>`-тело, `<poem>/<epigraph>/<cite>`
как абзацы.

**Санитайз**: в БД попадает только белый список тегов
(`p, h1–h4, em, i, strong, b, blockquote, br, hr, ul, ol, li`), атрибутов нет вообще
(никаких `src`, `href`, `on*`, `style`); `h5`/`h6` становятся абзацами; `<script>`,
`<style>`, `<title>`, `<head>` выбрасываются вместе с содержимым; остальные теги
снимаются с сохранением текста. Читалка вставляет результат через `v-html` — это
безопасно только благодаря санитайзу на сервере.

**Лимиты (защита от «книг-монстров»)**:

| Предел | Значение |
|---|---|
| Размер загружаемого файла | 25 МБ (`MAX_BOOK_BYTES`, проверяется multer'ом и сервисом) |
| Распакованный объём EPUB | 100 МБ суммарно и на файл |
| Число файлов в архиве | 2000 |
| Число глав | 1000 (EPUB и FB2) |
| HTML одной главы (EPUB) | 2 МБ (более крупный документ spine пропускается) |

Заголовок книги — из метаданных файла, фолбэк — имя загруженного файла без
расширения; автор может быть пустым.

## Хранение файлов

Исходный файл книги лежит на диске, в БД — метаданные, главы и прогресс.

- Папка: `BOOKS_DIR`, если задана; иначе `books/` рядом с файлом SQLite
  (`dirname(DB_SQLITE_PATH)/books`). В деплое это `/data/books` — тот же том
  `./volumes/data:/data`, что и SQLite, поэтому правок в compose не потребовалось.
- Имя файла: `<bookId>.<ext>` (никаких пользовательских имён).
- Порядок загрузки: сначала разбор (битый файл не оставляет мусора), затем записи
  БД, затем запись файла. Сбой на любом шаге → откат (главы, книга, файл).
- Мягкое удаление (`deletedAt`): из библиотеки книга исчезает, главы, прогресс и
  файл на диске остаются. Восстановления через API нет — только руками в БД.
- Бэкап: текст глав хранится в БД, поэтому `scripts/backup-sqlite.sh` достаточно
  для чтения; оригиналы файлов (`/data/books`) в бэкап не входят.
- Локально папка `apps/backend/data/books/` в git не попадает (`.gitignore`).

## Фронтенд

| Что | Где |
|---|---|
| Пункт рейла «Чтение» (`i-lucide-book-open`, второй после «Сегодня», `to: '/reading'`) | `app/utils/app-nav.ts` (`APP_SECTIONS`) |
| Активность раздела на вложенных путях (`/reading/:id`) | `sectionPathMatches()` там же; рейл и палитра команд берут её оттуда же |
| Библиотека `/reading` | `app/pages/reading/index.vue` (`middleware: ['auth', 'shell']`) |
| Читалка `/reading/:id` | `app/pages/reading/[id].vue` (те же middleware) |
| Витрина: пункт рейла, карточка книги, настройки, оглавление, текст главы | `app/pages/design.vue`, блок «Чтение» |
| Слово в контексте: поповер перевода, «В словарь», атрибуция словаря | там же, блок «Слово в контексте»; устройство — `docs/areas/lexemes.md` |
| Перевод абзаца/предложения (кнопка у абзаца, действие в поповере, слот перевода) | там же, блок «Чтение»; устройство — `docs/areas/llm.md` §«Перевод фрагмента» |

- Данные — `useAsyncData` с ключами `reading-library`, `reading-book-<id>`,
  `reading-chapter-<id>` (дефолтный кеш Nuxt: гидрация из payload, клиентский заход —
  свежий запрос). Свой `getCachedData: () => undefined` здесь ломает гидрацию —
  комментарии в страницах объясняют почему.
- Настройки типографики: `useReaderPrefs()` → cookie `reading-prefs`
  (шрифт 16–24 px, интерлиньяж 1.5/1.7/1.9, колонка 52/62/68 ch, засечки вкл/выкл;
  дефолт 18 px / 1.7 / 62 ch / без засечек). Cookie, а не localStorage — сервер
  рендерит страницу сразу с нужным кеглем, без «прыжка» текста.
- Оглавление: drawer на телефоне, `USelect` на десктопе; `Esc` закрывает панель.
- Прогресс: сохраняется с debounce ~2.5 с после прокрутки, при смене главы и при
  уходе со страницы; открытие книги стартует с сохранённой главы и смещения.
- Время на `/reading/:id` меряется `useActivityTime('reading')` (до первого `await`) —
  видимая вкладка, простой, `sendBeacon` на уходе; дочитанные главы пишет сервер.
- В библиотеке акцентная primary-кнопка одна — «Продолжить» у последней читаной
  книги (`DESIGN.md` §2); остальные карточки нейтральные.
