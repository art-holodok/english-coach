# Lexemes & Word Lookup (слово в контексте)

## Описание

Читалка, часть 2: тап/выделение слова в книге → перевод из **локального
офлайн-словаря StarDict en-ru** → «В словарь» → строка в `lexemes` с
контекстом-предложением. Задача — `tasks/todo/reader_word_lookup.md`; часть 1
(библиотека и чтение) — `docs/areas/books.md`.

- Бэкенд — модуль `apps/backend/src/lexemes/` (`LexemesModule`, все ручки под JWT).
- Фронтенд — словарь и поповер: `app/utils/stardict*.ts`, `lookup.ts`,
  `components/reading/WordPopover.vue`, страница `/reading/:id`.
- Колонки таблицы — `docs/areas/database-entities.md`; эндпоинты в общей карте —
  `docs/areas/backend-api-structure.md`; тесты — `docs/testing.md`.

Никаких словарных API: перевод **слова** считается в браузере из статики и никуда не
уходит. **Предложение и абзац** переводит наша модель через LLM-шлюз (D31):
провайдеру уходит только выбранный фрагмент по действию владельца (кэш — `translations`).

Раздел «Словарь» (`/dictionary`, задача `cards_intake_and_list`) — вторая дверь
в тот же словарь: список слов и чанков со счётчиками, поиском, фильтрами,
раскрытием строки, ручным добавлением, правкой перевода и удалением. Третья дверь —
«Лексика из занятия», четвёртая — «Слова из сочинения» (`/essays/:id`,
`docs/areas/essays.md`). Все пишут в одну `lexemes`, карточки создаются сами (D20).

## Ключевые файлы

| Файл | Роль |
|------|------|
| `scripts/fetch-dict.mjs` | `npm run dict:fetch`: качает запиненный zip, сверяет sha256, распаковывает в `apps/frontend/public/dict/en-ru/` |
| `apps/frontend/app/utils/stardict-core.ts` | Разбор формата StarDict (`.idx`/`.syn`), свой порядок сортировки, поиск |
| `apps/frontend/app/utils/stardict.ts` | Загрузка 4 файлов, `DecompressionStream`, модульный кэш, санитайз статьи, компактный перевод |
| `apps/frontend/app/utils/lookup.ts` | `normalizeWord`, `extractWordAt`, `sentenceAt`, `lemmaCandidates` (без DOM и сети) |
| `apps/frontend/app/utils/lexemes.ts` | Типы ответов `lexemes` + `lexemeKey()` |
| `apps/frontend/app/components/reading/TextBody.vue` | Рендер главы, эмитит `pick` на тап/выделение |
| `apps/frontend/app/components/reading/WordPopover.vue` | Содержимое поповера: слово, часть речи, перевод, «В словарь», «Перевести предложение»/«Скрыть», атрибуция |
| `apps/frontend/app/pages/reading/[id].vue` | `UPopover` на десктопе / `UDrawer` снизу на телефоне, тост, фокус |
| `apps/frontend/app/app.vue` | `<UApp>` — обёртка Nuxt UI для тостов (`useToast`) |
| `apps/frontend/public/sw.js` | Кэш `/dict/**` (офлайн после первого слова) |
| `apps/frontend/app/pages/dictionary/index.vue` | Экран «Словарь»: счётчики, поиск/фильтры в URL, строки с деталью, форма, удаление |
| `apps/frontend/app/components/dictionary/` | `StatusBadge`, `LexemeRow`, `LexemeDetail`, `LexemeForm`, `FormDialog` (UDrawer/UModal) |
| `apps/frontend/app/utils/dictionary.ts` | Подписи статусов и источников, пределы формы, пункты фильтров/сортировки |
| `apps/backend/src/lexemes/` | `controller`, `service`, `dto/`, `entities/lexeme.entity.ts`, `extraction.prompt.ts` (промпт и пределы извлечения) и `lexeme-candidates.service.ts` — **общее** извлечение лексики (`source: 'session' \| 'essay'`): промпт, модель, пост-обработка, отметки `exists`/`deleted`; ручки — в `chat/` и `essays/` |
| `apps/backend/src/migrations/1796290802339-AddLexemes.ts` | Таблица `lexemes` + уникальный ключ источника |
| `apps/backend/src/migrations/1796400000000-AddLexemeManualSource.ts` | `source_book_id` nullable + частичный уникальный индекс `LOWER(text)` для ручных слов |
| `docker/Dockerfile.frontend` | Вызывает `node scripts/fetch-dict.mjs` перед `nuxi build` |
| `e2e/tests/reader-word-lookup.spec.ts` | 3 кейса: API-CRUD, авторизация/валидация, UI «клик → перевод → в словарь» |
| `e2e/tests/helpers/dict-fixtures.ts` | Проверка наличия словаря и нужных слов в `.idx`/`.syn` |

