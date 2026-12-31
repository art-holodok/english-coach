import { test, expect } from '../fixtures';
import axios from 'axios';
import { randomUUID } from 'node:crypto';
import {
  FAKE_LLM_SETUP_HINT,
  startFakeLlm,
  type FakeChunkGradeReply,
  type FakeLlm,
  type FakeScenarioReply,
} from './helpers/fake-llm';

// Конструктор сценария упражнения (D32, этап 10.3, `tasks/todo/10.3_scenario_constructor.md`).
//
// Только API (axios против `E2E_API_URL`): модель (`scenario_build`, `chunk_grade`)
// подменяется фейковым провайдером (`helpers/fake-llm.ts`), см. `FAKE_LLM_SETUP_HINT`.
//
// Что проверяем:
//   * закрытость всех ручек `/api/scenario-exercises/*` без JWT — 401, анонимный
//     `propose` не зовёт модель;
//   * `POST /propose`: 400 на пустое/длинное описание и материал, 200 с черновиком
//     `{ title, description, stages, items }` (три этапа, общие пункты, чанки),
//     пост-обработка странного ответа модели, `502 llm_invalid_json` на не JSON,
//     черновик **не сохраняется**;
//   * CRUD: `POST /` 201, `GET /` со статистикой попыток, `GET /:id` без эталонов
//     и переводов чанков, `GET /:id/manage` с ними, `DELETE` с попытками → 404;
//   * `POST /:id/attempt`: точная нормализация `bank_fill` и `chunk_gap`, LLM
//     `chunk_grade` для несовпавших (`{ close, feedback }`), `method: exact` без
//     вызова модели, идемпотентность по `attemptId`, деградация модели — не 500
//     (точная проверка работает, несовпавший чанк — `unavailable` и неверный);
//   * побочные эффекты: незнакомые чанки → `lexemes` с контекстом (карточки
//     создаёт `LexemesService`), неверные ответы → `error_events` (`source:
//     scenario`), темы последнего сценария видны в промпте репетитора
//     (фейк получает системный промпт занятия);
//   * «План»: попытка сценария = +3 в модуль `exercises`, удаление сценария
//     уносит вклад.

const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;

const LLM_OK_OR_DEGRADED = [200, 429, 502, 503] as const;
const LLM_ERROR_CODES = [
  'llm_unavailable',
  'llm_model_unavailable',
  'llm_budget_exceeded',
  'llm_invalid_json',
  'llm_paid_model_forbidden',
] as const;

const SCENARIO_TITLE_MAX = 200;
const SCENARIO_DESCRIPTION_MAX = 4000;
const SCENARIO_DESCRIPTION_INPUT_MAX = 4000;
const SCENARIO_MATERIAL_MAX = 20_000;
const SCENARIO_ITEMS_MAX = 30;
const SCENARIO_BANK_MAX = 40;

interface ScenarioStage {
  type: 'bank_fill' | 'chunk_pick' | 'chunk_gap';
  instruction: string | null;
  bank?: string[];
}

interface ScenarioChunk {
  id: string;
  text: string;
  translation: string | null;
  start: number;
  end: number;
}

interface ScenarioItem {
  id: string;
  text: string;
  segments: string[];
  answers: string[];
  chunks: ScenarioChunk[];
}

interface ScenarioDraft {
  title: string;
  description: string;
  stages: ScenarioStage[];
  items: ScenarioItem[];
}

interface ScenarioView {
  id: number;
  title: string;
  description: string;
  stages: ScenarioStage[];
  items: Array<{
    id: string;
    text: string;
    segments: string[];
    chunks: Array<{ id: string; text: string; start: number; end: number }>;
  }>;
}

interface ScenarioManaged extends ScenarioDraft {
  id: number;
}

interface ScenarioSummary {
  id: number;
  title: string;
  description: string;
  stages: string[];
  itemsCount: number;
  chunksCount: number;
  attemptsCount: number;
  bestPercent: number | null;
  lastAttemptAt: string | null;
}

interface ScenarioList {
  items: ScenarioSummary[];
}

interface ScenarioAttemptResult {
  attemptId: string;
  correct: number;
  total: number;
  percent: number;
  stages: {
    bank_fill: {
      items: Array<{
        itemId: string;
        correct: boolean;
        answers: Array<{ index: number; given: string; correct: boolean; expected: string }>;
      }>;
    };
    chunk_pick: { pickedChunks: string[] };
    chunk_gap: {
      items: Array<{
        itemId: string;
        chunks: Array<{
          chunkId: string;
          itemId: string;
          expected: string;
          given: string;
          correct: boolean;
          method: 'exact' | 'semantic' | 'unavailable' | 'empty';
          close: boolean;
          feedback: string;
        }>;
      }>;
      semanticUnavailable: boolean;
    };
  };
}

