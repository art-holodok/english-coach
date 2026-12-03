# Lexemes & Word Lookup (слово в контексте)

## Описание

Читалка, часть 2: тап/выделение слова в книге → перевод из **локального
офлайн-словаря StarDict en-ru** → «В словарь» → строка в `lexemes` с
контекстом-предложением. Задача — `tasks/todo/reader_word_lookup.md`; часть 1
(библиотека и чтение) — `docs/areas/books.md`.

- Бэкенд — модуль `apps/backend/src/lexemes/` (`LexemesModule`, все ручки под JWT).
- Фронтенд — словарь и поповер: `app/utils/stardict*.ts`, `lookup.ts`,
  `components/reading/WordPopover.vue`, страница `/reading/:id`.
- Колонки таблицы — `docs/areas/database-structure.md`; эндпоинты в общей карте —
  `docs/areas/backend-api-structure.md`; тесты — `docs/testing.md`.

Никаких словарных API: перевод считается в браузере из статики, текст книги
никуда не уходит. Перевода абзаца (LLM) в v1 нет — кнопка есть, но неактивна.
Экран словаря — соседняя задача (`cards_intake_and_list.md`); карточки по словам
уже создаются автоматически — `docs/areas/cards.md`.

## Ключевые файлы

| Файл | Роль |
|------|------|
| `scripts/fetch-dict.mjs` | `npm run dict:fetch`: качает запиненный zip, сверяет sha256, распаковывает в `apps/frontend/public/dict/en-ru/` |
| `apps/frontend/app/utils/stardict-core.ts` | Разбор формата StarDict (`.idx`/`.syn`), свой порядок сортировки, поиск |
| `apps/frontend/app/utils/stardict.ts` | Загрузка 4 файлов, `DecompressionStream`, модульный кэш, санитайз статьи, компактный перевод |
| `apps/frontend/app/utils/lookup.ts` | `normalizeWord`, `extractWordAt`, `sentenceAt`, `lemmaCandidates` (без DOM и сети) |
| `apps/frontend/app/utils/lexemes.ts` | Типы ответов `lexemes` + `lexemeKey()` |
| `apps/frontend/app/components/reading/TextBody.vue` | Рендер главы, эмитит `pick` на тап/выделение |
| `apps/frontend/app/components/reading/WordPopover.vue` | Содержимое поповера: слово, часть речи, перевод, «В словарь», атрибуция |
| `apps/frontend/app/pages/reading/[id].vue` | `UPopover` на десктопе / `UDrawer` снизу на телефоне, тост, фокус |
| `apps/frontend/app/app.vue` | `<UApp>` — обёртка Nuxt UI для тостов (`useToast`) |
| `apps/frontend/public/sw.js` | Кэш `/dict/**` (офлайн после первого слова) |
| `apps/backend/src/lexemes/` | `controller`, `service`, `dto/`, `entities/lexeme.entity.ts` |
| `apps/backend/src/migrations/1796290802339-AddLexemes.ts` | Таблица `lexemes` + уникальный ключ источника |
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
- Перевода абзаца нет: кнопка «Перевести абзац» неактивна (`aria-disabled`) с
  пояснением «появится вместе с репетитором (LLM)», сетевого вызова за ней нет.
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
| POST | `/api/lexemes` | Добавить слово → **201** новая строка / **200** уже была |
| GET | `/api/lexemes` | `{ items, total }`: без удалённых, свежие сверху, `limit` 1..200 (дефолт 50), `offset` |
| DELETE | `/api/lexemes/:id` | Мягкое удаление → `{ ok: true }` |

**POST request**: `{ text, translation?, context, sourceBookId, sourceChapterIndex, sourceOffset }`
(`text` ≤ 255, `context` ≤ 1000, `translation` ≤ 4000; `sourceBookId` проверяется
на существование и неудалённость). **Ответ** — элемент словаря
`{ id, text, translation, context, sourceBookId, sourceChapterIndex, sourceOffset, status, createdAt }`.

Идемпотентность: `(sourceBookId, sourceChapterIndex, sourceOffset, text)` уникальны
в БД, поэтому повторный тап по тому же слову в том же месте не создаёт дубликат
(200 с существующей записью; если `translation` пришёл и отличается — обновляем
его вместе с `context`). Мягко удалённая строка с тем же ключом «оживляется»
(`restore`), иначе упёрлись бы в уникальный индекс. Гонка двух быстрых тапов
решается так: второй ловит конфликт и отдаёт первую запись, а не ошибку.

### Коды ошибок

| Код | HTTP | Когда |
|---|---|---|
| `book_not_found` | 404 | книги-источника нет или она мягко удалена |
| `lexeme_not_found` | 404 | слова нет или оно уже мягко удалено |
| — | 400 | валидация DTO (пустой `text`/`context`, отрицательные числа, лимиты) |

## Данные

Таблица `lexemes` (колонки, индексы, миграция `1796290802339-AddLexemes.ts`) —
`docs/areas/database-structure.md`. Смысловые решения:

- `context` — **предложение**, в котором встретилось слово (его считает читалка,
  см. `sentenceAt`), а не абзац и не глава: по нему потом строятся упражнения.
- `status` пока всегда `new` — FSRS-состояние живёт в `cards` (направление +
  `srs_json`/`due_at`/`state`), схема `lexemes` от этого не зависит (D20: один
  словарь на приложение). Карточки создаются автоматически при появлении слова
  с переводом и добиваются бэкфиллом при старте — `docs/areas/cards.md`.
- Удаление мягкое — история и статистика по словам остаются связными; бэкап
  ловит таблицу вместе с SQLite (отдельных файлов у словаря нет).

## Чего здесь нет (осознанно)

Перевод абзаца и любые LLM-вызовы (этап 2+, D27), экран списка слов и ручной
ввод (соседняя задача `cards_intake_and_list.md`), озвучка, экспорт, внешние
словарные API. Карточки и FSRS сделаны отдельно (`docs/areas/cards.md`).
См. `tasks/todo/reader_word_lookup.md`.
