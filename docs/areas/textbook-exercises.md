# Учебниковые упражнения (D32, этап 10.2)

Упражнения из бумажного учебника (Мёрфи): владелец вставляет текст, модель разбирает
его в пункты с пропусками, упражнение сохраняется в библиотеку, ученик проходит его с
проверкой на сервере. Шаг **10.2a — бэкенд**; **10.2b — UI** (2026-12-24);
конструктор **10.3** — впереди. Модуль — `TextbookModule`
(`apps/backend/src/textbook/`).

Отличие от упражнений на чанках (`docs/areas/exercises.md`, D22): у учебникового
упражнения **свой текст и свои эталоны**, оно не собирается из словаря по рецепту.
Общий только модуль «План» (`exercises`), куда идёт вклад попыток.

## Ключевые файлы

| Файл | Роль |
|---|---|
| `textbook.controller.ts` | Ручки `/api/textbook-exercises/*` под `JwtAuthGuard` на контроллере |
| `textbook.service.ts` | `parse()`, `list()`, `view()`, `manage()`, `create()`, `update()`, `remove()`, `attempt()` |
| `textbook.contract.ts` | Типы (`TextbookItem`, `TextbookDraft`, `TextbookSummary`, `TextbookAttemptResult`), лимиты, нормализация ответа, строгая проверка `parseStrictBank`/`parseStrictItems`, мягкая `normalizeParsedDraft`, чтение `items_json`/`bank_json`/`answers_json`, `isTextbookBlankCorrect`, `normalizeTextbookAnswer` |
| `textbook.prompt.ts` | Промпт и Zod-схема разбора (`buildTextbookParseMessages`, `textbookParseSchema`), `TEXTBOOK_PARSE_TEMPERATURE` = 0.2, `TEXTBOOK_PARSE_MAX_TOKENS` = 4000 |
| `dto/textbook.dto.ts` | `ParseTextbookDto`, `CreateTextbookExerciseDto`, `UpdateTextbookExerciseDto`, `AttemptTextbookDto` |
| `entities/textbook-exercise.entity.ts` | Таблица `textbook_exercises` |
| `entities/textbook-attempt.entity.ts` | Таблица `textbook_attempts` |
| `migrations/1797600000000-AddTextbookExercises.ts` | Обе таблицы + индексы |

Колонки и индексы — `docs/areas/database-entities-exercises.md`; запись модуля —
`docs/areas/backend-modules.md`; эндпоинты — `docs/areas/backend-api-structure.md`.

## Контракт пункта и лимиты

```ts
interface TextbookItem {
  id: string;            // i1..iN, по порядку
  segments: string[];    // segments.length === answers.length + 1
  answers: string[];     // эталоны по пропускам
  alternatives?: string[][]; // допустимые варианты по пропускам, каждый ряд включает эталон
}
```

Лимиты (`textbook.contract.ts`): текст учебника `TEXTBOOK_TEXT_MAX` = 20 000; пунктов
`TEXTBOOK_ITEMS_MAX` = 60; пропусков в пункте `TEXTBOOK_BLANKS_PER_ITEM_MAX` = 6; банк
слов `TEXTBOOK_BANK_MAX` = 40 (`TEXTBOOK_BANK_WORD_MAX` = 80); эталон
`TEXTBOOK_ANSWER_MAX` = 200; часть текста `TEXTBOOK_SEGMENT_MAX` = 2000;
`title`/`source` ≤ 200, `instruction` ≤ 2000; список упражнений
`TEXTBOOK_LIST_LIMIT` = 100. `bank: null` (или пустой банк) ⇒ вид `typing`, непустой
банк ⇒ `bank`. Пункты всегда перенумеровываются в `i1..iN` — присланный `id` не
сохраняется.

## API (все под JWT)

| Method | Endpoint | Ответ / поведение |
|---|---|---|
| POST | `/api/textbook-exercises/parse` | **200** `{ title, source, instruction, bank, items }` — черновик от модели, **не сохраняется**; `400` на пустой/длинный (> 20 000) текст; ошибки шлюза `502`/`429`/`503` с русскими сообщениями |
| GET | `/api/textbook-exercises` | `{ items: [{ id, title, source, instruction, kind, itemsCount, blanksCount, attemptsCount, bestPercent, lastAttemptAt }] }` — свежие сверху, ≤ 100; статистика попыток одним SQL-агрегатом |
| POST | `/api/textbook-exercises` | **201** упражнение с эталонами/альтернативами; `bank: null` ⇒ `typing`; `400` с русскими сообщениями на невалидные поля |
| GET | `/api/textbook-exercises/:id` | `{ id, title, source, instruction, kind, bank, items: [{ id, segments }] }` — **без ответов**; `404` `textbook_not_found` |
| GET | `/api/textbook-exercises/:id/manage` | То же + `answers`/`alternatives` (для правки); `404` |
| PATCH | `/api/textbook-exercises/:id` | **200** с эталонами; частичная правка `title`/`source`/`instruction`/`bank`/`items` (присланные `items`/`bank` заменяются целиком); `400` с русскими сообщениями, `404` |
| DELETE | `/api/textbook-exercises/:id` | **200** `{ ok: true, id }`; физически удаляет и упражнение, и его попытки; `404` |
| POST | `/api/textbook-exercises/:id/attempt` | **201** `{ attemptId, correct, total, percent, items: [...] }`; идемпотентна по `attemptId`; `400` на неизвестный `itemId`; `404` |

