import { test, expect } from '../fixtures';
import type { Locator, Page } from '@playwright/test';

// Режим «Упражнения» на `/cards` — UI-часть задачи 10.1
// (`tasks/todo/10.1_primitive_exercises_to_cards.md`).
//
// D32: дневной набор на примитивах `mask`/`choice`/`typing`/`order` — это
// интерактивный способ повторения карточек, поэтому он живёт четвёртым режимом
// в «Карточках» (`cards-mode=exercises`), а раздел `/exercises` остался честной
// заглушкой под учебниковые упражнения (шаг 10.2). Контракт ручек
// (`GET /api/exercises/daily`, `POST /api/exercises/attempt`) уже покрыт
// `exercises.spec.ts` (API-стиль, живой backend). Здесь проверяется то, что
// видит и делает владелец: прохождение набора по одному заданию, разбор с
// вердиктом и эталоном, итог, пустое состояние, клавиатура, офлайн и телефон,
// плюс заглушка `/exercises`.
//
// ПОЧЕМУ МОКИ (`page.route`). Набор дня собирается из словаря владельца по
// рецептам и правильных ответов в заданиях не содержит (эталон приходит только
// в ответе попытки). Детерминированно пройти именно `choice` + `typing` +
// `order` и получить ровно 2/3 на живой БД нельзя: в наборе окажутся какие
// угодно слова, а в сиде рецептов v1 примитива `typing` вообще нет. Поэтому
// `GET /api/exercises/daily` и `POST /api/exercises/attempt` подменяются
// стабами: данные заданий, разбор и процент заданы в тесте и не зависят от
// словаря, дневного лимита и порядка обхода рецептов.
//
// ГРАБЛЯ (та же, что в `cards-production-ui.spec.ts`). `page.route` видит
// **только клиентские** запросы. Поток упражнений загружает набор в
// `useAsyncData('exercises-daily', …)` и живёт только при `cards-mode=exercises`;
// поэтому `page.goto('/cards')` с этой cookie отправил бы запрос с сервера Nuxt
// (стаб не применился бы). Лечится клиентским путём владельца: поднимаемся на
// `/` (дашборд, SSR), переходим по ссылке рейла в «Карточки» (клиентский
// переход) и включаем сегмент «Упражнения» — тогда поток монтируется в браузере
// и `GET /api/exercises/daily` попадает в стаб.
//
// `POST /api/exercises/attempt` на backend **не пробрасывается**: счётчик в
// самом стабе. Поэтому прогон не пишет строк в `exercise_attempts` владельца
// (история append-only, удалить её через API нельзя) — и «ровно один POST»
// проверяется честно, без абсолютных счётчиков БД.
//
// UI-часть включается только при `E2E_USE_BROWSER=true` (`e2e/.env`): при
// `false` фикстура `connectedPage` бросает исключение, а фикстуры разрешаются
// ещё до условий внутри теста — поэтому группа пропускается целиком
// (`describe.skip`), как в `cards-srs.spec.ts`/`page-titles.spec.ts`.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Десктоп (`lg+`: рейл виден) и телефон из критериев (390). */
const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

/** `attemptId` — uuid: его ждёт DTO попытки (`POST /api/exercises/attempt`). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Дата набора (`YYYY-MM-DD`) — на экране не показывается, но в контракте обязательна. */
const SET_DATE = '2026-12-14';

/* ───────────────────────── стабы: типы и данные ───────────────────────── */

type RendererStub = 'mask' | 'choice' | 'typing' | 'order';

/** `prompt` задания в объёме, нужном экрану (правильного ответа здесь нет). */
interface PromptStub {
  before?: string;
  after?: string;
  question?: string;
  options?: string[];
  words?: string[];
  hint?: string;
}

/** Задание дневного набора — как его отдаёт `GET /api/exercises/daily`. */
interface ItemStub {
  itemId: string;
  recipeKey: string;
  renderer: RendererStub;
  lexemeId: number;
  prompt: PromptStub;
  steps: Array<{ renderer: RendererStub; prompt: PromptStub }>;
}

/** Ответ `GET /api/exercises/daily`. */
interface DailySetStub {
  date: string;
  reason?: 'no_lexemes';
  items: ItemStub[];
}

/** Тело `POST /api/exercises/attempt` — ровно то, что ушло из браузера. */
interface AttemptBody {
  attemptId: string;
  startedAt: string;
  answers: Array<{ itemId: string; answer: string }>;
}

/** Что тест перехватил у страницы. */
interface ExercisesCalls {
  /** Сколько раз браузер запросил дневной набор (заход + «Ещё раз»). */
  daily: number;
  /** Тела `POST /api/exercises/attempt` — по одному на прохождение. */
  attempts: AttemptBody[];
}

/** Задание-стаб: `prompt` верхнего уровня = `prompt` первого шага (как в API v1). */
function itemStub(
  itemId: string,
  recipeKey: string,
  renderer: RendererStub,
  lexemeId: number,
  prompt: PromptStub,
): ItemStub {
  return { itemId, recipeKey, renderer, lexemeId, prompt, steps: [{ renderer, prompt }] };
}

// `itemId` — uuid: экран кладёт его в ответы, а сервер по нему находит задание.
const ID_CHOICE = 'a0000001-0000-4000-8000-000000000001';
const ID_TYPING = 'a0000002-0000-4000-8000-000000000002';
const ID_ORDER = 'a0000003-0000-4000-8000-000000000003';
const ID_CHOICE_2 = 'a0000004-0000-4000-8000-000000000004';
const ID_LONG_CHOICE = 'a0000005-0000-4000-8000-000000000005';
const ID_LONG_ORDER = 'a0000006-0000-4000-8000-000000000006';

/* ── набор из трёх примитивов (главный кейс) ── */

const CHOICE_QUESTION = 'Как это по-английски: «дирижабль»?';
const CHOICE_OPTIONS = ['lantern', 'zeppelin', 'compass', 'kayak'];
/** Верный вариант — второй (`zeppelin`): проверяем, что уходит именно он. */
const CHOICE_ANSWER = CHOICE_OPTIONS[1];

const TYPING_QUESTION = 'Напишите по-английски: «фонарь»';
/** Заведомо неверный ввод: сервер вернёт «Неверно» и эталон. */
const TYPING_ANSWER = 'lamp';
const TYPING_EXPECTED = 'lantern';

/** Предложение для перестановки: все слова разные — клик по слову однозначен. */
const ORDER_ANSWER = 'A copper lantern burned beside the garden gate';
const ORDER_HINT = 'медный фонарь у садовой калитки';
/** Те же слова вразброс (порядок не совпадает с предложением). */
const ORDER_WORDS = ['lantern', 'gate', 'A', 'beside', 'burned', 'the', 'copper', 'garden'];

