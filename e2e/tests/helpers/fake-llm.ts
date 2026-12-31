import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Фейковый OpenAI-совместимый провайдер для e2e (`LLM_BASE_URL`).
 *
 * Зачем. Продуктивное повторение (`tasks/todo/02_cards_production_grading.md`)
 * проверяет **смысл** ответа: парафраз → `good`, мусор → `again`, неизвестная
 * оценка модели → `again`, найденные ошибки → журнал `error_events`. Живого
 * провайдера в тестах нет (`OPENROUTER_API_KEY` пуст, из РФ без VPN — 403), а
 * бесплатная модель не даёт детерминированного ответа. Поэтому провайдер
 * подменяется: сервер поднимается **в процессе самого Playwright-теста** и
 * отвечает на `POST {LLM_BASE_URL}/chat/completions` заранее известным JSON.
 *
 * Сценарий выбирается по маркеру в тексте ответа владельца. Маркеры — обычные
 * слова внутри ответа ученика (`zzq-paraphrase` и т.п.): промпт уходит в модель
 * целиком, текст ответа — его часть, поэтому маркер виден здесь и не требует
 * никаких хуков в бэкенде.
 *
 * Подключение стенда (backend читает `LLM_BASE_URL` только на старте, поэтому
 * его нужно перезапустить):
 *
 *   LLM_BASE_URL=http://127.0.0.1:4010/v1 OPENROUTER_API_KEY=sk-or-e2e-fake \
 *     npm run dev:backend:log
 *
 * `OPENROUTER_API_KEY` не проверяется (фейку он не нужен), но шлюз без него
 * отказывается звонить вообще (`llm_unavailable`) — поэтому он должен быть
 * непустым. `LLM_MODELS`/`settings.llm.brain` менять не нужно: наш сервер
 * принимает любую модель, лишь бы её id заканчивался на `:free`.
 *
 * Если backend не направлен сюда (очередь пуста, стенд с живым ключом или без
 * него), тесты семантики честно пропускаются — см. `FAKE_LLM_SETUP_HINT`.
 *
 * Сочинения (`tasks/todo/05_essays_full_cycle.md`, спека `e2e/tests/essays.spec.ts`)
 * ходят в **те же** три ручки модели, поэтому фейк отвечает и на них:
 *  - `POST /api/essays/topic` — готовая тема с подсказкой и объёмом (`essay-topic`);
 *  - `POST /api/essays/:id/lexeme-candidates` — слова и чанки из текста
 *    (`extraction`): слово-маркер `zzq-…` фейк находит прямо в промпте (текст
 *    сочинения уходит в модель целиком) и возвращает кандидатом, а выдуманное
 *    слово возвращает всегда — сервер обязан его отбросить, потому что контекст
 *    берётся только из реальных предложений текста;
 *  - дистилляция сочинения (`essay-distill`) — с общим отзывом `feedback`,
 *    который промпт просит **только** у сочинения (у чата и повторений — нет).
 *
 * Репетитор-планировщик (этап 8.2, спека `planner-plan.spec.ts`) ходит в ту же
 * ручку: промпт предложения плана узнаётся по роли («Ты — репетитор-планировщик»).
 * Чтобы проверить пост-обработку ответа (`normalizePlanProposal`) и деградацию,
 * `startFakeLlm` принимает `planReply`:
 *  - `ok` — числа уже в границах `PATCH /goal` (сумма микса 100);
 *  - `out-of-bounds` — нагрузка 900, доли в сумме 20, пустой rationale: сервер обязан
 *    привести всё к контракту (`0..500`, сумма 100, непустое «почему так»);
 *  - `malformed` — вообще не JSON: шлюз отдаёт `llm_invalid_json`, ручка — `502` с
 *    русским текстом (никаких `500`).
 *
 * Учебниковые упражнения (этап 10.2a, спека `textbook-exercises.spec.ts`) ходят
 * в ручку `POST /api/textbook-exercises/parse`. Промпт узнаётся по системной роли
 * «Ты — методист, разбери текст упражнения английской грамматики в JSON», а
 * вариант ответа переключается `setTextbookReply()` (как `setPlanReply`):
 *  - `ok` — валидный черновик с банком слов, тремя пунктами (пропуски,
 *    альтернативы, в т.ч. два пропуска в одном предложении);
 *  - `no-bank` — черновик без банка (`bank: null` ⇒ вид `typing`);
 *  - `out-of-bounds` — странный ответ модели (заголовок длиннее лимита, 45 слов в
 *    банке, пункт-мусор, пустой эталон, лишние части `segments`, 7 пропусков):
 *    `normalizeParsedDraft` обязан прижать его к контракту;
 *  - `no-items` — JSON без единого валидного пункта: пост-обработке нечего
 *    сохранить, ручка отвечает `502 llm_invalid_json` с русским текстом;
 *  - `malformed` — не JSON: шлюз отдаёт `llm_invalid_json`, ручка — `502`.
 */

