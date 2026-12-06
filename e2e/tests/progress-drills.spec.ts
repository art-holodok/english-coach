import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';

// Мини-отработки на своих ошибках, расширенный прогресс и тумблер «Разбор»
// (`tasks/todo/progress_and_error_drills.md`, решение D29).
//
// Стиль — API через axios (браузер не нужен для контрактов) + один UI-тест на
// экраны `/progress` → `/progress/drill/:topic`, карточку «Отработать 5 минут»
// на `/` и вход в раздел из меню профиля (главная 1:1 по макету `/preview` и
// своей ссылки на прогресс больше не содержит), по образцу
// `chat-sessions-profile.spec.ts`.
//
// ПОЧЕМУ НЕ НУЖЕН ЖИВОЙ ПРОВАЙДЕР. На локальном стенде `OPENROUTER_API_KEY` и
// `LLM_PROXY_URL` пусты, поэтому новых `error_events` из чата не появляется. Но
// отработке модель и не нужна: если реальных событий темы меньше пяти, задания
// добираются шаблонами из `drill_recipe_json` (сид), а события темы создаёт сама
// попытка — неверный ответ пишет `error_events` с `source = 'drill'`,
// `confidence = 1`. Так тест проверяет всю цепочку «задание → проверка → журнал →
// прогресс» без единого вызова модели.
//
// ГДЕ ВЗЯТЬ ПРАВИЛЬНЫЕ ОТВЕТЫ. `GET /api/drills` правильных ответов не отдаёт
// (иначе упражнение превращается в переписывание) — это и проверяется отдельно.
// Эталон приходит в ответе попытки, уже после ответа ученика: поэтому первая
// (заведомо неверная) попытка служит ещё и источником `expected`, а вторая
// отправляет эти же `expected` и должна быть успешной. База при этом нужна одна
// (dev-БД владельца), поэтому попыток ровно две.
//
// УБОРКА. Удалять `error_events` через API нельзя (журнал append-only), а
// `POST /api/drills/attempt` их добавляет. Поэтому:
//   * попыток минимум — две (неверная и верная), обе по теме `articles`;
//   * ничего не сравнивается с абсолютными числами: перед попыткой снимается
//     `total` событий темы и проверяется дельта/неизменность;
//   * `chat.coaching` возвращается к исходному значению в `finally` (снимок до
//     правок) — экран занятий не должен остаться в «Свободном разговоре».
//
// Адреса и креды — как в `basic.spec.ts`. В окружении агента заданы http(s)_proxy,
// поэтому для localhost-API прокси отключаем явно (иначе 503 от гейтвея).

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Тема отработки: у неё в сиде есть рецепт шаблонных заданий (`articles`). */
const TOPIC = 'articles';

/** Сколько заданий в отработке (D22/D29: пять минут ≈ пять фраз). */
const DRILL_TASKS_MAX = 5;

/** Порог успеха: ≥80 % верных — «тема идёт на поправку». */
const DRILL_SUCCESS_RATE = 0.8;

/** Код темы — snake_case (`error_topics.code`, unique). */
const TOPIC_CODE_RE = /^[a-z][a-z0-9_]*$/;

/** Допустимые статусы темы на экране прогресса (D29). */
const TOPIC_STATUSES = ['problem', 'improving', 'closed'] as const;

/** Допустимые тренды частоты. */
const TRENDS = ['up', 'down', 'flat'] as const;

/** Дата «сегодня» по Москве — `YYYY-MM-DD` (как `todayDate()` в настройках). */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/* ───────────────────────── типы ответов API ───────────────────────── */

/** Задание отработки (`GET /api/drills`). Правильного ответа здесь нет. */
interface DrillTask {
  eventId: number | null;
  templateIndex: number | null;
  excerpt: string;
  source: 'event' | 'template';
}

/** Ответ `GET /api/drills?topic=`. */
interface DrillTaskList {
  topic: { code: string; labelRu: string };
  tasks: DrillTask[];
}

/** Результат по одному заданию (`POST /api/drills/attempt`). */
interface DrillTaskResult {
  eventId: number | null;
  templateIndex: number | null;
  excerpt: string;
  correct: boolean;
  /** Эталон — приходит только после ответа. */
  expected: string;
  yourAnswer: string;
}

/** Ответ `POST /api/drills/attempt`. */
interface DrillAttemptResult {
  topic: { code: string; labelRu: string };
  results: DrillTaskResult[];
  score: number;
  correct: number;
  total: number;
  percent: number;
  success: boolean;
  closed: boolean;
}

/** Ответ `GET /api/drills/today` — карточка «Отработать 5 минут». */
interface TodayDrill {
  topic: { code: string; labelRu: string } | null;
  drilledToday: boolean;
  date: string;
  lastDrillDate: string | null;
}

