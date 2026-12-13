import { test, expect } from '@playwright/test';
import axios from 'axios';
import { buildEpubBook } from './helpers/book-fixtures';
import { FAKE_ANSWERS, FAKE_LLM_SETUP_HINT, startFakeLlm, type FakeLlm } from './helpers/fake-llm';

// Продуктивное повторение, часть 1 — только бэкенд
// (`tasks/todo/02_cards_production_grading.md`, решение D26).
//
// Задача добавила три вещи, и все три проверяются здесь:
//   1. `POST /api/reviews/production` — модель оценивает ответ «дай определение
//      слова своими словами» **по смыслу** и возвращает
//      `{ suggestedRating, closeness, feedback, errors[{topicCode, excerpt,
//      correction, confidence}] }`, ничего не записывая в FSRS (решение за
//      владельцем);
//   2. право переоценки — `POST /api/reviews` с `mode='production'` пишет
//      **итоговую** оценку владельца и отдельно `llm_rating` (что предложила
//      модель), а FSRS применяется один раз; ошибки продукции сразу уходят в
//      журнал (`error_events.source='review'`);
//   3. дневной лимит `settings.cards.productionPerDay` (0..50, 0 = выключено):
//      `GET /api/cards/queue` отдаёт `productionPerDay`/`productionRemaining`, при
//      исчерпании **обе** ручки отвечают `429 production_limit`.
//
// Стиль — чистый API (axios к backend): UI продукции ещё нет
// (`cards_production_review_ui`), обе ручки и очередь отдают JSON, браузер не
// нужен. Поэтому спека работает и при `E2E_USE_BROWSER=false`.
//
// ПРОВАЙДЕР МОДЕЛИ. Детерминированных ответов от живой бесплатной модели не
// дождаться, а на локальном стенде ключа нет вовсе (`503 llm_unavailable`).
// Поэтому спека сама поднимает фейковый OpenAI-совместимый провайдер
// (`helpers/fake-llm.ts`) и проверяет семантику, только если backend направлен на
// него (`LLM_BASE_URL`). Как подключить стенд — в шапке `helpers/fake-llm.ts`:
//
//   LLM_BASE_URL=http://127.0.0.1:4010/v1 OPENROUTER_API_KEY=sk-or-e2e-fake \
//     npm run dev:backend:log
//
// Если backend ходит не к фейку, сценарии «парафраз → good», «мусор → again»,
// «неизвестная оценка → again» и «ошибки в журнале» честно **пропускаются**
// (`test.skip` с подсказкой), а не «зеленеют впустую». Всё, что от модели не
// зависит (401/400/404, «ручка не пишет в FSRS», лимит, переоценка с
// `llm_rating`, узнавание, форма ответа при живом ключе), проверяется всегда.
//
// Что СОЗНАТЕЛЬНО не покрыто (и почему):
//   * «битое значение `productionPerDay` читается как дефолт» — это ветка чтения
//     в `SettingsService`, а через API битое значение не записать: DTO отвечает
//     400 (проверяются границы 0..50). Уровень — unit;
//   * «дубль уже записанной оценки отвечает 200 даже при исчерпанном лимите» —
//     гонка с окном идемпотентности (5 с), детерминированно не воспроизводится
//     без прямого доступа к `reviews`;
//   * живой провайдер и качество реальной модели — ручная приёмка из задачи.
//
// Данные. Приложение однопользовательское, в dev-БД лежат настоящие карточки,
// настройки и журнал ошибок владельца, поэтому:
//   * книга, слова и карточки — свои (`RUN_ID` в тексте), убираются в `afterAll`;
//   * `settings.cards.*` возвращаются к исходным значениям; `newPerDay` на время
//     теста поднимается до максимума (наши слова — самые свежие, при дефолтном
//     лимите их карточки не попали бы в окно новых), `productionPerDay` — тоже
//     до максимума (иначе `429` прилетал бы на любую запись продукции, если
//     владелец уже израсходовал свой лимит);
//   * созданные `reviews` (и одно событие журнала с `source='review'`) не
//     удаляются: API удаления оценок нет (D23, оценки не редактируются). Это
//     осознанная цена проверки «ошибки продукции видны в `/api/progress/errors`»;
//     за прогон создаётся не больше четырёх продуктивных оценок.
//
// axios идёт с `proxy: false`: в шелле агента заданы http(s)_proxy, и запрос к
// localhost через них получает 503 от прокси-гейтвея.

const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

/** Уникальный хвост прогона: наши слова и книга не пересекаются с данными владельца. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;

const BOOK_TITLE = `E2E Production ${RUN_ID}`;
const wordFor = (kind: string) => `e2e-production-${kind}-${RUN_ID}`;
const translationFor = (kind: string) => `продукция ${kind} ${RUN_ID}`;
const CONTEXT = 'The production spec keeps this sentence for the word context.';

/** Слова теста: по паре карточек на каждое (направления `word_tr` / `tr_word`). */
const KINDS = ['a', 'b', 'c', 'd'] as const;

/** Пределы из бэкенда — держим здесь, чтобы тест ловил их изменение. */
const MAX_NEW_PER_DAY = 200;
const MAX_PRODUCTION_PER_DAY = 50;
const REVIEW_ANSWER_MAX = 2_000;
const FEEDBACK_MAX = 300;
const CORRECTION_MAX = 200;
const ERRORS_MAX = 3;

