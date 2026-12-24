# Учебниковые упражнения (D32, этап 10.2)

Упражнения из бумажного учебника (Мёрфи): владелец вставляет текст, модель разбирает
его в пункты с пропусками, упражнение сохраняется в библиотеку, ученик проходит его с
проверкой на сервере. Шаг **10.2a — бэкенд** (этот модуль);
UI-шаг **10.2b** и конструктор **10.3** — впереди. Модуль — `TextbookModule`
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

## Тесты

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
