import { test, expect } from '../fixtures';
import axios from 'axios';
import { FAKE_LLM_SETUP_HINT, startFakeLlm, type FakeLlm, type FakePlanReply } from './helpers/fake-llm';

// Репетитор-планировщик (этап 8.2, `tasks/todo/08.2_planner_tutor.md`) —
// анкета «зачем вы учите язык», предложение плана моделью и дрейф-подсказка.
//
// Только API (axios против `E2E_API_URL`): контракт целиком живёт на бэкенде
// (`apps/backend/src/planner/`), браузер здесь не нужен — спек работает и при
// `E2E_USE_BROWSER=false`. Экран `/plan` с моками проверяет `planner-ui.spec.ts`.
//
// Что проверяем:
//   * закрытость: `GET/PATCH /planner/plan`, `POST /planner/plan/propose` (и
//     соседние ручки «Плана») без JWT — 401 (это личные данные владельца);
//   * `GET/PATCH /planner/plan` — форма ответа, частичность патча (`null` —
//     «стёр ответ»), валидация по-русски: чужая ступень CEFR, ступень без
//     режима «поднять уровень», прошедший срок, минуты вне 5..480, `focus` не
//     из списка, `kind` не из списка; `proposed` через `PATCH` не правится;
//   * `POST /planner/plan/propose` — по паттерну «фейковый провайдер» из
//     `essays.spec.ts`: валидный ответ модели сохраняется в `plan.proposed` и
//     возвращается, но **не меняет цель** (`GET /planner/goal` тот же); странные
//     числа доводятся до контракта `PATCH /goal` (0..500, сумма микса 100 по
//     пяти долям вместе с чтением, непустое «почему так»); невалидный JSON модели — деградация `502` с кодом
//     шлюза и русским текстом (никаких `500`); анкета пустая (`kind = null`) —
//     `400` с подсказкой; без фейкового провайдера модельные ветки **честно
//     пропускаются** (`FAKE_LLM_SETUP_HINT`), а деградация проверяется отдельно;
//   * `drift` в `GET /planner/stats` — `under`/`over`/`null` по документированному
//     правилу (`computeDrift`): цель 0 — `null`, дальше сверяем ответ с правилом
//     по тем же `days`, что вернул сервер (цель сама не меняется никогда).
//
// УБОРКА. Анкета и цель — настройки владельца, поэтому перед прогоном снимается
// их снимок (`beforeAll`) и возвращается в `afterAll` (а также в `finally`
// каждого теста, который их трогал). Не возвращается только `plan.proposed`:
// его пишет лишь `propose`, а отдельной ручки «стереть предложение» нет — это
// черновик последнего предложения, а не ответ владельца.
//
// Адреса и креды — как в `planner.spec.ts`. Для localhost прокси отключаем явно
// (иначе 503 от гейтвея в окружении агента).

const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

/** Список режимов цели (`planner.plan.ts`). */
const PLAN_KINDS = ['maintain', 'level_up'] as const;

/** Список приоритетов. */
const PLAN_FOCUSES = ['speaking', 'grammar', 'both'] as const;

/** Ступени CEFR (`CEFR_LADDER`) и заведомо чужая ступень. */
const CEFR_LADDER = ['A1', 'A2', 'B1', 'B1+', 'B2', 'C1', 'C2'] as const;
const UNKNOWN_LEVEL = 'C3';

/** Границы минут в день (`update-plan.dto.ts`). */
const MINUTES_MIN = 5;
const MINUTES_MAX = 480;

/** Границы дневной цели по интенсивности (`PATCH /goal`). */
const DAILY_INTENSITY_MAX = 500;

/** Допустимые исходы ручек модели без живого ключа (и с ним) — как в `essays.spec.ts`. */
const LLM_OK_OR_DEGRADED = [200, 429, 502, 503] as const;

/** Коды шлюза к модели. */
const LLM_ERROR_CODES = [
  'llm_unavailable',
  'llm_model_unavailable',
  'llm_budget_exceeded',
  'llm_invalid_json',
  'llm_paid_model_forbidden',
] as const;

/** Модули микса (`PLANNER_MIX_MODULES`): пять долей — с чтением (этап 9). */
const PLANNER_MIX_MODULES = ['cards', 'exercises', 'essays', 'chat', 'reading'] as const;
type MixModule = (typeof PLANNER_MIX_MODULES)[number];

