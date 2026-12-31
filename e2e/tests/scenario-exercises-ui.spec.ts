import { test, expect } from '../fixtures';
import type { Locator, Page } from '@playwright/test';

// Конструктор сценария упражнения (D32, этап 10.3) — UI-контур:
//   * `/exercises`: кнопка «Конструктор», секция «Сценарии», удаление в UModal;
//   * `/exercises/constructor`: выбор учебникового упражнения как источника
//     предложений → «Собрать» (`POST /propose`, стаб) → предпросмотр → правка
//     названия → «Сохранить сценарий» (`POST /`, стаб) → `/exercises/scenario/:id`;
//   * ошибка модели на `/propose` — русский текст + «Повторить», поля целы;
//   * `/exercises/scenario/:id`: шаг 1 bank_fill (тап «слово → пропуск»),
//     шаг 2 chunk_pick (все отмечены по умолчанию, тап снимает), шаг 3 chunk_gap
//     (ввод), один `POST /:id/attempt` с `attemptId`, разбор с семантической
//     оценкой и итог «Верно N из M · P%», «Ещё раз» (новый attemptId),
//     ошибка сети — повтор с тем же `attemptId`;
//   * 390 — без горизонтального скролла.
//
// Все ручки `/api/scenario-exercises*` и `/api/textbook-exercises*` подменяются
// `page.route`-стабами (как `textbook-exercises-ui.spec.ts`): прогон не пишет в
// БД владельца и не зовёт модель. Переходы — клиентские (из `/` по рейлу), иначе
// `useAsyncData` выполнится на сервере Nuxt и стаб не увидит запрос.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

/* ───────────────────────── стабы: данные ───────────────────────── */

const DRAFT_TITLE = 'Чанки: подстановка и ввод';
const DRAFT_DESCRIPTION =
  'Сначала вставляем слова из банка, затем отмечаем незнакомые чанки и вводим их по памяти.';

const DRAFT_STAGES = [
  {
    type: 'bank_fill',
    instruction: 'Вставьте пропущенные слова из банка.',
    bank: ['look forward to', 'take part', 'relax'],
  },
  { type: 'chunk_pick', instruction: 'Отметьте незнакомые чанки.' },
  { type: 'chunk_gap', instruction: 'Впишите отмеченные чанки по памяти.' },
];

const DRAFT_ITEMS = [
  {
    id: 'i1',
    text: 'I look forward to the weekend.',
    segments: ['I ', ' the weekend.'],
    answers: ['look forward to'],
    chunks: [
      { id: 'c1', text: 'look forward to', translation: 'с нетерпением ждать', start: 2, end: 17 },
      { id: 'c2', text: 'the weekend', translation: 'выходные', start: 18, end: 29 },
    ],
  },
  {
    id: 'i2',
    text: 'She is going to take part in the concert.',
    segments: ['She is going to ', ' in the concert.'],
    answers: ['take part'],
    chunks: [
      { id: 'c3', text: 'going to', translation: 'собираться что-то сделать', start: 7, end: 15 },
      { id: 'c4', text: 'take part', translation: 'принимать участие', start: 16, end: 25 },
    ],
  },
];

const DRAFT = {
  title: DRAFT_TITLE,
  description: DRAFT_DESCRIPTION,
  stages: DRAFT_STAGES,
  items: DRAFT_ITEMS,
};

function scenarioView(id: number, title = DRAFT_TITLE) {
  return {
    id,
    title,
    description: DRAFT_DESCRIPTION,
    stages: DRAFT_STAGES,
    items: DRAFT_ITEMS.map((item) => ({
      id: item.id,
      text: item.text,
      segments: item.segments,
      chunks: item.chunks.map(({ id: chunkId, text, start, end }) => ({
        id: chunkId,
        text,
        start,
        end,
      })),
    })),
  };
}

const TEXTBOOK_ID = 901;
const TEXTBOOK_SUMMARY = {
  id: TEXTBOOK_ID,
  title: 'Murphy Unit 5: present simple',
  source: 'Murphy Unit 5',
  instruction: 'Вставьте глагол.',
  kind: 'bank',
  itemsCount: 1,
  blanksCount: 1,
  attemptsCount: 0,
  bestPercent: null,
  lastAttemptAt: null,
};
const TEXTBOOK_VIEW = {
  id: TEXTBOOK_ID,
  title: TEXTBOOK_SUMMARY.title,
  source: 'Murphy Unit 5',
  instruction: 'Вставьте глагол.',
  kind: 'bank',
  bank: ['go', 'goes'],
  items: [{ id: 'i1', segments: ['I ', ' to school every day.'] }],
};