/** Коды шлюза, которыми ручка отвечает при недоступной модели (503/502). */
const LLM_ERROR_CODES = [
  'llm_unavailable',
  'llm_model_unavailable',
  'llm_budget_exceeded',
  'llm_paid_model_forbidden',
  'llm_invalid_json',
  'llm_aborted',
] as const;

/** Русский текст деградации из `productionLlmError` (`cards.service.ts`). */
const UNAVAILABLE_TEXT = 'Репетитор сейчас недоступен — повторите позже';
const INVALID_JSON_TEXT = 'Модель ответила непонятно — попробуйте ещё раз';

/** Оценки FSRS. */
type ReviewRating = 'again' | 'hard' | 'good' | 'easy';
const REVIEW_RATINGS: ReviewRating[] = ['again', 'hard', 'good', 'easy'];

const at = (iso: string | null | undefined) => Date.parse(String(iso));

/* ───────────────────────── типы ответов API ───────────────────────── */

/** Интервал для кнопки оценки (считает сервер, `srs.ts`). */
interface CardOption {
  rating: ReviewRating;
  dueAt: string;
  label: string;
  scheduledDays: number;
}

/** Карточка в очереди повторения. */
interface QueueCard {
  id: number;
  direction: 'word_tr' | 'tr_word';
  state: string;
  lexeme: { text: string; translation: string; context: string };
  choices: string[] | null;
  options: CardOption[];
}

/** Счётчики дня (общие для очереди и ответа на карточку). */
interface DayCounters {
  due: number;
  newTotal: number;
  newRemaining: number;
  done: number;
  newPerDay: number;
  /** Дневной лимит продуктивных карточек (`0` — выключено). */
  productionPerDay: number;
  /** Сколько продуктивных карточек ещё можно оценить сегодня. */
  productionRemaining: number;
}

/** Ответ `GET /api/cards/queue`. */
interface CardsQueue extends DayCounters {
  nextDueAt: string | null;
  cards: QueueCard[];
}

/** Запись оценки в ответе `POST /api/reviews`. */
interface ReviewBody {
  id: number;
  rating: ReviewRating;
  mode: string;
  reviewedAt: string;
  elapsedDays: number;
  /** Что предложила модель (`null` — узнавание или модель была недоступна). */
  llmRating: ReviewRating | null;
}

/** Ответ `POST /api/reviews`. */
interface ReviewResponse {
  card: { id: number; direction: string; state: string; dueAt: string | null };
  review: ReviewBody;
  duplicate: boolean;
  counters: DayCounters;
}

/** Ответ `POST /api/reviews/production` — предложение модели. */
interface ProductionGrade {
  suggestedRating: ReviewRating;
  closeness: number;
  feedback: string;
  errors: Array<{
    topicCode: string;
    excerpt: string;
    correction: string;
    confidence: number;
  }>;
}

/** Ответ `GET/PATCH /api/settings` в объёме, нужном спеке. */
interface AppSettings {
  cards: { newPerDay: number; productionPerDay: number };
}

/** Тема справочника (`GET /api/progress/topics`). */
interface TopicItem {
  code: string;
  labelRu: string;
}

/** Событие журнала ошибок (`GET /api/progress/errors`). */
interface ErrorEventItem {
  id: number;
  topic: string;
  topicLabelRu: string;
  excerpt: string;
  correction: string;
  confidence: number;
  source: string;
  sourceId: number;
  createdAt: string;
}

/** Ответ `GET /api/progress/errors`. */
interface ErrorEventList {
  items: ErrorEventItem[];
  total: number;
  limit: number;
  offset: number;
}

/** Слово из словаря (нужен `id`, чтобы убрать лексемы по книге). */
interface LexemeItem {
  id: number;
  text: string;
  sourceBookId: number;
}

/* ───────────────────────── общие помощники ───────────────────────── */

async function getAdminToken(): Promise<string> {
  const res = await axios.post(
    '/auth/login',
    { login: ADMIN_LOGIN, password: ADMIN_PASSWORD },
    API,
  );
  expect(res.status).toBe(200);
  return res.data.access_token as string;
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

/**
 * Загрузка книги multipart-полем `file` (как в `reading-library.spec.ts`).
 *
 * Книга нужна только как источник лексем: `POST /api/lexemes` требует
 * существующий `sourceBookId`, иначе своё слово не создать.
 */
async function uploadBook(token: string, fileName: string, data: Buffer) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(data)]), fileName);

  return axios.post('/books', form, {
    ...API,
    headers: authHeaders(token),
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
  });
}

/** Убирает книгу (идемпотентно). */
async function deleteBook(token: string, id: number | undefined) {
  if (!id) return;
  await axios.delete(`/books/${id}`, { ...API, headers: authHeaders(token) });
}

/** Убирает лексемы книги теста (по `sourceBookId`, а не по сохранённым id). */
async function deleteLexemesOfBook(token: string, bookId: number | undefined) {
  if (!bookId) return;

  const list = await axios.get('/lexemes?limit=200', { ...API, headers: authHeaders(token) });
  const items = (list.data?.items ?? []) as LexemeItem[];
  const ids = items.filter((item) => item.sourceBookId === bookId).map((item) => item.id);

  for (const id of ids) {
    await axios.delete(`/lexemes/${id}`, { ...API, headers: authHeaders(token) });
  }
}