/** Набор из трёх заданий: `choice` + `typing` + `order`. */
function threeItemSet(): DailySetStub {
  return {
    date: SET_DATE,
    items: [
      itemStub(ID_CHOICE, 'translate_choice', 'choice', 101, {
        question: CHOICE_QUESTION,
        options: CHOICE_OPTIONS,
      }),
      // В сиде рецептов v1 примитива `typing` нет, но контракт его знает — экран
      // обязан его нарисовать, поэтому ключ рецепта в стабе свой (`translate_typing`).
      itemStub(ID_TYPING, 'translate_typing', 'typing', 102, { question: TYPING_QUESTION }),
      itemStub(ID_ORDER, 'order_sentence', 'order', 103, {
        words: ORDER_WORDS,
        hint: ORDER_HINT,
      }),
    ],
  };
}

/** Разбор: первый и третий ответы верные, второй — нет (итог 2/3 → 67 %). */
function threeItemResult() {
  return {
    results: [
      { itemId: ID_CHOICE, correct: true, expected: CHOICE_ANSWER },
      { itemId: ID_TYPING, correct: false, expected: TYPING_EXPECTED },
      { itemId: ID_ORDER, correct: true, expected: ORDER_ANSWER },
    ],
    correct: 2,
    total: 3,
    percent: 67,
  };
}

/* ── набор для клавиатуры: два задания с выбором (клавиши 1..4) ── */

const KEYBOARD_QUESTION_1 = 'Как это по-английски: «байдарка»?';
const KEYBOARD_OPTIONS_1 = ['lantern', 'zeppelin', 'compass', 'kayak'];
const KEYBOARD_QUESTION_2 = 'Как это по-английски: «фонарь»?';
const KEYBOARD_OPTIONS_2 = ['compass', 'kayak', 'lantern', 'zeppelin'];

function keyboardSet(): DailySetStub {
  return {
    date: SET_DATE,
    items: [
      itemStub(ID_CHOICE, 'translate_choice', 'choice', 201, {
        question: KEYBOARD_QUESTION_1,
        options: KEYBOARD_OPTIONS_1,
      }),
      itemStub(ID_CHOICE_2, 'translate_choice', 'choice', 202, {
        question: KEYBOARD_QUESTION_2,
        options: KEYBOARD_OPTIONS_2,
      }),
    ],
  };
}

/** Клавиатурный прогон: оба ответа верные (клавиши выбирают нужные варианты). */
function keyboardResult() {
  return {
    results: [
      { itemId: ID_CHOICE, correct: true, expected: KEYBOARD_OPTIONS_1[3] },
      { itemId: ID_CHOICE_2, correct: true, expected: KEYBOARD_OPTIONS_2[2] },
    ],
    correct: 2,
    total: 2,
    percent: 100,
  };
}

/* ── набор с длинными текстами для 390 ── */

const LONG_CHOICE_QUESTION =
  'Как это по-английски: «предложение о медном фонаре, который горел у садовой калитки»?';
const LONG_CHOICE_OPTIONS = [
  'Extraordinarily long first option that must wrap on a narrow screen',
  'Second long option to check that nothing overflows the viewport',
  'short',
  'Third long option for the wrapping check on 390 pixels',
];

const LONG_ORDER_ANSWER =
  'The extraordinarily long sentence about a copper lantern burned beside garden';
const LONG_ORDER_HINT = 'предложение о медном фонаре у садовой калитки';
/** Те же слова вразброс; сборка идёт в этом же (неверном) порядке. */
const LONG_ORDER_WORDS = [
  'garden',
  'long',
  'The',
  'beside',
  'extraordinarily',
  'lantern',
  'sentence',
  'burned',
  'copper',
  'about',
  'a',
];

function longSet(): DailySetStub {
  return {
    date: SET_DATE,
    items: [
      itemStub(ID_LONG_CHOICE, 'translate_choice', 'choice', 301, {
        question: LONG_CHOICE_QUESTION,
        options: LONG_CHOICE_OPTIONS,
      }),
      itemStub(ID_LONG_ORDER, 'order_sentence', 'order', 302, {
        words: LONG_ORDER_WORDS,
        hint: LONG_ORDER_HINT,
      }),
    ],
  };
}

/** 1 из 2 → 50 %: и «Неверно» с длинным эталоном, и подсказка низкого процента. */
function longResult() {
  return {
    results: [
      { itemId: ID_LONG_CHOICE, correct: true, expected: LONG_CHOICE_OPTIONS[0] },
      { itemId: ID_LONG_ORDER, correct: false, expected: LONG_ORDER_ANSWER },
    ],
    correct: 1,
    total: 2,
    percent: 50,
  };
}

/* ── набор для повтора после ошибки сети: выбор → ввод ── */

const ID_RETRY_CHOICE = 'a0000011-0000-4000-8000-000000000011';
const ID_RETRY_TYPING = 'a0000012-0000-4000-8000-000000000012';

const RETRY_CHOICE_QUESTION = 'Как это по-английски: «компас»?';
const RETRY_CHOICE_OPTIONS = ['compass', 'lantern', 'kayak', 'zeppelin'];
/** Верный вариант — первый: клик по нему однозначен. */
const RETRY_CHOICE_ANSWER = RETRY_CHOICE_OPTIONS[0];
const RETRY_TYPING_QUESTION = 'Напишите по-английски: «фонарь»';
const RETRY_TYPING_ANSWER = 'lantern';

function retrySet(): DailySetStub {
  return {
    date: SET_DATE,
    items: [
      itemStub(ID_RETRY_CHOICE, 'translate_choice', 'choice', 401, {
        question: RETRY_CHOICE_QUESTION,
        options: RETRY_CHOICE_OPTIONS,
      }),
      itemStub(ID_RETRY_TYPING, 'translate_typing', 'typing', 402, {
        question: RETRY_TYPING_QUESTION,
      }),
    ],
  };
}

/** Разбор успешного повтора: оба ответа верные (2 из 2). */
function retryResult() {
  return {
    results: [
      { itemId: ID_RETRY_CHOICE, correct: true, expected: RETRY_CHOICE_ANSWER },
      { itemId: ID_RETRY_TYPING, correct: true, expected: RETRY_TYPING_ANSWER },
    ],
    correct: 2,
    total: 2,
    percent: 100,
  };
}

/* ── набор из одной перестановки: клавиша Backspace ── */

function orderOnlySet(): DailySetStub {
  return {
    date: SET_DATE,
    items: [
      itemStub(ID_ORDER, 'order_sentence', 'order', 403, {
        words: ORDER_WORDS,
        hint: ORDER_HINT,
      }),
    ],
  };
}

/** Разбор единственного задания: предложение собрано верно (1 из 1). */
function orderOnlyResult() {
  return {
    results: [{ itemId: ID_ORDER, correct: true, expected: ORDER_ANSWER }],
    correct: 1,
    total: 1,
    percent: 100,
  };
}

/* ── набор с пропуском в предложении (`mask`): с вариантами и без ── */

const ID_MASK_CHOICE = 'a0000021-0000-4000-8000-000000000021';
const ID_MASK_TYPING = 'a0000022-0000-4000-8000-000000000022';