interface PlannerDay {
  date: string;
  intensity: number;
  seconds: number;
  byModule: Record<string, number>;
}
interface PlannerStats {
  days: PlannerDay[];
}

interface ApiErrorBody {
  code?: string;
  message?: unknown;
}

let token: string;
let fake: FakeLlm;
let wired = false;
const createdScenarios: number[] = [];
const createdLexemes: number[] = [];

function track(id: unknown): number {
  const value = Number(id);
  if (Number.isInteger(value) && value > 0 && !createdScenarios.includes(value)) {
    createdScenarios.push(value);
  }
  return value;
}

function authHeaders(value: string) {
  return { Authorization: `Bearer ${value}` };
}

function errorText(data: unknown): string {
  const message = (data as { message?: unknown } | null)?.message;
  if (Array.isArray(message)) return message.map(String).join('; ');
  return typeof message === 'string' ? message : '';
}

function expectRussianMessage(data: unknown, label: string): void {
  const text = errorText(data);
  expect(text, `${label}: сообщение об ошибке должно быть текстом`).not.toBe('');
  expect(text, `${label}: сообщение по-русски («${text}»)`).toMatch(/[А-Яа-яЁё]/);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function scenarioBuildCalls(): number {
  return (fake?.hits ?? []).filter((hit) => hit.scenario.startsWith('scenario_build')).length;
}

function chunkGradeCalls(): number {
  return (fake?.hits ?? []).filter((hit) => hit.scenario.startsWith('chunk_grade')).length;
}

function setScenarioReply(reply: FakeScenarioReply): void {
  fake.setScenarioReply(reply);
}
function setChunkGradeReply(reply: FakeChunkGradeReply): void {
  fake.setChunkGradeReply(reply);
}

async function getAdminToken(): Promise<string> {
  const res = await axios.post('/auth/login', { login: ADMIN_LOGIN, password: ADMIN_PASSWORD }, API);
  expect(res.status, 'POST /auth/login').toBe(200);
  return res.data.access_token as string;
}

/* ───────────────────────── ручки API ───────────────────────── */

function propose(value: string, body: unknown) {
  return axios.post<ScenarioDraft & ApiErrorBody>('/scenario-exercises/propose', body, {
    ...API,
    headers: authHeaders(value),
    timeout: 90_000,
  });
}

function listScenarios(value: string) {
  return axios.get<ScenarioList & ApiErrorBody>('/scenario-exercises', {
    ...API,
    headers: authHeaders(value),
  });
}

function createScenario(value: string, body: unknown) {
  return axios.post<ScenarioManaged & ApiErrorBody>('/scenario-exercises', body, {
    ...API,
    headers: authHeaders(value),
  });
}

function getScenario(value: string, id: number) {
  return axios.get<ScenarioView & ApiErrorBody>(`/scenario-exercises/${id}`, {
    ...API,
    headers: authHeaders(value),
  });
}

function getManage(value: string, id: number) {
  return axios.get<ScenarioManaged & ApiErrorBody>(`/scenario-exercises/${id}/manage`, {
    ...API,
    headers: authHeaders(value),
  });
}

function deleteScenario(value: string, id: number) {
  return axios.delete<{ ok?: boolean; id?: number } & ApiErrorBody>(`/scenario-exercises/${id}`, {
    ...API,
    headers: authHeaders(value),
  });
}

function postAttempt(value: string, id: number, body: unknown) {
  return axios.post<ScenarioAttemptResult & ApiErrorBody>(`/scenario-exercises/${id}/attempt`, body, {
    ...API,
    headers: authHeaders(value),
  });
}

async function getStats(value: string): Promise<PlannerStats> {
  const res = await axios.get<PlannerStats>('/planner/stats', { ...API, headers: authHeaders(value) });
  expect(res.status, 'GET /planner/stats').toBe(200);
  return res.data;
}

async function exercisesPointsToday(value: string): Promise<number> {
  const stats = await getStats(value);
  const today = stats.days[stats.days.length - 1];
  return Number(today?.byModule.exercises ?? 0);
}

async function cleanup(): Promise<void> {
  if (token) {
    for (const id of [...createdScenarios]) {
      await deleteScenario(token, id).catch(() => undefined);
    }
    for (const id of [...createdLexemes]) {
      await axios.delete(`/lexemes/${id}`, { ...API, headers: authHeaders(token) }).catch(() => undefined);
    }
  }
  createdScenarios.length = 0;
  createdLexemes.length = 0;
}

/**
 * Свой сценарий: два предложения и два чанка. Текст чанка в первом пункте
 * уникален для прогона (`uniqueChunk`) — по нему проверяются словарь, ошибки
 * и тема в промпте, не путаясь с данными владельца.
 */
function ownScenario(marker: string) {
  const uniqueChunk = `zzqchunk-${marker}`;
  return {
    uniqueChunk,
    title: `Сценарий ${marker}`,
    description: `Описание методики ${marker}`,
    stages: [
      {
        type: 'bank_fill',
        instruction: 'Вставьте пропущенные слова из банка.',
        bank: ['go', "doesn't", uniqueChunk],
      },
      { type: 'chunk_pick', instruction: 'Отметьте незнакомые чанки.' },
      { type: 'chunk_gap', instruction: 'Впишите отмеченные чанки по памяти.' },
    ],
    items: [
      {
        text: `I go to school and ${uniqueChunk} every day.`,
        segments: ['I ', ' to school and ', ' every day.'],
        answers: ['go', uniqueChunk],
        chunks: [{ text: uniqueChunk, translation: 'уникальный чанк e2e' }],
      },
      {
        text: "He doesn't like coffee at home.",
        segments: ['He ', ' like coffee at home.'],
        answers: ["doesn't"],
        chunks: [{ text: 'at home', translation: 'дома' }],
      },
    ],
  };
}

function ownDraft(marker: string): Record<string, unknown> {
  const { uniqueChunk: _u, ...draft } = ownScenario(marker);
  return draft;
}

/* ───────────────────────── пролог / эпилог ───────────────────────── */

const PROPOSE_DESCRIPTION = `Сценарий из описания E2E-SCENARIO-${RUN_ID}: подстановка слов, чанки, ввод.`;
const PROPOSE_MATERIAL = [
  `E2E-SCENARIO-MATERIAL-${RUN_ID}`,
  'I look forward to the weekend because I can relax.',
  'She is going to take part in the concert.',
].join('\n');

test.beforeAll(async () => {
  fake = await startFakeLlm();
  token = await getAdminToken();
  await propose(token, { description: PROPOSE_DESCRIPTION, material: PROPOSE_MATERIAL });
  wired = scenarioBuildCalls() > 0;
});

test.afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await fake?.close();
  }
});

