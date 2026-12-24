import { test, expect } from '../fixtures';
import type { Locator, Page } from '@playwright/test';

// Учебниковые упражнения (Мёрфи, D32, этап 10.2, шаг 10.2b):
// `tasks/todo/10.2b_textbook_exercises_ui.md`, контракт — `docs/areas/textbook-exercises.md`.
//
// Контракт ручек (`/api/textbook-exercises*`: разбор текста моделью, CRUD
// библиотеки, попытка с идемпотентностью по `attemptId`) уже покрыт
// `textbook-exercises.spec.ts` (API-стиль, живой backend). Здесь проверяется то,
// что видит и делает владелец:
//   * `/exercises` — библиотека из `GET /api/textbook-exercises` (карточки с
//     бейджем вида, счётчиками пунктов/пропусков и попытками) и пустое
//     состояние с CTA «Добавить упражнение»;
//   * `/exercises/new` — текст из учебника → «Разобрать» (`POST /parse`) →
//     предпросмотр с эталонами и полями → «Сохранить упражнение» (`POST /`) →
//     переход на `/exercises/:id`;
//   * `/exercises/:id` — прохождение `typing`: все пропуски → один
//     `POST /:id/attempt` с `attemptId` и всеми ответами → разбор (верно/неверно
//     + эталон) → итог → «Ещё раз» (новый `attemptId`);
//   * `/exercises/:id` — прохождение `bank`: тап по слову → тап по пропуску,
//     возврат слова тапом, клавиатура (Enter/Backspace), сброс слова из банка
//     на пропуск (HTML5 DnD), затем проверка;
//   * ошибка сети на `POST /attempt` — ответы не теряются, «Отправить ещё раз»
//     уходит с тем же `attemptId`;
//   * 390 — библиотека и оба режима без горизонтального скролла, поле пропуска
//     16px (без зума при фокусе);
//   * удаление из библиотеки — модальный диалог подтверждения, «Отмена» не
//     удаляет, «Удалить» шлёт один `DELETE` и обновляет список.
//
// ПОЧЕМУ МОКИ (`page.route`). Библиотека живёт в живой БД владельца, а разбор
// текста зовёт модель (`POST /parse`) и жжёт токены: детерминированно получить
// «2 пункта · 3 пропуска» и «Верно 2 из 3 · 67%» нельзя, а `POST /parse` и
// `POST /:id/attempt` меняли бы реальные данные. Поэтому все ручки
// `/api/textbook-exercises*` подменяются стабами: список, черновик, упражнение
// и разбор попытки заданы в тесте. Ответ `POST /attempt` считает сам стаб
// (`gradeAttempt`) — по эталонам из теста и присланным браузером ответам, так
// что проверка «один POST и те же ответы при повторе» честная, без БД.
//
// ГРАБЛЯ (та же, что в `exercises-ui.spec.ts`/`planner-ui.spec.ts`).
// `page.route` видит **только клиентские** запросы. `/exercises` и
// `/exercises/:id` грузят данные в `await useAsyncData(...)`, поэтому при
// `page.goto('/exercises')` запрос уходит с сервера Nuxt и стаб не применяется.
// Лечится клиентским путём владельца: поднимаемся на `/` (дашборд, SSR) и
// заходим в «Упражнения» по ссылке рейла (на 390 рейл — drawer, его открывает
// «бургер») — тогда `useAsyncData` выполняется в браузере и попадает в стаб.
//
// UI-часть включается только при `E2E_USE_BROWSER=true` (`e2e/.env`): при
// `false` фикстура `connectedPage` бросает исключение, а фикстуры разрешаются
// ещё до условий внутри теста — поэтому группа пропускается целиком
// (`describe.skip`), как в `exercises-ui.spec.ts`/`planner-ui.spec.ts`.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Десктоп (`lg+`: рейл виден) и телефон из критериев (390). */
const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

/** `attemptId` — uuid: его ждёт DTO попытки (`POST /:id/attempt`). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ───────────────────────── стабы: типы и данные ───────────────────────── */

type TextbookKind = 'bank' | 'typing';

interface TextbookItemStub {
  id: string;
  /** Части текста: `segments.length === answers.length + 1`. */
  segments: string[];
  answers: string[];
  alternatives?: string[][];
}

/** Черновик разбора (`POST /api/textbook-exercises/parse`) — ещё не сохранён. */
interface TextbookDraftStub {
  title: string;
  source: string | null;
  instruction: string | null;
  bank: string[] | null;
  items: TextbookItemStub[];
}