/** `mask` с вариантами (`cloze_context`): вопроса нет — предложение читается целиком. */
const MASK_CHOICE_BEFORE = 'They took out a ';
const MASK_CHOICE_AFTER = ' to buy the house.';
const MASK_CHOICE_OPTIONS = ['mortgage', 'kitchen', 'bicycle', 'holiday'];
const MASK_CHOICE_ANSWER = MASK_CHOICE_OPTIONS[0];

/** `mask` без вариантов: слово вписывают в поле («Пропущенное слово»). */
const MASK_TYPING_BEFORE = 'A copper lantern burned beside the ';
const MASK_TYPING_AFTER = '.';
const MASK_TYPING_QUESTION = 'Впишите пропущенное слово из книги';
const MASK_TYPING_ANSWER = 'garden';

function maskSet(): DailySetStub {
  return {
    date: SET_DATE,
    items: [
      itemStub(ID_MASK_CHOICE, 'cloze_context', 'mask', 411, {
        before: MASK_CHOICE_BEFORE,
        after: MASK_CHOICE_AFTER,
        options: MASK_CHOICE_OPTIONS,
      }),
      itemStub(ID_MASK_TYPING, 'cloze_typing', 'mask', 412, {
        before: MASK_TYPING_BEFORE,
        after: MASK_TYPING_AFTER,
        question: MASK_TYPING_QUESTION,
      }),
    ],
  };
}

function maskResult() {
  return {
    results: [
      { itemId: ID_MASK_CHOICE, correct: true, expected: MASK_CHOICE_ANSWER },
      { itemId: ID_MASK_TYPING, correct: true, expected: MASK_TYPING_ANSWER },
    ],
    correct: 2,
    total: 2,
    percent: 100,
  };
}

/* ───────────────────────── помощники браузера ───────────────────────── */

/** Ждём гидрации Vue: иначе клик уйдёт до навешивания обработчиков (dev-рендер медленный). */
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

/**
 * Снять dev-плашку Nuxt с пути клика (подробно — `hideDevOverlay` в
 * `cards-srs.spec.ts`/`shell-rail.spec.ts`): бейдж висит `position: fixed`
 * поверх угла экрана, перехватывает клики и добавляет пиксели к
 * `documentElement.scrollHeight`.
 */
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

/** Сегмент режима на `/cards` — `role="group"` с этим доступным именем. */
function modeSegment(page: Page): Locator {
  return page.getByRole('group', { name: 'Режим повторения' });
}

/**
 * Подменить ручки потока упражнений в браузере.
 *
 * Пути сравниваем по `pathname`: клиент идёт на свой origin (`/api/**`, через
 * прокси Nitro), префикс `E2E_API_URL` (backend на 3001) в браузерных запросах
 * не участвует — как в `cards-production-ui.spec.ts`.
 *
 * `POST /attempt` **не пробрасывается** на backend: прогон не должен писать
 * строки в `exercise_attempts` владельца.
 *
 * `failAttempts` — сколько первых `POST /attempt` оборвать на уровне сети
 * (`route.abort`): так воспроизводится «сеть пропала при отправке» без 5xx от
 * сервера (у обрыва нет HTTP-статуса и тела, как у настоящей потери связи).
 */
async function stubExercisesApi(
  page: Page,
  options: { set: DailySetStub; result?: unknown; failAttempts?: number },
): Promise<ExercisesCalls> {
  const calls: ExercisesCalls = { daily: 0, attempts: [] };
  const result = options.result ?? threeItemResult();
  let failuresLeft = options.failAttempts ?? 0;

  await page.route(
    (url) => url.pathname === '/api/exercises/daily',
    (route) => {
      calls.daily += 1;
      return route.fulfill({ status: 200, json: options.set });
    },
  );

  await page.route(
    (url) => url.pathname === '/api/exercises/attempt',
    (route) => {
      // Тело записываем всегда — даже у оборванной попытки: именно по нему
      // видно, что повтор уходит тем же `attemptId` и с теми же ответами.
      calls.attempts.push(route.request().postDataJSON() as AttemptBody);

      if (failuresLeft > 0) {
        failuresLeft -= 1;
        return route.abort('failed');
      }

      return route.fulfill({ status: 201, json: result });
    },
  );

  return calls;
}

/**
 * Войти и встать на дашборд — точка старта клиентского перехода в «Карточки».
 */
async function openDashboard(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await loginInBrowser(page);
  // Вход администратора приземляет на `/admin` — там свой лейаут, без рейла.
  await page.goto(`${BASE_URL}/`);
  await waitForHydration(page);
  await hideDevOverlay(page);
}

/**
 * Включить режим «Упражнения» **клиентским путём** владельца: рейл → «Карточки»
 * → сегмент режима «Упражнения». Тогда поток монтируется в браузере и набор
 * приходит из стаба (почему не `page.goto('/cards')` — см. шапку файла).
 */
async function openExercisesMode(page: Page, calls: ExercisesCalls) {
  await railNav(page).getByRole('link', { name: 'Карточки', exact: true }).click();
  await page.waitForURL(/\/cards$/, { timeout: 15_000 });

  const segment = modeSegment(page);
  await expect(segment, 'сегмент режима на /cards').toBeVisible({ timeout: 20_000 });
  await segment.getByRole('button', { name: 'Упражнения' }).click();

  // Стаб применился: набор запросил браузер, а не сервер Nuxt.
  await expect
    .poll(() => calls.daily, {
      timeout: 20_000,
      message:
        'включение режима «Упражнения» должно запрашивать набор из браузера — иначе стаб не применён',
    })
    .toBeGreaterThan(0);
}

/**
 * То же на 390: рейл там — выезжающий drawer, его открывает «бургер».
 */
async function openExercisesModeMobile(page: Page, calls: ExercisesCalls) {
  const burger = page.locator('[aria-controls="app-rail"]');
  await expect(burger, '«бургер» мобильного drawer’а').toBeVisible({ timeout: 20_000 });
  await burger.click();

  const link = railNav(page).getByRole('link', { name: 'Карточки', exact: true });
  await expect(link, 'пункт «Карточки» в открытом drawer’е').toBeVisible({ timeout: 10_000 });
  await link.click();

  await page.waitForURL(/\/cards$/, { timeout: 15_000 });
  const segment = modeSegment(page);
  await expect(segment, 'сегмент режима на /cards (390)').toBeVisible({ timeout: 20_000 });
  await segment.getByRole('button', { name: 'Упражнения' }).click();

  await expect
    .poll(() => calls.daily, {
      timeout: 20_000,
      message: 'на 390 набор тоже должен прийти из браузерного стаба',
    })
    .toBeGreaterThan(0);
}

/**
 * Блок результата разбора («Верно»/«Неверно» + эталон) — `role="status"` с
 * вердиктом. Фильтр по тексту обязателен: `role="status"` умеют и живые
 * области уведомлений, а нам нужен именно разбор задания.
 */
