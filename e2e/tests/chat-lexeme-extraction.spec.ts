import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';

// Лексика из занятия (`tasks/todo/chat_lexeme_extraction.md`): кнопка «Лексика из
// занятия» на экране `/chat/:id` → предпросмотр слов и чанков → словарь.
//
// Стиль — смешанный, как в `chat-sessions-profile.spec.ts` и `settings.spec.ts`:
//   * API (axios) — `POST /api/sessions/:id/lexeme-candidates`: закрытость без JWT,
//     404 на несуществующее/удалённое занятие, пустое занятие (детерминированные
//     `200` + `emptyReason: 'no_messages'`) и деградация без модели (не 500);
//   * API (axios) — сохранение кандидата: ручное слово `201`, повтор `200` +
//     `existing: true`, источник `manual`, контекст-предложение из диалога, обе
//     карточки созданы (иначе предпросмотр был бы бесполезен);
//   * UI (браузер) — кнопка неактивна в занятии без реплик, включается с репликами,
//     диалог предпросмотра открывается, ошибка модели объясняется по-русски и
//     «Повторить» работает (интерфейс не залипает в `loading`), `Esc` закрывает.
//
// ПОЧЕМУ проверки выдерживают ЛЮБОЙ исход модели. На локальном стенде
// `OPENROUTER_API_KEY`/`LLM_PROXY_URL` пусты, поэтому ручка штатно отвечает
// `503 llm_unavailable` — это ожидаемое поведение, а не дефект (та же логика,
// что у чата в `chat-sessions-profile.spec.ts`). Живого ответа модели тесты не
// требуют: там, где нужен текст от LLM, проверяются инварианты, одинаковые для
// отказа (`503`/`429`/`502`) и для живого ответа (`200` со списком или пустым
// результатом). Кандидаты с осмысленными переводами на стенде без ключа не
// проверяются вовсе — это живая приёмка после деплоя (как в задаче и записано).
//
// Данные. Приложение однопользовательское, в dev-БД лежат настоящие занятия и
// слова владельца, поэтому:
//   * каждое занятие/слово теста помечено уникальным маркером (`RUN_ID`) и
//     удаляется в `finally` (по сохранённым id и поиском по маркеру — даже если
//     тест упал до сохранения id), а если тест убит таймаутом и `finally` не
//     дошёл — ещё раз в `afterAll` по тем же id и маркеру;
//   * абсолютные счётчики не проверяются — только дельты и наши собственные id;
//   * `settings` тест не трогает: очередь карточек проверяется по состояниям
//     карточек самого слова (`progress.wordTrState`/`trWordState`), а не по окну
//     «новых» (иначе пришлось бы поднимать `cards.newPerDay`, как в `dictionary`).
//
// axios идёт с `proxy: false`: в шелле агента заданы http(s)_proxy, и запрос к
// localhost через них получает 503 от прокси-гейтвея. SSE-реплику читаем через
// `fetch` (undici прокси не смотрит), как в `chat-sessions-profile.spec.ts`.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Уникальный хвост прогона: наши занятия и слова не пересекаются с реальными. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;

/** Маркер занятий этого прогона (виден в заголовке занятия). */
const MARK = `e2e-lex-${RUN_ID}`;

/**
 * Реплика для занятия: английские слова и чанки, которые модель могла бы взять.
 *
 * Текст важен и без модели: он сохраняется в историю (до вызова LLM), поэтому
 * занятие перестаёт быть пустым — кнопка извлечения становится активной, а
 * `emptyReason` больше не `no_messages`.
 */
const DIALOGUE_LINE = 'I look forward to hearing from you. Could you explain the difference between make and do?';

/**
 * Допустимые HTTP-исходы извлечения без живого ключа (и с ним).
 *
 * `200` — модель ответила (кандидаты или «ничего не нашлось»); `503` — модель
 * недоступна; `429` — дневной лимит токенов; `502` — ответ не разобрался.
 * `500` в списке нет намеренно: любая внутренняя ошибка — находка теста.
 */
const EXTRACTION_OK_OR_DEGRADED = [200, 429, 502, 503] as const;