/** Строка библиотеки (`GET /api/textbook-exercises`). */
interface TextbookSummaryStub {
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

/** Деталь для прохождения (`GET /api/textbook-exercises/:id`) — без эталонов. */
interface TextbookViewStub {
  id: number;
  title: string;
  source: string | null;
  instruction: string | null;
  kind: TextbookKind;
  bank: string[] | null;
  items: Array<{ id: string; segments: string[] }>;
}

/** Тело `POST /api/textbook-exercises` — ровно то, что ушло из браузера. */
interface CreateBodyStub {
  title: string;
  source: string | null;
  instruction: string | null;
  bank: string[] | null;
  items: Array<{ segments: string[]; answers: string[]; alternatives?: string[][] }>;
}

/** Тело `POST /api/textbook-exercises/:id/attempt`. */
interface AttemptBodyStub {
  attemptId: string;
  answers: Array<{ itemId: string; answers: string[] }>;
}

interface AttemptBlankResultStub {
  index: number;
  given: string;
  correct: boolean;
  expected: string;
}

interface AttemptItemResultStub {
  itemId: string;
  correct: boolean;
  answers: AttemptBlankResultStub[];
}

interface AttemptResultStub {
  attemptId: string;
  correct: number;
  total: number;
  percent: number;
  items: AttemptItemResultStub[];
}

/** Ответ стаба на запрос: обычный JSON или обрыв сети (`abort`). */
type StubReply = { status: number; json: unknown };
type AttemptReply = StubReply | { abort: true };

/** Что тест перехватил у страницы. */
interface TextbookCalls {
  /** Сколько раз браузер запросил библиотеку (заход + refresh после удаления). */
  list: number;
  /** Тела `POST /parse` — по одному на «Разобрать»/«Повторить». */
  parses: Array<{ text: string }>;
  /** Тела `POST /` — по одному на «Сохранить упражнение». */
  creates: CreateBodyStub[];
  /** id, которые браузер открывал по `GET /:id`. */
  views: number[];
  /** Тела `POST /:id/attempt` — включая оборванные сетью попытки. */
  attempts: AttemptBodyStub[];
  /** id, которые браузер пытался удалить `DELETE /:id`. */
  deletes: number[];
}

/* ───────────────────────── стабы: данные упражнений ───────────────────────── */

const TYPING_TITLE = 'Past simple: was/were';
const TYPING_SOURCE = 'Murphy Unit 10';
const TYPING_INSTRUCTION = 'Вставьте was или were.';

/** Упражнение `typing`: 2 пункта, 3 пропуска (1 + 2). */
const TYPING_ITEMS = [
  { id: 'i1', segments: ['I ', ' at home yesterday.'] },
  { id: 'i2', segments: ['They ', ' at school and ', ' very tired.'] },
];
/** Эталоны для стаба попытки (в `GET /:id` их нет — только в разборе). */
const TYPING_EXPECTED: Record<string, string[]> = {
  i1: ['was'],
  i2: ['were', 'were'],
};
const TYPING_ORDER = ['i1', 'i2'];

function typingView(id: number): TextbookViewStub {
  return {
    id,
    title: TYPING_TITLE,
    source: TYPING_SOURCE,
    instruction: TYPING_INSTRUCTION,
    kind: 'typing',
    bank: null,
    items: TYPING_ITEMS,
  };
}

function typingSummary(id: number): TextbookSummaryStub {
  return {
    id,
    title: TYPING_TITLE,
    source: TYPING_SOURCE,
    instruction: TYPING_INSTRUCTION,
    kind: 'typing',
    itemsCount: 2,
    blanksCount: 3,
    attemptsCount: 0,
    bestPercent: null,
    lastAttemptAt: null,
  };
}

const BANK_TITLE = 'Past simple: choose from bank';
const BANK_SOURCE = 'Murphy Unit 11';
const BANK_INSTRUCTION = 'Выберите was или were.';
const BANK_WORDS = ['was', 'were', 'been'];

/** Упражнение `bank`: 2 пункта по одному пропуску, банк из трёх слов. */
const BANK_ITEMS = [
  { id: 'i1', segments: ['I ', ' at home yesterday.'] },
  { id: 'i2', segments: ['They ', ' at school.'] },
];
const BANK_EXPECTED: Record<string, string[]> = {
  i1: ['was'],
  i2: ['were'],
};
const BANK_ORDER = ['i1', 'i2'];

function bankView(id: number): TextbookViewStub {
  return {
    id,
    title: BANK_TITLE,
    source: BANK_SOURCE,
    instruction: BANK_INSTRUCTION,
    kind: 'bank',
    bank: BANK_WORDS,
    items: BANK_ITEMS,
  };
}

function bankSummary(id: number): TextbookSummaryStub {
  return {
    id,
    title: BANK_TITLE,
    source: BANK_SOURCE,
    instruction: BANK_INSTRUCTION,
    kind: 'bank',
    itemsCount: 2,
    blanksCount: 2,
    attemptsCount: 2,
    bestPercent: 80,
    lastAttemptAt: '2026-12-14T10:00:00.000Z',
  };
}

/* ── добавление: текст из учебника и черновик разбора ── */

const PARSE_TEXT = [
  'Murphy Unit 10. Past simple.',
  '1. I ___ at home yesterday.',
  '2. They ___ at school and ___ very tired.',
].join('\n');

const DRAFT_BANK = ['was', 'were', 'been'];
const DRAFT_ITEMS: TextbookItemStub[] = [
  {
    id: 'i1',
    segments: ['I ', ' at home yesterday.'],
    answers: ['was'],
    alternatives: [['was']],
  },
  {
    id: 'i2',
    segments: ['They ', ' at school and ', ' very tired.'],
    answers: ['were', 'were'],
    // У второго пропуска есть допустимый вариант: предпросмотр покажет строку
    // «Пропуск 3: ещё верно — «was»».
    alternatives: [['were'], ['were', 'was']],
  },
];

const DRAFT_TITLE = 'Past simple: was/were';
const DRAFT_SOURCE = 'Murphy Unit 10';
const DRAFT_INSTRUCTION_TEXT = 'Вставьте was или were.';

const DRAFT: TextbookDraftStub = {
  title: DRAFT_TITLE,
  source: DRAFT_SOURCE,
  instruction: DRAFT_INSTRUCTION_TEXT,
  bank: DRAFT_BANK,
  items: DRAFT_ITEMS,
};

/** Название, которым владелец правит черновик перед сохранением. */
const CREATED_TITLE = 'Past simple: was/were — проверено';
const CREATED_ID = 7055;

/** Сохранённое упражнение (ответ `POST /` → деталь для прохождения без эталонов). */
function createdView(id: number, title: string): TextbookViewStub {
  return {
    id,
    title,
    source: DRAFT.source,
    instruction: DRAFT.instruction,
    kind: 'bank',
    bank: DRAFT.bank,
    items: DRAFT_ITEMS.map(({ id: itemId, segments }) => ({ id: itemId, segments })),
  };
}

/* ── 390: длинные тексты для проверки переноса и отсутствия скролла ── */

const MOBILE_BANK_ID = 7012;
const MOBILE_TYPING_ID = 7013;

const MOBILE_BANK_VIEW: TextbookViewStub = {
  id: MOBILE_BANK_ID,
  title: 'Present simple: длинное название упражнения для проверки переноса строк на узком экране',
  source: 'Murphy Unit 5–6, длинный источник для проверки переноса',
  instruction:
    'Вставьте подходящую форму глагола в каждый пропуск — на узком экране строки должны переноситься, а не растягивать страницу.',
  kind: 'bank',
  bank: ['extraordinarily-long-word', 'was', 'were'],
  items: [
    {
      id: 'i1',
      segments: [
        'The extraordinarily long sentence about a copper lantern ',
        ' beside the garden gate, and it ',
        ' there for many years.',
      ],
    },
  ],
};

const MOBILE_TYPING_VIEW: TextbookViewStub = {
  id: MOBILE_TYPING_ID,
  title: 'Past simple: длинное упражнение для телефона',
  source: 'Murphy Unit 7',
  instruction: 'Впишите пропущенные слова — на телефоне поле не должно вызывать зум.',
  kind: 'typing',
  bank: null,
  items: [
    {
      id: 'i1',
      segments: [
        'Yesterday we ',
        ' to the extraordinarily long museum name and then ',
        ' back home.',
      ],
    },
  ],
};

function mobileBankSummary(): TextbookSummaryStub {
  return {
    id: MOBILE_BANK_ID,
    title: MOBILE_BANK_VIEW.title,
    source: MOBILE_BANK_VIEW.source,
    instruction: MOBILE_BANK_VIEW.instruction,
    kind: 'bank',
    itemsCount: 1,
    blanksCount: 2,
    attemptsCount: 0,
    bestPercent: null,
    lastAttemptAt: null,
  };
}

function mobileTypingSummary(): TextbookSummaryStub {
  return {
    id: MOBILE_TYPING_ID,
    title: MOBILE_TYPING_VIEW.title,
    source: MOBILE_TYPING_VIEW.source,
    instruction: MOBILE_TYPING_VIEW.instruction,
    kind: 'typing',
    itemsCount: 1,
    blanksCount: 2,
    attemptsCount: 0,
    bestPercent: null,
    lastAttemptAt: null,
  };
}

/* ───────────────────────── стаб попытки: считает как сервер ───────────────────────── */

/** Нормализация ответа — как `normalizeTextbookAnswer` на сервере. */
function normalizeAnswer(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ');
}

/**
 * Собрать разбор попытки по присланному браузером телу — тот же контракт, что
 * у `POST /:id/attempt` (`correct`/`total`/`percent`, `given`/`expected`).
 * Числа считает стаб, а не тест: так проверяется, что экран показывает ровно
 * ответ сервера, а один POST уходит на попытку.
 */
function gradeAttempt(
  order: string[],
  expected: Record<string, string[]>,
  body: AttemptBodyStub,
): AttemptResultStub {
  const items: AttemptItemResultStub[] = [];
  let correct = 0;
  let total = 0;

  for (const itemId of order) {
    const wanted = expected[itemId] ?? [];
    const submitted = body.answers.find((entry) => entry.itemId === itemId)?.answers ?? [];
    const answers = wanted.map((expectedAnswer, index) => {
      const given = String(submitted[index] ?? '').trim();
      const isCorrect =
        given.length > 0 && normalizeAnswer(given) === normalizeAnswer(expectedAnswer);
      total += 1;
      if (isCorrect) correct += 1;
      return { index, given, correct: isCorrect, expected: expectedAnswer };
    });
    items.push({ itemId, correct: answers.every((answer) => answer.correct), answers });
  }

  return {
    attemptId: body.attemptId,
    correct,
    total,
    percent: total === 0 ? 0 : Math.round((correct / total) * 100),
    items,
  };
}

/* ───────────────────────── помощники браузера ───────────────────────── */

/**
 * Ждём гидрации Vue (та же грабля, что в `planner-ui.spec.ts`): мало
 * дождаться `#__nuxt.__vue_app__` — `NuxtLayout`/`NuxtPage` под `<Suspense>` и
 * получают обработчики только после сброса `isHydrating`. Иначе клик по ссылке
 * рейла уйдёт нативным переходом, `useAsyncData` выполнится на сервере Nuxt и
 * стаб `page.route` не увидит запрос.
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
        '`#__nuxt.__vue_app__` не появился или Nuxt не сбросил `isHydrating` ' +
        '(приложение не загрузилось?), проверьте стенд и консоль браузера.',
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

/** Снять dev-плашку Nuxt с пути клика (как в `planner-ui.spec.ts`/`exercises-ui.spec.ts`). */
async function hideDevOverlay(page: Page) {
  await page.addStyleTag({
    content:
      '[data-vue-devtools], devframes-onboard, #devframes-onboard, .devframes-onboard, .devframes-onboard-panel, ' +
      'nuxt-error-overlay-badge, [data-my-bad] { display: none !important; }',
  });
}

/** Рейл оболочки: единственная навигация с этим доступным именем. */
function railNav(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Разделы приложения' });
}

/**
 * Войти и встать на дашборд — точка старта клиентского перехода в «Упражнения».
 */
async function openDashboard(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await loginInBrowser(page);
  // Вход администратора приземляет на `/admin` — там свой лейаут, без рейла.
  await page.goto(`${BASE_URL}/`);
  await waitForHydration(page);
  await hideDevOverlay(page);
}

/** Клик по «Упражнениям» в рейле (десктоп: рейл виден всегда). */
async function openExercisesDesktop(page: Page) {
  await railNav(page).getByRole('link', { name: 'Упражнения', exact: true }).click();
  await page.waitForURL(/\/exercises$/, { timeout: 15_000 });
  // Страховка от той же гонки, что в `exercises-ui.spec.ts`: если клик по рейлу
  // ушёл полным документным переходом, ждём гидрации новой страницы до кликов в ней.
  await waitForHydration(page);
}

/** То же на 390: рейл там — выезжающий drawer, его открывает «бургер». */
async function openExercisesMobile(page: Page) {
  const burger = page.locator('[aria-controls="app-rail"]');
  await expect(burger, '«бургер» мобильного drawer’а').toBeVisible({ timeout: 20_000 });
  await burger.click();

  const link = railNav(page).getByRole('link', { name: 'Упражнения', exact: true });
  await expect(link, 'пункт «Упражнения» в открытом drawer’е').toBeVisible({ timeout: 10_000 });
  await link.click();
  await page.waitForURL(/\/exercises$/, { timeout: 15_000 });
  await waitForHydration(page);
}

/** `getByRole`/`getByText` по вложенному тексту: экранируем спецсимволы заголовков. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Подменить ручки `/api/textbook-exercises*` в браузере.
 *
 * Пути сравниваем по `pathname`: клиент идёт на свой origin (`/api/**`, через
 * прокси Nitro), префикс `E2E_API_URL` (backend на 3001) в браузерных запросах
 * не участвует — как в `exercises-ui.spec.ts`/`planner-ui.spec.ts`.
 *
 * Ни один POST/DELETE на backend не пробрасывается: прогон не пишет в
 * `textbook_exercises`/`textbook_attempts` владельца и не зовёт модель.
 * `summary` — живой массив: удаление мутирует его, и `refresh()` после `DELETE`
 * получает уже обновлённый список (ровно как ответил бы сервер).
 */
async function stubTextbookApi(
  page: Page,
  options: {
    summary: TextbookSummaryStub[];
    parse?: (body: { text: string }) => StubReply;
    create?: (body: CreateBodyStub) => StubReply;
    view?: (id: number) => StubReply;
    attempt?: (body: AttemptBodyStub, id: number) => AttemptReply;
    remove?: (id: number) => StubReply;
  },
): Promise<TextbookCalls> {
  const calls: TextbookCalls = {
    list: 0,
    parses: [],
    creates: [],
    views: [],
    attempts: [],
    deletes: [],
  };

  // Библиотека: GET (список) и POST (сохранение черновика) — один путь.
  await page.route(
    (url) => url.pathname === '/api/textbook-exercises',
    (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as CreateBodyStub;
        calls.creates.push(body);
        const reply = options.create?.(body) ?? {
          status: 500,
          json: { message: 'create stub не задан' },
        };
        return route.fulfill({ status: reply.status, json: reply.json as any });
      }
      calls.list += 1;
      return route.fulfill({ status: 200, json: { items: options.summary } });
    },
  );

