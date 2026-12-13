import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';

// Чат с репетитором: профиль ученика и занятия (`tasks/todo/chat_sessions_profile.md`).
//
// Стиль — преимущественно API (axios + fetch), браузер нужен только трём UI-тестам:
//   * API (axios) — `profile`: идемпотентный `GET`, частичный `PATCH` целей,
//     ошибок и методики (пример фразы **необязателен**: тема без примера
//     сохраняется, пустая тема — 400), границы валидации (400), read-only
//     `level` (D29: уровень считает сервер, история — только на чтение через
//     `/api/progress`) и закрытость без JWT;
//   * API (axios) — `sessions`: создание с заголовком и без («Занятие <дата>»),
//     список с `limit`/`offset` и числом реплик, `PATCH title`, `GET :id` с
//     сообщениями по порядку, мягкое удаление (404 после);
//   * API (fetch, чтение потока) — `POST /sessions/:id/messages`: заголовки SSE
//     (`text/event-stream`, `no-cache`, `X-Accel-Buffering: no`), порядок событий
//     `start` → (`delta`… или `error`), сохранность реплики ученика, отсутствие
//     пустой реплики ассистента, границы `content`, 404 на чужое/удалённое
//     занятие и `retry: true` без задвоения вопроса;
//   * UI (браузер) — рейл «Занятия» ведёт в `/chat`, список показывает занятие,
//     экран `/chat/:id` рисует реплики и поле ввода; поле «Тема» в панели
//     «Настройки профиля» подсказывает темы журнала (`GET /api/progress`), а
//     «Пример» подписано необязательным. Ответы `/api/profile` и `/api/progress`
//     для этой проверки подменены через `page.route`: подсказки зависят от
//     содержимого журнала, а стенд может быть пустым — тест не должен
//     скипаться от данных конкретной машины;
//     отдельный кейс — `Esc` при открытом списке тем (`tasks/todo/01_placeholders_contrast_and_esc.md`):
//     первое нажатие закрывает только список (панель и фокус на месте), второе —
//     панель профиля, как раньше.
//
// ПОЧЕМУ НЕ ждём живого ответа модели: на локальном стенде `OPENROUTER_API_KEY`
// и `LLM_PROXY_URL` пусты, поэтому поток штатно заканчивается событием
// `error { code: 'llm_unavailable' }`. Это ожидаемое поведение, а не дефект,
// поэтому проверки написаны так, чтобы проходить при ЛЮБОМ исходе стрима:
// инварианты («реплика ученика сохранена», «пустой ответ не пишется», «порядок
// событий») одинаковы и для `done`, и для `error`. Живой `done` в проверках
// тоже поддержан — на стенде с ключом тест остаётся зелёным.
//
// SSE читаем не через axios, а через `fetch`: нужен доступ к телу потока и к
// заголовкам ДО его окончания. `fetch` в Node (undici) не смотрит на
// `http(s)_proxy` из шелла агента, поэтому localhost идёт напрямую — та же
// причина, по которой у axios ниже `proxy: false`.
//
// Данные. Приложение однопользовательское, в dev-БД лежат настоящие занятия
// владельца, поэтому:
//   * каждое занятие теста помечено уникальным маркером (`RUN_ID`) и удаляется по
//     сохранённому id в `finally` (даже если тест упал в середине);
//   * абсолютные числа (`total` в списке) не проверяются — только наши id и их
//     относительный порядок;
//   * профиль восстанавливается в исходное состояние тем же `PATCH` (снимок
//     берётся до правок). `level` в `PATCH` больше не уходит (D29): это поле
//     только для чтения, сервер его игнорирует, а история уровней живёт в
//     `GET /api/progress` и тестом не переписывается.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к
// admin123. В шелле агента заданы http(s)_proxy — для localhost прокси
// отключаем явно, иначе 503 от прокси-гейтвея.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Уникальный хвост прогона: наши занятия не пересекаются с реальными. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;

/** Маркер занятий этого прогона (виден в заголовке и в ленте). */
const MARK = `e2e-chat-${RUN_ID}`;

/** Пределы из DTO бэкенда — держим их здесь, чтобы тест ловил их изменение. */
const MESSAGE_MAX = 8000;
const ERROR_KIND_MAX = 40;
const ERROR_EXAMPLE_MAX = 200;
const METHOD_MAX = 2000;
const GOALS_MAX = 20;

/** Допустимые уровни CEFR (те же значения проверяет `PATCH /api/profile`). */
const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B1+', 'B2', 'C1', 'C2'] as const;

/* ───────────────────────── типы ответов API ───────────────────────── */

/** Запись истории уровней (только дописывается сервером по сигналам, D29). */
interface LevelHistoryEntry {
  level: string;
  confirmedAt: string;
  /** Причина смены по сигналам («3 сигнала «выше» подряд»). */
  reason?: string;
  /** Пометка старых записей, поставленных вручную до D29. */
  note?: string;
}

/** Одна частая ошибка профиля. */
interface ProfileError {
  kind: string;
  example: string;
  lastSeen: string;
}

/** Ответ `GET/PATCH /api/profile`. */
interface LearnerProfile {
  id: number;
  level: string | null;
  levelHistory: LevelHistoryEntry[];
  goals: string[];
  errors: ProfileError[];
  method: { notes?: string };
  updatedAt: string;
}

/** Занятие в списке (`GET /api/sessions`) — без тел сообщений. */
interface SessionSummary {
  id: number;
  kind: string;
  title: string;
  occurredAt: string;
  createdAt: string;
  messageCount: number;
  lastMessageAt: string | null;
}

/** Ответ `GET /api/sessions`. */
interface SessionList {
  items: SessionSummary[];
  total: number;
}

/** Реплика занятия. */
interface SessionMessage {
  id: number;
  role: 'user' | 'assistant' | 'system';
  content: string;
  interrupted: boolean;
  tokensIn: number | null;
  tokensOut: number | null;
  createdAt: string;
}

/** Ответ `GET /api/sessions/:id`. */
interface SessionDetail {
  id: number;
  kind: string;
  title: string;
  occurredAt: string;
  createdAt: string;
  summary: string | null;
  messages: SessionMessage[];
}

/** Одно SSE-событие чата (`start` / `delta` / `done` / `error`). */
interface SseMessage {
  event: string;
  data: Record<string, any>;
}

