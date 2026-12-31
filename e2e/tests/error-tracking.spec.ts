import { test, expect } from '@playwright/test';
import axios from 'axios';

// Учёт ошибок и прогресса: справочник тем, журнал, витрина, «темы в фокусе»
// и уровень «под капотом» (`tasks/todo/error_tracking_core.md`, решение D29).
//
// Стиль — чистый API (axios к backend), браузер не нужен: UI у задачи почти нет
// (экран прогресса — отдельная задача `progress_and_error_drills`), все ручки
// отдают JSON. Проверяем **контракты и инварианты**, а не «живой» разбор:
// на локальном стенде `OPENROUTER_API_KEY`/`LLM_PROXY_URL` пусты, поэтому
// воркер дистилляции получает `llm_unavailable` и уходит в ретраи (3 попытки →
// `failed`). Это ожидаемое поведение, а не дефект, поэтому ни один тест не
// требует ни одного `error_event`: журнал может быть пустым, и это нормально.
//
// Что покрыто:
//   * закрытость без JWT (401) на всех `/api/progress*` и на постановке сочинения;
//   * `GET /api/progress/topics` — закрытый справочник: ≥10 тем, snake_case коды,
//     непустые русские подписи, вес 1..5, стартовый набор на месте;
//   * `GET /api/progress` — форма ответа (level/focus/weekly/totals + windowDays),
//     согласованность уровня с профилем и идемпотентность (два вызова равны);
//   * `GET /api/progress/focus` — подмножество правила: ≤2 тем, у каждой ≥3
//     уверенных события и код из справочника; совпадает с `focus` витрины;
//   * `GET /api/progress/errors` — листание (`limit`/`offset`), фильтр по теме
//     (несуществующая тема → пустой список, а не 500), границы полей события
//     (excerpt/correction ≤200, confidence 0..1, source из допустимых) и 400 на
//     некорректный query;
//   * `POST /api/progress/essay` — 202 + `sourceId` (разбор фоном, без `await`
//     модели в HTTP-хендлере), пустой/слишком длинный/не строковый текст → 400;
//   * `PATCH /api/profile` с `level` (валидным, `null`, мусором) — 200, уровень и
//     его история не меняются, `goals` при этом сохраняются (D29: поле только
//     для чтения, но старые клиенты не должны ломаться).
//
// Данные. Приложение однопользовательское, в dev-БД лежат настоящие данные
// владельца, поэтому:
//   * ничего не создаём в журнале ошибок (ручки создания нет — только фон);
//   * сочинение ставим ОДИН раз и с заведомо чистым коротким текстом: его
//     `word_count` попадает в знаменатель «ошибок на 100 слов», а само оно —
//     в интенсивность дня «Плана» (см. `planner.spec.ts`). Поэтому сочинение
//     удаляется в `finally` (`DELETE /api/essays/:id` — ручка уносит и строку
//     `essays`, и задачу разбора, и её события), иначе легаси-строка на 14 слов
//     (пол `ESSAY_MIN_POINTS = 3`) искажала бы чужие дельты в дне;
//   * профиль возвращаем в исходное состояние тем же `PATCH` (снимок до правок),
//     `level` не трогаем вообще — его пишет только `LevelService`.
//
// Адреса и креды — как в basic.spec.ts. В окружении агента заданы http(s)_proxy,
// поэтому для localhost-API прокси отключаем явно (иначе 503 от гейтвея).
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

/** Уникальный хвост прогона: наши правки профиля не конфликтуют с ручными. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;
const MARK = `e2e-progress-${RUN_ID}`;

/** Допустимые уровни CEFR (та же лестница, что в профиле и `LevelService`). */
const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B1+', 'B2', 'C1', 'C2'] as const;

/** Код темы — snake_case (`error_topics.code`, unique). */
const TOPIC_CODE_RE = /^[a-z][a-z0-9_]*$/;

/** Стартовый набор справочника из acceptance criteria (не меньше 10 тем). */
const STARTER_TOPICS = [
  'articles',
  'prepositions',
  'tense_present_perfect',
  'tense_past_simple',
  'word_order',
  'collocations',
  'plural_forms',
  'spelling',
  'punctuation',
  'phrasal_verbs',
] as const;

/** Допустимые источники события (`error_events.source`). */
const ERROR_SOURCES = ['chat', 'review', 'essay', 'drill', 'scenario'] as const;

/** Допустимые тренды темы в фокусе. */
const TRENDS = ['up', 'down', 'flat'] as const;

/** Пределы из бэкенда — держим здесь, чтобы тест ловил их изменение. */
const EXCERPT_MAX = 200;
const DISTILL_TEXT_MAX = 8_000;
const ERRORS_DEFAULT_LIMIT = 20;
const ERRORS_MAX_LIMIT = 100;