## Артефакт словаря

Словарь — **артефакт, а не код**: в git его нет (`apps/frontend/public/dict/`
в `.gitignore`), он качается скриптом.

- Источник запинен в `scripts/fetch-dict.mjs`: koreader-dicts en-ru **v1.3.0**
  (`https://github.com/DanielGregorini/koreader-dicts/releases/download/v1.3.0/en-ru.zip`),
  sha256 `3769efb3…0211`, 6 157 346 байт. Другой архив не примется — смена
  словаря это осознанное решение (лицензия и формат статьи), а не «подтянулось обновление».
- Внутри StarDict 2.4.2: `en-ru.ifo`, `en-ru.idx` (1,1 МБ), `en-ru.dict.dz`
  (4,7 МБ gzip → ~20,4 МБ), `en-ru.syn` (2,5 МБ словоформ), `LICENSE`, `ATTRIBUTION`.
  58 922 статьи, 168 927 словоформ.
- Лицензия — **CC BY-SA 4.0** (Princeton WordNet 3.0 + English Wiktionary),
  поэтому рядом с файлами лежат `LICENSE`/`ATTRIBUTION`, а в поповере и на
  витрине есть видимая подпись `DICT_ATTRIBUTION`
  («Словарь: koreader-dicts en-ru (WordNet 3.0, Wiktionary) · CC BY-SA 4.0»).
- `npm run dict:fetch` идемпотентен: если все файлы уже на месте — выходит без
  работы, перекачать — `npm run dict:fetch -- --force`. Скачивание идёт `curl`
  (если есть в системе), иначе встроенным `fetch`; в Docker-образе `curl`
  доставляется в builder-стадии.
- `docker/Dockerfile.frontend` вызывает скрипт перед `nuxi build`, а
  `.dockerignore` исключает `apps/frontend/public/dict` — в образ попадает только
  проверенный по sha256 архив, а не локальная копия. Следствие: **сборка образа
  требует доступа к github.com** (см. `docs/tutor/70-runbook.md` §8).

## Клиент словаря

Перевод считается в браузере: сервер в нём не участвует вообще.

**`stardict-core.ts`** — чистый разбор без DOM и сети (проверяется на настоящих
файлах словаря):

- `.idx` — записи `headword\0` + offset(4, BE) + size(4, BE); `.syn` — `form\0` +
  номер headword'а в `.idx`.
- Файлы StarDict **не отсортированы по байтам**, поэтому свой порядок
  (lowercase, затем как есть) строится один раз и ищется по нему.
- Порядок поиска: точное совпадение → lowercase → словоформа из `.syn`
  (`wielded` → `wield`, `geese` → `goose`) → примитивная лемматизация
  (`-s`, `-es`, `-ed`, `-ing`, `-ies` → `-y`, `-ves` → `-f`/`-fe`, удвоенная
  согласная).
- Промах отдаёт «не найдено», а не пустую статью.

**`stardict.ts`** — сеть, распаковка, санитайз:

- Грузит 4 файла из `/dict/en-ru`, `.dict.dz` распаковывает через
  `DecompressionStream('gzip')` (нет API — `DictError('unsupported')`).
- Разобранный словарь (~21 МБ) живёт в **модульных** переменных, не в
  `ref`/`reactive`: Vue-прокси на буфере замедлил бы поиск.
- `ensureDictionaryLoaded()` / `resetDictionaryCache()` / `isDictionaryLoaded()`;
  ошибка сбрасывает кэш, чтобы работала кнопка «Повторить».
- `DictError` с кодом `network` / `format` / `unsupported` — по нему UI выбирает
  текст и действие.
- HTML статьи санитизируется через `DOMParser` до белого списка
  (`div, span, b, i, em, strong, br`), в `v-html` попадает только результат
  `sanitizeDictHtml()`. Внешним данным не доверяем (`DESIGN.md`).
- `compactDictTranslation()` — выжимка статьи до `TRANSLATION_MAX_CHARS` (300)
  символов: в `lexemes.translation` пишется текст, а не HTML.
- `DICT_ATTRIBUTION` / `DICT_LICENSE_URL` — подпись источника (ссылка текстом,
  без внешних запросов).

