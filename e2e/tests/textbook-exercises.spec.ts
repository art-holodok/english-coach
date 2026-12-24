import { test, expect } from '../fixtures';
import axios from 'axios';
import { randomUUID } from 'node:crypto';
import {
  FAKE_LLM_SETUP_HINT,
  startFakeLlm,
  type FakeLlm,
  type FakeTextbookReply,
} from './helpers/fake-llm';

// Учебниковые упражнения (D32, этап 10.2a, `tasks/todo/10.2a_textbook_exercises_backend.md`):
// владелец вставляет текст упражнения из Мёрфи, модель разбирает его в черновик,
// упражнение сохраняется в библиотеку, ученик проходит его с проверкой на сервере.
//
// Только API (axios против `E2E_API_URL`): экрана у библиотеки ещё нет (он в
// задаче 10.2b), а весь контракт — разбор, CRUD, проверка попытки и вклад в
// «План» — живёт на бэкенде (`apps/backend/src/textbook/`). Браузер здесь не
// нужен, поэтому спек работает и при `E2E_USE_BROWSER=false` (фикстура
// `connectedPage` не запрашивается).
//
// Что проверяем:
//   * закрытость: все ручки `/api/textbook-exercises/*` без JWT — 401, и
//     анонимный `parse` не зовёт модель (не жжёт токены владельца);
//   * `POST /parse` — 400 на пустой/слишком длинный текст (модель при этом не
//     зовётся), 200 с черновиком `{ title, source, instruction, bank, items }`
//     при фейковой модели (`helpers/fake-llm.ts`, сценарий `textbook_parse`),
//     `bank: null` без банка слов, пост-обработка странного ответа модели
//     (`normalizeParsedDraft`: лимиты, `segments = answers + 1`, непустые эталоны,
//     `alternatives` без дублей/пустых), `502 llm_invalid_json` на ответ не по
//     формату и на JSON без единого валидного пункта; черновик **не сохраняется**;
//   * CRUD библиотеки: `POST /` (201, с эталонами, `bank: null`/пустой ⇒ `kind:
//     typing`, id пунктов → `i1..iN`), `GET /` (список со статистикой попыток:
//     `itemsCount`/`blanksCount`/`attemptsCount`/`bestPercent`/`lastAttemptAt`,
//     свежие сверху, ≤ 100), `GET /:id` — **без** `answers`/`alternatives`,
//     `GET /:id/manage` — с ними, `PATCH` (частично, русские 400), `DELETE`
//     (200 `{ ok, id }`, физически уносит попытки), `404 textbook_not_found` на
//     чужое/удалённое;
//   * `POST /:id/attempt` — проверка только на сервере: нормализация (регистр,
//     пробелы, `ё→е`, типографский апостроф), `alternatives`, пустой/неполный
//     ответ — неверный пропуск (не 400), неизвестный `itemId` → 400, `expected`
//     приходит только в разборе попытки, идемпотентность по `attemptId` (повтор
//     возвращает записанный разбор и не плодит строки/счётчики);
//   * вклад в «План»: попытка — `+2` в модуль `exercises` за сегодня
//     (`TEXTBOOK_ATTEMPT_POINTS`), удаление упражнения уносит этот вклад
//     (попытки удалены физически).
//
// МОДЕЛЬНЫЕ СЦЕНАРИИ. Разбор текста моделью проверяется на стенде, направленном
// на фейковый провайдер (`helpers/fake-llm.ts`, промпт узнаётся по роли «Ты —
// методист, разбери текст упражнения английской грамматики в JSON», вариант
// ответа переключается `setTextbookReply()`). Если стенд туда не направлен,
// модельные тесты честно пропускаются с `FAKE_LLM_SETUP_HINT`, а деградация
// (429/502/503 с русским текстом, не 500) проверяется отдельно — на живом стенде
// без ключа.
//
// ПОЧЕМУ ДЕЛЬТЫ, А НЕ АБСОЛЮТНЫЕ ЧИСЛА. Интенсивность «Плана» считается по
// существующим таблицам владельца (`exercise_attempts`, `textbook_attempts`,
// `reviews`, `essays`, …), и удалить чужие строки через API нельзя. Поэтому перед
// действием снимается база, а после — проверяется прибавка ровно на вес попытки
// (как в `planner.spec.ts`). Свои попытки уходят вместе со своим упражнением:
// `DELETE /:id` удаляет их физически — вклад в «План» возвращается к базе.
//
// УБОРКА. Каждый тест убирает своё упражнение в `finally` (по сохранённому id),
// а `afterAll` — всё, что осталось в `createdExercises` (если тест убит
// таймаутом). Упражнение уносит и свои попытки, поэтому мусора в БД не остаётся.
//
// Адреса и креды — как в `basic.spec.ts` / `exercises.spec.ts`. В окружении
// агента заданы http(s)_proxy, поэтому для localhost-API прокси отключаем явно
// (иначе 503 от гейтвея).

const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

/** Уникальный хвост прогона: наши упражнения не путаются с чужими. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;

/** Коды ответа ручек модели: 200 или честная деградация шлюза (не 500). */
const LLM_OK_OR_DEGRADED = [200, 429, 502, 503] as const;

/** Коды шлюза к модели, которые ручка `parse` маппит в HTTP. */
const LLM_ERROR_CODES = [
  'llm_unavailable',
  'llm_model_unavailable',
  'llm_budget_exceeded',
  'llm_invalid_json',
  'llm_paid_model_forbidden',
] as const;

/** Лимиты контракта (`textbook.contract.ts`) — те же числа, что в DTO. */
const TEXTBOOK_TEXT_MAX = 20_000;
const TEXTBOOK_ITEMS_MAX = 60;
const TEXTBOOK_BLANKS_PER_ITEM_MAX = 6;
const TEXTBOOK_BANK_MAX = 40;
const TEXTBOOK_TITLE_MAX = 200;

/** Ответ, которого заведомо нет среди эталонов (попытка должна быть неверной). */
const WRONG_ANSWER = 'definitely not the right answer for this exercise';

/**
 * Текст упражнения, который «вставляет владелец».
 *
 * Маркер прогона внутри текста: он уходит в промпт модели целиком, поэтому по
 * нему видно, что до модели доехал именно вставленный текст (см. `fake.hits`).
 */
const TEXTBOOK_SAMPLE_TEXT = [
  `Murphy Unit 5. Present simple. E2E-MURPHY-5-${RUN_ID}`,
  'Вставьте глагол в правильной форме.',
  '1. I ___ to school every day.',
  '2. She ___ to school by bus and ___ her homework in the evening.',
  '3. ___ my brother on Sundays.',
  'Слова для вставки: go, goes, watch, watches.',
].join('\n');

/* ───────────────────────── типы ответов API ───────────────────────── */

type TextbookKind = 'bank' | 'typing';

/** Пункт упражнения с эталонами (ответ `POST /`, `PATCH /:id`, `GET /:id/manage`). */
interface TextbookItem {
  id: string;
  segments: string[];
  answers: string[];
  alternatives?: string[][];
}

/** Черновик разбора текста моделью (`POST /parse`) — та же форма, что тело `POST /`. */
interface TextbookDraft {
  title: string;
  source: string | null;
  instruction: string | null;
  bank: string[] | null;
  items: TextbookItem[];
}

/** Пункт для прохождения (`GET /:id`) — без эталонов и альтернатив. */
interface TextbookItemView {
  id: string;
  segments: string[];
}

/** Деталь для прохождения (`GET /:id`). */
interface TextbookExerciseView {
  id: number;
  title: string;
  source: string | null;
  instruction: string | null;
  kind: TextbookKind;
  bank: string[] | null;
  items: TextbookItemView[];
}

/** Деталь с эталонами (`POST /`, `PATCH /:id`, `GET /:id/manage`). */
interface TextbookExerciseManaged extends Omit<TextbookExerciseView, 'items'> {
  items: TextbookItem[];
}