Проверка попытки **только на сервере**: `GET /:id` не отдаёт эталоны, иначе упражнение
превращается в переписывание готового ответа. Эталоны приходят в разборе попытки.

## Разбор текста моделью (`POST /parse`)

- Модель — `settings.llm.brain`, `purpose: 'textbook_parse'`; при
  `llm_model_unavailable` — один повтор на `fallbackModel('brain', …)`. Промпт,
  пост-обработка и маркер для fake-llm — `docs/areas/llm.md`.
- Ответ модели **мягко** прижимается к контракту (`normalizeParsedDraft`): пунктов
  ≤ 60, пропусков в пункте ≤ 6, банк ≤ 40, строки обрезаются, `segments`
  выравниваются к `answers.length + 1`, пустые эталоны выбрасываются (соседние части
  текста склеиваются), `alternatives` чистятся от дублей и пустых, `id` → `i1..iN`.
  Если валидных пунктов не осталось — `502 llm_invalid_json` с русским текстом.
- Коды шлюза: `llm_budget_exceeded` → `429`, `llm_unavailable` /
  `llm_model_unavailable` / `llm_paid_model_forbidden` → `503`, `llm_invalid_json` →
  `502`; ответ — `{ code, message, details }` (детали ≤ 200).

## Попытка (`POST /:id/attempt`)

Тело: `{ attemptId (uuid), answers: [{ itemId, answers: string[] }] }`.
Ответ: `{ attemptId, correct, total, percent, items: [{ itemId, correct, answers:
[{ index, given, correct, expected }] }] }`; `percent` = `round(correct / total * 100)`,
0 при пустом наборе.

- **Идемпотентность** — по уникальному `attempt_id`: повтор возвращает записанный
  разбор из `answers_json` и не создаёт строку; гонка ловится уникальным индексом.
- **Нормализация** (`normalizeTextbookAnswer`): `trim`, нижний регистр, `ё → е`,
  схлопывание пробелов, типографские апострофы → `'`. Ответ верен при совпадении с
  эталоном или любым `alternatives` после нормализации; пустой ответ — неверный, а не
  `400`.
- **Структура**: проверяются все пункты упражнения по порядку; пропуск без ответа
  или с пустой строкой — неверный (`correct: false`, `given: ''`); `correct` пункта —
  верны все его пропуски. Неизвестный `itemId` → `400 textbook_item_not_found`;
  отсутствующие в теле пункты считаются неверными.
- В лог пишется только счёт (`верно=N/M (%)`), без текстов и ответов владельца (D27).

## «План»

Попытка учебникового упражнения — `TEXTBOOK_ATTEMPT_POINTS` = 2 балла в модуль
`exercises` (`planner/planner.intensity.ts`, SQL-агрегаты по `textbook_attempts` в
`planner/planner.service.ts`). Подробности и веса — `docs/areas/planner.md`.

## UI (шаг 10.2b)

Раздел «Упражнения» (`/exercises`, описание в `utils/app-nav.ts`: «Учебниковые
упражнения (Мёрфи): вставьте текст из учебника — приложение разберёт его на
пропуски и эталоны, а вы пройдёте упражнение и получите разбор»). Страницы —
`pages/exercises/*`, компоненты — `components/textbook/*`, контракт и тексты —
`utils/textbook.ts`. Все страницы под `middleware: ['auth', 'shell']`.

| Файл | Роль |
|---|---|
| `pages/exercises/index.vue` | Библиотека: `GET /api/textbook-exercises` (один `useAsyncData`), карточки, пустое состояние с CTA «Добавить упражнение», удаление с подтверждением в `UModal`, скелетон/ошибка + «Повторить», примечание о лимите 100 |
| `pages/exercises/new.vue` | Добавление: `textarea` ≤ 20 000 → «Разобрать» (`POST /parse`) → предпросмотр черновика (`TextbookDraftPreview`) → «Сохранить» (`POST /`) → `/exercises/:id`; ошибка модели — русский текст + «Повторить», текст в поле не теряется |
| `pages/exercises/[id].vue` | Прохождение: пропуски inline через `segments`, режим `typing` или `bank`, «Проверить» → один `POST /:id/attempt` с `attemptId`, разбор, «Ещё раз» (новый `attemptId`), «К списку»; ошибка сети — повтор с тем же `attemptId`; удаление с подтверждением |
| `components/textbook/TextbookCard.vue` | Строка-ссылка библиотеки: title/source, бейдж вида (`Вписать`/`Из списка слов`), «N пунктов · M пропусков», попытки/лучший %, кнопка удаления |
| `components/textbook/TextbookDraftPreview.vue` | Черновик: редактируемые title/source/instruction, банк слов, пункты с эталонами бледным и `alternatives` под пунктом, ошибка сохранения |
| `components/textbook/TextbookSentence.vue` / `TextbookGap.vue` | Пункт и пропуск: `typing` — `<input>` с aria «Пропуск N»; `bank` — слот-кнопка (пустой/target/заполненный, тап и drop); разбор — верно/неверно + эталон |
| `components/textbook/TextbookWordBank.vue` | Банк слов: чипы с `aria-pressed`, `used`-состояние, `dragstart` (HTML5 DnD, `text/plain` = индекс слова) |
| `components/textbook/TextbookSummary.vue` | Итог «Верно N из M · P%» и полоса процента — числа сервера |
| `utils/textbook.ts` | Типы ответов, лимиты, подписи вида/счётчиков, `textbookBlankNumbers`/`textbookRemainingLabel`/`textbookResultTitle`, русские тексты ошибок `textbookParseErrorText`/`textbookSaveErrorText`/`textbookAttemptErrorText` |