**`lookup.ts`** — чистая логика выделения:

- `normalizeWord()` — схлопывает пробелы, снимает кавычки/знаки по краям,
  сохраняет внутренние апострофы и дефисы.
- `extractWordAt()` — слово под курсором (апостроф и дефис считаются частью слова).
- `sentenceAt()` — предложение вокруг выделения: границы `.`, `!`, `?`, конец
  абзаца; не режет на сокращениях (`Mr.`, `e.g.`, `U.S.` — свой список);
  не длиннее `CONTEXT_MAX_CHARS` = 400 символов с обрезкой по границам слов.
- `lemmaCandidates()` — кандидаты-леммы для второго прохода поиска.

## Офлайн

`public/sw.js` держит словарь в **отдельном версионированном кэше**:
`DICT_VERSION = 'en-ru-v1'`, кэш `en-coach-dict-<DICT_VERSION>`; стратегия —
cache-first + тихое обновление в фоне. Сам словарь (~8 МБ файлов) в precache не
кладётся: он докачивается при первом открытии слова в читалке, после чего перевод
работает без сети. Смена версии словаря — новый `DICT_VERSION` (старый кэш
удаляется в `activate`); правка логики SW — поднятие `VERSION` (правило общее,
см. `docs/areas/frontend-structure.md`).

## UI

| Что | Где |
|---|---|
| Тап по слову / выделение фразы → `pick` (слово, предложение, offset, `rect`) | `components/reading/TextBody.vue` |
| Поповер на десктопе (`UPopover`, `reference` — прямоугольник выделения) | `pages/reading/[id].vue` |
| Шит снизу на телефоне (`UDrawer`) | там же |
| Тост «Добавлено в словарь» | `useToast()` + `<UApp>` в `app.vue` |
| Витрина «Слово в контексте» (все состояния) | `pages/design.vue`, только на клиенте (`generate`/санитайз требуют `DOMParser`) |

`WordPopover.vue` — презентационный: состояние и данные приходят пропсами,
действия уходят эмитами (один вид и в читалке, и на витрине). Состояния:
`loading` (грузится словарь), `found` (статья), `notfound`, `error` (+ «Повторить»).

- Headword, часть речи и русский перевод — из статьи словаря; перевод санитизирован.
- Своё слово ищется первым: если `text` уже есть в `lexemes`, показывается
  сохранённый перевод и статус «В словаре ✓», а полная статья свёрнута под кнопкой
  «Показать статью» (иначе один текст дублируется и шит вырастает на весь экран).
  Сохранённый перевод — три строки + «Показать полностью».
- Перевод слова — офлайн; «Перевести предложение» зовёт `POST /api/translate`,
  перевод показывается под оригиналом, кнопка — «Скрыть» (сеть нужна только за новым).
- Атрибуция словаря видна всегда (лицензия CC BY-SA 4.0).
- Статья — прокручиваемая область с `tabindex="0"` и `role="region"` (требование axe).
- Закрытие: повторный тап по тому же слову, `Esc`, тап вне поповера; фокус
  возвращается на прежний элемент. На телефоне фокус ставится вручную —
  `UDrawer` (vaul-vue) намеренно отменяет автофокус reka-ui.
- Отметка «В словаре» считается по загруженному списку слов, а читалка грузит
  **200 последних лексем** (`GET /api/lexemes?limit=200`, больше API не отдаёт).
  Более старое слово поповер покажет как новое; на карточки это не влияет —
  они идут по всей таблице `lexemes`.

## API

Все ручки под JWT (`JwtAuthGuard` на контроллере) — словарь личные данные.
Владелец один, поэтому словарь не привязан к `userId` (как и книги):
слово, добавленное на телефоне, видно на ноутбуке. Ошибки — `{ code, message }`.

| Method | Endpoint | Описание |
|--------|----------|----------|
| GET | `/api/lexemes` | `{ items, total, counts }`: без удалённых, поиск/фильтры/сортировка, `limit` 1..200 (дефолт 50), `offset` |
| POST | `/api/lexemes` | Добавить слово → **201** новая строка / **200** уже была (`existing: true`) |
| PATCH | `/api/lexemes/:id` | Правка `translation`/`context` → обновлённый элемент словаря |
| DELETE | `/api/lexemes/:id` | Мягкое удаление слова и его карточек → `{ ok: true }` |