function resultBlock(main: Locator): Locator {
  return main.getByRole('status').filter({ hasText: /Верно|Неверно/ });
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

/* ══════════════ прохождение набора и разбор (UI, 1440) ══════════════ */

uiDescribe('Карточки, режим «Упражнения»: прохождение дневного набора (UI)', () => {
  test('набор из трёх примитивов (choice → typing → order): 2/3, один POST /attempt со всеми ответами', async ({
    connectedPage,
  }) => {
    // Три задания, разбор по одному, «Ещё раз» — запросов несколько, даём запас.
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubExercisesApi(page, { set: threeItemSet() });
    await openExercisesMode(page, calls);

    const main = page.getByRole('main');
    const checkButton = main.getByRole('button', { name: 'Проверить' });
    const nextButton = main.getByRole('button', { name: 'Дальше' });

    // Один `h1` страницы — «Карточки» (скрытый, `sr-only`); режим упражнений
    // своего `h1` не добавляет.
    await expect(
      main.getByRole('heading', { level: 1, name: 'Карточки' }),
      'в разметке ровно один h1 страницы',
    ).toHaveCount(1, { timeout: 20_000 });

    // Счётчики и настройки карточек в этом режиме не мешают потоку заданий.
    await expect(
      main.getByText('К повторению'),
      'счётчики карточек в режиме упражнений скрыты',
    ).toHaveCount(0);
    await expect(
      main.getByRole('button', { name: /Новых в день:/ }),
      'настройки карточек в режиме упражнений скрыты',
    ).toHaveCount(0);

    /* ── Задание 1 из 3: выбор варианта → «Верно» ── */
    await expect(main.getByText('Задание 1 из 3')).toBeVisible({ timeout: 20_000 });
    await expect(main.getByText('Выбор варианта'), 'метка примитива в карточке').toBeVisible();
    await expect(main.getByText(CHOICE_QUESTION), 'вопрос задания').toBeVisible();

    const options = main.getByRole('group', { name: 'Варианты ответа' }).getByRole('button');
    await expect(options, 'в задании выбора — четыре варианта').toHaveCount(4);
    await expect(checkButton, 'пока вариант не выбран, проверять нечего').toBeDisabled();

    const chosen = options.nth(1);
    await expect(chosen, 'второй вариант — «zeppelin»').toContainText(CHOICE_ANSWER);
    await chosen.click();
    await expect(chosen, 'выбранный вариант подсвечен (`aria-pressed`)').toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(options.nth(0), 'выбор ровно один').toHaveAttribute('aria-pressed', 'false');
    await expect(checkButton).toBeEnabled();

    await checkButton.click();

    /* ── Задание 2 из 3: ввод → «Неверно» + эталон ── */
    await expect(main.getByText('Задание 2 из 3'), 'после «Проверить» — следующее задание').toBeVisible();
    await expect(main.getByText('Ввод ответа')).toBeVisible();
    await expect(main.getByText(TYPING_QUESTION)).toBeVisible();

    const field = main.getByLabel('Ваш ответ');
    await expect(field, 'поле ввода примитива `typing`').toBeVisible();
    await expect(field, 'предел длины — как EXERCISE_ANSWER_MAX в API').toHaveAttribute(
      'maxlength',
      '300',
    );
    await expect(checkButton, 'пустое поле — проверять нечего').toBeDisabled();

    await field.fill(TYPING_ANSWER);
    await expect(checkButton).toBeEnabled();
    await checkButton.click();

    /* ── Задание 3 из 3: перестановка слов → «Верно» ── */
    await expect(main.getByText('Задание 3 из 3')).toBeVisible();
    await expect(main.getByText('Перестановка слов')).toBeVisible();
    await expect(main.getByText(ORDER_HINT), 'подсказка — перевод лексемы').toBeVisible();

    const words = main.getByRole('group', { name: 'Слова предложения' }).getByRole('button');
    await expect(words, 'все слова предложения на месте').toHaveCount(ORDER_WORDS.length);
    await expect(checkButton, 'пока расставлены не все слова — проверять нечего').toBeDisabled();

    // Слова кликаем по одному в порядке предложения: клик ставит слово в конец.
    for (const word of ORDER_ANSWER.split(' ')) {
      await main
        .getByRole('group', { name: 'Слова предложения' })
        .getByRole('button', { name: word, exact: true })
        .click();
    }
    await expect(words, 'все слова расставлены — вразброс ничего не осталось').toHaveCount(0);
    await expect(checkButton, 'все слова на месте — можно проверять').toBeEnabled();

    await checkButton.click();

    /* ── Попытка: ровно один POST со всеми ответами ── */
    await expect(main.getByText('Разбор 1 из 3'), 'после последнего задания — разбор').toBeVisible({
      timeout: 20_000,
    });

    expect(calls.attempts, 'попытка уходит одним POST в конце набора').toHaveLength(1);

    const attempt = calls.attempts[0];
    expect(attempt.attemptId, 'attemptId — uuid, ключ идемпотентности попытки').toMatch(UUID_RE);
    expect(
      Number.isNaN(Date.parse(attempt.startedAt)),
      `startedAt — валидная дата (${attempt.startedAt})`,
    ).toBe(false);
    expect(attempt.answers, 'в попытке — все три ответа в порядке заданий').toEqual([
      { itemId: ID_CHOICE, answer: CHOICE_ANSWER },
      { itemId: ID_TYPING, answer: TYPING_ANSWER },
      { itemId: ID_ORDER, answer: ORDER_ANSWER },
    ]);

    /* ── Разбор 1: выбор варианта засчитан ── */
    const review1 = resultBlock(main);
    await expect(review1.locator('p').first(), 'вердикт первого задания').toHaveText('Верно');
    await expect(review1, 'и что ответил владелец').toContainText(`Ваш ответ: ${CHOICE_ANSWER}`);
    await nextButton.click();

    /* ── Разбор 2: ввод не засчитан — эталон и ответ владельца ── */
    await expect(main.getByText('Разбор 2 из 3')).toBeVisible();
    const review2 = resultBlock(main);
    await expect(review2.locator('p').first(), 'вердикт второго задания').toHaveText('Неверно');
    await expect(review2, 'эталон показывается после проверки').toContainText(
      `Правильный ответ: ${TYPING_EXPECTED}`,
    );
    await expect(review2, 'рядом — что ответил владелец').toContainText(
      `Ваш ответ: ${TYPING_ANSWER}`,
    );
    await nextButton.click();

    /* ── Разбор 3: перестановка засчитана ── */
    await expect(main.getByText('Разбор 3 из 3')).toBeVisible();
    const review3 = resultBlock(main);
    await expect(review3.locator('p').first(), 'вердикт третьего задания').toHaveText('Верно');
    await expect(review3, 'собранное предложение целиком').toContainText(
      `Ваш ответ: ${ORDER_ANSWER}`,
    );
    await nextButton.click();

    /* ── Итог: 2 из 3 → 67 % ── */
    await expect(
      main.getByRole('heading', { name: 'Набор пройден', exact: true }),
      'итог: 67 % — «Набор пройден» (без «провала»)',
    ).toBeVisible();
    await expect(main.getByText('2 из 3 верно — 67%'), 'итог числами').toBeVisible();
    await expect(
      main.getByText('Не всё получилось с первого раза'),
      'подсказка низкого процента при 67 % не показывается',
    ).toBeHidden();

    expect(calls.attempts, 'разбор не отправляет попытку повторно').toHaveLength(1);

    const again = main.getByRole('button', { name: 'Ещё раз' });
    await expect(again, 'в итоге есть «Ещё раз»').toBeVisible();
    await expect(
      main.getByRole('link', { name: 'К карточкам' }),
      'в «Карточках» ссылка на себя не нужна — режим переключается сегментом',
    ).toHaveCount(0);

    /* ── «Ещё раз» — это новый набор (новый GET /daily) и новый attemptId ── */
    await again.click();
    await expect
      .poll(() => calls.daily, { message: '«Ещё раз» перезапрашивает дневной набор' })
      .toBe(2);
    await expect(main.getByText('Задание 1 из 3'), 'набор начался заново').toBeVisible({
      timeout: 20_000,
    });
    expect(
      calls.attempts,
      'перезапуск не отправляет попытку: новый POST будет только после новых ответов',
    ).toHaveLength(1);
  });

  /* ══════════════ пропуск в предложении (`mask`) ══════════════ */

  test('пропуск в предложении (mask): вариант из списка и вписанное слово', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubExercisesApi(page, { set: maskSet(), result: maskResult() });
    await openExercisesMode(page, calls);

    const main = page.getByRole('main');
    const checkButton = main.getByRole('button', { name: 'Проверить' });

    /* ── Задание 1: пропуск + варианты (`cloze_context`), вопроса нет ── */
    await expect(main.getByText('Задание 1 из 2')).toBeVisible({ timeout: 20_000 });
    await expect(main.getByText('Пропуск в предложении'), 'метка примитива `mask`').toBeVisible();
    await expect(main.getByText(MASK_CHOICE_BEFORE.trim()), 'начало предложения').toBeVisible();
    await expect(main.getByText(MASK_CHOICE_AFTER.trim()), 'конец предложения').toBeVisible();
    await expect(
      main.getByTitle('Пропуск в предложении'),
      'пустой пропуск помечен многоточием',
    ).toBeVisible();
    await expect(checkButton, 'пока пропуск не заполнен — проверять нечего').toBeDisabled();

    const options = main.getByRole('group', { name: 'Варианты ответа' }).getByRole('button');
    await expect(options, 'варианты приходят в задании (`prompt.options`)').toHaveCount(
      MASK_CHOICE_OPTIONS.length,
    );

    await options.nth(0).click();
    await expect(
      main.getByTitle(`Пропуск: ${MASK_CHOICE_ANSWER}`),
      'выбранное слово встало в пропуск — предложение читается целиком',
    ).toBeVisible();
    await expect(checkButton).toBeEnabled();
    await checkButton.click();

    /* ── Задание 2: тот же примитив, но без вариантов — слово вписывается ── */
    await expect(main.getByText('Задание 2 из 2')).toBeVisible();
    await expect(main.getByText('Пропуск в предложении')).toBeVisible();
    await expect(main.getByText(MASK_TYPING_QUESTION)).toBeVisible();
    await expect(main.getByText(MASK_TYPING_BEFORE.trim())).toBeVisible();

    const gapField = main.getByLabel('Пропущенное слово');
    await expect(gapField, 'пропуск без вариантов заполняется полем ввода').toBeVisible();
    await expect(checkButton, 'пустое поле — проверять нечего').toBeDisabled();

    await gapField.fill(MASK_TYPING_ANSWER);
    await expect(
      main.getByTitle(`Пропуск: ${MASK_TYPING_ANSWER}`),
      'вписанное слово видно в пропуске',
    ).toBeVisible();
    await checkButton.click();

    /* ── Один POST со всеми ответами ── */
    await expect(main.getByText('Разбор 1 из 2')).toBeVisible({ timeout: 20_000 });
    expect(calls.attempts, 'попытка уходит одним POST в конце набора').toHaveLength(1);
    expect(calls.attempts[0].answers, 'ответы — то, что выбрали и вписали').toEqual([
      { itemId: ID_MASK_CHOICE, answer: MASK_CHOICE_ANSWER },
      { itemId: ID_MASK_TYPING, answer: MASK_TYPING_ANSWER },
    ]);

    /* ── Разбор 1: эталон встал в пропуск предложения ── */
    const review1 = resultBlock(main);
    await expect(review1.locator('p').first(), 'вердикт первого задания').toHaveText('Верно');
    await expect(review1, 'рядом — ответ владельца').toContainText(
      `Ваш ответ: ${MASK_CHOICE_ANSWER}`,
    );
    await expect(
      main.getByText(MASK_CHOICE_BEFORE.trim()),
      'в разборе предложение показано целиком (до пропуска)',
    ).toBeVisible();
    await expect(main.getByText(MASK_CHOICE_AFTER.trim())).toBeVisible();

    await main.getByRole('button', { name: 'Дальше' }).click();
    await expect(main.getByText('Разбор 2 из 2')).toBeVisible();
    const review2 = resultBlock(main);
    await expect(review2.locator('p').first(), 'вердикт второго задания').toHaveText('Верно');
    await expect(review2).toContainText(`Ваш ответ: ${MASK_TYPING_ANSWER}`);
  });

  /* ══════════════ ошибка сети и повтор с тем же attemptId ══════════════ */

  test('ошибка сети на попытке: «Отправить ещё раз» тем же attemptId и без потери ответов', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    // Первый `POST /attempt` обрывается на уровне сети, второй — успешный: ровно
    // тот сценарий, ради которого ручка идемпотентна по `attemptId`.
    const calls = await stubExercisesApi(page, {
      set: retrySet(),
      result: retryResult(),
      failAttempts: 1,
    });
    await openExercisesMode(page, calls);

    const main = page.getByRole('main');
    const checkButton = main.getByRole('button', { name: 'Проверить' });

    /* ── Задание 1: выбор варианта ── */
    await expect(main.getByText('Задание 1 из 2')).toBeVisible({ timeout: 20_000 });
    await main
      .getByRole('group', { name: 'Варианты ответа' })
      .getByRole('button')
      .nth(0)
      .click();
    await checkButton.click();

    /* ── Задание 2: ввод ответа; на нём же уходит попытка ── */
    await expect(main.getByText('Задание 2 из 2')).toBeVisible();
    const field = main.getByLabel('Ваш ответ');
    await field.fill(RETRY_TYPING_ANSWER);
    await checkButton.click();

    /* ── Обрыв сети: не молчаливая ошибка, а объяснение и действие ── */
    const alert = main.getByRole('alert').filter({ hasText: 'Ответы не отправились' });
    await expect(alert, 'ошибка сети — алерт с объяснением').toBeVisible({ timeout: 20_000 });
    await expect(alert, 'подсказка, что делать владельцу').toContainText(
      'Не удалось проверить ответы — проверьте соединение',
    );

    expect(calls.attempts, 'первая отправка попытки ушла').toHaveLength(1);
    const firstAttempt = calls.attempts[0];

    // Набранное не потеряно: задание на месте, в поле — тот же ответ, разбора нет.
    await expect(main.getByText('Задание 2 из 2'), 'задание осталось на экране').toBeVisible();
    await expect(field, 'введённый ответ не потерян').toHaveValue(RETRY_TYPING_ANSWER);
    await expect(main.getByText(/^Разбор \d+ из/), 'без ответа сервера разбора нет').toHaveCount(0);

    /* ── «Отправить ещё раз»: тот же attemptId, те же ответы ── */
    await alert.getByRole('button', { name: 'Отправить ещё раз' }).click();

    await expect(
      main.getByText('Разбор 1 из 2'),
      'повтор удался — экран показал разбор',
    ).toBeVisible({ timeout: 20_000 });

    expect(calls.attempts, 'повтор — второй POST той же попытки').toHaveLength(2);
    const retryAttempt = calls.attempts[1];
    expect(retryAttempt.attemptId, 'повтор уходит с тем же attemptId').toBe(
      firstAttempt.attemptId,
    );
    expect(retryAttempt.startedAt, 'и с тем же началом попытки').toBe(firstAttempt.startedAt);
    expect(retryAttempt.answers, 'ответы не потеряны — те же два').toEqual(firstAttempt.answers);
    expect(firstAttempt.answers).toEqual([
      { itemId: ID_RETRY_CHOICE, answer: RETRY_CHOICE_ANSWER },
      { itemId: ID_RETRY_TYPING, answer: RETRY_TYPING_ANSWER },
    ]);

    /* ── Разбор пришёл от сервера и относится к той же попытке ── */
    const review1 = resultBlock(main);
    await expect(review1.locator('p').first(), 'вердикт первого задания').toHaveText('Верно');
    await main.getByRole('button', { name: 'Дальше' }).click();
    await expect(main.getByText('Разбор 2 из 2')).toBeVisible();
    await expect(resultBlock(main).locator('p').first(), 'вердикт второго задания').toHaveText(
      'Верно',
    );
  });

  /* ══════════════ пустое состояние ══════════════ */

  test('пустой набор (reason: no_lexemes) — «Пока нечего упражнять» и ссылка в словарь', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubExercisesApi(page, {
      set: { date: SET_DATE, reason: 'no_lexemes', items: [] },
    });
    await openExercisesMode(page, calls);

    const main = page.getByRole('main');

    // Пустой словарь — не ошибка: экран объясняет, что делать дальше.
    await expect(main.getByText('Пока нечего упражнять'), 'заголовок пустого состояния').toBeVisible(
      { timeout: 20_000 },
    );
    await expect(main.getByText('Задания собираются из ваших слов')).toBeVisible();

    const toDictionary = main.getByRole('link', { name: 'Добавить слова' });
    await expect(toDictionary, 'ссылка ведёт в словарь').toBeVisible();
    await expect(toDictionary).toHaveAttribute('href', '/dictionary');

    // Ни заданий, ни кнопки проверки, ни попытки — отправлять нечего.
    await expect(main.getByText('Задание 1 из')).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Проверить' })).toHaveCount(0);
    expect(calls.attempts, 'на пустом наборе попытка не отправляется').toHaveLength(0);

    // Ссылка рабочая: клиентский переход в словарь.
    await toDictionary.click();
    await page.waitForURL(/\/dictionary$/, { timeout: 15_000 });
  });

  /* ══════════════ клавиатура ══════════════ */

  test('клавиатура: 1..4 выбирают вариант, Enter — «Проверить» и «Дальше»', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubExercisesApi(page, { set: keyboardSet(), result: keyboardResult() });
    await openExercisesMode(page, calls);

    const main = page.getByRole('main');
    await expect(main.getByText('Задание 1 из 2')).toBeVisible({ timeout: 20_000 });

    // Фокус снимаем с кнопки сегмента: `Enter` на кнопке/ссылке экран трактует
    // как её клик (`onEnter` в `components/exercises/ExerciseFlow.vue`), и
    // «Проверить» по Enter превратилось бы в повторное переключение режима. Клик
    // по нейтральному тексту уже уводит фокус на `body` (Chromium), а `blur` —
    // страховка на случай другой эвристики.
    await main.getByText('Задание 1 из 2').click();
    await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body) active.blur();
    });

    const options = main.getByRole('group', { name: 'Варианты ответа' }).getByRole('button');
    const checkButton = main.getByRole('button', { name: 'Проверить' });
    const nextButton = main.getByRole('button', { name: 'Дальше' });

    await expect(checkButton, 'без ответа «Проверить» неактивна').toBeDisabled();

    // ── Клавиша 1 — первый вариант ──
    await page.keyboard.press('1');
    await expect(options.nth(0), 'клавиша 1 выбирает первый вариант').toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(checkButton, 'выбор с клавиатуры включает «Проверить»').toBeEnabled();

    // ── Клавиша 4 — четвёртый вариант (выбор переезжает, а не добавляется) ──
    await page.keyboard.press('4');
    await expect(options.nth(3), 'клавиша 4 выбирает четвёртый вариант').toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(options.nth(0), 'выбор ровно один').toHaveAttribute('aria-pressed', 'false');

    // ── Enter — «Проверить»: переход ко второму заданию ──
    await page.keyboard.press('Enter');
    await expect(main.getByText('Задание 2 из 2'), 'Enter — «Проверить»').toBeVisible();

    // ── Клавиши 2 и 3 на втором задании ──
    await page.keyboard.press('2');
    await expect(options.nth(1), 'клавиша 2 выбирает второй вариант').toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.keyboard.press('3');
    await expect(options.nth(2), 'клавиша 3 выбирает третий вариант').toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(options.nth(1)).toHaveAttribute('aria-pressed', 'false');

    // ── Enter на последнем задании отправляет попытку ──
    await page.keyboard.press('Enter');
    await expect(main.getByText('Разбор 1 из 2'), 'Enter отправляет попытку').toBeVisible({
      timeout: 20_000,
    });

    expect(calls.attempts, 'клавиатурный прогон — один POST').toHaveLength(1);
    expect(calls.attempts[0].answers, 'выбраны именно те варианты, что нажаты').toEqual([
      { itemId: ID_CHOICE, answer: KEYBOARD_OPTIONS_1[3] },
      { itemId: ID_CHOICE_2, answer: KEYBOARD_OPTIONS_2[2] },
    ]);

    // ── Enter в разборе — «Дальше» ──
    await page.keyboard.press('Enter');
    await expect(main.getByText('Разбор 2 из 2'), 'Enter — «Дальше»').toBeVisible();
    await expect(nextButton, 'кнопка «Дальше» на месте').toBeVisible();

    await page.keyboard.press('Enter');
    await expect(
      main.getByRole('heading', { name: 'Все ответы верные', exact: true }),
      'после последнего «Дальше» — итог',
    ).toBeVisible();
    await expect(main.getByText('2 из 2 верно — 100%')).toBeVisible();
  });

  test('клавиатура: Backspace возвращает последнее слово в перестановке', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubExercisesApi(page, { set: orderOnlySet(), result: orderOnlyResult() });
    await openExercisesMode(page, calls);

    const main = page.getByRole('main');
    await expect(main.getByText('Задание 1 из 1')).toBeVisible({ timeout: 20_000 });

    // Перемешанные слова — кнопки группы; поставленное слово уходит из группы в
    // строку собранного предложения. Поэтому счётчик группы и есть «сколько ещё
    // не поставлено», а поставленное слово ищется по имени в пределах `<main>`.
    // Группа и её кнопки — разные локаторы: искать кнопку по имени нужно
    // внутри группы, а не внутри уже отфильтрованной коллекции кнопок.
    const poolGroup = main.getByRole('group', { name: 'Слова предложения' });
    const pool = poolGroup.getByRole('button');
    const checkButton = main.getByRole('button', { name: 'Проверить' });
    const words = ORDER_ANSWER.split(' ');

    await expect(pool, 'все слова предложения — вразброс').toHaveCount(words.length);
    await expect(
      main.getByText('Нажимайте слова по порядку'),
      'пустое предложение — подсказка на месте',
    ).toBeVisible();
    await expect(checkButton, 'собирать нечего — проверять нечего').toBeDisabled();

    /* ── Два слова в предложении ── */
    await poolGroup.getByRole('button', { name: words[0], exact: true }).click();
    await poolGroup.getByRole('button', { name: words[1], exact: true }).click();
    await expect(pool, 'два слова ушли в предложение').toHaveCount(words.length - 2);
    await expect(
      main.getByRole('button', { name: words[1], exact: true }),
      'второе слово стоит в собранном предложении',
    ).toHaveCount(1);

    /* ── Backspace возвращает последнее слово назад ── */
    await page.keyboard.press('Backspace');
    await expect(pool, 'последнее слово вернулось вразброс').toHaveCount(words.length - 1);
    await expect(
      poolGroup.getByRole('button', { name: words[1], exact: true }),
      'вернулось именно последнее слово',
    ).toBeVisible();
    await expect(
      poolGroup.getByRole('button', { name: words[0], exact: true }),
      'первое слово осталось в предложении',
    ).toHaveCount(0);
    await expect(checkButton, 'поставлено не всё — проверять ещё нельзя').toBeDisabled();

    /* ── Второй Backspace очищает предложение целиком ── */
    await page.keyboard.press('Backspace');
    await expect(pool, 'предложение снова пустое').toHaveCount(words.length);
    await expect(main.getByText('Нажимайте слова по порядку')).toBeVisible();
    await expect(checkButton).toBeDisabled();

    // Backspace на пустом предложении — no-op, а не ошибка.
    await page.keyboard.press('Backspace');
    await expect(pool, 'на пустом предложении Backspace ничего не ломает').toHaveCount(
      words.length,
    );

    /* ── Собираем предложение заново: ответ не потерян ── */
    for (const word of words) {
      await poolGroup.getByRole('button', { name: word, exact: true }).click();
    }
    await expect(pool, 'все слова расставлены').toHaveCount(0);
    await expect(checkButton).toBeEnabled();
    await checkButton.click();

    await expect(main.getByText('Разбор 1 из 1')).toBeVisible({ timeout: 20_000 });
    await expect(
      resultBlock(main).locator('p').first(),
      'собранное предложение совпало с эталоном',
    ).toHaveText('Верно');
    expect(calls.attempts, 'попытка ушла одним POST').toHaveLength(1);
    expect(calls.attempts[0].answers, 'в попытке — собранное предложение').toEqual([
      { itemId: ID_ORDER, answer: ORDER_ANSWER },
    ]);
  });

  /* ══════════════ офлайн ══════════════ */

  test('без сети режим «Упражнения» — объяснение и возврат к самооценке', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    const context = page.context();
    await openDashboard(page, DESKTOP);

    // Стабы те же, что у остальных кейсов: проверяем, что без сети браузер за
    // набором не ходит вовсе (запрос бы ушёл на живой backend).
    const calls = await stubExercisesApi(page, { set: threeItemSet() });
    const main = page.getByRole('main');

    try {
      // В «Карточки» заходим онлайн: очередь карточек приходит с сервера.
      await railNav(page).getByRole('link', { name: 'Карточки', exact: true }).click();
      await page.waitForURL(/\/cards$/, { timeout: 15_000 });
      const segment = modeSegment(page);
      await expect(segment).toBeVisible({ timeout: 20_000 });

      // ── Сеть пропала ──
      await context.setOffline(true);
      await expect(
        page.getByText(/Оценки сохранятся и отправятся/),
        'без сети экран карточек показывает офлайн-пометку',
      ).toBeVisible({ timeout: 20_000 });

      // ── Режим «Упражнения» без сети: не пустой экран и не молчаливая ошибка ──
      await segment.getByRole('button', { name: 'Упражнения' }).click();
      await expect(
        main.getByText('Упражнения офлайн недоступны'),
        'вместо потока заданий — понятное объяснение',
      ).toBeVisible({ timeout: 10_000 });
      await expect(main.getByText(/Задания собирает и проверяет сервер/)).toBeVisible();
      await expect(main.getByRole('button', { name: 'Проверить' })).toHaveCount(0);
      expect(calls.daily, 'без сети дневной набор не запрашивается').toBe(0);

      // ── «К самооценке» возвращает режим карточек ──
      await main.getByRole('button', { name: 'К самооценке' }).click();
      await expect(
        segment.getByRole('button', { name: 'Самооценка' }),
        'кнопка возвращает режим самооценки',
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(main.getByText('Упражнения офлайн недоступны')).toBeHidden();
      await expect
        .poll(
          async () =>
            (await page.context().cookies()).find((cookie) => cookie.name === 'cards-mode')?.value,
          { timeout: 10_000, message: 'возврат к самооценке пишет cookie `cards-mode=self`' },
        )
        .toBe('self');
    } finally {
      await context.setOffline(false).catch(() => {});
    }
  });
});