/** Строка списка (`GET /`). */
interface TextbookSummary {
  id: number;
  title: string;
  source: string | null;
  instruction: string | null;
  kind: TextbookKind;
  itemsCount: number;
  blanksCount: number;
  attemptsCount: number;
  bestPercent: number | null;
  lastAttemptAt: string | null;
}

interface TextbookList {
  items: TextbookSummary[];
}

/** Разбор одного пропуска в попытке: что ввели, верно ли и эталон. */
interface TextbookBlankResult {
  index: number;
  given: string;
  correct: boolean;
  expected: string;
}

/** Разбор одного пункта в попытке. */
interface TextbookItemResult {
  itemId: string;
  correct: boolean;
  answers: TextbookBlankResult[];
}

/** Ответ `POST /:id/attempt`. */
interface TextbookAttemptResult {
  attemptId: string;
  correct: number;
  total: number;
  percent: number;
  items: TextbookItemResult[];
}

/** День «Плана» в объёме, нужном для дельты модуля `exercises`. */
interface PlannerDay {
  date: string;
  intensity: number;
  seconds: number;
  byModule: Record<string, number>;
}

interface PlannerStats {
  today: { date: string; intensity: number; seconds: number; goalIntensity: number };
  days: PlannerDay[];
}

/**
 * Тело отказа ручек (`BadRequestException`/`NotFoundException`/`HttpException`):
 * `code` есть у ошибок сервиса и шлюза, `message` — строка или массив строк
 * (`class-validator`), отсюда `unknown`.
 */
interface ApiErrorBody {
  code?: string;
  message?: unknown;
}

/* ───────────────────────── общее состояние прогона ───────────────────────── */

let token: string;
let fake: FakeLlm;
/** Backend направлен на наш фейковый провайдер (см. `FAKE_LLM_SETUP_HINT`). */
let wired = false;

/** Упражнения теста: убираются в `afterAll`, даже если тест упал. */
const createdExercises: number[] = [];

/** Запомнить id упражнения для уборки (возвращает его же — удобно в `const id = track(…)`). */
function track(id: unknown): number {
  const value = Number(id);
  if (Number.isInteger(value) && value > 0 && !createdExercises.includes(value)) {
    createdExercises.push(value);
  }
  return value;
}

/**
 * Убрать упражнения теста. Упражнение уносит и свои попытки (`DELETE /:id`),
 * поэтому мусора в БД не остаётся. Ошибки уборки глушим намеренно: она не должна
 * маскировать настоящую причину падения.
 */
async function cleanup(): Promise<void> {
  if (!token) return;
  for (const id of [...createdExercises]) {
    try {
      await deleteExercise(token, id);
    } catch {
      // Уже удалено (например, тест `DELETE` удалил сам) — убирать нечего.
    }
  }
  createdExercises.length = 0;
}

/* ───────────────────────── общие помощники ───────────────────────── */

async function getAdminToken(): Promise<string> {
  const res = await axios.post('/auth/login', { login: ADMIN_LOGIN, password: ADMIN_PASSWORD }, API);
  expect(res.status, 'POST /auth/login').toBe(200);
  expect(typeof res.data?.access_token).toBe('string');
  return res.data.access_token as string;
}

function authHeaders(value: string) {
  return { Authorization: `Bearer ${value}` };
}

/**
 * Текст ошибки ответа одной строкой.
 *
 * `class-validator` отдаёт `message` массивом строк, сам сервис — строкой; для
 * проверки «сообщение по-русски» приводим всё к одному виду.
 */
function errorText(data: unknown): string {
  const message = (data as { message?: unknown } | null)?.message;
  if (Array.isArray(message)) return message.map(String).join('; ');
  return typeof message === 'string' ? message : '';
}

/** Русское сообщение об ошибке: в теле есть кириллица, а не только код. */
function expectRussianMessage(data: unknown, label: string): void {
  const text = errorText(data);
  expect(text, `${label}: сообщение об ошибке должно быть текстом`).not.toBe('');
  expect(text, `${label}: сообщение по-русски («${text}»)`).toMatch(/[А-Яа-яЁё]/);
}

/** Округление до десятых — как `roundIntensity` в `planner.intensity.ts`. */
function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Сколько раз модель звали именно на разбор упражнения (все варианты сценария).
 *
 * Считаем по `hits`, а не `count()`: в общем фейке могли отметиться фоновые
 * вызовы других ручек (дистилляция сочинений), и абсолютный счётчик был бы не
 * про `parse`.
 */
function textbookParseCalls(): number {
  return (fake?.hits ?? []).filter((hit) => hit.scenario.startsWith('textbook_parse')).length;
}

function setTextbookReply(reply: FakeTextbookReply): void {
  fake.setTextbookReply(reply);
}

/* ───────────────────────── ручки API ───────────────────────── */

function parseText(value: string, text: string) {
  return axios.post<TextbookDraft & ApiErrorBody>(
    '/textbook-exercises/parse',
    { text },
    { ...API, headers: authHeaders(value), timeout: 90_000 },
  );
}

function listExercises(value: string) {
  return axios.get<TextbookList & ApiErrorBody>('/textbook-exercises', {
    ...API,
    headers: authHeaders(value),
  });
}

function createExercise(value: string, body: unknown) {
  return axios.post<TextbookExerciseManaged & ApiErrorBody>('/textbook-exercises', body, {
    ...API,
    headers: authHeaders(value),
  });
}

function getExercise(value: string, id: number) {
  return axios.get<TextbookExerciseView & ApiErrorBody>(`/textbook-exercises/${id}`, {
    ...API,
    headers: authHeaders(value),
  });
}

function getManage(value: string, id: number) {
  return axios.get<TextbookExerciseManaged & ApiErrorBody>(`/textbook-exercises/${id}/manage`, {
    ...API,
    headers: authHeaders(value),
  });
}

function patchExercise(value: string, id: number, body: unknown) {
  return axios.patch<TextbookExerciseManaged & ApiErrorBody>(`/textbook-exercises/${id}`, body, {
    ...API,
    headers: authHeaders(value),
  });
}

function deleteExercise(value: string, id: number) {
  return axios.delete<{ ok?: boolean; id?: number } & ApiErrorBody>(`/textbook-exercises/${id}`, {
    ...API,
    headers: authHeaders(value),
  });
}

function postAttempt(value: string, id: number, body: unknown) {
  return axios.post<TextbookAttemptResult & ApiErrorBody>(
    `/textbook-exercises/${id}/attempt`,
    body,
    { ...API, headers: authHeaders(value) },
  );
}

/* ───────────────────────── «План» ───────────────────────── */

async function getStats(value: string): Promise<PlannerStats> {
  const res = await axios.get<PlannerStats>('/planner/stats', {
    ...API,
    headers: authHeaders(value),
  });
  expect(res.status, 'GET /planner/stats').toBe(200);
  return res.data as PlannerStats;
}

/** Сегодняшний день в окне `days` — последний элемент (дни идут по возрастанию). */
function todayDay(stats: PlannerStats): PlannerDay {
  return stats.days[stats.days.length - 1];
}

/** Вклад сегодняшнего дня в модуль `exercises` (баллы `exercise_attempts` + `textbook_attempts`). */
async function exercisesPointsToday(value: string): Promise<number> {
  const stats = await getStats(value);
  return Number(todayDay(stats).byModule.exercises ?? 0);
}

/* ───────────────────────── свои данные ───────────────────────── */

/**
 * Черновик нашего упражнения: два пункта, один с альтернативами.
 *
 * `id` пунктов намеренно «грязные» (`own-1`, `own-2`): сервер обязан
 * перенумеровать их в `i1..iN` (`parseStrictItems`), присланный id не хранится.
 */
function ownDraft(marker: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: `Учебниковое ${marker}`,
    source: 'Murphy Unit 5',
    instruction: 'Вставьте глагол в правильной форме.',
    bank: ['go', 'goes', 'watch'],
    items: [
      {
        id: 'own-1',
        segments: ['I ', ' to school every day.'],
        answers: ['go'],
        alternatives: [['go', 'goes']],
      },
      { id: 'own-2', segments: ['She ', ' her homework in the evening.'], answers: ['does'] },
    ],
    ...overrides,
  };
}

