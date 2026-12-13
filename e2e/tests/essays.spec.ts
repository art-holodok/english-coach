import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';
import {
  FAKE_LLM_SETUP_HINT,
  FAKE_MARKERS,
  startFakeLlm,
  type FakeLlm,
} from './helpers/fake-llm';

// Сочинения (`tasks/todo/05_essays_full_cycle.md`): тема от репетитора → текст →
// отправка на разбор → разбор в профиле → слова из сочинения в словарь.
//
// Стиль — смешанный, как в `cards-srs.spec.ts` и `chat-lexeme-extraction.spec.ts`:
//   * API (axios) — `POST /api/essays/topic`, CRUD черновика (`POST`, `PATCH`,
//     `GET`, `DELETE`), `POST /api/essays/:id/submit` (400 на короткий текст,
//     идемпотентность, 409 на уже разобранное, `force`), `lexeme-candidates`
//     (пустое сочинение → `emptyReason`, кандидат с **реальным** предложением
//     из текста и сохранение в `POST /api/lexemes`), закрытость без JWT;
//   * UI (браузер) — `/essays` показывает созданное сочинение, редактор считает
//     слова, «Отправить на разбор» уводит экран в статус «На разборе», блок
//     разбора показывает ошибки «Было → Надо» и отзыв, «Слова из сочинения»
//     открывает диалог предпросмотра, `Esc` его закрывает.
//
// ПОЧЕМУ МОКИ В UI. За разбором и лексикой стоит живая модель: детерминированного
// ответа от бесплатного провайдера не дождаться, а на стенде без ключа ручки
// отвечают `503`. Поэтому в браузерной части `POST …/submit`, `GET …/:id` и
// `POST …/lexeme-candidates` подменяются через `page.route` — так проверяется
// именно фронтенд (счётчик, статус, блок разбора, диалог), независимо от модели
// и от БД. Контракт самих ручек проверяет API-часть ниже.
//
// ГРАБЛЯ: `page.route` видит **только клиентские** запросы страницы. `useAsyncData`
// на `/essays` при `page.goto` выполняется на сервере Nuxt, и стаб туда не
// попадает; поэтому список открывается обычным `goto` (там данные настоящие —
// сочинение создано через API), а внутрь сочинения тест входит **кликом по
// строке** — тогда `useAsyncData('essay:<id>')` отрабатывает в браузере и
// попадает в стаб. Это и есть путь владельца: список → сочинение.
//
// МОДЕЛЬНЫЕ СЦЕНАРИИ. Тема и разбор с живой моделью проверяются только на стенде,
// направленном на фейковый провайдер (`helpers/fake-llm.ts`, он уже отвечает на
// `essay-topic` / `extraction` / `essay-distill`). Если стенд не направлен туда,
// тесты честно пропускаются с `FAKE_LLM_SETUP_HINT`, а не падают «на пустом
// месте»: без ключа эти ручки штатно деградируют (это тоже проверяется).
//
// Данные. Приложение однопользовательское, в dev-БД лежат настоящие сочинения
// владельца, поэтому каждый тест создаёт СВОИ сочинения с уникальным маркером
// (`RUN_ID`) и удаляет их в `finally` + `afterAll` (если тест убит таймаутом).
// Абсолютные счётчики списка не проверяются — только наши id и дельты.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
// В шелле агента заданы http(s)_proxy — для localhost прокси отключаем явно.
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Уникальный хвост прогона: наши сочинения и слова не пересекаются с реальными. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;

/** Маркер темы: по нему строка списка опознаётся среди сочинений владельца. */
const TOPIC_MARK = `E2E Essay ${RUN_ID}`;

/**
 * Слово-маркер для лексики: фейковый провайдер вытаскивает первый `zzq-…` из
 * промпта и возвращает его кандидатом, поэтому слово обязано быть **уникальным**
 * в прогоне (иначе повторный запуск наткнётся на слово прошлого) и стоять
 * внутри предложения текста. Префикс — тот же, что у фейка (`lexemePrefix`).
 */
const LEXEME_WORD = `${FAKE_MARKERS.lexemePrefix}lighthouse-${RUN_ID}`;

/** Предложение, где встречается слово-маркер: контекст кандидата берётся отсюда. */
const LEXEME_SENTENCE = `We take long walks along the shore, and I always look forward to seeing the old ${LEXEME_WORD} on the hill.`;

/**
 * Сочинение теста: 60+ слов (порог отправки — 30), два маркера лексики
 * (слово `LEXEME_WORD` и чанк `look forward to`) и обычные английские фразы.
 */
const ESSAY_TEXT = [
  'Every summer my family goes to a small seaside town where my grandmother lives.',
  LEXEME_SENTENCE,
  'The air there smells of salt and pine trees, and the streets are quiet in the evening.',
  'When I grow up I want to come back to that town and maybe work there for a whole year.',
].join(' ');

/** Черновик для UI: обычный текст без маркеров, больше 30 слов. */
const DRAFT_TEXT = [
  'Last weekend I visited a new cafe near my house with two friends from university.',
  'We ordered coffee and a piece of cake, and we talked about our plans for the summer.',
  'The place was quiet and the music was soft, so we stayed there for almost three hours.',
].join(' ');

/** Допустимые исходы ручек модели без живого ключа (и с ним). */
const LLM_OK_OR_DEGRADED = [200, 429, 502, 503] as const;

/** Коды шлюза к модели, которые ручки маппят в HTTP. */
const LLM_ERROR_CODES = [
  'llm_unavailable',
  'llm_model_unavailable',
  'llm_budget_exceeded',
  'llm_invalid_json',
  'llm_paid_model_forbidden',
] as const;

/* ───────────────────────── типы ответов API ───────────────────────── */

/** Сочинение в списке (`GET /api/essays`). */
interface EssaySummary {
  id: number;
  topic: string;
  topicSource: 'llm' | 'manual';
  status: 'draft' | 'submitted' | 'reviewed' | 'failed';
  wordCount: number;
  errorCount: number;
  createdAt: string;
  updatedAt: string;
}