const SCENARIO_ID = 7010;
function scenarioSummary(id = SCENARIO_ID, title = 'Чанки на выходные') {
  return {
    id,
    title,
    description: 'Подстановка, выбор чанков и ввод по памяти.',
    stages: ['bank_fill', 'chunk_pick', 'chunk_gap'],
    itemsCount: 2,
    chunksCount: 4,
    attemptsCount: 2,
    bestPercent: 80,
    lastAttemptAt: '2026-12-20T10:00:00.000Z',
  };
}

/* ───────────────────────── помощники браузера ───────────────────────── */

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
    throw new Error(`Страница ${page.url()} не гидрировалась за ${timeout} мс`);
  }
}

async function loginInBrowser(page: Page) {
  await page.goto(`${BASE_URL}/login`);
  await page.getByPlaceholder('admin').waitFor({ state: 'visible', timeout: 10_000 });
  await waitForHydration(page);
  await page.getByPlaceholder('admin').fill(ADMIN_LOGIN);
  await page.getByPlaceholder('••••••••').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL(/\/admin$/, { timeout: 15_000 });
}

async function hideDevOverlay(page: Page) {
  await page.addStyleTag({
    content:
      '[data-vue-devtools], devframes-onboard, #devframes-onboard, .devframes-onboard, .devframes-onboard-panel, ' +
      'nuxt-error-overlay-badge, [data-my-bad] { display: none !important; }',
  });
}

function railNav(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Разделы приложения' });
}

async function openDashboard(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await loginInBrowser(page);
  await page.goto(`${BASE_URL}/`);
  await waitForHydration(page);
  await hideDevOverlay(page);
}

async function openExercisesDesktop(page: Page) {
  await railNav(page).getByRole('link', { name: 'Упражнения', exact: true }).click();
  await page.waitForURL(/\/exercises$/, { timeout: 15_000 });
  await waitForHydration(page);
}

async function openExercisesMobile(page: Page) {
  const burger = page.locator('[aria-controls="app-rail"]');
  await expect(burger).toBeVisible({ timeout: 20_000 });
  await burger.click();
  const link = railNav(page).getByRole('link', { name: 'Упражнения', exact: true });
  await expect(link).toBeVisible({ timeout: 10_000 });
  await link.click();
  await page.waitForURL(/\/exercises$/, { timeout: 15_000 });
  await waitForHydration(page);
}

async function expectNoHorizontalOverflow(page: Page, main: Locator, label: string) {
  const doc = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(doc.scrollWidth, `${label}: горизонтального скролла страницы нет`).toBeLessThanOrEqual(
    doc.clientWidth + 1,
  );
  const overflow = await main.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(overflow.scrollWidth, `${label}: контент не шире <main>`).toBeLessThanOrEqual(
    overflow.clientWidth + 1,
  );
}

function normalizeAnswer(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ');
}

/* ───────────────────────── стабы API ───────────────────────── */

type StubReply = { status: number; json: unknown };
type AttemptReply = StubReply | { abort: true };

interface AttemptBody {
  attemptId: string;
  bankAnswers: Array<{ itemId: string; answers: string[] }>;
  pickedChunks: string[];
  chunkAnswers: Array<{ chunkId: string; answer: string }>;
}

interface Calls {
  textbookList: number;
  textbookView: number[];
  scenarioList: number;
  proposes: Array<{ description: string; material: string }>;
  creates: Array<any>;
  scenarioViews: number[];
  attempts: AttemptBody[];
  deletes: number[];
}

interface StubOptions {
  textbookList?: unknown[];
  textbookView?: (id: number) => StubReply;
  scenarioList?: Array<any>;
  propose?: (body: { description: string; material: string }) => StubReply;
  create?: (body: any) => StubReply;
  scenarioView?: (id: number) => StubReply;
  attempt?: (body: AttemptBody) => AttemptReply;
  removeScenario?: (id: number) => StubReply;
}