/** Порт фейка по умолчанию: должен совпадать с `LLM_BASE_URL` стенда. */
export const FAKE_LLM_PORT = Number(process.env.E2E_FAKE_LLM_PORT || 4010);

/** Маркеры сценариев внутри ответа владельца (наш «переключатель» поведения модели). */
export const FAKE_MARKERS = {
  /** Верный по смыслу парафраз → `good`. */
  paraphrase: 'zzq-paraphrase',
  /** Мусор вместо определения → `again`, близость около нуля. */
  gibberish: 'zzq-gibberish',
  /** Модель вернула оценку не из контракта (`excellent`) → сервер обязан дать `again`. */
  unknownRating: 'zzq-badrating',
  /** Ответ с ошибкой + две «фантазии» модели (чужая тема, фраза не из ответа). */
  errors: 'zzq-errors',
  /**
   * Префикс слова-маркера в тексте владельца (спека сочинений).
   *
   * Текст сочинения уходит в промпт извлечения лексики целиком, поэтому фейк
   * находит этот токен в запросе и возвращает его кандидатом в словарь — слово
   * уникально в каждом прогоне, а контекст сервер ищет сам, в реальном
   * предложении текста (см. `extractionReply`).
   */
  lexemePrefix: 'zzq-',
} as const;

/**
 * Готовые ответы владельца под каждый сценарий.
 *
 * `errors` содержит фразу, которую вернёт фейк: пост-обработка вырезает
 * `excerpt` **из ответа владельца**, поэтому фраза должна быть в тексте дословно.
 */
export const FAKE_ANSWERS = {
  paraphrase: `${FAKE_MARKERS.paraphrase} It is a thing with pages that you read.`,
  gibberish: `${FAKE_MARKERS.gibberish} asdf qwer zxcv`,
  unknownRating: `${FAKE_MARKERS.unknownRating} It is a long story with a lot of pages.`,
  errors: `${FAKE_MARKERS.errors} I go to school yesterday and it means a place where pupils study.`,
} as const;

/** Что фейк «ответил» в конкретном вызове. */
export type FakeScenario =
  | 'paraphrase'
  | 'gibberish'
  | 'unknown-rating'
  | 'errors'
  | 'fallback'
  | 'distill'
  /** Дистилляция сочинения: кроме ошибок модель отдаёт общий отзыв (`feedback`). */
  | 'essay-distill'
  /** `POST /api/essays/topic`: тема, подсказка и объём задания. */
  | 'essay-topic'
  /** `POST /api/essays/:id/lexeme-candidates`: слова и чанки из текста. */
  | 'extraction'
  /** `POST /api/planner/plan/propose`: предложение плана в границах контракта. */
  | 'planner-plan'
  /** Та же ручка, но числа вне границ (`PATCH /goal`): проверка пост-обработки. */
  | 'planner-plan-out-of-bounds'
  /** Та же ручка, но модель вернула не JSON: деградация `llm_invalid_json`. */
  | 'planner-plan-malformed'
  /** `POST /api/textbook-exercises/parse`: валидный черновик с банком слов. */
  | 'textbook_parse'
  /** Тот же разбор, но без банка слов (`bank: null` — режим ввода). */
  | 'textbook_parse_no_bank'
  /** Странный ответ модели: проверка пост-обработки `normalizeParsedDraft`. */
  | 'textbook_parse_out_of_bounds'
  /** JSON без единого валидного пункта: пост-обработка → `502 llm_invalid_json`. */
  | 'textbook_parse_no_items'
  /** Модель вернула не JSON на разбор упражнения: деградация `502`. */
  | 'textbook_parse_malformed'
  /** `POST /api/scenario-exercises/propose`: черновик сценария (D32, 10.3). */
  | 'scenario_build'
  /** Тот же propose, но странный ответ: проверка пост-обработки. */
  | 'scenario_build_out_of_bounds'
  /** Тот же propose, но не JSON: деградация `502`. */
  | 'scenario_build_malformed'
  /** `POST /api/scenario-exercises/:id/attempt`: семантически близко (`close: true`). */
  | 'chunk_grade'
  /** Та же проверка чанка, но смысл не тот (`close: false`). */
  | 'chunk_grade_far'
  /** Та же проверка, но не JSON: деградация `unavailable`, не `500`. */
  | 'chunk_grade_malformed';