**GET query**: `query` (подстрока по `text`/`translation`, регистронезависимо,
`%`/`_` экранируются через `ESCAPE '\'`), `status` = `new | learning | mature`,
`source` = `book | manual`, `sort` = `created` (дефолт) `| alpha | due`, `limit`,
`offset`. **Ответ**: `{ items, total, counts: { total, new, learning, mature } }`,
где `counts` — по всему словарю (заголовочные счётчики), `total` — под фильтры.

**POST request (из книги)**: `{ text, translation?, context, sourceBookId, sourceChapterIndex, sourceOffset }`
(`text` ≤ 255, `context` ≤ 1000, `translation` ≤ 4000). Порядок проверок — сначала
тело, потом книга: пустой `context` — 400 `invalid_lexeme` даже при несуществующем
`sourceBookId`, и только валидное тело с пропавшей книгой даёт 404 `book_not_found`
(`sourceBookId` проверяется на существование и неудалённость).
**POST request (вручную)**: `{ text, translation, context? }` — без `sourceBookId`;
`text` ≤ 120 (слово или чанк), `translation` обязателен и ≤ 400, `context` ≤ 400.
Пределы ручного ввода проверяет сервис (`invalid_lexeme`, 400): они зависят от
режима, а `class-validator` не умеет условные ограничения на одном поле.

**Элемент словаря**: `{ id, text, translation, context, source, sourceBookId,
bookId, bookTitle, sourceChapterIndex, sourceOffset, status, createdAt, progress,
recentReviews }`. `status` (`new | learning | mature`) и `progress`
(`wordTrState`, `trWordState`, `nextDueAt`, `maxIntervalDays`, `reviews`,
`lastReviewedAt`) считаются из карточек **одним** запросом (`LEFT JOIN cards` +
`GROUP BY`, `json_extract` по `srs_json`), поэтому список не делает N+1.
`recentReviews` — до 5 последних оценок (второй запрос по `IN (...)` на всю
страницу). `bookId`/`bookTitle` заполняются только для неудалённой книги —
по ним строится ссылка «Открыть в книге».

Статус слова: `new` — ни одной оценки; `learning` — оценки есть, но интервал
карточек короче 21 дня; `mature` — интервал дошёл до 21 дня (`MATURE_INTERVAL_DAYS`
в сервисе). В `lexemes.status` он не хранится.

Идемпотентность: книжное слово — `(sourceBookId, sourceChapterIndex, sourceOffset,
text)` уникальны в БД; ручное — `LOWER(text)` среди строк с `source_book_id IS NULL`
(частичный уникальный индекс; книжные и ручные слова не конфликтуют между собой).
Повтор не создаёт дубликат: 200 с существующей записью и `existing: true`.
Мягко удалённая строка с тем же ключом «оживляется» (`restore` + восстановление
карточек), иначе упёрлись бы в уникальный индекс. Гонка двух быстрых отправок
решается так: вторая ловит конфликт и отдаёт первую запись, а не ошибку. Повтор
ручного ввода **не перезаписывает** перевод: правка — через `PATCH`.

`PATCH` меняет только `translation` и `context` (присланный `text` — 400:
`text` это identity записи). FSRS-состояние не сбрасывается: лицо и оборот
карточек считаются из лексемы при каждой выдаче (`CardsService.buildQueueCards`),
поэтому новый перевод сразу виден в повторении, а карточки не пересоздаются.

Даты `nextDueAt`/`due` в SQL-сравнениях форматируются общим
`apps/backend/src/database/datetime.ts` (`toSqlDateTime`, с миллисекундами; см.
`docs/areas/database-structure.md`) — одно представление времени у словаря и
карточек.

### Коды ошибок

| Код | HTTP | Когда |
|---|---|---|
| `book_not_found` | 404 | книги-источника нет или она мягко удалена |
| `lexeme_not_found` | 404 | слова нет или оно уже мягко удалено |
| `invalid_lexeme` | 400 | не прошли пределы ручного ввода (длина слова/перевода/контекста, пустой перевод) |
| `nothing_to_update` | 400 | `PATCH` без `translation` и `context` |
| — | 400 | валидация DTO (пустой `text`, отрицательные числа, лимиты, `text` в `PATCH`); пустой `context` книжного слова — `invalid_lexeme` из сервиса, до проверки книги |

## Третий вход: лексика из занятия

Кнопка «Лексика из занятия» в шапке `/chat/:id` → `POST /api/sessions/:id/lexeme-candidates`
→ диалог предпросмотра → по одному `POST /api/lexemes`. Механика — в **общем**
`lexeme-candidates.service.ts` (туда же ходит сочинение, `source: 'essay'`).