async function stubApi(page: Page, options: StubOptions): Promise<Calls> {
  const calls: Calls = {
    textbookList: 0,
    textbookView: [],
    scenarioList: 0,
    proposes: [],
    creates: [],
    scenarioViews: [],
    attempts: [],
    deletes: [],
  };

  await page.route(
    (url) => url.pathname === '/api/textbook-exercises',
    (route) => {
      calls.textbookList += 1;
      return route.fulfill({ status: 200, json: { items: options.textbookList ?? [] } as any });
    },
  );

  await page.route(
    (url) => /^\/api\/textbook-exercises\/\d+$/.test(url.pathname),
    (route) => {
      const id = Number(new URL(route.request().url()).pathname.split('/').pop());
      calls.textbookView.push(id);
      const reply = options.textbookView?.(id) ?? {
        status: 200,
        json: TEXTBOOK_VIEW,
      };
      return route.fulfill({ status: reply.status, json: reply.json as any });
    },
  );

  await page.route(
    (url) => url.pathname === '/api/scenario-exercises',
    (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        calls.creates.push(body);
        const reply = options.create?.(body) ?? {
          status: 201,
          json: { id: SCENARIO_ID + 1, ...body },
        };
        return route.fulfill({ status: reply.status, json: reply.json as any });
      }
      calls.scenarioList += 1;
      return route.fulfill({
        status: 200,
        json: { items: options.scenarioList ?? [] } as any,
      });
    },
  );

  await page.route(
    (url) => url.pathname === '/api/scenario-exercises/propose',
    (route) => {
      const body = route.request().postDataJSON();
      calls.proposes.push(body);
      const reply = options.propose?.(body) ?? { status: 200, json: DRAFT };
      return route.fulfill({ status: reply.status, json: reply.json as any });
    },
  );

  await page.route(
    (url) => /^\/api\/scenario-exercises\/\d+\/attempt$/.test(url.pathname),
    (route) => {
      const id = Number(new URL(route.request().url()).pathname.split('/')[3]);
      const body = route.request().postDataJSON() as AttemptBody;
      calls.attempts.push(body);
      const reply = options.attempt?.(body) ?? { status: 500, json: { message: 'attempt stub' } };
      if ('abort' in reply) return route.abort('failed');
      return route.fulfill({ status: reply.status, json: reply.json as any });
    },
  );

  await page.route(
    (url) => /^\/api\/scenario-exercises\/\d+$/.test(url.pathname),
    (route) => {
      const id = Number(new URL(route.request().url()).pathname.split('/').pop());
      if (route.request().method() === 'DELETE') {
        calls.deletes.push(id);
        const reply = options.removeScenario?.(id) ?? { status: 200, json: { ok: true, id } };
        return route.fulfill({ status: reply.status, json: reply.json as any });
      }
      calls.scenarioViews.push(id);
      const reply = options.scenarioView?.(id) ?? {
        status: 200,
        json: scenarioView(id),
      };
      return route.fulfill({ status: reply.status, json: reply.json as any });
    },
  );

  return calls;
}

/* ───────────────────────── стаб попытки сценария ───────────────────────── */

const BANK_EXPECTED: Record<string, string[]> = {
  i1: ['look forward to'],
  i2: ['take part'],
};
const CHUNK_EXPECTED: Record<string, { itemId: string; expected: string }> = {
  c1: { itemId: 'i1', expected: 'look forward to' },
  c2: { itemId: 'i1', expected: 'the weekend' },
  c3: { itemId: 'i2', expected: 'going to' },
  c4: { itemId: 'i2', expected: 'take part' },
};

/**
 * Ответ сервера на попытку: bank_fill и chunk_gap считаются по телу браузера;
 * для несовпавших чанков — семантическая оценка («take in» — неверно, прочие
 * несовпадения — верно), чтобы проверить показ feedback и методов.
 */