  // Разбор текста моделью — отдельный путь, не путается с `/:id`.
  await page.route(
    (url) => url.pathname === '/api/textbook-exercises/parse',
    (route) => {
      const body = route.request().postDataJSON() as { text: string };
      calls.parses.push(body);
      const reply = options.parse?.(body) ?? {
        status: 500,
        json: { message: 'parse stub не задан' },
      };
      return route.fulfill({ status: reply.status, json: reply.json as any });
    },
  );

  // Деталь (`GET /:id`) и удаление (`DELETE /:id`).
  await page.route(
    (url) => /^\/api\/textbook-exercises\/\d+$/.test(url.pathname),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      const id = Number(path.split('/').pop());

      if (route.request().method() === 'DELETE') {
        calls.deletes.push(id);
        const reply = options.remove?.(id) ?? { status: 200, json: { ok: true, id } };
        return route.fulfill({ status: reply.status, json: reply.json as any });
      }

      calls.views.push(id);
      const reply = options.view?.(id) ?? {
        status: 404,
        json: { code: 'textbook_not_found', message: 'Упражнение не найдено' },
      };
      return route.fulfill({ status: reply.status, json: reply.json as any });
    },
  );

  // Попытка (`POST /:id/attempt`).
  await page.route(
    (url) => /^\/api\/textbook-exercises\/\d+\/attempt$/.test(url.pathname),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      const id = Number(path.split('/')[3]);
      const body = route.request().postDataJSON() as AttemptBodyStub;
      // Тело пишем всегда — даже у оборванной попытки: по нему видно, что
      // повтор уходит с тем же `attemptId` и с теми же ответами.
      calls.attempts.push(body);

      const reply = options.attempt?.(body, id) ?? {
        status: 500,
        json: { message: 'attempt stub не задан' },
      };
      if ('abort' in reply) return route.abort('failed');
      return route.fulfill({ status: reply.status, json: reply.json as any });
    },
  );

  return calls;
}

/** Горизонтального скролла нет: страница и контент `<main>` не шире окна. */
async function expectNoHorizontalOverflow(page: Page, main: Locator, label: string) {
  const doc = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    doc.scrollWidth,
    `${label}: горизонтального скролла страницы нет (${doc.scrollWidth}/${doc.clientWidth})`,
  ).toBeLessThanOrEqual(doc.clientWidth + 1);

  const overflow = await main.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(
    overflow.scrollWidth,
    `${label}: контент не шире <main> (${overflow.scrollWidth}/${overflow.clientWidth})`,
  ).toBeLessThanOrEqual(overflow.clientWidth + 1);
}

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/* ══════════════ библиотека /exercises (UI) ══════════════ */