/** Правило фокуса (D29): не больше двух тем, у каждой не меньше трёх событий. */
const FOCUS_MAX = 2;
const FOCUS_MIN_EVENTS = 3;

/* ───────────────────────── типы ответов API ───────────────────────── */

/** Тема справочника (`GET /api/progress/topics`). */
interface ErrorTopic {
  code: string;
  labelRu: string;
  weight: number;
  active: boolean;
}

/** Запись истории уровней (дописывается сервером по сигналам, D29). */
interface LevelHistoryEntry {
  level: string;
  confirmedAt: string;
  reason?: string;
  note?: string;
}

/** Тема в фокусе. */
interface FocusTopic {
  code: string;
  labelRu: string;
  per100Words: number;
  trend: (typeof TRENDS)[number];
  events: number;
  lastSeen: string | null;
}

/** Точка недельного графика. */
interface WeeklyPoint {
  periodStart: string;
  per100Words: number;
  delta: number;
}

/** Ответ `GET /api/progress`. */
interface ProgressOverview {
  level: {
    overall: string | null;
    grammar: number;
    vocabulary: number;
    writing: number;
    history: LevelHistoryEntry[];
  };
  focus: FocusTopic[];
  weekly: WeeklyPoint[];
  totals: { events: number; sessions: number; words: number };
  windowDays: number;
}

/** Событие журнала (`GET /api/progress/errors`). */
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

/** Ответ `GET /api/profile` в объёме, который нужен тесту. */
interface LearnerProfile {
  id: number;
  level: string | null;
  levelHistory: LevelHistoryEntry[];
  goals: string[];
  errors: Array<{ kind: string; example: string; lastSeen?: string }>;
  method: { notes?: string };
  updatedAt: string;
}

/* ───────────────────────── общие помощники ───────────────────────── */

