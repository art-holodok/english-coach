import { test, expect } from '../fixtures';
import axios from 'axios';
import { randomUUID } from 'node:crypto';

// Упражнения на чанках (D22, этап 7) — `tasks/todo/06_exercises_scaffold_backend.md`.
//
// Только API (axios против `E2E_API_URL`): фронтенд-экрана у упражнений ещё нет
// (он в задаче 07), а весь контракт — дневной набор и проверка попытки — живёт
// на бэкенде. Браузер здесь не нужен, поэтому спек работает и при
// `E2E_USE_BROWSER=false` (фикстура `connectedPage` не запрашивается).
//
// Что проверяем:
//   * закрытость: `GET /api/exercises/daily` и `POST /api/exercises/attempt`
//     без JWT — 401 (это личная лексика владельца и его история ответов);
//   * `/daily` собирает задания по рецептам на НАШИХ лексемах: `renderer` из
//     фиксированного набора, в `prompt` нет правильного ответа, лексемы — свои,
//     заданий ≤ 10, набор детерминирован в рамках дня;
//   * `attempt`: все верные → `percent: 100`, ошибка → `correct: false` +
//     `expected`, мягкая проверка (регистр/пробелы/финальная пунктуация),
//     идемпотентность по `attemptId`, `order` принимает правильный порядок слов
//     (и отвергает переставленные), 400 на битое тело;
//   * `no_lexemes` на пустом словаре — инвариант контракта (см. оговорку в тесте).
//
// ПОЧЕМУ НЕЛЬЗЯ ОБОЙТИСЬ БЕЗ СВОИХ ЛЕКСЕМ. Правильного ответа `GET /daily` не
// отдаёт (иначе упражнение превращается в переписывание) — эталон приходит
// только в ответе попытки. Поэтому:
//   1. тест создаёт 4 своих слова с `context` и `translation` (уникальный маркер
//      прогона — чтобы не спутать со словарём владельца);
//   2. набор дня собирается в первую очередь по словам, чьи карточки уже в
//      работе (`learning`/`review`), и лишь потом по свежим `new`. В dev-БД у
//      владельца такие слова уже есть, поэтому без оценки наши новые слова
//      оказались бы за пределами десяти заданий. Одна оценка `good` переводит
//      карточку в `learning`, и наша (самая свежая) лексема становится
//      приоритетной — её задания попадают в набор;
//   3. первая (заведомо неверная) попытка служит источником `expected`, вторая
//      отправляет эти же эталоны и должна дать `percent: 100`.
//
// УБОРКА. Слова удаляются мягко (`DELETE /api/lexemes/:id`) — вместе с ними
// уходят их карточки; поиском по маркеру, а не по сохранённым id (если тест
// упадёт посередине, мусор в словаре владельца всё равно не останется).
// `settings.cards.newPerDay` поднимается на время теста (чтобы наши новые
// карточки попали в очередь) и возвращается в `finally`, как в `dictionary.spec.ts`.
// Строки `exercise_attempts`/`reviews` удалить через API нельзя (история
// append-only), поэтому абсолютные счётчики нигде не проверяются.
//
// Адреса и креды — как в `basic.spec.ts`. В окружении агента заданы http(s)_proxy,
// поэтому для localhost-API прокси отключаем явно (иначе 503 от гейтвея).

const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

/** Уникальный хвост прогона: наши слова не пересекаются с реальным словарём. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;

/** Фиксированный набор примитивов отрисовки (D22) — других в API быть не может. */
const EXERCISE_RENDERERS = ['mask', 'choice', 'typing', 'order'] as const;

/** Рецепты v1 и их рендереры: рецепт — данные, но примитив у него ровно один. */
const RENDERER_BY_RECIPE: Record<string, (typeof EXERCISE_RENDERERS)[number]> = {
  cloze_context: 'mask',
  order_sentence: 'order',
  translate_choice: 'choice',
};

/** Сколько заданий максимум в дневном наборе. */
const DAILY_MAX = 10;

/** Дата набора — `YYYY-MM-DD` (Москва). */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** `itemId` — uuid-подобный идентификатор задания. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Максимальный дневной лимит новых карточек (границы DTO — 1..200). */
const MAX_NEW_PER_DAY = 200;

/** Ответ, которого заведомо нет среди эталонов (иначе попытка была бы верной). */
const WRONG_ANSWER = 'definitely not the right answer for this exercise';

/* ───────────────────────── типы ответов API ───────────────────────── */