/** Ошибка разбора: тема с подписью и «как было → как надо». */
interface EssayErrorItem {
  id: number;
  topic: string;
  topicLabelRu: string;
  excerpt: string;
  correction: string;
  confidence: number;
  createdAt: string;
}

/** Ответ `GET /api/essays/:id` — сочинение целиком и его разбор. */
interface EssayDetail extends EssaySummary {
  text: string;
  hint: string | null;
  targetWords: number | null;
  feedback: string | null;
  errors: EssayErrorItem[];
  failure: { code: string; message: string } | null;
  canRetry: boolean;
}

/** Ответ `GET /api/essays` — список с листанием. */
interface EssayList {
  items: EssaySummary[];
  total: number;
  limit: number;
  offset: number;
}

/** Кандидат предпросмотра лексики. */
interface LexemeCandidate {
  text: string;
  translation: string;
  context: string;
  exists: boolean;
  deleted: boolean;
}

/** Ответ `POST /api/essays/:id/lexeme-candidates`. */
interface LexemeCandidatesResult {
  candidates: LexemeCandidate[];
  emptyReason: 'no_messages' | 'nothing_found' | null;
}

/** Слово из словаря (`POST /api/lexemes`) в объёме, нужном тесту. */
interface SavedLexeme {
  id: number;
  text: string;
  translation: string | null;
  context: string;
  source: 'book' | 'manual';
  existing?: boolean;
  progress: { status: string; wordTrState: string | null; trWordState: string | null };
}

/* ───────────────────────── общее состояние прогона ───────────────────────── */

let token: string;
let fake: FakeLlm;
/** Backend направлен на наш фейковый провайдер (см. `FAKE_LLM_SETUP_HINT`). */
let wired = false;
/** Ответ пробы `POST /api/essays/topic` — она же проверка темы в тесте ниже. */
let topicProbe: { status: number; data: any } = { status: 0, data: null };

/** Сочинения и слова теста: убираются в `afterAll`, даже если тест упал. */
const createdEssays: number[] = [];
const createdLexemes: number[] = [];

/** Запомнить id сочинения для уборки (возвращает его же — удобно в `const id = track(…)`). */
function track(id: unknown): number {
  const value = Number(id);
  if (Number.isInteger(value) && value > 0 && !createdEssays.includes(value)) {
    createdEssays.push(value);
  }
  return value;
}

/** Запомнить id слова для уборки. */
function trackLexeme(id: unknown): void {
  const value = Number(id);
  if (Number.isInteger(value) && value > 0 && !createdLexemes.includes(value)) {
    createdLexemes.push(value);
  }
}

/* ───────────────────────── помощники API ───────────────────────── */

async function getAdminToken(): Promise<string> {
  const res = await axios.post('/auth/login', { login: ADMIN_LOGIN, password: ADMIN_PASSWORD }, API);
  expect(res.status, 'POST /api/auth/login должен отдавать токен').toBe(200);
  return res.data.access_token as string;
}

function authHeaders(value: string) {
  return { Authorization: `Bearer ${value}` };
}

/** Тема от репетитора: единственная ручка модели, которая ничего не пишет. */
function postTopic(value: string) {
  return axios.post('/essays/topic', {}, { ...API, headers: authHeaders(value), timeout: 90_000 });
}

function createEssay(value: string, body: Record<string, unknown>) {
  return axios.post('/essays', body, { ...API, headers: authHeaders(value) });
}

function listEssays(value: string, qs = '') {
  return axios.get(`/essays${qs}`, { ...API, headers: authHeaders(value) });
}

function getEssay(value: string, id: number) {
  return axios.get(`/essays/${id}`, { ...API, headers: authHeaders(value) });
}

function patchEssay(value: string, id: number, body: Record<string, unknown>) {
  return axios.patch(`/essays/${id}`, body, { ...API, headers: authHeaders(value) });
}

function deleteEssay(value: string, id: number) {
  return axios.delete(`/essays/${id}`, { ...API, headers: authHeaders(value) });
}

function submitEssay(value: string, id: number, body: Record<string, unknown> = {}) {
  return axios.post(`/essays/${id}/submit`, body, { ...API, headers: authHeaders(value) });
}

function essayCandidates(value: string, id: number) {
  return axios.post(`/essays/${id}/lexeme-candidates`, {}, { ...API, headers: authHeaders(value) });
}

function createLexeme(value: string, body: Record<string, unknown>) {
  return axios.post('/lexemes', body, { ...API, headers: authHeaders(value) });
}

function deleteLexeme(value: string, id: number) {
  return axios.delete(`/lexemes/${id}`, { ...API, headers: authHeaders(value) });
}

/** Число слов — так же, как его считает сервер (`countWords` в `distill.prompt.ts`). */
function countWords(text: string): number {
  return String(text ?? '').trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Убрать сочинения и слова теста. Ошибки уборки глушим намеренно: она не должна
 * маскировать настоящую причину падения.
 */
async function cleanup(): Promise<void> {
  if (!token) return;
  for (const id of [...createdLexemes]) {
    try {
      await deleteLexeme(token, id);
    } catch {
      // Уже удалено/не создалось — убирать нечего.
    }
  }
  createdLexemes.length = 0;
  for (const id of [...createdEssays]) {
    try {
      await deleteEssay(token, id);
    } catch {
      // Уже удалено/не создалось.
    }
  }
  createdEssays.length = 0;
}

test.beforeAll(async () => {
  fake = await startFakeLlm();
  token = await getAdminToken();

  // Проба: направлен ли стенд на фейковый провайдер. Ручка темы только читает
  // профиль и зовёт модель, поэтому побочных эффектов у пробы нет.
  topicProbe = await postTopic(token);
  wired = fake.count('essay-topic') > 0;
});

test.afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await fake?.close();
  }
});

/* ═══════════════════════ закрытость (API) ═══════════════════════ */