uiDescribe('Библиотека /exercises: список из API и пустое состояние (UI)', () => {
  test('карточки с бейджем вида, счётчиками и попытками; клик по карточке → /exercises/:id', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubTextbookApi(page, {
      summary: [typingSummary(7001), bankSummary(7002)],
      view: (id) =>
        id === 7001
          ? { status: 200, json: typingView(7001) }
          : { status: 200, json: bankView(7002) },
    });
    await openExercisesDesktop(page);

    const main = page.getByRole('main');
    await expect(main, 'раздел отрисовался').toBeVisible({ timeout: 20_000 });

    // Клиентский переход: список запросил браузер (иначе стаб не применён).
    await expect
      .poll(() => calls.list, {
        timeout: 20_000,
        message: 'клиентский переход на /exercises должен запрашивать список из браузера',
      })
      .toBeGreaterThan(0);

    // Заголовок раздела — скрытый `h1` (DESIGN.md §4), title — «Упражнения · <бренд>».
    await expect(
      main.getByRole('heading', { level: 1, name: 'Упражнения' }),
      'в разметке ровно один h1 раздела',
    ).toHaveCount(1, { timeout: 20_000 });
    await expect(page, 'title вкладки — «Упражнения · <бренд>»').toHaveTitle(
      /^Упражнения · .+/,
      { timeout: 20_000 },
    );

    // Кнопка добавления — строкой над контентом, ведёт на /exercises/new.
    const addButton = main.getByRole('link', { name: 'Добавить упражнение' });
    await expect(addButton, '«Добавить упражнение» над списком').toBeVisible();
    await expect(addButton).toHaveAttribute('href', '/exercises/new');

    // Карточка 1: вид `typing` → бейдж «Вписать», 2 пункта · 3 пропуска, попыток нет.
    const typingCard = main.getByRole('link', {
      name: new RegExp(escapeRegExp(TYPING_TITLE)),
    });
    await expect(typingCard, 'карточка упражнения typing').toBeVisible({ timeout: 20_000 });
    await expect(typingCard).toHaveAttribute('href', '/exercises/7001');
    await expect(typingCard, 'бейдж вида «Вписать»').toContainText('Вписать');
    await expect(typingCard, 'источник').toContainText(TYPING_SOURCE);
    await expect(typingCard, 'счётчики пунктов и пропусков').toContainText(
      '2 пункта · 3 пропуска',
    );
    await expect(typingCard, 'попыток ещё не было').toContainText('Ещё не проходили');

    // Карточка 2: вид `bank` → бейдж «Из списка слов», 2 попытки · лучший 80%.
    const bankCard = main.getByRole('link', { name: new RegExp(escapeRegExp(BANK_TITLE)) });
    await expect(bankCard, 'карточка упражнения bank').toBeVisible();
    await expect(bankCard).toHaveAttribute('href', '/exercises/7002');
    await expect(bankCard, 'бейдж вида «Из списка слов»').toContainText('Из списка слов');
    await expect(bankCard, 'счётчики пунктов и пропусков').toContainText(
      '2 пункта · 2 пропуска',
    );
    await expect(bankCard, 'статистика попыток').toContainText('2 попытки · лучший 80%');

    // Удаление — отдельной кнопкой на карточке (не вложено в ссылку).
    await expect(
      main.getByRole('button', {
        name: `Удалить упражнение «${TYPING_TITLE}»`,
        exact: true,
      }),
      'кнопка удаления у карточки',
    ).toBeVisible();

    // Клик по карточке открывает прохождение — клиентским переходом, без перезагрузки.
    await typingCard.click();
    await page.waitForURL(/\/exercises\/7001$/, { timeout: 15_000 });
    await expect
      .poll(() => calls.views, {
        timeout: 20_000,
        message: 'деталь упражнения запрашивает браузер (GET /:id)',
      })
      .toContain(7001);
    await expect(
      main.getByRole('heading', { level: 1, name: TYPING_TITLE }),
      'заголовок упражнения — название',
    ).toBeVisible({ timeout: 20_000 });
  });

  test('пустое состояние: «Пока нет упражнений» и одна CTA «Добавить упражнение» → /exercises/new', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubTextbookApi(page, { summary: [] });
    await openExercisesDesktop(page);

    const main = page.getByRole('main');
    await expect(main.getByText('Пока нет упражнений'), 'пустое состояние').toBeVisible({
      timeout: 20_000,
    });
    await expect(
      main.getByText(/Вставьте текст упражнения из учебника/),
      'подсказка пустого состояния',
    ).toBeVisible();

    // В пустом состоянии CTA одна (шапка без кнопки) и ведёт на форму добавления.
    const cta = main.getByRole('link', { name: 'Добавить упражнение' });
    await expect(cta, 'в пустом состоянии ровно одна кнопка добавления').toHaveCount(1);
    await expect(cta).toHaveAttribute('href', '/exercises/new');
    await expect(main.getByRole('link', { name: new RegExp(escapeRegExp(TYPING_TITLE)) })).toHaveCount(0);

    await cta.click();
    await page.waitForURL(/\/exercises\/new$/, { timeout: 15_000 });
    await expect(
      page.getByRole('main').getByRole('heading', { level: 1, name: 'Новое упражнение' }),
      'CTA открывает форму добавления',
    ).toBeVisible({ timeout: 20_000 });
    expect(calls.list, 'список запрошен браузером').toBeGreaterThan(0);
  });
});

/* ══════════════ добавление /exercises/new (UI) ══════════════ */