/** Один вызов модели: сценарий, время и текст запроса. */
export interface FakeLlmHit {
  scenario: FakeScenario;
  at: number;
  /**
   * Текст запроса к модели (системная + пользовательская части).
   *
   * Нужен там, где проверяется **содержимое промпта**, а не только ответ:
   * например, что предложение плана получает приоритеты навыков анкеты
   * (`planner-plan.spec.ts`). Ничего не логирует и наружу не уходит.
   */
  text: string;
}

/** Поднятый фейковый провайдер. */
export interface FakeLlm {
  /** База для `LLM_BASE_URL` — без хвостового слэша (`…/v1`). */
  baseUrl: string;
  /** Фактический порт (может отличаться от запрошенного, если тот занят). */
  port: number;
  /** Все вызовы по порядку. */
  hits: FakeLlmHit[];
  /**
   * Сколько было вызовов: конкретного сценария либо всех «продуктивных»
   * (`production`) — всего, кроме дистилляций (их тесты считают отдельно).
   */
  count(scenario?: FakeScenario | 'production'): number;
  /**
   * Переключить ответ на предложение плана **без перезапуска** сервера.
   *
   * Стенд ходит на один порт из `LLM_BASE_URL`, поэтому смена сценария — это
   * смена режима у того же фейка, а не новый `listen` (иначе шлюз может наткнуться
   * на закрытый сокет в своём пуле соединений).
   */
  setPlanReply(reply: FakePlanReply): void;
  /**
   * Переключить ответ на разбор учебникового упражнения без перезапуска сервера
   * (та же причина, что у `setPlanReply`: `LLM_BASE_URL` читается только на старте).
   */
  setTextbookReply(reply: FakeTextbookReply): void;
  /**
   * Переключить ответ на сборку сценария без перезапуска сервера (10.3).
   */
  setScenarioReply(reply: FakeScenarioReply): void;
  /**
   * Переключить ответ на семантическую проверку чанка без перезапуска сервера.
   */
  setChunkGradeReply(reply: FakeChunkGradeReply): void;
  close(): Promise<void>;
}

/** Подсказка, как направить стенд на фейк — попадает в сообщение пропуска. */
export const FAKE_LLM_SETUP_HINT =
  'backend не направлен на фейковый провайдер. Перезапустите его с ' +
  `LLM_BASE_URL=http://127.0.0.1:${FAKE_LLM_PORT}/v1 и непустым OPENROUTER_API_KEY ` +
  `(LLM_BASE_URL=http://127.0.0.1:${FAKE_LLM_PORT}/v1 OPENROUTER_API_KEY=sk-or-e2e-fake npm run dev:backend:log)`;

/** Ответ на разбор ошибок (дистилляция): ошибок нет — дублей в журнале не будет. */
const DISTILL_REPLY = JSON.stringify({ errors: [], level_signal: 'same', lexicon_notes: [] });

/**
 * Разбор **сочинения**: тот же пустой список ошибок (журнал не засоряется) плюс
 * общий отзыв — его промпт просит только у источника `essay`, и спека сочинений
 * проверяет, что он доезжает до `GET /api/essays/:id`.
 */
const ESSAY_DISTILL_REPLY = JSON.stringify({
  errors: [],
  level_signal: 'same',
  lexicon_notes: [],
  feedback: 'Текст связный, структура есть. Добавьте примеров и проверьте времена глаголов.',
});

/**
 * Ответ на `POST /api/essays/topic` — как у настоящей модели: тема по-английски,
 * подсказка по-русски и объём в границах 80–150 слов (иначе сервер его клампит).
 */
const ESSAY_TOPIC_REPLY = JSON.stringify({
  topic: 'A place I would like to live in',
  hint: 'Опишите место, приведите два аргумента и сделайте вывод. Следите за временами и артиклями.',
  target_words: 120,
});

/**
 * Ответ на `POST /api/planner/plan/propose` — как у настоящей модели: нагрузка,
 * доли пяти разделов (включая чтение) в сумме 100 и «почему так» по-русски.
 *
 * Пять долей — намеренно: модель отвечает по контракту этапа 9, и проверка
 * должна видеть, что доля чтения доезжает до `plan.proposed` целиком, а не
 * теряется по дороге (четырёхдольный ответ разбирает сценарий `out-of-bounds`).
 */
const PLAN_PROPOSAL_REPLY = JSON.stringify({
  dailyIntensity: 40,
  mix: { cards: 35, exercises: 25, essays: 15, chat: 15, reading: 10 },
  rationale:
    'За две недели вы занимались 9 дней из 14. Нагрузка 40 баллов и упор на разговор — посильный шаг к цели.',
});