test.describe('Сочинения: закрытость (API)', () => {
  test('без JWT ни одна ручка не отвечает: текст сочинения — личные данные', async () => {
    const requests = [
      { method: 'post', path: '/essays/topic' },
      { method: 'get', path: '/essays' },
      { method: 'post', path: '/essays' },
      { method: 'get', path: '/essays/1' },
      { method: 'patch', path: '/essays/1' },
      { method: 'delete', path: '/essays/1' },
      { method: 'post', path: '/essays/1/submit' },
      { method: 'post', path: '/essays/1/lexeme-candidates' },
    ] as const;

    for (const request of requests) {
      const res = await axios.request({
        ...API,
        method: request.method,
        url: request.path,
        data: {},
      });

      const label = `${request.method.toUpperCase()} /api${request.path}`;
      expect(res.status, `${label} без токена — 401`).toBe(401);
      expect(res.data, `${label} без токена не раскрывает данных`).not.toHaveProperty('items');
      expect(res.data, `${label} без токена не раскрывает текста`).not.toHaveProperty('text');
    }

    // Мусорный токен — тоже 401 (не 500): подпись проверяется до обращения к БД.
    const junk = await axios.get('/essays', {
      ...API,
      headers: { Authorization: 'Bearer not-a-jwt' },
    });
    expect(junk.status).toBe(401);
  });
});

/* ═══════════════════════ тема от репетитора (API) ═══════════════════════ */

test.describe('Сочинения: тема от репетитора (API)', () => {
  test('POST /api/essays/topic: задание с темой, подсказкой и объёмом либо честная деградация', () => {
    expect(
      LLM_OK_OR_DEGRADED as readonly number[],
      `тема вернула ${topicProbe.status}: ${JSON.stringify(topicProbe.data).slice(0, 300)}`,
    ).toContain(topicProbe.status);

    const body = topicProbe.data ?? {};

    if (topicProbe.status === 200) {
      // Модель ответила: на экране есть тема, подсказка и ориентир по объёму.
      const topic = String(body.topic ?? '').trim();
      expect(topic.length, 'тема не пустая').toBeGreaterThan(0);
      expect(topic.length, 'тема — заголовок, до 200 символов').toBeLessThanOrEqual(200);
      expect(String(body.hint ?? '').trim().length, 'подсказка не пустая').toBeGreaterThan(0);
      expect(String(body.hint ?? '').length).toBeLessThanOrEqual(400);
      expect(Number.isInteger(body.targetWords), 'targetWords — целое число').toBe(true);
      expect(body.targetWords).toBeGreaterThanOrEqual(80);
      expect(body.targetWords).toBeLessThanOrEqual(150);
    } else {
      // Без модели — не тупик: код для отладки и русский текст для человека.
      expect(LLM_ERROR_CODES as readonly string[]).toContain(String(body.code));
      expect(String(body.message), 'сообщение — текст, а не код провайдера').toMatch(/[А-Яа-яЁё]/);
      expect(String(body.message)).not.toBe(String(body.code));
    }

    if (wired) {
      expect(
        topicProbe.status,
        'стенд направлен на фейковый провайдер — тема должна приходить (200)',
      ).toBe(200);
    }
  });
});

/* ═══════════════════════ черновик: создание, правка (API) ═══════════════════════ */

test.describe('Сочинения: черновик (API)', () => {
  test('POST /api/essays создаёт черновик, GET отдаёт его целиком, валидация тела — 400', async () => {
    const topic = `${TOPIC_MARK}: черновик`;
    const hint = 'Покройте три пункта и сделайте вывод.';
    const created = await createEssay(token, {
      topic,
      topicSource: 'llm',
      hint,
      targetWords: 120,
      text: DRAFT_TEXT,
    });

    expect(created.status, 'POST /api/essays').toBe(201);
    const id = track(created.data.id as number);

    // Черновик: текст сохранён, разбора ещё нет, статус — из колонки.
    expect(created.data).toMatchObject({
      id,
      topic,
      topicSource: 'llm',
      status: 'draft',
      hint,
      targetWords: 120,
      feedback: null,
      failure: null,
      canRetry: false,
      errorCount: 0,
    });
    expect(created.data.text, 'текст хранится целиком').toBe(DRAFT_TEXT);
    expect(created.data.wordCount).toBe(countWords(DRAFT_TEXT));
    expect(created.data.errors).toEqual([]);
    expect(typeof created.data.createdAt).toBe('string');

    const detail = await getEssay(token, id);
    expect(detail.status, `GET /api/essays/${id}`).toBe(200);
    expect(detail.data).toMatchObject({ id, topic, status: 'draft', text: DRAFT_TEXT });

    // Валидация: тема обязательна и не длиннее 200, объём — 80…150, текст ≤ 8000.
    expect((await createEssay(token, { text: DRAFT_TEXT })).status, 'без темы — 400').toBe(400);
    expect((await createEssay(token, { topic: 'x'.repeat(201) })).status, 'тема ≥ 201 — 400').toBe(
      400,
    );
    expect(
      (await createEssay(token, { topic: `${TOPIC_MARK}: объём`, targetWords: 50 })).status,
      'targetWords вне 80…150 — 400',
    ).toBe(400);
    expect(
      (await createEssay(token, { topic: `${TOPIC_MARK}: длинный`, text: 'word '.repeat(1700) }))
        .status,
      'текст длиннее 8000 символов — 400',
    ).toBe(400);
  });

  test('GET /api/essays: список с темой, статусом и числом ошибок; листание ограничено', async () => {
    const topic = `${TOPIC_MARK}: список`;
    const created = await createEssay(token, { topic, text: DRAFT_TEXT });
    expect(created.status).toBe(201);
    const id = track(created.data.id as number);

    const list = await listEssays(token, '?limit=100');
    expect(list.status, 'GET /api/essays').toBe(200);

    const payload = list.data as EssayList;
    expect(Array.isArray(payload.items)).toBe(true);
    expect(payload.limit).toBe(100);
    expect(payload.offset).toBe(0);
    expect(payload.total).toBeGreaterThanOrEqual(payload.items.length);

    const mine = payload.items.find((item) => item.id === id);
    expect(mine, 'созданное сочинение есть в списке').toBeTruthy();
    expect(mine).toMatchObject({
      id,
      topic,
      topicSource: 'manual',
      status: 'draft',
      wordCount: countWords(DRAFT_TEXT),
      errorCount: 0,
    });
    expect(typeof mine!.createdAt).toBe('string');
    expect(typeof mine!.updatedAt).toBe('string');

    // Листание с границами: 101 — это уже 400, а не «тихо отдадим всё».
    expect((await listEssays(token, '?limit=101')).status).toBe(400);
    expect((await listEssays(token, '?offset=-1')).status).toBe(400);
  });

  test('PATCH /api/essays/:id правит черновик, после отправки — 409 essay_not_draft', async () => {
    const created = await createEssay(token, {
      topic: `${TOPIC_MARK}: правка`,
      text: 'One two three.',
    });
    expect(created.status).toBe(201);
    const id = track(created.data.id as number);
    expect(created.data.wordCount).toBe(3);

    const patched = await patchEssay(token, id, { text: DRAFT_TEXT, topic: `${TOPIC_MARK}: правка 2` });
    expect(patched.status, `PATCH /api/essays/${id}`).toBe(200);
    expect(patched.data).toMatchObject({
      id,
      topic: `${TOPIC_MARK}: правка 2`,
      text: DRAFT_TEXT,
      status: 'draft',
    });
    expect(patched.data.wordCount, 'счётчик слов пересчитан сервером').toBe(countWords(DRAFT_TEXT));

    // Отправляем на разбор — текст заморожен.
    const submitted = await submitEssay(token, id);
    expect(submitted.status).toBe(200);

    const frozen = await patchEssay(token, id, { text: 'Новый текст после отправки.' });
    expect(frozen.status, 'правка после отправки — 409').toBe(409);
    expect(frozen.data.code).toBe('essay_not_draft');
    expect(String(frozen.data.message)).toMatch(/[А-Яа-яЁё]/);

    // Несуществующее сочинение — 404, нечисловой id — 400 (ParseIntPipe).
    expect((await patchEssay(token, 999_999_999, { text: 'x' })).status).toBe(404);
    const bogus = await axios.patch('/essays/not-a-number', { text: 'x' }, {
      ...API,
      headers: authHeaders(token),
    });
    expect(bogus.status).toBe(400);
  });
});