uiDescribe('Добавление упражнения /exercises/new: разбор текста, черновик и сохранение (UI)', () => {
  test('ошибка модели с повтором → предпросмотр с эталонами → «Сохранить упражнение» → /exercises/:id', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    let parseCalls = 0;
    const calls = await stubTextbookApi(page, {
      summary: [],
      parse: () => {
        parseCalls += 1;
        // Первый раз модель недоступна (503 с кодом) — текст не должен потеряться.
        if (parseCalls === 1) {
          return { status: 503, json: { code: 'llm_unavailable', message: 'LLM недоступна' } };
        }
        return { status: 200, json: DRAFT };
      },
      create: (body) => ({
        status: 201,
        json: { id: CREATED_ID, kind: 'bank', ...body },
      }),
      view: (id) =>
        id === CREATED_ID
          ? { status: 200, json: createdView(CREATED_ID, CREATED_TITLE) }
          : { status: 404, json: { code: 'textbook_not_found', message: 'Не найдено' } },
    });

    // Владелец заходит через пустую библиотеку → CTA → форма добавления.
    await openExercisesDesktop(page);
    const main = page.getByRole('main');
    await main.getByRole('link', { name: 'Добавить упражнение' }).click();
    await page.waitForURL(/\/exercises\/new$/, { timeout: 15_000 });
    await expect(
      main.getByRole('heading', { level: 1, name: 'Новое упражнение' }),
      'форма добавления открылась',
    ).toBeVisible({ timeout: 20_000 });

    /* ── Шаг 1: пустое поле — «Разобрать» недоступна ── */
    const textArea = main.getByPlaceholder('Вставьте текст упражнения из учебника');
    await expect(textArea, 'textarea для текста из учебника').toBeVisible({ timeout: 20_000 });
    const parseButton = main.getByRole('button', { name: 'Разобрать' });
    await expect(parseButton, 'без текста разбирать нечего').toBeDisabled();
    await expect(main.getByText('Пока пусто — вставьте текст упражнения')).toBeVisible();

    await textArea.fill(PARSE_TEXT);
    await expect(parseButton, 'с текстом «Разобрать» активна').toBeEnabled();
    await expect(
      main.getByText(`${PARSE_TEXT.length} из 20000 символов`),
      'счётчик символов под полем',
    ).toBeVisible();

    /* ── Ошибка модели: русский текст, «Повторить», текст не потерян ── */
    await parseButton.click();
    await expect(
      main.getByText('Текст не разобрался'),
      'ошибка разбора показана алертом',
    ).toBeVisible({ timeout: 20_000 });
    await expect(
      main.getByText(
        'Модель сейчас не отвечает. Текст не потерялся — попробуйте разобрать ещё раз чуть позже.',
      ),
      'русский текст ошибки модели',
    ).toBeVisible();
    await expect(textArea, 'текст в поле не потерялся после ошибки').toHaveValue(PARSE_TEXT);
    expect(calls.parses, 'на ошибку ушёл один POST /parse').toHaveLength(1);
    expect(calls.parses[0].text, 'в разбор ушёл текст из поля').toBe(PARSE_TEXT);

    /* ── «Повторить» → черновик от модели ── */
    await main.getByRole('button', { name: 'Повторить' }).click();
    await expect
      .poll(() => calls.parses.length, {
        timeout: 20_000,
        message: '«Повторить» отправляет второй POST /parse',
      })
      .toBe(2);
    expect(calls.parses[1].text, 'повтор уходит с тем же текстом').toBe(PARSE_TEXT);

    // Предпросмотр: поля черновика, эталоны в пропусках, банк слов, счётчики.
    await expect(main.getByText('Проверьте разбор'), 'секция предпросмотра').toBeVisible({
      timeout: 20_000,
    });
    await expect(main.getByText('Текст не разобрался'), 'алерт ошибки ушёл').toHaveCount(0);

    const titleInput = main.getByLabel('Название');
    const sourceInput = main.getByLabel('Источник');
    const instructionInput = main.getByLabel('Задание');
    await expect(titleInput, 'название из черновика').toHaveValue(DRAFT_TITLE);
    await expect(sourceInput, 'источник из черновика').toHaveValue(DRAFT_SOURCE);
    await expect(instructionInput, 'задание из черновика').toHaveValue(DRAFT_INSTRUCTION_TEXT);

    // Эталоны бледным прямо в пропусках (номера сквозные по упражнению).
    await expect(main.getByText('Пропуск 1, эталон: was')).toBeVisible();
    await expect(main.getByText('Пропуск 2, эталон: were')).toBeVisible();
    await expect(main.getByText('Пропуск 3, эталон: were')).toBeVisible();
    await expect(
      main.getByText('Пропуск 3: ещё верно — «was»'),
      'доп. вариант эталона строкой под пунктом',
    ).toBeVisible();

    // Банк слов черновика и счётчики пунктов/пропусков.
    const bankList = main.getByRole('list', { name: 'Банк слов' });
    await expect(bankList, 'банк слов в предпросмотре').toBeVisible();
    await expect(bankList.getByRole('listitem')).toHaveCount(DRAFT_BANK.length);
    await expect(bankList).toContainText('was');
    await expect(bankList).toContainText('were');
    await expect(main.getByText('Пункты · 2 пункта · 3 пропуска')).toBeVisible();

    /* ── Правка названия и сохранение ── */
    const saveButton = main.getByRole('button', { name: 'Сохранить упражнение' });
    await expect(saveButton, 'с черновиком сохранять можно').toBeEnabled();

    await titleInput.fill('');
    await expect(saveButton, 'без названия «Сохранить» недоступна').toBeDisabled();
    await titleInput.fill(CREATED_TITLE);
    await expect(saveButton, 'название вернули — сохранение доступно').toBeEnabled();

    await saveButton.click();
    await page.waitForURL(/\/exercises\/7055$/, { timeout: 15_000 });

    // Ровно один POST / с отредактированным черновиком (без `id` пунктов).
    await expect
      .poll(() => calls.creates.length, { timeout: 20_000, message: 'POST / на сохранение' })
      .toBe(1);
    expect(calls.creates[0]).toEqual({
      title: CREATED_TITLE,
      source: DRAFT_SOURCE,
      instruction: DRAFT_INSTRUCTION_TEXT,
      bank: DRAFT_BANK,
      items: [
        {
          segments: DRAFT_ITEMS[0].segments,
          answers: DRAFT_ITEMS[0].answers,
          alternatives: DRAFT_ITEMS[0].alternatives,
        },
        {
          segments: DRAFT_ITEMS[1].segments,
          answers: DRAFT_ITEMS[1].answers,
          alternatives: DRAFT_ITEMS[1].alternatives,
        },
      ],
    });

    // Сохранённое упражнение открылось для прохождения.
    await expect
      .poll(() => calls.views, {
        timeout: 20_000,
        message: 'после сохранения открывается GET /:id',
      })
      .toContain(CREATED_ID);
    await expect(
      main.getByRole('heading', { level: 1, name: CREATED_TITLE }),
      'h1 прохождения — название сохранённого упражнения',
    ).toBeVisible({ timeout: 20_000 });
    await expect(page, 'title вкладки упражнения — «<Название> · Упражнения · <бренд>»').toHaveTitle(
      new RegExp(`${escapeRegExp(CREATED_TITLE)} · Упражнения · .+`),
      { timeout: 20_000 },
    );
    await expect(main.getByText('Из списка слов'), 'вид сохранённого упражнения').toBeVisible();
    await expect(main.getByText('2 пункта · 3 пропуска')).toBeVisible();
    await expect(main.getByText(DRAFT_INSTRUCTION_TEXT)).toBeVisible();
  });
});