/** Слово в словарь: `201` — новая строка, `200` — уже была (идемпотентный POST). */
async function createLexeme(
  token: string,
  payload: {
    text: string;
    translation: string;
    context: string;
    sourceBookId: number;
    sourceOffset: number;
  },
) {
  return axios.post(
    '/lexemes',
    { ...payload, sourceChapterIndex: 0 },
    { ...API, headers: authHeaders(token) },
  );
}

async function getQueue(token: string): Promise<CardsQueue> {
  const res = await axios.get('/cards/queue', { ...API, headers: authHeaders(token) });
  expect(res.status).toBe(200);
  return res.data as CardsQueue;
}

async function getSettings(token: string): Promise<AppSettings> {
  const res = await axios.get('/settings', { ...API, headers: authHeaders(token) });
  expect(res.status).toBe(200);
  return res.data as AppSettings;
}

async function setCards(token: string, cards: Partial<AppSettings['cards']>) {
  return axios.patch('/settings', { cards }, { ...API, headers: authHeaders(token) });
}

const setProductionPerDay = (token: string, value: number) =>
  setCards(token, { productionPerDay: value });
const setNewPerDay = (token: string, value: number) => setCards(token, { newPerDay: value });

/** `POST /api/reviews` — оценка карточки (FSRS). */
async function postReview(
  token: string,
  body: {
    cardId: number;
    rating: ReviewRating;
    mode?: 'self' | 'choice' | 'production';
    answer?: string;
    llmRating?: ReviewRating;
  },
) {
  return axios.post('/reviews', body, { ...API, headers: authHeaders(token), timeout: 45_000 });
}

/** `POST /api/reviews/production` — предложение модели (в FSRS ничего не пишет). */
async function gradeProduction(token: string, cardId: number, answer: string) {
  // Модель на живом стенде отвечает секундами — таймаут явный, чтобы «медленный
  // стенд» не выглядел как падение теста.
  return axios.post(
    '/reviews/production',
    { cardId, answer },
    { ...API, headers: authHeaders(token), timeout: 45_000 },
  );
}

async function getTopics(token: string): Promise<TopicItem[]> {
  const res = await axios.get('/progress/topics', { ...API, headers: authHeaders(token) });
  expect(res.status).toBe(200);
  return res.data as TopicItem[];
}

async function getErrors(
  token: string,
  params: { topic?: string; sinceDays?: number; limit?: number; offset?: number } = {},
): Promise<ErrorEventList> {
  const res = await axios.get('/progress/errors', {
    ...API,
    headers: authHeaders(token),
    params,
  });
  expect(res.status).toBe(200);
  return res.data as ErrorEventList;
}

/** Карточка очереди по id. */
function cardOf(queue: CardsQueue, id: number): QueueCard | undefined {
  return queue.cards.find((card) => card.id === id);
}

/**
 * Проверки формы ответа модели (`200` от `POST /api/reviews/production`).
 *
 * `knownTopics` — коды справочника `error_topics`: модель не имеет права
 * изобретать темы, а `excerpt` обязан быть фразой **из ответа владельца**
 * (пост-обработка вырезает её оттуда, а не берёт из фантазии модели).
 */
function assertGradeShape(body: ProductionGrade, answer: string, knownTopics: Set<string>): void {
  expect(REVIEW_RATINGS).toContain(body.suggestedRating);

  expect(typeof body.closeness, 'closeness — число 0..1').toBe('number');
  expect(body.closeness).toBeGreaterThanOrEqual(0);
  expect(body.closeness).toBeLessThanOrEqual(1);

  expect(typeof body.feedback).toBe('string');
  expect(body.feedback.length, 'feedback — не больше 300 символов').toBeLessThanOrEqual(
    FEEDBACK_MAX,
  );

  expect(Array.isArray(body.errors)).toBe(true);
  expect(
    body.errors.length,
    'из одного ответа принимается не больше 3 ошибок',
  ).toBeLessThanOrEqual(ERRORS_MAX);

  const flatAnswer = answer.replace(/\s+/g, ' ').trim().toLowerCase();
  for (const error of body.errors) {
    expect(knownTopics.has(error.topicCode), {
      message: `topicCode «${error.topicCode}» должен быть из справочника тем`,
    }).toBe(true);
    expect(typeof error.excerpt).toBe('string');
    expect(error.excerpt.length).toBeGreaterThan(0);
    expect(flatAnswer.includes(error.excerpt.toLowerCase()), {
      message: `excerpt «${error.excerpt}» должен быть фразой из ответа владельца`,
    }).toBe(true);
    expect(error.correction.length).toBeLessThanOrEqual(CORRECTION_MAX);
    expect(error.confidence).toBeGreaterThanOrEqual(0);
    expect(error.confidence).toBeLessThanOrEqual(1);
  }
}

/* ───────────────────────── общее состояние прогона ───────────────────────── */

let token: string;
let bookId: number | undefined;
let fake: FakeLlm;
/** Backend направлен на наш фейковый провайдер (см. `FAKE_LLM_SETUP_HINT`). */
let wired = false;
let knownTopics = new Set<string>();