/* ═══════════════════════ отправка на разбор (API) ═══════════════════════ */

test.describe('Сочинения: отправка на разбор (API)', () => {
  test('submit: пустой и короткий текст — 400 с подсказкой, нормальный — submitted', async () => {
    const created = await createEssay(token, { topic: `${TOPIC_MARK}: отправка` });
    expect(created.status).toBe(201);
    const id = track(created.data.id as number);
    expect(created.data.text).toBe('');
    expect(created.data.wordCount).toBe(0);

    // Пустое сочинение: разбирать нечего, и это объясняется словами.
    const empty = await submitEssay(token, id);
    expect(empty.status, 'пустое сочинение — 400').toBe(400);
    expect(empty.data.code).toBe('essay_empty');
    expect(String(empty.data.message)).toMatch(/[А-Яа-яЁё]/);

    // Короткий текст (< 30 слов): сервер называет и число слов, и порог.
    const shortText = 'There is too little text here for a review.';
    expect((await patchEssay(token, id, { text: shortText })).status).toBe(200);

    const short = await submitEssay(token, id);
    expect(short.status, 'меньше 30 слов — 400').toBe(400);
    expect(short.data.code).toBe('essay_too_short');
    expect(String(short.data.message), 'в подсказке есть порог').toMatch(/30/);
    expect(String(short.data.message)).toMatch(/[А-Яа-яЁё]/);

    // Нормальный текст: текст заморожен, разбор поставлен фоном.
    expect((await patchEssay(token, id, { text: DRAFT_TEXT })).status).toBe(200);

    const submitted = await submitEssay(token, id);
    expect(submitted.status, `POST /api/essays/${id}/submit`).toBe(200);
    // Сразу после отправки — «на разборе». Воркер дистилляции в этот момент уже
    // мог успеть (такт 15 с), тогда ответ сразу `reviewed`; `draft`/`failed` здесь
    // означали бы, что эндпоинт не поставил задачу.
    expect(['submitted', 'reviewed']).toContain(submitted.data.status);
    expect(submitted.data.wordCount).toBe(countWords(DRAFT_TEXT));
    expect(submitted.data.text).toBe(DRAFT_TEXT);

    // Повторный клик: задача уже в очереди — либо то же состояние (200), либо
    // 409 «уже разобрано», если воркер успел (окно — миллисекунды, но гонка
    // возможна, и оба ответа контрактны). 500 здесь — находка теста.
    const again = await submitEssay(token, id);
    expect([200, 409]).toContain(again.status);
    if (again.status === 200) {
      expect(again.data.status, 'идемпотентность: новая задача не ставится').toBe('submitted');
    } else {
      expect(again.data.code).toBe('essay_already_reviewed');
    }
  });

  test('GET /api/essays/:id и DELETE: удаление уносит сочинение целиком', async () => {
    const created = await createEssay(token, {
      topic: `${TOPIC_MARK}: удаление`,
      text: DRAFT_TEXT,
    });
    expect(created.status).toBe(201);
    const id = created.data.id as number;

    const detail = await getEssay(token, id);
    expect(detail.status).toBe(200);
    expect(detail.data).toMatchObject({ id, status: 'draft', text: DRAFT_TEXT, canRetry: false });

    // Несуществующее — 404 с кодом, нечисловой id — 400.
    expect((await getEssay(token, 999_999_999)).status).toBe(404);
    expect((await getEssay(token, 999_999_999)).data.code).toBe('essay_not_found');

    const removed = await deleteEssay(token, id);
    expect(removed.status, 'DELETE /api/essays/:id').toBe(200);
    expect(removed.data).toMatchObject({ ok: true, id });

    expect((await getEssay(token, id)).status, 'после удаления — 404').toBe(404);
    expect((await deleteEssay(token, id)).status, 'повторное удаление — 404').toBe(404);
  });
});