/**
 * Пункты «упражнения на проверку» (`POST /:id/attempt`): шесть пропусков, каждый
 * — про своё правило нормализации или про альтернативу.
 *
 *  - `i1` — регистр и пробелы (`'  GO  '` → `go`) плюс допустимый вариант `goes`;
 *  - `i2` — два пропуска: альтернатива `do` (эталон `does`) и эталон `goes`;
 *  - `i3` — пустой ответ: неверный пропуск, а не `400`;
 *  - `i4` — `ё → е`, регистр и схлопывание пробелов (`'  ВСЕ   ЕЩЕ  '` → `все еще`,
 *    эталон `'всё ещё'`): переводное упражнение Мёрфи, где ответ — русская фраза;
 *  - `i5` — типографский апостроф (`Doesn’t` → `doesn't`).
 */
function attemptItems(): Array<Record<string, unknown>> {
  return [
    {
      segments: ['I ', ' to school every day.'],
      answers: ['go'],
      alternatives: [['go', 'goes']],
    },
    {
      segments: ['She ', ' her homework and ', ' to bed late.'],
      answers: ['does', 'goes'],
      alternatives: [['does', 'do'], ['goes']],
    },
    {
      segments: ['He ', ' a doctor.'],
      answers: ['is'],
    },
    {
      segments: ['Я ', ' не решил это упражнение.'],
      answers: ['всё ещё'],
    },
    {
      segments: ['He ', ' like coffee.'],
      answers: ["doesn't"],
    },
  ];
}

/* ───────────────────────── пролог / эпилог ───────────────────────── */

test.beforeAll(async () => {
  fake = await startFakeLlm();
  token = await getAdminToken();

  // Проба: направлен ли стенд на фейковый провайдер. `parse` ничего не
  // сохраняет (черновик), поэтому побочных эффектов у пробы нет.
  await parseText(token, TEXTBOOK_SAMPLE_TEXT);
  wired = textbookParseCalls() > 0;
});

test.afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await fake?.close();
  }
});

/* ═══════════════════════ закрытость (без JWT) ═══════════════════════ */

test.describe('Учебниковые упражнения: закрытость без JWT (API)', () => {
  test('ручки /api/textbook-exercises недоступны без токена и не отдают ни упражнений, ни эталонов', async () => {
    // Текст упражнения и ответы ученика — личные данные владельца, а `parse`
    // к тому же тратит токены модели. Поэтому под JWT — все ручки контроллера.
    const requests: Array<{
      method: 'get' | 'post' | 'patch' | 'delete';
      path: string;
      data?: Record<string, unknown>;
    }> = [
      { method: 'post', path: '/textbook-exercises/parse', data: { text: 'I ___ to school.' } },
      { method: 'get', path: '/textbook-exercises' },
      { method: 'post', path: '/textbook-exercises', data: {} },
      { method: 'get', path: '/textbook-exercises/1' },
      { method: 'get', path: '/textbook-exercises/1/manage' },
      { method: 'patch', path: '/textbook-exercises/1', data: {} },
      { method: 'delete', path: '/textbook-exercises/1' },
      { method: 'post', path: '/textbook-exercises/1/attempt', data: {} },
    ];

    const modelCallsBefore = textbookParseCalls();

    for (const request of requests) {
      const res = await axios.request({
        ...API,
        method: request.method,
        url: request.path,
        data: request.data,
      });
      const label = `${request.method.toUpperCase()} /api${request.path}`;

      expect(res.status, `${label} без токена — 401`).toBe(401);
      // В отказе нет ни упражнений, ни пунктов/эталонов — 401 это «нельзя», а не «вот данные».
      expect(res.data, `${label} без токена не раскрывает список`).not.toHaveProperty('items');
      expect(res.data, `${label} без токена не раскрывает банк`).not.toHaveProperty('bank');
      expect(JSON.stringify(res.data ?? ''), `${label}: в отказе нет ни пунктов, ни эталонов`).not.toContain(
        'segments',
      );
    }

    // Модель на анонимный `parse` не звалась: гард срабатывает до контроллера.
    expect(textbookParseCalls(), 'анонимный parse не зовёт модель').toBe(modelCallsBefore);

    // Мусорный токен — тоже 401 (не 500): подпись проверяется до обращения к БД.
    const junk = await axios.get('/textbook-exercises', {
      ...API,
      headers: { Authorization: 'Bearer not-a-jwt' },
    });
    expect(junk.status, 'мусорный токен — 401').toBe(401);
  });
});

/* ═══════════════════════ разбор текста моделью (POST /parse) ═══════════════════════ */