function gradeAttempt(body: AttemptBody) {
  let correct = 0;
  let total = 0;

  const bankItems = Object.entries(BANK_EXPECTED).map(([itemId, expected]) => {
    const submitted = body.bankAnswers.find((entry) => entry.itemId === itemId)?.answers ?? [];
    const answers = expected.map((expectedAnswer, index) => {
      const given = String(submitted[index] ?? '').trim();
      const isCorrect = normalizeAnswer(given) === normalizeAnswer(expectedAnswer);
      total += 1;
      if (isCorrect) correct += 1;
      return { index, given, correct: isCorrect, expected: expectedAnswer };
    });
    return { itemId, correct: answers.every((answer) => answer.correct), answers };
  });

  const picked = ['c1', 'c2', 'c3', 'c4'].filter((id) => body.pickedChunks.includes(id));
  const byItem = new Map<string, any[]>();
  for (const chunkId of picked) {
    const meta = CHUNK_EXPECTED[chunkId];
    const given = String(
      body.chunkAnswers.find((entry) => entry.chunkId === chunkId)?.answer ?? '',
    ).trim();
    total += 1;
    let correctChunk = false;
    let method: 'exact' | 'semantic' | 'empty' = 'empty';
    let close = false;
    let feedback = '';
    if (!given) {
      feedback = 'Ответ пустой — чанк не введён.';
    } else if (normalizeAnswer(given) === normalizeAnswer(meta.expected)) {
      correctChunk = true;
      method = 'exact';
      close = true;
      feedback = 'Точное совпадение — модель не понадобилась.';
    } else {
      method = 'semantic';
      close = given.toLowerCase() !== 'take in';
      correctChunk = close;
      feedback = close
        ? 'Смысл передан верно: синоним подходит по значению в этом предложении.'
        : 'Смысл другой: это не тот чанк — вспомните, как он звучал в предложении.';
    }
    if (correctChunk) correct += 1;
    const list = byItem.get(meta.itemId) ?? [];
    list.push({
      chunkId,
      itemId: meta.itemId,
      expected: meta.expected,
      given,
      correct: correctChunk,
      method,
      close,
      feedback,
    });
    byItem.set(meta.itemId, list);
  }

  return {
    attemptId: body.attemptId,
    correct,
    total,
    percent: total === 0 ? 0 : Math.round((correct / total) * 100),
    stages: {
      bank_fill: { items: bankItems },
      chunk_pick: { pickedChunks: picked },
      chunk_gap: {
        items: [...byItem.entries()].map(([itemId, chunks]) => ({ itemId, chunks })),
        semanticUnavailable: false,
      },
    },
  };
}

/* ───────────────────────── UI-помощники ───────────────────────── */

async function openConstructorFromExercises(page: Page) {
  await page.getByRole('main').getByRole('link', { name: 'Конструктор' }).click();
  await page.waitForURL(/\/exercises\/constructor$/, { timeout: 15_000 });
  await waitForHydration(page);
}

async function fillConstructor(page: Page, description: string, material: string) {
  const main = page.getByRole('main');
  await main.getByPlaceholder('Опишите методику словами').fill(description);
  await main.getByPlaceholder('Вставьте предложения или текст для упражнения').fill(material);
}

/** Пройти шаг 1 (банк → пропуски), шаг 2 (снять лишний чанк) и ввести чанки шага 3. */
async function completeScenarioSteps(
  page: Page,
  options: { uncheckChunk?: string; chunkAnswers: [string, string][] },
) {
  const main = page.getByRole('main');

  // Шаг 1: тапом «слово → пропуск».
  await main.getByRole('button', { name: 'Слово «look forward to»' }).click();
  await main.getByRole('button', { name: /Пропуск 1 — пусто, нажмите/ }).click();
  await main.getByRole('button', { name: 'Слово «take part»' }).click();
  await main.getByRole('button', { name: /Пропуск 2 — пусто, нажмите/ }).click();
  await main.getByRole('button', { name: 'Проверить' }).click();

  // Шаг 2: чанки; по умолчанию отмечены все.
  await expect(main.getByText(/отмечено 4 из 4/)).toBeVisible({ timeout: 15_000 });
  if (options.uncheckChunk) {
    await main
      .getByRole('button', { name: new RegExp(`Чанк «${options.uncheckChunk}» — отмечен`) })
      .click();
  }
  await main.getByRole('button', { name: 'Дальше' }).click();

  // Шаг 3: ввод чанков.
  for (const [label, value] of options.chunkAnswers) {
    await main.getByLabel(label, { exact: true }).fill(value);
  }
  await main.getByRole('button', { name: 'Проверить' }).click();
}

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/* ══════════════════════ /exercises: сценарии и конструктор ══════════════════════ */