/* ═══════════════════════ закрытость (без JWT) ═══════════════════════ */

test.describe('Сценарии: закрытость без JWT (API)', () => {
  test('ручки /api/scenario-exercises недоступны без токена и не зовут модель', async () => {
    const requests: Array<{
      method: 'get' | 'post' | 'delete';
      path: string;
      data?: Record<string, unknown>;
    }> = [
      { method: 'post', path: '/scenario-exercises/propose', data: { description: 'x', material: 'y' } },
      { method: 'get', path: '/scenario-exercises' },
      { method: 'post', path: '/scenario-exercises', data: {} },
      { method: 'get', path: '/scenario-exercises/1' },
      { method: 'get', path: '/scenario-exercises/1/manage' },
      { method: 'delete', path: '/scenario-exercises/1' },
      { method: 'post', path: '/scenario-exercises/1/attempt', data: {} },
    ];

    const modelCallsBefore = scenarioBuildCalls();
    for (const request of requests) {
      const res = await axios.request({
        ...API,
        method: request.method,
        url: request.path,
        data: request.data,
      });
      const label = `${request.method.toUpperCase()} /api${request.path}`;
      expect(res.status, `${label} без токена — 401`).toBe(401);
      expect(res.data, `${label} без токена не раскрывает пункты`).not.toHaveProperty('items');
      expect(JSON.stringify(res.data ?? ''), `${label}: в отказе нет segments`).not.toContain('segments');
    }

    expect(scenarioBuildCalls(), 'анонимный propose не зовёт модель').toBe(modelCallsBefore);

    const junk = await axios.get('/scenario-exercises', {
      ...API,
      headers: { Authorization: 'Bearer not-a-jwt' },
    });
    expect(junk.status, 'мусорный токен — 401').toBe(401);
  });
});

/* ═══════════════════════ сборка моделью (POST /propose) ═══════════════════════ */

