import { test, expect } from '../fixtures';
import axios from 'axios';
import { randomUUID } from 'node:crypto';
import { buildEpubBook } from './helpers/book-fixtures';

// «План» (этап 8.1, `tasks/todo/08.1_planner_activity.md`) — измерение активности:
// интенсивность по модулям, время, цель и серия дней. С этапа 9
// (`tasks/todo/plan_reading_activity.md`) в «План» входит и **чтение**: модуль
// `reading` в интенсивности, времени и целевом миксе.
//
// Только API (axios против `E2E_API_URL`): контракт целиком живёт на бэкенде
// (`apps/backend/src/planner/`), браузер здесь не нужен — спек работает и при
// `E2E_USE_BROWSER=false` (фикстура `connectedPage` не запрашивается). Экран
// `/plan` с моками проверяет `planner-ui.spec.ts`.
//
// Что проверяем:
//   * закрытость: `GET /planner/stats`, `POST /planner/time`, `GET/PATCH
//     /planner/goal` без JWT — 401 (это личные данные владельца);
//   * `GET /planner/stats` — форма ответа: `today`, `goal`, ровно 7 дней по
//     возрастанию даты (пустые — нули), `byModule` по шести модулям (включая
//     `reading`), `streak`, `daysWithoutStudy`, `opens` (D25 отдельной строкой);
//   * `POST /planner/time` — прибавляет секунды к сегодняшнему дню (одна строка
//     агрегата на `(day, module)`), принимает в том числе модуль `reading` и
//     валидирует тело: чужой модуль, 0, больше часа, дробное, не число — 400 с
//     русским сообщением;
//   * `GET/PATCH /planner/goal` — сохранение, частичный патч, микс из пяти долей
//     (включая `reading`), сумма микса ≠ 100 → 400, старый микс из четырёх долей
//     без чтения всё ещё принимается, `dailyIntensity` 501 → 400, все нули —
//     «цель не задана»;
//   * интенсивность считается по НАШИМ действиям: повторение карточки (self 1,
//     choice 1, production 3), задание упражнения (2), отправленное сочинение
//     (0,15/слово: 40 слов → 6), реплика в занятии (1), попытка отработки (2),
//     дочитанная глава книги (2 — свой журнал `reading_events`).
//
// ПОЧЕМУ ДЕЛЬТЫ, А НЕ АБСОЛЮТНЫЕ ЧИСЛА. Интенсивность и время считаются по
// существующим таблицам владельца (`reviews`, `exercise_attempts`, `essays`,
// `session_messages`, `drill_attempts`, `planner_activity_time`), и удалить их
// через API нельзя (история append-only, как в `exercises.spec.ts` /
// `progress-drills.spec.ts`). Поэтому перед действием снимается база, а после —
// проверяется прибавка ровно на вес модуля. Заодно это и есть проверка весов.
//
// УБОРКА. Всё, что можно убрать, убирается в `finally` и поиском по маркеру
// прогона (а не по сохранённым id): свои слова (`DELETE /api/lexemes/:id` вместе
// с карточками), сочинение (`DELETE /api/essays/:id`) и вспомогательное
// сочинение «базы дня» (см. `ensureEssayDayBase`), занятие
// (`DELETE /api/sessions/:id`), настройки `cards.newPerDay`/`productionPerDay`
// и цель владельца (`PATCH /api/planner/goal`) возвращаются к снимку до теста.
// Остаются только строки истории (`reviews`, `exercise_attempts`, `essays`-
// разбор, `session_messages`, `drill_attempts`, `planner_activity_time`) —
// ровно как в соседних спеках.
//
// Адреса и креды — как в `basic.spec.ts`. В окружении агента заданы http(s)_proxy,
// поэтому для localhost-API прокси отключаем явно (иначе 503 от гейтвея).

const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

/** Уникальный хвост прогона: наши слова/сочинения/занятия не путаются с чужими. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;

/** Фиксированный список модулей активности (`planner.intensity.ts`). */
const PLANNER_MODULES = ['cards', 'exercises', 'essays', 'chat', 'drills', 'reading'] as const;

/** Модули, между которыми делится целевой микс (без отработок). */
const PLANNER_MIX_MODULES = ['cards', 'exercises', 'essays', 'chat', 'reading'] as const;

/**
 * Баллы за дочитанную главу книги (`READING_CHAPTER_POINTS` в
 * `planner.intensity.ts`): одна глава — осмысленный кусок текста, сопоставимый
 * с заходом отработки или заданием упражнения.
 */
const READING_CHAPTER_POINTS = 2;

/** Календарный день сервера `YYYY-MM-DD`. */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Границы дневной цели (`update-goal.dto.ts`). */
const DAILY_INTENSITY_MAX = 500;

/** Пределы `cards.newPerDay` / `cards.productionPerDay` (DTO настроек). */
const MAX_NEW_PER_DAY = 200;
const MAX_PRODUCTION_PER_DAY = 50;

/** Тема отработки: у неё в сиде есть рецепт шаблонных заданий (`articles`). */
const DRILL_TOPIC = 'articles';

/** Ответ, которого заведомо нет среди эталонов (попытка должна быть неверной). */
const WRONG_ANSWER = 'this sentence is definitely not the corrected variant';

/** Сочинение ровно из 40 слов: 0,15 × 40 = 6 баллов (в границах пола 3 и потолка 30). */
const ESSAY_WORDS = Array.from({ length: 40 }, (_, index) => `word${index + 1}`);
const ESSAY_TEXT = ESSAY_WORDS.join(' ');

/**
 * Контракт сочинения в интенсивности дня (`planner.intensity.ts`):
 * `0,15` за слово, пол `3` балла и потолок `30`.
 *
 * Важно: и пол, и потолок применяются к **сумме слов дня**, а не к каждому
 * сочинению по отдельности. Поэтому чужая короткая запись в дне (например,
 * 14 слов от легаси-ручки `POST /api/progress/essay` в `error-tracking.spec`:
 * `0,15 × 14 = 2,1` → пол `3`) искажает дельту измеряемого сочинения: `8,1 − 3
 * = 5,1` вместо `6`. Гигиену дня делает `ensureEssayDayBase`.
 */
const ESSAY_POINT_PER_WORD = 0.15;
const ESSAY_MIN_POINTS = 3;
const ESSAY_MAX_POINTS = 30;

/** Сколько слов дня нужно, чтобы пол `3` перестал действовать (`3 / 0,15`). */
const ESSAY_FLOOR_WORDS = Math.ceil(ESSAY_MIN_POINTS / ESSAY_POINT_PER_WORD);