/** Настройки владельца — возвращаются в `afterAll`, если их успели прочитать. */
let originalProductionPerDay: number | null = null;
let originalNewPerDay: number | null = null;

/**
 * Наши карточки: по паре на слово. Каждая используется ровно в одном сценарии —
 * оценка необратима (D23), а окно идемпотентности (5 с) не даёт оценить одну
 * карточку дважды подряд «по-настоящему».
 */
let cardGrade: QueueCard; // только «проверить» — FSRS её не трогает
let cardOwner: QueueCard; // переоценка владельцем (`llm_rating`)
let cardRecognition: QueueCard; // узнавание при исчерпанном лимите продукции
let cardErrors: QueueCard; // ошибки продукции → журнал
let cardBump: QueueCard; // «израсходовать» дневной лимит
let cardLimited: QueueCard; // 429 на `POST /api/reviews` при исчерпанном лимите
let cardInferred: QueueCard; // `llm_rating` из предложения модели

test.beforeAll(async () => {
  fake = await startFakeLlm();
  token = await getAdminToken();

  const settings = await getSettings(token);
  originalProductionPerDay = settings.cards.productionPerDay;
  originalNewPerDay = settings.cards.newPerDay;
  expect(Number.isInteger(originalProductionPerDay)).toBe(true);
  expect(originalProductionPerDay).toBeGreaterThanOrEqual(0);
  expect(originalProductionPerDay).toBeLessThanOrEqual(MAX_PRODUCTION_PER_DAY);

  knownTopics = new Set((await getTopics(token)).map((topic) => topic.code));

  // Своя книга и свои слова: в dev-БД рядом лежат карточки владельца, и проверять
  // «на них» было бы нечем (ни слово, ни его удаление нам не принадлежат).
  const book = await uploadBook(token, 'e2e-production.epub', buildEpubBook({ title: BOOK_TITLE }));
  expect(book.status).toBe(201);
  bookId = book.data.id as number;

  // Окно новых — максимум (наши слова самые свежие), лимит продукции — тоже
  // максимум: иначе `429` прилетал бы на любую запись, если владелец израсходовал
  // свой дневной лимит раньше нас.
  expect((await setNewPerDay(token, MAX_NEW_PER_DAY)).status).toBe(200);
  expect((await setProductionPerDay(token, MAX_PRODUCTION_PER_DAY)).status).toBe(200);

  for (const kind of KINDS) {
    const created = await createLexeme(token, {
      text: wordFor(kind),
      translation: translationFor(kind),
      context: CONTEXT,
      sourceBookId: bookId,
      sourceOffset: 4 + kind.charCodeAt(0),
    });
    expect(created.status).toBe(201);
  }

  const queue = await getQueue(token);
  const pairOf = (kind: string): [QueueCard, QueueCard] => {
    const cards = queue.cards.filter((card) => card.lexeme.text === wordFor(kind));
    expect(cards, {
      message:
        `слово «${kind}» должно дать ровно две карточки в очереди — ` +
        'если карточек нет, очередь забита чужими (QUEUE_LIMIT = 50) или исчерпан дневной лимит новых',
    }).toHaveLength(2);
    for (const card of cards) {
      expect(card.lexeme).toMatchObject({ translation: translationFor(kind), context: CONTEXT });
    }
    return [cards[0], cards[1]];
  };

  [cardGrade, cardOwner] = pairOf('a');
  [cardRecognition, cardErrors] = pairOf('b');
  [cardBump, cardLimited] = pairOf('c');
  [cardInferred] = pairOf('d');

  // Проба: направлен ли backend на фейковый провайдер. Побочных эффектов нет —
  // эта ручка не пишет ни в FSRS, ни в счётчик дневного лимита.
  await gradeProduction(token, cardGrade.id, FAKE_ANSWERS.paraphrase);
  wired = fake.count('paraphrase') > 0;
});

test.afterAll(async () => {
  try {
    if (token) {
      if (originalProductionPerDay !== null) {
        await setProductionPerDay(token, originalProductionPerDay);
      }
      if (originalNewPerDay !== null) {
        await setNewPerDay(token, originalNewPerDay);
      }
      await deleteLexemesOfBook(token, bookId);
      await deleteBook(token, bookId);
    }
  } finally {
    await fake?.close();
  }
});