test.describe('Сценарии: сборка моделью (API)', () => {
  test.afterEach(() => {
    fake?.setScenarioReply('ok');
  });

  test('POST /propose: пустые/длинные поля — русские 400, модель не зовётся', async () => {
    const callsBefore = scenarioBuildCalls();

    const cases: Array<{ name: string; body: Record<string, unknown> }> = [
      { name: 'пустое описание', body: { description: '   ', material: 'Sentence.' } },
      { name: 'пустой материал', body: { description: 'Опишите методику', material: '  ' } },
      {
        name: 'длинное описание',
        body: { description: 'x'.repeat(SCENARIO_DESCRIPTION_INPUT_MAX + 1), material: 'Sentence.' },
      },
      {
        name: 'длинный материал',
        body: { description: 'Опишите методику', material: 'a'.repeat(SCENARIO_MATERIAL_MAX + 1) },
      },
      { name: 'без полей', body: {} },
    ];

    for (const entry of cases) {
      const res = await propose(token, entry.body);
      expect(res.status, `POST /propose (${entry.name}): 400`).toBe(400);
      expectRussianMessage(res.data, `POST /propose (${entry.name})`);
    }
    expect(scenarioBuildCalls(), 'на битом теле модель не звали').toBe(callsBefore);
  });

  test('POST /propose: черновик { title, description, stages, items } с тремя этапами и чанками, не сохраняется', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);

    const listBefore = await listScenarios(token);
    expect(listBefore.status).toBe(200);

    const res = await propose(token, { description: PROPOSE_DESCRIPTION, material: PROPOSE_MATERIAL });
    expect(res.status, 'propose с фейковой моделью — 200').toBe(200);
    const draft = res.data;

    expect(draft.title, 'название из ответа модели').toBe('Чанки: подстановка и ввод');
    expect(String(draft.description).trim().length, 'описание не пустое').toBeGreaterThan(0);
    expect(draft.stages.map((stage) => stage.type), 'три этапа в каноническом порядке').toEqual([
      'bank_fill',
      'chunk_pick',
      'chunk_gap',
    ]);
    expect(draft.stages[0].bank, 'банк этапа bank_fill').toEqual([
      'look forward to',
      'take part',
      'relax',
      'weekend',
    ]);
    expect(draft.items.map((item) => item.id), 'id пунктов — i1..iN').toEqual(['i1', 'i2']);

    const allChunks = draft.items.flatMap((item) => item.chunks);
    expect(allChunks.length, 'чанков 3–8').toBeGreaterThanOrEqual(3);
    expect(allChunks.length).toBeLessThanOrEqual(8);
    for (const item of draft.items) {
      expect(item.segments.length, 'segments = answers + 1').toBe(item.answers.length + 1);
      for (const chunk of item.chunks) {
        expect(item.text.slice(chunk.start, chunk.end), 'чанк — точная подстрока text').toBe(chunk.text);
        expect(chunk.translation, 'у чанка есть перевод').toBeTruthy();
      }
    }
    expect(allChunks.map((chunk) => chunk.id), 'id чанков сквозные c1..cN').toEqual(
      allChunks.map((_, index) => `c${index + 1}`),
    );

    const hit = [...fake.hits].reverse().find((entry) => entry.scenario === 'scenario_build');
    expect(hit, 'вызов модели от propose попал в фейк').toBeTruthy();
    expect(hit!.text, 'промпт несёт описание владельца').toContain(`E2E-SCENARIO-${RUN_ID}`);
    expect(hit!.text, 'промпт несёт материал').toContain(`E2E-SCENARIO-MATERIAL-${RUN_ID}`);

    // Черновик не сохраняется.
    const listAfter = await listScenarios(token);
    expect(
      listAfter.data.items.some((item) => item.title === draft.title),
      'propose ничего не сохраняет — в списке черновика нет',
    ).toBe(false);
  });

  test('странный ответ модели прижимается к контракту (не 500)', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);
    setScenarioReply('out-of-bounds');

    const res = await propose(token, { description: PROPOSE_DESCRIPTION, material: PROPOSE_MATERIAL });
    expect(res.status, 'странный JSON — 200, а не 500').toBe(200);
    const draft = res.data;

    expect(draft.title.length, 'заголовок обрезан до 200').toBe(SCENARIO_TITLE_MAX);
    expect(draft.description.length, 'описание обрезано до 4000').toBe(SCENARIO_DESCRIPTION_MAX);
    expect(draft.stages.map((stage) => stage.type)).toEqual(['bank_fill', 'chunk_pick', 'chunk_gap']);
    expect(draft.stages[0].bank, 'банк обрезан до 40 слов').toHaveLength(SCENARIO_BANK_MAX);
    expect(draft.items.map((item) => item.id), 'мусор выброшен, остались два пункта').toEqual([
      'i1',
      'i2',
    ]);
    const chunks = draft.items.flatMap((item) => item.chunks);
    expect(chunks.map((chunk) => chunk.text), 'в чанках только реальные подстроки без дублей').toEqual([
      'look forward to',
      'the weekend',
      'take part',
    ]);
    expect(chunks.map((chunk) => chunk.id)).toEqual(['c1', 'c2', 'c3']);
    expect(chunks[1].translation, 'пустой перевод → null').toBeNull();
  });

  test('модель вернула не JSON — 502 с кодом шлюза и русским текстом, не 500', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);
    setScenarioReply('malformed');

    const res = await propose(token, { description: PROPOSE_DESCRIPTION, material: PROPOSE_MATERIAL });
    expect(res.status, 'не JSON модели — не 500').not.toBe(500);
    expect(res.status).toBe(502);
    expect(res.data.code).toBe('llm_invalid_json');
    expectRussianMessage(res.data, 'невалидный JSON модели');
    expect(res.data).not.toHaveProperty('items');
  });

  test('без модели POST /propose деградирует в 429/502/503, а не 500', async () => {
    test.skip(wired, 'стенд направлен на фейковый провайдер — эта ветка не воспроизводится');
    test.setTimeout(120_000);

    const res = await propose(token, { description: PROPOSE_DESCRIPTION, material: PROPOSE_MATERIAL });
    expect(LLM_OK_OR_DEGRADED as readonly number[]).toContain(res.status);
    if (res.status !== 200) {
      expect(LLM_ERROR_CODES as readonly string[]).toContain(String(res.data.code));
      expectRussianMessage(res.data, 'деградация propose');
      expect(res.data).not.toHaveProperty('items');
    }
  });
});