/* ═══════════════════════ лексика из сочинения (API) ═══════════════════════ */

test.describe('Сочинения: слова из текста (API)', () => {
  test('пустое сочинение: 200 с emptyReason no_messages, без обращения к модели', async () => {
    const created = await createEssay(token, { topic: `${TOPIC_MARK}: без текста` });
    expect(created.status).toBe(201);
    const id = track(created.data.id as number);

    const res = await essayCandidates(token, id);
    expect(res.status, `POST /api/essays/${id}/lexeme-candidates`).toBe(200);

    const payload = res.data as LexemeCandidatesResult;
    expect(payload.candidates, 'из пустого текста брать нечего — пустой список, не ошибка').toEqual(
      [],
    );
    expect(payload.emptyReason, 'причина пустого списка объясняется клиенту').toBe('no_messages');

    // Несуществующее сочинение — 404, нечисловой id — 400.
    expect((await essayCandidates(token, 999_999_999)).status).toBe(404);
    const bogus = await axios.post('/essays/not-a-number/lexeme-candidates', {}, {
      ...API,
      headers: authHeaders(token),
    });
    expect(bogus.status).toBe(400);
  });

  test('без модели ручка деградирует в 503, а не падает 500', async () => {
    test.skip(wired, 'стенд направлен на фейковый провайдер — эта ветка не воспроизводится');
    test.setTimeout(120_000);

    const created = await createEssay(token, {
      topic: `${TOPIC_MARK}: деградация`,
      text: ESSAY_TEXT,
    });
    expect(created.status).toBe(201);
    const id = track(created.data.id as number);

    const res = await essayCandidates(token, id);
    expect(
      LLM_OK_OR_DEGRADED as readonly number[],
      `извлечение вернуло ${res.status}: ${JSON.stringify(res.data).slice(0, 300)}`,
    ).toContain(res.status);

    if (res.status !== 200) {
      // Код шлюза — для отладки, текст — для человека; кандидатов при отказе нет.
      expect(LLM_ERROR_CODES as readonly string[]).toContain(String(res.data.code));
      expect(String(res.data.message)).toMatch(/[А-Яа-яЁё]/);
      expect(res.data).not.toHaveProperty('candidates');
    }
  });

  test('кандидат с реальным предложением-контекстом сохраняется в словарь (фейковая модель)', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);

    const created = await createEssay(token, {
      topic: `${TOPIC_MARK}: лексика`,
      text: ESSAY_TEXT,
    });
    expect(created.status).toBe(201);
    const id = track(created.data.id as number);

    const res = await essayCandidates(token, id);
    expect(res.status, 'с направленным фейком ручка отвечает 200').toBe(200);

    const payload = res.data as LexemeCandidatesResult;
    expect(Array.isArray(payload.candidates)).toBe(true);
    expect(payload.candidates.length).toBeGreaterThan(0);

    // Слово-маркер: фейк «нашёл» его в тексте, а контекст сервер взял из самого
    // сочинения — не из головы модели.
    const ours = payload.candidates.find(
      (candidate) => candidate.text.toLowerCase() === LEXEME_WORD.toLowerCase(),
    );
    expect(ours, `фейк возвращает слово-маркер ${LEXEME_WORD} кандидатом`).toBeTruthy();
    expect(ours!.context, 'контекст — реальное предложение из текста').toContain(LEXEME_WORD);
    expect(ESSAY_TEXT, 'контекст есть в тексте дословно').toContain(ours!.context);
    expect(ours!.translation.trim().length, 'перевод не пустой').toBeGreaterThan(0);
    expect(ours!.exists, 'слова ещё нет в словаре').toBe(false);

    // Чанк из 2–4 слов — тоже кандидат, и его контекст тоже из текста.
    const chunk = payload.candidates.find(
      (candidate) => candidate.text.toLowerCase() === 'look forward to',
    );
    expect(chunk, 'чанк из текста попадает в кандидаты').toBeTruthy();
    expect(ESSAY_TEXT.toLowerCase()).toContain(chunk!.context.toLowerCase());

    // Выдуманное моделью слово отброшено: контекста в тексте нет.
    expect(
      payload.candidates.some((candidate) => candidate.text.includes('invented')),
      'кандидат без реального контекста не показывается',
    ).toBe(false);

    // Сохранение — по одному `POST /api/lexemes` (так делает диалог).
    const save = await createLexeme(token, {
      text: ours!.text,
      translation: ours!.translation,
      context: ours!.context,
    });
    expect(save.status, 'POST /api/lexemes (новое слово)').toBe(201);

    const lexeme = save.data as SavedLexeme;
    trackLexeme(lexeme.id);
    expect(lexeme).toMatchObject({
      text: LEXEME_WORD,
      translation: ours!.translation,
      context: ours!.context,
      source: 'manual',
      existing: false,
    });
    expect(lexeme.progress.wordTrState, 'карточка слово→перевод создаётся сама').not.toBeNull();
    expect(lexeme.progress.trWordState, 'карточка перевод→слово создаётся сама').not.toBeNull();
  });

  test('разбор: submit → reviewed с отзывом модели, повторный submit — 409, force — новый разбор', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(180_000);

    const created = await createEssay(token, {
      topic: `${TOPIC_MARK}: разбор`,
      text: ESSAY_TEXT,
    });
    expect(created.status).toBe(201);
    const id = track(created.data.id as number);

    const submitted = await submitEssay(token, id);
    expect(submitted.status).toBe(200);

    // Разбор идёт фоном (воркер `DistillService`), поэтому ждём терминального
    // статуса опросом — как экран. Фейк отвечает сразу, дело только в такте воркера.
    await expect
      .poll(async () => String((await getEssay(token, id)).data.status), {
        timeout: 120_000,
        intervals: [2_000, 3_000, 5_000],
        message: 'фоновый воркер дистилляции должен был разобрать сочинение',
      })
      .toMatch(/^(reviewed|failed)$/);

    const detail = (await getEssay(token, id)).data as EssayDetail;

    if (detail.status === 'failed') {
      // Деградация: текст цел, причина — по-русски, разбор можно повторить.
      expect(detail.failure, 'у неудачи есть причина').toBeTruthy();
      expect(String(detail.failure!.message)).toMatch(/[А-Яа-яЁё]/);
      expect(detail.failure!.message).not.toBe(detail.failure!.code);
      expect(detail.canRetry, 'после неудачи доступно «Попробовать снова»').toBe(true);
      return;
    }

    // Отзыв модели приходит только у сочинения (`feedback`), ошибок фейк не нашёл.
    expect(detail.status).toBe('reviewed');
    expect(detail.errors).toEqual([]);
    expect(detail.errorCount).toBe(0);
    expect(typeof detail.feedback, 'общий отзыв модели сохранён в сочинении').toBe('string');
    expect((detail.feedback ?? '').length).toBeGreaterThan(0);
    expect(detail.canRetry, 'разобранное можно разобрать снова').toBe(true);

    // Разобрано → обычная отправка даёт 409 (без траты токенов).
    const again = await submitEssay(token, id);
    expect(again.status, 'повторная отправка разобранного — 409').toBe(409);
    expect(again.data.code).toBe('essay_already_reviewed');

    // «Разобрать снова» — явная новая задача разбора.
    const forced = await submitEssay(token, id, { force: true });
    expect(forced.status, 'force: true — новый разбор').toBe(200);
    expect(['submitted', 'reviewed']).toContain(forced.data.status);
    expect(forced.data.text).toBe(ESSAY_TEXT);
  });
});