test.describe('Продуктивное повторение (API)', () => {
  /* ───────────────────────── контракт ручки ───────────────────────── */

  test('POST /api/reviews/production: JWT, валидация тела, 404 и «в FSRS ничего не пишет»', async () => {
    test.setTimeout(120_000);

    const answer = FAKE_ANSWERS.paraphrase;

    // ── Закрытость: это личные данные владельца ──
    const anonymous = await axios.post(
      '/reviews/production',
      { cardId: cardGrade.id, answer },
      API,
    );
    expect(anonymous.status).toBe(401);

    const garbageToken = await axios.post(
      '/reviews/production',
      { cardId: cardGrade.id, answer },
      { ...API, headers: { Authorization: 'Bearer not-a-jwt' } },
    );
    expect(garbageToken.status).toBe(401);

    // ── Валидация тела: 400, а не «оценили как again» ──
    // Пустой ответ — не «неверный ответ»: оценивать нечего (в отличие от мусора,
    // который честно получает `again`).
    const invalidBodies: Array<{ name: string; body: Record<string, unknown> }> = [
      { name: 'пустой ответ', body: { cardId: cardGrade.id, answer: '' } },
      { name: 'ответ из одних пробелов', body: { cardId: cardGrade.id, answer: '    ' } },
      {
        name: 'ответ длиннее 2000 символов',
        body: { cardId: cardGrade.id, answer: 'a'.repeat(REVIEW_ANSWER_MAX + 1) },
      },
      { name: 'ответ не строка', body: { cardId: cardGrade.id, answer: 42 } },
      { name: 'нет cardId', body: { answer } },
      { name: 'cardId не число', body: { cardId: 'nope', answer } },
      { name: 'cardId = 0', body: { cardId: 0, answer } },
    ];

    for (const item of invalidBodies) {
      const res = await axios.post('/reviews/production', item.body, {
        ...API,
        headers: authHeaders(token),
      });
      expect(res.status, { message: `${item.name}: ожидался 400 валидации` }).toBe(400);
    }

    // Ровно 2000 символов — ещё допустимо (граница DTO `REVIEW_ANSWER_MAX`).
    const limitOk = await gradeProduction(token, cardGrade.id, 'a'.repeat(REVIEW_ANSWER_MAX));
    expect(limitOk.status, 'ответ ровно 2000 символов должен приниматься').not.toBe(400);

    // ── Несуществующая карточка — 404 с кодом, а не 500 ──
    const unknownCard = await gradeProduction(token, 999_999, answer);
    expect(unknownCard.status).toBe(404);
    expect(unknownCard.data.code).toBe('card_not_found');

    // ── Ручка только предлагает оценку: FSRS, счётчики и лимит не двигаются ──
    const before = await getQueue(token);
    const beforeCard = cardOf(before, cardGrade.id);
    expect(beforeCard, 'наша карточка должна быть в очереди до проверки').toBeTruthy();

    const graded = await gradeProduction(token, cardGrade.id, answer);
    expect(
      [200, 429, 502, 503],
      { message: `неожиданный статус проверки ответа: ${graded.status}` },
    ).toContain(graded.status);

    if (graded.status === 200) {
      assertGradeShape(graded.data as ProductionGrade, answer, knownTopics);
    } else {
      // Модель недоступна (стенд без провайдера) или исчерпан лимит — это не
      // повод падать: обе ветки проверяются отдельными тестами ниже.
      expect(graded.data).not.toHaveProperty('suggestedRating');
    }

    const after = await getQueue(token);

    expect(after.productionPerDay, 'очередь отдаёт лимит продукции').toBe(
      before.productionPerDay,
    );
    expect(
      cardOf(after, cardGrade.id)?.state,
      'проверка ответа не должна менять состояние карточки (FSRS — только в createReview)',
    ).toBe(beforeCard!.state);
    expect(after.done, 'проверка ответа не увеличивает «сделано сегодня»').toBe(before.done);
    expect(
      after.productionRemaining,
      'проверка ответа тратит токены, но не дневной лимит: счётчик считает оценки',
    ).toBe(before.productionRemaining);
  });

  /* ───────────────────────── оценка по смыслу ───────────────────────── */

  test('смысл важнее формы: парафраз → good/easy, мусор → again', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);

    expect((await setProductionPerDay(token, MAX_PRODUCTION_PER_DAY)).status).toBe(200);
    test.skip(
      (await getQueue(token)).productionRemaining === 0,
      'на стенде уже израсходован максимум продуктивных повторов за день',
    );

    // ── Синоним/парафраз: правильная мысль другими словами — не «again» ──
    const paraphrase = await gradeProduction(token, cardGrade.id, FAKE_ANSWERS.paraphrase);
    expect(paraphrase.status).toBe(200);
    const good = paraphrase.data as ProductionGrade;

    expect(['good', 'easy'], {
      message: 'верный по смыслу ответ должен получить good или easy',
    }).toContain(good.suggestedRating);
    expect(good.closeness, 'у верного парафраза близость выше 0.6').toBeGreaterThan(0.6);
    expect(good.feedback.length, 'владельцу нужна обратная связь по-русски').toBeGreaterThan(0);
    expect(good.errors, 'в верном ответе ошибок нет').toEqual([]);

    // ── Мусор вместо определения — «again» и близость около нуля ──
    const gibberish = await gradeProduction(token, cardGrade.id, FAKE_ANSWERS.gibberish);
    expect(gibberish.status).toBe(200);
    const again = gibberish.data as ProductionGrade;

    expect(again.suggestedRating).toBe('again');
    expect(again.closeness, 'нерелевантный ответ — близость ниже 0.3').toBeLessThan(0.3);
  });

  test('контракт модели: неизвестный fsrs_rating → again, лишние ошибки отбрасываются', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);

    expect((await setProductionPerDay(token, MAX_PRODUCTION_PER_DAY)).status).toBe(200);
    test.skip(
      (await getQueue(token)).productionRemaining === 0,
      'на стенде уже израсходован максимум продуктивных повторов за день',
    );

    // ── Оценка вне контракта (`excellent`) → again: не падаем и не льстим ──
    const unknown = await gradeProduction(token, cardGrade.id, FAKE_ANSWERS.unknownRating);
    expect(unknown.status).toBe(200);
    const fallback = unknown.data as ProductionGrade;

    expect(fallback.suggestedRating, 'неизвестный fsrs_rating нормализуется в again').toBe('again');
    expect(fallback.closeness).toBeGreaterThanOrEqual(0);
    expect(fallback.closeness).toBeLessThanOrEqual(1);

    // ── Ошибки: чужая тема и выдуманная фраза не попадают даже в ответ ──
    // Фейк присылает три ошибки: валидную, с темой вне справочника и с фразой,
    // которой в ответе владельца нет. Остаться должна ровно одна.
    const withErrors = await gradeProduction(token, cardGrade.id, FAKE_ANSWERS.errors);
    expect(withErrors.status).toBe(200);
    const graded = withErrors.data as ProductionGrade;

    expect(graded.errors, 'две «фантазии» модели должны быть отброшены').toHaveLength(1);
    expect(graded.errors[0]).toMatchObject({
      topicCode: 'tense_past_simple',
      excerpt: 'I go to school yesterday',
      correction: 'I went to school yesterday',
      confidence: 0.9,
    });
  });

  test('деградация без модели: русский текст ошибки, карточка и очередь целы', async () => {
    test.skip(wired, 'стенд направлен на фейковый провайдер — ветка деградации не воспроизводится');
    test.setTimeout(120_000);

    const before = await getQueue(token);
    const res = await gradeProduction(token, cardGrade.id, FAKE_ANSWERS.paraphrase);

    // Стенд без ключа/прокси отвечает 503; 200 возможен, если у владельца живой
    // ключ (тогда проверяем форму ответа), 502 — если модель ответила мусором.
    expect([200, 502, 503]).toContain(res.status);

    if (res.status !== 200) {
      expect(LLM_ERROR_CODES, `код ошибки шлюза: ${res.data?.code}`).toContain(res.data.code);
      expect(res.data.message, 'владельцу показывается русский текст, а не код провайдера').toBe(
        res.status === 502 ? INVALID_JSON_TEXT : UNAVAILABLE_TEXT,
      );
      // Ни стека, ни ключа, ни промпта в теле ответа.
      const body = JSON.stringify(res.data ?? '');
      expect(body).not.toMatch(/at \w+ \(|node_modules|sk-or-/);
    } else {
      assertGradeShape(res.data as ProductionGrade, FAKE_ANSWERS.paraphrase, knownTopics);
    }

    const after = await getQueue(token);
    expect(
      cardOf(after, cardGrade.id)?.state,
      'карточка не должна пострадать от недоступной модели',
    ).toBe(cardOf(before, cardGrade.id)?.state);
    expect(after.done, 'неудачная проверка не считается сделанной карточкой').toBe(before.done);

    // Узнавание модель не требует: `self` работает и без провайдера.
    const self = await postReview(token, {
      cardId: cardRecognition.id,
      rating: 'good',
      mode: 'self',
    });
    expect(self.status).toBe(201);
    expect(
      (self.data as ReviewResponse).review.llmRating,
      'в режимах узнавания llm_rating пуст',
    ).toBeNull();
  });

  /* ───────────────────────── дневной лимит продукции ───────────────────────── */

  test('productionPerDay = 0 — продукция выключена: 429 на обеих ручках', async () => {
    test.setTimeout(120_000);

    try {
      expect((await setProductionPerDay(token, 0)).status).toBe(200);

      const queue = await getQueue(token);
      expect(queue.productionPerDay, 'очередь отдаёт лимит продукции из настроек').toBe(0);
      expect(queue.productionRemaining, 'при выключенной продукции остатка нет').toBe(0);

      // Проверка ответа — 429 с понятным русским текстом, а не вызов модели.
      const graded = await gradeProduction(token, cardGrade.id, FAKE_ANSWERS.paraphrase);
      expect(graded.status).toBe(429);
      expect(graded.data.code).toBe('production_limit');
      expect(String(graded.data.message)).toMatch(/Продуктивные повторы выключены/);

      // Прямая запись оценки в продуктивном режиме — тоже 429: лимит нельзя
      // обойти, вызвав вторую ручку напрямую.
      const production = await postReview(token, {
        cardId: cardLimited.id,
        rating: 'good',
        mode: 'production',
        answer: FAKE_ANSWERS.paraphrase,
      });
      expect(production.status).toBe(429);
      expect(production.data.code).toBe('production_limit');

      // Узнавание лимитом не блокируется: карточка и очередь не портятся.
      const self = await postReview(token, {
        cardId: cardLimited.id,
        rating: 'good',
        mode: 'self',
      });
      expect(self.status).toBe(201);
      const selfBody = self.data as ReviewResponse;
      expect(selfBody.review).toMatchObject({ rating: 'good', mode: 'self', llmRating: null });
      expect(selfBody.counters.done).toBeGreaterThan(0);
      expect(selfBody.counters.productionRemaining).toBe(0);
    } finally {
      await setProductionPerDay(token, MAX_PRODUCTION_PER_DAY);
    }
  });

  test('исчерпанный положительный лимит: productionRemaining = 0 и 429 на обеих ручках', async () => {
    test.setTimeout(180_000);

    expect((await setProductionPerDay(token, MAX_PRODUCTION_PER_DAY)).status).toBe(200);
    const queueAtMax = await getQueue(token);
    expect(queueAtMax.productionPerDay).toBe(MAX_PRODUCTION_PER_DAY);
    expect(queueAtMax.productionRemaining).toBeGreaterThanOrEqual(0);
    expect(queueAtMax.productionRemaining).toBeLessThanOrEqual(MAX_PRODUCTION_PER_DAY);

    test.skip(
      queueAtMax.productionRemaining === 0,
      'на стенде уже израсходован максимум (50) продуктивных повторов за день',
    );

    try {
      // Остаток при максимуме и есть «сколько ещё можно», значит разница даёт
      // число уже сделанных сегодня продуктивных оценок.
      let used = MAX_PRODUCTION_PER_DAY - queueAtMax.productionRemaining;

      if (used === 0) {
        // Готовим «уже израсходовано»: одна своя продуктивная оценка. Слово
        // удалится в `afterAll`, оценка останется (D23 — оценки не редактируются).
        const bump = await postReview(token, {
          cardId: cardBump.id,
          rating: 'good',
          mode: 'production',
          answer: FAKE_ANSWERS.paraphrase,
          llmRating: 'good',
        });
        expect(bump.status, 'подготовительная продуктивная оценка должна записаться').toBe(201);
        used = 1;
      }

      // ── Лимит выставлен ровно по факту: остатка нет ──
      expect((await setProductionPerDay(token, used)).status).toBe(200);
      const queue = await getQueue(token);
      expect(queue.productionPerDay).toBe(used);
      expect(queue.productionRemaining, 'оценок ровно столько, сколько разрешено').toBe(0);

      const graded = await gradeProduction(token, cardGrade.id, FAKE_ANSWERS.paraphrase);
      expect(graded.status).toBe(429);
      expect(graded.data.code).toBe('production_limit');
      expect(String(graded.data.message)).toMatch(new RegExp(`\\(${used} из ${used}\\)`));

      // Карточка `cardInferred` ещё не оценена, поэтому дедупликация не помешает
      // увидеть именно лимит.
      const production = await postReview(token, {
        cardId: cardInferred.id,
        rating: 'good',
        mode: 'production',
        answer: FAKE_ANSWERS.paraphrase,
      });
      expect(production.status).toBe(429);
      expect(production.data.code).toBe('production_limit');

      // Остаток появился — ручка снова работает: 429 про лимит, а не «всегда».
      expect((await setProductionPerDay(token, used + 1)).status).toBe(200);
      expect((await getQueue(token)).productionRemaining).toBe(1);

      const oneMore = await gradeProduction(token, cardGrade.id, FAKE_ANSWERS.paraphrase);
      expect(oneMore.status, 'при остатке 1 лимит срабатывать не должен').not.toBe(429);
    } finally {
      await setProductionPerDay(token, MAX_PRODUCTION_PER_DAY);
    }
  });

  test('productionPerDay: границы 0..50, независимость от newPerDay', async () => {
    test.setTimeout(90_000);

    try {
      // Границы включительные: 0 (выключено) и 50 (максимум) — валидны.
      for (const value of [0, MAX_PRODUCTION_PER_DAY]) {
        const res = await setProductionPerDay(token, value);
        expect(res.status, `productionPerDay=${value} должен приниматься`).toBe(200);
        expect((res.data as AppSettings).cards.productionPerDay).toBe(value);
        expect((await getQueue(token)).productionPerDay).toBe(value);
      }

      // Вне границ и не целое — 400: лимит нельзя «случайно» сломать.
      for (const value of [-1, MAX_PRODUCTION_PER_DAY + 1, 10.5]) {
        const res = await setProductionPerDay(token, value);
        expect(res.status, `productionPerDay=${value} должен быть отклонён`).toBe(400);
      }

      // Отклонённые значения настройку не изменили.
      expect((await getSettings(token)).cards.productionPerDay).toBe(MAX_PRODUCTION_PER_DAY);

      // Лимит продукции и лимит новых — независимые поля раздела `cards`:
      // правка одного не сбрасывает другое.
      const newPerDay = (await getSettings(token)).cards.newPerDay;
      expect((await setCards(token, { productionPerDay: 7 })).status).toBe(200);
      expect((await getSettings(token)).cards).toEqual({ newPerDay, productionPerDay: 7 });
    } finally {
      await setProductionPerDay(token, MAX_PRODUCTION_PER_DAY);
    }
  });

  /* ───────────────────────── право переоценки (D26) ───────────────────────── */

  test('переоценка владельцем: итоговая оценка + llm_rating, FSRS применяется один раз', async () => {
    test.setTimeout(180_000);

    expect((await setProductionPerDay(token, MAX_PRODUCTION_PER_DAY)).status).toBe(200);
    const before = await getQueue(token);
    test.skip(
      before.productionRemaining === 0,
      'на стенде уже израсходован максимум продуктивных повторов за день',
    );

    const beforeCard = cardOf(before, cardOwner.id);
    expect(beforeCard?.state, 'карточка переоценки должна быть новой').toBe('new');

    // Владелец переоценил себя: модель предложила `hard`, он поставил `good`.
    const body = {
      cardId: cardOwner.id,
      rating: 'good' as ReviewRating,
      mode: 'production' as const,
      answer: FAKE_ANSWERS.paraphrase,
      llmRating: 'hard' as ReviewRating,
    };

    const res = await postReview(token, body);
    expect(res.status).toBe(201);
    const saved = res.data as ReviewResponse;

    expect(saved.duplicate).toBe(false);
    expect(saved.review).toMatchObject({ rating: 'good', mode: 'production', llmRating: 'hard' });
    expect(saved.counters.done, '«сделано сегодня» выросло на одну оценку').toBe(before.done + 1);
    expect(saved.card.state).not.toBe('new');

    const dueMs = at(saved.card.dueAt);
    expect(Number.isFinite(dueMs)).toBe(true);
    expect(dueMs, 'после `good` карточка должна уехать в будущее').toBeGreaterThan(Date.now());

    // ── Вторая отправка в окне идемпотентности: FSRS не применяется повторно ──
    const duplicate = await postReview(token, body);
    expect(duplicate.status).toBe(200);
    const dupBody = duplicate.data as ReviewResponse;

    expect(dupBody.duplicate).toBe(true);
    expect(dupBody.review.id, 'вторая строка `reviews` не создаётся').toBe(saved.review.id);
    expect(dupBody.review.llmRating, 'предложение модели остаётся тем же').toBe('hard');
    expect(dupBody.card.dueAt, 'расписание не сдвинулось второй раз').toBe(saved.card.dueAt);
    expect(
      dupBody.counters.done,
      'повтор в окне идемпотентности не увеличивает «сделано сегодня»',
    ).toBe(before.done + 1);

    // `llmRating` — только допустимая оценка FSRS.
    const badLlm = await postReview(token, { ...body, llmRating: 'excellent' as ReviewRating });
    expect(badLlm.status).toBe(400);

    // ── Без `llmRating` сервер берёт предложение градера (или null) ──
    const inferred = await postReview(token, {
      cardId: cardInferred.id,
      rating: 'good',
      mode: 'production',
      answer: FAKE_ANSWERS.paraphrase,
    });
    expect(inferred.status).toBe(201);
    const inferredBody = inferred.data as ReviewResponse;
    expect(inferredBody.review.rating, 'FSRS двигает итоговая оценка владельца').toBe('good');

    if (wired) {
      // Фейк на парафраз всегда отвечает `good` — предложение модели записано.
      expect(inferredBody.review.llmRating, 'предложение модели попало в llm_rating').toBe('good');
    } else {
      expect(inferredBody.review.llmRating, 'без модели предложения нет').toBeNull();
    }
  });

  /* ───────────────────────── ошибки продукции в журнале ───────────────────────── */

  test('ошибки продукции сразу видны в /api/progress/errors с source = review', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(180_000);

    expect((await setProductionPerDay(token, MAX_PRODUCTION_PER_DAY)).status).toBe(200);
    test.skip(
      (await getQueue(token)).productionRemaining === 0,
      'на стенде уже израсходован максимум продуктивных повторов за день',
    );

    const answer = FAKE_ANSWERS.errors;

    // Сначала «проверить»: разбор виден владельцу ещё до записи оценки.
    const graded = await gradeProduction(token, cardErrors.id, answer);
    expect(graded.status).toBe(200);
    expect((graded.data as ProductionGrade).errors).toHaveLength(1);

    // Оценка владельца: ошибки уходят в журнал сразу, вместе с `sourceId` оценки
    // (`POST /api/reviews` не ждёт фоновую дистилляцию).
    const res = await postReview(token, {
      cardId: cardErrors.id,
      rating: 'good',
      mode: 'production',
      answer,
    });
    expect(res.status).toBe(201);
    const saved = res.data as ReviewResponse;
    expect(saved.review).toMatchObject({ mode: 'production', llmRating: 'good' });

    // ── Событие с `source = review` и `sourceId` этой оценки ──
    await expect
      .poll(
        async () => {
          const list = await getErrors(token, {
            topic: 'tense_past_simple',
            sinceDays: 1,
            limit: 100,
          });
          return list.items.filter((item) => item.sourceId === saved.review.id).length;
        },
        {
          timeout: 20_000,
          message:
            'ошибка продукции должна попасть в журнал сразу, не дожидаясь фоновой дистилляции',
        },
      )
      .toBe(1);

    const list = await getErrors(token, { topic: 'tense_past_simple', sinceDays: 1, limit: 100 });
    const mine = list.items.filter((item) => item.sourceId === saved.review.id);

    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      topic: 'tense_past_simple',
      source: 'review',
      excerpt: 'I go to school yesterday',
      correction: 'I went to school yesterday',
      sourceId: saved.review.id,
    });
    expect(mine[0].confidence).toBeCloseTo(0.9, 3);
    expect(mine[0].topicLabelRu.length, 'в журнале есть русская подпись темы').toBeGreaterThan(0);

    // ── Фоновая дистилляция (страховка D29) не плодит дублей ──
    // Фейк отвечает ей пустым списком ошибок, а совпадение схлопнул бы уникальный
    // индекс `(sourceId, source, topicCode, excerptHash)`.
    await expect
      .poll(() => fake.count('distill'), {
        timeout: 25_000,
        message: 'фоновая дистилляция оценки должна была пройти (страховка D29)',
      })
      .toBeGreaterThan(0);

    const all = await getErrors(token, { limit: 100 });
    expect(
      all.items.filter((item) => item.sourceId === saved.review.id),
      'у одной оценки — одно событие журнала, дублей нет',
    ).toHaveLength(1);
  });
});