/**
 * Тот же ответ, но с числами вне контракта: 900 баллов, доли в сумме 20,
 * пустое «почему так» и только четыре доли (без чтения). Сервер обязан привести
 * это к контракту `PATCH /goal` (0..500, сумма 100 по всем пяти долям, непустой
 * текст) — иначе черновик нельзя будет сохранить одним нажатием.
 */
const PLAN_PROPOSAL_OUT_OF_BOUNDS_REPLY = JSON.stringify({
  dailyIntensity: 900,
  mix: { cards: 10, exercises: 10, essays: 0, chat: 0 },
  rationale: '',
});

/** «Модель вернула не JSON»: шлюз должен ответить `llm_invalid_json`, ручка — `502`. */
const PLAN_PROPOSAL_MALFORMED_REPLY = 'Извините, я не могу собрать план в виде JSON — вот просто текст.';

/**
 * Ответ на `POST /api/textbook-exercises/parse` — валидный черновик с банком слов:
 * три пункта, как ответила бы настоящая модель по промпту `textbook.prompt.ts`.
 *
 * Пункт `i2` — с двумя пропусками (`segments.length === answers.length + 1 === 3`),
 * чтобы проверка видела несколько пропусков в одном предложении; у `i1` есть
 * допустимый вариант (`alternatives`), у `i3` — пропуск в начале предложения
 * (`segments[0] === ''`).
 */
const TEXTBOOK_PARSE_REPLY = JSON.stringify({
  title: 'Present simple: вставьте глагол',
  source: 'Murphy Unit 5',
  instruction: 'Вставьте глагол в правильной форме. Слова из рамки можно использовать один раз.',
  bank: ['go', 'goes', 'watch', 'watches'],
  items: [
    {
      id: 'i1',
      segments: ['I ', ' to school every day.'],
      answers: ['go'],
      alternatives: [['go', 'goes']],
    },
    {
      id: 'i2',
      segments: ['She ', ' to school by bus and ', ' her homework in the evening.'],
      answers: ['goes', 'does'],
      alternatives: [['goes'], ['does', 'do']],
    },
    {
      id: 'i3',
      segments: ['', ' my brother on Sundays.'],
      answers: ['watch'],
    },
  ],
});

/** Тот же разбор, но банка слов в тексте нет: `bank: null` ⇒ вид `typing`. */
const TEXTBOOK_PARSE_NO_BANK_REPLY = JSON.stringify({
  title: 'Past simple: раскройте скобки',
  source: 'Murphy Unit 11',
  instruction: 'Раскройте скобки, поставив глагол в past simple.',
  bank: null,
  items: [
    { id: 'i1', segments: ['We ', ' to the cinema last night.'], answers: ['went'] },
    {
      id: 'i2',
      segments: ['She ', ' her keys, so she ', ' to look for them.'],
      answers: ['lost', 'had'],
    },
  ],
});

/**
 * Странный, но осмысленный ответ модели — проверка мягкой пост-обработки
 * `normalizeParsedDraft` (`textbook.contract.ts`):
 *  - заголовок длиннее 200 символов — обрезается до 200;
 *  - `source` из пробелов и пустое `instruction` — становятся `null`;
 *  - в банке 45 слов — остаётся 40;
 *  - `'не пункт'` (не объект) и пункт с пустым `answers` — выбрасываются;
 *  - пустой эталон `'   '` — пропуск исчезает, соседние части текста склеиваются;
 *  - лишние части `segments` (4 при одном ответе) — уходят в хвост, а
 *    `alternatives` чистятся от дублей/пустых и начинаются с эталона;
 *  - 7 пропусков при пределе 6 — лишний отрезается, его текст уходит в хвост.
 *
 * После пост-обработки остаются ровно три пункта `i1..i3`.
 */
const TEXTBOOK_PARSE_OUT_OF_BOUNDS_REPLY = JSON.stringify({
  title: `Очень длинный заголовок ${'из учебника '.repeat(20)}`,
  source: '   ',
  instruction: '',
  bank: Array.from({ length: 45 }, (_, index) => `word${index + 1}`),
  items: [
    'не пункт',
    { id: 'x', segments: ['Просто текст.'], answers: [] },
    {
      id: 'x',
      segments: ['I ', ' to school and ', ' my homework.'],
      answers: ['go', '   '],
    },
    {
      id: 'x',
      segments: ['He ', ' a doctor ', ' at the hospital.', ' лишняя часть'],
      answers: ['is'],
      alternatives: [['is', ' is ', '', ' works as']],
    },
    {
      id: 'x',
      segments: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'],
      answers: ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7'],
    },
  ],
});