/* ───────────────────────── типы ответов API ───────────────────────── */

interface Mix extends Record<MixModule, number> {}

interface PlannerProposal {
  dailyIntensity: number;
  mix: Mix;
  rationale: string;
  generatedAt: string;
}

interface PlannerPlan {
  kind: 'maintain' | 'level_up' | null;
  targetLevel?: string;
  deadline?: string;
  minutesPerDay?: number;
  focus: 'speaking' | 'grammar' | 'both' | null;
  proposed: PlannerProposal | null;
}

interface PlannerGoal {
  dailyIntensity: number;
  mix: Mix;
}

interface PlannerDay {
  date: string;
  intensity: number;
  seconds: number;
  byModule: Record<string, number>;
}

interface PlannerStats {
  today: { date: string; intensity: number; seconds: number; goalIntensity: number };
  goal: PlannerGoal;
  days: PlannerDay[];
  streak: number;
  daysWithoutStudy: number;
  opens: { week: number; today: number; streak: number };
  drift: 'under' | 'over' | null;
}

/* ───────────────────────── общие помощники ───────────────────────── */

let token: string;
let fake: FakeLlm;
/** Backend направлен на наш фейковый провайдер (см. `FAKE_LLM_SETUP_HINT`). */
let wired = false;
/** Снимок настроек владельца до прогона — возвращается в `afterAll`. */
let originalPlan: PlannerPlan | null = null;
let originalGoal: PlannerGoal | null = null;

async function getAdminToken(): Promise<string> {
  const res = await axios.post('/auth/login', { login: ADMIN_LOGIN, password: ADMIN_PASSWORD }, API);
  expect(res.status, 'POST /auth/login').toBe(200);
  expect(typeof res.data?.access_token).toBe('string');
  return res.data.access_token as string;
}

function authHeaders(value: string) {
  return { Authorization: `Bearer ${value}` };
}

async function getPlan(value: string): Promise<PlannerPlan> {
  const res = await axios.get<PlannerPlan>('/planner/plan', {
    ...API,
    headers: authHeaders(value),
  });
  expect(res.status, 'GET /planner/plan').toBe(200);
  return res.data as PlannerPlan;
}

function patchPlan(value: string, body: Record<string, unknown>) {
  return axios.patch('/planner/plan', body, { ...API, headers: authHeaders(value) });
}

function proposePlan(value: string) {
  return axios.post('/planner/plan/propose', {}, {
    ...API,
    headers: authHeaders(value),
    timeout: 90_000,
  });
}

async function getGoal(value: string): Promise<PlannerGoal> {
  const res = await axios.get<PlannerGoal>('/planner/goal', {
    ...API,
    headers: authHeaders(value),
  });
  expect(res.status, 'GET /planner/goal').toBe(200);
  return res.data as PlannerGoal;
}

function patchGoal(value: string, body: Record<string, unknown>) {
  return axios.patch('/planner/goal', body, { ...API, headers: authHeaders(value) });
}

async function getStats(value: string): Promise<PlannerStats> {
  const res = await axios.get<PlannerStats>('/planner/stats', {
    ...API,
    headers: authHeaders(value),
  });
  expect(res.status, 'GET /planner/stats').toBe(200);
  return res.data as PlannerStats;
}

/**
 * Текст ошибки одной строкой.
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

/** Сегодняшний день `YYYY-MM-DD` (UTC) — от него считаем «будущее» и «прошлое». */
function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Дата в будущем (запас в 60 дней — не зависит от часового пояса сервера). */
const FUTURE_DEADLINE = addDays(utcToday(), 60);

/** Дата в прошлом (10 дней назад — тот же запас). */
const PAST_DEADLINE = addDays(utcToday(), -10);

/** Сумма микса. */
function mixSum(mix: Mix): number {
  return PLANNER_MIX_MODULES.reduce((total, module) => total + Number(mix?.[module] ?? 0), 0);
}

/** Пустая анкета — «стёр ответы» одним `PATCH`. */
const EMPTY_ANSWERS = {
  kind: null,
  targetLevel: null,
  deadline: null,
  minutesPerDay: null,
  focus: null,
} as const;