/* ══════════════ телефон 390 (UI) ══════════════ */

uiDescribe('Карточки, режим «Упражнения» на 390 (UI)', () => {
  test('на 390 нет горизонтального скролла: длинные варианты, перестановка, разбор и итог', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);

    const page = connectedPage;
    await openDashboard(page, MOBILE);

    const calls = await stubExercisesApi(page, { set: longSet(), result: longResult() });
    // На 390 рейла нет — в «Карточки» заходим через drawer.
    await openExercisesModeMobile(page, calls);

    const main = page.getByRole('main');
    await expect(main.getByText('Задание 1 из 2')).toBeVisible({ timeout: 20_000 });

    /* ── Задание 1: выбор с длинными вариантами ── */
    await expectNoHorizontalOverflow(page, main, 'задание 1 (выбор)');

    const options = main.getByRole('group', { name: 'Варианты ответа' }).getByRole('button');
    const optionCount = await options.count();
    expect(optionCount, 'четыре варианта ответа').toBe(LONG_CHOICE_OPTIONS.length);

    // Длинный вариант переносится (`break-words`), а не растягивает карточку:
    // каждая кнопка целиком внутри экрана.
    for (let index = 0; index < optionCount; index += 1) {
      const box = await options.nth(index).boundingBox();
      expect(box, `вариант ${index + 1} отрисован`).not.toBeNull();
      expect(box!.x, `вариант ${index + 1} начинается в пределах экрана`).toBeGreaterThanOrEqual(0);
      expect(
        box!.x + box!.width,
        `вариант ${index + 1} не вылезает за правый край (${Math.round(box!.x + box!.width)}px)`,
      ).toBeLessThanOrEqual(MOBILE.width + 1);
    }

    await options.nth(0).click();
    await main.getByRole('button', { name: 'Проверить' }).click();

    /* ── Задание 2: перестановка длинных слов ── */
    await expect(main.getByText('Задание 2 из 2')).toBeVisible();
    await expectNoHorizontalOverflow(page, main, 'задание 2 (перестановка)');

    const words = main.getByRole('group', { name: 'Слова предложения' }).getByRole('button');
    const wordCount = await words.count();
    expect(wordCount, 'все слова предложения на месте').toBe(LONG_ORDER_WORDS.length);

    for (let index = 0; index < wordCount; index += 1) {
      const box = await words.nth(index).boundingBox();
      expect(box, `слово ${index + 1} отрисовано`).not.toBeNull();
      expect(box!.x, `слово ${index + 1} начинается в пределах экрана`).toBeGreaterThanOrEqual(0);
      expect(
        box!.x + box!.width,
        `слово ${index + 1} не вылезает за правый край (${Math.round(box!.x + box!.width)}px)`,
      ).toBeLessThanOrEqual(MOBILE.width + 1);
    }

    // Собираем предложение в перемешанном порядке — заведомо неверный ответ
    // (эталон придёт в разборе и тоже длинный).
    for (const word of LONG_ORDER_WORDS) {
      await main
        .getByRole('group', { name: 'Слова предложения' })
        .getByRole('button', { name: word, exact: true })
        .click();
    }
    await expect(words, 'все слова расставлены').toHaveCount(0);
    await expectNoHorizontalOverflow(page, main, 'задание 2 (собранное предложение)');

    await main.getByRole('button', { name: 'Проверить' }).click();

    /* ── Разбор: длинные эталон и ответ владельца ── */
    await expect(main.getByText('Разбор 1 из 2')).toBeVisible({ timeout: 20_000 });
    await expectNoHorizontalOverflow(page, main, 'разбор 1');
    await main.getByRole('button', { name: 'Дальше' }).click();

    await expect(main.getByText('Разбор 2 из 2')).toBeVisible();
    const review2 = resultBlock(main);
    await expect(review2.locator('p').first(), 'перестановка не засчитана').toHaveText('Неверно');
    await expect(review2, 'длинный эталон переносится, а не растягивает страницу').toContainText(
      `Правильный ответ: ${LONG_ORDER_ANSWER}`,
    );
    await expectNoHorizontalOverflow(page, main, 'разбор 2 (длинный эталон)');
    await main.getByRole('button', { name: 'Дальше' }).click();

    /* ── Итог 50 %: нейтральная подсказка и тоже без скролла ── */
    await expect(main.getByText('1 из 2 верно — 50%')).toBeVisible();
    await expect(
      main.getByText('Не всё получилось с первого раза'),
      'при 50 % — нейтральная подсказка, а не «провал»',
    ).toBeVisible();
    await expectNoHorizontalOverflow(page, main, 'итог');
  });
});