uiDescribe('Сценарии на /exercises: секция, переход и удаление (UI)', () => {
  test('«Конструктор» ведёт на /exercises/constructor; секция «Сценарии» показывает карточку и удаляет её через UModal', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const list = [scenarioSummary()];
    const calls = await stubApi(page, {
      textbookList: [],
      scenarioList: list,
      removeScenario: (id) => {
        const index = list.findIndex((item) => item.id === id);
        if (index >= 0) list.splice(index, 1);
        return { status: 200, json: { ok: true, id } };
      },
    });

    await openExercisesDesktop(page);
    const main = page.getByRole('main');
    await expect.poll(() => calls.scenarioList, { timeout: 20_000 }).toBeGreaterThan(0);

    const constructorLink = main.getByRole('link', { name: 'Конструктор' });
    await expect(constructorLink).toBeVisible();
    await expect(constructorLink).toHaveAttribute('href', '/exercises/constructor');

    await expect(main.getByRole('heading', { level: 2, name: 'Сценарии' })).toBeVisible();

    const card = main.getByRole('link', { name: /Чанки на выходные/ });
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card).toHaveAttribute('href', `/exercises/scenario/${SCENARIO_ID}`);
    await expect(card).toContainText('Сценарий');
    await expect(card).toContainText('2 пункта · 4 чанка');
    await expect(card).toContainText('2 попытки · лучший 80%');

    // Удаление: подтверждение в UModal, отмена не удаляет, «Удалить» шлёт один DELETE.
    await main.getByRole('button', { name: /Удалить сценарий «Чанки на выходные»/ }).click();
    const dialog = page.getByRole('dialog').filter({ hasText: 'Удалить сценарий?' });
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await dialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(dialog).toBeHidden();
    expect(calls.deletes).toHaveLength(0);

    await main.getByRole('button', { name: /Удалить сценарий «Чанки на выходные»/ }).click();
    const confirmDialog = page.getByRole('dialog').filter({ hasText: 'Удалить сценарий?' });
    await confirmDialog.getByRole('button', { name: 'Удалить', exact: true }).click();
    await expect.poll(() => calls.deletes, { timeout: 15_000 }).toEqual([SCENARIO_ID]);
    await expect(main.getByRole('link', { name: /Чанки на выходные/ })).toHaveCount(0);
    await expect(main.getByText('Пока нет сценариев')).toBeVisible({ timeout: 15_000 });
  });
});

/* ══════════════════════ /exercises/constructor ══════════════════════ */