/**
 * Заполненная анкета: «поднять уровень до B2 к будущему сроку, 20 минут в день,
 * важнее говорение». Одна на все модельные тесты — её же ждёт `propose`.
 */
const FILLED_ANSWERS = {
  kind: 'level_up',
  targetLevel: 'B2',
  deadline: FUTURE_DEADLINE,
  minutesPerDay: 20,
  focus: 'speaking',
} as const;

/**
 * Дрейф по документированному правилу (`computeDrift` в `planner.plan.ts`).
 *
 * Повторяем правило здесь намеренно: тест сверяет **ответ сервера** с
 * контрактом, а не подглядывает в его реализацию. Пороги — те же: ≥5 из 7 дней
 * ниже половины цели → `under`, выше полутора целей → `over`; цель 0 → `null`.
 */
function expectedDrift(days: PlannerDay[], goalIntensity: number): 'under' | 'over' | null {
  if (!Number.isFinite(goalIntensity) || goalIntensity <= 0) return null;
  let under = 0;
  let over = 0;
  for (const day of days) {
    if (day.intensity < goalIntensity * 0.5) under += 1;
    if (day.intensity > goalIntensity * 1.5) over += 1;
  }
  if (under >= 5) return 'under';
  if (over >= 5) return 'over';
  return null;
}

/** Вернуть анкету и цель к снимку до прогона (ошибки уборки не маскируют падение). */
async function restoreOwner(): Promise<void> {
  if (!token) return;
  try {
    if (originalPlan) {
      await patchPlan(token, {
        kind: originalPlan.kind,
        targetLevel: originalPlan.targetLevel ?? null,
        deadline: originalPlan.deadline ?? null,
        minutesPerDay: originalPlan.minutesPerDay ?? null,
        focus: originalPlan.focus,
      });
    }
  } catch {
    // Уборка не должна маскировать настоящую причину падения.
  }
  try {
    if (originalGoal) {
      await patchGoal(token, {
        dailyIntensity: originalGoal.dailyIntensity,
        mix: originalGoal.mix,
      });
    }
  } catch {
    // То же.
  }
}

/**
 * Переключить ответ фейка на предложение плана.
 *
 * Стенд слушает один порт из `LLM_BASE_URL`, поэтому сценарий меняется у того же
 * фейка (`setPlanReply`), а не перезапуском сервера.
 */
function setPlanReply(reply: FakePlanReply): void {
  fake?.setPlanReply(reply);
}

test.beforeAll(async () => {
  fake = await startFakeLlm(undefined, { planReply: 'ok' });
  token = await getAdminToken();

  // Снимок настроек владельца: анкета и цель — его данные, прогон их возвращает.
  originalPlan = await getPlan(token);
  originalGoal = await getGoal(token);

  // Проба: направлен ли стенд на фейковый провайдер. Заполняем анкету, просим
  // предложение и смотрим, дошёл ли вызов до нашего фейка; ответы потом вернёт
  // `afterAll`/`restoreOwner`.
  await patchPlan(token, FILLED_ANSWERS);
  await proposePlan(token);
  wired = fake.count('planner-plan') > 0;
  await restoreOwner();
});

test.afterAll(async () => {
  try {
    await restoreOwner();
  } finally {
    await fake?.close();
  }
});

/* ═══════════════════════ закрытость (API) ═══════════════════════ */

test.describe('Репетитор-планировщик: закрытость (API)', () => {
  test('без JWT ни одна ручка не отвечает: анкета и цель — личные данные', async () => {
    const requests = [
      { method: 'get', path: '/planner/plan' },
      { method: 'patch', path: '/planner/plan' },
      { method: 'post', path: '/planner/plan/propose' },
      { method: 'get', path: '/planner/goal' },
      { method: 'patch', path: '/planner/goal' },
      { method: 'get', path: '/planner/stats' },
    ] as const;

    for (const request of requests) {
      const res =
        request.method === 'get'
          ? await axios.get(request.path, API)
          : request.method === 'patch'
            ? await axios.patch(request.path, {}, API)
            : await axios.post(request.path, {}, API);

      expect(res.status, `${request.method.toUpperCase()} ${request.path} без JWT`).toBe(401);
      expect(JSON.stringify(res.data ?? ''), 'тело 401 не раскрывает данные анкеты').not.toContain(
        '"kind"',
      );
    }
  });
});

/* ═══════════════════════ анкета (API) ═══════════════════════ */