**Поток `/exercises/:id`.** `GET /:id` отдаёт пункты без эталонов; `TextbookSentence`
вставляет пропуск после каждой части `segments`, кроме последней. В `typing` —
`<input>` (`maxlength` 200, без автокапитализации, `aria-label` «Пропуск N»); в
`bank` — чипы банка: тап «слово → пропуск», на компьютере слово перетаскивается
в слот (HTML5 DnD без библиотек), возврат — тапом по заполненному слоту или
`Backspace`. «Проверить» активна только при заполненных всех пропусках (рядом —
сколько осталось). Ответ уходит **одним** `POST /:id/attempt` с `attemptId`;
ошибка сети показывает `UAlert` «Ответы не отправились» + «Отправить ещё раз» с
тем же `attemptId`, ответы не теряются. Разбор рисует только сервер: верно/неверно
+ эталон у каждого пропуска, итог «Верно N из M · P%». «Ещё раз» очищает ответы и
берёт **новый** `attemptId`; «К списку» ведёт в библиотеку. Удаление — в `UModal`
(попытки уходят вместе с упражнением — вклад в «План» тоже).

**Пустое состояние и ошибки.** Пустой список — карточка «Пока нет упражнений» +
«Добавить упражнение»; ошибка списка/прохождения — `UAlert` + «Повторить» (у
прохождения также «К списку»). На `/exercises/new` ошибка `POST /parse` — русский
текст с кодом отказа + «Повторить»; отказ `400` при сохранении — текстом сервера.

**Витрина `/design`.** Секция «Учебниковые упражнения»: строка с пропуском-инпутом,
банк слов и слоты в трёх состояниях (пустой, цель для тапа, заполненный словом),
разбор верно/неверно, итог — на демо-данных.

**Время активности.** `useActivityTime('exercises')` на `/exercises/:id` пока **НЕ
подключён**: минуты не считаются. Баллы в «План» идут только от попыток через
`textbook_attempts` (10.2a, `TEXTBOOK_ATTEMPT_POINTS` = 2).

## Тесты

`e2e/tests/textbook-exercises-ui.spec.ts` — UI-спека библиотеки и прохождения
(в работе, e2e-writer; контур и пометка — `docs/testing.md`).

`e2e/tests/textbook-exercises.spec.ts` (только API, 16 кейсов) и сценарий
`textbook_parse` в `e2e/tests/helpers/fake-llm.ts` (варианты ответа — `setTextbookReply()`):
`ok` / `no-bank` / `out-of-bounds` / `no-items` / `malformed`.

- **Закрытость**: все ручки `/api/textbook-exercises/*` без JWT — `401`, анонимный
  `parse` не зовёт модель.
- **`POST /parse`**: `400` на пустой/длинный текст (модель не зовётся); `200` с
  черновиком `{ title, source, instruction, bank, items }`; `bank: null` без банка;
  пост-обработка странного ответа модели; `502 llm_invalid_json` на JSON без
  валидных пунктов и на не-JSON; деградация `429/502/503` без модели; черновик
  **не сохраняется**.
- **CRUD**: `POST /` (201, эталоны в ответе, `kind` по банку), русские `400`, `GET /`
  со статистикой попыток (свежие сверху, ≤ 100), `GET /:id` **без**
  `answers`/`alternatives`, `GET /:id/manage` с ними, `PATCH` частично, `DELETE`
  (физически уносит попытки, после — `404` на все ручки).
- **Попытка**: нормализация (`trim`, регистр, `ё→е`, пробелы, `’→'`), `alternatives`,
  пустой/неполный ответ — неверный пропуск (не `400`), `expected` только в разборе,
  идемпотентность по `attemptId`, `400` на неизвестный `itemId` и битое тело.
- **«План»**: попытка — `+2` в модуль `exercises` за сегодня; удаление упражнения
  уносит вклад (попытки удалены).