/** Коды шлюза, которые ручка маппит в HTTP (`lexeme-extraction.service.ts`). */
const LLM_ERROR_CODES = [
  'llm_unavailable',
  'llm_model_unavailable',
  'llm_budget_exceeded',
  'llm_invalid_json',
  'llm_paid_model_forbidden',
] as const;

/**
 * Ответ `POST /api/lexemes` (ручное слово) в объёме, который нужен тесту.
 *
 * `progress.wordTrState`/`trWordState` — состояния двух карточек слова:
 * `null` означает «карточки нет», поэтому пара не-`null` и есть проверка
 * «слово сразу попало в очередь повторения» без чтения `settings`.
 */
interface Lexeme {
  id: number;
  text: string;
  translation: string | null;
  context: string;
  source: 'book' | 'manual';
  sourceBookId: number | null;
  status: 'new' | 'learning' | 'mature';
  progress: { status: string; wordTrState: string | null; trWordState: string | null };
  /** `true` — `POST /api/lexemes` вернул уже существующую запись (HTTP 200). */
  existing?: boolean;
}

/** Ответ `GET /api/lexemes`. */
interface LexemeList {
  items: Lexeme[];
  total: number;
  counts: { total: number; new: number; learning: number; mature: number };
}

/** Кандидат предпросмотра (`POST /api/sessions/:id/lexeme-candidates`). */
interface LexemeCandidate {
  text: string;
  translation: string;
  context: string;
  exists: boolean;
  deleted: boolean;
}

/** Ответ `POST /api/sessions/:id/lexeme-candidates`. */
interface LexemeCandidatesResult {
  candidates: LexemeCandidate[];
  emptyReason: 'no_messages' | 'nothing_found' | null;
}

/* ───────────────────────── общие помощники ───────────────────────── */