/* ═══════════════════════ CRUD библиотеки ═══════════════════════ */

test.describe('Сценарии: библиотека (API)', () => {
  test('POST / 201, GET /:id без эталонов, GET /:id/manage с ними, DELETE уносит попытки', async () => {
    test.setTimeout(120_000);
    const marker = `${RUN_ID}-crud`;
    const draft = ownScenario(marker);
    const id = track((await createScenario(token, draft)).data.id);

    try {
      const created = await getManage(token, id);
      expect(created.status, 'GET /:id/manage').toBe(200);
      expect(created.data).toMatchObject({ id, title: draft.title, description: draft.description });
      expect(created.data.stages.map((stage) => stage.type)).toEqual(['bank_fill', 'chunk_pick', 'chunk_gap']);
      expect(created.data.items[0].answers, 'manage отдаёт эталоны').toEqual(['go', draft.uniqueChunk]);
      expect(created.data.items[0].chunks[0]).toMatchObject({
        id: 'c1',
        text: draft.uniqueChunk,
        translation: 'уникальный чанк e2e',
      });

      const view = await getScenario(token, id);
      expect(view.status, 'GET /:id').toBe(200);
      expect(view.data.items[0]).toMatchObject({ id: 'i1', segments: draft.items[0].segments });
      const viewBody = JSON.stringify(view.data);
      expect(viewBody, 'GET /:id не отдаёт answers').not.toContain('"answers"');
      expect(viewBody, 'GET /:id не отдаёт переводы чанков').not.toContain('"translation"');
      expect(viewBody).not.toContain('"expected"');
      expect(view.data.items[0].chunks[0]).toEqual({
        id: 'c1',
        text: draft.uniqueChunk,
        start: draft.items[0].text.indexOf(draft.uniqueChunk),
        end: draft.items[0].text.indexOf(draft.uniqueChunk) + draft.uniqueChunk.length,
      });

      const missing = await getScenario(token, 999_999_999);
      expect(missing.status).toBe(404);
      expect(missing.data.code).toBe('scenario_not_found');

      // Удаление физически уносит сценарий и попытки → 404 на все ручки.
      const removed = await deleteScenario(token, id);
      expect(removed.status).toBe(200);
      expect(removed.data).toEqual({ ok: true, id });
      expect((await getScenario(token, id)).status).toBe(404);
      expect((await getManage(token, id)).status).toBe(404);
      expect((await deleteScenario(token, id)).status).toBe(404);
    } finally {
      await deleteScenario(token, id).catch(() => undefined);
    }
  });

  test('POST /: русские 400 на невалидный черновик, в список ничего не попадает', async () => {
    const marker = `${RUN_ID}-invalid`;
    const base = ownDraft(marker);

    const cases: Array<{ name: string; body: Record<string, unknown> }> = [
      { name: 'пустое название', body: { ...base, title: '   ' } },
      { name: 'название длиннее 200', body: { ...base, title: 'x'.repeat(SCENARIO_TITLE_MAX + 1) } },
      { name: 'без items', body: { ...base, items: [] } },
      {
        name: 'пунктов больше 30',
        body: {
          ...base,
          items: Array.from({ length: SCENARIO_ITEMS_MAX + 1 }, () => ({
            text: 'I go home.',
            segments: ['I ', ' home.'],
            answers: ['go'],
            chunks: [{ text: 'home', translation: 'дом' }],
          })),
        },
      },
      { name: 'два этапа вместо трёх', body: { ...base, stages: (base.stages as unknown[]).slice(0, 2) } },
      {
        name: 'чанк не из текста',
        body: {
          ...base,
          items: [
            {
              text: 'I go home.',
              segments: ['I ', ' home.'],
              answers: ['go'],
              chunks: [{ text: 'missing', translation: 'нет' }],
            },
          ],
        },
      },
      {
        name: 'segments не по числу пропусков',
        body: {
          ...base,
          items: [
            {
              text: 'I go home.',
              segments: ['I '],
              answers: ['go'],
              chunks: [{ text: 'home', translation: 'дом' }],
            },
          ],
        },
      },
      {
        name: 'пустой эталон',
        body: {
          ...base,
          items: [
            {
              text: 'I go home.',
              segments: ['I ', ' home.'],
              answers: ['   '],
              chunks: [{ text: 'home', translation: 'дом' }],
            },
          ],
        },
      },
      {
        name: 'нет ни одного чанка',
        body: {
          ...base,
          items: [
            { text: 'I go home.', segments: ['I ', ' home.'], answers: ['go'], chunks: [] },
          ],
        },
      },
    ];

    for (const entry of cases) {
      const res = await createScenario(token, entry.body);
      expect(res.status, `POST / (${entry.name}): 400`).toBe(400);
      expectRussianMessage(res.data, `POST / (${entry.name})`);
      expect(res.data).not.toHaveProperty('id');
    }

    const list = await listScenarios(token);
    expect(
      list.data.items.some((item) => item.title.includes(marker)),
      'после 400 в списке пусто',
    ).toBe(false);
  });
});