test.describe('Анкета «зачем вы учите язык»: GET/PATCH /api/planner/plan', () => {
  test.afterEach(async () => {
    await restoreOwner();
  });

  test('GET отдаёт анкету целиком: kind, focus, proposed; битых значений нет', async () => {
    const plan = await getPlan(token);

    expect(plan, 'ответ — объект анкеты').toBeTruthy();
    expect(Object.keys(plan), 'в ответе есть режим, приоритет и предложение').toEqual(
      expect.arrayContaining(['kind', 'focus', 'proposed']),
    );
    expect(
      plan.kind === null || (PLAN_KINDS as readonly string[]).includes(plan.kind),
      `kind — из списка или null (пришло ${String(plan.kind)})`,
    ).toBe(true);
    expect(
      plan.focus === null || (PLAN_FOCUSES as readonly string[]).includes(plan.focus),
      `focus — из списка или null (пришло ${String(plan.focus)})`,
    ).toBe(true);

    if (plan.targetLevel !== undefined) {
      expect(
        (CEFR_LADDER as readonly string[]).includes(plan.targetLevel),
        'ступень — из CEFR_LADDER',
      ).toBe(true);
      expect(plan.kind, 'ступень бывает только при «поднять уровень»').toBe('level_up');
    }
    if (plan.deadline !== undefined) {
      expect(plan.deadline, 'срок — дата YYYY-MM-DD').toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    if (plan.minutesPerDay !== undefined) {
      expect(Number.isInteger(plan.minutesPerDay), 'минуты — целое').toBe(true);
      expect(plan.minutesPerDay).toBeGreaterThanOrEqual(MINUTES_MIN);
      expect(plan.minutesPerDay).toBeLessThanOrEqual(MINUTES_MAX);
    }

    if (plan.proposed !== null) {
      expect(typeof plan.proposed.dailyIntensity, 'в предложении есть нагрузка').toBe('number');
      expect(mixSum(plan.proposed.mix), 'микс предложения в сумме 100').toBe(100);
      expect(
        Object.keys(plan.proposed.mix).sort(),
        'в миксе предложения — все пять долей (с чтением)',
      ).toEqual([...PLANNER_MIX_MODULES].sort());
      expect(String(plan.proposed.rationale).trim().length, '«почему так» не пустое').toBeGreaterThan(0);
      expect(typeof plan.proposed.generatedAt, 'время сборки').toBe('string');
    }
  });

  test('PATCH частичный: ответы сохраняются, не присланные поля остаются, null стирает', async () => {
    // 1. Заполняем анкету целиком.
    const filled = await patchPlan(token, FILLED_ANSWERS);
    expect(filled.status, 'PATCH /planner/plan (полная анкета)').toBe(200);
    expect(filled.data, 'ответ — сохранённая анкета').toMatchObject({
      kind: 'level_up',
      targetLevel: 'B2',
      deadline: FUTURE_DEADLINE,
      minutesPerDay: 20,
      focus: 'speaking',
    });

    // 2. Частичный патч: меняем только приоритет — остальное на месте.
    const partial = await patchPlan(token, { focus: 'grammar' });
    expect(partial.status, 'PATCH только focus').toBe(200);
    expect(partial.data).toMatchObject({
      kind: 'level_up',
      targetLevel: 'B2',
      deadline: FUTURE_DEADLINE,
      minutesPerDay: 20,
      focus: 'grammar',
    });

    // 3. Сохранённое видно в GET (анкета — в `settings`, а не в памяти запроса).
    const stored = await getPlan(token);
    expect(stored).toMatchObject({
      kind: 'level_up',
      targetLevel: 'B2',
      minutesPerDay: 20,
      focus: 'grammar',
    });

    // 4. Смена режима на «поддерживать» убирает ступень: «поддерживать B2» —
    // не ответ, а путаница (и сервер такую анкету отвергает).
    const maintain = await patchPlan(token, { kind: 'maintain' });
    expect(maintain.status, 'PATCH kind=maintain').toBe(200);
    expect(maintain.data.kind).toBe('maintain');
    expect(maintain.data.targetLevel, 'ступень при «поддерживать» не сохраняется').toBeUndefined();

    // 5. `null` — осознанное «стёр ответ»: анкета возвращается к дефолту.
    const cleared = await patchPlan(token, EMPTY_ANSWERS);
    expect(cleared.status, 'PATCH с null во всех полях').toBe(200);
    expect(cleared.data).toMatchObject({ kind: null, focus: null });
    expect(cleared.data.targetLevel).toBeUndefined();
    expect(cleared.data.deadline).toBeUndefined();
    expect(cleared.data.minutesPerDay).toBeUndefined();
  });

  test('валидация анкеты: 400 с русским сообщением на каждое нарушение', async () => {
    // Чужая ступень CEFR.
    const unknownLevel = await patchPlan(token, { kind: 'level_up', targetLevel: UNKNOWN_LEVEL });
    expect(unknownLevel.status, 'targetLevel=C3').toBe(400);
    expectRussianMessage(unknownLevel.data, 'targetLevel=C3');

    // Ступень без режима «поднять уровень».
    await patchPlan(token, { kind: 'maintain', targetLevel: null });
    const levelWithoutMode = await patchPlan(token, { targetLevel: 'B2' });
    expect(levelWithoutMode.status, 'targetLevel при kind=maintain').toBe(400);
    expect(levelWithoutMode.data.code, 'код ошибки про сочетание полей').toBe(
      'planner_plan_target_level',
    );
    expectRussianMessage(levelWithoutMode.data, 'targetLevel при kind=maintain');

    // Прошедший срок.
    const pastDeadline = await patchPlan(token, { deadline: PAST_DEADLINE });
    expect(pastDeadline.status, 'deadline в прошлом').toBe(400);
    expect(pastDeadline.data.code, 'код ошибки про срок').toBe('planner_plan_deadline');
    expectRussianMessage(pastDeadline.data, 'deadline в прошлом');

    // Срок не в формате даты.
    const brokenDeadline = await patchPlan(token, { deadline: '15.03.2026' });
    expect(brokenDeadline.status, 'deadline не YYYY-MM-DD').toBe(400);
    expectRussianMessage(brokenDeadline.data, 'deadline не YYYY-MM-DD');

    // Минуты вне границ 5..480: меньше минимума, больше максимума, дробные.
    for (const minutes of [MINUTES_MIN - 1, MINUTES_MAX + 1, 20.5]) {
      const bad = await patchPlan(token, { minutesPerDay: minutes });
      expect(bad.status, `minutesPerDay=${minutes}`).toBe(400);
      expectRussianMessage(bad.data, `minutesPerDay=${minutes}`);
    }

    // Приоритет не из списка.
    const badFocus = await patchPlan(token, { focus: 'reading' });
    expect(badFocus.status, 'focus=reading').toBe(400);
    expectRussianMessage(badFocus.data, 'focus=reading');

    // Режим не из списка.
    const badKind = await patchPlan(token, { kind: 'grow' });
    expect(badKind.status, 'kind=grow').toBe(400);
    expectRussianMessage(badKind.data, 'kind=grow');

    // После отказов анкета осталась корректной (валидация не пишет мусор).
    const plan = await getPlan(token);
    expect(
      plan.kind === null || (PLAN_KINDS as readonly string[]).includes(plan.kind),
      'после отказов kind остался валидным',
    ).toBe(true);
  });

  test('proposed через PATCH не правится: предложение пишет только модель', async () => {
    const before = await getPlan(token);

    const res = await patchPlan(token, {
      focus: 'both',
      proposed: {
        dailyIntensity: 1,
        mix: { cards: 100, exercises: 0, essays: 0, chat: 0, reading: 0 },
        rationale: 'подделка руками',
        generatedAt: '2026-01-01T00:00:00.000Z',
      },
    });

    expect(res.status, 'лишнее поле не ломает запрос (whitelist)').toBe(200);
    expect(res.data.focus, 'присланный приоритет применился').toBe('both');
    expect(res.data.proposed, 'предложение через PATCH не изменилось').toEqual(before.proposed);
  });
});

/* ═══════════════════════ предложение плана (API + фейк) ═══════════════════════ */

test.describe('Предложение плана: POST /api/planner/plan/propose', () => {
  test.beforeEach(async () => {
    // Модельные тесты переключают ответ фейка под свой сценарий; к началу
    // каждого теста возвращаем «как у настоящей модели».
    setPlanReply('ok');
  });

  test.afterEach(async () => {
    await restoreOwner();
  });

  test('пустая анкета (kind = null) → 400 с русской подсказкой, модель не зовётся', async () => {
    test.setTimeout(60_000);

    const cleared = await patchPlan(token, EMPTY_ANSWERS);
    expect(cleared.status, 'стереть анкету').toBe(200);
    expect(cleared.data.kind).toBeNull();

    const hitsBefore = fake?.count('planner-plan') ?? 0;
    const res = await proposePlan(token);

    expect(res.status, 'propose без ответа на анкету').toBe(400);
    expect(res.data.code, 'код ошибки').toBe('planner_plan_empty');
    expectRussianMessage(res.data, 'propose без анкеты');
    expect(fake?.count('planner-plan') ?? 0, 'модель не звали').toBe(hitsBefore);
  });

  test('без модели ручка деградирует в 503-семейство, а не падает 500', async () => {
    test.skip(wired, 'стенд направлен на фейковый провайдер — эта ветка не воспроизводится');
    test.setTimeout(120_000);

    const filled = await patchPlan(token, FILLED_ANSWERS);
    expect(filled.status, 'анкета заполнена').toBe(200);

    const before = await getPlan(token);
    const res = await proposePlan(token);

    expect(
      LLM_OK_OR_DEGRADED as readonly number[],
      `propose вернул ${res.status}: ${JSON.stringify(res.data).slice(0, 300)}`,
    ).toContain(res.status);

    if (res.status !== 200) {
      expect(LLM_ERROR_CODES as readonly string[]).toContain(String(res.data.code));
      expectRussianMessage(res.data, 'деградация propose');
      // Анкета цела: ответы владельца не потерялись из-за отказа модели.
      const after = await getPlan(token);
      expect(after.kind, 'ответы анкеты остались').toBe('level_up');
      expect(after.proposed, 'предложения нет — прежнее не тронуто').toEqual(before.proposed);
    }
  });

  test('валидный ответ модели сохраняется в proposed и НЕ меняет цель', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);

    const filled = await patchPlan(token, FILLED_ANSWERS);
    expect(filled.status, 'анкета заполнена').toBe(200);

    const goalBefore = await getGoal(token);
    const res = await proposePlan(token);

    expect(res.status, 'propose с фейковой моделью отвечает 200').toBe(200);

    const proposal = res.data as PlannerProposal;
    expect(proposal.dailyIntensity, 'нагрузка — из ответа фейка').toBe(40);
    expect(proposal.mix, 'доли пяти разделов — из ответа фейка (с чтением)').toEqual({
      cards: 35,
      exercises: 25,
      essays: 15,
      chat: 15,
      reading: 10,
    });
    expect(mixSum(proposal.mix), 'сумма микса ровно 100').toBe(100);
    expect(String(proposal.rationale).trim().length, '«почему так» не пустое').toBeGreaterThan(0);
    expect(String(proposal.rationale), '«почему так» по-русски').toMatch(/[А-Яа-яЁё]/);
    expect(
      Number.isNaN(Date.parse(proposal.generatedAt)),
      'generatedAt — корректная дата ISO',
    ).toBe(false);

    // Предложение сохранено в анкете — карточка остаётся до следующего.
    const plan = await getPlan(token);
    expect(plan.proposed, 'proposed сохранён в settings.planner.plan').toEqual(proposal);
    expect(plan.kind, 'ответы анкеты на месте').toBe('level_up');

    // Главное правило: предложение — черновик, цель сама не меняется.
    const goalAfter = await getGoal(token);
    expect(goalAfter, 'цель после propose не изменилась').toEqual(goalBefore);
  });

  test('странные числа модели доводятся до контракта PATCH /goal', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);

    setPlanReply('out-of-bounds');
    await patchPlan(token, FILLED_ANSWERS);

    const res = await proposePlan(token);
    expect(res.status, 'propose с числами вне границ всё равно 200').toBe(200);

    const proposal = res.data as PlannerProposal;
    expect(proposal.dailyIntensity, 'нагрузка 900 прижата к 500').toBe(DAILY_INTENSITY_MAX);
    expect(mixSum(proposal.mix), 'сумма микса доведена до 100').toBe(100);
    expect(
      Object.keys(proposal.mix).sort(),
      'четырёхдольный ответ модели добит чтением до пяти долей',
    ).toEqual([...PLANNER_MIX_MODULES].sort());
    for (const module of PLANNER_MIX_MODULES) {
      expect(Number.isInteger(proposal.mix[module]), `доля ${module} — целая`).toBe(true);
      expect(proposal.mix[module]).toBeGreaterThanOrEqual(0);
      expect(proposal.mix[module]).toBeLessThanOrEqual(100);
    }
    expect(String(proposal.rationale).trim().length, 'пустое «почему так» заменено текстом').toBeGreaterThan(
      0,
    );
    expect(String(proposal.rationale), 'замена — по-русски').toMatch(/[А-Яа-яЁё]/);

    // Такой черновик сохраняется существующим `PATCH /goal` без ручной правки.
    const saved = await patchGoal(token, {
      dailyIntensity: proposal.dailyIntensity,
      mix: proposal.mix,
    });
    expect(saved.status, 'черновик из предложения проходит PATCH /goal').toBe(200);
  });

  test('невалидный JSON модели — деградация 502 с кодом шлюза, без 500', async () => {
    test.skip(!wired, FAKE_LLM_SETUP_HINT);
    test.setTimeout(120_000);

    setPlanReply('malformed');
    await patchPlan(token, FILLED_ANSWERS);

    const before = await getPlan(token);
    const res = await proposePlan(token);

    expect(res.status, 'модель вернула не JSON — не 500').not.toBe(500);
    expect(res.status, 'ответ не по формату — 502').toBe(502);
    expect(res.data.code, 'код шлюза').toBe('llm_invalid_json');
    expectRussianMessage(res.data, 'невалидный JSON модели');

    // Прежнее предложение и ответы анкеты не пострадали.
    const after = await getPlan(token);
    expect(after.kind, 'ответы анкеты целы').toBe('level_up');
    expect(after.proposed, 'прежнее предложение не затёрто').toEqual(before.proposed);
  });
});