test.describe('Учебниковые упражнения: разбор текста моделью (API)', () => {
  // Каждый тест мог переключить ответ фейка — возвращаем умолчание, даже если
  // тест упал (как `setPlanReply` в `planner-plan.spec.ts`).
  test.afterEach(() => {
    fake?.setTextbookReply('ok');
  });

  test('POST /parse: пустой и слишком длинный текст — 400 по-русски, модель не зовётся', async () => {
    const modelCallsBefore = textbookParseCalls();

    const empty = await parseText(token, '   ');
    expect(empty.status, 'пустой текст — 400').toBe(400);
    expectRussianMessage(empty.data, 'пустой текст parse');

    const long = await parseText(token, 'a'.repeat(TEXTBOOK_TEXT_MAX + 1));
    expect(long.status, 'текст длиннее 20 000 символов — 400').toBe(400);
    expectRussianMessage(long.data, 'длинный текст parse');

    const missing = await axios.post(
      '/textbook-exercises/parse',
      {},
      { ...API, headers: authHeaders(token) },
    );
    expect(missing.status, 'без поля text — 400').toBe(400);
    expectRussianMessage(missing.data, 'parse без text');

    // Битое тело отсекает валидация DTO — до модели запрос не доходит.
    expect(textbookParseCalls(), 'на битом теле модель не звали').toBe(modelCallsBefore);
  });

  test('без модели POST /parse деградирует в 429/502/503 с русским текстом, а не 500', async () => {
    test.skip(wired, 'стенд направлен на фейковый провайдер — эта ветка не воспроизводится');
    test.setTimeout(120_000);

    const res = await parseText(token, TEXTBOOK_SAMPLE_TEXT);

    expect(
      LLM_OK_OR_DEGRADED as readonly number[],
      `parse вернул ${res.status}: ${JSON.stringify(res.data).slice(0, 300)}`,
    ).toContain(res.status);

    if (res.status !== 200) {
      // Код шлюза — для отладки, текст — для человека; черновика при отказе нет.
      expect(LLM_ERROR_CODES as readonly string[], 'код шлюза в теле отказа').toContain(
        String(res.data.code),
      );
      expectRussianMessage(res.data, 'деградация parse');
      expect(res.data, 'при отказе черновика нет — пунктов не появилось').not.toHaveProperty(
        'items',
      );
      expect(res.data, 'при отказе черновика нет — банка не появилось').not.toHaveProperty('bank');
    }
  });

  test('POST /parse с фейковой моделью: черновик { title, source, instruction, bank, items } и ничего не сохраняет', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);

    const listBefore = await listExercises(token);
    expect(listBefore.status, 'GET /textbook-exercises до разбора').toBe(200);

    const res = await parseText(token, TEXTBOOK_SAMPLE_TEXT);
    expect(res.status, 'parse с фейковой моделью — 200').toBe(200);

    const draft = res.data as TextbookDraft;

    // Форма черновика — ровно пять полей контракта (ничего лишнего).
    expect(Object.keys(draft).sort(), 'поля черновика').toEqual([
      'bank',
      'instruction',
      'items',
      'source',
      'title',
    ]);
    expect(draft.title, 'заголовок из ответа модели').toBe('Present simple: вставьте глагол');
    expect(draft.source, 'источник из ответа модели').toBe('Murphy Unit 5');
    expect(String(draft.instruction ?? '').trim().length, 'задание словами не пустое').toBeGreaterThan(0);
    expect(draft.bank, 'банк слов из текста — массив строк').toEqual([
      'go',
      'goes',
      'watch',
      'watches',
    ]);

    // Пункты — как их вернула модель: id `i1..iN`, пропуски и альтернативы на месте.
    expect(draft.items, 'пункты из ответа модели').toEqual([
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
    ]);

    // Инварианты контракта: segments = answers + 1, эталоны не пустые.
    expect(draft.items.length, 'пунктов 1..60').toBeGreaterThanOrEqual(1);
    expect(draft.items.length).toBeLessThanOrEqual(TEXTBOOK_ITEMS_MAX);
    for (const item of draft.items) {
      expect(item.id, 'id пункта — по порядку').toMatch(/^i\d+$/);
      expect(item.answers.length, `пункт ${item.id}: пропусков 1..6`).toBeGreaterThanOrEqual(1);
      expect(item.answers.length).toBeLessThanOrEqual(TEXTBOOK_BLANKS_PER_ITEM_MAX);
      expect(item.segments.length, `пункт ${item.id}: segments = answers + 1`).toBe(
        item.answers.length + 1,
      );
      for (const answer of item.answers) {
        expect(String(answer).trim().length, 'эталон не пустой').toBeGreaterThan(0);
      }
    }

    // В промпт ушёл именно вставленный текст (маркер прогона — внутри него).
    const hit = [...fake.hits].reverse().find((entry) => entry.scenario === 'textbook_parse');
    expect(hit, 'вызов модели от parse попал в фейк').toBeTruthy();
    expect(hit!.text, 'промпт несёт текст упражнения').toContain(`E2E-MURPHY-5-${RUN_ID}`);
    expect(hit!.text, 'промпт — роль методиста').toContain(
      'разбери текст упражнения английской грамматики в JSON',
    );

    // Черновик НЕ сохраняется: в списке библиотеки его нет.
    const listAfter = await listExercises(token);
    expect(listAfter.status, 'GET /textbook-exercises после разбора').toBe(200);
    expect(
      listAfter.data.items.some((item) => item.title === draft.title),
      'parse ничего не сохраняет — в списке черновика нет',
    ).toBe(false);
  });

  test('POST /parse без банка слов: bank = null, черновик сохраняется как упражнение-ввод (typing)', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);

    setTextbookReply('no-bank');

    const res = await parseText(token, TEXTBOOK_SAMPLE_TEXT);
    expect(res.status).toBe(200);

    const draft = res.data as TextbookDraft;
    expect(draft.bank, 'банка в ответе модели нет — bank: null (режим ввода)').toBeNull();
    expect(draft.title, 'заголовок из ответа модели').toBe('Past simple: раскройте скобки');
    expect(draft.source).toBe('Murphy Unit 11');
    expect(draft.items.map((item) => item.id), 'id пунктов — по порядку').toEqual(['i1', 'i2']);
    expect(draft.items[0]).toEqual({
      id: 'i1',
      segments: ['We ', ' to the cinema last night.'],
      answers: ['went'],
    });
    expect(draft.items[1].answers, 'в пункте два пропуска').toEqual(['lost', 'had']);
    expect(draft.items[1].segments.length, 'segments = answers + 1').toBe(3);

    // Черновик — ровно тело `POST /`: сохраняется без ручной правки и становится
    // упражнением-вводом (`kind: typing`, банка нет).
    const created = await createExercise(token, draft);
    expect(created.status, 'черновик из parse сохраняется в POST /').toBe(201);
    const id = track(created.data.id);

    try {
      expect(created.data.kind, 'bank: null ⇒ kind typing').toBe('typing');
      expect(created.data.bank).toBeNull();
      expect(created.data.items.map((item) => item.id), 'id пунктов нормализованы').toEqual([
        'i1',
        'i2',
      ]);
    } finally {
      await deleteExercise(token, id).catch(() => undefined);
    }
  });

  test('странный ответ модели прижимается к контракту пост-обработкой (не 500)', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);

    setTextbookReply('out-of-bounds');

    const res = await parseText(token, TEXTBOOK_SAMPLE_TEXT);
    expect(res.status, 'странный JSON модели — 200, а не 500').toBe(200);

    const draft = res.data as TextbookDraft;

    // Заголовок длиннее лимита обрезан до 200; пустые source/instruction → null.
    expect(draft.title.length, 'заголовок обрезан до 200 символов').toBe(TEXTBOOK_TITLE_MAX);
    expect(draft.title, 'начало заголовка сохранено').toContain('Очень длинный заголовок');
    expect(draft.source, 'source из одних пробелов → null').toBeNull();
    expect(draft.instruction, 'пустое instruction → null').toBeNull();

    // Банк в 45 слов обрезан до 40; пустых слов и пробелов по краям нет.
    expect(draft.bank, 'банк обрезан до 40 слов').toHaveLength(TEXTBOOK_BANK_MAX);
    expect(
      draft.bank!.every((word) => word.trim().length > 0),
      'пустых слов в банке нет',
    ).toBe(true);
    expect(
      draft.bank!.every((word) => word === word.trim()),
      'слова банка обрезаны по краям',
    ).toBe(true);

    // Мусор выброшен (строка вместо пункта, пункт без эталонов), id — заново.
    expect(draft.items.map((item) => item.id), 'осталось три валидных пункта, id — i1..i3').toEqual([
      'i1',
      'i2',
      'i3',
    ]);

    const [first, second, third] = draft.items;

    // 1) Пустой эталон `'   '` — не пропуск: он исчез, соседние части текста склеились.
    expect(first.answers, 'пустой эталон выброшен, остался один пропуск').toEqual(['go']);
    expect(first.segments, 'части текста склеены вокруг выброшенного пропуска').toEqual([
      'I ',
      ' to school and  my homework.',
    ]);
    expect(first.segments.length, 'segments = answers + 1').toBe(first.answers.length + 1);

    // 2) Лишние части segments ушли в хвост, альтернативы почищены: эталон первым,
    //    дубли (`'is'`, `' is '`) и пустые (`''`) выброшены, края обрезаны.
    expect(second.answers).toEqual(['is']);
    expect(second.segments.length, 'segments выровнены к answers + 1').toBe(2);
    expect(second.segments[0], 'текст до пропуска сохранён').toBe('He ');
    expect(second.segments[1], 'лишние части текста — в хвост').toBe(
      ' a doctor  at the hospital. лишняя часть',
    );
    expect(second.alternatives, 'alternatives: эталон + вариант без дублей и пустых').toEqual([
      ['is', 'works as'],
    ]);

    // 3) Семь пропусков урезаны до шести, текст отрезанного — в хвост.
    expect(third.answers, 'пропусков не больше 6').toEqual([
      'w1',
      'w2',
      'w3',
      'w4',
      'w5',
      'w6',
    ]);
    expect(third.segments.length, 'segments = answers + 1 после обрезки').toBe(7);
    expect(third.segments.slice(0, 6), 'части текста по пропускам').toEqual([
      'a1',
      'a2',
      'a3',
      'a4',
      'a5',
      'a6',
    ]);
    expect(third.segments[6], 'текст отрезанных пропусков ушёл в хвост').toBe('a7a8');

    // Инварианты контракта — для всех пунктов после пост-обработки.
    for (const item of draft.items) {
      expect(item.answers.length, 'пропусков 1..6').toBeGreaterThanOrEqual(1);
      expect(item.answers.length).toBeLessThanOrEqual(TEXTBOOK_BLANKS_PER_ITEM_MAX);
      expect(item.segments.length, 'segments = answers + 1').toBe(item.answers.length + 1);
      for (const answer of item.answers) {
        expect(String(answer).trim().length, 'эталон не пустой').toBeGreaterThan(0);
      }
    }
  });

  test('модель вернула JSON без единого валидного пункта — 502 llm_invalid_json, не 500', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);

    setTextbookReply('no-items');

    const res = await parseText(token, TEXTBOOK_SAMPLE_TEXT);
    expect(res.status, 'пост-обработке нечего сохранить — 502').toBe(502);
    expect(res.data.code, 'код шлюза').toBe('llm_invalid_json');
    expectRussianMessage(res.data, 'пустой разбор модели');
    expect(res.data, 'пустого черновика наружу нет').not.toHaveProperty('items');
  });

  test('модель вернула не JSON — 502 с кодом шлюза и русским текстом, без 500', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);

    setTextbookReply('malformed');

    const res = await parseText(token, TEXTBOOK_SAMPLE_TEXT);
    expect(res.status, 'не JSON модели — не 500').not.toBe(500);
    expect(res.status, 'ответ модели не по формату — 502').toBe(502);
    expect(res.data.code, 'код шлюза').toBe('llm_invalid_json');
    expectRussianMessage(res.data, 'невалидный JSON модели');
    expect(res.data, 'черновика при отказе нет').not.toHaveProperty('items');
  });
});