/* ═══════════════════════ попытка ═══════════════════════ */

test.describe('Сценарии: попытка (API)', () => {
  test.afterEach(() => {
    fake?.setChunkGradeReply('ok');
  });

  test('точная проверка bank_fill/chunk_gap (нормализация), идемпотентность, список и «План» +3', async () => {
    test.setTimeout(120_000);
    const marker = `${RUN_ID}-exact`;
    const draft = ownScenario(marker);
    const created = await createScenario(token, draft);
    expect(created.status).toBe(201);
    const id = track(created.data.id);

    try {
      const before = await exercisesPointsToday(token);
      const attemptId = randomUUID();
      const gradeCallsBefore = chunkGradeCalls();

      const body = {
        attemptId,
        bankAnswers: [
          { itemId: 'i1', answers: ['  GO  ', draft.uniqueChunk] },
          { itemId: 'i2', answers: ['  DOESN’T  '] },
        ],
        pickedChunks: ['c1', 'c2'],
        chunkAnswers: [
          { chunkId: 'c1', answer: draft.uniqueChunk },
          { chunkId: 'c2', answer: '  AT   HOME ' },
        ],
      };

      const res = await postAttempt(token, id, body);
      expect(res.status, 'POST /:id/attempt').toBe(201);
      expect(res.data).toMatchObject({ attemptId, correct: 5, total: 5, percent: 100 });
      expect(res.data.stages.bank_fill.items).toHaveLength(2);
      expect(res.data.stages.bank_fill.items[0].answers.map((blank) => blank.correct)).toEqual([true, true]);
      expect(res.data.stages.bank_fill.items[1].answers[0].correct).toBe(true);
      expect(res.data.stages.chunk_gap.semanticUnavailable).toBe(false);

      const chunkResults = res.data.stages.chunk_gap.items.flatMap((item) => item.chunks);
      expect(chunkResults.map((chunk) => chunk.method), 'точные ответы не зовут модель').toEqual([
        'exact',
        'exact',
      ]);
      expect(chunkCallsDelta(gradeCallsBefore), 'LLM на точных ответах не вызывалась').toBe(0);
      expect(res.data.stages.chunk_pick.pickedChunks).toEqual(['c1', 'c2']);

      // Идемпотентность: тот же attemptId возвращает записанный разбор, не плодит строки.
      const repeated = await postAttempt(token, id, body);
      expect(repeated.status).toBe(201);
      expect(repeated.data).toEqual(res.data);

      const list = await listScenarios(token);
      const row = list.data.items.find((item) => item.id === id)!;
      expect(row, 'строка списка').toMatchObject({
        id,
        title: draft.title,
        description: draft.description,
        stages: ['bank_fill', 'chunk_pick', 'chunk_gap'],
        itemsCount: 2,
        chunksCount: 2,
        attemptsCount: 1,
        bestPercent: 100,
      });
      expect(row.lastAttemptAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);

      const withAttempt = await exercisesPointsToday(token);
      expect(round1(withAttempt - before), 'попытка сценария = +3 в модуль exercises').toBe(3);

      // Неизвестный пункт/чанк — 400, битое тело — 400.
      const badItem = await postAttempt(token, id, {
        attemptId: randomUUID(),
        bankAnswers: [{ itemId: 'nope', answers: ['go'] }],
      });
      expect(badItem.status).toBe(400);
      expectRussianMessage(badItem.data, 'неизвестный itemId');
      const badChunk = await postAttempt(token, id, {
        attemptId: randomUUID(),
        pickedChunks: ['nope'],
      });
      expect(badChunk.status).toBe(400);
      expectRussianMessage(badChunk.data, 'неизвестный chunkId');
      const badBody = await postAttempt(token, id, { attemptId: 'not-uuid' });
      expect(badBody.status).toBe(400);
      expectRussianMessage(badBody.data, 'битый attemptId');
    } finally {
      await deleteScenario(token, id).catch(() => undefined);
    }
  });

  test('семантическая проверка: близкий ответ — верно с feedback, далёкий — неверно', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);
    const marker = `${RUN_ID}-sem`;
    const draft = ownScenario(marker);
    const created = await createScenario(token, draft);
    expect(created.status).toBe(201);
    const id = track(created.data.id);

    try {
      setChunkGradeReply('ok');
      const close = await postAttempt(token, id, {
        attemptId: randomUUID(),
        bankAnswers: [
          { itemId: 'i1', answers: ['go', draft.uniqueChunk] },
          { itemId: 'i2', answers: ["doesn't"] },
        ],
        pickedChunks: ['c1', 'c2'],
        chunkAnswers: [
          { chunkId: 'c1', answer: 'semantically same alias' },
          { chunkId: 'c2', answer: 'at home' },
        ],
      });
      expect(close.status).toBe(201);
      const c1 = close.data.stages.chunk_gap.items
        .flatMap((item) => item.chunks)
        .find((chunk) => chunk.chunkId === 'c1')!;
      expect(c1.method, 'несовпавший ответ оценила модель').toBe('semantic');
      expect(c1.correct, 'close: true → верно').toBe(true);
      expect(c1.close).toBe(true);
      expect(c1.feedback, 'feedback модели доехал до разбора').toContain('Смысл передан верно');
      expect(close.data.correct, 'bank 3 + c1 1 + c2 exact 1').toBe(5);

      setChunkGradeReply('far');
      const far = await postAttempt(token, id, {
        attemptId: randomUUID(),
        bankAnswers: [
          { itemId: 'i1', answers: ['go', draft.uniqueChunk] },
          { itemId: 'i2', answers: ["doesn't"] },
        ],
        pickedChunks: ['c1', 'c2'],
        chunkAnswers: [
          { chunkId: 'c1', answer: `wrong-${marker}` },
          { chunkId: 'c2', answer: 'at home' },
        ],
      });
      expect(far.status).toBe(201);
      expect(far.data).toMatchObject({ correct: 4, total: 5, percent: 80 });
      const c1Far = far.data.stages.chunk_gap.items
        .flatMap((item) => item.chunks)
        .find((chunk) => chunk.chunkId === 'c1')!;
      expect(c1Far).toMatchObject({ method: 'semantic', correct: false, close: false });
      expect(c1Far.feedback).toContain('Смысл другой');
    } finally {
      await deleteScenario(token, id).catch(() => undefined);
    }
  });

  test('деградация LLM при chunk_grade — не 500: точная проверка работает, семантика честно недоступна', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);
    const marker = `${RUN_ID}-degrade`;
    const draft = ownScenario(marker);
    const created = await createScenario(token, draft);
    expect(created.status).toBe(201);
    const id = track(created.data.id);

    try {
      setChunkGradeReply('malformed');
      const res = await postAttempt(token, id, {
        attemptId: randomUUID(),
        bankAnswers: [
          { itemId: 'i1', answers: ['go', draft.uniqueChunk] },
          { itemId: 'i2', answers: ["doesn't"] },
        ],
        pickedChunks: ['c1', 'c2'],
        chunkAnswers: [
          { chunkId: 'c1', answer: 'some non exact answer' },
          { chunkId: 'c2', answer: 'at home' },
        ],
      });
      expect(res.status, 'деградация модели — 201, а не 500').toBe(201);
      expect(res.data.stages.chunk_gap.semanticUnavailable).toBe(true);
      const results = res.data.stages.chunk_gap.items.flatMap((item) => item.chunks);
      const c1 = results.find((chunk) => chunk.chunkId === 'c1')!;
      const c2 = results.find((chunk) => chunk.chunkId === 'c2')!;
      expect(c1).toMatchObject({ method: 'unavailable', correct: false, close: false });
      expect(c1.feedback, 'честное пояснение по-русски').toMatch(/недоступна|не ответила/i);
      expect(c2, 'точное совпадение работает без модели').toMatchObject({
        method: 'exact',
        correct: true,
      });
      expect(res.data).toMatchObject({ correct: 4, total: 5, percent: 80 });
    } finally {
      await deleteScenario(token, id).catch(() => undefined);
    }
  });
});