/* ═══════════════════════ экран сочинений (UI) ═══════════════════════ */

/** UI-часть включается только при `E2E_USE_BROWSER=true` (см. `e2e/fixtures.ts`). */
const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/** Стаб `GET /api/essays/:id` — та же форма, что отдаёт бэкенд. */
interface EssayDetailStub extends EssayDetail {}

/** Вызовы подменённых ручек: по ним видно, что экран сделал ровно одно действие. */
interface EssayCalls {
  submit: Array<Record<string, unknown>>;
  patch: number;
  detail: number;
}

/** Деталь сочинения для стаба: черновик без текста, остальное переопределяется. */
function detailStub(id: number, overrides: Partial<EssayDetailStub> = {}): EssayDetailStub {
  const now = new Date().toISOString();

  return {
    id,
    topic: TOPIC_MARK,
    topicSource: 'manual',
    status: 'draft',
    wordCount: 0,
    errorCount: 0,
    createdAt: now,
    updatedAt: now,
    text: '',
    hint: null,
    targetWords: null,
    feedback: null,
    errors: [],
    failure: null,
    canRetry: false,
    ...overrides,
  };
}

/** Разбор, который «пришёл» от модели: тема с подписью, фраза и отзыв. */
const REVIEW_ERROR: EssayErrorItem = {
  id: 1,
  topic: 'articles',
  topicLabelRu: 'Артикли',
  excerpt: 'the old lighthouse on hill',
  correction: 'the old lighthouse on the hill',
  confidence: 0.9,
  createdAt: new Date().toISOString(),
};

const REVIEW_FEEDBACK =
  'Текст связный, структура есть. Добавьте примеров и проверьте артикли с временами.';

/**
 * Подменить ручки экрана сочинения в браузере.
 *
 * Пути сравниваем по `pathname`: клиент идёт на свой origin (`/api/**`), префикс
 * `E2E_API_URL` (backend на 3001) в браузерных запросах не участвует. После
 * «отправки» стаб переключается в `submitted`, чтобы экран не мигал обратно в
 * черновик на ближайшем опросе статуса.
 */
async function stubEssayPage(
  page: Page,
  id: number,
  initial: EssayDetailStub,
): Promise<EssayCalls> {
  const calls: EssayCalls = { submit: [], patch: 0, detail: 0 };
  let current: EssayDetailStub = { ...initial };

  await page.route(
    (url) => url.pathname === `/api/essays/${id}`,
    (route) => {
      const method = route.request().method();

      if (method === 'PATCH') {
        calls.patch += 1;
        const raw = route.request().postData();
        const body = (raw ? JSON.parse(raw) : {}) as { text?: string; topic?: string };
        current = {
          ...current,
          ...(typeof body.text === 'string'
            ? { text: body.text, wordCount: countWords(body.text) }
            : {}),
          ...(typeof body.topic === 'string' ? { topic: body.topic } : {}),
        };
      } else {
        calls.detail += 1;
      }

      return route.fulfill({ status: 200, json: current });
    },
  );

  await page.route(
    (url) => url.pathname === `/api/essays/${id}/submit`,
    (route) => {
      const raw = route.request().postData();
      calls.submit.push((raw ? JSON.parse(raw) : {}) as Record<string, unknown>);
      current = { ...current, status: 'submitted', canRetry: false, failure: null };
      return route.fulfill({ status: 200, json: current });
    },
  );

  return calls;
}

/** Подменить извлечение лексики из сочинения (диалог предпросмотра). */
async function stubCandidates(
  page: Page,
  id: number,
  payload: LexemeCandidatesResult,
): Promise<{ calls: number }> {
  const state = { calls: 0 };

  await page.route(
    (url) => url.pathname === `/api/essays/${id}/lexeme-candidates`,
    (route) => {
      state.calls += 1;
      return route.fulfill({ status: 200, json: payload });
    },
  );

  return {
    get calls() {
      return state.calls;
    },
  };
}