/** Сколько слов дня включает потолок `30` (`30 / 0,15`). */
const ESSAY_CAP_WORDS = Math.floor(ESSAY_MAX_POINTS / ESSAY_POINT_PER_WORD);

/** Вспомогательное сочинение: 40 слов → 6 баллов, уверенно выше пола. */
const ESSAY_BASE_WORDS = 40;

/** Ожидаемая прибавка за наше сочинение: 40 × 0,15 = 6. */
const ESSAY_EXPECTED_POINTS = Math.round(ESSAY_WORDS.length * ESSAY_POINT_PER_WORD * 10) / 10;

/* ───────────────────────── типы ответов API ───────────────────────── */

type PlannerModule = (typeof PLANNER_MODULES)[number];
type PlannerMixModule = (typeof PLANNER_MIX_MODULES)[number];

interface PlannerDay {
  date: string;
  intensity: number;
  seconds: number;
  byModule: Record<PlannerModule, number>;
}

interface PlannerGoal {
  dailyIntensity: number;
  mix: Record<PlannerMixModule, number>;
}

interface PlannerStats {
  today: { date: string; intensity: number; seconds: number; goalIntensity: number };
  goal: PlannerGoal;
  days: PlannerDay[];
  streak: number;
  daysWithoutStudy: number;
  opens: { week: number; today: number; streak: number };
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

async function getStats(token: string): Promise<PlannerStats> {
  const res = await axios.get<PlannerStats>('/planner/stats', {
    ...API,
    headers: authHeaders(token),
  });
  expect(res.status, 'GET /planner/stats').toBe(200);
  return res.data as PlannerStats;
}

function postTime(token: string, body: Record<string, unknown>) {
  return axios.post('/planner/time', body, { ...API, headers: authHeaders(token) });
}

async function getGoal(token: string): Promise<PlannerGoal> {
  const res = await axios.get<PlannerGoal>('/planner/goal', {
    ...API,
    headers: authHeaders(token),
  });
  expect(res.status, 'GET /planner/goal').toBe(200);
  return res.data as PlannerGoal;
}

function patchGoal(token: string, body: Record<string, unknown>) {
  return axios.patch('/planner/goal', body, { ...API, headers: authHeaders(token) });
}

/** Сегодняшний день в окне `days` — последний элемент (дни идут по возрастанию). */
function todayDay(stats: PlannerStats): PlannerDay {
  return stats.days[stats.days.length - 1];
}

/**
 * Текст ошибки ответа одной строкой.
 *
 * `class-validator` отдаёт `message` массивом строк, сам сервис — строкой;
 * для проверки «сообщение по-русски» приводим всё к одному виду.
 */
function errorText(data: unknown): string {
  const message = (data as { message?: unknown } | null)?.message;
  if (Array.isArray(message)) return message.map(String).join('; ');
  return typeof message === 'string' ? message : '';
}

/** Русское сообщение об ошибке: в теле есть кириллица, а не только код. */
function expectRussianMessage(data: unknown, label: string) {
  const text = errorText(data);
  expect(text, `${label}: сообщение об ошибке должно быть текстом`).not.toBe('');
  expect(text, `${label}: сообщение по-русски («${text}»)`).toMatch(/[А-Яа-яЁё]/);
}

/** `YYYY-MM-DD` со сдвигом на `delta` суток (арифметика в UTC-полночь). */
function addDays(date: string, delta: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const ms = Date.UTC(year, month - 1, day) + delta * 86_400_000;
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate(),
  ).padStart(2, '0')}`;
}

/**
 * Инварианты `streak`/`daysWithoutStudy`, которые верны на любых данных владельца.
 *
 * Серия и пропуски считаются по всей истории, а в ответе — только 7 дней, поэтому
 * проверяем то, что из ответа следует:
 *  - `streak` — неотрицательное целое и совпадает с хвостом активных дней окна
 *    (сегодняшняя активность есть → серия не меньше 1);
 *  - `daysWithoutStudy` — неотрицательное целое; если активность была не позже
 *    начала окна (первый день окна активен), то все пропуски внутри окна в него
 *    входят, то есть их не больше самого счётчика.
 */
function expectStreakAndGapsConsistent(stats: PlannerStats) {
  expect(Number.isInteger(stats.streak), 'streak — целое').toBe(true);
  expect(stats.streak, 'streak не может быть отрицательным').toBeGreaterThanOrEqual(0);
  expect(Number.isInteger(stats.daysWithoutStudy), 'daysWithoutStudy — целое').toBe(true);
  expect(stats.daysWithoutStudy, 'daysWithoutStudy не отрицателен').toBeGreaterThanOrEqual(0);

  // Хвост активных дней окна: сколько дней подряд с интенсивностью > 0 от сегодня.
  const window = stats.days;
  let activeTail = 0;
  for (let index = window.length - 1; index >= 0; index -= 1) {
    if (window[index].intensity > 0) activeTail += 1;
    else break;
  }

  expect(
    Math.min(stats.streak, window.length),
    `streak (${stats.streak}) должен совпадать с хвостом активных дней окна (${activeTail})`,
  ).toBe(activeTail);

  // Сегодня активен → серия не меньше единицы.
  if (todayDay(stats).intensity > 0) {
    expect(stats.streak, 'активность сегодня — серия не меньше 1').toBeGreaterThanOrEqual(1);
  }

  // Если самый ранний день окна уже активен, все пропуски внутри окна посчитаны.
  if (window[0].intensity > 0) {
    const gapsInWindow = window.slice(0, window.length - 1).filter((day) => day.intensity === 0).length;
    expect(
      stats.daysWithoutStudy,
      `пропусков внутри окна ${gapsInWindow} — все они входят в daysWithoutStudy`,
    ).toBeGreaterThanOrEqual(gapsInWindow);
  }
}

/** Карточка очереди в объёме, нужном тесту (нужны id и слово лексемы). */
interface QueueCard {
  id: number;
  direction: string;
  state: string;
  lexeme: { text: string; translation: string; context: string };
}

async function getQueue(token: string): Promise<{ cards: QueueCard[]; newPerDay: number }> {
  const res = await axios.get('/cards/queue', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /cards/queue').toBe(200);
  return res.data as { cards: QueueCard[]; newPerDay: number };
}

async function getSettings(token: string) {
  const res = await axios.get('/settings', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /settings').toBe(200);
  return res.data as { cards: { newPerDay: number; productionPerDay: number } };
}

function patchSettings(token: string, body: Record<string, unknown>) {
  return axios.patch('/settings', body, { ...API, headers: authHeaders(token) });
}

async function listLexemes(token: string, query: string): Promise<Array<{ id: number; text: string }>> {
  const res = await axios.get('/lexemes', {
    ...API,
    headers: authHeaders(token),
    params: { query, limit: 200 },
  });
  expect(res.status, 'GET /lexemes').toBe(200);
  return (res.data?.items ?? []) as Array<{ id: number; text: string }>;
}

/* ─────────────── гигиена дня сочинений (`essays` в интенсивности) ─────────────── */

/** Сочинение из `GET /api/essays` в объёме, нужном гигиене дня. */
interface EssayListItem {
  id: number;
  status: string;
  wordCount: number;
  createdAt: string;
}

/**
 * Календарный день `YYYY-MM-DD` в локальной зоне процесса.
 *
 * Сервер группирует сочинения по `date(created_at, 'localtime')`, а тест живёт
 * на той же машине, поэтому «сегодня» для него — та же локальная дата.
 */
function localDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Сколько слов сочинений уже учтено в интенсивности дня `today`.
 *
 * Считаем ровно то же, что SQL в `planner.service.ts`: строки в статусах
 * `submitted`/`reviewed` с `word_count > 0` за сегодняшний день. Нужно, чтобы
 * тест не зависел от чистоты dev-БД: чужие сочинения дня (и свои из соседних
 * спек) видны в базе, а не предполагаются отсутствующими.
 */
async function countedEssayWordsToday(token: string, today: string): Promise<number> {
  const res = await axios.get('/essays', {
    ...API,
    headers: authHeaders(token),
    params: { limit: 100 },
  });
  expect(res.status, 'GET /essays').toBe(200);
  const items = (res.data?.items ?? []) as EssayListItem[];
  return items
    .filter((item) => ['submitted', 'reviewed'].includes(item.status) && item.wordCount > 0)
    .filter((item) => localDate(item.createdAt) === today)
    .reduce((sum, item) => sum + item.wordCount, 0);
}

/** Баллы сочинений дня по контракту (`0,15` за слово, пол `3`, потолок `30`). */
function essayDayPoints(words: number): number {
  if (!Number.isFinite(words) || words <= 0) return 0;
  return Math.min(ESSAY_MAX_POINTS, Math.max(ESSAY_MIN_POINTS, words * ESSAY_POINT_PER_WORD));
}

/**
 * Поднять базу дня сочинений до `ESSAY_BASE_WORDS` слов вспомогательным
 * сочинением и вернуть его id (или `null`, если база уже достаточная).
 *
 * Зачем: пол `ESSAY_MIN_POINTS = 3` действует на **сумму слов дня**. Если до
 * теста в дне лежит чужое короткое сочинение (14 слов → 2,1 → пол 3), то
 * измеряемое сочинение на 40 слов даёт `8,1 − 3 = 5,1` вместо `6`. Своя база в
 * 40 слов (6 баллов, выше пола) снимает искажение: дельта снова ровно 6.
 * Вспомогательное сочинение создаётся ДО снимка `before` и удаляется в
 * `finally` — как и измеряемое.
 */
async function ensureEssayDayBase(
  token: string,
  today: string,
  marker: string,
): Promise<number | null> {
  const existing = await countedEssayWordsToday(token, today);
  if (existing >= ESSAY_BASE_WORDS) return null;

  const created = await axios.post(
    '/essays',
    { topic: `${marker}: база дня` },
    { ...API, headers: authHeaders(token) },
  );
  expect(created.status, 'POST /essays (вспомогательное сочинение дня)').toBe(201);
  const id = created.data.id as number;

  const patched = await axios.patch(
    `/essays/${id}`,
    { text: ESSAY_TEXT },
    { ...API, headers: authHeaders(token) },
  );
  expect(patched.status, 'PATCH /essays/:id (вспомогательное сочинение дня)').toBe(200);

  const submitted = await axios.post(
    `/essays/${id}/submit`,
    {},
    { ...API, headers: authHeaders(token) },
  );
  expect(submitted.status, 'POST /essays/:id/submit (вспомогательное сочинение дня)').toBe(200);
  expect(['submitted', 'reviewed']).toContain(submitted.data.status);

  return id;
}

/* ═══════════════════════ закрытость (без JWT) ═══════════════════════ */

test.describe('План: закрытость без JWT (API)', () => {
  test('ручки /api/planner недоступны без токена и не отдают ни активности, ни цели', async () => {
    // Активность и цель — личные данные владельца, поэтому все четыре ручки
    // под JWT (как `exercises`/`settings`).
    const requests: Array<{ name: string; run: () => Promise<any> }> = [
      { name: 'GET /planner/stats', run: () => axios.get('/planner/stats', API) },
      {
        name: 'POST /planner/time',
        run: () => axios.post('/planner/time', { module: 'cards', seconds: 60 }, API),
      },
      { name: 'GET /planner/goal', run: () => axios.get('/planner/goal', API) },
      {
        name: 'PATCH /planner/goal',
        run: () => axios.patch('/planner/goal', { dailyIntensity: 50 }, API),
      },
    ];

    for (const { name, run } of requests) {
      const res = await run();
      expect(res.status, `${name} без токена должен отвечать 401`).toBe(401);

      // В отказе нет ни статистики, ни цели — 401 это «нельзя», а не «вот данные».
      for (const field of ['today', 'days', 'goal', 'dailyIntensity', 'mix', 'streak']) {
        expect(res.data, `${name}: в отказе не должно быть поля «${field}»`).not.toHaveProperty(
          field,
        );
      }
    }

    // Мусорный токен — тоже 401 (не 500): подпись проверяется до обращения к БД.
    const junk = await axios.get('/planner/stats', {
      ...API,
      headers: { Authorization: 'Bearer not-a-jwt' },
    });
    expect(junk.status).toBe(401);
  });
});

/* ═════════════════ форма ответа GET /planner/stats (API) ═════════════════ */

test.describe('План: форма GET /planner/stats (API)', () => {
  test('today/goal, ровно 7 дней по возрастанию, byModule по шести модулям, streak и открытия', async () => {
    const token = await getAdminToken();
    const stats = await getStats(token);

    /* ── today ── */
    expect(stats.today.date, 'today.date — календарный день YYYY-MM-DD').toMatch(DATE_RE);
    expect(typeof stats.today.intensity, 'today.intensity — число').toBe('number');
    expect(stats.today.intensity, 'интенсивность не отрицательна').toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(stats.today.seconds), 'today.seconds — целые секунды').toBe(true);
    expect(stats.today.seconds).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(stats.today.goalIntensity), 'goalIntensity — целое').toBe(true);
    expect(stats.today.goalIntensity).toBeGreaterThanOrEqual(0);
    expect(stats.today.goalIntensity).toBeLessThanOrEqual(DAILY_INTENSITY_MAX);

    /* ── goal ── */
    expect(stats.today.goalIntensity, 'goalIntensity в today = goal.dailyIntensity').toBe(
      stats.goal.dailyIntensity,
    );
    expect(Number.isInteger(stats.goal.dailyIntensity), 'dailyIntensity — целое').toBe(true);
    expect(stats.goal.dailyIntensity).toBeGreaterThanOrEqual(0);
    expect(stats.goal.dailyIntensity).toBeLessThanOrEqual(DAILY_INTENSITY_MAX);

    let mixSum = 0;
    for (const module of PLANNER_MIX_MODULES) {
      const share = stats.goal.mix[module];
      expect(Number.isInteger(share), `mix.${module} — целое число процентов`).toBe(true);
      expect(share, `mix.${module} в границах 0..100`).toBeGreaterThanOrEqual(0);
      expect(share, `mix.${module} в границах 0..100`).toBeLessThanOrEqual(100);
      mixSum += share;
    }
    expect(Object.keys(stats.goal.mix).sort(), 'в миксе пять долей — с чтением').toEqual(
      [...PLANNER_MIX_MODULES].sort(),
    );
    expect([0, 100], `сумма микса — 0 (не задан) или 100, а не ${mixSum}`).toContain(mixSum);

    /* ── days: ровно 7, от 6 дней назад до сегодня ── */
    expect(stats.days, 'недельная витрина — ровно 7 дней').toHaveLength(7);

    const expectedDates = Array.from({ length: 7 }, (_, index) =>
      addDays(stats.today.date, index - 6),
    );
    expect(
      stats.days.map((day) => day.date),
      'дни идут по возрастанию, от 6 дней назад до сегодня',
    ).toEqual(expectedDates);

    for (const day of stats.days) {
      expect(day.intensity, `${day.date}: интенсивность — число ≥ 0`).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(day.seconds), `${day.date}: секунды — целые`).toBe(true);
      expect(day.seconds, `${day.date}: секунды ≥ 0`).toBeGreaterThanOrEqual(0);

      // `byModule` — все шесть модулей (включая чтение), у пустого дня нули,
      // а не пропуск ключей.
      expect(
        Object.keys(day.byModule).sort(),
        `${day.date}: в byModule ровно шесть модулей`,
      ).toEqual([...PLANNER_MODULES].sort());
      let byModuleSum = 0;
      for (const module of PLANNER_MODULES) {
        const points = day.byModule[module];
        expect(typeof points, `${day.date}: byModule.${module} — число`).toBe('number');
        expect(points, `${day.date}: byModule.${module} ≥ 0`).toBeGreaterThanOrEqual(0);
        byModuleSum += points;
      }

      // `intensity` — сумма `byModule` (каждое слагаемое округлено до десятых,
      // поэтому допуск 0,4: шесть округлений + округление суммы).
      expect(
        Math.abs(day.intensity - byModuleSum),
        `${day.date}: intensity (${day.intensity}) = сумма byModule (${byModuleSum})`,
      ).toBeLessThanOrEqual(0.4);
    }

    /* ── today = последний день окна ── */
    const today = todayDay(stats);
    expect(today.date, 'последний день окна — сегодня').toBe(stats.today.date);
    expect(today.intensity, 'today.intensity = интенсивность последнего дня').toBe(
      stats.today.intensity,
    );
    expect(today.seconds, 'today.seconds = секунды последнего дня').toBe(stats.today.seconds);

    /* ── streak, пропуски, открытия (D25 отдельной строкой) ── */
    expectStreakAndGapsConsistent(stats);

    expect(Number.isInteger(stats.opens.week), 'opens.week — целое').toBe(true);
    expect(Number.isInteger(stats.opens.today), 'opens.today — целое').toBe(true);
    expect(Number.isInteger(stats.opens.streak), 'opens.streak — целое').toBe(true);
    expect(stats.opens.week, 'открытий за неделю не меньше, чем за сегодня').toBeGreaterThanOrEqual(
      stats.opens.today,
    );
    expect(stats.opens.today).toBeGreaterThanOrEqual(0);
    expect(stats.opens.streak).toBeGreaterThanOrEqual(0);
  });
});

/* ═════════════════ время активности POST /planner/time (API) ═════════════════ */

test.describe('План: время активности (API)', () => {
  test('POST /time прибавляет секунды к сегодняшнему дню и валидирует тело', async () => {
    test.setTimeout(120_000);

    const token = await getAdminToken();
    const before = await getStats(token);
    const today = before.today.date;

    /* ── Прибавление: одна строка агрегата на (день, модуль) ── */
    const first = await postTime(token, { module: 'cards', seconds: 60 });
    expect(first.status, 'POST /planner/time').toBe(201);
    expect(first.data).toMatchObject({ ok: true, day: today, module: 'cards' });
    const cardsSeconds = Number(first.data.seconds);
    expect(Number.isInteger(cardsSeconds), 'в ответе — накопленные секунды модуля').toBe(true);
    expect(cardsSeconds, 'первая пачка уже в агрегате').toBeGreaterThanOrEqual(60);

    // Второй POST того же модуля — прибавляется к накопленному, а не заменяет.
    const second = await postTime(token, { module: 'cards', seconds: 30 });
    expect(second.status).toBe(201);
    expect(second.data.seconds, 'секунды складываются').toBe(cardsSeconds + 30);

    // Другой модуль — своя строка агрегата (и своя сумма секунд).
    const other = await postTime(token, { module: 'drills', seconds: 1 });
    expect(other.status, 'второй модуль пишется отдельно').toBe(201);
    expect(other.data).toMatchObject({ ok: true, day: today, module: 'drills' });
    expect(Number(other.data.seconds), 'у своего модуля свои секунды').toBeGreaterThanOrEqual(1);

    // Чтение (этап 9): `useActivityTime('reading')` на `/reading/:id` шлёт тот же
    // запрос — модуль `reading` принимается наравне с остальными.
    const reading = await postTime(token, { module: 'reading', seconds: 5 });
    expect(reading.status, 'POST /planner/time с модулем reading').toBe(201);
    expect(reading.data).toMatchObject({ ok: true, day: today, module: 'reading' });
    expect(
      Number(reading.data.seconds),
      'у чтения своя строка агрегата (накопленные секунды модуля)',
    ).toBeGreaterThanOrEqual(5);

    /* ── Статистика видит прибавку: 60 + 30 + 1 + 5 ── */
    const after = await getStats(token);
    expect(after.today.date, 'сутки не сменились за время теста').toBe(today);
    expect(after.today.seconds, 'сегодняшние секунды выросли на 96').toBe(
      before.today.seconds + 96,
    );
    expect(todayDay(after).seconds, 'и в дне недели — те же секунды').toBe(
      before.today.seconds + 96,
    );

    /* ── Валидация тела: 400 с русским сообщением ── */
    const invalid: Array<{ name: string; body: Record<string, unknown> }> = [
      { name: 'чужой модуль', body: { module: 'sleep', seconds: 60 } },
      { name: 'ноль секунд', body: { module: 'cards', seconds: 0 } },
      { name: 'больше часа за запрос', body: { module: 'cards', seconds: 4000 } },
      { name: 'отрицательные секунды', body: { module: 'cards', seconds: -10 } },
      { name: 'дробные секунды', body: { module: 'cards', seconds: 1.5 } },
      { name: 'секунды не число', body: { module: 'cards', seconds: 'abc' } },
      { name: 'пустой модуль', body: { module: '', seconds: 10 } },
      { name: 'пустое тело', body: {} },
    ];

    for (const { name, body } of invalid) {
      const res = await postTime(token, body);
      expect(res.status, `${name} → 400`).toBe(400);
      expectRussianMessage(res.data, name);
    }

    // Отказ ничего не записал: секунды остались те же.
    const unchanged = await getStats(token);
    expect(unchanged.today.seconds, 'отклонённые запросы секунды не меняют').toBe(
      after.today.seconds,
    );
  });
});

/* ═════════════════ цель GET/PATCH /planner/goal (API) ═════════════════ */

test.describe('План: цель (API)', () => {
  test('GET/PATCH /goal: сохранение, частичный патч, сумма микса ≠ 100 → 400, 501 → 400', async () => {
    test.setTimeout(120_000);

    const token = await getAdminToken();
    // Снимок цели владельца: тест меняет её и обязан вернуть как было.
    const original = await getGoal(token);

    try {
      /* ── Форма ответа ── */
      expect(Number.isInteger(original.dailyIntensity), 'dailyIntensity — целое').toBe(true);
      expect(original.dailyIntensity).toBeGreaterThanOrEqual(0);
      expect(original.dailyIntensity).toBeLessThanOrEqual(DAILY_INTENSITY_MAX);
      expect(
        Object.keys(original.mix).sort(),
        'mix — пять долей (cards, exercises, essays, chat, reading)',
      ).toEqual([...PLANNER_MIX_MODULES].sort());

      /* ── Сохранение цели целиком ── */
      const target: PlannerGoal = {
        dailyIntensity: 120,
        mix: { cards: 40, exercises: 30, essays: 20, chat: 10, reading: 0 },
      };
      const saved = await patchGoal(token, target);
      expect(saved.status, 'PATCH /planner/goal').toBe(200);
      expect(saved.data, 'ответ — новая цель целиком').toEqual(target);
      expect(await getGoal(token), 'GET отдаёт сохранённое').toEqual(target);

      // `stats` подставляет ту же цель и знаменатель дня.
      const withGoal = await getStats(token);
      expect(withGoal.goal, 'stats.goal = сохранённая цель').toEqual(target);
      expect(withGoal.today.goalIntensity, 'goalIntensity = dailyIntensity').toBe(120);

      /* ── Частичный патч: только интенсивность ── */
      const partial = await patchGoal(token, { dailyIntensity: 80 });
      expect(partial.status).toBe(200);
      expect(partial.data, 'микс при частичном патче не теряется').toEqual({
        dailyIntensity: 80,
        mix: target.mix,
      });

      /* ── Частичный патч микса: пять долей (с чтением), сумма сходится (100) ── */
      const mixed: PlannerGoal = {
        dailyIntensity: 80,
        mix: { cards: 30, exercises: 25, essays: 20, chat: 15, reading: 10 },
      };
      const partialMix = await patchGoal(token, {
        mix: { cards: 30, exercises: 25, essays: 20, chat: 15, reading: 10 },
      });
      expect(partialMix.status, 'частичный патч микса').toBe(200);
      expect(partialMix.data).toEqual(mixed);
      expect(await getGoal(token)).toEqual(mixed);

      /* ── Сумма микса ≠ 100 → 400, цель не меняется ── */
      // Пять долей в сумме 95 (чтение 5 вместо 10).
      const badSum = await patchGoal(token, {
        mix: { cards: 30, exercises: 25, essays: 20, chat: 15, reading: 5 },
      });
      expect(badSum.status, 'сумма микса 95 → 400').toBe(400);
      expectRussianMessage(badSum.data, 'сумма микса 95');

      // Патч одной доли ломает сумму поверх сохранённого (60+25+20+15+10 = 130).
      const badPartial = await patchGoal(token, { mix: { cards: 60 } });
      expect(badPartial.status, 'частичный патч, ломающий сумму → 400').toBe(400);
      expectRussianMessage(badPartial.data, 'частичный патч 130');

      expect(await getGoal(token), 'отклонённые патчи цель не изменили').toEqual(mixed);

      /* ── Границы dailyIntensity ── */
      const tooBig = await patchGoal(token, { dailyIntensity: 501 });
      expect(tooBig.status, 'dailyIntensity 501 → 400').toBe(400);
      expectRussianMessage(tooBig.data, 'dailyIntensity 501');

      const negative = await patchGoal(token, { dailyIntensity: -1 });
      expect(negative.status, 'dailyIntensity -1 → 400').toBe(400);

      const fractional = await patchGoal(token, { dailyIntensity: 1.5 });
      expect(fractional.status, 'дробная интенсивность → 400').toBe(400);

      const badShare = await patchGoal(token, {
        mix: { cards: 101, exercises: 0, essays: 0, chat: 0, reading: 0 },
      });
      expect(badShare.status, 'доля больше 100 → 400').toBe(400);
      expectRussianMessage(badShare.data, 'доля 101');

      const maxOk = await patchGoal(token, { dailyIntensity: DAILY_INTENSITY_MAX });
      expect(maxOk.status, '500 — верхняя граница, она допустима').toBe(200);

      /* ── Все нули — «цель не задана» ── */
      const zero = await patchGoal(token, {
        dailyIntensity: 0,
        mix: { cards: 0, exercises: 0, essays: 0, chat: 0, reading: 0 },
      });
      expect(zero.status, 'нулевая цель — это «снять цель», а не ошибка').toBe(200);
      expect(zero.data).toEqual({
        dailyIntensity: 0,
        mix: { cards: 0, exercises: 0, essays: 0, chat: 0, reading: 0 },
      });
      const noGoal = await getStats(token);
      expect(noGoal.today.goalIntensity, 'цель 0 — «цель не задана» на экране').toBe(0);
      expect(noGoal.goal.dailyIntensity).toBe(0);

      /* ── Без регрессий: старый клиент без чтения (четыре доли, сумма 100) ──
         `reading` не прислан — доля чтения остаётся нулевой, сумма 100 сходится. */
      const legacy = await patchGoal(token, {
        mix: { cards: 40, exercises: 30, essays: 20, chat: 10 },
      });
      expect(legacy.status, 'микс из четырёх долей (без reading) — всё ещё 200').toBe(200);
      expect(legacy.data, 'в ответе — все пять долей, чтение 0').toEqual({
        dailyIntensity: 0,
        mix: { cards: 40, exercises: 30, essays: 20, chat: 10, reading: 0 },
      });
    } finally {
      // Цель владельца возвращается к снимку до теста — даже если он упал.
      const restored = await patchGoal(token, {
        dailyIntensity: original.dailyIntensity,
        mix: original.mix,
      });
      expect(restored.status, 'цель владельца восстановлена').toBe(200);
    }
  });
});

/* ════════ интенсивность по модулям на своих действиях (API) ════════ */

test.describe('План: интенсивность по модулям (API)', () => {
  test('повторение (1/1/3), упражнение (2), сочинение (0,15/слово), реплика (1), отработка (2)', async () => {
    test.setTimeout(180_000);

    const token = await getAdminToken();
    const marker = `${RUN_ID}-plan`;

    const originalSettings = await getSettings(token);
    const createdLexemes: number[] = [];
    let auxEssayId: number | null = null;
    let essayId: number | null = null;
    let sessionId: number | null = null;

    try {
      /* ── Гигиена дня сочинений: пол 3 балла действует на СУММУ слов дня ──
         Если в дне лежит чужое короткое сочинение (например, 14 слов от
         `POST /api/progress/essay` в `error-tracking.spec`), то `0,15 × 14 = 2,1`
         поднимается полом до 3 — и измеряемое сочинение на 40 слов даёт дельту
         5,1 вместо 6. Поэтому ДО снимка `before` поднимаем базу дня до 40 слов
         вспомогательным сочинением (оно убирается в `finally`).
         Пол и потолок — контракт продукта, веса не меняются. */
      const todayDate = (await getStats(token)).today.date;
      auxEssayId = await ensureEssayDayBase(token, todayDate, marker);

      const before = await getStats(token);
      const today = before.today.date;
      const pointsBefore = { ...todayDay(before).byModule };
      const essayWordsBefore = await countedEssayWordsToday(token, today);

      expect(
        essayWordsBefore,
        'база дня сочинений — не меньше 40 слов: пол 3 не искажает дельту',
      ).toBeGreaterThanOrEqual(ESSAY_BASE_WORDS);

      /* ── Настройки: чтобы наши новые карточки попали в очередь и хватило
            дневного лимита продукции (как в `exercises.spec.ts`) ── */
      const bumped = await patchSettings(token, {
        cards: { newPerDay: MAX_NEW_PER_DAY, productionPerDay: MAX_PRODUCTION_PER_DAY },
      });
      expect(bumped.status, 'PATCH /settings (лимиты на время теста)').toBe(200);

      /* ── Свои слова: два слова → четыре карточки (по две на слово) ── */
      for (const index of [1, 2]) {
        const seed = {
          text: `zeppelin ${marker} ${index}`,
          translation: `дирижабль ${marker} ${index}`,
          context: `The silent zeppelin ${marker} ${index} crossed the frozen river at dawn.`,
        };
        const res = await axios.post('/lexemes', seed, { ...API, headers: authHeaders(token) });
        expect(res.status, `POST /lexemes (${seed.text})`).toBe(201);
        createdLexemes.push(res.data.id as number);
      }

      const queue = await getQueue(token);
      const ownCards = queue.cards
        .filter((card) => card.lexeme.text.includes(marker))
        .map((card) => card.id)
        .filter((id, index, list) => list.indexOf(id) === index);

      expect(
        ownCards.length,
        'карточки наших слов должны быть в очереди (лимит новых поднят)',
      ).toBeGreaterThanOrEqual(3);

      /* ── Карточки: self = 1, choice = 1, production = 3 ──
         Разные карточки: повторная оценка той же карточки в окне 5 секунд
         не пишется (идемпотентность двойного клика). */
      const reviews: Array<{ cardId: number; mode: 'self' | 'choice' | 'production' }> = [
        { cardId: ownCards[0], mode: 'self' },
        { cardId: ownCards[1], mode: 'choice' },
        { cardId: ownCards[2], mode: 'production' },
      ];
      for (const review of reviews) {
        const res = await axios.post(
          '/reviews',
          { cardId: review.cardId, rating: 'good', mode: review.mode },
          { ...API, headers: authHeaders(token) },
        );
        // `production` без `answer` не зовёт модель (оценка смысла — отдельная
        // ручка) и не тратит разбор, но вес у него свой — 3 балла.
        expect(res.status, `POST /reviews (${review.mode})`).toBe(201);
      }

      /* ── Упражнение: одно задание дневного набора → строка в `exercise_attempts` ── */
      const daily = await axios.get('/exercises/daily', { ...API, headers: authHeaders(token) });
      expect(daily.status, 'GET /exercises/daily').toBe(200);
      const items = (daily.data?.items ?? []) as Array<{ itemId: string }>;
      expect(items.length, 'в дневном наборе есть хотя бы одно задание').toBeGreaterThan(0);

      const attempt = await axios.post(
        '/exercises/attempt',
        {
          attemptId: randomUUID(),
          startedAt: new Date().toISOString(),
          // Заведомо неверный ответ: вес — за усилие, а не за правильность.
          answers: [{ itemId: items[0].itemId, answer: WRONG_ANSWER }],
        },
        { ...API, headers: authHeaders(token) },
      );
      expect(attempt.status, 'POST /exercises/attempt').toBe(201);
      expect(attempt.data.total, 'в попытке одно задание').toBe(1);

      /* ── Занятие: одна реплика ученика (ответ модели не нужен) ── */
      const session = await axios.post(
        '/sessions',
        { title: `${marker}: занятие` },
        { ...API, headers: authHeaders(token) },
      );
      expect(session.status, 'POST /sessions').toBe(201);
      sessionId = session.data.id as number;

      // Реплика сохраняется ДО обращения к модели (см. `ChatService.streamReply`),
      // поэтому поток можно не дочитывать: ответ модели на интенсивность не влияет.
      await fetch(`${API_URL}/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
        body: JSON.stringify({ content: `${marker}: hello there` }),
        signal: AbortSignal.timeout(30_000),
      })
        .then((res) => res.text())
        .catch(() => {
          // Обрыв потока (модель недоступна) не мешает: реплика уже записана.
        });

      /* ── Отработка: одна попытка → строка в `drill_attempts` ──
         Ответ один (шаблонное задание темы) и заведомо неверный: попытка
         пишет событие журнала (`source = 'drill'`, append-only, как в
         `progress-drills.spec.ts`), поэтому заданий минимум — одно. */
      const tasks = await axios.get('/drills', {
        ...API,
        headers: authHeaders(token),
        params: { topic: DRILL_TOPIC },
      });
      expect(tasks.status, `GET /drills?topic=${DRILL_TOPIC}`).toBe(200);
      const drillTasks = (tasks.data?.tasks ?? []) as Array<{
        eventId: number | null;
        templateIndex: number | null;
      }>;
      expect(drillTasks.length, 'у темы есть хотя бы одно задание').toBeGreaterThan(0);

      const drillTask = drillTasks[0];
      const drillAttempt = await axios.post(
        '/drills/attempt',
        {
          topic: DRILL_TOPIC,
          startedAt: new Date().toISOString(),
          answers: [
            {
              eventId: drillTask.eventId,
              templateIndex: drillTask.templateIndex,
              answer: WRONG_ANSWER,
            },
          ],
        },
        { ...API, headers: authHeaders(token) },
      );
      expect(drillAttempt.status, 'POST /drills/attempt').toBe(201);

      /* ── Сочинение: 40 слов → 0,15 × 40 = 6 баллов (пол 3, потолок 30) ──
         Отправка — ПОСЛЕДНЕЙ: фоновый воркер разбора (`DistillService`) на
         стенде без модели через ~45 с переведёт сочинение в `failed`, а такой
         статус в интенсивность не входит. Между `submit` и снятием статистики
         не должно быть ничего долгого. */
      const essay = await axios.post(
        '/essays',
        { topic: `${marker}: сочинение` },
        { ...API, headers: authHeaders(token) },
      );
      expect(essay.status, 'POST /essays').toBe(201);
      essayId = essay.data.id as number;

      const patched = await axios.patch(
        `/essays/${essayId}`,
        { text: ESSAY_TEXT },
        { ...API, headers: authHeaders(token) },
      );
      expect(patched.status, 'PATCH /essays/:id').toBe(200);
      expect(patched.data.wordCount, 'слов ровно 40').toBe(ESSAY_WORDS.length);

      const submitted = await axios.post(
        `/essays/${essayId}/submit`,
        {},
        { ...API, headers: authHeaders(token) },
      );
      expect(submitted.status, 'POST /essays/:id/submit').toBe(200);
      // Сразу после отправки — `submitted` (воркер разбора мог успеть → `reviewed`).
      // `draft`/`failed` здесь означали бы, что сочинение не попало в интенсивность.
      expect(['submitted', 'reviewed']).toContain(submitted.data.status);

      /* ── Интенсивность: прибавка ровно по весам модулей ── */
      const after = await getStats(token);
      expect(after.today.date, 'сутки не сменились за время теста').toBe(today);

      const pointsAfter = todayDay(after).byModule;
      const delta = (module: PlannerModule): number =>
        Math.round((pointsAfter[module] - pointsBefore[module]) * 10) / 10;

      expect(delta('cards'), 'карточки: self 1 + choice 1 + production 3').toBe(5);
      expect(delta('exercises'), 'упражнение: один ответ = 2 балла').toBe(2);

      /* ── Сочинение: 40 слов × 0,15 = 6 баллов (пол 3, потолок 30) ──
         Слова дня читаем из API (`GET /essays`): база дня произвольная (чужие
         сочинения, наше вспомогательное, статус после фонового разбора), а пол
         и потолок считаются от суммы слов дня, а не от одного сочинения.
         При базе ≥ 20 слов и сумме ≤ 200 слов (потолок 30) прибавка — ровно 6. */
      const essayWordsAfter = await countedEssayWordsToday(token, today);
      // Слова дня без нашего сочинения — база, к которой применяется пол/потолок.
      const essayBaseWords = essayWordsAfter - ESSAY_WORDS.length;
      const expectedEssayDelta =
        Math.round((essayDayPoints(essayWordsAfter) - essayDayPoints(essayBaseWords)) * 10) / 10;

      if (essayBaseWords >= ESSAY_FLOOR_WORDS && essayWordsAfter <= ESSAY_CAP_WORDS) {
        expect(
          expectedEssayDelta,
          `сочинение: ${ESSAY_WORDS.length} слов × ${ESSAY_POINT_PER_WORD} = ${ESSAY_EXPECTED_POINTS} баллов`,
        ).toBe(ESSAY_EXPECTED_POINTS);
      }

      expect(
        delta('essays'),
        `сочинение: прибавка ${expectedEssayDelta} баллов (слов в дне ${essayBaseWords} → ${essayWordsAfter})`,
      ).toBe(expectedEssayDelta);
      expect(delta('chat'), 'реплика ученика в занятии = 1 балл').toBe(1);
      expect(delta('drills'), 'попытка отработки = 2 балла').toBe(2);
      expect(delta('reading'), 'глав в этом тесте не читали — чтение на нуле').toBe(0);

      // Сумма по модулям = прибавка общей интенсивности дня.
      const expectedTotal = Math.round((5 + 2 + expectedEssayDelta + 1 + 2) * 10) / 10;
      expect(
        Math.round((after.today.intensity - before.today.intensity) * 10) / 10,
        `общая интенсивность дня выросла на сумму весов (${expectedTotal})`,
      ).toBe(expectedTotal);
      expect(todayDay(after).intensity, 'и в дне недели — то же число').toBe(
        after.today.intensity,
      );

      /* ── Серия и пропуски на своих данных: сегодня активен → streak ≥ 1 ── */
      expectStreakAndGapsConsistent(after);
      expect(after.streak, 'после своих действий серия не меньше 1').toBeGreaterThanOrEqual(1);
    } finally {
      /* ── Уборка: слова (вместе с карточками), сочинение, занятие, настройки ── */
      const found = await listLexemes(token, marker).catch(() => []);
      for (const item of found) {
        await axios
          .delete(`/lexemes/${item.id}`, { ...API, headers: authHeaders(token) })
          .catch(() => undefined);
      }
      for (const id of createdLexemes) {
        await axios
          .delete(`/lexemes/${id}`, { ...API, headers: authHeaders(token) })
          .catch(() => undefined);
      }
      if (essayId !== null) {
        await axios
          .delete(`/essays/${essayId}`, { ...API, headers: authHeaders(token) })
          .catch(() => undefined);
      }
      // Вспомогательное сочинение базы дня — тоже своё, убирается вместе с
      // измеряемым: иначе оно осело бы в дне и мешало следующему прогону.
      if (auxEssayId !== null) {
        await axios
          .delete(`/essays/${auxEssayId}`, { ...API, headers: authHeaders(token) })
          .catch(() => undefined);
      }
      if (sessionId !== null) {
        await axios
          .delete(`/sessions/${sessionId}`, { ...API, headers: authHeaders(token) })
          .catch(() => undefined);
      }
      const restored = await patchSettings(token, {
        cards: {
          newPerDay: originalSettings.cards.newPerDay,
          productionPerDay: originalSettings.cards.productionPerDay,
        },
      });
      expect(restored.status, 'лимиты карточек восстановлены').toBe(200);
    }
  });
});