type ExerciseRenderer = (typeof EXERCISE_RENDERERS)[number];

/** `prompt` задания: набор полей зависит от примитива (правильного ответа нет). */
interface ExercisePrompt {
  before?: string;
  after?: string;
  question?: string;
  options?: string[];
  words?: string[];
  /** Подсказка — перевод лексемы (самим словом подсказка не бывает). */
  hint?: string;
}

/** Шаг задания — то, что рисует экран. */
interface ExerciseStepView {
  renderer: ExerciseRenderer;
  prompt: ExercisePrompt;
}

/** Задание дневного набора (`GET /api/exercises/daily`). */
interface ExerciseItem {
  itemId: string;
  recipeKey: string;
  renderer: ExerciseRenderer;
  lexemeId: number;
  prompt: ExercisePrompt;
  steps: ExerciseStepView[];
}

/** Ответ `GET /api/exercises/daily`. */
interface ExerciseDailySet {
  date: string;
  reason?: 'no_lexemes';
  items: ExerciseItem[];
}

/** Разбор одного ответа (`POST /api/exercises/attempt`). */
interface ExerciseAnswerResult {
  itemId: string;
  correct: boolean;
  /** Эталон — приходит только после ответа. */
  expected: string;
}

/** Ответ `POST /api/exercises/attempt`. */
interface ExerciseAttemptResult {
  results: ExerciseAnswerResult[];
  correct: number;
  total: number;
  percent: number;
}

/** Слово словаря в объёме, нужном тесту. */
interface LexemeRow {
  id: number;
  text: string;
  translation: string | null;
  context: string;
}

/** Ответ `GET /api/lexemes`. */
interface LexemeList {
  items: LexemeRow[];
  total: number;
}

/** Карточка в очереди повторения (нужны id, направление и слово). */
interface QueueCard {
  id: number;
  direction: 'word_tr' | 'tr_word';
  state: string;
  lexeme: { text: string; translation: string; context: string };
}

/** Ответ `GET /api/cards/queue`. */
interface CardsQueue {
  cards: QueueCard[];
  newPerDay: number;
}

/* ───────────────────────── общие помощники ───────────────────────── */