/**
 * Ждём гидрации Vue: иначе клик уйдёт до навешивания обработчиков (dev-рендер
 * медленный).
 *
 * ГРАБЛЯ (почему НЕ `waitForLoadState('networkidle')`). Стенд e2e — это Vite в
 * dev-режиме: страница сразу открывает HMR-websocket (`ws://localhost:3000/_nuxt/?token=…`,
 * в консоли браузера `[vite] connecting...`). Пока он открыт, `networkidle` не
 * наступает НИКОГДА (проверено на `/login`: 8 с ожидания — тот самый таймаут),
 * а у `waitForLoadState` таймаута по умолчанию нет — он висит до конца теста,
 * и тест умирает на «Test timeout exceeded» посреди входа, будто виноват `/login`.
 *
 * Готовность определяем по самому приложению, как в `chat-sessions-profile.spec.ts`:
 * `#__nuxt.__vue_app__` есть И Nuxt сбросил `isHydrating` (флаг есть только в
 * dev-сборке; в проде откатываемся к проверке `__vue_app__`).
 *
 * Ожидание ограничено явным таймаутом и падает с понятным сообщением, а не
 * «висит» до таймаута теста.
 */
async function waitForHydration(page: Page, timeout = 30_000) {
  const hydrated = await page
    .waitForFunction(
      () => {
        const app = (document.querySelector('#__nuxt') as any)?.__vue_app__;
        if (!app) return false;
        const nuxtApp = (window as any).useNuxtApp?.();
        return typeof nuxtApp?.isHydrating === 'boolean' ? nuxtApp.isHydrating === false : true;
      },
      undefined,
      { timeout },
    )
    .then(() => true)
    .catch(() => false);

  if (!hydrated) {
    throw new Error(
      `Страница ${page.url()} не гидрировалась за ${timeout} мс: ` +
        '`#__nuxt.__vue_app__` не появился (приложение не загрузилось?), ' +
        'проверьте стенд и консоль браузера.',
    );
  }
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
 * Снять dev-плашку Nuxt с пути клика (подробно — `hideDevOverlay` в
 * `cards-srs.spec.ts`): бейдж висит `position: fixed` поверх угла и перехватывает клики.
 */
async function hideDevOverlay(page: Page) {
  await page.addStyleTag({
    content:
      '[data-vue-devtools], devframes-onboard, #devframes-onboard, .devframes-onboard, .devframes-onboard-panel, ' +
      'nuxt-error-overlay-badge, [data-my-bad] { display: none !important; }',
  });
}

/** Открыть список сочинений (SSR, настоящие данные) и войти в наше сочинение кликом. */
async function openEssayFromList(page: Page, id: number): Promise<void> {
  await page.goto(`${BASE_URL}/essays`);
  await waitForHydration(page);
  await hideDevOverlay(page);

  // Строку опознаём по `href`, а не по теме: тема — общий маркер прогона
  // (`TOPIC_MARK` + суффиксы вроде «: черновик»), и в списке живут сочинения
  // API-части этого же прогона (и прошлых). Поиск по регулярке находил сразу
  // 7 строк и рушил строгий локатор, хотя нужная строка на месте.
  const row = page.locator(`a[href="/essays/${id}"]`);
  await expect(row, 'список /essays показывает созданное сочинение').toBeVisible({
    timeout: 20_000,
  });
  await expect(row, 'в строке списка — тема сочинения владельца').toContainText(TOPIC_MARK);

  // Клик по строке — клиентский переход: `useAsyncData('essay:<id>')` отработает
  // в браузере и попадёт в стабы (при `page.goto` запрос ушёл бы с сервера Nuxt).
  await row.click();
  await page.waitForURL(new RegExp(`/essays/${id}$`), { timeout: 15_000 });
  await waitForHydration(page);
}

uiDescribe('Экран сочинений: черновик и отправка (UI)', () => {
  test('список → текст → счётчик слов → «Отправить на разбор» уводит в статус «На разборе»', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await page.setViewportSize({ width: 1440, height: 900 });

    const created = await createEssay(token, { topic: TOPIC_MARK });
    expect(created.status).toBe(201);
    const id = track(created.data.id as number);

    await loginInBrowser(page);
    await hideDevOverlay(page);

    // `GET`/`PATCH`/`POST submit` — стабы: экран проверяется без модели и без
    // записи в журнал, а настоящее сочинение остаётся черновиком для уборки.
    const calls = await stubEssayPage(page, id, detailStub(id));

    await openEssayFromList(page, id);

    // ── Редактор: поле текста, лимит 8000, счётчик слов ──
    const field = page.getByRole('textbox', { name: 'Текст сочинения' });
    await expect(field, 'черновик открывается в редакторе').toBeEditable({ timeout: 20_000 });
    await expect(field).toHaveAttribute('maxlength', '8000');

    await field.fill(DRAFT_TEXT);

    const words = countWords(DRAFT_TEXT);
    expect(words, 'текст теста длиннее порога в 30 слов').toBeGreaterThanOrEqual(30);
    await expect(
      page.getByText(new RegExp(`${words}\\s+(слово|слова|слов)`)).first(),
      'счётчик слов пересчитан на месте',
    ).toBeVisible({ timeout: 15_000 });

    // Автосохранение: черновик уходит на сервер сам, по паузе после ввода
    // (`ESSAY_DRAFT_SAVE_DEBOUNCE_MS`), а экран это показывает текстом.
    await expect(
      page.getByText('Черновик сохранён'),
      'ввод сохраняется сам, без кнопки «Сохранить»',
    ).toBeVisible({ timeout: 15_000 });

    // ── «Отправить на разбор»: ровно один POST без force ──
    const submit = page.getByRole('button', { name: 'Отправить на разбор' });
    await expect(submit, 'кнопка отправки есть у черновика').toBeEnabled();
    await submit.click();

    await expect
      .poll(() => calls.submit.length, {
        timeout: 20_000,
        message: 'нажатие «Отправить на разбор» должно уйти одним POST …/submit',
      })
      .toBe(1);
    expect(calls.submit[0], 'у черновика force не передаётся').toEqual({});
    expect(calls.patch, 'перед отправкой черновик досохраняется PATCH-ем').toBeGreaterThan(0);

    // ── Статус: текст заморожен, главная кнопка уступила место «идёт разбор» ──
    await expect(page.getByText('На разборе').first()).toBeVisible({ timeout: 20_000 });

    // Плашку «Разбор идёт» ищем по роли `status`, а не по тексту: тот же текст
    // приходит и тостом-уведомлением (роль `alert`), и `getByText` ловит сразу
    // заголовок, описание и живую область скринридера — строгий локатор падал
    // на «resolved to 3 elements».
    const reviewBanner = page.getByRole('status').filter({ hasText: 'Разбор идёт' });
    await expect(
      reviewBanner,
      'экран говорит, что разбор идёт (вместо кнопки отправки)',
    ).toBeVisible({ timeout: 20_000 });
    await expect(reviewBanner).toContainText('Обычно это занимает до минуты');
    await expect(
      submit,
      'после отправки кнопки «Отправить на разбор» уже нет',
    ).toHaveCount(0);
    await expect(field, 'отправленный текст не редактируется').not.toBeEditable();
  });
});