/**
 * JSON-ответ модели, в котором нет ни одного валидного пункта: пост-обработке
 * нечего сохранить, и ручка отвечает `502 llm_invalid_json` с русским текстом
 * (а не `500` и не пустым черновиком).
 */
const TEXTBOOK_PARSE_NO_ITEMS_REPLY = JSON.stringify({
  title: 'Пустой разбор',
  source: null,
  instruction: null,
  bank: null,
  items: ['не пункт', { id: 'x', segments: ['Без пропусков.'], answers: [] }],
});

/** «Модель вернула не JSON» на разбор упражнения: шлюз → `llm_invalid_json`, ручка → `502`. */
const TEXTBOOK_PARSE_MALFORMED_REPLY =
  'Извините, не могу разобрать это упражнение в JSON — вот просто текст с пропусками.';

/**
 * Ответ на `POST /api/scenario-exercises/propose` (D32, этап 10.3).
 *
 * Три этапа на общих предложениях: банк слов с подстановкой, чанки-кандидаты
 * (4 штуки, 3–8 по промпту) и их ввод по памяти. Чанки — точные подстроки
 * `text`, у каждого перевод (без него чанк не попадёт в словарь).
 */
const SCENARIO_BUILD_REPLY = JSON.stringify({
  title: 'Чанки: подстановка и ввод',
  description:
    'Сначала вставляем слова из банка, затем отмечаем незнакомые чанки и вводим их по памяти.',
  stages: [
    {
      type: 'bank_fill',
      instruction: 'Вставьте пропущенные слова из банка.',
      bank: ['look forward to', 'take part', 'relax', 'weekend'],
    },
    { type: 'chunk_pick', instruction: 'Отметьте чанки, которые знаете плохо.' },
    { type: 'chunk_gap', instruction: 'Впишите отмеченные чанки по памяти.' },
  ],
  items: [
    {
      id: 'i1',
      text: 'I look forward to the weekend because I can relax.',
      segments: ['I ', ' the weekend because I can relax.'],
      answers: ['look forward to'],
      chunks: [
        { text: 'look forward to', translation: 'с нетерпением ждать' },
        { text: 'the weekend', translation: 'выходные' },
      ],
    },
    {
      id: 'i2',
      text: 'She is going to take part in the concert.',
      segments: ['She is going to ', ' in the concert.'],
      answers: ['take part'],
      chunks: [
        { text: 'going to', translation: 'собираться что-то сделать' },
        { text: 'take part', translation: 'принимать участие' },
      ],
    },
  ],
});

/**
 * Странный ответ модели на сборку сценария — проверка мягкой пост-обработки:
 * заголовок и описание длиннее лимитов, 45 слов в банке, мусор среди пунктов,
 * чанк не из текста и дубль чанка. После `normalizeScenarioDraft` остаются
 * валидные пункты (id `i1..iN`), чанки — только реальные подстроки.
 */
const SCENARIO_BUILD_OUT_OF_BOUNDS_REPLY = JSON.stringify({
  title: `Очень длинный заголовок сценария ${'из методики '.repeat(20)}`,
  description: `Очень длинное описание ${'словами '.repeat(600)}`,
  stages: [
    { type: 'bank_fill', instruction: 'Вставьте слова', bank: Array.from({ length: 45 }, (_, i) => `word${i + 1}`) },
    { type: 'chunk_pick' },
    'не этап',
  ],
  items: [
    'не пункт',
    { id: 'bad', text: 'Без пропусков.', segments: ['Без пропусков.'], answers: [] },
    {
      id: 'x1',
      text: 'I look forward to the weekend.',
      segments: ['I ', ' the weekend.'],
      answers: ['look forward to'],
      chunks: [
        { text: 'look forward to', translation: 'ждать с нетерпением' },
        { text: 'не из текста', translation: 'мусор' },
        { text: 'look forward to', translation: 'дубль' },
        { text: 'the weekend', translation: '' },
      ],
    },
    {
      id: 'x2',
      text: 'We take part in the game.',
      segments: ['We ', ' in the game.'],
      answers: ['take part'],
      chunks: [{ text: 'take part', translation: 'участвовать' }],
    },
  ],
});

/** «Модель вернула не JSON» на сборку сценария: ручка → `502 llm_invalid_json`. */
const SCENARIO_BUILD_MALFORMED_REPLY =
  'Извините, не могу собрать сценарий в JSON — вот просто текст методики.';

/** Семантическая проверка чанка: близко по смыслу. */
const CHUNK_GRADE_OK_REPLY = JSON.stringify({
  close: true,
  feedback: 'Смысл передан верно: синоним подходит по значению в этом предложении.',
});