/* ══════════════ прохождение typing (UI) ══════════════ */
uiDescribe('Прохождение typing /exercises/:id: один POST, разбор, итог и «Ещё раз» (UI)', () => {
  test('все пропуски → «Проверить» → ровно один POST /attempt → верно/неверно с эталоном → 2 из 3 → «Ещё раз» с новым attemptId', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubTextbookApi(page, {
      summary: [typingSummary(7001)],
      view: (id) => ({ status: 200, json: typingView(id) }),
      attempt: (body) => ({
        status: 201,
        json: gradeAttempt(TYPING_ORDER, TYPING_EXPECTED, body),
      }),
    });
    await openExercisesDesktop(page);

    const main = page.getByRole('main');
    await main.getByRole('link', { name: new RegExp(escapeRegExp(TYPING_TITLE)) }).click();
    await page.waitForURL(/\/exercises\/7001$/, { timeout: 15_000 });

    // ── Экран прохождения: заголовок, вид, подсказка ──
    await expect(
      main.getByRole('heading', { level: 1, name: TYPING_TITLE }),
      'h1 — название упражнения',
    ).toBeVisible({ timeout: 20_000 });
    await expect(main.getByText('Вписать', { exact: true }), 'бейдж вида').toBeVisible();
    await expect(main.getByText('2 пункта · 3 пропуска')).toBeVisible();
    await expect(main.getByText(TYPING_INSTRUCTION)).toBeVisible();

    const gap1 = main.getByRole('textbox', { name: 'Пропуск 1' });
    const gap2 = main.getByRole('textbox', { name: 'Пропуск 2' });
    const gap3 = main.getByRole('textbox', { name: 'Пропуск 3' });
    await expect(gap1, 'поле «Пропуск 1»').toBeVisible({ timeout: 20_000 });
    await expect(main.getByRole('textbox'), 'ровно три пропуска в typing').toHaveCount(3);

    const checkButton = main.getByRole('button', { name: 'Проверить' });
    await expect(checkButton, 'пустые пропуска — проверять нельзя').toBeDisabled();
    await expect(main.getByText('Осталось заполнить: 3 пропуска')).toBeVisible();

    await gap1.fill('was');
    await expect(main.getByText('Осталось заполнить: 2 пропуска')).toBeVisible();
    await gap2.fill('were');
    await expect(main.getByText('Осталось заполнить: 1 пропуск')).toBeVisible();
    await gap3.fill('was'); // заведомо неверно: эталон — were

    await expect(
      main.getByText('Все пропуски заполнены — можно проверять.'),
      'все пропуски заполнены',
    ).toBeVisible();
    await expect(checkButton, 'все пропуски заполнены — можно проверять').toBeEnabled();

    // ── Проверка: один POST /attempt со всеми ответами ──
    await checkButton.click();
    await expect(
      main.getByRole('heading', { level: 2, name: 'Верно 2 из 3 · 67%' }),
      'итог попытки — числа сервера',
    ).toBeVisible({ timeout: 20_000 });

    expect(calls.attempts, 'попытка уходит ровно одним POST').toHaveLength(1);
    const firstAttempt = calls.attempts[0];
    expect(firstAttempt.attemptId, 'attemptId — uuid').toMatch(UUID_RE);
    expect(firstAttempt.answers, 'в попытке — все ответы по пунктам').toEqual([
      { itemId: 'i1', answers: ['was'] },
      { itemId: 'i2', answers: ['were', 'was'] },
    ]);

    // ── Разбор: поля заменены вердиктом, у неверного — эталон ──
    await expect(main.getByRole('textbox'), 'в разборе полей ввода нет').toHaveCount(0);
    await expect(main.getByText('— верно', { exact: true }), 'два верных пропуска').toHaveCount(2);
    await expect(
      main.getByText('— неверно, верно: were', { exact: true }),
      'неверный пропуск подписан словами',
    ).toHaveCount(1);
    await expect(
      main.getByText('→ were', { exact: true }),
      'эталон рядом с неверным ответом',
    ).toBeVisible();
    await expect(main.getByRole('button', { name: 'Ещё раз' })).toBeVisible();
    await expect(
      main.getByRole('link', { name: 'К списку', exact: true }),
      'ссылка к библиотеке в разборе',
    ).toHaveAttribute('href', '/exercises');

    // ── «Ещё раз»: чистые пропуски и новый attemptId, запросов пока нет ──
    await main.getByRole('button', { name: 'Ещё раз' }).click();
    await expect(main.getByRole('textbox'), 'пропуска снова доступны').toHaveCount(3);
    await expect(gap1).toHaveValue('');
    await expect(gap2).toHaveValue('');
    await expect(gap3).toHaveValue('');
    await expect(
      main.getByRole('heading', { level: 2 }),
      'прошлый итог ушёл',
    ).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Проверить' })).toBeDisabled();
    await expect(main.getByText('Осталось заполнить: 3 пропуска')).toBeVisible();
    expect(calls.attempts, '«Ещё раз» сам по себе запрос не шлёт').toHaveLength(1);

    // ── Вторая попытка: все ответы верные → 3 из 3 ──
    await gap1.fill('was');
    await gap2.fill('were');
    await gap3.fill('were');
    await main.getByRole('button', { name: 'Проверить' }).click();
    await expect(
      main.getByRole('heading', { level: 2, name: 'Верно 3 из 3 · 100%' }),
      'итог второй попытки',
    ).toBeVisible({ timeout: 20_000 });

    expect(calls.attempts, 'вторая попытка — второй POST').toHaveLength(2);
    const secondAttempt = calls.attempts[1];
    expect(secondAttempt.attemptId, 'новый attemptId на новую попытку').toMatch(UUID_RE);
    expect(secondAttempt.attemptId, '«Ещё раз» — это другая попытка').not.toBe(
      firstAttempt.attemptId,
    );
    expect(secondAttempt.answers).toEqual([
      { itemId: 'i1', answers: ['was'] },
      { itemId: 'i2', answers: ['were', 'were'] },
    ]);
    await expect(main.getByText('— верно', { exact: true }), 'все три пропуска верные').toHaveCount(
      3,
    );
    await expect(main.getByText('→ were', { exact: true })).toHaveCount(0);
  });
});

/* ══════════════ прохождение bank (UI) ══════════════ */