uiDescribe('Конструктор сценария: сборка, предпросмотр, сохранение (UI)', () => {
  test('выбор учебникового упражнения → материал → Собрать → черновик с эталонами → Сохранить → /exercises/scenario/:id', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    let createdId: number | null = null;
    const calls = await stubApi(page, {
      textbookList: [TEXTBOOK_SUMMARY],
      textbookView: () => ({ status: 200, json: TEXTBOOK_VIEW }),
      scenarioList: [],
      propose: () => ({ status: 200, json: DRAFT }),
      create: (body) => {
        createdId = SCENARIO_ID + 1;
        return { status: 201, json: { id: createdId, ...body } };
      },
      scenarioView: (id) => ({ status: 200, json: scenarioView(id, createdId ? 'Новый сценарий' : DRAFT_TITLE) }),
    });

    await openExercisesDesktop(page);
    await openConstructorFromExercises(page);
    const main = page.getByRole('main');

    await expect(main.getByRole('heading', { level: 1, name: 'Конструктор сценария' })).toBeVisible();
    await expect(page).toHaveTitle(/^Конструктор сценария · Упражнения · /);

    // Источник предложений: выбор учебникового упражнения подставляет текст в материал.
    const select = main.getByRole('combobox');
    await select.click();
    const listbox = page.getByRole('listbox');
    await expect(listbox.getByRole('option')).toHaveCount(2, { timeout: 10_000 });
    await listbox.getByRole('option', { name: TEXTBOOK_SUMMARY.title }).click();
    await expect.poll(() => calls.textbookView, { timeout: 15_000 }).toContain(TEXTBOOK_ID);
    const material = main.getByPlaceholder('Вставьте предложения или текст для упражнения');
    await expect(material).toHaveValue(/to school every day/);
    await expect(material).toHaveValue(/___/);

    await fillConstructor(page, 'Опишите методику с чанками', 'I go to school. She takes part.');
    const collect = main.getByRole('button', { name: 'Собрать' });
    await expect(collect).toBeEnabled();
    await collect.click();

    await expect.poll(() => calls.proposes.length, { timeout: 15_000 }).toBe(1);
    expect(calls.proposes[0].description).toBe('Опишите методику с чанками');
    expect(calls.proposes[0].material).toBe('I go to school. She takes part.');

    // Предпросмотр: этапы, банк, эталоны бледным, чанки с переводом.
    await expect(main.getByText('Проверьте черновик')).toBeVisible({ timeout: 15_000 });
    await expect(main.locator('ol').first().getByText('1. Подстановка слов')).toBeVisible();
    await expect(main.locator('ol').first().getByText('2. Незнакомые чанки')).toBeVisible();
    await expect(main.locator('ol').first().getByText('3. Ввод чанков')).toBeVisible();
    await expect(main.getByRole('list', { name: 'Банк слов' })).toContainText('look forward to');
    await expect(main.getByRole('list', { name: 'Чанки-кандидаты' }).first()).toContainText(
      'с нетерпением ждать',
    );
    await expect(main.getByText(/Пропуск 1, эталон/)).toBeAttached();

    // Правим название и сохраняем.
    const titleInput = main.getByLabel('Название сценария');
    await titleInput.fill('Новый сценарий');
    await main.getByRole('button', { name: 'Сохранить сценарий' }).click();
    await expect.poll(() => calls.creates.length, { timeout: 15_000 }).toBe(1);
    expect(calls.creates[0].title).toBe('Новый сценарий');
    expect(calls.creates[0].stages.map((stage: any) => stage.type)).toEqual([
      'bank_fill',
      'chunk_pick',
      'chunk_gap',
    ]);
    expect(calls.creates[0].items[0].answers).toEqual(['look forward to']);

    await page.waitForURL(new RegExp(`/exercises/scenario/${SCENARIO_ID + 1}$`), { timeout: 15_000 });
    await waitForHydration(page);
    await expect(main.getByRole('heading', { level: 1, name: 'Новый сценарий' })).toBeVisible();
  });

  test('ошибка модели на «Собрать» — русский текст и «Повторить», поля не теряются', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    let fail = true;
    const calls = await stubApi(page, {
      textbookList: [],
      scenarioList: [],
      propose: () =>
        fail
          ? { status: 503, json: { code: 'llm_unavailable', message: 'Модель недоступна' } }
          : { status: 200, json: DRAFT },
    });

    await openExercisesDesktop(page);
    await openConstructorFromExercises(page);
    const main = page.getByRole('main');

    await fillConstructor(page, 'Описание для повтора', 'Sentence one. Sentence two.');
    await main.getByRole('button', { name: 'Собрать' }).click();

    const alert = main.getByRole('alert').filter({ hasText: 'Сценарий не собрался' });
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(alert).toContainText('Модель сейчас не отвечает');
    await expect(alert.getByRole('button', { name: 'Повторить' })).toBeVisible();
    await expect(main.getByPlaceholder('Опишите методику словами')).toHaveValue('Описание для повтора');
    await expect(main.getByPlaceholder('Вставьте предложения или текст для упражнения')).toHaveValue(
      'Sentence one. Sentence two.',
    );
    expect(calls.proposes).toHaveLength(1);

    fail = false;
    await alert.getByRole('button', { name: 'Повторить' }).click();
    await expect(main.getByText('Проверьте черновик')).toBeVisible({ timeout: 15_000 });
    expect(calls.proposes).toHaveLength(2);
    expect(calls.proposes[1].description).toBe('Описание для повтора');
    expect(calls.proposes[1].material).toBe('Sentence one. Sentence two.');
  });
});

/* ══════════════════════ /exercises/scenario/:id ══════════════════════ */