/** Семантическая проверка чанка: смысл другой. */
const CHUNK_GRADE_FAR_REPLY = JSON.stringify({
  close: false,
  feedback: 'Смысл другой: это не тот чанк — вспомните, как он звучал в предложении.',
});

/** Не JSON на семантическую проверку: шлюз → `llm_invalid_json`, ручка деградирует. */
const CHUNK_GRADE_MALFORMED_REPLY = 'Не могу оценить ответ — вот просто текст без JSON.';

/**
 * Ответ на извлечение лексики (общий промпт занятия и сочинения).
 *
 * Слово-маркер владельца (`zzq-…`) фейк вытаскивает из промпта: так кандидат
 * гарантированно **есть в тексте**, и сервер найдёт для него реальное
 * предложение-контекст. Рядом уходит чанк из 2–4 слов и выдуманное слово — его
 * пост-обработка обязана отбросить (придуманный контекст хуже, чем ничего).
 */
function extractionReply(text: string): string {
  const marker = text.match(/\bzzq-[a-z0-9]+(?:-[a-z0-9]+)*\b/i)?.[0] ?? '';

  return JSON.stringify({
    items: [
      ...(marker ? [{ text: marker, translation: 'маяк у моря (e2e)' }] : []),
      { text: 'look forward to', translation: 'с нетерпением ждать' },
      { text: 'zzq-invented-candidate', translation: 'выдуманное слово' },
    ],
  });
}

/** Сценарии с фиксированным ответом (всё, кроме дистилляций и ручек сочинения). */
type FixedScenario = 'paraphrase' | 'gibberish' | 'unknown-rating' | 'errors' | 'fallback';

/**
 * JSON-ответы фейка по сценарию.
 *
 * Форма — как у настоящей модели (`fsrs_rating`, `closeness`, `feedback`,
 * `errors[].topic`), включая «почти правильные» варианты: неизвестную оценку и
 * ошибки с чужой темой/выдуманной фразой. Именно их нормализует
 * `apps/backend/src/cards/production.prompt.ts`, и именно это проверяет спека.
 */
const SCENARIO_REPLIES: Record<FixedScenario, string> = {
  paraphrase: JSON.stringify({
    fsrs_rating: 'good',
    closeness: 0.85,
    feedback: 'Мысль верная: значение передано своими словами, ошибок нет.',
    errors: [],
  }),
  gibberish: JSON.stringify({
    fsrs_rating: 'again',
    closeness: 0.05,
    feedback: 'Ответ не про это слово — попробуйте сформулировать значение.',
    errors: [],
  }),
  'unknown-rating': JSON.stringify({
    // Не из контракта: сервер обязан превратить это в `again`, а не упасть и не «good».
    fsrs_rating: 'excellent',
    closeness: 0.7,
    feedback: 'Оценка пришла не по контракту — сервер нормализует её сам.',
    errors: [],
  }),
  errors: JSON.stringify({
    fsrs_rating: 'good',
    closeness: 0.8,
    feedback: 'Мысль верная, но время глагола перепутано.',
    errors: [
      {
        topic: 'tense_past_simple',
        excerpt: 'I go to school yesterday',
        correction: 'I went to school yesterday',
        confidence: 0.9,
      },
      // Тема вне справочника — пост-обработка обязана отбросить.
      {
        topic: 'not_a_real_topic',
        excerpt: 'and it means a place where pupils study',
        correction: 'этой ошибки не должно быть в журнале',
        confidence: 0.95,
      },
      // Фразы нет в ответе владельца — тоже отбросить (excerpt не выдумывается).
      {
        topic: 'articles',
        excerpt: 'this phrase is not in the owner answer',
        correction: 'x',
        confidence: 0.9,
      },
    ],
  }),
  fallback: JSON.stringify({
    fsrs_rating: 'again',
    closeness: 0.1,
    feedback: 'Ответ не распознан.',
    errors: [],
  }),
};

/** Тело запроса к модели в объёме, который нужен фейку. */
interface ChatRequestBody {
  model?: unknown;
  messages?: Array<{ content?: unknown }>;
}

/** Режим ответа фейка на `POST /api/planner/plan/propose`. */
export type FakePlanReply = 'ok' | 'out-of-bounds' | 'malformed';

/** Режим ответа фейка на `POST /api/textbook-exercises/parse`. */
export type FakeTextbookReply = 'ok' | 'no-bank' | 'out-of-bounds' | 'no-items' | 'malformed';