/* ═══════════════════════ библиотека: создание, деталь, список ═══════════════════════ */

test.describe('Учебниковые упражнения: библиотека (API)', () => {
  test('POST / создаёт упражнение (201, с эталонами); GET /:id — без ответов; GET /:id/manage — с ответами', async () => {
    const marker = `${RUN_ID}-create`;
    const ids: number[] = [];

    try {
      const created = await createExercise(token, ownDraft(marker));
      expect(created.status, 'POST /textbook-exercises').toBe(201);
      const id = track(created.data.id);
      ids.push(id);

      // Ответ создания — с эталонами: владелец только что сохранил черновик.
      const managed = created.data;
      expect(managed).toMatchObject({
        id,
        title: `Учебниковое ${marker}`,
        source: 'Murphy Unit 5',
        instruction: 'Вставьте глагол в правильной форме.',
        kind: 'bank',
        bank: ['go', 'goes', 'watch'],
      });
      expect(managed.items, 'id пунктов перенумерованы в i1..iN, эталоны на месте').toEqual([
        {
          id: 'i1',
          segments: ['I ', ' to school every day.'],
          answers: ['go'],
          alternatives: [['go', 'goes']],
        },
        {
          id: 'i2',
          segments: ['She ', ' her homework in the evening.'],
          answers: ['does'],
        },
      ]);

      // Для прохождения — без эталонов и альтернатив (проверка только на сервере).
      const view = await getExercise(token, id);
      expect(view.status, 'GET /textbook-exercises/:id').toBe(200);
      const exercise = view.data;
      expect(exercise).toMatchObject({
        id,
        title: `Учебниковое ${marker}`,
        source: 'Murphy Unit 5',
        instruction: 'Вставьте глагол в правильной форме.',
        kind: 'bank',
        bank: ['go', 'goes', 'watch'],
      });
      expect(exercise.items, 'пункт прохождения — только id и segments').toEqual([
        { id: 'i1', segments: ['I ', ' to school every day.'] },
        { id: 'i2', segments: ['She ', ' her homework in the evening.'] },
      ]);
      for (const item of exercise.items) {
        expect(Object.keys(item).sort(), 'в пункте прохождения нет лишних полей').toEqual([
          'id',
          'segments',
        ]);
      }
      // В теле прохождения нет ни ключей эталонов, ни альтернатив.
      const viewBody = JSON.stringify(exercise);
      expect(viewBody, 'GET /:id не отдаёт answers').not.toContain('"answers"');
      expect(viewBody, 'GET /:id не отдаёт alternatives').not.toContain('"alternatives"');
      expect(viewBody, 'GET /:id не отдаёт expected').not.toContain('"expected"');

      // `manage` — та же деталь, но с эталонами и альтернативами (для правки).
      const manage = await getManage(token, id);
      expect(manage.status, 'GET /textbook-exercises/:id/manage').toBe(200);
      expect(manage.data, 'manage — с эталонами и альтернативами').toEqual({
        id,
        title: `Учебниковое ${marker}`,
        source: 'Murphy Unit 5',
        instruction: 'Вставьте глагол в правильной форме.',
        kind: 'bank',
        bank: ['go', 'goes', 'watch'],
        items: [
          {
            id: 'i1',
            segments: ['I ', ' to school every day.'],
            answers: ['go'],
            alternatives: [['go', 'goes']],
          },
          {
            id: 'i2',
            segments: ['She ', ' her homework in the evening.'],
            answers: ['does'],
          },
        ],
      });
    } finally {
      for (const id of ids) await deleteExercise(token, id).catch(() => undefined);
    }
  });

  test('bank: null и пустой банк ⇒ kind typing; непустой банк ⇒ kind bank', async () => {
    const marker = `${RUN_ID}-kind`;
    const ids: number[] = [];

    try {
      const typing = await createExercise(token, ownDraft(`${marker}-typing`, { bank: null }));
      expect(typing.status, 'POST / (bank: null)').toBe(201);
      const typingId = track(typing.data.id);
      ids.push(typingId);
      expect(typing.data.kind, 'bank: null — режим ввода').toBe('typing');
      expect(typing.data.bank).toBeNull();

      const banked = await createExercise(token, ownDraft(`${marker}-bank`));
      expect(banked.status, 'POST / (с банком)').toBe(201);
      const bankedId = track(banked.data.id);
      ids.push(bankedId);
      expect(banked.data.kind, 'непустой банк — перетаскивание слов').toBe('bank');
      expect(banked.data.bank).toEqual(['go', 'goes', 'watch']);

      // Пустой банк — тот же режим ввода, а не «пустая рамка слов».
      const emptied = await patchExercise(token, bankedId, {
        bank: [],
        items: [{ segments: ['We ', ' in London.'], answers: ['live'] }],
      });
      expect(emptied.status, 'PATCH /:id (bank: [])').toBe(200);
      expect(emptied.data.kind, 'bank: [] ⇒ kind typing').toBe('typing');
      expect(emptied.data.bank, 'пустой банк хранится как null').toBeNull();

      const view = await getExercise(token, typingId);
      expect(view.data.kind, 'GET /:id отдаёт вид').toBe('typing');
      expect(view.data.bank).toBeNull();
    } finally {
      for (const id of ids) await deleteExercise(token, id).catch(() => undefined);
    }
  });

  test('POST /: валидация тела — 400 с русскими сообщениями, в библиотеку ничего не попадает', async () => {
    const marker = `${RUN_ID}-invalid`;
    const base = ownDraft(marker);

    const cases: Array<{ name: string; body: Record<string, unknown> }> = [
      { name: 'пустое название', body: { ...base, title: '   ' } },
      {
        name: 'название длиннее 200',
        body: { ...base, title: 'x'.repeat(TEXTBOOK_TITLE_MAX + 1) },
      },
      { name: 'без items', body: { ...base, items: undefined } },
      { name: 'items пустой', body: { ...base, items: [] } },
      {
        name: 'пунктов больше 60',
        body: {
          ...base,
          items: Array.from({ length: TEXTBOOK_ITEMS_MAX + 1 }, () => ({
            segments: ['I ', ' school.'],
            answers: ['go'],
          })),
        },
      },
      {
        name: 'segments не по числу пропусков',
        body: { ...base, items: [{ segments: ['I '], answers: ['go'] }] },
      },
      {
        name: 'пустой эталон',
        body: { ...base, items: [{ segments: ['I ', ' school.'], answers: ['   '] }] },
      },
      {
        name: 'пропусков больше 6',
        body: {
          ...base,
          items: [
            {
              segments: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
              answers: ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7'],
            },
          ],
        },
      },
      {
        name: 'alternatives не по числу пропусков',
        body: {
          ...base,
          items: [
            {
              segments: ['I ', ' school.'],
              answers: ['go'],
              alternatives: [['go'], ['goes']],
            },
          ],
        },
      },
      { name: 'bank не массив', body: { ...base, bank: 'go, goes' } },
      {
        name: 'bank больше 40 слов',
        body: {
          ...base,
          bank: Array.from({ length: TEXTBOOK_BANK_MAX + 1 }, (_, index) => `word${index + 1}`),
        },
      },
    ];

    for (const entry of cases) {
      const res = await createExercise(token, entry.body);
      expect(res.status, `POST / (${entry.name}): 400`).toBe(400);
      expectRussianMessage(res.data, `POST / (${entry.name})`);
      expect(res.data, `POST / (${entry.name}): упражнение не создано`).not.toHaveProperty('id');
    }

    // Ни один отказ не оставил упражнения с нашим маркером в библиотеке.
    const list = await listExercises(token);
    expect(list.status, 'GET /textbook-exercises').toBe(200);
    expect(
      list.data.items.some((item) => item.title.includes(marker)),
      'после 400 в списке пусто',
    ).toBe(false);
  });

  test('GET /: список со статистикой попыток (itemsCount, blanksCount, attemptsCount, bestPercent, lastAttemptAt), свежие сверху', async () => {
    test.setTimeout(120_000);

    const marker = `${RUN_ID}-list`;
    const ids: number[] = [];

    try {
      const created = await createExercise(token, ownDraft(marker));
      expect(created.status, 'POST /textbook-exercises').toBe(201);
      const id = track(created.data.id);
      ids.push(id);

      // ── До попыток: счётчики нулевые, лучшего результата нет ──────
      const fresh = await listExercises(token);
      expect(fresh.status, 'GET /textbook-exercises').toBe(200);
      expect(Array.isArray(fresh.data.items), 'items — массив').toBe(true);
      expect(fresh.data.items.length, 'список ≤ 100').toBeLessThanOrEqual(100);
      expect(fresh.data.items[0].id, 'свежее упражнение — первым (свежие сверху)').toBe(id);

      const before = fresh.data.items.find((item) => item.id === id)!;
      expect(before, 'строка списка до попыток').toMatchObject({
        id,
        title: `Учебниковое ${marker}`,
        source: 'Murphy Unit 5',
        instruction: 'Вставьте глагол в правильной форме.',
        kind: 'bank',
        itemsCount: 2,
        blanksCount: 2,
        attemptsCount: 0,
        bestPercent: null,
        lastAttemptAt: null,
      });

      // ── Попытка №1 (всё неверно) → bestPercent 0, попыток 1 ────────
      const wrong = await postAttempt(token, id, {
        attemptId: randomUUID(),
        answers: [
          { itemId: 'i1', answers: [WRONG_ANSWER] },
          { itemId: 'i2', answers: [WRONG_ANSWER] },
        ],
      });
      expect(wrong.status, 'POST /:id/attempt (всё неверно)').toBe(201);
      expect(wrong.data.percent, '0 из 2 пропусков — 0%').toBe(0);

      const afterWrong = await listExercises(token);
      const wrongRow = afterWrong.data.items.find((item) => item.id === id)!;
      expect(wrongRow.attemptsCount, 'записана одна попытка').toBe(1);
      expect(wrongRow.bestPercent, 'лучший результат — 0%').toBe(0);
      expect(wrongRow.lastAttemptAt, 'дата последней попытки — ISO').toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/,
      );
      expect(
        Number.isNaN(Date.parse(String(wrongRow.lastAttemptAt))),
        'lastAttemptAt разбирается как дата',
      ).toBe(false);

      // ── Попытка №2 (всё верно) → bestPercent 100, попыток 2 ────────
      const right = await postAttempt(token, id, {
        attemptId: randomUUID(),
        answers: [
          { itemId: 'i1', answers: ['go'] },
          { itemId: 'i2', answers: ['does'] },
        ],
      });
      expect(right.status, 'POST /:id/attempt (всё верно)').toBe(201);
      expect(right.data.percent, '2 из 2 пропусков — 100%').toBe(100);

      const afterRight = await listExercises(token);
      const rightRow = afterRight.data.items.find((item) => item.id === id)!;
      expect(rightRow.attemptsCount, 'попыток две').toBe(2);
      expect(rightRow.bestPercent, 'bestPercent — максимум по попыткам').toBe(100);
      expect(rightRow.itemsCount).toBe(2);
      expect(rightRow.blanksCount, 'пропусков по-прежнему два').toBe(2);
    } finally {
      for (const id of ids) await deleteExercise(token, id).catch(() => undefined);
    }
  });
});