/** Сколько вызовов chunk_grade добавилось (по `hits`, без учёта фоновых). */
function chunkCallsDelta(before: number): number {
  return chunkGradeCalls() - before;
}

/* ═══════════════════════ побочные эффекты ═══════════════════════ */

test.describe('Сценарии: побочные эффекты (API)', () => {
  test('незнакомые чанки → словарь с контекстом, неверный ответ → error_events, темы в промпте репетитора', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(180_000);
    const marker = `${RUN_ID}-effects`;
    const draft = ownScenario(marker);
    const created = await createScenario(token, draft);
    expect(created.status).toBe(201);
    const id = track(created.data.id);

    try {
      setChunkGradeReply('far');
      const wrong = await postAttempt(token, id, {
        attemptId: randomUUID(),
        bankAnswers: [
          { itemId: 'i1', answers: ['wrong-bank', 'wrong-bank-2'] },
          { itemId: 'i2', answers: ['wrong-bank-3'] },
        ],
        pickedChunks: ['c1', 'c2'],
        chunkAnswers: [
          { chunkId: 'c1', answer: `wrong-${marker}` },
          { chunkId: 'c2', answer: 'at home' },
        ],
      });
      expect(wrong.status).toBe(201);

      // 1. Лексема с контекстом (перевод из чанка) — и карточки создаются механизмом словаря.
      const lexemes = await axios.get('/lexemes', {
        ...API,
        headers: authHeaders(token),
        params: { query: draft.uniqueChunk, limit: 20 },
      });
      expect(lexemes.status).toBe(200);
      const lexeme = (lexemes.data.items as Array<any>).find((item) => item.text === draft.uniqueChunk);
      expect(lexeme, 'отмеченный чанк появился в словаре').toBeTruthy();
      if (lexeme) createdLexemes.push(lexeme.id);
      expect(lexeme.context, 'контекст — предложение из сценария').toContain(draft.uniqueChunk);
      expect(lexeme.translation).toBe('уникальный чанк e2e');
      expect(lexeme.source).toBe('manual');
      // Карточки: слово с переводом получает две карточки (progress.reviews = 0, статус new).
      expect(lexeme.progress?.status).toBe('new');

      // 2. Неверный ответ chunk_gap — в журнале ошибок (source=scenario, тема лексика).
      const errors = await axios.get('/progress/errors', {
        ...API,
        headers: authHeaders(token),
        params: { limit: 100 },
      });
      expect(errors.status).toBe(200);
      const errorItems = errors.data.items as Array<any>;
      const event = errorItems.find(
        (item) => item.source === 'scenario' && item.excerpt === `wrong-${marker}`,
      );
      expect(event, 'неверный чанк попал в error_events').toBeTruthy();
      expect(event.correction).toBe(draft.uniqueChunk);
      expect(event.topic, 'одиночное слово → лексика').toBe('vocabulary');

      // 3. Темы последнего сценария видны в промпте репетитора.
      const session = await axios.post(
        '/sessions',
        { title: `Проверка промпта ${marker}` },
        { ...API, headers: authHeaders(token) },
      );
      expect(session.status).toBe(201);
      const sessionId = Number(session.data.id);
      try {
        const hitsBefore = fake.hits.length;
        const response = await fetch(`${API_URL}/sessions/${sessionId}/messages`, {
          method: 'POST',
          headers: {
            ...authHeaders(token),
            'content-type': 'application/json',
          },
          body: JSON.stringify({ content: 'Let us discuss my recent exercise.' }),
        });
        await response.text();
        const newHits = fake.hits.slice(hitsBefore);
        const chatHit = newHits.find(
          (hit) =>
            hit.text.includes(draft.title) && hit.text.includes(draft.uniqueChunk),
        );
        expect(chatHit, 'промпт занятия содержит название сценария и его чанк').toBeTruthy();
        expect(chatHit!.text, 'секция тем сценария в промпте').toContain(
          'Темы недавнего упражнения-сценария',
        );
      } finally {
        await axios.delete(`/sessions/${sessionId}`, { ...API, headers: authHeaders(token) }).catch(() => undefined);
      }

      // 4. Удаление сценария уносит его попытки — вклад в «План» исчезает.
      const statsWith = await getStats(token);
      const before = round1(Number(statsWith.days[statsWith.days.length - 1]?.byModule.exercises ?? 0));
      const removed = await deleteScenario(token, id);
      expect(removed.status).toBe(200);
      const statsAfter = await getStats(token);
      const after = round1(Number(statsAfter.days[statsAfter.days.length - 1]?.byModule.exercises ?? 0));
      expect(round1(before - after), 'удаление сценария уносит +3 попытки').toBe(3);
    } finally {
      await deleteScenario(token, id).catch(() => undefined);
    }
  });
});