/** Режим ответа фейка на `POST /api/scenario-exercises/propose`. */
export type FakeScenarioReply = 'ok' | 'out-of-bounds' | 'malformed';

/** Режим ответа фейка на семантическую проверку чанка (`chunk_grade`). */
export type FakeChunkGradeReply = 'ok' | 'far' | 'malformed';

/** Настройки фейка: по умолчанию все сценарии — «как у настоящей модели». */
export interface FakeLlmOptions {
  /** Что отвечать на предложение плана (`startFakeLlm` слушает порт стенда). */
  planReply?: FakePlanReply;
  /** Что отвечать на разбор учебникового упражнения. */
  textbookReply?: FakeTextbookReply;
  /** Что отвечать на сборку сценария (10.3). */
  scenarioReply?: FakeScenarioReply;
  /** Что отвечать на семантическую проверку чанка (10.3). */
  chunkGradeReply?: FakeChunkGradeReply;
}

/** Сценарий и тело ответа по тексту запроса к модели. */
function replyFor(
  text: string,
  planReply: FakePlanReply = 'ok',
  textbookReply: FakeTextbookReply = 'ok',
  scenarioReply: FakeScenarioReply = 'ok',
  chunkGradeReply: FakeChunkGradeReply = 'ok',
): { scenario: FakeScenario; content: string } {
  // Конструктор сценария (этап 10.3): роль методиста в системном промпте
  // (`scenario.prompt.ts`). Порядок проверок не важен — маркеры уникальны.
  if (text.includes('собери сценарий упражнения по описанию владельца в JSON')) {
    if (scenarioReply === 'malformed') {
      return { scenario: 'scenario_build_malformed', content: SCENARIO_BUILD_MALFORMED_REPLY };
    }
    if (scenarioReply === 'out-of-bounds') {
      return {
        scenario: 'scenario_build_out_of_bounds',
        content: SCENARIO_BUILD_OUT_OF_BOUNDS_REPLY,
      };
    }
    return { scenario: 'scenario_build', content: SCENARIO_BUILD_REPLY };
  }
  // Семантическая проверка чанка (`chunk_grade`): роль репетитора-оценщика.
  if (text.includes('Оцени, близок ли ответ ученика к эталонному чанку по смыслу')) {
    if (chunkGradeReply === 'malformed') {
      return { scenario: 'chunk_grade_malformed', content: CHUNK_GRADE_MALFORMED_REPLY };
    }
    if (chunkGradeReply === 'far') {
      return { scenario: 'chunk_grade_far', content: CHUNK_GRADE_FAR_REPLY };
    }
    return { scenario: 'chunk_grade', content: CHUNK_GRADE_OK_REPLY };
  }
  // Учебниковые упражнения (этап 10.2a, `textbook.prompt.ts`): роль методиста в
  // системной части промпта. Вариант ответа — тем же переключателем, что у
  // планировщика (`setTextbookReply`).
  if (text.includes('разбери текст упражнения английской грамматики в JSON')) {
    if (textbookReply === 'malformed') {
      return { scenario: 'textbook_parse_malformed', content: TEXTBOOK_PARSE_MALFORMED_REPLY };
    }
    if (textbookReply === 'no-items') {
      return { scenario: 'textbook_parse_no_items', content: TEXTBOOK_PARSE_NO_ITEMS_REPLY };
    }
    if (textbookReply === 'out-of-bounds') {
      return {
        scenario: 'textbook_parse_out_of_bounds',
        content: TEXTBOOK_PARSE_OUT_OF_BOUNDS_REPLY,
      };
    }
    if (textbookReply === 'no-bank') {
      return { scenario: 'textbook_parse_no_bank', content: TEXTBOOK_PARSE_NO_BANK_REPLY };
    }
    return { scenario: 'textbook_parse', content: TEXTBOOK_PARSE_REPLY };
  }
  // Репетитор-планировщик (этап 8.2, `planner.plan.ts`): роль в системной части.
  if (text.includes('Ты — репетитор-планировщик')) {
    if (planReply === 'malformed') {
      return { scenario: 'planner-plan-malformed', content: PLAN_PROPOSAL_MALFORMED_REPLY };
    }
    if (planReply === 'out-of-bounds') {
      return {
        scenario: 'planner-plan-out-of-bounds',
        content: PLAN_PROPOSAL_OUT_OF_BOUNDS_REPLY,
      };
    }
    return { scenario: 'planner-plan', content: PLAN_PROPOSAL_REPLY };
  }
  // Дистилляция просит `level_signal`/`lexicon_notes`, продукция — `fsrs_rating`.
  if (text.includes('level_signal')) {
    // Строка формы `"feedback": "1–2 предложения…"` появляется в промпте только
    // у сочинения (`options.feedback`), поэтому `count('distill')` продолжает
    // считать разбор реплик и оценок, а не сочинений.
    if (text.includes('"feedback": "1–2 предложения')) {
      return { scenario: 'essay-distill', content: ESSAY_DISTILL_REPLY };
    }
    return { scenario: 'distill', content: DISTILL_REPLY };
  }
  // Тема сочинения (`apps/backend/src/essays/prompts/topic.prompt.ts`).
  if (text.includes('Придумай одно задание на письмо')) {
    return { scenario: 'essay-topic', content: ESSAY_TOPIC_REPLY };
  }
  // Извлечение лексики (общий промпт занятия и сочинения).
  if (text.includes('Выбери слова и короткие выражения')) {
    return { scenario: 'extraction', content: extractionReply(text) };
  }
  if (text.includes(FAKE_MARKERS.errors)) {
    return { scenario: 'errors', content: SCENARIO_REPLIES.errors };
  }
  if (text.includes(FAKE_MARKERS.paraphrase)) {
    return { scenario: 'paraphrase', content: SCENARIO_REPLIES.paraphrase };
  }
  if (text.includes(FAKE_MARKERS.gibberish)) {
    return { scenario: 'gibberish', content: SCENARIO_REPLIES.gibberish };
  }
  if (text.includes(FAKE_MARKERS.unknownRating)) {
    return { scenario: 'unknown-rating', content: SCENARIO_REPLIES['unknown-rating'] };
  }
  return { scenario: 'fallback', content: SCENARIO_REPLIES.fallback };
}