async function getAdminToken(): Promise<string> {
  const res = await axios.post('/auth/login', { login: ADMIN_LOGIN, password: ADMIN_PASSWORD }, API);
  expect(res.status, 'POST /api/auth/login должен отдавать токен').toBe(200);
  return res.data.access_token as string;
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

/* ── занятия ── */

async function createSession(token: string, body: Record<string, unknown> = {}) {
  return axios.post('/sessions', body, { ...API, headers: authHeaders(token) });
}

async function deleteSession(token: string, id: number) {
  return axios.delete(`/sessions/${id}`, { ...API, headers: authHeaders(token) });
}

/** Кандидаты в словарь из занятия. */
async function extractCandidates(token: string, id: number) {
  return axios.post(`/sessions/${id}/lexeme-candidates`, {}, { ...API, headers: authHeaders(token) });
}

/**
 * Убрать занятия теста: только мягкое удаление и только по нашим id.
 *
 * Повторный `DELETE` вернёт 404 — ошибки уборки глушим намеренно: она не должна
 * маскировать настоящую причину падения теста.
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

/**
 * Отправить реплику ученика и прочитать SSE-поток до конца.
 *
 * Ответ модели нам не нужен (на стенде без ключа поток штатно заканчивается
 * `error { code: 'llm_unavailable' }`), нужен только факт «реплика сохранена»:
 * сервер пишет её ДО обращения к модели, поэтому после `200` занятие не пустое.
 * Тело читаем целиком, чтобы не оборвать поток на сервере.
 */
async function postUserMessage(token: string, sessionId: number, content: string) {
  const res = await fetch(`${API_URL}/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ content }),
    signal: AbortSignal.timeout(120_000),
  });
  const raw = await res.text();
  return { status: res.status, raw };
}

/* ── словарь ── */

async function listLexemes(token: string, qs = ''): Promise<LexemeList> {
  const res = await axios.get(`/lexemes${qs ? `?${qs}` : ''}`, {
    ...API,
    headers: authHeaders(token),
  });
  expect(res.status, `GET /lexemes?${qs}`).toBe(200);
  return res.data as LexemeList;
}

/** Заголовочные счётчики словаря (по всему словарю, без фильтров). */
async function counts(token: string) {
  return (await listLexemes(token, 'limit=1')).counts;
}

/** Ручное добавление слова: `201` — новое, `200` — уже было (`existing: true`). */
async function postLexeme(token: string, body: Record<string, unknown>) {
  return axios.post('/lexemes', body, { ...API, headers: authHeaders(token) });
}

async function removeLexeme(token: string, id: number) {
  return axios.delete(`/lexemes/${id}`, { ...API, headers: authHeaders(token) });
}

/**
 * Убрать слова теста по уникальному маркеру.
 *
 * Поиском, а не только по сохранённому id: если тест упадёт между `POST` и
 * проверкой, id мог не сохраниться, а мусор в словаре владельца остался бы
 * навсегда. Вместе со словом удаляются и его карточки (`DELETE /lexemes/:id`).
 */
async function cleanupMarked(token: string, marker: string): Promise<void> {
  const found = await listLexemes(token, `query=${encodeURIComponent(marker)}&limit=200`);
  for (const item of found.items) {
    try {
      await removeLexeme(token, item.id);
    } catch {
      // Не удалилось — не повод падать в уборке.
    }
  }
}

/* ───────────────────── страховка уборки на весь прогон ───────────────────── */
//
// Зачем: `finally` в тесте **не выполняется**, если тест убит таймаутом (Playwright
// прерывает тело теста), — а занятия и слова к этому моменту уже созданы. Такие
// «сироты» мы увидели на стенде после падения UI-кейса: два занятия остались в БД
// владельца. Хуки teardown после таймаута выполняются, поэтому id занятий и маркер
// слов копим здесь и чистим ещё раз в `afterAll` — оба вызова идемпотентны
// (повторное удаление — 404, и это глушится).

/** Id занятий, созданных любым тестом файла (включая те, что не дошли до `finally`). */
const TEST_SESSION_IDS: number[] = [];

/** Запомнить занятие для уборки после прогона и вернуть id как есть. */
function trackSession(id: number): number {
  TEST_SESSION_IDS.push(id);
  return id;
}

test.afterAll(async () => {
  try {
    const token = await getAdminToken();
    await cleanupSessions(token, TEST_SESSION_IDS);
    // Все слова теста несут `RUN_ID` в тексте/переводе/контексте — один поиск
    // по маркеру убирает всё, даже если `finally` не успел.
    await cleanupMarked(token, RUN_ID);
  } catch (error) {
    // Уборка не должна «красить» прогон: причина падения уже в отчёте.
    console.warn(`Уборка после прогона не удалась: ${String(error).slice(0, 200)}`);
  }
});

/* ───────────────────────── UI-помощники ───────────────────────── */

/**
 * Ждём гидрации Vue: иначе клик уйдёт до навешивания обработчиков (dev-рендер
 * медленный).
 *
 * Признак — `#__nuxt.__vue_app__` (два подчёркивания с каждой стороны: свойство
 * ставит сам Vue при mount, см. `reading-library.spec.ts`). Ожидание ограничено
 * 15 с, а не таймаутом теста: если гидрация не случилась, тест падает здесь с
 * понятным сообщением, а не «висит» три минуты и умирает на закрытии браузера.
 */
async function waitForHydration(page: Page) {
  const hydrated = await page
    .waitForFunction(
      () => Boolean((document.querySelector('#__nuxt') as any)?.__vue_app__),
      undefined,
      { timeout: 15_000 },
    )
    .then(() => true)
    .catch(() => false);

  if (hydrated) return;

  // Запасной признак готовности: гидрация могла пройти, но dev-сервер дописал
  // чанки позже — тогда достаточно дождаться тишины в сети. Не падаем сразу:
  // дальше локаторы сами скажут, живая ли форма.
  await page.waitForLoadState('networkidle').catch(() => {});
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

/**
 * Диалог страницы — по доступному имени (заголовку), а не по одной роли.
 *
 * `getByRole('dialog')` без имени в dev-режиме ловит ещё и панель онбординга
 * Nuxt DevTools (`role="dialog"`), поэтому имя обязательно. Заголовок диалога
 * один и тот же у `UDrawer` (телефон) и `UModal` (десктоп) — тест не зависит от
 * ширины окна браузера.
 */
function pageDialog(page: Page, name: string) {
  return page.getByRole('dialog', { name });
}

/** Кнопка «Лексика из занятия» в шапке занятия (имя задаёт `aria-label`). */
function extractionButton(page: Page) {
  return page.getByRole('button', { name: 'Лексика из занятия' });
}

/**
 * Ждём ответ извлечения у конкретного занятия.
 *
 * Регистрируется ДО клика: иначе быстрый ответ можно пропустить, и тест начнёт
 * ждать терминального состояния, которого ещё нет.
 */
function waitForExtraction(page: Page, sessionId: number) {
  return page.waitForResponse(
    (response) =>
      response.url().includes(`/sessions/${sessionId}/lexeme-candidates`) &&
      response.request().method() === 'POST',
    { timeout: 120_000 },
  );
}

/* ═══════════════════════ закрытость и границы (API) ═══════════════════════ */

test.describe('Лексика из занятия: закрытость и границы (API)', () => {
  test('без JWT ручка закрыта и не раскрывает кандидатов', async () => {
    // Извлечение читает личный диалог и тратит дневной лимит токенов — только JWT.
    const anonymous = await axios.post('/sessions/1/lexeme-candidates', {}, API);
    expect(anonymous.status, 'без токена — 401').toBe(401);
    expect(anonymous.data).not.toHaveProperty('candidates');
    expect(anonymous.data).not.toHaveProperty('emptyReason');

    // Мусорный токен — тоже 401 (не 500): подпись проверяется до обращения к БД.
    const junk = await axios.post('/sessions/1/lexeme-candidates', {}, {
      ...API,
      headers: { Authorization: 'Bearer not-a-jwt' },
    });
    expect(junk.status).toBe(401);
  });

  test('пустое занятие — 200 с причиной no_messages и без записей в словаре', async () => {
    // Самый дешёвый и полностью детерминированный кейс: реплик нет — модель
    // звать не нужно. Это проверяет и контракт ответа, и то, что предпросмотр
    // ничего не создаёт.
    const token = await getAdminToken();
    const created: number[] = [];
    const before = await counts(token);

    try {
      const session = await createSession(token, { title: `${MARK} пустое` });
      expect(session.status, 'POST /api/sessions').toBe(201);
      const sessionId = session.data.id as number;
      created.push(trackSession(sessionId));

      const res = await extractCandidates(token, sessionId);
      expect(res.status, `POST /api/sessions/${sessionId}/lexeme-candidates`).toBe(200);

      const payload = res.data as LexemeCandidatesResult;
      expect(payload.candidates, 'пустое занятие — пустой список, а не ошибка').toEqual([]);
      expect(payload.emptyReason, 'причина пустого списка объясняется клиенту').toBe('no_messages');

      // Предпросмотр ничего не пишет в словарь: только журнал `llm_calls` (его
      // здесь даже нет — модель не звали).
      const after = await counts(token);
      expect(after.total, 'извлечение не создаёт слов').toBe(before.total);
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('несуществующее, удалённое и нечисловое занятие — 404/400, а не 500', async () => {
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      // Несуществующий id: `findOne` ничего не нашёл.
      const missing = await extractCandidates(token, 999_999_999);
      expect(missing.status, 'несуществующее занятие — 404').toBe(404);
      expect(missing.data).not.toHaveProperty('candidates');

      // Мягко удалённое занятие для извлечения не существует: 404, а не пустой
      // список и не подстановка чужой истории.
      const session = await createSession(token, { title: `${MARK} удалённое` });
      expect(session.status).toBe(201);
      const sessionId = session.data.id as number;
      created.push(trackSession(sessionId));

      expect((await deleteSession(token, sessionId)).status, 'DELETE /api/sessions/:id').toBe(200);
      const removed = await extractCandidates(token, sessionId);
      expect(removed.status, 'удалённое занятие — 404').toBe(404);

      // Нечисловой id отсекает `ParseIntPipe` — 400 валидации, а не падение.
      const bogus = await axios.post('/sessions/not-a-number/lexeme-candidates', {}, {
        ...API,
        headers: authHeaders(token),
      });
      expect(bogus.status, 'нечисловой id — 400').toBe(400);
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('занятие с репликой: 503/429/502 или 200 с пустым списком, но не 500', async () => {
    // На стенде без ключа LLM ручка штатно отвечает `503 llm_unavailable`
    // (как чат). Живой ключ даёт `200` — инварианты ниже одинаковы для обоих
    // исходов: не 500, понятное сообщение без кодов провайдера, словарь не
    // меняется (предпросмотр ничего не создаёт).
    test.setTimeout(180_000);

    const token = await getAdminToken();
    const created: number[] = [];
    const before = await counts(token);

    try {
      const session = await createSession(token, { title: `${MARK} с репликой` });
      expect(session.status).toBe(201);
      const sessionId = session.data.id as number;
      created.push(trackSession(sessionId));

      const reply = await postUserMessage(token, sessionId, DIALOGUE_LINE);
      expect(reply.status, `реплика ученика: ${reply.raw.slice(0, 200)}`).toBe(200);

      const res = await extractCandidates(token, sessionId);
      expect(
        EXTRACTION_OK_OR_DEGRADED as readonly number[],
        `извлечение вернуло ${res.status}: ${JSON.stringify(res.data).slice(0, 300)}`,
      ).toContain(res.status);

      if (res.status === 200) {
        const payload = res.data as LexemeCandidatesResult;
        expect(Array.isArray(payload.candidates), 'candidates — всегда массив').toBe(true);
        // Кандидатов не больше 10 (предел задачи), и у каждого — непустые поля.
        expect(payload.candidates.length).toBeLessThanOrEqual(10);

        for (const candidate of payload.candidates) {
          expect(candidate.text.trim().length, 'text не пустой').toBeGreaterThan(0);
          expect(candidate.text.length, 'text ≤ 120 символов').toBeLessThanOrEqual(120);
          expect(
            candidate.text.split(/\s+/).filter(Boolean).length,
            'слово или чанк 2–4 слова',
          ).toBeLessThanOrEqual(4);
          expect(candidate.translation.trim().length, 'перевод не пустой').toBeGreaterThan(0);
          expect(candidate.translation.length, 'перевод ≤ 400').toBeLessThanOrEqual(400);
          // Контекст — реальное предложение диалога, а не пример «из головы» модели.
          expect(candidate.context.length, 'контекст ≤ 400').toBeLessThanOrEqual(400);
          // `exists`/`deleted` — булевы флаги с сервера, клиент их не угадывает.
          expect(typeof candidate.exists).toBe('boolean');
          expect(typeof candidate.deleted).toBe('boolean');
        }

        if (payload.candidates.length === 0) {
          expect(['nothing_found', 'no_messages']).toContain(payload.emptyReason);
        }
      } else {
        // Ошибка шлюза: код из известного набора и русский текст для человека —
        // без кодов провайдера и стектрейсов (`DESIGN.md` §5).
        expect(LLM_ERROR_CODES as readonly string[]).toContain(res.data?.code);
        expect(String(res.data?.message ?? '').trim().length, 'сообщение для человека').toBeGreaterThan(0);
        expect(res.data).not.toHaveProperty('candidates');
      }

      // Ни один исход не пишет в словарь: слова появляются только после
      // явного согласия владельца в предпросмотре.
      const after = await counts(token);
      expect(after.total, 'извлечение не создаёт слов в словаре').toBe(before.total);
    } finally {
      await cleanupSessions(token, created);
    }
  });
});

/* ═══════════════════════ сохранение кандидата в словарь (API) ═══════════════════════ */

test.describe('Словарь: кандидат из занятия сохраняется ручным словом (API)', () => {
  test('201 при добавлении, 200 + existing при повторе, источник manual, две карточки', async () => {
    // Так диалог и сохраняет: по одному `POST /api/lexemes` на выбранную строку.
    // Проверяем контракт, на который опирается предпросмотр, и идемпотентность
    // повторного нажатия (дедупликация сервера, а не клиента).
    const token = await getAdminToken();
    const marker = `${RUN_ID}-api`;

    // Кандидат с маркером в тексте: так его не спутать с настоящим словарём
    // владельца, а поиск по маркеру найдёт ровно наше слово.
    const text = `look forward to ${marker}`;
    const translation = `ждать с нетерпением (${marker})`;
    const context = `I look forward to hearing from you (${marker}).`;
    const before = await counts(token);

    try {
      const added = await postLexeme(token, { text, translation, context });
      expect(added.status, 'новое ручное слово — 201').toBe(201);
      expect(added.data.existing, 'первая отправка — не повтор').toBe(false);

      const word = added.data as Lexeme;
      expect(word.text).toBe(text);
      expect(word.translation).toBe(translation);
      expect(word.context, 'контекст — предложение из занятия, а не пустая строка').toBe(context);
      expect(word.source, 'слово из занятия — «Вручную»').toBe('manual');
      expect(word.sourceBookId).toBeNull();
      expect(word.status).toBe('new');

      // Карточки создаются сразу: без них слово не попало бы в очередь
      // повторения, и сохранение из предпросмотра было бы бесполезным.
      expect(word.progress.wordTrState, 'карточка «слово → перевод»').toBeTruthy();
      expect(word.progress.trWordState, 'карточка «перевод → слово»').toBeTruthy();

      // Одно слово в словаре и оно находится поиском по маркеру.
      const listed = await listLexemes(token, `query=${encodeURIComponent(marker)}&limit=50`);
      expect(listed.items.filter((item) => item.text === text).length, 'ровно одна запись').toBe(1);
      expect((await counts(token)).total, 'счётчик вырос на один').toBe(before.total + 1);

      // Повторное нажатие «Добавить выбранные» дублей не создаёт: 200 + `existing`,
      // та же строка, перевод остаётся прежним (правка — только через `PATCH`).
      const repeat = await postLexeme(token, {
        text,
        translation: `${translation} — повтор`,
        context,
      });
      expect(repeat.status, 'повтор — 200, а не 201').toBe(200);
      expect(repeat.data.existing, 'повтор помечен existing').toBe(true);
      expect(repeat.data.id, 'вернулась та же строка').toBe(word.id);
      expect(repeat.data.translation, 'повтор не перезаписывает перевод').toBe(translation);
      expect((await counts(token)).total, 'повтор не создал дубль').toBe(before.total + 1);
    } finally {
      await cleanupMarked(token, marker);
    }

    // Уборка состоялась: слово ушло из словаря (мягко удалено).
    const remaining = await listLexemes(token, `query=${encodeURIComponent(marker)}&limit=50`);
    expect(remaining.items.filter((item) => item.text === text).length, 'тест убрал за собой').toBe(0);
  });
});

/* ═══════════════════════ UI: кнопка и диалог предпросмотра ═══════════════════════ */

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

uiDescribe('Лексика из занятия: кнопка, диалог и «Повторить» (UI)', () => {
  test('кнопка включается с репликами, диалог объясняет ошибку и не залипает в loading', async ({
    connectedPage,
  }) => {
    // Несколько SSR-переходов, стрим реплики и запрос к модели — запас по времени.
    test.setTimeout(180_000);

    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      // Два занятия: пустое (кнопка выключена) и с репликой (кнопка живая).
      const emptySession = await createSession(token, { title: `${MARK} пустое UI` });
      expect(emptySession.status).toBe(201);
      const emptyId = emptySession.data.id as number;
      created.push(trackSession(emptyId));

      const liveSession = await createSession(token, { title: `${MARK} с репликой UI` });
      expect(liveSession.status).toBe(201);
      const liveId = liveSession.data.id as number;
      created.push(trackSession(liveId));

      // Реплику сохраняем через API: экран её покажет, а кнопка извлечения
      // станет активной. Ответа модели ждать не нужно (он может быть refuse'ом).
      const reply = await postUserMessage(token, liveId, DIALOGUE_LINE);
      expect(reply.status, `реплика ученика: ${reply.raw.slice(0, 200)}`).toBe(200);

      await loginInBrowser(page);

      // ── Пустое занятие: извлекать нечего, кнопка выключена ──
      await page.goto(`${BASE_URL}/chat/${emptyId}`);
      await waitForHydration(page);

      const button = extractionButton(page);
      await expect(button, 'кнопка «Лексика из занятия» есть на экране занятия').toBeVisible({
        timeout: 20_000,
      });
      await expect(
        button,
        'без реплик кнопка неактивна: запрос к модели тратил бы лимит впустую',
      ).toBeDisabled();

      // ── Занятие с репликой: кнопка активна, диалог открывается ──
      await page.goto(`${BASE_URL}/chat/${liveId}`);
      await waitForHydration(page);
      // Заголовок занятия — не наш `title` из `POST /api/sessions`, а первая фраза
      // диалога: бэкенд переименовывает занятие по первой реплике
      // (`titleFromMessage` в `chat.service.ts`). Поэтому «то самое занятие»
      // опознаём по реплике в ленте, а не по названию.
      await expect(
        page
          .getByRole('log', { name: 'Переписка с репетитором' })
          .getByText(/I look forward to hearing from you/),
        'занятие открылось: в ленте наша реплика',
      ).toBeVisible({ timeout: 20_000 });
      await expect(button, 'с репликой кнопка активна').toBeEnabled({ timeout: 20_000 });

      // Ответ ждём по URL: так тест одинаково проходит и с живым ключом (200),
      // и на стенде без него (503) — и нигде не ждёт «вечный» скелет.
      const firstResponse = waitForExtraction(page, liveId);
      await button.click();

      const dialog = pageDialog(page, 'Лексика из занятия');
      await expect(dialog, 'диалог предпросмотра открывается поверх занятия').toBeVisible({
        timeout: 15_000,
      });

      const first = await firstResponse;
      const status = first.status();
      expect(
        EXTRACTION_OK_OR_DEGRADED as readonly number[],
        `извлечение из UI вернуло ${status}`,
      ).toContain(status);

      // «Не залипло в loading»: скелетон запроса уходит при любом исходе.
      await expect(dialog.getByText('Смотрим занятие…')).toBeHidden({ timeout: 20_000 });

      const alertBox = dialog.getByRole('alert');
      const retry = dialog.getByRole('button', { name: 'Повторить' });

      if (status === 200) {
        // Живой ключ: список кандидатов либо честное пустое состояние, но не ошибка.
        await expect(alertBox, 'при 200 ошибки быть не должно').toHaveCount(0);
        await expect(
          dialog.getByRole('list').or(dialog.getByText(/Ничего нового не нашлось|В занятии пока нет реплик/)).first(),
          'либо список кандидатов, либо объяснение пустого результата',
        ).toBeVisible({ timeout: 20_000 });
      } else {
        // Стенд без ключа: понятный русский текст и кнопка «Повторить».
        await expect(alertBox, 'ошибка модели показывается в диалоге').toBeVisible({
          timeout: 20_000,
        });
        await expect(alertBox).toContainText('Слова не получились');
        // Код шлюза — не для экрана: пользователю нужен текст, а не `llm_unavailable`.
        await expect(alertBox).not.toContainText('llm_unavailable');
        await expect(retry, 'после ошибки можно повторить').toBeEnabled({ timeout: 15_000 });

        // ── «Повторить»: запрос уходит снова и снова возвращает терминальное
        // состояние; интерфейс не залипает в `loading`. ──
        const secondResponse = waitForExtraction(page, liveId);
        await retry.click();

        const second = await secondResponse;
        expect(
          EXTRACTION_OK_OR_DEGRADED as readonly number[],
          `повтор извлечения вернул ${second.status()}`,
        ).toContain(second.status());

        await expect(dialog.getByText('Смотрим занятие…'), 'скелетон снят после повтора').toBeHidden({
          timeout: 20_000,
        });
        await expect(
          dialog.getByRole('alert').or(dialog.getByRole('list')).first(),
          'интерфейс снова в понятном состоянии, а не в вечной загрузке',
        ).toBeVisible({ timeout: 20_000 });
      }

      // ── Из диалога можно выйти: `Esc` закрывает его (reka-ui), занятие на месте ──
      await page.keyboard.press('Escape');
      await expect(dialog, 'Esc закрывает предпросмотр').toBeHidden({ timeout: 15_000 });
      await expect(button, 'кнопка извлечения снова доступна').toBeEnabled({ timeout: 15_000 });
    } finally {
      await cleanupSessions(token, created);
    }
  });
});