/* ═══════════════════════ правка и удаление ═══════════════════════ */

test.describe('Учебниковые упражнения: PATCH и DELETE (API)', () => {
  test('PATCH /:id: частично правит (200, с эталонами), русские 400 на битое тело', async () => {
    const marker = `${RUN_ID}-patch`;
    const ids: number[] = [];

    try {
      const created = await createExercise(token, ownDraft(marker));
      expect(created.status).toBe(201);
      const id = track(created.data.id);
      ids.push(id);

      // ── Только заголовок: остальные поля целы, ответ — с эталонами ──
      const renamed = await patchExercise(token, id, { title: `${marker}: новое название` });
      expect(renamed.status, 'PATCH /:id (title)').toBe(200);
      expect(renamed.data).toMatchObject({
        id,
        title: `${marker}: новое название`,
        source: 'Murphy Unit 5',
        instruction: 'Вставьте глагол в правильной форме.',
        kind: 'bank',
        bank: ['go', 'goes', 'watch'],
      });
      expect(renamed.data.items, 'пункты не тронуты').toHaveLength(2);
      expect(renamed.data.items[0].answers, 'в ответе PATCH эталоны на месте').toEqual(['go']);

      // ── Сброс source/instruction в null ────────────────────────────
      const cleared = await patchExercise(token, id, { source: null, instruction: null });
      expect(cleared.status, 'PATCH /:id (source/instruction → null)').toBe(200);
      expect(cleared.data.source, 'source сброшен').toBeNull();
      expect(cleared.data.instruction, 'instruction сброшен').toBeNull();
      expect(cleared.data.title, 'title не тронут').toBe(`${marker}: новое название`);

      // ── Замена items целиком: id перенумерованы, эталоны сохранены ──
      const replaced = await patchExercise(token, id, {
        items: [
          {
            id: 'zzz',
            segments: ['We ', ' in London.'],
            answers: ['live'],
            alternatives: [['live', 'lives']],
          },
          {
            id: 'zzz',
            segments: ['He ', ' tea every morning.'],
            answers: ['drinks'],
            alternatives: [['drinks']],
          },
        ],
      });
      expect(replaced.status, 'PATCH /:id (items)').toBe(200);
      expect(
        replaced.data.items,
        'id нормализованы; alternatives без доп. вариантов не сохраняется',
      ).toEqual([
        {
          id: 'i1',
          segments: ['We ', ' in London.'],
          answers: ['live'],
          alternatives: [['live', 'lives']],
        },
        {
          id: 'i2',
          segments: ['He ', ' tea every morning.'],
          answers: ['drinks'],
        },
      ]);

      // ── Русские 400 на невалидный патч ─────────────────────────────
      const invalid: Array<{ name: string; body: Record<string, unknown> }> = [
        { name: 'пустое название', body: { title: '   ' } },
        { name: 'items пустой', body: { items: [] } },
        {
          name: 'segments не по числу пропусков',
          body: { items: [{ segments: ['I ', ' school.', 'лишнее'], answers: ['go'] }] },
        },
        {
          name: 'пустой эталон',
          body: { items: [{ segments: ['I ', ' school.'], answers: ['   '] }] },
        },
        { name: 'bank не массив', body: { bank: 'go' } },
      ];
      for (const entry of invalid) {
        const res = await patchExercise(token, id, entry.body);
        expect(res.status, `PATCH /:id (${entry.name}): 400`).toBe(400);
        expectRussianMessage(res.data, `PATCH /:id (${entry.name})`);
      }

      // Отказы не испортили упражнение: оно осталось как после успешного патча.
      const manage = await getManage(token, id);
      expect(manage.status).toBe(200);
      expect(manage.data.title, 'после 400 название не изменилось').toBe(
        `${marker}: новое название`,
      );
      expect(manage.data.items, 'после 400 пункты не изменились').toEqual(replaced.data.items);
    } finally {
      for (const id of ids) await deleteExercise(token, id).catch(() => undefined);
    }
  });

  test('DELETE /:id: 200 { ok, id }, уносит попытки (вклад в «План» исчезает), после — 404 на все ручки', async () => {
    test.setTimeout(120_000);

    const marker = `${RUN_ID}-delete`;
    const created = await createExercise(token, ownDraft(marker));
    expect(created.status).toBe(201);
    const id = track(created.data.id);

    try {
      // База вклада в модуль `exercises` «Плана» — до попытки.
      const exercisesBefore = await exercisesPointsToday(token);

      const attempt = await postAttempt(token, id, {
        attemptId: randomUUID(),
        answers: [
          { itemId: 'i1', answers: ['go'] },
          { itemId: 'i2', answers: ['does'] },
        ],
      });
      expect(attempt.status, 'POST /:id/attempt').toBe(201);

      const exercisesWithAttempt = await exercisesPointsToday(token);
      expect(
        round1(exercisesWithAttempt - exercisesBefore),
        'попытка учебникового упражнения = +2 в модуль exercises',
      ).toBe(2);

      // ── Удаление ───────────────────────────────────────────────────
      const removed = await deleteExercise(token, id);
      expect(removed.status, 'DELETE /textbook-exercises/:id').toBe(200);
      expect(removed.data, 'ответ удаления').toEqual({ ok: true, id });

      // Попытка удалена ФИЗИЧЕСКИ вместе с упражнением: вклад в «План» исчез.
      const exercisesAfterDelete = await exercisesPointsToday(token);
      expect(
        round1(exercisesAfterDelete - exercisesBefore),
        'удаление упражнения уносит его попытки из интенсивности',
      ).toBe(0);

      // ── Удалённое — то же, что несуществующее: 404 на все ручки ────
      const view = await getExercise(token, id);
      expect(view.status, 'GET /:id после удаления').toBe(404);
      expect(view.data.code, 'код 404').toBe('textbook_not_found');
      expectRussianMessage(view.data, 'удалённое упражнение');
      expect(view.data, '404 не раскрывает пунктов').not.toHaveProperty('items');

      expect((await getManage(token, id)).status, 'GET /:id/manage после удаления').toBe(404);
      expect((await patchExercise(token, id, { title: 'x' })).status, 'PATCH /:id после удаления').toBe(
        404,
      );
      expect((await deleteExercise(token, id)).status, 'повторный DELETE — 404').toBe(404);
      expect(
        (await postAttempt(token, id, { attemptId: randomUUID(), answers: [] })).status,
        'POST /:id/attempt после удаления',
      ).toBe(404);

      // В списке библиотеки удалённого нет.
      const list = await listExercises(token);
      expect(list.status).toBe(200);
      expect(
        list.data.items.some((item) => item.id === id),
        'в списке удалённого упражнения нет',
      ).toBe(false);

      // Несуществующее упражнение — тот же 404; нечисловой id — 400.
      const missing = await getExercise(token, 999_999_999);
      expect(missing.status, 'GET /:id несуществующего').toBe(404);
      expect(missing.data.code).toBe('textbook_not_found');

      const bogus = await axios.get('/textbook-exercises/not-a-number', {
        ...API,
        headers: authHeaders(token),
      });
      expect(bogus.status, 'нечисловой id — 400').toBe(400);
    } finally {
      await deleteExercise(token, id).catch(() => undefined);
    }
  });
});