async function getAdminToken(): Promise<string> {
  const res = await axios.post('/auth/login', { login: ADMIN_LOGIN, password: ADMIN_PASSWORD }, API);
  expect(res.status, 'POST /auth/login').toBe(200);
  expect(typeof res.data?.access_token).toBe('string');
  return res.data.access_token as string;
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

/** `GET /api/exercises/daily` с проверкой кода ответа: дальше работаем с телом. */
async function getDaily(token: string): Promise<ExerciseDailySet> {
  const res = await axios.get<ExerciseDailySet>('/exercises/daily', {
    ...API,
    headers: authHeaders(token),
  });
  expect(res.status, 'GET /exercises/daily').toBe(200);
  return res.data as ExerciseDailySet;
}

async function postAttempt(token: string, body: Record<string, unknown>) {
  return axios.post<ExerciseAttemptResult>('/exercises/attempt', body, {
    ...API,
    headers: authHeaders(token),
  });
}

async function listLexemes(token: string, qs = ''): Promise<LexemeList> {
  const res = await axios.get<LexemeList>(`/lexemes${qs ? `?${qs}` : ''}`, {
    ...API,
    headers: authHeaders(token),
  });
  expect(res.status, `GET /lexemes?${qs}`).toBe(200);
  return res.data as LexemeList;
}

async function postLexeme(token: string, body: Record<string, unknown>) {
  return axios.post('/lexemes', body, { ...API, headers: authHeaders(token) });
}

async function removeLexeme(token: string, id: number) {
  return axios.delete(`/lexemes/${id}`, { ...API, headers: authHeaders(token) });
}

async function getQueue(token: string): Promise<CardsQueue> {
  const res = await axios.get<CardsQueue>('/cards/queue', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /cards/queue').toBe(200);
  return res.data as CardsQueue;
}

async function getNewPerDay(token: string): Promise<number> {
  const res = await axios.get('/settings', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /settings').toBe(200);
  return res.data.cards.newPerDay as number;
}

async function patchNewPerDay(token: string, value: number) {
  return axios.patch('/settings', { cards: { newPerDay: value } }, { ...API, headers: authHeaders(token) });
}

/** Нормализация фразы для сверки «тот же порядок слов»: регистр и пробелы. */
function normalizePhrase(text: string): string {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[\s.,!?;:…]+$/u, '')
    .trim();
}

/* ───────────────────── свои лексемы: создание и уборка ───────────────────── */

/** Наше слово: id из БД + то, из чего собирается задание. */
interface OwnLexeme {
  id: number;
  text: string;
  translation: string;
  context: string;
}

/**
 * Четыре слова с `context` и `translation`.
 *
 * Требования к форме данных (из них собираются все три рецепта v1):
 *  - целевое слово стоит в предложении **точно в той форме**, что в `text` —
 *    тогда эталон `mask` совпадает с `text`, и ответ выводится из своих данных;
 *  - в предложении 9–10 слов — рецепт `order_sentence` берёт только 4–12;
 *  - перевод непустой — иначе `translate_choice` лексему пропустит.
 *
 * Маркер прогона входит и в слово, и в перевод, и в предложение: так наши записи
 * не путаются со словарём владельца и убираются поиском по маркеру.
 */
function ownLexemeSeeds(marker: string): Array<Omit<OwnLexeme, 'id'>> {
  return [
    {
      text: `zeppelin ${marker}`,
      translation: `дирижабль ${marker}`,
      context: `The silent zeppelin ${marker} crossed the frozen river at dawn.`,
    },
    {
      text: `kayak ${marker}`,
      translation: `байдарка ${marker}`,
      context: `Our bright kayak ${marker} slid over the quiet lake.`,
    },
    {
      text: `lantern ${marker}`,
      translation: `фонарь ${marker}`,
      context: `A copper lantern ${marker} burned beside the garden gate.`,
    },
    {
      text: `compass ${marker}`,
      translation: `компас ${marker}`,
      context: `The rusty compass ${marker} pointed toward the northern hills.`,
    },
  ];
}

/**
 * Создаёт наши слова и переводит их карточки в `learning`.
 *
 * Оценка нужна не для проверки FSRS (это дело `dictionary.spec.ts`), а чтобы
 * упражнения вообще увидели наши лексемы: набор дня сначала обходит слова с
 * карточками в работе, и только потом свежие `new` — в dev-БД приоритетных слов
 * владельца уже больше, чем помещается в десять заданий.
 */
async function createOwnLexemes(token: string, marker: string): Promise<OwnLexeme[]> {
  const created: OwnLexeme[] = [];

  for (const seed of ownLexemeSeeds(marker)) {
    const res = await postLexeme(token, seed);
    expect(res.status, `POST /lexemes (${seed.text})`).toBe(201);
    expect(typeof res.data?.id).toBe('number');
    created.push({ id: res.data.id as number, ...seed });
  }

  const queue = await getQueue(token);
  for (const lexeme of created) {
    const card =
      queue.cards.find((item) => item.lexeme.text === lexeme.text && item.direction === 'word_tr') ??
      queue.cards.find((item) => item.lexeme.text === lexeme.text);
    expect(card, `карточка слова «${lexeme.text}» должна быть в очереди`).toBeTruthy();

    // `good` переводит новую карточку в `learning` — лексема становится
    // приоритетной для дневного набора.
    const reviewed = await axios.post(
      '/reviews',
      { cardId: card!.id, rating: 'good', mode: 'self' },
      { ...API, headers: authHeaders(token) },
    );
    expect(reviewed.status, `POST /reviews (${lexeme.text})`).toBe(201);
  }

  return created;
}

/**
 * Убирает наши слова по маркеру прогона.
 *
 * Поиском, а не по сохранённым id: если тест упадёт между `POST` и проверкой,
 * id мог не сохраниться, а мусор в словаре владельца остался бы навсегда. Вместе
 * со словом исчезают и его карточки (`DELETE /lexemes/:id` удаляет их).
 */
async function cleanupMarked(token: string, marker: string): Promise<void> {
  const found = await listLexemes(token, `query=${encodeURIComponent(marker)}&limit=200`);
  for (const item of found.items) {
    await removeLexeme(token, item.id);
  }
}

/* ═══════════════════════ закрытость (без JWT) ═══════════════════════ */

test.describe('Упражнения: закрытость без JWT (API)', () => {
  test('ручки /api/exercises недоступны без токена и не отдают ни заданий, ни разбора', async () => {
    // Задания собираются из личной лексики владельца, а попытка пишет историю
    // ответов — это его данные, поэтому обе ручки под JWT.
    const requests: Array<{ name: string; run: () => Promise<any> }> = [
      { name: 'GET /exercises/daily', run: () => axios.get('/exercises/daily', API) },
      {
        name: 'POST /exercises/attempt',
        run: () =>
          axios.post(
            '/exercises/attempt',
            {
              attemptId: randomUUID(),
              startedAt: new Date().toISOString(),
              answers: [{ itemId: randomUUID(), answer: 'x' }],
            },
            API,
          ),
      },
    ];

    for (const { name, run } of requests) {
      const res = await run();
      expect(res.status, `${name} без токена должен отвечать 401`).toBe(401);

      // В отказе нет ни заданий, ни результата — 401 это «нельзя», а не «вот данные».
      expect(res.data).not.toHaveProperty('items');
      expect(res.data).not.toHaveProperty('results');
      expect(Array.isArray(res.data), 'задания анонимно не отдаются').toBe(false);
    }

    // Мусорный токен — тоже 401 (не 500): подпись проверяется до обращения к БД.
    const junk = await axios.get('/exercises/daily', {
      ...API,
      headers: { Authorization: 'Bearer not-a-jwt' },
    });
    expect(junk.status).toBe(401);
  });
});

/* ══════════════ дневной набор и попытка на своих лексемах ══════════════ */

test.describe('Упражнения: дневной набор и проверка попытки (API)', () => {
  // Один тест: шаги проверяют одно состояние записи и идут только в такой
  // последовательности — создали слова → получили набор дня → неверная попытка
  // (источник эталонов) → повтор → верная попытка → мягкая проверка → порядок
  // слов. Разбивать на независимые тесты значило бы каждый раз заново собирать
  // словарь и заново искать эталоны.
  test('GET /daily собирает задания по рецептам без ответов, POST /attempt проверяет мягко и идемпотентно', async () => {
    test.setTimeout(120_000);

    const token = await getAdminToken();
    const originalNewPerDay = await getNewPerDay(token);
    const marker = `${RUN_ID}-ex1`;

    try {
      // Лимит новых поднимаем на время теста: в dev-БД перед нашими новыми
      // карточками могли бы стоять чужие, и в очередь наши бы не попали.
      expect((await patchNewPerDay(token, MAX_NEW_PER_DAY)).status).toBe(200);

      const own = await createOwnLexemes(token, marker);
      const ownById = new Map(own.map((lexeme) => [lexeme.id, lexeme]));

      // ── Дневной набор ────────────────────────────────────────────
      const daily = await getDaily(token);

      // Дата набора — `YYYY-MM-DD`: по ней же набор пересобирается в попытке.
      expect(daily.date, 'date — дата набора YYYY-MM-DD').toMatch(DATE_RE);

      // Словарь заведомо не пуст (мы только что добавили четыре слова) —
      // значит, `no_lexemes` в ответе быть не может.
      expect(daily.reason, 'при непустом словаре reason не отдаётся').toBeUndefined();
      expect(Array.isArray(daily.items), 'items — массив').toBe(true);
      expect(daily.items.length, 'в наборе есть задания').toBeGreaterThan(0);
      expect(daily.items.length, 'больше десяти заданий не бывает').toBeLessThanOrEqual(DAILY_MAX);

      const itemIds = new Set<string>();
      for (const item of daily.items) {
        // ── Контракт задания ───────────────────────────────────────
        expect(item.itemId, 'itemId — uuid').toMatch(UUID_RE);
        expect(itemIds.has(item.itemId), `itemId не повторяется: ${item.itemId}`).toBe(false);
        itemIds.add(item.itemId);

        expect(
          Object.keys(RENDERER_BY_RECIPE),
          `рецепт задания в наборе v1: ${item.recipeKey}`,
        ).toContain(item.recipeKey);
        expect(EXERCISE_RENDERERS as readonly string[], `renderer ${item.renderer}`).toContain(
          item.renderer,
        );
        // Рецепт — это данные, но примитив у него фиксированный: набор дня не
        // должен подсунуть `mask` под рецептом перестановки.
        expect(item.renderer, `renderer рецепта ${item.recipeKey}`).toBe(
          RENDERER_BY_RECIPE[item.recipeKey],
        );

        expect(Number.isInteger(item.lexemeId), 'lexemeId — целое').toBe(true);
        expect(item.lexemeId).toBeGreaterThan(0);

        // ГЛАВНОЕ ПРАВИЛО: правильного ответа в задании нет — иначе упражнение
        // превращается в переписывание готового варианта.
        for (const secret of ['expected', 'answer', 'accept', 'correct']) {
          expect(item, `в задании не должно быть поля «${secret}»`).not.toHaveProperty(secret);
        }

        // Шаги: v1 — одношаговые, `prompt` верхнего уровня = `prompt` первого шага.
        expect(Array.isArray(item.steps), 'steps — массив').toBe(true);
        expect(item.steps.length, 'в задании есть хотя бы один шаг').toBeGreaterThan(0);
        for (const step of item.steps) {
          expect(EXERCISE_RENDERERS as readonly string[]).toContain(step.renderer);
          expect(step.renderer, 'рендерер шага совпадает с рендерером задания').toBe(
            item.renderer,
          );
          for (const secret of ['expected', 'answer', 'accept']) {
            expect(step, `в шаге не должно быть поля «${secret}»`).not.toHaveProperty(secret);
          }
        }
        expect(item.steps[0].prompt, 'prompt задания = prompt первого шага').toEqual(item.prompt);

        // ── Форма prompt по примитиву ──────────────────────────────
        if (item.renderer === 'mask') {
          expect(typeof item.prompt.before, 'mask: before — строка').toBe('string');
          expect(typeof item.prompt.after, 'mask: after — строка').toBe('string');
          expect(
            `${item.prompt.before ?? ''}${item.prompt.after ?? ''}`.trim().length,
            'в предложении с пропуском остался текст',
          ).toBeGreaterThan(0);
          expect(Array.isArray(item.prompt.options), 'mask: варианты ответа').toBe(true);
        } else if (item.renderer === 'order') {
          expect(Array.isArray(item.prompt.words), 'order: слова предложения').toBe(true);
          expect(item.prompt.words!.length, 'order: в предложении 4–12 слов').toBeGreaterThanOrEqual(
            4,
          );
          expect(item.prompt.words!.length).toBeLessThanOrEqual(12);
        } else if (item.renderer === 'choice') {
          expect(typeof item.prompt.question, 'choice: вопрос — строка').toBe('string');
          expect(item.prompt.question!.trim().length).toBeGreaterThan(0);
          expect(Array.isArray(item.prompt.options), 'choice: варианты ответа').toBe(true);
        }

        if (Array.isArray(item.prompt.options)) {
          const options = item.prompt.options;
          expect(options.length, 'вариантов ответа — от двух до четырёх').toBeGreaterThanOrEqual(2);
          expect(options.length).toBeLessThanOrEqual(4);
          const lowered = options.map((option) => String(option).toLowerCase());
          expect(new Set(lowered).size, 'варианты ответа не повторяются').toBe(lowered.length);
        }
      }

      // ── Набор собран на НАШИХ лексемах ──────────────────────────
      const ownItems = daily.items.filter((item) => ownById.has(item.lexemeId));
      expect(
        ownItems.length,
        'в наборе дня должны быть задания на наших лексемах (свежие слова с карточками в работе)',
      ).toBeGreaterThanOrEqual(own.length);

      for (const lexeme of own) {
        expect(
          ownItems.some((item) => item.lexemeId === lexeme.id),
          `у нашей лексемы «${lexeme.text}» должно быть задание`,
        ).toBe(true);
      }

      // Три рецепта v1 на четырёх словах дают все три примитива: набор не
      // сводится к одному типу упражнений.
      const ownRenderers = ownItems.map((item) => item.renderer);
      for (const renderer of ['mask', 'order', 'choice'] as const) {
        expect(ownRenderers, `среди наших заданий есть примитив ${renderer}`).toContain(renderer);
      }

      // ── В prompt нет правильного ответа (по нашим данным) ───────
      for (const item of ownItems) {
        const lexeme = ownById.get(item.lexemeId)!;
        const answer = lexeme.text.toLowerCase();

        // Подсказка — перевод, а не слово: словом подсказка выдала бы ответ.
        // У `mask` и `order` подсказка обязательна и равна переводу лексемы;
        // у `choice` её нет намеренно — вопрос уже содержит перевод
        // («Как это по-английски: «…»?»), дублировать его в подсказке незачем.
        if (item.renderer === 'mask' || item.renderer === 'order') {
          expect(item.prompt.hint, `подсказка — перевод лексемы «${lexeme.text}»`).toBe(
            lexeme.translation,
          );
        } else {
          expect(
            item.prompt.hint === undefined || item.prompt.hint !== lexeme.translation,
            `в задании choice подсказка «${lexeme.text}» не должна дублировать перевод из вопроса`,
          ).toBe(true);
        }

        if (item.renderer === 'mask') {
          // Пропуск вырезан: в оставшемся тексте целевого слова нет.
          const rest = `${item.prompt.before} ${item.prompt.after}`.toLowerCase();
          expect(rest, 'в тексте с пропуском не должно остаться целевого слова').not.toContain(
            answer,
          );
          // А среди вариантов — есть (правильный вариант один из четырёх).
          expect(
            item.prompt.options!.map((option) => option.toLowerCase()),
            'целевое слово есть среди вариантов',
          ).toContain(answer);
        }

        if (item.renderer === 'order') {
          // Слова перемешаны: исходный порядок предложения не отдан.
          expect(
            normalizePhrase(item.prompt.words!.join(' ')),
            'слова предложения должны быть перемешаны',
          ).not.toBe(normalizePhrase(lexeme.context));
          expect(
            item.prompt.words!.length,
            'в задании столько же слов, сколько в предложении лексемы',
          ).toBe(lexeme.context.split(' ').filter(Boolean).length);
        }

        if (item.renderer === 'choice') {
          // Вопрос — про перевод (по-русски), английского слова в нём нет.
          expect(item.prompt.question).toContain(lexeme.translation);
          expect(
            item.prompt.question!.toLowerCase(),
            'в вопросе не должно быть самого английского слова',
          ).not.toContain(answer);
          expect(
            item.prompt.options!.map((option) => option.toLowerCase()),
            'правильный вариант есть среди вариантов перевода',
          ).toContain(answer);
        }
      }

      // ── Набор детерминирован в рамках дня ──────────────────────
      // Задания не хранятся в БД: они пересобираются по `date` + лексема, и
      // повторный запрос в тот же день обязан дать тот же набор (тот же itemId
      // и тот же порядок) — иначе `attempt` не нашёл бы эталон.
      const dailyAgain = await getDaily(token);
      expect(dailyAgain.items.map((item) => item.itemId), 'повторный /daily — тот же набор').toEqual(
        daily.items.map((item) => item.itemId),
      );
      expect(dailyAgain.date).toBe(daily.date);

      // ── Валидация тела попытки: 400 на битое тело ───────────────
      const startedAt = new Date().toISOString();
      const firstItemId = ownItems[0].itemId;
      const badBodies: Array<{ name: string; body: Record<string, unknown> }> = [
        {
          name: 'attemptId не uuid',
          body: { attemptId: 'not-a-uuid', startedAt, answers: [{ itemId: firstItemId, answer: 'x' }] },
        },
        {
          name: 'attemptId пустой',
          body: { attemptId: '', startedAt, answers: [{ itemId: firstItemId, answer: 'x' }] },
        },
        {
          name: 'attemptId отсутствует',
          body: { startedAt, answers: [{ itemId: firstItemId, answer: 'x' }] },
        },
        {
          name: 'answers не массив',
          body: { attemptId: randomUUID(), startedAt, answers: 'not-an-array' },
        },
        {
          name: 'answers пустой',
          body: { attemptId: randomUUID(), startedAt, answers: [] },
        },
        {
          name: 'неизвестный itemId',
          body: {
            attemptId: randomUUID(),
            startedAt,
            answers: [{ itemId: randomUUID(), answer: 'x' }],
          },
        },
      ];

      for (const { name, body } of badBodies) {
        const res = await postAttempt(token, body);
        expect(res.status, `${name} → 400`).toBe(400);
        // Сообщение — по-русски (его показывает экран упражнений), а не «Bad Request».
        const message = JSON.stringify(res.data?.message ?? res.data ?? '');
        expect(message, `${name}: сообщение об ошибке по-русски`).toMatch(/[А-Яа-яЁё]/);
        // Разбора в отказе нет: 400 это «нельзя», а не «вот результат».
        expect(res.data).not.toHaveProperty('results');
      }

      // ── Попытка 1: все ответы неверные ─────────────────────────
      // `startedAt` — момент начала попытки (по нему сервер понимает, за какой
      // день пересобирать набор), `attemptId` — ключ идемпотентности.
      const wrongBody = {
        attemptId: randomUUID(),
        startedAt,
        answers: ownItems.map((item) => ({ itemId: item.itemId, answer: WRONG_ANSWER })),
      };

      const wrongRes = await postAttempt(token, wrongBody);
      expect(wrongRes.status, 'POST /exercises/attempt → 201').toBe(201);
      const failed = wrongRes.data;

      expect(failed.total, 'проверены все присланные задания').toBe(ownItems.length);
      expect(failed.results).toHaveLength(ownItems.length);
      expect(failed.correct, 'все ответы заведомо неверные').toBe(0);
      expect(failed.percent, 'ноль верных — ноль процентов').toBe(0);

      const expectedByItem = new Map<string, string>();
      for (const [index, result] of failed.results.entries()) {
        // Порядок результатов повторяет порядок ответов: экран показывает
        // разбор в том же порядке, в котором шли задания.
        expect(result.itemId).toBe(ownItems[index].itemId);
        expect(result.correct, 'неверный ответ не засчитан').toBe(false);
        // Эталон приходит только здесь — после ответа (это и есть источник
        // правильных ответов для следующих попыток).
        expect(typeof result.expected).toBe('string');
        expect(result.expected.trim().length, 'эталон не пустой').toBeGreaterThan(0);
        expectedByItem.set(result.itemId, result.expected);
      }

      // ── Идемпотентность: тот же attemptId → тот же результат ────
      const replay = await postAttempt(token, wrongBody);
      expect(replay.status, 'повторная отправка той же попытки').toBe(201);
      expect(replay.data, 'повтор возвращает записанный разбор один в один').toEqual(failed);

      // И даже с другими ответами: попытка уже записана, перепроверки нет.
      const replayWithOtherAnswers = await postAttempt(token, {
        ...wrongBody,
        answers: ownItems.map((item) => ({
          itemId: item.itemId,
          answer: expectedByItem.get(item.itemId)!,
        })),
      });
      expect(replayWithOtherAnswers.status).toBe(201);
      expect(
        replayWithOtherAnswers.data,
        'ключ идемпотентности — attemptId: записанный результат не пересчитывается',
      ).toEqual(failed);

      // ── Попытка 2: те же задания с эталонами ────────────────────
      // `attemptId` другой — это уже новая попытка (иначе сервер вернул бы
      // записанный результат и 100 % не проверились бы).
      const correctRes = await postAttempt(token, {
        attemptId: randomUUID(),
        startedAt: new Date(Date.now() + 60_000).toISOString(),
        answers: ownItems.map((item) => ({
          itemId: item.itemId,
          answer: expectedByItem.get(item.itemId)!,
        })),
      });
      expect(correctRes.status, 'POST /exercises/attempt с эталонами').toBe(201);
      const okAttempt = correctRes.data;

      expect(okAttempt.total).toBe(ownItems.length);
      expect(okAttempt.correct, 'все ответы — эталоны из разбора').toBe(okAttempt.total);
      expect(okAttempt.percent, 'все верные → 100 процентов').toBe(100);
      for (const result of okAttempt.results) {
        expect(result.correct, `эталон ${result.itemId} должен быть принят`).toBe(true);
        expect(result.expected).toBe(expectedByItem.get(result.itemId));
      }

      // `order` принимает правильный порядок слов: эталон такого задания —
      // предложение из `lexemes.context` целиком.
      const orderOwn = ownItems.filter((item) => item.renderer === 'order');
      expect(orderOwn.length, 'среди наших заданий есть перестановка слов').toBeGreaterThan(0);
      for (const item of orderOwn) {
        const result = okAttempt.results.find((entry) => entry.itemId === item.itemId);
        expect(result?.correct, 'order принимает правильный порядок слов').toBe(true);
        expect(normalizePhrase(result!.expected)).toBe(
          normalizePhrase(ownById.get(item.lexemeId)!.context),
        );
      }

      // ── Мягкая проверка ────────────────────────────────────────
      // Регистр, лишние пробелы и финальная пунктуация — оформление, а не
      // ответ (`normalizeAnswer`/`isAnswerCorrect`, как у мини-отработок).
      const softRes = await postAttempt(token, {
        attemptId: randomUUID(),
        startedAt,
        answers: ownItems.map((item) => ({
          itemId: item.itemId,
          // «  THE SILENT ZEPPELIN ...  . » — верхний регистр, тройные пробелы,
          // точка в конце и пробелы по краям.
          answer: `  ${expectedByItem.get(item.itemId)!.toUpperCase().split(' ').join('   ')}.  `,
        })),
      });
      expect(softRes.status, 'POST /exercises/attempt с «грязным» оформлением').toBe(201);
      expect(
        softRes.data.correct,
        'регистр, лишние пробелы и финальная точка — не ошибка',
      ).toBe(ownItems.length);
      expect(softRes.data.percent).toBe(100);

      // ── `order` сравнивается по последовательности слов ─────────
      // Тот же набор слов в обратном порядке — ошибка (а не «все слова на
      // месте»): иначе перестановку можно было бы сдать наугад.
      const orderItem = orderOwn[0];
      const orderExpected = expectedByItem.get(orderItem.itemId)!;
      const reversed = orderExpected.split(' ').reverse().join(' ');
      expect(reversed, 'обратный порядок слов отличается от эталона').not.toBe(orderExpected);

      const reversedRes = await postAttempt(token, {
        attemptId: randomUUID(),
        startedAt,
        answers: [{ itemId: orderItem.itemId, answer: reversed }],
      });
      expect(reversedRes.status).toBe(201);
      expect(reversedRes.data.total, 'проверено ровно одно задание').toBe(1);
      expect(
        reversedRes.data.results[0].correct,
        'переставленные слова — ошибка, порядок важен',
      ).toBe(false);
      expect(reversedRes.data.percent).toBe(0);
      // Эталон в разборе — исходное предложение, а не перестановка.
      expect(reversedRes.data.results[0].expected).toBe(orderExpected);

      // ── Попытка по одному заданию тоже законна ─────────────────
      // Экран может отправить частичный набор (владелец не дошёл до конца):
      // total считается по присланным ответам, а не по всему набору дня.
      const singleRes = await postAttempt(token, {
        attemptId: randomUUID(),
        startedAt,
        answers: [{ itemId: firstItemId, answer: expectedByItem.get(firstItemId)! }],
      });
      expect(singleRes.status).toBe(201);
      expect(singleRes.data.total).toBe(1);
      expect(singleRes.data.correct).toBe(1);
      expect(singleRes.data.percent).toBe(100);
    } finally {
      // Настройки и словарь — данные владельца: возвращаем ровно то, что было.
      await cleanupMarked(token, marker);
      await patchNewPerDay(token, originalNewPerDay);
    }
  });
});

/* ═══════════════════════ пустой словарь ═══════════════════════ */

test.describe('Упражнения: пустой словарь (API)', () => {
  /**
   * `no_lexemes` — не ошибка, а «словарь пуст, упражнений не будет» (`items: []`,
   * без 500).
   *
   * ОГОВОРКА. Приложение однопользовательское: словарь не привязан к `userId`,
   * поэтому «пустой словарь» на dev-БД с лексикой владельца не воспроизвести —
   * удалять чужие слова тест не вправе. Ветка `no_lexemes` выполняется, когда
   * словарь действительно пуст (свежая БД / после `db:reset`), а на заполненном
   * словаре проверяется инвариант контракта: `no_lexemes` бывает только вместе с
   * пустым `items`, и в ответе нет ничего, кроме `date`/`items`/`reason`.
   */
  test('на пустом словаре /daily отвечает reason: no_lexemes и items: [], а не 500', async () => {
    const token = await getAdminToken();

    const res = await axios.get<ExerciseDailySet>('/exercises/daily', {
      ...API,
      headers: authHeaders(token),
    });
    // Пустой словарь — не ошибка сервера.
    expect(res.status, 'GET /exercises/daily не должен падать на пустом словаре').toBe(200);
    const daily = res.data as ExerciseDailySet;

    expect(daily.date).toMatch(DATE_RE);
    expect(Array.isArray(daily.items)).toBe(true);
    expect(daily.items.length).toBeLessThanOrEqual(DAILY_MAX);

    const dictionary = await listLexemes(token, 'limit=1');

    if (dictionary.total === 0) {
      // Словарь пуст — ровно этот случай и описан в контракте.
      expect(daily.items, 'без лексики заданий нет').toEqual([]);
      expect(daily.reason, 'причина пустого набора — no_lexemes').toBe('no_lexemes');
    } else {
      // Словарь владельца не пуст: `no_lexemes` в ответе быть не может, а если
      // он всё же пришёл — набор обязан быть пустым (инвариант контракта).
      if (daily.reason !== undefined) {
        expect(daily.reason, 'единственная причина пустого набора — no_lexemes').toBe(
          'no_lexemes',
        );
        expect(daily.items).toEqual([]);
      }
      // Заданий не больше, чем слов в словаре (одна лексема — максимум два
      // задания), и каждое ссылается на существующую лексему.
      expect(daily.items.length, 'на одно слово — не больше двух заданий').toBeLessThanOrEqual(
        dictionary.total * 2,
      );
    }
  });
});