/* ════════ интенсивность чтения: дочитанные главы книги (API) ════════ */

test.describe('План: интенсивность чтения (API)', () => {
  test('дочитанная глава книги = 2 балла; скролл в главе и возврат назад — не события', async () => {
    test.setTimeout(120_000);

    // Чтение (этап 9) считается на сервере из своего журнала `reading_events`:
    // строку туда пишет `BooksService.saveProgress` при переходе `chapterIndex`
    // **вперёд**, а не клиент. Поэтому «свои данные» — это своя книга и свои
    // переходы по главам; веса те же, что у остальных модулей, — дельтой.
    const token = await getAdminToken();
    const title = `E2E Reading Plan ${RUN_ID}`;

    const before = await getStats(token);
    const today = before.today.date;
    const pointsBefore = { ...todayDay(before).byModule };

    /* ── Своя книга на прогон: две главы — есть куда перейти вперёд ── */
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buildEpubBook({ title }))]), 'e2e-plan-reading.epub');
    const created = await axios.post('/books', form, {
      ...API,
      headers: authHeaders(token),
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
    });
    expect(created.status, 'POST /books (своя книга)').toBe(201);
    const bookId = created.data.id as number;
    expect(created.data.chapters, 'у книги две главы').toBe(2);

    /** Сохранить позицию чтения (то же, что делает читалка при листании). */
    const saveProgress = (body: { chapterIndex: number; charOffset: number; percent: number }) =>
      axios.patch(`/books/${bookId}/progress`, body, { ...API, headers: authHeaders(token) });

    /** Прибавка баллов модуля к снимку до теста (дельта, а не абсолютное число). */
    const deltaOf = (stats: PlannerStats, module: PlannerModule): number =>
      Math.round((todayDay(stats).byModule[module] - pointsBefore[module]) * 10) / 10;

    try {
      /* ── Переход 0 → 1: глава дочитана → одна строка `reading_events` ── */
      const forward = await saveProgress({ chapterIndex: 1, charOffset: 0, percent: 50 });
      expect(forward.status, 'PATCH /books/:id/progress (глава вперёд)').toBe(200);

      const afterFirst = await getStats(token);
      expect(afterFirst.today.date, 'сутки не сменились за время теста').toBe(today);
      expect(
        deltaOf(afterFirst, 'reading'),
        `дочитанная глава = ${READING_CHAPTER_POINTS} балла`,
      ).toBe(READING_CHAPTER_POINTS);

      /* ── Скролл в той же главе и возврат назад — не события ──
         `chapterIndex` не ушёл вперёд → журнал не пишется, баллы не плодятся. */
      const scroll = await saveProgress({ chapterIndex: 1, charOffset: 120, percent: 70 });
      expect(scroll.status, 'тот же chapterIndex (скролл)').toBe(200);
      expect(scroll.data, 'позиция внутри главы сохранилась').toMatchObject({
        chapterIndex: 1,
        charOffset: 120,
        percent: 70,
      });

      const back = await saveProgress({ chapterIndex: 0, charOffset: 0, percent: 10 });
      expect(back.status, 'возврат на главу назад').toBe(200);

      const afterScroll = await getStats(token);
      expect(
        deltaOf(afterScroll, 'reading'),
        'скролл и возврат назад баллов не добавляют',
      ).toBe(READING_CHAPTER_POINTS);

      /* ── Ещё один переход вперёд: вторая дочитанная глава ── */
      const forwardAgain = await saveProgress({ chapterIndex: 1, charOffset: 0, percent: 60 });
      expect(forwardAgain.status, 'переход вперёд ещё раз').toBe(200);

      /* ── Итог: две дочитанные главы × 2 балла, чужие модули не тронуты ── */
      const afterAll = await getStats(token);
      expect(
        deltaOf(afterAll, 'reading'),
        `две дочитанные главы × ${READING_CHAPTER_POINTS} балла`,
      ).toBe(2 * READING_CHAPTER_POINTS);

      for (const module of PLANNER_MODULES) {
        if (module === 'reading') continue;
        expect(deltaOf(afterAll, module), `чтение не двигает модуль «${module}»`).toBe(0);
      }

      expect(
        Math.round((afterAll.today.intensity - before.today.intensity) * 10) / 10,
        'общая интенсивность дня выросла ровно на баллы чтения',
      ).toBe(2 * READING_CHAPTER_POINTS);
      expect(todayDay(afterAll).intensity, 'и в дне недели — то же число').toBe(
        afterAll.today.intensity,
      );
    } finally {
      // Книга убирается из библиотеки (мягко). Строки `reading_events` остаются —
      // это история, как `reviews`/`drill_attempts`, удалить её через API нельзя.
      await axios
        .delete(`/books/${bookId}`, { ...API, headers: authHeaders(token) })
        .catch(() => undefined);
    }
  });
});