/* ═══════════════════════ проверка попытки ═══════════════════════ */

test.describe('Учебниковые упражнения: проверка попытки (API)', () => {
  test('POST /:id/attempt: нормализация, alternatives, пустой/неполный ответ, expected только в разборе, идемпотентность', async () => {
    test.setTimeout(120_000);

    const marker = `${RUN_ID}-attempt`;
    const created = await createExercise(
      token,
      ownDraft(marker, { bank: null, items: attemptItems() }),
    );
    expect(created.status, 'POST /textbook-exercises').toBe(201);
    const id = track(created.data.id);

    try {
      // ── Для прохождения эталонов нет ───────────────────────────────
      const view = await getExercise(token, id);
      expect(view.status, 'GET /textbook-exercises/:id').toBe(200);
      expect(view.data.items.map((item) => item.id), 'пункты — i1..i5').toEqual([
        'i1',
        'i2',
        'i3',
        'i4',
        'i5',
      ]);
      for (const item of view.data.items) {
        expect(Object.keys(item).sort(), 'пункт прохождения — только id и segments').toEqual([
          'id',
          'segments',
        ]);
      }

      // ── Попытка №1: нормализация, alternatives, пустой ответ ───────
      const attemptIdA = randomUUID();
      const first = await postAttempt(token, id, {
        attemptId: attemptIdA,
        answers: [
          // регистр + пробелы: '  GO  ' → 'go'
          { itemId: 'i1', answers: ['  GO  '] },
          // альтернатива ('do' вместо эталона 'does') + эталон второго пропуска
          { itemId: 'i2', answers: ['do', 'goes'] },
          // пустой ответ — неверный пропуск, а не 400
          { itemId: 'i3', answers: [] },
          // ё→е, регистр и лишние пробелы: '  ВСЕ   ЕЩЕ  ' → 'все еще'
          { itemId: 'i4', answers: ['  ВСЕ   ЕЩЕ  '] },
          // типографский апостроф: «Doesn’t» → "doesn't"
          { itemId: 'i5', answers: ['Doesn’t'] },
        ],
      });
      expect(
        first.status,
        `POST /:id/attempt — ${JSON.stringify(first.data).slice(0, 300)}`,
      ).toBe(201);

      const result = first.data;
      expect(result.attemptId, 'attemptId вернулся тем же').toBe(attemptIdA);
      expect(result.total, 'всего пропусков в упражнении — 6').toBe(6);
      expect(result.correct, 'верно 5 из 6: пустой ответ — неверный пропуск').toBe(5);
      expect(result.percent, 'percent = round(5 / 6 * 100)').toBe(83);
      expect(
        result.items.map((item) => item.itemId),
        'разбор по всем пунктам, включая неотвеченный',
      ).toEqual(['i1', 'i2', 'i3', 'i4', 'i5']);

      const byId = new Map(result.items.map((item) => [item.itemId, item]));

      // i1: эталон приходит только в разборе попытки; given — как ввёл ученик (без пробелов по краям).
      expect(byId.get('i1'), 'i1: регистр не мешает, эталон в разборе').toEqual({
        itemId: 'i1',
        correct: true,
        answers: [{ index: 0, given: 'GO', correct: true, expected: 'go' }],
      });

      // i2: 'do' — допустимый вариант (alternatives), эталон остаётся в expected.
      expect(byId.get('i2')!.answers, 'i2: альтернатива засчитана, эталон — в expected').toEqual([
        { index: 0, given: 'do', correct: true, expected: 'does' },
        { index: 1, given: 'goes', correct: true, expected: 'goes' },
      ]);
      expect(byId.get('i2')!.correct, 'пункт верен, когда верны все его пропуски').toBe(true);

      // i3: пустой ответ — неверный пропуск (не 400), эталон всё равно сообщается.
      expect(byId.get('i3'), 'i3: пустой ответ — неверный пропуск').toEqual({
        itemId: 'i3',
        correct: false,
        answers: [{ index: 0, given: '', correct: false, expected: 'is' }],
      });

      // i4: ё→е, регистр и лишние пробелы не мешают.
      expect(byId.get('i4')!.answers, 'i4: ё→е и пробелы нормализованы').toEqual([
        { index: 0, given: 'ВСЕ   ЕЩЕ', correct: true, expected: 'всё ещё' },
      ]);

      // i5: типографский апостроф равен обычному.
      expect(byId.get('i5')!.answers, 'i5: типографский апостроф нормализован').toEqual([
        { index: 0, given: 'Doesn’t', correct: true, expected: "doesn't" },
      ]);

      // ── Попытка №2: неверный ответ и пропущенный пункт ─────────────
      const attemptIdB = randomUUID();
      const second = await postAttempt(token, id, {
        attemptId: attemptIdB,
        // Пункт i5 в теле отсутствует целиком — он считается неверным (не 400).
        answers: [
          { itemId: 'i1', answers: [WRONG_ANSWER] },
          { itemId: 'i2', answers: ['does', 'goes'] },
          { itemId: 'i3', answers: ['is'] },
          { itemId: 'i4', answers: ['всё ещё'] },
        ],
      });
      expect(second.status, 'POST /:id/attempt (вторая попытка)').toBe(201);

      const secondResult = second.data;
      expect(secondResult.attemptId).toBe(attemptIdB);
      expect(secondResult.total).toBe(6);
      expect(secondResult.correct, 'верно 4 из 6: i1 неверен, i5 не прислан').toBe(4);
      expect(secondResult.percent, 'percent = round(4 / 6 * 100)').toBe(67);

      const secondById = new Map(secondResult.items.map((item) => [item.itemId, item]));
      expect(secondById.get('i1'), 'i1: неверный ответ').toEqual({
        itemId: 'i1',
        correct: false,
        answers: [{ index: 0, given: WRONG_ANSWER, correct: false, expected: 'go' }],
      });
      expect(secondById.get('i5'), 'i5: не присланный пункт — неверный, а не 400').toEqual({
        itemId: 'i5',
        correct: false,
        answers: [{ index: 0, given: '', correct: false, expected: "doesn't" }],
      });
      expect(secondById.get('i2')!.correct, 'i2: эталоны и альтернативы').toBe(true);

      // ── Идемпотентность по attemptId ───────────────────────────────
      const listBefore = await listExercises(token);
      const summaryBefore = listBefore.data.items.find((item) => item.id === id)!;
      expect(summaryBefore.attemptsCount, 'записано ровно две попытки').toBe(2);
      expect(summaryBefore.bestPercent, 'лучший результат — первая попытка (83%)').toBe(83);

      const pointsBefore = await exercisesPointsToday(token);

      // Повтор с тем же attemptId, но с ДРУГИМИ ответами: сервер обязан вернуть
      // записанный разбор, не пересчитывая и не добавляя строку.
      const replay = await postAttempt(token, id, {
        attemptId: attemptIdA,
        answers: [
          { itemId: 'i1', answers: ['go'] },
          { itemId: 'i2', answers: ['does', 'goes'] },
          { itemId: 'i3', answers: ['is'] },
          { itemId: 'i4', answers: ['всё ещё'] },
          { itemId: 'i5', answers: ["doesn't"] },
        ],
      });
      expect(replay.status, 'повтор с тем же attemptId — 201 (записанный разбор)').toBe(201);
      expect(replay.data, 'возвращается записанный разбор первой попытки, а не пересчёт').toEqual(
        result,
      );

      // Новой строки нет: счётчики списка и вклад в «План» не изменились.
      const pointsAfter = await exercisesPointsToday(token);
      expect(
        round1(pointsAfter - pointsBefore),
        'повтор не пишет строку и не двигает «План»',
      ).toBe(0);

      const listAfter = await listExercises(token);
      const summaryAfter = listAfter.data.items.find((item) => item.id === id)!;
      expect(summaryAfter.attemptsCount, 'строк не прибавилось').toBe(2);
      expect(summaryAfter.bestPercent, 'лучший результат не изменился').toBe(83);

      // ── Неизвестный itemId — 400 по-русски ─────────────────────────
      const unknown = await postAttempt(token, id, {
        attemptId: randomUUID(),
        answers: [{ itemId: 'i999', answers: ['go'] }],
      });
      expect(unknown.status, 'неизвестный itemId — 400').toBe(400);
      expect(unknown.data.code, 'код ошибки').toBe('textbook_item_not_found');
      expectRussianMessage(unknown.data, 'неизвестный itemId');

      // ── Структурно битое тело — 400 (это не «неполный ответ») ──────
      const badUuid = await postAttempt(token, id, { attemptId: 'not-a-uuid', answers: [] });
      expect(badUuid.status, 'attemptId не uuid — 400').toBe(400);
      expectRussianMessage(badUuid.data, 'attemptId не uuid');

      const noAttemptId = await postAttempt(token, id, { answers: [] });
      expect(noAttemptId.status, 'без attemptId — 400').toBe(400);
      expectRussianMessage(noAttemptId.data, 'без attemptId');

      const badAnswers = await postAttempt(token, id, {
        attemptId: randomUUID(),
        answers: 'nope',
      });
      expect(badAnswers.status, 'answers не массив — 400').toBe(400);
      expectRussianMessage(badAnswers.data, 'answers не массив');
    } finally {
      await deleteExercise(token, id).catch(() => undefined);
    }
  });
});