uiDescribe('Прохождение сценария: три шага, разбор, семантическая проверка (UI)', () => {
  test('шаг 1 bank_fill → шаг 2 chunk_pick → шаг 3 chunk_gap → один POST /attempt, итог и «Ещё раз» с новым attemptId', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubApi(page, {
      textbookList: [],
      scenarioList: [scenarioSummary()],
      scenarioView: (id) => ({ status: 200, json: scenarioView(id) }),
      attempt: (body) => ({ status: 201, json: gradeAttempt(body) }),
    });

    await openExercisesDesktop(page);
    const main = page.getByRole('main');
    const card = main.getByRole('link', { name: /Чанки на выходные/ });
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await page.waitForURL(new RegExp(`/exercises/scenario/${SCENARIO_ID}$`), { timeout: 15_000 });
    await waitForHydration(page);

    await expect(main.getByRole('heading', { level: 1, name: DRAFT_TITLE })).toBeVisible();
    await expect(main.getByText('Шаг 1 из 3')).toBeVisible();

    // Шаг 1: слоты и банк; без выбора слова и заполнения «Проверить» выключена.
    const check1 = main.getByRole('button', { name: 'Проверить' });
    await expect(check1).toBeDisabled();
    await main.getByRole('button', { name: 'Слово «look forward to»' }).click();
    await expect(main.getByText(/Выбрано слово «look forward to»/)).toBeVisible();
    await main.getByRole('button', { name: /Пропуск 1 — пусто, нажмите/ }).click();
    await main.getByRole('button', { name: 'Слово «take part»' }).click();
    await main.getByRole('button', { name: /Пропуск 2 — пусто, нажмите/ }).click();
    await expect(check1).toBeEnabled();
    await check1.click();

    // Шаг 2: все чанки отмечены по умолчанию; тап снимает отметку.
    await expect(main.getByText(/Шаг 2 из 3/)).toBeVisible();
    await expect(main.getByText(/отмечено 4 из 4/)).toBeVisible();
    const weekendChunk = main.getByRole('button', { name: /Чанк «the weekend» — отмечен/ });
    await expect(weekendChunk).toHaveAttribute('aria-pressed', 'true');
    await weekendChunk.click();
    await expect(
      main.getByRole('button', { name: /Чанк «the weekend» — не отмечен/ }),
    ).toHaveAttribute('aria-pressed', 'false');
    await expect(main.getByText(/отмечено 3 из 4/)).toBeVisible();
    await main.getByRole('button', { name: 'Дальше' }).click();

    // Шаг 3: пропуски на месте отмеченных чанков; «Проверить» активна после заполнения.
    await expect(main.getByText(/Шаг 3 из 3/)).toBeVisible();
    const check3 = main.getByRole('button', { name: 'Проверить' });
    await expect(check3).toBeDisabled();
    await main.getByLabel('Пропуск 1', { exact: true }).fill('look forward to');
    await main.getByLabel('Пропуск 2', { exact: true }).fill('be going to');
    await main.getByLabel('Пропуск 3', { exact: true }).fill('take in');
    await expect(check3).toBeEnabled();
    await check3.click();

    await expect.poll(() => calls.attempts.length, { timeout: 20_000 }).toBe(1);
    const body = calls.attempts[0];
    expect(body.attemptId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(body.pickedChunks).toEqual(['c1', 'c3', 'c4']);
    expect(body.bankAnswers).toEqual([
      { itemId: 'i1', answers: ['look forward to'] },
      { itemId: 'i2', answers: ['take part'] },
    ]);
    expect(body.chunkAnswers).toEqual([
      { chunkId: 'c1', answer: 'look forward to' },
      { chunkId: 'c3', answer: 'be going to' },
      { chunkId: 'c4', answer: 'take in' },
    ]);

    // Разбор: числа сервера, верно/неверно, эталон, feedback модели.
    await expect(main.getByText('Верно 4 из 5 · 80%')).toBeVisible({ timeout: 20_000 });
    await expect(main.getByText('be going to', { exact: true })).toBeVisible();
    await expect(main.getByText('take in', { exact: true })).toBeVisible();
    await expect(main.getByText(/Смысл передан верно/)).toBeVisible();
    await expect(main.getByText(/Смысл другой: это не тот чанк/)).toBeVisible();
    await expect(main.getByText(/оценка смысла/).first()).toBeVisible();
    await expect(main.getByRole('link', { name: 'К списку', exact: true })).toBeVisible();

    // «Ещё раз» — чистые шаги и новый attemptId на следующую попытку.
    await main.getByRole('button', { name: 'Ещё раз' }).click();
    await expect(main.getByText(/Шаг 1 из 3/)).toBeVisible();
    await expect(main.getByText('Верно 4 из 5 · 80%')).toHaveCount(0);
    await completeScenarioSteps(page, {
      uncheckChunk: 'the weekend',
      chunkAnswers: [
        ['Пропуск 1', 'look forward to'],
        ['Пропуск 2', 'going to'],
        ['Пропуск 3', 'take part'],
      ],
    });
    await expect.poll(() => calls.attempts.length, { timeout: 20_000 }).toBe(2);
    expect(calls.attempts[1].attemptId).not.toBe(calls.attempts[0].attemptId);
    await expect(main.getByText('Верно 5 из 5 · 100%')).toBeVisible({ timeout: 20_000 });
  });

  test('ошибка сети на проверке: ответы не теряются, «Отправить ещё раз» уходит с тем же attemptId', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    let fail = true;
    const calls = await stubApi(page, {
      textbookList: [],
      scenarioList: [scenarioSummary()],
      scenarioView: (id) => ({ status: 200, json: scenarioView(id) }),
      attempt: (body) =>
        fail ? { abort: true } : { status: 201, json: gradeAttempt(body) },
    });

    await openExercisesDesktop(page);
    const main = page.getByRole('main');
    await main.getByRole('link', { name: /Чанки на выходные/ }).click();
    await page.waitForURL(new RegExp(`/exercises/scenario/${SCENARIO_ID}$`), { timeout: 15_000 });
    await waitForHydration(page);

    await completeScenarioSteps(page, {
      uncheckChunk: 'the weekend',
      chunkAnswers: [
        ['Пропуск 1', 'look forward to'],
        ['Пропуск 2', 'be going to'],
        ['Пропуск 3', 'take in'],
      ],
    });

    const alert = main.getByRole('alert').filter({ hasText: 'Ответы не отправились' });
    await expect(alert).toBeVisible({ timeout: 20_000 });
    await expect(main.getByLabel('Пропуск 1', { exact: true })).toHaveValue('look forward to');
    await expect(main.getByLabel('Пропуск 3', { exact: true })).toHaveValue('take in');
    expect(calls.attempts).toHaveLength(1);

    fail = false;
    await alert.getByRole('button', { name: 'Отправить ещё раз' }).click();
    await expect(main.getByText('Верно 4 из 5 · 80%')).toBeVisible({ timeout: 20_000 });
    expect(calls.attempts).toHaveLength(2);
    expect(calls.attempts[1].attemptId).toBe(calls.attempts[0].attemptId);
    expect(calls.attempts[1].chunkAnswers).toEqual(calls.attempts[0].chunkAnswers);
  });
});