uiDescribe('Прохождение bank /exercises/:id: тап «слово → пропуск», возврат, клавиатура и DnD (UI)', () => {
  test('тап по слову → тап по пропуску → возврат тапом; клавиатура (Enter/Backspace); drop из банка; проверка', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubTextbookApi(page, {
      summary: [bankSummary(7002)],
      view: (id) => ({ status: 200, json: bankView(id) }),
      attempt: (body) => ({
        status: 201,
        json: gradeAttempt(BANK_ORDER, BANK_EXPECTED, body),
      }),
    });
    await openExercisesDesktop(page);

    const main = page.getByRole('main');
    await main.getByRole('link', { name: new RegExp(escapeRegExp(BANK_TITLE)) }).click();
    await page.waitForURL(/\/exercises\/7002$/, { timeout: 15_000 });

    await expect(
      main.getByRole('heading', { level: 1, name: BANK_TITLE }),
      'h1 — название упражнения',
    ).toBeVisible({ timeout: 20_000 });
    await expect(main.getByText('Из списка слов', { exact: true }), 'бейдж вида').toBeVisible();
    await expect(main.getByText('2 пункта · 2 пропуска')).toBeVisible();

    // ── Банк слов: три чипа-кнопки с доступными именами ──
    const bankGroup = main.getByRole('group', { name: 'Банк слов' });
    await expect(bankGroup, 'банк слов в режиме `bank`').toBeVisible({ timeout: 20_000 });
    await expect(bankGroup.getByRole('button'), 'в банке три слова').toHaveCount(3);
    const wordWas = main.getByRole('button', { name: 'Слово «was»', exact: true });
    const wordWere = main.getByRole('button', { name: 'Слово «were»', exact: true });
    const wordWasUsed = main.getByRole('button', {
      name: 'Слово «was» — уже использовано',
      exact: true,
    });
    await expect(wordWas, 'чип «was»').toBeVisible();
    await expect(wordWere, 'чип «were»').toBeVisible();
    await expect(
      main.getByText(
        'Нажмите слово, затем пропуск — или перетащите слово в пропуск на компьютере.',
      ),
      'подсказка банка',
    ).toBeVisible();

    // Слоты пропусков — кнопки с подписью «Пропуск N» (тап и клавиатура).
    const slot1 = main.getByRole('button', { name: /^Пропуск 1\b/ });
    const slot2 = main.getByRole('button', { name: /^Пропуск 2\b/ });
    await expect(slot1, 'пустой слот 1').toHaveAccessibleName('Пропуск 1 — пусто');
    await expect(slot2, 'пустой слот 2').toHaveAccessibleName('Пропуск 2 — пусто');
    await expect(main.getByRole('button', { name: 'Проверить' })).toBeDisabled();
    await expect(main.getByText('Осталось заполнить: 2 пропуска')).toBeVisible();

    // ── Тап по слову → тап по пропуску ──
    await wordWas.click();
    await expect(wordWas, 'выбранное слово помечено `aria-pressed`').toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(
      main.getByText('Выбрано слово «was» — нажмите на пропуск, чтобы поставить его.'),
      'подсказка выбранного слова',
    ).toBeVisible();
    await expect(
      slot1,
      'пустой слот подсвечен как цель для тапа',
    ).toHaveAccessibleName('Пропуск 1 — пусто, нажмите, чтобы поставить выбранное слово');

    await slot1.click();
    await expect(slot1, 'слово в пропуске').toHaveText('was');
    await expect(slot1).toHaveAccessibleName(
      'Пропуск 1: was — нажмите, чтобы вернуть слово в банк',
    );
    await expect(wordWasUsed, 'слово из банка израсходовано').toBeDisabled();
    await expect(main.getByText('Осталось заполнить: 1 пропуск')).toBeVisible();

    // ── Возврат слова тапом по заполненному пропуску ──
    await slot1.click();
    await expect(slot1, 'слово вернулось в банк').toHaveAccessibleName('Пропуск 1 — пусто');
    await expect(wordWas, 'чип «was» снова доступен').toBeEnabled();
    await expect(wordWas).toHaveAttribute('aria-pressed', 'false');
    await expect(main.getByText('Осталось заполнить: 2 пропуска')).toBeVisible();

    // ── Клавиатура: Enter на слове → Enter на пропуске, Backspace возвращает ──
    await wordWas.focus();
    await page.keyboard.press('Enter');
    await expect(wordWas, 'Enter на чипе выбирает слово').toHaveAttribute('aria-pressed', 'true');
    await slot1.focus();
    await page.keyboard.press('Enter');
    await expect(slot1, 'Enter на слоте ставит слово').toHaveText('was');
    await expect(main.getByText('Осталось заполнить: 1 пропуск')).toBeVisible();

    await page.keyboard.press('Backspace');
    await expect(slot1, 'Backspace возвращает слово из пропуска в банк').toHaveAccessibleName(
      'Пропуск 1 — пусто',
    );
    await expect(wordWas, 'чип «was» снова доступен после Backspace').toBeEnabled();
    await expect(main.getByText('Осталось заполнить: 2 пропуска')).toBeVisible();

    // ── Перетаскивание (HTML5 DnD): на пропуск бросают слово из банка ──
    // Нативная доставка `drop` с `DataTransfer` — как её шлёт браузер при
    // перетаскивании чипа (`dataTransfer.setData('text/plain', index)`).
    await slot1.evaluate((el) => {
      const data = new DataTransfer();
      data.setData('text/plain', '0'); // индекс слова «was» в банке
      el.dispatchEvent(
        new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }),
      );
    });
    await expect(slot1, 'слово из банка поставлено перетаскиванием').toHaveText('was');
    await expect(wordWasUsed, 'слово из банка израсходовано').toBeDisabled();

    // ── Второй пропуск: тап по слову → тап по пропуску ──
    await wordWere.click();
    await slot2.click();
    await expect(slot2, 'второй пропуск заполнен словом «were»').toHaveText('were');
    await expect(main.getByText('Все пропуски заполнены — можно проверять.')).toBeVisible();
    const checkButton = main.getByRole('button', { name: 'Проверить' });
    await expect(checkButton, 'оба пропуска заполнены — можно проверять').toBeEnabled();

    // ── Проверка: один POST /attempt с ответами из банка ──
    await checkButton.click();
    await expect(
      main.getByRole('heading', { level: 2, name: 'Верно 2 из 2 · 100%' }),
      'итог попытки — числа сервера',
    ).toBeVisible({ timeout: 20_000 });

    expect(calls.attempts, 'попытка — ровно один POST').toHaveLength(1);
    const attempt = calls.attempts[0];
    expect(attempt.attemptId, 'attemptId — uuid').toMatch(UUID_RE);
    expect(attempt.answers, 'слова из банка ушли ответами по пунктам').toEqual([
      { itemId: 'i1', answers: ['was'] },
      { itemId: 'i2', answers: ['were'] },
    ]);
    await expect(main.getByRole('group', { name: 'Банк слов' }), 'банк скрыт в разборе').toHaveCount(
      0,
    );
    await expect(main.getByText('— верно', { exact: true }), 'оба пропуска верные').toHaveCount(2);
  });
});

/* ══════════════ ошибка сети на попытке (UI) ══════════════ */

uiDescribe('Ошибка сети при проверке: ответы не теряются, повтор с тем же attemptId (UI)', () => {
  test('обрыв POST /attempt → «Отправить ещё раз» уходит с тем же attemptId и теми же ответами', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    let failuresLeft = 1;
    const calls = await stubTextbookApi(page, {
      summary: [typingSummary(7003)],
      view: (id) => ({ status: 200, json: typingView(id) }),
      attempt: (body) => {
        if (failuresLeft > 0) {
          failuresLeft -= 1;
          return { abort: true };
        }
        return { status: 201, json: gradeAttempt(TYPING_ORDER, TYPING_EXPECTED, body) };
      },
    });
    await openExercisesDesktop(page);

    const main = page.getByRole('main');
    await main.getByRole('link', { name: new RegExp(escapeRegExp(TYPING_TITLE)) }).click();
    await page.waitForURL(/\/exercises\/7003$/, { timeout: 15_000 });

    const gap1 = main.getByRole('textbox', { name: 'Пропуск 1' });
    const gap2 = main.getByRole('textbox', { name: 'Пропуск 2' });
    const gap3 = main.getByRole('textbox', { name: 'Пропуск 3' });
    await expect(gap1).toBeVisible({ timeout: 20_000 });

    await gap1.fill('was');
    await gap2.fill('were');
    await gap3.fill('was');
    await main.getByRole('button', { name: 'Проверить' }).click();

    // ── Сеть оборвалась: алерт по-русски, ответы и поля на месте ──
    const alert = main.getByRole('alert').filter({ hasText: 'Ответы не отправились' });
    await expect(alert, 'алерт об ошибке отправки').toBeVisible({ timeout: 20_000 });
    await expect(
      alert,
      'русский текст ошибки сети',
    ).toContainText('Проверить не получилось — проверьте соединение и попробуйте ещё раз.');
    await expect(gap1, 'ответ 1 не потерян').toHaveValue('was');
    await expect(gap2, 'ответ 2 не потерян').toHaveValue('were');
    await expect(gap3, 'ответ 3 не потерян').toHaveValue('was');
    await expect(
      main.getByRole('button', { name: 'Проверить' }),
      'после обрыва можно повторить отправку',
    ).toBeEnabled();

    expect(calls.attempts, 'оборванная попытка — один POST').toHaveLength(1);
    const failedAttempt = calls.attempts[0];
    expect(failedAttempt.attemptId, 'attemptId оборванной попытки — uuid').toMatch(UUID_RE);
    expect(failedAttempt.answers).toEqual([
      { itemId: 'i1', answers: ['was'] },
      { itemId: 'i2', answers: ['were', 'was'] },
    ]);

    // ── «Отправить ещё раз» — тот же attemptId, те же ответы ──
    await alert.getByRole('button', { name: 'Отправить ещё раз' }).click();
    await expect(
      main.getByRole('heading', { level: 2, name: 'Верно 2 из 3 · 67%' }),
      'повтор принят — разбор и итог',
    ).toBeVisible({ timeout: 20_000 });

    expect(calls.attempts, 'повтор — второй POST').toHaveLength(2);
    const retriedAttempt = calls.attempts[1];
    expect(retriedAttempt.attemptId, 'повтор уходит с тем же attemptId').toBe(
      failedAttempt.attemptId,
    );
    expect(retriedAttempt.answers, 'повтор отправляет те же ответы').toEqual(
      failedAttempt.answers,
    );

    await expect(main.getByText('Ответы не отправились'), 'алерт ушёл после успеха').toHaveCount(0);
    await expect(main.getByRole('textbox'), 'в разборе полей ввода нет').toHaveCount(0);
    await expect(main.getByText('— верно', { exact: true })).toHaveCount(2);
    await expect(main.getByText('— неверно, верно: were', { exact: true })).toHaveCount(1);
    await expect(main.getByText('→ were', { exact: true })).toBeVisible();
  });
});

/* ══════════════ 390: без горизонтального скролла (UI) ══════════════ */