- **Предпросмотр ничего не пишет.** Кандидаты (до 10, слова и чанки 2–4 слова) —
  `{ text, translation, context, exists, deleted }`; дальше — тот же путь, что у
  ручного слова (201/200 + `existing`, две карточки, `source = manual`).
- **`exists`/`deleted` — серверные отметки** и только по ручным словам
  (`source_book_id IS NULL`): именно по ним дедуплицирует `POST /api/lexemes`.
  Мягко удалённое — «было удалено, вернуть» (`restore`, как при ручном повторе).
- **`context` — реальное предложение источника** (диалога или сочинения), не пример
  модели: ищет сервер, иначе кандидат отбрасывается. Пределы — как у ручного ввода;
  пусто — не ошибка (`200` + `emptyReason`), отказ модели — `503`/`429`/`502`
  (`docs/areas/llm.md`).

## Данные

Таблица `lexemes` (колонки, индексы, миграция `1796290802339-AddLexemes.ts`) —
`docs/areas/database-entities.md`. Смысловые решения:

- `context` — **предложение**, в котором встретилось слово, а не абзац и не глава
  (книжное — находит читалка, `sentenceAt`; из занятия — сервер по тексту диалога):
  по нему строятся упражнения.
- `status` в таблице — историческая заглушка (`new`): FSRS-состояние живёт в
  `cards` (направление + `srs_json`/`due_at`/`state`), а статус слова
  (`new | learning | mature`) считается из карточек на чтении (D20: один словарь
  на приложение). Карточки создаются автоматически при появлении слова с переводом
  и добиваются бэкфиллом при старте — `docs/areas/cards.md`.
- `source_book_id` nullable: `NULL` — слово добавлено вручную из раздела «Словарь».
  Уникальность ручных слов держит частичный индекс по `LOWER(text)`.
- Удаление мягкое и составное: слово (`lexemes.deleted_at`) и его карточки
  (`cards.deleted_at` через `CardsService.removeForLexeme`) — очередь и счётчики
  карточек перестают видеть слово; история `reviews` остаётся. Восстановления из
  интерфейса нет. Бэкап ловит таблицу вместе с SQLite (отдельных файлов у словаря нет).

## Экран «Словарь» (`/dictionary`)

| Что | Где |
|---|---|
| Заголовок со счётчиками: всего / новые / в повторении / освоенные | `pages/dictionary/index.vue` |
| Поиск (debounce 250 мс), фильтры по статусу и источнику, сортировка | там же; состояние в query-параметрах URL (`q`, `status`, `source`, `sort`) |
| Строка слова: слово, перевод, контекст одной строкой, источник, статус, дата повторения | `components/dictionary/LexemeRow.vue` |
| Деталь: контекст целиком, источник + «Открыть в книге», 5 последних оценок, правка/удаление | `components/dictionary/LexemeDetail.vue` |
| Форма добавления/правки (`UDrawer` на телефоне, `UModal` на десктопе) | `LexemeForm.vue` + `FormDialog.vue` |
| Бейдж статуса (тот же на витрине) | `components/dictionary/StatusBadge.vue` |
| Витрина: строка, деталь, бейджи, форма в обеих темах | `pages/design.vue` |

Состояния экрана: пустой словарь (приглашение добавить слово или пойти читать),
пустой результат фильтра (сброс фильтров), ошибка загрузки (`UAlert` + «Повторить»),
скелетон первой загрузки. Клик по строке раскрывает деталь на месте — на 390 нет
горизонтального скролла. После добавления слово оказывается наверху списка
(фильтры сбрасываются), повтор (`existing: true`) не создаёт дубликат: открывается
существующая запись с подсветкой «Это слово уже есть в словаре».

Клавиатура: `Esc` закрывает диалог формы — это страничный шорткат
(`defineShortcuts` в `index.vue`), потому что в `layouts/app.vue` `escape`
безусловный и иначе закрыл бы мобильный рейл; фокус после открытия ставится внутрь
диалога (`tabindex="-1"` на теле `FormDialog`). Ошибки полей показываются только
после `blur`/попытки сохранить, а не сразу при пустой форме.

## Чего здесь нет (осознанно)

Перевод абзаца/предложения **не** идёт во внешние MT-сервисы и не работает офлайн
(своя модель через шлюз, D31). Остального тоже нет: озвучки, экспорта/импорта
CSV, тегов, колод, массовых операций, офлайн-кэша списка, внешних словарных API.
Карточки и FSRS — `docs/areas/cards.md`, задача — `tasks/todo/cards_intake_and_list.md`.