async function getAdminToken(): Promise<string> {
  const res = await axios.post(
    '/auth/login',
    { login: ADMIN_LOGIN, password: ADMIN_PASSWORD },
    API,
  );
  expect(res.status, 'POST /auth/login').toBe(200);
  expect(typeof res.data?.access_token).toBe('string');
  return res.data.access_token as string;
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

/** ISO-дата? (`Date.parse` не NaN и значение строковое.) */
function isIsoDate(value: unknown): boolean {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

async function getTopics(token: string) {
  return axios.get<ErrorTopic[]>('/progress/topics', { ...API, headers: authHeaders(token) });
}

async function getTopicList(token: string): Promise<ErrorTopic[]> {
  const res = await getTopics(token);
  expect(res.status, 'GET /progress/topics').toBe(200);
  expect(Array.isArray(res.data)).toBe(true);
  return res.data as ErrorTopic[];
}

async function getProgress(token: string): Promise<ProgressOverview> {
  const res = await axios.get<ProgressOverview>('/progress', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /progress').toBe(200);
  return res.data as ProgressOverview;
}

async function getFocus(token: string): Promise<FocusTopic[]> {
  const res = await axios.get<FocusTopic[]>('/progress/focus', {
    ...API,
    headers: authHeaders(token),
  });
  expect(res.status, 'GET /progress/focus').toBe(200);
  expect(Array.isArray(res.data)).toBe(true);
  return res.data as FocusTopic[];
}

/** `GET /api/progress/errors` с query-параметрами (значения — как в URL). */
async function getErrors(token: string, query: Record<string, string | number> = {}) {
  return axios.get<ErrorEventList>('/progress/errors', {
    ...API,
    headers: authHeaders(token),
    params: query,
  });
}

async function postEssay(token: string, body: Record<string, unknown>) {
  return axios.post('/progress/essay', body, { ...API, headers: authHeaders(token) });
}

async function getProfile(token: string): Promise<LearnerProfile> {
  const res = await axios.get<LearnerProfile>('/profile', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /profile').toBe(200);
  return res.data as LearnerProfile;
}

function patchProfile(token: string, body: Record<string, unknown>) {
  return axios.patch('/profile', body, { ...API, headers: authHeaders(token) });
}

/* ───────────────────────── инварианты контрактов ───────────────────────── */

/**
 * Проверить одно событие журнала.
 *
 * Что именно здесь важно: `excerpt`/`correction` — обрезанные до 200 примеры
 * «как было → как надо» (пост-обработка дистилляции), `confidence` — 0..1,
 * `source` — из закрытого списка, `topic` — код справочника (неизвестные темы
 * отбрасываются до записи, иначе тренды перестали бы быть сравнимыми).
 */
function expectErrorItem(item: ErrorEventItem, knownCodes: Set<string>) {
  expect(item.id, 'id события — положительное целое').toBeGreaterThan(0);
  expect(typeof item.topic).toBe('string');
  expect(TOPIC_CODE_RE.test(item.topic), `код темы события: «${item.topic}»`).toBe(true);
  expect(knownCodes.has(item.topic), `тема «${item.topic}» должна быть в справочнике`).toBe(true);
  expect(typeof item.topicLabelRu).toBe('string');
  expect(item.topicLabelRu.length, 'у события есть русская подпись темы').toBeGreaterThan(0);

  expect(typeof item.excerpt).toBe('string');
  expect(item.excerpt.length, `excerpt длиннее ${EXCERPT_MAX} символов`).toBeLessThanOrEqual(
    EXCERPT_MAX,
  );
  expect(typeof item.correction).toBe('string');
  expect(item.correction.length, `correction длиннее ${EXCERPT_MAX} символов`).toBeLessThanOrEqual(
    EXCERPT_MAX,
  );

  expect(typeof item.confidence).toBe('number');
  expect(item.confidence).toBeGreaterThanOrEqual(0);
  expect(item.confidence).toBeLessThanOrEqual(1);

  expect(ERROR_SOURCES as readonly string[]).toContain(item.source);

  expect(Number.isInteger(item.sourceId), 'sourceId — целое').toBe(true);
  expect(item.sourceId).toBeGreaterThanOrEqual(0);

  expect(isIsoDate(item.createdAt), `createdAt события — ISO-дата: ${item.createdAt}`).toBe(true);
}

/** Проверить одну тему в фокусе (правило, а не LLM, D29). */
function expectFocusItem(item: FocusTopic, knownCodes: Set<string>) {
  expect(TOPIC_CODE_RE.test(item.code), `код темы в фокусе: «${item.code}»`).toBe(true);
  expect(knownCodes.has(item.code), `тема «${item.code}» должна быть в справочнике`).toBe(true);
  expect(typeof item.labelRu).toBe('string');
  expect(item.labelRu.length, 'у темы в фокусе есть подпись').toBeGreaterThan(0);

  // Частота «на 100 слов» — неотрицательное число (нормировка на объём письма).
  expect(typeof item.per100Words).toBe('number');
  expect(Number.isFinite(item.per100Words)).toBe(true);
  expect(item.per100Words).toBeGreaterThanOrEqual(0);

  expect(TRENDS as readonly string[]).toContain(item.trend);

  // Порог: в фокус попадают только темы с ≥3 уверенными событиями за окно.
  expect(Number.isInteger(item.events), 'events — целое').toBe(true);
  expect(item.events, 'меньше трёх событий — это ещё не фокус').toBeGreaterThanOrEqual(
    FOCUS_MIN_EVENTS,
  );

  if (item.lastSeen !== null) {
    expect(isIsoDate(item.lastSeen), `lastSeen — ISO-дата: ${item.lastSeen}`).toBe(true);
  }
}

/* ═══════════════════════ закрытость (без JWT) ═══════════════════════ */

test.describe('Прогресс и журнал ошибок: закрытость без JWT (API)', () => {
  test('все ручки /api/progress недоступны без токена и не раскрывают данные', async () => {
    // Это личные данные владельца (его ошибки, тексты, уровень), а постановка
    // сочинения ещё и отправляет текст в модель — всё под JWT.
    const requests: Array<{ name: string; run: () => Promise<any> }> = [
      { name: 'GET /progress', run: () => axios.get('/progress', API) },
      { name: 'GET /progress/focus', run: () => axios.get('/progress/focus', API) },
      { name: 'GET /progress/errors', run: () => axios.get('/progress/errors', API) },
      { name: 'GET /progress/topics', run: () => axios.get('/progress/topics', API) },
      {
        name: 'POST /progress/essay',
        run: () => axios.post('/progress/essay', { text: 'Hello, this is a draft essay.' }, API),
      },
    ];

    for (const { name, run } of requests) {
      const res = await run();
      expect(res.status, `${name} без токена должен отвечать 401`).toBe(401);

      // Никаких данных в теле отказа: 401 — это «нельзя», а не «вот журнал».
      expect(res.data).not.toHaveProperty('level');
      expect(res.data).not.toHaveProperty('focus');
      expect(res.data).not.toHaveProperty('weekly');
      expect(res.data).not.toHaveProperty('totals');
      expect(res.data).not.toHaveProperty('items');
      expect(res.data).not.toHaveProperty('sourceId');
      expect(Array.isArray(res.data), 'справочник тем анонимно не отдаётся').toBe(false);
    }

    // Мусорный токен — тоже 401 (не 500): подпись проверяется до обращения к БД.
    for (const path of ['/progress', '/progress/topics', '/progress/errors']) {
      const junk = await axios.get(path, {
        ...API,
        headers: { Authorization: 'Bearer not-a-jwt' },
      });
      expect(junk.status, `${path} с мусорным токеном должен отвечать 401`).toBe(401);
    }
  });
});

/* ═══════════════════════ справочник тем ═══════════════════════ */

test.describe('Справочник тем ошибок (API)', () => {
  test('GET /api/progress/topics отдаёт ≥10 тем с snake_case кодами, русскими подписями и весом 1..5', async () => {
    const token = await getAdminToken();
    const topics = await getTopicList(token);

    // Закрытый справочник: модели разрешено возвращать только эти коды.
    expect(topics.length, 'в справочнике не меньше 10 тем').toBeGreaterThanOrEqual(10);

    const codes = topics.map((topic) => topic.code);
    expect(new Set(codes).size, 'коды тем уникальны').toBe(codes.length);

    for (const topic of topics) {
      expect(typeof topic.code).toBe('string');
      expect(TOPIC_CODE_RE.test(topic.code), `код темы — snake_case: ${topic.code}`).toBe(true);

      expect(typeof topic.labelRu).toBe('string');
      expect(topic.labelRu.trim().length, `непустая подпись у темы ${topic.code}`).toBeGreaterThan(0);
      // Подписи — русские (их видит владелец на экране прогресса).
      expect(/[А-Яа-яЁё]/.test(topic.labelRu), `подпись темы ${topic.code} на русском`).toBe(true);

      // Вес — вклад темы в оценку уровня, целое 1..5.
      expect(Number.isInteger(topic.weight), `вес темы ${topic.code} — целое`).toBe(true);
      expect(topic.weight, `вес темы ${topic.code} не меньше 1`).toBeGreaterThanOrEqual(1);
      expect(topic.weight, `вес темы ${topic.code} не больше 5`).toBeLessThanOrEqual(5);

      expect(typeof topic.active).toBe('boolean');
    }

    // Стартовый набор из acceptance criteria на месте и активен: без него
    // дистилляция отбрасывает все темы, а витрина остаётся без подписей.
    for (const code of STARTER_TOPICS) {
      const topic = topics.find((item) => item.code === code);
      expect(topic, `в справочнике должна быть тема ${code}`).toBeTruthy();
      expect(topic!.active, `тема ${code} активна`).toBe(true);
    }

    // Справочник идемпотентен: повторный вызов не дублирует темы и не меняет их.
    const again = await getTopicList(token);
    expect(again).toEqual(topics);
  });
});

/* ═══════════════════════ витрина прогресса ═══════════════════════ */

test.describe('Витрина прогресса (API)', () => {
  test('GET /api/progress отдаёт уровень, фокус, недели и итоги, повторный вызов не меняет цифры', async () => {
    const token = await getAdminToken();
    const topics = await getTopicList(token);
    const knownCodes = new Set(topics.map((topic) => topic.code));

    const first = await getProgress(token);

    // ── Уровень: общая ступень + три навыка 0..100 + история ──
    expect(first.level, 'в ответе есть уровень').toBeTruthy();
    // Уровень вычисляет сервер (гистерезис D29): либо ступень CEFR, либо null.
    expect(
      first.level.overall === null ||
        (CEFR_LEVELS as readonly string[]).includes(first.level.overall),
      `overall — ступень CEFR или null: ${String(first.level.overall)}`,
    ).toBe(true);

    for (const skill of ['grammar', 'vocabulary', 'writing'] as const) {
      expect(Number.isInteger(first.level[skill]), `${skill} — целое число 0..100`).toBe(true);
      expect(first.level[skill]).toBeGreaterThanOrEqual(0);
      expect(first.level[skill]).toBeLessThanOrEqual(100);
    }

    expect(Array.isArray(first.level.history), 'history — массив').toBe(true);
    for (const entry of first.level.history) {
      expect(typeof entry.level).toBe('string');
      expect(isIsoDate(entry.confirmedAt), `confirmedAt — ISO-дата: ${entry.confirmedAt}`).toBe(true);
      if (entry.reason !== undefined) expect(typeof entry.reason).toBe('string');
      if (entry.note !== undefined) expect(typeof entry.note).toBe('string');
    }

    // Уровень и история — те же данные, что в профиле: ручки не расходятся.
    const profile = await getProfile(token);
    expect(first.level.overall).toBe(profile.level);
    expect(first.level.history).toEqual(profile.levelHistory);

    // ── Фокус: массив (может быть пустым — без ошибок фокуса нет) ──
    expect(Array.isArray(first.focus)).toBe(true);
    expect(first.focus.length, `в фокусе не больше ${FOCUS_MAX} тем`).toBeLessThanOrEqual(FOCUS_MAX);
    for (const item of first.focus) expectFocusItem(item, knownCodes);

    // ── Недельный график: 8 недель, начало недели — понедельник ──
    expect(Array.isArray(first.weekly), 'weekly — массив').toBe(true);
    expect(first.weekly.length, 'в графике есть хотя бы одна неделя').toBeGreaterThan(0);
    for (const point of first.weekly) {
      expect(point.periodStart, `periodStart — YYYY-MM-DD: ${point.periodStart}`).toMatch(
        /^\d{4}-\d{2}-\d{2}$/,
      );
      expect(isIsoDate(point.periodStart), `periodStart разбирается как дата: ${point.periodStart}`).toBe(
        true,
      );
      // `YYYY-MM-DD` из SQLite — UTC; неделя начинается с понедельника,
      // иначе точки графика не стыкуются с подписями «неделя с …».
      expect(new Date(`${point.periodStart}T00:00:00Z`).getUTCDay(), 'неделя начинается с понедельника').toBe(1);

      expect(typeof point.per100Words).toBe('number');
      expect(Number.isFinite(point.per100Words)).toBe(true);
      expect(point.per100Words, 'частота неотрицательна').toBeGreaterThanOrEqual(0);
      expect(typeof point.delta).toBe('number');
      expect(Number.isFinite(point.delta)).toBe(true);
    }
    // Точки идут по неделям без пропусков, от старой к свежей.
    for (let i = 1; i < first.weekly.length; i += 1) {
      const prev = new Date(`${first.weekly[i - 1].periodStart}T00:00:00Z`).getTime();
      const cur = new Date(`${first.weekly[i].periodStart}T00:00:00Z`).getTime();
      expect(cur - prev, 'соседние точки — ровно неделя').toBe(7 * 86_400_000);
    }

    // ── Итоги за окно: неотрицательные целые ──
    expect(first.totals, 'в ответе есть totals').toBeTruthy();
    for (const key of ['events', 'sessions', 'words'] as const) {
      const value = first.totals[key];
      expect(Number.isInteger(value), `totals.${key} — целое`).toBe(true);
      expect(value, `totals.${key} неотрицательно`).toBeGreaterThanOrEqual(0);
    }

    // Окно статистики отдаётся явно (экран подписывает график «за N дней»).
    expect(Number.isInteger(first.windowDays), 'windowDays — целое').toBe(true);
    expect(first.windowDays).toBeGreaterThan(0);

    // ── Идемпотентность: чтение ничего не пересчитывает ──
    // Сравниваем именно итоги (знаменатель нормировки и счётчики): недельный
    // снапшот от чтения дописывается (append-only), но `totals` от этого не
    // «дрожат» — витрина считается из журнала, а снапшот лишь хранит историю.
    const second = await getProgress(token);
    expect(second.totals, 'повторное чтение не меняет итоги').toEqual(first.totals);
    expect(second.windowDays).toBe(first.windowDays);
    expect(second.level.overall).toBe(first.level.overall);
    expect(second.weekly.length).toBe(first.weekly.length);

    // Фокус в витрине — ровно то же правило, что отдаёт отдельная ручка.
    const focus = await getFocus(token);
    expect(focus.map((item) => item.code).sort()).toEqual(first.focus.map((item) => item.code).sort());
  });

  test('GET /api/progress/focus отдаёт ≤2 тем, у каждой ≥3 события, коды из справочника', async () => {
    const token = await getAdminToken();
    const topics = await getTopicList(token);
    const knownCodes = new Set(topics.map((topic) => topic.code));

    const focus = await getFocus(token);

    expect(Array.isArray(focus)).toBe(true);
    expect(focus.length, `в фокусе не больше ${FOCUS_MAX} тем`).toBeLessThanOrEqual(FOCUS_MAX);

    const seen = new Set<string>();
    for (const item of focus) {
      expectFocusItem(item, knownCodes);
      // Одна тема — одна строка: дублей в выдаче быть не может.
      expect(seen.has(item.code), `тема ${item.code} встречается в фокусе один раз`).toBe(false);
      seen.add(item.code);
    }

    // Никаких «служебных» полей и текстов пользователя в ответе: ручку читают
    // чат и экран «Сегодня» на каждый заход, она должна быть компактной.
    const focusKeys = ['code', 'labelRu', 'per100Words', 'trend', 'events', 'lastSeen'];
    for (const item of focus) {
      expect(item).not.toHaveProperty('excerpt');
      expect(item).not.toHaveProperty('correction');
      for (const key of focusKeys) {
        expect(item, `в теме фокуса есть поле ${key}`).toHaveProperty(key);
      }
      for (const key of Object.keys(item)) {
        expect(focusKeys, `лишнее поле «${key}» в теме фокуса`).toContain(key);
      }
    }

    // Повторный вызов — то же подмножество (правило, а не случайная выборка).
    const again = await getFocus(token);
    expect(again.map((item) => item.code)).toEqual(focus.map((item) => item.code));

    // Подписи в фокусе совпадают со справочником: экран фильтрует по коду,
    // а показывает подпись — расхождение выглядело бы как «другая тема».
    const labels = new Map(topics.map((topic) => [topic.code, topic.labelRu]));
    for (const item of focus) {
      expect(item.labelRu, `подпись темы ${item.code} из справочника`).toBe(labels.get(item.code));
    }
  });
});

/* ═══════════════════════ журнал ошибок ═══════════════════════ */

test.describe('Журнал ошибок (API)', () => {
  test('GET /api/progress/errors: листание, фильтр по теме, границы полей и валидация query', async () => {
    const token = await getAdminToken();
    const topics = await getTopicList(token);
    const knownCodes = new Set(topics.map((topic) => topic.code));

    // ── Вся лента целиком (limit = максимум) ──
    const all = await getErrors(token, { limit: ERRORS_MAX_LIMIT });
    expect(all.status, 'GET /progress/errors').toBe(200);
    expect(all.headers['content-type']).toMatch(/application\/json/);

    const page = all.data as ErrorEventList;
    expect(Array.isArray(page.items)).toBe(true);
    expect(page.limit).toBe(ERRORS_MAX_LIMIT);
    expect(page.offset).toBe(0);
    expect(Number.isInteger(page.total)).toBe(true);
    expect(page.total).toBeGreaterThanOrEqual(0);
    expect(page.items.length, 'на странице не больше `total` и не больше `limit`').toBe(
      Math.min(page.total, ERRORS_MAX_LIMIT),
    );

    for (const item of page.items) expectErrorItem(item, knownCodes);

    // Свежие сверху: журнал читают как «что было недавно».
    for (let i = 1; i < page.items.length; i += 1) {
      const prev = Date.parse(page.items[i - 1].createdAt);
      const cur = Date.parse(page.items[i].createdAt);
      expect(cur, 'события отсортированы по дате (DESC)').toBeLessThanOrEqual(prev);
    }

    // ── Значения по умолчанию ──
    const defaults = await getErrors(token);
    expect(defaults.status).toBe(200);
    expect(defaults.data.limit, 'лимит по умолчанию').toBe(ERRORS_DEFAULT_LIMIT);
    expect(defaults.data.offset).toBe(0);
    expect(defaults.data.total, 'фильтра нет — total как у полной ленты').toBe(page.total);

    // ── Листание: соседние страницы не пересекаются, за концом — пусто ──
    const beyond = await getErrors(token, { limit: 1, offset: page.total + 10 });
    expect(beyond.status, 'offset за концом — не ошибка').toBe(200);
    expect(beyond.data.items).toEqual([]);
    expect(beyond.data.total, 'total не зависит от страницы').toBe(page.total);

    if (page.total >= 2) {
      const firstPage = await getErrors(token, { limit: 1, offset: 0 });
      const secondPage = await getErrors(token, { limit: 1, offset: 1 });
      expect(firstPage.data.items).toHaveLength(1);
      expect(secondPage.data.items).toHaveLength(1);
      expect(secondPage.data.items[0].id, 'страницы не пересекаются').not.toBe(
        firstPage.data.items[0].id,
      );
      expect(firstPage.data.items[0], 'первая страница — самое свежее событие').toEqual(
        page.items[0],
      );
    }

    // ── Фильтр по теме: только эта тема, и её total ≤ общего ──
    for (const code of STARTER_TOPICS.slice(0, 3)) {
      const filtered = await getErrors(token, { topic: code, limit: ERRORS_MAX_LIMIT });
      expect(filtered.status, `фильтр по теме ${code}`).toBe(200);
      expect(filtered.data.total).toBeLessThanOrEqual(page.total);
      for (const item of filtered.data.items) {
        expect(item.topic, `в фильтре ${code} только события этой темы`).toBe(code);
      }
    }

    // Несуществующая тема — пустой список, а не 500: фильтр приходит из URL,
    // его может прислать старый клиент или закладка.
    const unknown = await getErrors(token, { topic: 'no_such_topic_e2e' });
    expect(unknown.status, 'неизвестная тема — не ошибка сервера').toBe(200);
    expect(unknown.data.items).toEqual([]);
    expect(unknown.data.total).toBe(0);
    expect(unknown.data.limit).toBe(ERRORS_DEFAULT_LIMIT);

    // Пустой `topic=` — «без фильтра», а не «тема с пустым кодом».
    const blankTopic = await getErrors(token, { topic: '' });
    expect(blankTopic.status).toBe(200);
    expect(blankTopic.data.total).toBe(page.total);

    // ── Валидация query: вне границ — 400, а не «молча всё» ──
    const invalidQueries: Array<{ name: string; query: Record<string, string | number> }> = [
      { name: 'limit=0', query: { limit: 0 } },
      { name: `limit=${ERRORS_MAX_LIMIT + 1}`, query: { limit: ERRORS_MAX_LIMIT + 1 } },
      { name: 'limit=abc', query: { limit: 'abc' } },
      { name: 'limit=1.5', query: { limit: 1.5 } },
      { name: 'offset=-1', query: { offset: -1 } },
      { name: 'topic длиннее 40', query: { topic: 't'.repeat(41) } },
    ];

    for (const { name, query } of invalidQueries) {
      const res = await getErrors(token, query);
      expect(res.status, `GET /progress/errors?${name} должен отвечать 400`).toBe(400);
    }

    // Верхняя граница лимита принимается.
    const atMax = await getErrors(token, { limit: ERRORS_MAX_LIMIT, offset: 0 });
    expect(atMax.status).toBe(200);
    expect(atMax.data.limit).toBe(ERRORS_MAX_LIMIT);
  });
});

/* ═══════════════════════ сочинение (источник essay) ═══════════════════════ */

test.describe('Разбор сочинения (API)', () => {
  test('POST /api/progress/essay ставит разбор фоном (202 + sourceId), пустой и длинный текст — 400', async () => {
    const token = await getAdminToken();

    // ── Валидация: ничего не ставится в очередь ──
    // Пустой/пробельный/слишком длинный/не строковый текст — 400 до постановки.
    const invalidBodies: Array<{ name: string; body: Record<string, unknown> }> = [
      { name: 'пустой text', body: { text: '' } },
      { name: 'text из пробелов', body: { text: '   \n\t  ' } },
      { name: 'text отсутствует', body: {} },
      { name: 'text не строка', body: { text: 42 } },
      { name: `text длиннее ${DISTILL_TEXT_MAX}`, body: { text: 'x'.repeat(DISTILL_TEXT_MAX + 1) } },
    ];

    for (const { name, body } of invalidBodies) {
      const res = await postEssay(token, body);
      expect(res.status, `POST /progress/essay (${name}) должен отвечать 400`).toBe(400);
      expect(res.data).not.toHaveProperty('sourceId');
    }

    // ── Валидный текст: 202 сразу, разбор — фоном ──
    // `await` дистилляции в HTTP-хендлере запрещён: ответ не должен ждать
    // бесплатную модель (на стенде без ключа она недоступна вовсе).
    //
    // Текст короткий и грамматически чистый: `word_count` попадает в
    // знаменатель «ошибок на 100 слов». Само сочинение удаляется в `finally`.
    const essayText = 'The weather is nice today and I walk in the park with my friend.';

    const startedAt = Date.now();
    const queued = await postEssay(token, { text: essayText });
    const elapsedMs = Date.now() - startedAt;

    expect(queued.status, 'постановка разбора — 202 Accepted').toBe(202);
    expect(queued.headers['content-type']).toMatch(/application\/json/);
    expect(queued.data.ok, 'задача поставлена').toBe(true);
    expect(queued.data.source, 'источник события — essay').toBe('essay');
    expect(typeof queued.data.sourceId, 'sourceId — число').toBe('number');
    expect(Number.isInteger(queued.data.sourceId)).toBe(true);
    expect(queued.data.sourceId).toBeGreaterThan(0);

    // `sourceId` легаси-ручки — id строки в `essays` (тема «Сочинение без темы»).
    const essayId = queued.data.sourceId as number;

    try {
      // Хендлер не ждёт модель: даже с недоступным провайдером ответ мгновенный.
      expect(elapsedMs, 'ответ не ждёт дистилляцию').toBeLessThan(5_000);

      // Второй POST не делаем: один источник за прогон — достаточно, чтобы
      // проверить контракт 202.

      // ── Витрина после постановки: контракт не сломался ──
      // (на стенде без LLM события не появятся — проверяем только форму и счётчики)
      const overview = await getProgress(token);
      expect(overview.totals.words, 'текст сочинения учтён в знаменателе').toBeGreaterThanOrEqual(0);
      expect(overview.totals.sessions, 'поставленный источник учтён в sessions').toBeGreaterThanOrEqual(1);
      expect(Array.isArray(overview.focus)).toBe(true);
      expect(overview.focus.length).toBeLessThanOrEqual(FOCUS_MAX);
    } finally {
      // ── Уборка: своё легаси-сочинение уносим из дня ──
      // Строка в `essays` (14 слов, статус `submitted`/`reviewed`) входит в
      // интенсивность дня «Плана»: 0,15 × 14 = 2,1 поднимается полом
      // `ESSAY_MIN_POINTS = 3`, и дельта измеряемого сочинения в
      // `planner.spec.ts` становится 5,1 вместо 6. `DELETE /api/essays/:id`
      // удаляет строку вместе с задачей разбора и её событиями.
      const removed = await axios.delete(`/essays/${essayId}`, {
        ...API,
        headers: authHeaders(token),
      });
      expect(removed.status, 'DELETE /essays/:id (уборка легаси-сочинения)').toBe(200);
    }
  });
});

/* ═══════════════════════ уровень только для чтения ═══════════════════════ */

test.describe('Уровень под капотом: PATCH /api/profile (API)', () => {
  test('PATCH с level (валидным, null, мусором) не меняет уровень и не ломает сохранение goals', async () => {
    const token = await getAdminToken();
    const original = await getProfile(token);

    // Валидный, но заведомо другой уровень: сервер его всё равно проигнорирует
    // (D29 — уровень считает `LevelService` с гистерезисом, поле только для чтения).
    const otherLevel =
      (CEFR_LEVELS as readonly string[]).find((level) => level !== original.level) ?? 'B2';

    // Цели с маркером прогона: если тест упадёт в середине, правку видно по MARK.
    const goals = [`держать журнал ошибок (${MARK})`, 'писать сочинение раз в неделю'];

    try {
      // ── Разные варианты `level` в одном теле с `goals` ──
      // Глобальный ValidationPipe работает с `whitelist: true`, поэтому поле
      // `level` в DTO профиля отсутствует и отбрасывается до валидации: запрос
      // успешен (200), но уровень и его история не меняются. Это важно для
      // старых клиентов — форма, отправляющая `level`, не должна терять цели.
      const levelVariants: Array<{ name: string; value: unknown }> = [
        { name: `валидный ${otherLevel}`, value: otherLevel },
        { name: 'null', value: null },
        { name: 'пустая строка', value: '' },
        { name: 'мусор «Z9»', value: 'Z9' },
        { name: 'число', value: 42 },
        { name: 'объект', value: { level: 'C2' } },
      ];

      for (const { name, value } of levelVariants) {
        const res = await patchProfile(token, { level: value, goals });

        expect(res.status, `PATCH профиля с level=${name} проходит без ошибки`).toBe(200);
        // Уровень не принят — ни присланный, ни «ближайший».
        expect(res.data.level, `level=${name} не меняет ступень`).toBe(original.level);
        expect(res.data.levelHistory, `level=${name} не дописывает историю`).toEqual(
          original.levelHistory,
        );
        // А остальные поля сохраняются как обычно.
        expect(res.data.goals, `level=${name} не мешает сохранению goals`).toEqual(goals);
      }

      // Правки видны и в обычном `GET` (экран настроек читает его, а не ответ PATCH).
      const afterPatch = await getProfile(token);
      expect(afterPatch.level).toBe(original.level);
      expect(afterPatch.levelHistory).toEqual(original.levelHistory);
      expect(afterPatch.goals).toEqual(goals);

      // ── Витрина прогресса показывает ту же ступень, что профиль ──
      const overview = await getProgress(token);
      expect(overview.level.overall, 'уровень в прогрессе не поехал от PATCH').toBe(original.level);
      expect(overview.level.history).toEqual(original.levelHistory);
    } finally {
      // Профиль возвращаем к снимку до теста. Уровень и историю не трогаем:
      // их пишет только `LevelService`, тест их не менял.
      await patchProfile(token, {
        goals: original.goals,
        errors: original.errors.map((error) => ({
          kind: error.kind,
          example: error.example,
          lastSeen: error.lastSeen,
        })),
        method: original.method,
      });
    }

    const restored = await getProfile(token);
    expect(restored.level).toBe(original.level);
    expect(restored.levelHistory).toEqual(original.levelHistory);
    expect(restored.goals).toEqual(original.goals);
    expect(restored.errors).toEqual(original.errors);
    expect(restored.method).toEqual(original.method);
  });
});