/** Результат `POST /sessions/:id/messages`: заголовки + разобранные события. */
interface SseResult {
  status: number;
  headers: Headers;
  events: SseMessage[];
  /** Сырое тело — для диагностики в сообщении об ошибке. */
  raw: string;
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

/* ── профиль ── */

async function getProfile(token: string): Promise<LearnerProfile> {
  const res = await axios.get('/profile', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /profile').toBe(200);
  return res.data as LearnerProfile;
}

function patchProfile(token: string, body: Record<string, unknown>) {
  return axios.patch('/profile', body, { ...API, headers: authHeaders(token) });
}

/** Снимок правок пользователя (без истории уровней — её не откатить). */
function profileSnapshot(profile: LearnerProfile) {
  return {
    level: profile.level,
    goals: profile.goals,
    errors: profile.errors,
    method: profile.method,
  };
}

/**
 * Вернуть профиль к состоянию снимка.
 *
 * `level` здесь больше нет: поле только для чтения (D29) — сервер уровень не
 * принимает, поэтому и восстанавливать нечего. История уровней тестом не
 * переписывается вообще (она живёт в прогрессе).
 */
async function restoreProfile(token: string, original: LearnerProfile): Promise<void> {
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

/* ── прогресс (уровень и ошибки считает сервер, D29) ── */

/** Строка `topics[]` из `GET /api/progress` — источник подсказок тем в профиле. */
interface ProgressTopicRow {
  code: string;
  labelRu: string;
  events: number;
  status: 'problem' | 'improving' | 'closed';
  lastSeen: string | null;
  closedAt?: string | null;
}

/** Ответ `GET /api/progress` в объёме, который нужен тесту. */
interface ProgressOverview {
  level: {
    overall: string | null;
    grammar: number;
    vocabulary: number;
    writing: number;
    history: LevelHistoryEntry[];
  };
  focus: Array<{
    code: string;
    labelRu: string;
    per100Words: number;
    events: number;
    trend: string;
    lastSeen?: string | null;
  }>;
  weekly: Array<{ periodStart: string; per100Words: number; delta: number }>;
  totals: { events: number; sessions: number; words: number };
  /** Все темы окна: из них форма профиля берёт подсказки для поля «Тема». */
  topics: ProgressTopicRow[];
  windowDays?: number;
}

async function getProgress(token: string): Promise<ProgressOverview> {
  const res = await axios.get('/progress', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /progress').toBe(200);
  return res.data as ProgressOverview;
}

/* ── занятия ── */

async function createSession(token: string, body: Record<string, unknown> = {}) {
  return axios.post('/sessions', body, { ...API, headers: authHeaders(token) });
}

async function listSessions(token: string, qs = ''): Promise<SessionList> {
  const res = await axios.get(`/sessions${qs ? `?${qs}` : ''}`, {
    ...API,
    headers: authHeaders(token),
  });
  expect(res.status, `GET /sessions?${qs}`).toBe(200);
  return res.data as SessionList;
}

async function getSession(token: string, id: number) {
  return axios.get(`/sessions/${id}`, { ...API, headers: authHeaders(token) });
}

async function getSessionDetail(token: string, id: number): Promise<SessionDetail> {
  const res = await getSession(token, id);
  expect(res.status, `GET /sessions/${id}`).toBe(200);
  return res.data as SessionDetail;
}

async function patchSession(token: string, id: number, body: Record<string, unknown>) {
  return axios.patch(`/sessions/${id}`, body, { ...API, headers: authHeaders(token) });
}

async function deleteSession(token: string, id: number) {
  return axios.delete(`/sessions/${id}`, { ...API, headers: authHeaders(token) });
}

/**
 * Убрать занятия теста.
 *
 * Только мягкое удаление (другого API нет), и только по id, которые тест создал
 * сам: чужие занятия владельца не трогаем. Повторный `DELETE` вернёт 404 — это
 * нормально, ошибки уборки глушим намеренно.
 */
async function cleanupSessions(token: string, ids: number[]): Promise<void> {
  for (const id of [...new Set(ids)]) {
    if (!Number.isInteger(id) || id <= 0) continue;
    try {
      await deleteSession(token, id);
    } catch {
      // Уже удалено/не создалось — убирать нечего.
    }
  }
}

/* ── SSE ── */

/**
 * Разобрать тело `text/event-stream` в список событий.
 *
 * Формат простой: блоки через пустую строку, внутри `event: <имя>` и
 * `data: <json>`. Разбираем терпеливо (несколько `data:`-строк, мусорные блоки
 * пропускаем) — тест не должен падать на посторонней строке, а показывать
 * реальную причину.
 */
function parseSse(raw: string): SseMessage[] {
  const events: SseMessage[] = [];

  for (const block of raw.split(/\r?\n\r?\n/)) {
    if (!block.trim()) continue;

    let event = 'message';
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice('event:'.length).trim();
      else if (line.startsWith('data:')) data.push(line.slice('data:'.length).trim());
    }
    if (data.length === 0) continue;

    const payload = data.join('\n');
    let parsed: Record<string, any>;
    try {
      parsed = JSON.parse(payload);
    } catch {
      parsed = { _unparsed: payload };
    }
    events.push({ event, data: parsed });
  }

  return events;
}

/**
 * Отправить реплику и прочитать поток до конца.
 *
 * `base` — либо `${API_URL}` (backend напрямую), либо `${BASE_URL}/api` (через
 * Nitro-прокси) — так одна и та же проверка работает на обоих слоях.
 */
async function postMessage(
  base: string,
  token: string,
  sessionId: number,
  body: Record<string, unknown>,
): Promise<SseResult> {
  const res = await fetch(`${base}/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(body),
    // Тест не должен висеть вечно, если поток не закрывается: обрыв — тоже находка.
    signal: AbortSignal.timeout(60_000),
  });

  const raw = await res.text();
  // Заголовки снимаем ДО чтения тела — их наличие и есть проверка «поток, не JSON».
  const headers = res.headers;
  return { status: res.status, headers, events: parseSse(raw), raw };
}

/**
 * Проверить форму потока и вернуть его исход.
 *
 * Контракт одинаков при любом стенде: первое событие — `start`, дальше только
 * `delta`, последнее — `done` либо `error`. Никаких «прыжков» и второго `start`.
 * Возвращаем накопленный текст дельт: по нему видно, был ли частичный ответ.
 */
function expectStreamShape(result: SseResult): {
  outcome: 'done' | 'error';
  final: SseMessage;
  streamedText: string;
  start: SseMessage;
} {
  expect(result.status, `POST сообщения: ${result.raw.slice(0, 300)}`).toBe(200);

  const { events } = result;
  expect(events.length, `в потоке должны быть минимум start и финал: ${result.raw}`).toBeGreaterThan(1);

  const start = events[0];
  expect(start.event, `первое событие потока: ${result.raw.slice(0, 200)}`).toBe('start');

  const final = events[events.length - 1];
  expect(['done', 'error'], `финальное событие потока: ${result.raw.slice(-300)}`).toContain(final.event);

  for (const event of events.slice(1, -1)) {
    expect(event.event, `между start и финалом допустимы только delta: ${result.raw}`).toBe('delta');
  }

  const streamedText = events
    .filter((event) => event.event === 'delta')
    .map((event) => String(event.data?.text ?? ''))
    .join('');

  return { outcome: final.event as 'done' | 'error', final, streamedText, start };
}

/**
 * Инварианты истории после стрима — независимо от того, ответила модель или нет.
 *
 * Что проверяем:
 *   * реплика ученика сохранена ровно один раз и с тем же текстом;
 *   * пустой реплики ассистента в истории нет (лента не показывает «поломку»);
 *   * если текст всё же пришёл потоком, он сохранён целым одной строкой:
 *     `interrupted` при `done` — `false`, при `error` — `true`.
 */
function expectHistoryMatchesStream(
  detail: SessionDetail,
  content: string,
  outcome: 'done' | 'error',
  streamedText: string,
) {
  const userMessages = detail.messages.filter((message) => message.role === 'user');
  expect(userMessages.map((message) => message.content)).toEqual([content]);

  const assistantMessages = detail.messages.filter((message) => message.role === 'assistant');
  for (const message of assistantMessages) {
    expect(
      message.content.trim().length,
      'пустая реплика ассистента не должна попадать в историю',
    ).toBeGreaterThan(0);
  }

  const expectedAssistants = streamedText.trim().length > 0 ? 1 : 0;
  expect(
    assistantMessages.length,
    `ответов ассистента: ожидалось ${expectedAssistants} (стрим: ${outcome}, дельт ${streamedText.length} симв.)`,
  ).toBe(expectedAssistants);

  if (expectedAssistants === 1) {
    expect(assistantMessages[0].content.trim()).toBe(streamedText.trim());
    expect(assistantMessages[0].interrupted).toBe(outcome === 'error');
  }

  // Порядок реплик — как в диалоге: сначала ученик, потом ответ.
  expect(detail.messages[0].role).toBe('user');
  for (let i = 1; i < detail.messages.length; i += 1) {
    expect(detail.messages[i].id, 'сообщения идут по возрастанию id').toBeGreaterThan(
      detail.messages[i - 1].id,
    );
  }
}

/* ───────────────────────── UI-помощники ───────────────────────── */

/**
 * Ждём гидрации Vue: иначе клик уйдёт до навешивания обработчиков (dev-рендер медленный).
 *
 * Мало дождаться `#__nuxt.__vue_app__`: приложение создаётся ДО того, как
 * гидрация доедет до компонентов страницы. Серверная разметка уже видна, кнопка
 * «Настройки профиля» уже кликабельна по меркам Playwright, но обработчика у неё
 * ещё нет — клик проглатывается молча, и панель не открывается никогда (ждать
 * её бесполезно: повторного клика не будет). Поэтому ждём, пока Nuxt сбросит
 * `isHydrating` — после этого обработчики на месте. Флаг есть только в dev-сборке:
 * в проде откатываемся к старой проверке `__vue_app__`.
 */
async function waitForHydration(page: Page) {
  await page.waitForFunction(
    () => {
      const app = (document.querySelector('#__nuxt') as any)?.__vue_app__;
      if (!app) return false;
      const nuxtApp = (window as any).useNuxtApp?.();
      return typeof nuxtApp?.isHydrating === 'boolean' ? nuxtApp.isHydrating === false : true;
    },
    undefined,
    { timeout: 60_000 },
  );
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

/* ── детерминированные данные для UI-проверки подсказок тем ── */

/**
 * Ожидаемые подписи-подсказки — в том порядке, в каком их увидит владелец.
 *
 * Порядок = полезность: тема в фокусе («Времена глагола») → проблемная
 * («Артикли») → «улучшается» («Предлоги»). Закрытая («Лексика») и ни разу не
 * встречавшаяся («Пунктуация») темы в список не попадают.
 */
const HINT_LABELS = ['Времена глагола', 'Артикли', 'Предлоги'] as const;

/**
 * Детерминированный ответ `GET /api/progress` для подсказок тем.
 *
 * Подсказки берутся из журнала ошибок, а журнал на стенде может быть пуст или
 * целиком закрыт — тогда UI-проверка была бы недетерминированной (в лучшем
 * случае скип). Поэтому ответ подменяется: тест проверяет контракт подсказок
 * (фильтр, порядок, русские подписи), а не содержимое конкретной БД.
 * Порядок `topics[]` намеренно НЕ совпадает с ожидаемым порядком списка, иначе
 * тест не отличил бы сортировку от «как отдал сервер».
 */
function topicHintsProgressStub(): ProgressOverview {
  const seen = '2026-01-05T10:00:00.000Z';

  return {
    level: { overall: 'B1', grammar: 60, vocabulary: 55, writing: 50, history: [] },
    focus: [
      { code: 'tenses', labelRu: 'Времена глагола', per100Words: 2.4, events: 7, trend: 'up', lastSeen: seen },
    ],
    weekly: [],
    totals: { events: 7, sessions: 3, words: 900 },
    windowDays: 30,
    topics: [
      // Проблемная, но не в фокусе — идёт после фокусной, хотя в массиве первая.
      { code: 'articles', labelRu: 'Артикли', events: 4, status: 'problem', lastSeen: seen },
      { code: 'tenses', labelRu: 'Времена глагола', events: 7, status: 'problem', lastSeen: seen },
      // «Улучшается» — после проблемных.
      { code: 'prepositions', labelRu: 'Предлоги', events: 2, status: 'improving', lastSeen: seen },
      // Закрытую тему не предлагаем, даже если события были.
      { code: 'lexis', labelRu: 'Лексика', events: 5, status: 'closed', lastSeen: seen, closedAt: seen },
      // Ни разу не встречавшуюся — тоже (подсказка — про факт «это было»).
      { code: 'punctuation', labelRu: 'Пунктуация', events: 0, status: 'problem', lastSeen: null },
    ],
  };
}

/**
 * Детерминированный `GET /api/profile`: без целей и строк ошибок.
 *
 * Строки ошибок пусты намеренно: реальные темы владельца могли бы совпасть с
 * подписями-подсказками и сломать проверку «занятая тема не предлагается».
 */
function emptyProfileStub(): LearnerProfile {
  return {
    id: 1,
    level: 'B1',
    levelHistory: [],
    goals: [],
    errors: [],
    method: { notes: '' },
    updatedAt: '2026-01-05T10:00:00.000Z',
  };
}

/**
 * Подменить в браузере профиль и прогресс для проверки панели профиля.
 *
 * `page.route` перехватывает только клиентские запросы страницы (SSR идёт с
 * сервера Nuxt и остаётся настоящим) — панель профиля читает и профиль, и темы
 * журнала как раз из браузера. `PATCH` намеренно обрывается: если тест случайно
 * дойдёт до сохранения, он упадёт громко, а профиль владельца не изменится.
 */
async function stubProfilePanelData(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === '/api/profile',
    (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ status: 200, json: emptyProfileStub() })
        : route.abort(),
  );
  await page.route(
    (url) => url.pathname === '/api/progress',
    (route) => route.fulfill({ status: 200, json: topicHintsProgressStub() }),
  );
}

/* ═══════════════════════ закрытость (без JWT) ═══════════════════════ */

test.describe('Чат и профиль: закрытость без JWT (API)', () => {
  test('профиль и занятия недоступны без токена и не раскрывают данные', async () => {
    // Профиль — личные данные владельца (уровень, цели, ошибки, методика), а
    // отправка реплики тратит дневной лимит токенов. Всё под JWT.
    const requests: Array<{ name: string; run: () => Promise<any> }> = [
      { name: 'GET /profile', run: () => axios.get('/profile', API) },
      { name: 'PATCH /profile', run: () => axios.patch('/profile', { level: 'B2' }, API) },
      { name: 'GET /sessions', run: () => axios.get('/sessions', API) },
      { name: 'POST /sessions', run: () => axios.post('/sessions', {}, API) },
      { name: 'GET /sessions/1', run: () => axios.get('/sessions/1', API) },
      { name: 'PATCH /sessions/1', run: () => axios.patch('/sessions/1', { title: 'x' }, API) },
      { name: 'DELETE /sessions/1', run: () => axios.delete('/sessions/1', API) },
      {
        name: 'POST /sessions/1/messages',
        run: () => axios.post('/sessions/1/messages', { content: 'hello' }, API),
      },
    ];

    for (const { name, run } of requests) {
      const res = await run();
      expect(res.status, `${name} без токена должен отвечать 401`).toBe(401);

      // Ни профиля, ни истории в теле отказа: 401 — это «нельзя», а не «вот данные».
      expect(res.data).not.toHaveProperty('level');
      expect(res.data).not.toHaveProperty('levelHistory');
      expect(res.data).not.toHaveProperty('goals');
      expect(res.data).not.toHaveProperty('errors');
      expect(res.data).not.toHaveProperty('items');
      expect(res.data).not.toHaveProperty('messages');
    }

    // Мусорный токен — тоже 401 (не 500): подпись проверяется до обращения к БД.
    const junk = await axios.get('/profile', {
      ...API,
      headers: { Authorization: 'Bearer not-a-jwt' },
    });
    expect(junk.status).toBe(401);
  });
});

/* ═══════════════════════ профиль ученика ═══════════════════════ */

test.describe('Профиль ученика (API)', () => {
  test.setTimeout(60_000);

  test('GET /api/profile идемпотентен и отдаёт полный контракт', async () => {
    const token = await getAdminToken();

    // Два подряд вызова: строка одна (id=1), повторного создания и «дрожания»
    // данных нет — экран настроек и промпт читают профиль на каждый запрос.
    const first = await getProfile(token);
    const second = await getProfile(token);

    expect(second).toEqual(first);

    // Контракт ответа.
    expect(first.id).toBe(1);
    expect(first.level === null || (CEFR_LEVELS as readonly string[]).includes(first.level)).toBe(true);
    expect(Array.isArray(first.levelHistory)).toBe(true);
    expect(Array.isArray(first.goals)).toBe(true);
    expect(Array.isArray(first.errors)).toBe(true);
    expect(first.method).toBeTruthy();
    expect(typeof first.method).toBe('object');
    expect(Number.isNaN(Date.parse(first.updatedAt)), 'updatedAt — ISO-дата').toBe(false);

    for (const entry of first.levelHistory) {
      expect(typeof entry.level).toBe('string');
      expect(Number.isNaN(Date.parse(entry.confirmedAt)), 'confirmedAt — ISO-дата').toBe(false);
    }
    for (const error of first.errors) {
      expect(error.kind.length).toBeGreaterThan(0);
      // Пример необязателен: строка хранится и с пустым `example`.
      expect(typeof error.example).toBe('string');
      expect(Number.isNaN(Date.parse(error.lastSeen)), 'lastSeen — ISO-дата').toBe(false);
    }
  });

  test('тема без примера сохраняется: example необязателен, длиннее предела — 400, без темы — 400', async () => {
    const token = await getAdminToken();
    const original = await getProfile(token);
    // `kind` в DTO ограничен 40 символами (`@MaxLength`), а `MARK` длиннее:
    // берём короткий уникальный хвост прогона, иначе запрос невалиден по длине
    // темы, а не по примеру — и тест падал бы на своём же маркере.
    const kind = `артикли без примера ${RUN_ID.slice(0, 8)}`;

    try {
      // ── `example` не прислан вовсе: тема важнее примера ──
      const withoutExample = await patchProfile(token, { errors: [{ kind }] });
      expect(withoutExample.status, 'PATCH без example — валидный запрос').toBe(200);
      expect(withoutExample.data.errors).toHaveLength(1);
      expect(withoutExample.data.errors[0]).toMatchObject({ kind, example: '' });
      expect(
        Number.isNaN(Date.parse(withoutExample.data.errors[0].lastSeen)),
        'lastSeen без явного значения ставит сервер',
      ).toBe(false);

      // ── Пустая строка — то же самое, что отсутствие примера ──
      const emptyExample = await patchProfile(token, { errors: [{ kind, example: '' }] });
      expect(emptyExample.status, 'PATCH с example: "" — валидный запрос').toBe(200);
      expect(emptyExample.data.errors[0]).toMatchObject({ kind, example: '' });

      // ── Trim работает как раньше: тема обрезается, пример из пробелов — пустой ──
      const trimmed = await patchProfile(token, {
        errors: [{ kind: `  ${kind}  `, example: '   ' }],
      });
      expect(trimmed.status).toBe(200);
      expect(trimmed.data.errors[0]).toMatchObject({ kind, example: '' });

      // `GET` отдаёт ту же запись: экран настроек и промпт видят тему без примера.
      const afterPatch = await getProfile(token);
      expect(afterPatch.errors).toHaveLength(1);
      expect(afterPatch.errors[0]).toMatchObject({ kind, example: '' });

      // ── Граница примера: необязательность не отменяет предел 200 символов ──
      const maxExample = 'e'.repeat(ERROR_EXAMPLE_MAX);
      const atLimit = await patchProfile(token, { errors: [{ kind, example: maxExample }] });
      expect(atLimit.status, `пример ровно ${ERROR_EXAMPLE_MAX} символов — валиден`).toBe(200);
      expect(atLimit.data.errors[0], 'пример сохраняется как есть').toMatchObject({
        kind,
        example: maxExample,
      });

      const overLimit = await patchProfile(token, {
        errors: [{ kind, example: 'e'.repeat(ERROR_EXAMPLE_MAX + 1) }],
      });
      expect(
        overLimit.status,
        `пример длиннее ${ERROR_EXAMPLE_MAX} символов — 400, а не молчаливая обрезка`,
      ).toBe(400);
      // Отказ ничего не испортил: в профиле остался последний валидный пример.
      expect((await getProfile(token)).errors[0]).toMatchObject({ kind, example: maxExample });

      // ── Пример с темой: пробелы по краям обрезаются, оба поля на месте ──
      const withExample = await patchProfile(token, {
        errors: [{ kind, example: `  I go to the school. ${MARK}  ` }],
      });
      expect(withExample.status, 'тема с примером — как раньше').toBe(200);
      expect(withExample.data.errors[0]).toMatchObject({
        kind,
        example: `I go to the school. ${MARK}`,
      });
      expect((await getProfile(token)).errors[0]).toMatchObject({
        kind,
        example: `I go to the school. ${MARK}`,
      });

      // ── Без темы запись по-прежнему невалидна: и с примером, и без ──
      const noKindWithExample = await patchProfile(token, {
        errors: [{ kind: '', example: 'I go to the school.' }],
      });
      expect(noKindWithExample.status, 'пустая тема — 400').toBe(400);

      const onlyExample = await patchProfile(token, {
        errors: [{ example: 'I go to the school.' }],
      });
      expect(onlyExample.status, 'запись без kind — 400, а не «молча проглотили»').toBe(400);
    } finally {
      await restoreProfile(token, original);
    }

    const restored = await getProfile(token);
    expect(restored.errors).toEqual(original.errors);
  });

  test('PATCH сохраняет goals/errors/method, level — только для чтения, невалидные значения — 400', async () => {
    const token = await getAdminToken();
    const original = await getProfile(token);

    // Валидный, но заведомо другой уровень: `PATCH` его всё равно проигнорирует
    // (D29 — уровень вычисляет сервер по свидетельствам, поле только для чтения).
    const otherLevel =
      (CEFR_LEVELS as readonly string[]).find((level) => level !== original.level) ?? 'B2';

    try {
      // ── Частичная правка: goals, errors, method (level не прислан — не меняется) ──
      const goals = [`подготовка к IELTS (${MARK})`, 'свободно говорить о работе'];
      const errorEntry = {
        kind: `артикли (${MARK})`,
        example: 'I saw a elephant in the zoo.',
        lastSeen: '2026-01-02T03:04:05.000Z',
      };
      const methodNotes = `короткие разборы по одному правилу (${MARK})`;

      const patched = await patchProfile(token, {
        goals,
        errors: [errorEntry],
        method: { notes: methodNotes },
      });
      expect(patched.status).toBe(200);

      expect(patched.data.goals).toEqual(goals);
      expect(patched.data.errors).toHaveLength(1);
      expect(patched.data.errors[0]).toMatchObject({
        kind: errorEntry.kind,
        example: errorEntry.example,
        lastSeen: errorEntry.lastSeen,
      });
      expect(patched.data.method.notes).toBe(methodNotes);
      // Не присланное поле не тронуто.
      expect(patched.data.level).toBe(original.level);
      expect(patched.data.levelHistory).toEqual(original.levelHistory);

      // Правки видны и в обычном `GET` (экран настроек читает его, а не ответ PATCH).
      const afterFields = await getProfile(token);
      expect(afterFields.goals).toEqual(goals);
      expect(afterFields.errors).toHaveLength(1);
      expect(afterFields.method.notes).toBe(methodNotes);

      // ── Уровень больше не принимается (D29) ──
      // Глобальный ValidationPipe работает с `whitelist: true`, поэтому поле
      // `level` отбрасывается ещё до валидации: запрос успешен (200), но
      // уровень и его история не меняются — поле в профиле только для чтения.
      // Проверяем и валидные значения, и мусор: 400 тут быть не должно, иначе
      // старые клиенты (форма, отправляющая `level`) перестали бы сохранять
      // цели и методику.
      for (const levelBody of [{ level: otherLevel }, { level: null }, { level: 'Z9' }, { level: '' }]) {
        const res = await patchProfile(token, levelBody);
        expect(
          res.status,
          `PATCH с level=${JSON.stringify(levelBody.level)} — запрос проходит, поле игнорируется`,
        ).toBe(200);
        expect(res.data.level).toBe(original.level);
        expect(res.data.levelHistory).toEqual(original.levelHistory);
        // Остальные поля при этом на месте.
        expect(res.data.goals).toEqual(goals);
      }

      // ── История уровня: только чтение, через прогресс (`GET /api/progress`) ──
      const progress = await getProgress(token);
      expect(Array.isArray(progress.level.history)).toBe(true);
      // Записи, которые были до теста, не переписаны и не потеряны.
      expect(progress.level.history.slice(0, original.levelHistory.length)).toEqual(
        original.levelHistory,
      );
      for (const entry of progress.level.history) {
        expect(typeof entry.level).toBe('string');
        expect(Number.isNaN(Date.parse(entry.confirmedAt)), 'confirmedAt — ISO-дата').toBe(false);
        if (entry.reason !== undefined) expect(typeof entry.reason).toBe('string');
      }
      expect(progress.level.overall).toBe(original.level);
      expect(typeof progress.level.grammar).toBe('number');
      expect(typeof progress.level.vocabulary).toBe('number');
      expect(typeof progress.level.writing).toBe('number');

      // ── Границы валидации: всё это 400, а не «тихо подрезано» ──
      const beforeInvalid = profileSnapshot(await getProfile(token));
      const invalidBodies: Array<{ name: string; body: Record<string, unknown> }> = [
        { name: `errors.kind длиннее ${ERROR_KIND_MAX}`, body: { errors: [{ kind: 'k'.repeat(ERROR_KIND_MAX + 1), example: 'ok' }] } },
        { name: `errors.example длиннее ${ERROR_EXAMPLE_MAX}`, body: { errors: [{ kind: 'ok', example: 'e'.repeat(ERROR_EXAMPLE_MAX + 1) }] } },
        { name: 'errors.kind пустой', body: { errors: [{ kind: '', example: 'ok' }] } },
        { name: `method.notes длиннее ${METHOD_MAX}`, body: { method: { notes: 'm'.repeat(METHOD_MAX + 1) } } },
        { name: `goals больше ${GOALS_MAX}`, body: { goals: Array.from({ length: GOALS_MAX + 1 }, (_, i) => `goal ${i}`) } },
      ];

      for (const { name, body } of invalidBodies) {
        const res = await patchProfile(token, body);
        expect(res.status, `PATCH профиля (${name}) должен отвечать 400`).toBe(400);
      }

      // Невалидный запрос ничего не сохранил: последнее валидное состояние на месте.
      expect(profileSnapshot(await getProfile(token))).toEqual(beforeInvalid);
    } finally {
      // Профиль возвращаем к снимку до теста. Уровень и историю не трогаем: они
      // только для чтения (D29), тест их не менял.
      await restoreProfile(token, original);
    }

    const restored = await getProfile(token);
    expect(restored.level).toBe(original.level);
    expect(restored.goals).toEqual(original.goals);
    expect(restored.errors).toEqual(original.errors);
    expect(restored.method).toEqual(original.method);
  });
});

/* ═══════════════════════ занятия ═══════════════════════ */

test.describe('Занятия: создание, список, переименование, детали, удаление (API)', () => {
  test.setTimeout(90_000);

  test('новое занятие получает заголовок или «Занятие <дата>» из даты', async () => {
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      // С заголовком: пробелы по краям обрезаются.
      const titled = await createSession(token, { title: `  ${MARK} заголовок  ` });
      expect(titled.status).toBe(201);
      expect(titled.data.id).toBeGreaterThan(0);
      created.push(titled.data.id);

      expect(titled.data).toMatchObject({
        kind: 'chat',
        title: `${MARK} заголовок`,
        messageCount: 0,
        lastMessageAt: null,
      });
      // В сводке нет тел сообщений и резюме — список не должен «весить» как история.
      expect(titled.data).not.toHaveProperty('messages');
      expect(titled.data).not.toHaveProperty('summary');
      expect(Number.isNaN(Date.parse(titled.data.occurredAt))).toBe(false);
      expect(Number.isNaN(Date.parse(titled.data.createdAt))).toBe(false);

      // Без заголовка: «Занятие DD.MM.YYYY» — дата в часовом поясе экрана
      // (`Europe/Moscow`), а не «пустая строка» в списке.
      const untitled = await createSession(token, {});
      expect(untitled.status).toBe(201);
      created.push(untitled.data.id);

      const expectedTitle = `Занятие ${new Intl.DateTimeFormat('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        timeZone: 'Europe/Moscow',
      }).format(new Date())}`;
      expect(untitled.data.title).toBe(expectedTitle);
      expect(untitled.data.title).toMatch(/^Занятие \d{2}\.\d{2}\.\d{4}$/);

      // Пустая строка в `title` — тоже «без заголовка», а не занятие без имени.
      const blank = await createSession(token, { title: '   ' });
      expect(blank.status).toBe(201);
      created.push(blank.data.id);
      expect(blank.data.title).toMatch(/^Занятие \d{2}\.\d{2}\.\d{4}$/);

      // Слишком длинный заголовок — 400 (предел тот же, что в форме на экране).
      const tooLong = await createSession(token, { title: 't'.repeat(201) });
      expect(tooLong.status).toBe(400);
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('список умеет limit/offset и число реплик, PATCH меняет заголовок, мягкое удаление убирает занятие', async () => {
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      // Три занятия подряд: список сортируется по «когда говорили», свежие сверху.
      const first = await createSession(token, { title: `${MARK} A` });
      const second = await createSession(token, { title: `${MARK} B` });
      const third = await createSession(token, { title: `${MARK} C` });
      for (const res of [first, second, third]) {
        expect(res.status).toBe(201);
        created.push(res.data.id);
      }
      const [a, b, c] = created;

      // ── Листание: page по 2, наши занятия — самые свежие ──
      const page1 = await listSessions(token, 'limit=2&offset=0');
      expect(page1.items).toHaveLength(2);
      expect(page1.total).toBeGreaterThanOrEqual(3);
      expect(page1.items.map((item) => item.id)).toEqual([c, b]);

      const page2 = await listSessions(token, 'limit=2&offset=1');
      expect(page2.items.map((item) => item.id)).toEqual([b, a]);

      const page3 = await listSessions(token, 'limit=1&offset=2');
      expect(page3.items.map((item) => item.id)).toEqual([a]);

      // Тел сообщений в списке нет: только сводка (иначе список «весил» бы как история).
      for (const item of page1.items) {
        expect(item).not.toHaveProperty('messages');
        expect(typeof item.title).toBe('string');
        expect(item.kind).toBe('chat');
        expect(item.messageCount).toBeGreaterThanOrEqual(0);
      }

      // Вне лимитов — 400 (а не «молча всё»).
      expect((await axios.get('/sessions?limit=0', { ...API, headers: authHeaders(token) })).status).toBe(400);
      expect((await axios.get('/sessions?limit=101', { ...API, headers: authHeaders(token) })).status).toBe(400);
      expect((await axios.get('/sessions?offset=-1', { ...API, headers: authHeaders(token) })).status).toBe(400);

      // ── Пустое занятие: сообщений нет, резюме нет ──
      const empty = await getSessionDetail(token, a);
      expect(empty.id).toBe(a);
      expect(empty.kind).toBe('chat');
      expect(empty.messages).toEqual([]);
      expect(empty.summary).toBeNull();

      // ── Реплика: ученик сохранён до вызова модели, значит число реплик растёт ──
      const sent = await postMessage(API_URL, token, a, { content: 'I want to discuss my progress.' });
      expectStreamShape(sent);

      const withMessage = await getSessionDetail(token, a);
      expect(withMessage.messages.length).toBeGreaterThanOrEqual(1);

      // Заголовок занятия задаёт первое сообщение (первые ~60 символов, без LLM).
      expect(withMessage.title).toBe('I want to discuss my progress.');

      const listedAfter = await listSessions(token, 'limit=3&offset=0');
      const summaryA = listedAfter.items.find((item) => item.id === a);
      expect(summaryA, 'занятие должно быть в списке').toBeTruthy();
      expect(summaryA!.messageCount).toBe(withMessage.messages.length);
      // Реплика обновила «когда говорили» и время последнего сообщения.
      expect(summaryA!.lastMessageAt).not.toBeNull();
      expect(Number.isNaN(Date.parse(summaryA!.lastMessageAt!))).toBe(false);

      // ── Переименование: меняется только заголовок ──
      const renamedTitle = `${MARK} переименовано`;
      const renamed = await patchSession(token, a, { title: `  ${renamedTitle}  ` });
      expect(renamed.status).toBe(200);
      expect(renamed.data.title).toBe(renamedTitle);
      expect(renamed.data.messages).toEqual(withMessage.messages);

      expect((await patchSession(token, a, { title: '' })).status).toBe(400);
      expect((await patchSession(token, a, { title: 't'.repeat(201) })).status).toBe(400);

      // ── Мягкое удаление: из списка и из деталей занятие уходит ──
      const removed = await deleteSession(token, a);
      expect(removed.status).toBe(200);
      expect(removed.data).toEqual({ ok: true, id: a });

      expect((await getSession(token, a)).status).toBe(404);
      expect((await patchSession(token, a, { title: 'x' })).status).toBe(404);
      expect((await deleteSession(token, a)).status).toBe(404);
      expect((await postMessage(API_URL, token, a, { content: 'hello again' })).status, 'удалённое занятие недоступно и для реплик').toBe(404);

      const listedDeleted = await listSessions(token, 'limit=100&offset=0');
      expect(listedDeleted.items.some((item) => item.id === a), 'удалённое занятие не должно быть в списке').toBe(false);

      // Несуществующее занятие — тоже 404 (та же проверка, что и для удалённого).
      expect((await getSession(token, 2_147_480_000)).status).toBe(404);
    } finally {
      await cleanupSessions(token, created);
    }
  });
});

/* ═══════════════════════ стриминг ответа (SSE) ═══════════════════════ */

test.describe('Реплика занятия: SSE-поток и сохранность истории (API)', () => {
  test.setTimeout(120_000);

  test('поток отдаётся как event-stream, начинается с start и заканчивается done или error', async () => {
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const session = await createSession(token, { title: `${MARK} поток` });
      expect(session.status).toBe(201);
      const sessionId = session.data.id as number;
      created.push(sessionId);

      const content = 'Hello! Please correct my grammar mistakes.';
      const result = await postMessage(API_URL, token, sessionId, { content });

      // ── Заголовки: это поток, и его никто не должен буферизовать ──
      // `X-Accel-Buffering: no` — страховка от Caddy/Nitro/nginx: без него «стрим»
      // приезжает одним куском в конце. `no-transform` в `Cache-Control` — то же.
      expect(result.headers.get('content-type'), 'поток должен быть text/event-stream').toMatch(
        /text\/event-stream/,
      );
      expect(result.headers.get('cache-control') ?? '').toMatch(/no-cache/);
      expect(result.headers.get('cache-control') ?? '').toMatch(/no-transform/);
      expect(result.headers.get('x-accel-buffering'), 'без этого заголовка прокси копит буфер').toBe('no');

      // ── События: start → delta… → done | error ──
      const { outcome, final, streamedText, start } = expectStreamShape(result);

      // `start` сообщает то, что уже сохранено на сервере, — по нему экран
      // обновляет заголовок и не перечитывает историю на каждый токен.
      expect(start.data.sessionId).toBe(sessionId);
      expect(typeof start.data.userMessageId).toBe('number');
      expect(start.data.userMessageId).toBeGreaterThan(0);
      expect(start.data.retry).toBe(false);
      expect(start.data.title).toBe(content);

      if (outcome === 'done') {
        // Живой стенд (ключ и прокси есть): ответ сохранён одной строкой с usage.
        expect(typeof final.data.interrupted).toBe('boolean');
        expect(final.data.interrupted).toBe(false);
        expect(final.data.messageId === null || typeof final.data.messageId === 'number').toBe(true);
        expect(streamedText.trim().length).toBeGreaterThan(0);
      } else {
        // Стенд без ключа/прокси: `error` с кодом шлюза и текстом по-русски.
        expect(typeof final.data.code).toBe('string');
        expect(final.data.code.length).toBeGreaterThan(0);
        expect(typeof final.data.message).toBe('string');
        expect(final.data.message.length).toBeGreaterThan(0);
        // Техническая причина — отдельным полем, а не вместо текста.
        expect(final.data).not.toHaveProperty('stack');
      }

      // ── История: вопрос сохранён, пустого ответа нет ──
      const detail = await getSessionDetail(token, sessionId);
      expectHistoryMatchesStream(detail, content, outcome, streamedText);

      // Заголовок занятия — первые ~60 символов первого сообщения (без LLM).
      expect(detail.title).toBe(content);

      // Число реплик в списке совпадает с историей (счётчик не врёт).
      const listed = await listSessions(token, 'limit=100&offset=0');
      const summary = listed.items.find((item) => item.id === sessionId);
      expect(summary?.messageCount).toBe(detail.messages.length);
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('content ограничен 1..8000, несуществующее занятие — 404, retry не задваивает реплику', async () => {
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const session = await createSession(token, { title: `${MARK} валидация` });
      expect(session.status).toBe(201);
      const sessionId = session.data.id as number;
      created.push(sessionId);

      // ── Валидация тела: ошибки приходят обычным JSON до открытия потока ──
      const badBodies: Array<{ name: string; body: Record<string, unknown> }> = [
        { name: 'пустой content', body: { content: '' } },
        { name: 'content из пробелов', body: { content: '   ' } },
        { name: `content длиннее ${MESSAGE_MAX}`, body: { content: 'x'.repeat(MESSAGE_MAX + 1) } },
        { name: 'content не строка', body: { content: 42 } },
      ];

      for (const { name, body } of badBodies) {
        const res = await postMessage(API_URL, token, sessionId, body);
        expect(res.status, `POST сообщения (${name}) должен отвечать 400`).toBe(400);
        expect(res.events, 'на 400 поток не открывается — приходит JSON').toEqual([]);
      }

      // Несуществующее занятие — 404 (не пустая лента и не 500).
      const missing = await postMessage(API_URL, token, 2_147_480_001, { content: 'hello' });
      expect(missing.status).toBe(404);
      expect(missing.events).toEqual([]);

      // ── Верхняя граница принимается целиком и задаёт заголовок по границе слова ──
      const longContent = 'x'.repeat(MESSAGE_MAX);
      const longResult = await postMessage(API_URL, token, sessionId, { content: longContent });
      const longOutcome = expectStreamShape(longResult);
      expect(longOutcome.start.data.title.startsWith('xxx'), 'заголовок — начало сообщения').toBe(true);
      expect(longOutcome.start.data.title.endsWith('…'), 'длинный заголовок обрезан по границе слова').toBe(true);
      expect(longOutcome.start.data.title.length).toBeLessThanOrEqual(62);

      const afterLong = await getSessionDetail(token, sessionId);
      expectHistoryMatchesStream(afterLong, longContent, longOutcome.outcome, longOutcome.streamedText);
      const userBefore = afterLong.messages.filter((message) => message.role === 'user');
      expect(userBefore).toHaveLength(1);

      // ── retry: true — повтор того же вопроса без дублирования истории ──
      const retried = await postMessage(API_URL, token, sessionId, { content: longContent, retry: true });
      const retryOutcome = expectStreamShape(retried);
      expect(retryOutcome.start.data.retry).toBe(true);
      // Сервер переиспользует сохранённый вопрос: новый id не выдаётся.
      expect(retryOutcome.start.data.userMessageId).toBe(userBefore[0].id);

      const assistantsBefore = afterLong.messages.filter((message) => message.role === 'assistant').length;

      const afterRetry = await getSessionDetail(token, sessionId);
      const usersAfterRetry = afterRetry.messages.filter((message) => message.role === 'user');
      expect(usersAfterRetry.map((message) => message.content), 'вопрос не должен задвоиться').toEqual([
        longContent,
      ]);

      // Прерванный ответ убран: новых реплик ассистента — только текущий ответ,
      // и пустых среди них нет (обрыв без текста не оставляет «половину»).
      const assistantsAfterRetry = afterRetry.messages.filter((message) => message.role === 'assistant');
      expect(assistantsAfterRetry.length).toBe(
        assistantsBefore + (retryOutcome.streamedText.trim() ? 1 : 0),
      );
      for (const message of assistantsAfterRetry) {
        expect(message.content.trim().length).toBeGreaterThan(0);
      }

      // ── Контроль: без флага тот же текст — это НОВАЯ реплика ──
      const repeated = await postMessage(API_URL, token, sessionId, { content: longContent });
      expectStreamShape(repeated);
      const afterRepeat = await getSessionDetail(token, sessionId);
      expect(
        afterRepeat.messages.filter((message) => message.role === 'user'),
        'без retry повтор создаёт новую реплику',
      ).toHaveLength(2);
    } finally {
      await cleanupSessions(token, created);
    }
  });
});

/* ═══════════════════════ SSE через Nitro-прокси ═══════════════════════ */

/**
 * Поток обязан проходить сквозь фронтенд насквозь (Caddy → Nitro → Nest).
 *
 * Проверяем через `BASE_URL/api` — тот же путь, которым ходит браузер. Если
 * прокси начинает копить буфер или ломает заголовки, экран «печатает» пустоту,
 * а ответ появляется целиком в конце. Требуется поднятый фронтенд, поэтому
 * группа идёт только в режиме с браузером (при `E2E_USE_BROWSER=false` его нет).
 */
const proxyDescribe = USE_BROWSER ? test.describe : test.describe.skip;

proxyDescribe('SSE через Nitro-прокси (API)', () => {
  test.setTimeout(120_000);

  test('поток доходит до браузерного адреса с заголовками event-stream', async () => {
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const session = await createSession(token, { title: `${MARK} прокси` });
      const sessionId = session.data.id as number;
      created.push(sessionId);

      const content = 'Can we talk about the Present Perfect?';
      const viaProxy = await postMessage(`${BASE_URL}/api`, token, sessionId, { content });

      expect(viaProxy.status, `прокси вернул: ${viaProxy.raw.slice(0, 200)}`).toBe(200);
      expect(viaProxy.headers.get('content-type') ?? '').toMatch(/text\/event-stream/);

      const { outcome, streamedText } = expectStreamShape(viaProxy);

      // История та же, что видит прямой вызов: реплика одна, мусора нет.
      const detail = await getSessionDetail(token, sessionId);
      expectHistoryMatchesStream(detail, content, outcome, streamedText);
    } finally {
      await cleanupSessions(token, created);
    }
  });
});

/* ═══════════════════════ UI: раздел «Занятия» ═══════════════════════ */

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

uiDescribe('Раздел «Занятия» /chat (UI)', () => {
  test('рейл ведёт в занятия, список показывает занятие, экран /chat/:id рисует ленту и поле ввода', async ({
    connectedPage,
  }) => {
    // SSR-загрузка списка и переход в занятие — несколько последовательных запросов.
    test.setTimeout(120_000);

    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      // Занятие с уникальным заголовком создаём ДО загрузки страницы: список
      // приходит в SSR-разметке, поэтому перезагружать его не нужно.
      const uiTitle = `${MARK} занятие в рейле`;
      const session = await createSession(token, { title: uiTitle });
      expect(session.status).toBe(201);
      const sessionId = session.data.id as number;
      created.push(sessionId);

      await loginInBrowser(page);

      // Вход администратора приземляет на `/admin` — у админки свой лейаут без
      // рейла разделов. Рейл живёт в лейауте приложения, поэтому идём в него.
      await page.goto(`${BASE_URL}/`);
      await waitForHydration(page);

      // ── Пункт «Занятия» в рейле активен и ведёт в /chat ──
      const rail = page.getByRole('navigation', { name: 'Разделы приложения' });
      const chatLink = rail.getByRole('link', { name: 'Занятия', exact: true });
      await expect(chatLink, 'в рейле должен быть активный пункт «Занятия» (без «скоро»)')
        .toBeVisible({ timeout: 15_000 });
      await chatLink.click();
      await page.waitForURL(/\/chat$/, { timeout: 15_000 });
      await waitForHydration(page);

      await expect(page.getByRole('heading', { level: 1, name: 'Занятия' })).toHaveText(
        'Занятия',
        { timeout: 15_000 },
      );

      // ── Наше занятие в списке: заголовок и кнопка «Продолжить» ──
      const main = page.getByRole('main');
      const row = main.getByRole('listitem').filter({ hasText: uiTitle });
      await expect(row, 'созданное занятие должно быть в списке').toBeVisible({ timeout: 20_000 });
      // Пустое занятие — «0 сообщений», а не выдуманное число.
      await expect(row).toContainText('0 сообщений');

      // ── Переход в занятие: заголовок, пустая лента, поле ввода ──
      await row.getByRole('link').click();
      await page.waitForURL(new RegExp(`/chat/${sessionId}$`), { timeout: 15_000 });
      await waitForHydration(page);

      await expect(page.getByRole('heading', { level: 1, name: uiTitle })).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByRole('log', { name: 'Переписка с репетитором' })).toBeVisible();
      await expect(page.getByText('Начнём', { exact: true })).toBeVisible();

      // Композер на месте и пуст: отправлять в UI не будем — живой модели на
      // локальном стенде нет, а стриминг проверен API-тестами выше.
      const composer = page.getByLabel('Сообщение репетитору');
      await expect(composer).toBeVisible();
      await expect(composer).toHaveValue('');
    } finally {
      await cleanupSessions(token, created);
    }
  });
});

uiDescribe('Настройки профиля: подсказки тем (UI)', () => {
  test('клик в поле «Тема» открывает темы журнала по-русски, выбор заполняет поле, своя тема вводится', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    // Профиль и журнал ошибок подменяем: подсказки не должны зависеть от того,
    // что успел накопить стенд (см. `stubProfilePanelData`).
    await stubProfilePanelData(page);

    await loginInBrowser(page);
    await page.goto(`${BASE_URL}/chat`);
    await waitForHydration(page);

    // Панель профиля поверх занятия — та же, что на `/chat/:id`.
    await page.getByRole('button', { name: 'Настройки профиля' }).click();
    const panel = page.getByRole('dialog');
    await expect(panel).toBeVisible({ timeout: 15_000 });
    // Форма создаётся после `GET /api/profile` — ждём, пока догрузится.
    // `exact`: «Частые ошибки» встречается ещё и в описании панели.
    await expect(panel.getByText('Частые ошибки', { exact: true })).toBeVisible({
      timeout: 15_000,
    });

    // ── Пример подписан как необязательный: подсказка в самом поле ──
    await panel.getByRole('button', { name: 'Добавить' }).click();
    await expect(
      panel.getByPlaceholder(/Пример \(необязательно\)/),
      'поле «Пример» подписано как необязательное',
    ).toBeVisible({ timeout: 15_000 });

    const topicFields = panel.getByLabel(/^Тема ошибки/);
    const firstTopic = topicFields.first();
    await expect(firstTopic, 'новая строка ошибки: поле «Тема» на месте').toBeVisible({
      timeout: 15_000,
    });

    // ── Клик в поле «Тема» открывает темы журнала ──
    await firstTopic.click();
    const listbox = page.getByRole('listbox');
    await expect(listbox, 'по клику в поле «Тема» открывается список тем').toBeVisible({
      timeout: 15_000,
    });
    // Русские подписи `labelRu`, порядок «фокус → проблема → улучшается»,
    // без закрытых и ни разу не встречавшихся тем (см. стаб).
    await expect(
      listbox.getByRole('option'),
      'подписи — русские labelRu, порядок «фокус → проблема → улучшается»',
    ).toHaveText([...HINT_LABELS]);

    // ── Выбор пункта заполняет поле (и список закрывается) ──
    await listbox.getByRole('option', { name: 'Артикли', exact: true }).click();
    await expect(firstTopic, 'выбранная тема попадает в поле').toHaveValue('Артикли');
    await expect(listbox, 'после выбора список закрывается').toBeHidden({ timeout: 10_000 });

    // ── Вторая строка: уже выбранную тему повторно не предлагаем ──
    await panel.getByRole('button', { name: 'Добавить' }).click();
    const secondTopic = topicFields.nth(1);
    await expect(secondTopic, 'вторая строка: поле пустое').toHaveValue('');
    await secondTopic.click();
    await expect(listbox, 'вторая строка тоже открывает список').toBeVisible({ timeout: 15_000 });
    await expect(
      listbox.getByRole('option'),
      'тема из первой строки не предлагается повторно',
    ).toHaveText(['Времена глагола', 'Предлоги']);

    // ── Своя тема вводится руками: список — подсказка, а не замена ввода ──
    await secondTopic.fill('своя тема без журнала');
    await expect(secondTopic, 'поле остаётся обычным вводом').toHaveValue(
      'своя тема без журнала',
    );
    // Escape закрывает список (клавиатура работает: не нужно тащить мышь).
    await page.keyboard.press('Escape');
    await expect(listbox, 'Escape закрывает список тем').toBeHidden({ timeout: 10_000 });

    // ── Валидация: без темы — предупреждение, старой ошибки про пример нет ──
    // Третья строка пустая: заполняем только пример, тему не трогаем.
    await panel.getByRole('button', { name: 'Добавить' }).click();
    const exampleField = panel.getByLabel(/^Пример ошибки/).nth(2);
    await exampleField.fill('I go to the school');
    await expect(
      panel.getByText('впишите тему'),
      'пример без темы — подсказка «впишите тему», а не блокирующая ошибка',
    ).toBeVisible({ timeout: 10_000 });
    await expect(
      panel.getByText('У каждой ошибки нужны и тема, и пример'),
      'требования «нужны и тема, и пример» больше нет',
    ).toHaveCount(0);
    await expect(
      panel.getByRole('button', { name: 'Сохранить' }),
      'пока у строки есть пример без темы, сохранять нельзя',
    ).toBeDisabled();
    // Ответа «пример не нужен» от сервера нет: поле просто перестало быть
    // обязательным. Единственная причина отказа — пустая тема.

    // ── Тема без примера — валидная форма: пример необязателен ──
    await exampleField.fill('');
    await expect(panel.getByText('впишите тему')).toHaveCount(0);
    await expect(
      panel.getByRole('button', { name: 'Сохранить' }),
      'две темы без примеров — форма готова к сохранению',
    ).toBeEnabled({ timeout: 10_000 });

    // Сохранение не нажимаем: профиль владельца тест не трогает (а `PATCH`
    // в стабе и вовсе оборван). Закрываем панель отменой.
    await panel.getByRole('button', { name: 'Отмена' }).click();
    await expect(panel).toBeHidden({ timeout: 10_000 });
  });

  test('на 390 список подсказок не вылезает за экран и не перекрывает ввод', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await stubProfilePanelData(page);

    await loginInBrowser(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE_URL}/chat`);
    await waitForHydration(page);

    await page.getByRole('button', { name: 'Настройки профиля' }).click();
    const panel = page.getByRole('dialog');
    await expect(panel).toBeVisible({ timeout: 15_000 });
    await expect(panel.getByText('Частые ошибки', { exact: true })).toBeVisible({
      timeout: 15_000,
    });

    await panel.getByRole('button', { name: 'Добавить' }).click();
    const topicField = panel.getByLabel(/^Тема ошибки/).first();
    await expect(topicField).toBeVisible({ timeout: 15_000 });

    // Поле ввода темы целиком в пределах экрана: на телефоне строка ошибки
    // (тема + корзина + пример) не должна распирать панель.
    const topicBox = await topicField.boundingBox();
    expect(topicBox, 'поле «Тема» отрисовано').not.toBeNull();
    expect(topicBox!.width, 'поле «Тема» не схлопнулось').toBeGreaterThan(80);
    expect(topicBox!.x, 'поле «Тема» начинается в пределах экрана').toBeGreaterThanOrEqual(0);
    expect(
      topicBox!.x + topicBox!.width,
      'поле «Тема» не вылезает за правый край',
    ).toBeLessThanOrEqual(390 + 1);

    await topicField.click();
    const listbox = page.getByRole('listbox');
    await expect(listbox, 'на 390 список тем тоже открывается').toBeVisible({ timeout: 15_000 });
    await expect(listbox.getByRole('option')).toHaveText([...HINT_LABELS]);

    // Список не вылезает за экран: popper сдвигается/переворачивается, а не
    // уезжает вправо за край (там его нечем прокрутить).
    const listBox = await listbox.boundingBox();
    expect(listBox, 'список тем отрисован').not.toBeNull();
    expect(listBox!.width, 'список тем не схлопнулся').toBeGreaterThan(120);
    expect(listBox!.x, 'левая граница списка в пределах экрана').toBeGreaterThanOrEqual(0);
    expect(
      listBox!.x + listBox!.width,
      `правый край списка (${Math.round(listBox!.x + listBox!.width)}px) не за экраном`,
    ).toBeLessThanOrEqual(390 + 1);

    // Выбор работает и на телефоне: тема попадает в поле.
    await listbox.getByRole('option', { name: 'Предлоги', exact: true }).click();
    await expect(topicField).toHaveValue('Предлоги');
    await expect(listbox).toBeHidden({ timeout: 10_000 });

    await panel.getByRole('button', { name: 'Отмена' }).click();
    await expect(panel).toBeHidden({ timeout: 10_000 });
  });

  // Задача `tasks/todo/01_placeholders_contrast_and_esc.md`: при открытом списке
  // тем `Esc` закрывал сразу и список, и панель профиля. Причина — `Esc` панели
  // объявлен шорткатом **страницы** (`/chat/:id`, `defineShortcuts` с
  // `usingInput: true`), он слушает `window` и видел то же нажатие, что и поле.
  // Теперь `ProfileForm.onRowEscape` гасит первое нажатие, пока список открыт.
  //
  // ПОЧЕМУ на `/chat/:id`, а не на списке занятий (как кейсы выше): шорткат `Esc`
  // объявлен именно в занятии, на `/chat` панель закрывается только кнопкой —
  // проверять «два Esc» надо там, где ломалось. Занятие создаём через API и
  // убираем в `finally`: на стенде лежат настоящие занятия владельца.
  //
  // Фокус после первого `Esc` проверяем намеренно: критерий задачи — «фокус
  // остаётся в поле «Тема»», то есть человек продолжает вводить тему, а не
  // начинает путь к полю заново.
  test('первый Esc закрывает только список тем, второй — панель профиля', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);

    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      // Пустое занятие: для панели профиля и списка тем содержимое ленты не важно.
      const session = await createSession(token, { title: `${MARK} два Esc` });
      expect(session.status, 'POST /sessions для кейса с Esc').toBe(201);
      const sessionId = session.data.id as number;
      created.push(sessionId);

      // Подсказки тем берутся из журнала: подменяем профиль и прогресс, иначе на
      // пустом стенде список не откроется вовсе (`ProfileForm.onRowOpenChange`).
      await stubProfilePanelData(page);

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      await page.getByRole('button', { name: 'Настройки профиля' }).click();
      const panel = page.getByRole('dialog', { name: 'Настройки профиля' });
      await expect(panel, 'панель профиля открылась поверх занятия').toBeVisible({
        timeout: 20_000,
      });
      // Форма создаётся после `GET /api/profile` — ждём, пока догрузится.
      await expect(panel.getByText('Частые ошибки', { exact: true })).toBeVisible({
        timeout: 20_000,
      });

      await panel.getByRole('button', { name: 'Добавить' }).click();
      const topicField = panel.getByLabel(/^Тема ошибки/).first();
      await expect(topicField, 'поле «Тема» новой строки ошибки').toBeVisible({
        timeout: 20_000,
      });

      // ── Список тем открыт ──
      await topicField.click();
      const listbox = page.getByRole('listbox');
      await expect(listbox, 'клик по «Теме» открывает список тем').toBeVisible({
        timeout: 20_000,
      });

      // ── Первый Esc: закрыт только список ──
      await page.keyboard.press('Escape');
      await expect(listbox, 'первый Esc закрывает список тем').toBeHidden({
        timeout: 10_000,
      });
      await expect(panel, 'первый Esc не закрывает панель профиля').toBeVisible();
      await expect(topicField, 'фокус остаётся в поле «Тема»').toBeFocused();

      // ── Второй Esc: список уже закрыт — панель закрывается как раньше ──
      await page.keyboard.press('Escape');
      await expect(panel, 'второй Esc закрывает панель').toBeHidden({ timeout: 10_000 });
      await expect(
        page.getByRole('heading', { level: 1, name: `${MARK} два Esc` }),
        'панель закрылась, а занятие под ней на месте',
      ).toBeVisible({ timeout: 10_000 });
    } finally {
      await cleanupSessions(token, created);
    }
  });
});