uiDescribe('Телефон 390: библиотека и прохождение без горизонтального скролла (UI)', () => {
  test('список, bank-тап и typing-поле 16px не растягивают страницу', async ({ connectedPage }) => {
    test.setTimeout(180_000);

    const page = connectedPage;
    await openDashboard(page, MOBILE);

    const calls = await stubTextbookApi(page, {
      summary: [mobileBankSummary(), mobileTypingSummary()],
      view: (id) =>
        id === MOBILE_BANK_ID
          ? { status: 200, json: MOBILE_BANK_VIEW }
          : { status: 200, json: MOBILE_TYPING_VIEW },
    });

    await openExercisesMobile(page);
    const main = page.getByRole('main');
    await expect(
      main.getByRole('link', { name: new RegExp(escapeRegExp(MOBILE_BANK_VIEW.title)) }),
      'библиотека на 390: длинная карточка',
    ).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(() => calls.list, {
        timeout: 20_000,
        message: 'на 390 список тоже запрашивает браузер',
      })
      .toBeGreaterThan(0);
    await expectNoHorizontalOverflow(page, main, 'библиотека на 390');

    // ── Bank на 390: тап по слову → тап по пропуску ──
    await main.getByRole('link', { name: new RegExp(escapeRegExp(MOBILE_BANK_VIEW.title)) }).click();
    await page.waitForURL(new RegExp(`/exercises/${MOBILE_BANK_ID}$`), { timeout: 15_000 });
    await expect(
      main.getByRole('heading', { level: 1, name: MOBILE_BANK_VIEW.title }),
      'h1 длинного упражнения на 390',
    ).toBeVisible({ timeout: 20_000 });
    await expectNoHorizontalOverflow(page, main, 'bank-упражнение на 390 (до ответов)');

    const wordWas = main.getByRole('button', { name: 'Слово «was»', exact: true });
    const wordLong = main.getByRole('button', {
      name: 'Слово «extraordinarily-long-word»',
      exact: true,
    });
    const slot1 = main.getByRole('button', { name: /^Пропуск 1\b/ });
    const slot2 = main.getByRole('button', { name: /^Пропуск 2\b/ });

    await wordWas.click();
    await slot1.click();
    await expect(slot1, 'слово поставлено тапом на 390').toHaveText('was');

    // Длинное слово банка в пропуске тоже переносится, а не растягивает экран.
    await wordLong.click();
    await slot2.click();
    await expect(slot2, 'длинное слово в пропуске').toHaveText('extraordinarily-long-word');
    await expectNoHorizontalOverflow(page, main, 'bank-упражнение на 390 (длинное слово в слоте)');
    await expect(
      main.getByText('Все пропуски заполнены — можно проверять.'),
      'оба пропуска заполнены тапом',
    ).toBeVisible();

    // ── Назад к списку и в typing: поле 16px, длинный ответ не ломает ширину ──
    await main.getByRole('link', { name: 'К списку упражнений' }).click();
    await page.waitForURL(/\/exercises$/, { timeout: 15_000 });

    const typingCard = main.getByRole('link', {
      name: new RegExp(escapeRegExp(MOBILE_TYPING_VIEW.title)),
    });
    await expect(typingCard, 'карточка typing на 390').toBeVisible({ timeout: 20_000 });
    await typingCard.click();
    await page.waitForURL(new RegExp(`/exercises/${MOBILE_TYPING_ID}$`), { timeout: 15_000 });

    const gap1 = main.getByRole('textbox', { name: 'Пропуск 1' });
    const gap2 = main.getByRole('textbox', { name: 'Пропуск 2' });
    await expect(gap1, 'поле пропуска на 390').toBeVisible({ timeout: 20_000 });
    await expect(
      gap1,
      'поле пропуска 16px — на телефоне фокус не вызывает зум',
    ).toHaveCSS('font-size', '16px');
    await expectNoHorizontalOverflow(page, main, 'typing-упражнение на 390');

    await gap1.fill('walked-extraordinarily-long-answer');
    await gap2.fill('went');
    await expect(
      main.getByText('Все пропуски заполнены — можно проверять.'),
      'все пропуски заполнены на 390',
    ).toBeVisible();
    await expectNoHorizontalOverflow(page, main, 'typing-упражнение на 390 (длинный ответ)');
  });
});

/* ══════════════ удаление из библиотеки (UI) ══════════════ */

uiDescribe('Удаление упражнения из библиотеки: подтверждение и обновление списка (UI)', () => {
  test('«Отмена» не удаляет; «Удалить» шлёт один DELETE и убирает карточку из списка', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    // Живой массив: удаление мутирует его — refresh() после DELETE получает
    // уже обновлённый список (как ответил бы сервер).
    const summary = [typingSummary(7001), bankSummary(7002)];
    const calls = await stubTextbookApi(page, {
      summary,
      remove: (id) => {
        const index = summary.findIndex((item) => item.id === id);
        if (index >= 0) summary.splice(index, 1);
        return { status: 200, json: { ok: true, id } };
      },
    });
    await openExercisesDesktop(page);

    const main = page.getByRole('main');
    const typingCard = main.getByRole('link', { name: new RegExp(escapeRegExp(TYPING_TITLE)) });
    await expect(typingCard, 'обе карточки в списке').toBeVisible({ timeout: 20_000 });
    await expect(
      main.getByRole('link', { name: new RegExp(escapeRegExp(BANK_TITLE)) }),
    ).toBeVisible();

    const deleteButton = main.getByRole('button', {
      name: `Удалить упражнение «${TYPING_TITLE}»`,
      exact: true,
    });

    // ── Открываем диалог и отменяем: ничего не удаляется ──
    await deleteButton.click();
    const dialog = page.getByRole('dialog', { name: 'Удалить упражнение?' });
    await expect(dialog, 'диалог подтверждения открылся').toBeVisible({ timeout: 15_000 });
    await expect(dialog, 'в диалоге — название упражнения').toContainText(TYPING_TITLE);
    await expect(
      dialog.getByText('Его попытки перестанут учитываться в «Плане».'),
      'диалог честно про попытки и «План»',
    ).toBeVisible();

    await dialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(dialog, '«Отмена» закрывает диалог').toBeHidden({ timeout: 10_000 });
    expect(calls.deletes, '«Отмена» не шлёт DELETE').toHaveLength(0);
    await expect(typingCard, 'карточка на месте после отмены').toBeVisible();

    // ── Подтверждаем удаление ──
    await deleteButton.click();
    const confirmDialog = page.getByRole('dialog', { name: 'Удалить упражнение?' });
    await expect(confirmDialog, 'диалог подтверждения открылся повторно').toBeVisible({
      timeout: 15_000,
    });
    await confirmDialog.getByRole('button', { name: 'Удалить', exact: true }).click();

    await expect(confirmDialog, 'диалог закрылся после удаления').toBeHidden({ timeout: 15_000 });
    await expect
      .poll(() => calls.deletes, { timeout: 20_000, message: 'DELETE /:id на подтверждение' })
      .toEqual([7001]);

    // Список обновился: удалённой карточки нет, вторая на месте.
    await expect(
      main.getByRole('link', { name: new RegExp(escapeRegExp(TYPING_TITLE)) }),
      'удалённая карточка ушла из списка после refresh()',
    ).toHaveCount(0);
    await expect(
      main.getByRole('link', { name: new RegExp(escapeRegExp(BANK_TITLE)) }),
      'вторая карточка осталась',
    ).toBeVisible();
    await expect(main.getByText('Пока нет упражнений'), 'список не пуст').toHaveCount(0);
  });
});