/* ═══════════════════════ дрейф в stats (API) ═══════════════════════ */

test.describe('Дрейф цели в GET /api/planner/stats', () => {
  test.afterEach(async () => {
    await restoreOwner();
  });

  test('drift — under/over/null по правилу: цель 0 → null, иначе сверка с days', async () => {
    test.setTimeout(120_000);

    // 1. Цель не задана — подсказки нет (подсказывать «не добираешь» нечего).
    const noGoal = await patchGoal(token, {
      dailyIntensity: 0,
      mix: { cards: 0, exercises: 0, essays: 0, chat: 0, reading: 0 },
    });
    expect(noGoal.status, 'цель 0 (не задана)').toBe(200);
    const quiet = await getStats(token);
    expect(quiet.drift, 'без цели дрейфа нет').toBeNull();

    // 2. Большая цель (500): дни владельца заведомо ниже половины — `under`.
    const highGoal = await patchGoal(token, { dailyIntensity: DAILY_INTENSITY_MAX });
    expect(highGoal.status, 'цель 500').toBe(200);
    const under = await getStats(token);
    expect(under.days.length, 'неделя — ровно 7 дней').toBe(7);
    expect(under.drift, 'ответ совпадает с правилом по его же days').toBe(
      expectedDrift(under.days, under.today.goalIntensity),
    );
    if (under.days.every((day) => day.intensity < DAILY_INTENSITY_MAX * 0.5)) {
      expect(under.drift, 'при цели 500 и тихой неделе — «великоват»').toBe('under');
    }

    // 3. Крошечная цель (1 балл): «маловат» там, где дни перевыполняют её в
    // полтора раза. Точный ответ зависит от активности владельца, поэтому
    // сверяем с правилом, а не с гипотезой о его неделе.
    const tinyGoal = await patchGoal(token, { dailyIntensity: 1 });
    expect(tinyGoal.status, 'цель 1').toBe(200);
    const over = await getStats(token);
    expect(over.drift, 'ответ совпадает с правилом по его же days').toBe(
      expectedDrift(over.days, over.today.goalIntensity),
    );
    expect(['under', 'over', null], 'drift — из контракта').toContain(over.drift);

    // 4. Дрейф — только подсказка: цель после чтения статистики не изменилась.
    const goalAfter = await getGoal(token);
    expect(goalAfter.dailyIntensity, 'цель не меняется автоматически').toBe(1);
  });
});