uiDescribe('Экран сочинения: разбор и слова (UI)', () => {
  test('блок разбора показывает ошибки «Было → Надо», отзыв и «Разобрать снова»', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await page.setViewportSize({ width: 1440, height: 900 });

    const created = await createEssay(token, { topic: TOPIC_MARK });
    expect(created.status).toBe(201);
    const id = track(created.data.id as number);

    await loginInBrowser(page);
    await hideDevOverlay(page);

    // Разобранное сочинение: `GET` подменён, в БД оно остаётся черновиком.
    await stubEssayPage(
      page,
      id,
      detailStub(id, {
        status: 'reviewed',
        text: ESSAY_TEXT,
        wordCount: countWords(ESSAY_TEXT),
        errorCount: 1,
        topicSource: 'llm',
        hint: 'Опишите место, приведите два аргумента и сделайте вывод.',
        targetWords: 120,
        feedback: REVIEW_FEEDBACK,
        errors: [REVIEW_ERROR],
        canRetry: true,
      }),
    );

    await openEssayFromList(page, id);

    // ── Шапка: статус словами, подсказка и объём репетитора ──
    await expect(page.getByText('Разобрано').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Репетитор просил 120 слов')).toBeVisible();
    await expect(page.getByText('Опишите место, приведите два аргумента')).toBeVisible();

    // ── Текст заморожен после отправки ──
    const field = page.getByRole('textbox', { name: 'Текст сочинения' });
    await expect(field).not.toBeEditable();
    await expect(page.getByText('Текст заморожен после отправки — правка закрыта')).toBeVisible();

    // ── Блок разбора: отзыв модели и ошибка с подписью темы ──
    await expect(page.getByRole('heading', { name: 'Разбор' })).toBeVisible();
    await expect(page.getByText('Ошибок: 1')).toBeVisible();
    await expect(page.getByText('Что сказал репетитор')).toBeVisible();
    await expect(page.getByText(REVIEW_FEEDBACK)).toBeVisible();

    const errorRow = page.locator('li', { hasText: REVIEW_ERROR.topicLabelRu }).first();
    await expect(errorRow, 'ошибка подписана темой, а не кодом').toBeVisible();
    await expect(errorRow).toContainText(`Было: ${REVIEW_ERROR.excerpt}`);
    await expect(errorRow).toContainText(`Надо: ${REVIEW_ERROR.correction}`);
    await expect(errorRow, 'код темы на экран не выводится').not.toContainText(REVIEW_ERROR.topic);

    // ── «Разобрать снова» — явное действие для уже готового разбора ──
    await expect(page.getByRole('button', { name: 'Разобрать снова' })).toBeVisible();
  });

  test('«Слова из сочинения» открывает диалог с кандидатом и контекстом, Esc закрывает', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await page.setViewportSize({ width: 1440, height: 900 });

    const created = await createEssay(token, { topic: TOPIC_MARK });
    expect(created.status).toBe(201);
    const id = track(created.data.id as number);

    await loginInBrowser(page);
    await hideDevOverlay(page);

    await stubEssayPage(
      page,
      id,
      detailStub(id, {
        status: 'reviewed',
        text: ESSAY_TEXT,
        wordCount: countWords(ESSAY_TEXT),
        feedback: REVIEW_FEEDBACK,
        canRetry: true,
      }),
    );

    // Кандидат — с реальным предложением из текста: диалог показывает его в поле
    // контекста, которое владелец может поправить.
    const candidates = await stubCandidates(page, id, {
      candidates: [
        {
          text: LEXEME_WORD,
          translation: 'маяк у моря',
          context: LEXEME_SENTENCE,
          exists: false,
          deleted: false,
        },
      ],
      emptyReason: null,
    });

    await openEssayFromList(page, id);

    const open = page.getByRole('button', { name: 'Слова из сочинения' });
    await expect(open, 'у сочинения с текстом кнопка доступна').toBeEnabled({ timeout: 20_000 });
    await open.click();

    // Диалог опознаём по имени: у `UDrawer`/`UModal` заголовок один и тот же.
    const dialog = page.getByRole('dialog', { name: 'Слова из сочинения' });
    await expect(dialog, 'диалог предпросмотра открывается').toBeVisible({ timeout: 15_000 });
    await expect
      .poll(() => candidates.calls, { timeout: 20_000, message: 'кандидаты должны быть запрошены' })
      .toBe(1);

    await expect(dialog.getByText('Выбрано 1 из 1')).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText(LEXEME_WORD)).toBeVisible();

    const contextField = dialog.getByRole('textbox', {
      name: `Предложение из сочинения: ${LEXEME_WORD}`,
    });
    await expect(contextField, 'контекст — предложение из сочинения').toHaveValue(LEXEME_SENTENCE);

    await expect(
      dialog.getByRole('textbox', { name: `Перевод: ${LEXEME_WORD}` }),
    ).toHaveValue('маяк у моря');
    await expect(
      dialog.getByRole('button', { name: /Добавить выбранные \(1\)/ }),
      'выбранного кандидата можно сохранить в словарь',
    ).toBeEnabled();

    // ── `Esc` закрывает предпросмотр (reka-ui), сочинение на месте ──
    await page.keyboard.press('Escape');
    await expect(dialog, 'Esc закрывает диалог').toBeHidden({ timeout: 15_000 });
    await expect(open, 'кнопка «Слова из сочинения» снова доступна').toBeEnabled();
  });
});