/* ═══════════════════════ вклад в «План» ═══════════════════════ */

test.describe('Учебниковые упражнения: вклад в «План» (API)', () => {
  test('попытка даёт +2 в модуль exercises за сегодня; удаление упражнения уносит вклад', async () => {
    test.setTimeout(120_000);

    const marker = `${RUN_ID}-plan`;
    const ids: number[] = [];

    try {
      const created = await createExercise(token, ownDraft(marker));
      expect(created.status, 'POST /textbook-exercises').toBe(201);
      const id = track(created.data.id);
      ids.push(id);

      const before = await getStats(token);
      const today = before.today.date;
      const moduleBefore = { ...todayDay(before).byModule };

      const attempt = await postAttempt(token, id, {
        attemptId: randomUUID(),
        answers: [
          { itemId: 'i1', answers: ['go'] },
          { itemId: 'i2', answers: ['does'] },
        ],
      });
      expect(attempt.status, 'POST /:id/attempt').toBe(201);

      const after = await getStats(token);
      expect(after.today.date, 'сутки не сменились за время теста').toBe(today);
      const dayAfter = todayDay(after);

      // Вес попытки — за заход целиком, а не за пропуск (TEXTBOOK_ATTEMPT_POINTS = 2).
      // Дельту проверяем только по модулю `exercises`: остальные модули в дне
      // могут двигаться фоновыми разборами сочинений (как в `planner.spec.ts`).
      expect(
        round1(Number(dayAfter.byModule.exercises ?? 0) - Number(moduleBefore.exercises ?? 0)),
        'попытка учебникового упражнения = +2 балла в модуль exercises',
      ).toBe(2);

      // Инвариант дня: intensity = сумма byModule (не зависит от чужих данных).
      const sum = round1(
        Object.values(dayAfter.byModule).reduce((total, value) => total + Number(value ?? 0), 0),
      );
      expect(
        Math.abs(sum - dayAfter.intensity),
        `intensity (${dayAfter.intensity}) = сумма byModule (${sum})`,
      ).toBeLessThanOrEqual(0.1);
      expect(
        after.today.intensity,
        'today.intensity = интенсивность последнего дня окна',
      ).toBe(dayAfter.intensity);

      // Удаление упражнения уносит попытку — вклад возвращается к базе.
      const removed = await deleteExercise(token, id);
      expect(removed.status, 'DELETE /:id').toBe(200);

      const afterDelete = await getStats(token);
      expect(
        round1(
          Number(todayDay(afterDelete).byModule.exercises ?? 0) -
            Number(moduleBefore.exercises ?? 0),
        ),
        'после удаления упражнения вклад в exercises исчез',
      ).toBe(0);
    } finally {
      for (const id of ids) await deleteExercise(token, id).catch(() => undefined);
    }
  });
});