/** Один `listen` с известным портом; ошибка (`EADDRINUSE`) — наружу. */
function tryListen(server: http.Server, port: number): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve((server.address() as AddressInfo).port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port);
  });
}

/**
 * Поднимает фейк. Порт занят (прошлый прогон не закрыл сокет) — берём свободный:
 * тест увидит, что backend ходит не к нам, и пропустит модельные сценарии, а не
 * упадёт «на пустом месте».
 */
export async function startFakeLlm(
  port = FAKE_LLM_PORT,
  options: FakeLlmOptions = {},
): Promise<FakeLlm> {
  const hits: FakeLlmHit[] = [];
  let planReply: FakePlanReply = options.planReply ?? 'ok';
  let textbookReply: FakeTextbookReply = options.textbookReply ?? 'ok';
  let scenarioReply: FakeScenarioReply = options.scenarioReply ?? 'ok';
  let chunkGradeReply: FakeChunkGradeReply = options.chunkGradeReply ?? 'ok';

  const server = http.createServer((req, res) => {
    // Список моделей шлюзу не нужен, но пусть отвечает по-человечески.
    if (req.method === 'GET' && String(req.url ?? '').includes('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [] }));
      return;
    }

    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      let payload: ChatRequestBody | null = null;
      try {
        payload = JSON.parse(raw) as ChatRequestBody;
      } catch {
        payload = null;
      }

      const text = (Array.isArray(payload?.messages) ? payload.messages : [])
        .map((message) => String(message?.content ?? ''))
        .join('\n');
      const { scenario, content } = replyFor(text, planReply, textbookReply, scenarioReply, chunkGradeReply);
      hits.push({ scenario, at: Date.now(), text });

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: `chatcmpl-e2e-${hits.length}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: String(payload?.model ?? 'e2e-fake:free'),
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 64, completion_tokens: 32, total_tokens: 96 },
        }),
      );
    });
  });

  let actualPort: number;
  try {
    actualPort = await tryListen(server, port);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    actualPort = await tryListen(server, 0);
  }

  return {
    baseUrl: `http://127.0.0.1:${actualPort}/v1`,
    port: actualPort,
    hits,
    count(scenario?: FakeScenario | 'production'): number {
      if (!scenario) return hits.length;
      if (scenario === 'production') {
        return hits.filter(
          (hit) =>
            hit.scenario !== 'distill' && hit.scenario !== 'essay-distill',
        ).length;
      }
      return hits.filter((hit) => hit.scenario === scenario).length;
    },
    setPlanReply(reply: FakePlanReply): void {
      planReply = reply;
    },
    setTextbookReply(reply: FakeTextbookReply): void {
      textbookReply = reply;
    },
    setScenarioReply(reply: FakeScenarioReply): void {
      scenarioReply = reply;
    },
    setChunkGradeReply(reply: FakeChunkGradeReply): void {
      chunkGradeReply = reply;
    },
    async close(): Promise<void> {
      // Keep-alive соединения backend не должны держать сервер открытым.
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