/* ══════════════ заглушка /exercises (UI) ══════════════ */

uiDescribe('Экран /exercises: заглушка «Учебниковые упражнения» (UI)', () => {
  test('дневной набор больше не показывается: короткий текст и ссылка в «Карточки»', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await page.setViewportSize(DESKTOP);
    await loginInBrowser(page);

    // Считаем запросы к дневному набору из браузера: заглушка его не делает.
    let dailyRequests = 0;
    await page.route(
      (url) => url.pathname === '/api/exercises/daily',
      (route) => {
        dailyRequests += 1;
        return route.continue();
      },
    );

    await page.goto(`${BASE_URL}/exercises`);
    await waitForHydration(page);
    await hideDevOverlay(page);

    const main = page.getByRole('main');
    await expect(main, 'раздел отрисовался').toBeVisible({ timeout: 20_000 });

    // `title` вкладки — по правилу разделов: «Упражнения · <бренд>», даже без
    // запроса данных (бренд берётся из `useBranding()`).
    await expect(page, 'title вкладки — «Упражнения · <бренд>»').toHaveTitle(/^Упражнения · .+/);

    // `h1` раздела — скрытый (`sr-only`), он остаётся в разметке для скринридера.
    await expect(
      main.getByRole('heading', { level: 1, name: 'Упражнения' }),
      'в разметке ровно один h1 раздела',
    ).toHaveCount(1, { timeout: 20_000 });

    await expect(
      main.getByText('Учебниковые упражнения', { exact: true }),
      'заголовок заглушки',
    ).toBeVisible();
    await expect(main.getByText(/Здесь появятся упражнения из учебников/)).toBeVisible();

    // Дневного набора здесь больше нет: ни заданий, ни проверки, ни запроса.
    await expect(main.getByText('Задание 1 из')).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Проверить' })).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Ещё раз' })).toHaveCount(0);
    expect(dailyRequests, 'заглушка не запрашивает `/api/exercises/daily`').toBe(0);

    // Ссылка ведёт в «Карточки» — там теперь интерактивные задания.
    const toCards = main.getByRole('link', { name: 'Открыть «Карточки»' });
    await expect(toCards, 'ссылка на «Карточки»').toBeVisible();
    await expect(toCards).toHaveAttribute('href', '/cards');

    await toCards.click();
    await page.waitForURL(/\/cards$/, { timeout: 15_000 });
    await expect(
      page.getByRole('main').getByRole('heading', { level: 1, name: 'Карточки' }),
      'ссылка открывает «Карточки»',
    ).toHaveCount(1, { timeout: 20_000 });
    await expect(
      page.getByRole('group', { name: 'Режим повторения' }).getByRole('button', { name: 'Упражнения' }),
      'в «Карточках» есть режим «Упражнения»',
    ).toBeVisible();
  });
});