/* ══════════════════════ 390 без горизонтального скролла ══════════════════════ */

uiDescribe('Сценарии на 390: раскладка без горизонтального скролла (UI)', () => {
  test('список сценариев, конструктор и прохождение вписываются в 390', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);
    const page = connectedPage;
    await openDashboard(page, MOBILE);

    await stubApi(page, {
      textbookList: [TEXTBOOK_SUMMARY],
      textbookView: () => ({ status: 200, json: TEXTBOOK_VIEW }),
      scenarioList: [
        scenarioSummary(7010, 'Очень длинное название сценария для проверки переноса строк на телефоне'),
      ],
      scenarioView: (id) => ({
        status: 200,
        json: scenarioView(id, 'Очень длинное название сценария для проверки переноса строк на телефоне'),
      }),
      attempt: (body) => ({ status: 201, json: gradeAttempt(body) }),
    });

    await openExercisesMobile(page);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 2, name: 'Сценарии' })).toBeVisible({
      timeout: 20_000,
    });
    await expectNoHorizontalOverflow(page, main, '/exercises 390');

    await openConstructorFromExercises(page);
    await fillConstructor(page, 'Описание для телефона', 'I look forward to the weekend.');
    await expectNoHorizontalOverflow(page, page.getByRole('main'), '/exercises/constructor 390');

    // Назад к списку и в прохождение.
    await page.getByRole('link', { name: 'К списку упражнений' }).click();
    await page.waitForURL(/\/exercises$/, { timeout: 15_000 });
    await waitForHydration(page);

    const card = page.getByRole('main').getByRole('link', { name: /Очень длинное название сценария/ });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await card.click();
    await page.waitForURL(/\/exercises\/scenario\/7010$/, { timeout: 15_000 });
    await waitForHydration(page);

    await expectNoHorizontalOverflow(page, page.getByRole('main'), '/exercises/scenario 390 (шаг 1)');
    await page.getByRole('main').getByRole('button', { name: 'Слово «look forward to»' }).click();
    await page.getByRole('main').getByRole('button', { name: /Пропуск 1 — пусто, нажмите/ }).click();
    await page.getByRole('main').getByRole('button', { name: 'Слово «take part»' }).click();
    await page.getByRole('main').getByRole('button', { name: /Пропуск 2 — пусто, нажмите/ }).click();
    await page.getByRole('main').getByRole('button', { name: 'Проверить' }).click();
    await expectNoHorizontalOverflow(page, page.getByRole('main'), '/exercises/scenario 390 (шаг 2)');
  });
});