/** Настройки приложения (`GET/PATCH /api/settings`). */
interface AppSettings {
  cards: { newPerDay: number };
  chat: { coaching: boolean };
  drills: { last: Record<string, string> };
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

/** Строка списка тем в `GET /api/progress`. */
interface ProgressTopic {
  code: string;
  labelRu: string;
  weight: number;
  events: number;
  confidentEvents: number;
  per100Words: number;
  currentPer100Words: number;
  previousPer100Words: number;
  trend: (typeof TRENDS)[number];
  status: (typeof TOPIC_STATUSES)[number];
  lastSeen: string | null;
  closedAt: string | null;
  sparkline: number[];
}

/** Ответ `GET /api/progress` в объёме, который нужен тесту. */
interface ProgressOverview {
  level: {
    overall: string | null;
    grammar: number;
    vocabulary: number;
    writing: number;
    change: { grammar: number | null; vocabulary: number | null; writing: number | null };
  };
  focus: Array<{ code: string; labelRu: string; events: number; per100Words: number }>;
  totals: {
    events: number;
    sessions: number;
    words: number;
    lexemes: number;
    weekEvents: number;
  };
  topics: ProgressTopic[];
  windowDays: number;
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

async function getTasks(token: string, topic: string) {
  return axios.get<DrillTaskList>('/drills', {
    ...API,
    headers: authHeaders(token),
    params: { topic },
  });
}

/** Задания темы с проверкой кода ответа: дальше работаем с телом. */
async function getTaskList(token: string, topic: string): Promise<DrillTaskList> {
  const res = await getTasks(token, topic);
  expect(res.status, `GET /drills?topic=${topic}`).toBe(200);
  return res.data as DrillTaskList;
}

async function postAttempt(token: string, body: Record<string, unknown>) {
  return axios.post<DrillAttemptResult>('/drills/attempt', body, {
    ...API,
    headers: authHeaders(token),
  });
}

async function getTodayDrill(token: string): Promise<TodayDrill> {
  const res = await axios.get<TodayDrill>('/drills/today', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /drills/today').toBe(200);
  return res.data as TodayDrill;
}

async function getSettings(token: string): Promise<AppSettings> {
  const res = await axios.get<AppSettings>('/settings', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /settings').toBe(200);
  return res.data as AppSettings;
}

function patchSettings(token: string, body: Record<string, unknown>) {
  return axios.patch<AppSettings>('/settings', body, { ...API, headers: authHeaders(token) });
}

async function getProgress(token: string): Promise<ProgressOverview> {
  const res = await axios.get<ProgressOverview>('/progress', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /progress').toBe(200);
  return res.data as ProgressOverview;
}

/** Журнал ошибок с фильтрами (`topic`, `sinceDays`, листание). */
async function getErrors(token: string, params: Record<string, string | number> = {}) {
  const res = await axios.get<ErrorEventList>('/progress/errors', {
    ...API,
    headers: authHeaders(token),
    params,
  });
  expect(res.status, 'GET /progress/errors').toBe(200);
  return res.data as ErrorEventList;
}

/**
 * Сколько событий у темы всего.
 *
 * Читаем `total` при `limit=1`: это счётчик из БД, а не длина страницы — так
 * дельта после попытки считается точно и без выкачивания всего журнала.
 */
async function getTopicEventsTotal(token: string, topic: string): Promise<number> {
  const page = await getErrors(token, { topic, limit: 1 });
  expect(Number.isInteger(page.total)).toBe(true);
  return page.total;
}

/** ISO-дата? (`Date.parse` не NaN и значение строковое.) */
function isIsoDate(value: unknown): boolean {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

/** Нормализация фразы для сверки «тот же пример»: без регистра и лишних пробелов. */
function normalizeExcerpt(text: string): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Ответ, которого заведомо нет среди эталонов (иначе попытка была бы верной). */
const WRONG_ANSWER = 'this sentence is definitely not the corrected variant';

/** Тело попытки по заданиям: `eventId`/`templateIndex` — адрес задания. */
function answersFor(tasks: DrillTask[], answer: string) {
  return tasks.map((task) => ({
    eventId: task.eventId,
    templateIndex: task.templateIndex,
    answer,
  }));
}

/* ═══════════════════════ закрытость (без JWT) ═══════════════════════ */

test.describe('Отработки: закрытость без JWT (API)', () => {
  test('ручки /api/drills недоступны без токена и не отдают заданий', async () => {
    // Задания собираются из личного журнала ошибок, а попытка пишет в него
    // события — это данные владельца, поэтому всё под JWT.
    const requests: Array<{ name: string; run: () => Promise<any> }> = [
      { name: 'GET /drills', run: () => axios.get('/drills', { ...API, params: { topic: TOPIC } }) },
      { name: 'GET /drills/today', run: () => axios.get('/drills/today', API) },
      {
        name: 'POST /drills/attempt',
        run: () =>
          axios.post(
            '/drills/attempt',
            {
              topic: TOPIC,
              startedAt: new Date().toISOString(),
              answers: [{ templateIndex: 0, answer: 'x' }],
            },
            API,
          ),
      },
    ];

    for (const { name, run } of requests) {
      const res = await run();
      expect(res.status, `${name} без токена должен отвечать 401`).toBe(401);

      // В отказе нет ни заданий, ни журнала — 401 это «нельзя», а не «вот данные».
      expect(res.data).not.toHaveProperty('tasks');
      expect(res.data).not.toHaveProperty('results');
      expect(res.data).not.toHaveProperty('drilledToday');
      expect(Array.isArray(res.data), 'задания анонимно не отдаются').toBe(false);
    }

    // Мусорный токен — тоже 401 (не 500): подпись проверяется до обращения к БД.
    const junk = await axios.get('/drills/today', {
      ...API,
      headers: { Authorization: 'Bearer not-a-jwt' },
    });
    expect(junk.status).toBe(401);
  });
});

/* ═══════════════════════ задания отработки ═══════════════════════ */

test.describe('Отработки: задания по теме (API)', () => {
  test('GET /api/drills отдаёт ≤5 заданий без эталона; неизвестная тема — 404, пустая — 400', async () => {
    const token = await getAdminToken();
    const list = await getTaskList(token, TOPIC);

    // Тема подписана: экран отработки берёт заголовок отсюда, а не из URL.
    expect(list.topic.code).toBe(TOPIC);
    expect(typeof list.topic.labelRu).toBe('string');
    expect(list.topic.labelRu.length, 'у темы есть русская подпись').toBeGreaterThan(0);

    expect(Array.isArray(list.tasks)).toBe(true);
    expect(list.tasks.length, 'отработка — это от одного до пяти заданий').toBeGreaterThan(0);
    expect(list.tasks.length, 'больше пяти заданий не бывает').toBeLessThanOrEqual(DRILL_TASKS_MAX);

    const excerpts = new Set<string>();
    for (const task of list.tasks) {
      // Главное правило: правильного ответа в задании нет — иначе упражнение
      // превращается в переписывание готового варианта.
      expect(task, 'задание не должно содержать эталона «correction»').not.toHaveProperty(
        'correction',
      );
      expect(Object.keys(task)).not.toContain('accepted');

      expect(typeof task.excerpt).toBe('string');
      expect(task.excerpt.trim().length, 'фраза задания не пустая').toBeGreaterThan(0);
      // Дубли фраз схлопываются: две одинаковые подряд — это одно задание.
      excerpts.add(normalizeExcerpt(task.excerpt));

      // Задание адресуется ровно одним способом: событие журнала ИЛИ шаблон.
      const hasEvent = task.eventId !== null;
      const hasTemplate = task.templateIndex !== null;
      expect(hasEvent !== hasTemplate, 'задание ссылается либо на событие, либо на шаблон').toBe(
        true,
      );
      if (hasEvent) {
        expect(Number.isInteger(task.eventId)).toBe(true);
        expect(task.eventId as number).toBeGreaterThan(0);
        expect(task.source).toBe('event');
      } else {
        expect(Number.isInteger(task.templateIndex)).toBe(true);
        expect(task.templateIndex as number).toBeGreaterThanOrEqual(0);
        expect(task.source).toBe('template');
      }
    }
    // После схлопывания дублей заданий столько же, сколько уникальных фраз.
    expect(excerpts.size).toBe(list.tasks.length);

    // Неизвестная тема — 404 (а не пустой список: опечатка в URL не должна
    // выглядеть как «нечего отрабатывать»).
    const unknown = await getTasks(token, 'no_such_topic_e2e');
    expect(unknown.status, 'GET /drills?topic=<нет такой> → 404').toBe(404);

    // Пустой `topic` — 400 валидации: отработка без темы бессмысленна.
    const noTopic = await axios.get('/drills', { ...API, headers: authHeaders(token) });
    expect(noTopic.status, 'GET /drills без topic → 400').toBe(400);

    const blankTopic = await getTasks(token, '   ');
    expect(blankTopic.status, 'GET /drills?topic=<пробелы> → 400').toBe(400);
  });
});

/* ═══════════ попытка: события, идемпотентность, успех ═══════════ */

test.describe('Отработки: попытка, журнал и идемпотентность (API)', () => {
  // Шаги проверяют одно состояние записи и идут только в такой
  // последовательности: задания → неверная попытка → повтор → верная попытка →
  // отметка дня → прогресс. Поэтому это один тест, а не пять независимых.
  test('неверная попытка пишет события drill, повтор идемпотентен, верная — успешна', async () => {
    test.setTimeout(60_000);

    const token = await getAdminToken();
    const list = await getTaskList(token, TOPIC);
    expect(list.tasks.length).toBeGreaterThan(0);

    // Снимок журнала до попытки: в dev-БД лежат настоящие события владельца и
    // события прошлых прогонов, поэтому проверяем дельту, а не абсолютное число.
    const eventsBefore = await getTopicEventsTotal(token, TOPIC);

    // ── Попытка 1: все ответы неверные ─────────────────────────────
    // `startedAt` — ключ идемпотентности вместе с темой, поэтому запоминаем его.
    const startedAt = new Date().toISOString();
    const wrongBody = {
      topic: TOPIC,
      startedAt,
      answers: answersFor(list.tasks, WRONG_ANSWER),
    };

    const first = await postAttempt(token, wrongBody);
    expect(first.status, 'POST /drills/attempt').toBe(201);
    const failedAttempt = first.data;

    expect(failedAttempt.topic.code).toBe(TOPIC);
    expect(failedAttempt.total, 'проверены все показанные задания').toBe(list.tasks.length);
    expect(failedAttempt.results.length).toBe(failedAttempt.total);
    expect(failedAttempt.correct, 'все ответы заведомо неверные').toBe(0);
    expect(failedAttempt.score).toBeLessThan(DRILL_SUCCESS_RATE);
    expect(failedAttempt.success).toBe(false);
    // Попытка сама записала ошибки в журнал — значит, новых событий после неё
    // нет «по определению», тема закрытой быть не может.
    expect(failedAttempt.closed).toBe(false);
    expect(failedAttempt.percent).toBe(Math.round(failedAttempt.score * 100));

    for (const [index, result] of failedAttempt.results.entries()) {
      const task = list.tasks[index];
      // Порядок результатов повторяет порядок ответов: экран показывает разбор
      // в том же порядке, в котором шли задания.
      expect(normalizeExcerpt(result.excerpt)).toBe(normalizeExcerpt(task.excerpt));
      expect(result.correct).toBe(false);
      expect(result.yourAnswer).toBe(WRONG_ANSWER);
      // Эталон приходит только здесь — после ответа (это и есть источник
      // правильных ответов для второй попытки, БД читать не нужно).
      expect(typeof result.expected).toBe('string');
      expect(result.expected.trim().length, 'эталон не пустой').toBeGreaterThan(0);
    }

    // ── Журнал: неверные ответы стали событиями source='drill' ─────
    const eventsAfter = await getTopicEventsTotal(token, TOPIC);
    expect(
      eventsAfter - eventsBefore,
      'каждый неверный ответ пишет новое событие журнала',
    ).toBe(failedAttempt.total);

    const journal = await getErrors(token, { topic: TOPIC, limit: 50 });
    const drillEvents = journal.items.filter((item) => item.source === 'drill');
    expect(drillEvents.length, 'в журнале есть события отработки').toBeGreaterThan(0);

    for (const item of drillEvents) {
      // Уверенность максимальная: это не догадка модели, а проверенный факт.
      expect(item.confidence, 'событие отработки уверенное (confidence=1)').toBe(1);
      expect(item.topic).toBe(TOPIC);
      expect(Number.isInteger(item.sourceId)).toBe(true);
      expect(item.sourceId, 'sourceId события отработки — id попытки').toBeGreaterThan(0);
    }

    for (const result of failedAttempt.results) {
      const found = drillEvents.find(
        (item) => normalizeExcerpt(item.excerpt) === normalizeExcerpt(result.excerpt),
      );
      expect(found, `неверный ответ «${result.excerpt}» должен попасть в журнал`).toBeTruthy();
      // Эталон в журнале тот же, что показала попытка — разбор не расходится.
      expect(normalizeExcerpt(found!.correction)).toBe(normalizeExcerpt(result.expected));
    }

    // Фильтр периода в детали темы (`sinceDays`) видит свежие события.
    const fresh = await getErrors(token, { topic: TOPIC, sinceDays: 1, limit: 50 });
    expect(fresh.total, 'события отработки — за последние сутки').toBeGreaterThanOrEqual(
      failedAttempt.total,
    );

    // ── Идемпотентность: тот же `startedAt` → тот же ответ ─────────
    const replay = await postAttempt(token, wrongBody);
    expect(replay.status, 'повторная отправка той же попытки').toBe(201);
    expect(replay.data.results).toEqual(failedAttempt.results);
    expect(replay.data.score).toBe(failedAttempt.score);
    expect(replay.data.correct).toBe(failedAttempt.correct);
    expect(replay.data.total).toBe(failedAttempt.total);
    expect(replay.data.success).toBe(false);

    const eventsAfterReplay = await getTopicEventsTotal(token, TOPIC);
    expect(eventsAfterReplay, 'повтор не задваивает события журнала').toBe(eventsAfter);

    // ── Попытка 2: те же задания, но с эталонами из первой попытки ──
    // `startedAt` другой — это уже другая попытка (иначе сервер вернул бы
    // записанный результат и успех не проверился бы).
    const secondStartedAt = new Date(Date.now() + 60_000).toISOString();
    const goodAnswers = failedAttempt.results.map((result) => ({
      eventId: result.eventId,
      templateIndex: result.templateIndex,
      answer: result.expected,
    }));
    const second = await postAttempt(token, {
      topic: TOPIC,
      startedAt: secondStartedAt,
      answers: goodAnswers,
    });
    expect(second.status, 'POST /drills/attempt с эталонами').toBe(201);
    const okAttempt = second.data;

    expect(okAttempt.total).toBe(failedAttempt.total);
    expect(okAttempt.correct, 'все ответы — эталоны из разбора').toBe(okAttempt.total);
    expect(okAttempt.score, 'score — доля верных 0..1').toBeGreaterThanOrEqual(
      DRILL_SUCCESS_RATE,
    );
    expect(okAttempt.score).toBeLessThanOrEqual(1);
    expect(okAttempt.success, '≥80 % — тема идёт на поправку').toBe(true);
    expect(okAttempt.percent).toBe(Math.round(okAttempt.score * 100));
    expect(typeof okAttempt.closed).toBe('boolean');
    for (const result of okAttempt.results) {
      expect(result.correct).toBe(true);
      expect(normalizeExcerpt(result.expected)).toBe(normalizeExcerpt(result.yourAnswer));
    }

    // Успешная попытка не пишет событий: ошибаться было не в чем.
    expect(await getTopicEventsTotal(token, TOPIC)).toBe(eventsAfter);

    // ── Отметка дня: карточка «Отработать 5 минут» ──────────────────
    const today = await getTodayDrill(token);
    expect(today.date, 'date — дата по Москве').toMatch(DATE_RE);
    expect(typeof today.drilledToday).toBe('boolean');
    if (today.topic !== null) {
      expect(TOPIC_CODE_RE.test(today.topic.code)).toBe(true);
      expect(today.topic.labelRu.trim().length).toBeGreaterThan(0);
    }
    if (today.lastDrillDate !== null) {
      expect(today.lastDrillDate, 'lastDrillDate — дата YYYY-MM-DD').toMatch(DATE_RE);
    }
    // Инвариант карточки: «сегодня отрабатывали» — это сравнение отметки с
    // сегодняшней датой (а не отдельный флаг, который мог бы разъехаться).
    expect(today.drilledToday).toBe(
      today.topic !== null && today.lastDrillDate === today.date,
    );

    // Отметку дня ставит сервер (`settings.drills.last`), клиент её не правит.
    const settings = await getSettings(token);
    expect(settings.drills.last[TOPIC], 'отработка темы отмечена сегодняшней датой').toBe(
      today.date,
    );
    expect(DATE_RE.test(settings.drills.last[TOPIC])).toBe(true);

    // ── Прогресс видит и попытку, и события ────────────────────────
    const progress = await getProgress(token);
    const topicRow = progress.topics.find((item) => item.code === TOPIC);
    expect(topicRow, 'отработанная тема должна быть в списке тем прогресса').toBeTruthy();
    expect(
      topicRow!.events,
      'события отработки попали в агрегат темы',
    ).toBeGreaterThanOrEqual(failedAttempt.total);
    if (okAttempt.closed) {
      // Успешная отработка без новых ошибок переводит тему в «закрыто»
      // (история при этом остаётся в журнале).
      expect(topicRow!.status).toBe('closed');
      expect(topicRow!.closedAt).not.toBeNull();
    }
  });
});

/* ═══════════════════════ прогресс и настройки ═══════════════════════ */

test.describe('Прогресс и настройки разбора (API)', () => {
  test('GET /api/progress отдаёт список тем со статусами и итоги числами', async () => {
    const token = await getAdminToken();
    const progress = await getProgress(token);

    // Окно статистики — число дней (подпись на экране «за месяц»).
    expect(Number.isInteger(progress.windowDays)).toBe(true);
    expect(progress.windowDays).toBeGreaterThan(0);

    expect(Array.isArray(progress.topics), 'topics — список, а не объект').toBe(true);

    for (const topic of progress.topics) {
      expect(TOPIC_CODE_RE.test(topic.code), `код темы: «${topic.code}»`).toBe(true);
      expect(topic.labelRu.trim().length, 'у темы есть подпись').toBeGreaterThan(0);

      expect(Number.isInteger(topic.weight)).toBe(true);
      expect(topic.weight).toBeGreaterThanOrEqual(1);
      expect(topic.weight).toBeLessThanOrEqual(5);

      expect(Number.isInteger(topic.events)).toBe(true);
      expect(topic.events).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(topic.confidentEvents)).toBe(true);
      expect(topic.confidentEvents).toBeGreaterThanOrEqual(0);
      expect(topic.confidentEvents).toBeLessThanOrEqual(topic.events);

      // Частота «на 100 слов» — неотрицательное число (знаменатель нормировки).
      for (const value of [
        topic.per100Words,
        topic.currentPer100Words,
        topic.previousPer100Words,
      ]) {
        expect(typeof value).toBe('number');
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
      }

      expect(TRENDS as readonly string[]).toContain(topic.trend);
      expect(TOPIC_STATUSES as readonly string[], `статус темы ${topic.code}`).toContain(
        topic.status,
      );

      if (topic.lastSeen !== null) {
        expect(isIsoDate(topic.lastSeen), `lastSeen — ISO-дата: ${topic.lastSeen}`).toBe(true);
      }
      if (topic.closedAt !== null) {
        expect(isIsoDate(topic.closedAt)).toBe(true);
      }
      // Закрытая тема всегда знает, когда её закрыли; открытая — наоборот.
      expect(topic.closedAt !== null).toBe(topic.status === 'closed');

      expect(Array.isArray(topic.sparkline), 'спарклайн — массив точек').toBe(true);
      for (const point of topic.sparkline) {
        expect(typeof point).toBe('number');
        expect(point).toBeGreaterThanOrEqual(0);
      }
    }

    // Итоги сводки — числа (они подставляются в счётчики на экране).
    const { totals } = progress;
    for (const key of ['events', 'sessions', 'words', 'lexemes', 'weekEvents'] as const) {
      expect(Number.isInteger(totals[key]), `totals.${key} — целое`).toBe(true);
      expect(totals[key], `totals.${key} не отрицательное`).toBeGreaterThanOrEqual(0);
    }
    expect(totals.weekEvents, 'недельных событий не больше, чем за окно').toBeLessThanOrEqual(
      totals.events,
    );

    // Изменение навыков за месяц: число или null (сравнивать пока не с чем).
    for (const key of ['grammar', 'vocabulary', 'writing'] as const) {
      const change = progress.level.change[key];
      if (change !== null) {
        expect(typeof change, `level.change.${key}`).toBe('number');
        expect(Number.isFinite(change)).toBe(true);
      }
    }
    for (const key of ['grammar', 'vocabulary', 'writing'] as const) {
      expect(typeof progress.level[key]).toBe('number');
    }

    // Темы в фокусе — по правилу ядра: ≤2 и у каждой ≥3 уверенных событий.
    expect(progress.focus.length).toBeLessThanOrEqual(2);
    for (const item of progress.focus) {
      expect(TOPIC_CODE_RE.test(item.code)).toBe(true);
      expect(typeof item.per100Words).toBe('number');
      expect(item.per100Words).toBeGreaterThanOrEqual(0);
      expect(item.events, 'в фокус попадают темы с ≥3 уверенными событиями').toBeGreaterThanOrEqual(
        3,
      );
    }
  });

  test('тумблер «Разбор»: chat.coaching сохраняется и читается обратно, drills.last клиентом не правится', async () => {
    const token = await getAdminToken();
    const original = await getSettings(token);
    const originalCoaching = original.chat.coaching;
    const originalDrillLast = original.drills.last;

    expect(typeof originalCoaching, 'chat.coaching — булево (тумблер)').toBe('boolean');
    expect(typeof originalDrillLast).toBe('object');
    expect(Array.isArray(originalDrillLast)).toBe(false);

    try {
      // «Свободный разговор»: в этом режиме промпт не получает ни «тем в
      // фокусе», ни правил коррекции (D29). Проверяется через настройки — в
      // ответе API промпта не видно.
      const off = await patchSettings(token, { chat: { coaching: false } });
      expect(off.status, 'PATCH /settings chat.coaching=false').toBe(200);
      expect(off.data.chat.coaching).toBe(false);

      // Значение живёт в БД, а не в браузере: переживает перезагрузку и
      // распространяется на все устройства.
      expect((await getSettings(token)).chat.coaching).toBe(false);

      // Строковые «on»/«off» DTO тоже понимает (переключатель может прийти
      // значением формы), и это ровно те же булевы значения.
      const offAsString = await patchSettings(token, { chat: { coaching: 'off' } });
      expect(offAsString.status).toBe(200);
      expect(offAsString.data.chat.coaching).toBe(false);

      // «Разбор» обратно.
      const on = await patchSettings(token, { chat: { coaching: true } });
      expect(on.status).toBe(200);
      expect(on.data.chat.coaching).toBe(true);
      expect((await getSettings(token)).chat.coaching).toBe(true);

      // Мусорное значение — 400 валидации, а не «тихо сохранили».
      const invalid = await patchSettings(token, { chat: { coaching: 'maybe' } });
      expect(invalid.status, 'chat.coaching="maybe" → 400').toBe(400);
      expect((await getSettings(token)).chat.coaching).toBe(true);

      // `drills.last` — отметки сервера: присланное клиентом значение
      // отбрасывается (whitelist), настройка остаётся как была.
      const tampered = await patchSettings(token, {
        drills: { last: { [TOPIC]: '2000-01-01' } },
      });
      expect(tampered.status).toBe(200);
      expect(tampered.data.drills.last).toEqual(originalDrillLast);
      expect(tampered.data.drills.last[TOPIC]).not.toBe('2000-01-01');
    } finally {
      // Настройки — данные владельца: возвращаем ровно то, что было до теста.
      await patchSettings(token, { chat: { coaching: originalCoaching } });
    }
  });
});

/* ═══════════════════════ UI: прогресс и отработка ═══════════════════════ */

/** Ждём гидрации Vue: иначе клики уйдут до навешивания обработчиков (dev-рендер медленный). */
async function waitForHydration(page: Page) {
  await page.waitForFunction(() => Boolean((document.querySelector('#__nuxt') as any)?.__vue_app__));
}

/** Вход через форму: httpOnly cookie от backend Playwright-контекст хранит сам. */
async function loginInBrowser(page: Page) {
  await page.goto(`${BASE_URL}/login`);
  await page.getByPlaceholder('admin').waitFor({ state: 'visible', timeout: 10_000 });
  await waitForHydration(page);

  await page.getByPlaceholder('admin').fill(ADMIN_LOGIN);
  await page.getByPlaceholder('••••••••').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Войти' }).click();

  await page.waitForURL(/\/admin$/, { timeout: 15_000 });
}

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

uiDescribe('Прогресс и отработка (UI)', () => {
  test('/progress рисует сводку или пустое состояние, тема ведёт в отработку, карточка на «Сегодня» совпадает с API', async ({
    connectedPage,
  }) => {
    // SSR-загрузка прогресса, деталь темы и переход в отработку — несколько
    // последовательных запросов, даём запас по времени.
    test.setTimeout(120_000);

    const page = connectedPage;
    const token = await getAdminToken();

    // Снимки состояния до загрузки: экран должен показать именно их.
    const progress = await getProgress(token);
    const today = await getTodayDrill(token);

    await loginInBrowser(page);

    // ── Экран «Прогресс» ───────────────────────────────────────────
    await page.goto(`${BASE_URL}/progress`);
    await waitForHydration(page);

    // Заголовок раздела визуально скрыт (`sr-only`, `section_remove_visible_title.md`):
    // `toBeVisible()` на нём не работает, проверяем наличие и текст `h1`.
    await expect(page.getByRole('heading', { level: 1, name: 'Прогресс' })).toHaveText(
      'Прогресс',
      { timeout: 20_000 },
    );

    // В рейл раздел не добавлен — вход из виджета «Сегодня» и меню профиля.
    const main = page.getByRole('main');

    if (progress.topics.length === 0) {
      // Пустая база: приглашение, а не стопка нулей.
      await expect(main.getByText('Пока мало данных', { exact: true })).toBeVisible({
        timeout: 20_000,
      });
    } else {
      await expect(page.getByRole('heading', { name: 'Темы' })).toBeVisible({ timeout: 20_000 });

      // Каждая строка темы несёт статус словом (без «красных двоек», D29) и
      // кнопку «Отработать» — ссылку на мини-отработку.
      const drillLink = page.getByRole('link', { name: /^Отработать тему/ }).first();
      await expect(drillLink, 'у темы должна быть ссылка «Отработать»').toBeVisible({
        timeout: 20_000,
      });

      const href = await drillLink.getAttribute('href');
      expect(href, 'ссылка ведёт на /progress/drill/<code>').toMatch(
        /^\/progress\/drill\/[a-z][a-z0-9_]*$/,
      );
      const code = href!.split('/').pop()!;

      // «Показать все» появляется, когда тем больше, чем помещается на экране.
      const showAll = page.getByRole('button', { name: /Показать все \(\d+\)/ });
      if (progress.topics.length > 2) {
        await expect(showAll, 'остальные темы свёрнуты под «Показать все»').toBeVisible();
      }

      // ── Переход в отработку ─────────────────────────────────────
      await drillLink.click();
      await page.waitForURL(new RegExp(`/progress/drill/${code}$`), { timeout: 15_000 });
      await waitForHydration(page);

      // Экран отработки: либо задание «исправьте предложение», либо честное
      // «нечего отрабатывать» (у темы ещё нет ни событий, ни рецепта).
      await expect(main).toContainText(/Исправьте предложение|Пока нечего отрабатывать/, {
        timeout: 20_000,
      });

      // Тему в заголовке берём из справочника, а не из URL (labelRu приходит с
      // сервера вместе с заданиями).
      const apiTopics = await axios.get('/progress/topics', {
        ...API,
        headers: authHeaders(token),
      });
      expect(apiTopics.status).toBe(200);
      const known = (apiTopics.data as Array<{ code: string; labelRu: string }>).find(
        (item) => item.code === code,
      );
      expect(known, `тема ${code} должна быть в справочнике`).toBeTruthy();
      await expect(page.getByRole('heading', { level: 1 })).toContainText(known!.labelRu);
    }

    // ── Карточка «Отработать 5 минут» на «Сегодня» ─────────────────
    // Показывается, только если есть тема в фокусе и её ещё не отрабатывали
    // сегодня: после прохождения карточка исчезает до завтра (отметку дня
    // ставит сервер, поэтому состояние одно и то же на всех устройствах).
    await page.goto(`${BASE_URL}/`);
    await waitForHydration(page);

    const cardTitle = page.getByText(/^Отработать 5 минут:/);
    if (today.topic && !today.drilledToday) {
      await expect(cardTitle, 'карточка отработки на «Сегодня» должна быть видна').toBeVisible({
        timeout: 20_000,
      });
      await expect(cardTitle).toContainText(today.topic.labelRu);

      // Кнопка «Начать» ведёт на отработку именно этой темы.
      const start = page.getByRole('link', { name: 'Начать' });
      await expect(start).toHaveAttribute('href', `/progress/drill/${today.topic.code}`);
    } else {
      // Отработка дня уже пройдена (или тем в фокусе нет) — карточки нет.
      await expect(cardTitle, 'после прохождения карточка на день исчезает').toHaveCount(0);
    }

    // ── Вход в прогресс с «Сегодня» — через меню профиля ───────────
    // ПОЧЕМУ НЕ ССЫЛКА НА ГЛАВНОЙ. После `today_home_mock` авторизованная
    // главная собрана 1:1 по макету `/preview`, а карточки-ссылки «Прогресс и
    // отработки» в макете нет — проверять её больше нечего. Раздел при этом не
    // пропал: он по-прежнему живёт вне рейла (D29, «прогресс смотрят по
    // запросу») и открывается из меню профиля внизу рейла — это штатный,
    // задокументированный вход (`accountMenu` в `layouts/app.vue`: «Прогресс»
    // рядом с логином, роль и «Выйти»). Второй путь — карточка «Отработать
    // 5 минут», но она есть только пока отработка дня не пройдена, поэтому
    // постоянный вход проверяем по меню профиля.
    const rail = page.locator('#app-rail');
    const profileTrigger = rail.getByRole('button', { name: /^Меню профиля:/ });
    await expect(profileTrigger, 'меню профиля внизу рейла').toBeVisible({ timeout: 20_000 });
    await profileTrigger.click();

    const progressItem = page.getByRole('menuitem', { name: 'Прогресс', exact: true });
    await expect(progressItem, 'в меню профиля есть пункт «Прогресс»').toBeVisible({
      timeout: 10_000,
    });
    await expect(progressItem, 'пункт меню ведёт на /progress').toHaveAttribute(
      'href',
      '/progress',
    );

    // И пункт действительно открывает раздел, а не только рисует href.
    await progressItem.click();
    await page.waitForURL(/\/progress$/, { timeout: 15_000 });
    await waitForHydration(page);
    // `h1` раздела скрыт (`sr-only`) — наличие и текст, без `toBeVisible()`.
    await expect(page.getByRole('heading', { level: 1, name: 'Прогресс' })).toHaveText(
      'Прогресс',
      { timeout: 20_000 },
    );
  });
});
