import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';

// Продуктивное повторение, часть 2 — экран `/cards`
// (`tasks/todo/03_cards_production_review_ui.md`, решение D26).
//
// Задача добавила на экран третий режим ответа («Своими словами», cookie
// `cards-mode=production`), и здесь проверяется именно то, что видит и делает
// владелец:
//   1. ответ → «Проверить» → разбор модели (близость словами, обратная связь,
//      ошибки строкой «тема · как было → как надо») и **предложенная оценка**
//      предвыбранной кнопкой → «Подтвердить» пишет ровно одну запись
//      `POST /api/reviews` с `mode='production'` и `answer`;
//   2. право переоценки (D26): своя оценка вместо предложенной уходит вторым
//      полем `llmRating` — в строке `reviews` видно и мнение модели, и решение
//      владельца;
//   3. лимит дня: `productionRemaining === 0` → вместо поля человеческое
//      объяснение «…не осталось — N из N» и кнопки возврата к узнаванию,
//      отправки нет ни одной;
//   4. деградация без модели: `503 llm_unavailable` → алерт «Репетитор сейчас
//      недоступен», текст ответа **остаётся в поле**, отправку можно повторить,
//      а оценку владелец вправе поставить сам.
//
// ПОЧЕМУ МОКИ. За оценкой по смыслу стоит живая модель: детерминированного
// разбора от бесплатного провайдера не дождаться, а на стенде без ключа ручка
// отвечает `503`. Семантику ручки проверяет `cards-production.spec.ts` (API, с
// фейковым провайдером); здесь важен фронтенд, поэтому `POST /api/reviews/production`,
// `POST /api/reviews`, `GET /api/cards/queue` и `GET /api/progress/topics`
// подменяются через `page.route` — ответы заданы в тесте и не зависят от БД,
// дневного лимита владельца и доступности модели.
//
// ГРАБЛЯ: `page.route` видит **только клиентские** запросы страницы. Очередь
// `/cards` запрашивается в `useAsyncData` и при SSR идёт с сервера Nuxt (браузер
// её не видит), поэтому на `page.goto('/cards')` стаб не применился бы — экран
// показал бы настоящие карточки и настоящий остаток лимита. Лечится клиентским
// переходом: поднимаемся на `/` (дашборд, SSR) и оттуда заходим в раздел по
// ссылке рейла — тогда `useAsyncData` выполняется в браузере и попадает в стаб.
// Это и есть настоящий путь владельца, а не обход: клик по «Карточки» в рейле.
//
// Проверка «ушла ровно одна запись» — счётчик в самом стабе: `POST` не
// пробрасывается на backend, поэтому ни `reviews`, ни `error_events` владельца
// прогон не трогает (в отличие от `cards-production.spec.ts`, где оценки
// необратимы, D23).
//
// UI-часть включается только при `E2E_USE_BROWSER=true` (`e2e/.env`): при
// `false` фикстура `connectedPage` бросает исключение, а фикстуры разрешаются
// ещё до условий внутри теста — поэтому группа пропускается целиком
// (`describe.skip`), как в `cards-srs.spec.ts`.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/* ───────────────────────── данные стабов ───────────────────────── */

/** Карточка-стаб: слово с переводом, которое владелец определяет своими словами. */
const CARD_ID = 9001;
const WORD = 'mortgage';
const TRANSLATION = 'ипотека';
const CONTEXT = 'They took out a mortgage to buy the house.';

/** Ответ владельца: текст, который потом уходит в `POST /api/reviews`. */
const ANSWER = 'Money you borrow from a bank to buy a house.';

/**
 * Ошибка, которую «нашла» модель.
 *
 * `excerpt` — дословный кусок ответа владельца (сервер вырезает его оттуда),
 * `topicCode` — код справочника: на экране должна быть **русская подпись**
 * темы из `GET /api/progress/topics`, а не код.
 */
const GRADE_ERROR = {
  topicCode: 'articles',
  excerpt: 'Money you borrow',
  correction: 'The money you borrow',
  confidence: 0.7,
};

/** Разбор модели: верный по смыслу ответ (близость 0.82 → «по смыслу верно»). */
const GRADE = {
  suggestedRating: 'good',
  closeness: 0.82,
  feedback: 'Смысл верный: деньги занимают в банке и возвращают с процентами.',
  errors: [GRADE_ERROR],
};

/** Справочник тем: без него ошибка показывалась бы кодом (`articles`). */
const TOPICS = [{ code: GRADE_ERROR.topicCode, labelRu: 'Артикли', weight: 1, active: true }];

/** Ошибка шлюза к модели (`POST /api/reviews/production` → 503). */
const LLM_UNAVAILABLE = {
  statusCode: 503,
  code: 'llm_unavailable',
  message: 'Репетитор сейчас недоступен — повторите позже',
};

/* ───────────────────────── типы стабов ───────────────────────── */

/** Интервал для кнопки оценки — как `CardOption` из `~/utils/cards`. */
interface CardOptionStub {
  rating: 'again' | 'hard' | 'good' | 'easy';
  dueAt: string;
  label: string;
  scheduledDays: number;
}

/** Ответ `GET /api/cards/queue` в объёме, нужном экрану. */
interface QueueStub {
  due: number;
  newTotal: number;
  newRemaining: number;
  done: number;
  newPerDay: number;
  /** Дневной лимит продукции (`0` — выключено). */
  productionPerDay: number;
  /** Сколько продуктивных повторов ещё можно сделать сегодня. */
  productionRemaining: number;
  nextDueAt: string | null;
  cards: Array<{
    id: number;
    direction: 'word_tr' | 'tr_word';
    state: string;
    lexeme: { text: string; translation: string; context: string };
    choices: string[] | null;
    options: CardOptionStub[];
  }>;
}

/** Что тест перехватил у страницы: счётчики и тела запросов. */
interface CardsCalls {
  /** Сколько раз браузер запросил очередь (первый заход + обновления после оценки). */
  queue: number;
  /** Тела `POST /api/reviews/production` — проверка ответа моделью. */
  production: Array<{ cardId: number; answer: string }>;
  /** Тела `POST /api/reviews` — итоговые оценки владельца. */
  reviews: Array<Record<string, unknown>>;
}

/** Настройка стабов: чем ответить на очередь и на «проверить». */
interface StubOptions {
  /** Переопределение полей очереди (например, `productionRemaining: 0`). */
  queue?: Partial<QueueStub>;
  /** Ответ `POST /api/reviews/production` (по умолчанию — разбор модели `GRADE`). */
  production?: { status: number; body: unknown };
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
 * `cards-srs.spec.ts`): бейдж висит `position: fixed` поверх угла экрана и
 * перехватывает клики. Правило добавлено стилем, чтобы пережить пере-монтирование
 * бейджа после навигаций.
 */
async function hideDevOverlay(page: Page) {
  await page.addStyleTag({
    content:
      '[data-vue-devtools], devframes-onboard, #devframes-onboard, .devframes-onboard, .devframes-onboard-panel, ' +
      'nuxt-error-overlay-badge, [data-my-bad] { display: none !important; }',
  });
}

/** Корень карточки на экране (`aria-label` начинается с «Карточка:»). */
function cardRootLocator(page: Page) {
  return page.locator('div[aria-label^="Карточка:"]');
}

/** Сегмент режима: `role="group"` + `aria-pressed` — один выбор из четырёх. */
function modeGroup(page: Page) {
  return page.getByRole('group', { name: 'Режим повторения' });
}

/** Очередь дня — стаб с одной карточкой; поля можно переопределить. */
function queueStub(overrides: Partial<QueueStub> = {}): QueueStub {
  return {
    due: 1,
    newTotal: 1,
    newRemaining: 1,
    done: 0,
    newPerDay: 10,
    productionPerDay: 5,
    productionRemaining: 2,
    nextDueAt: null,
    cards: [
      {
        id: CARD_ID,
        direction: 'word_tr',
        state: 'new',
        lexeme: { text: WORD, translation: TRANSLATION, context: CONTEXT },
        choices: [TRANSLATION, 'залог', 'аренда', 'вклад'],
        // Подписи интервалов — как их отдаёт сервер (`CardOption.label`).
        options: [
          {
            rating: 'again',
            dueAt: '2026-01-05T10:00:00.000Z',
            label: 'меньше минуты',
            scheduledDays: 0,
          },
          {
            rating: 'hard',
            dueAt: '2026-01-06T10:00:00.000Z',
            label: 'через 1 день',
            scheduledDays: 1,
          },
          {
            rating: 'good',
            dueAt: '2026-01-08T10:00:00.000Z',
            label: 'через 3 дня',
            scheduledDays: 3,
          },
          {
            rating: 'easy',
            dueAt: '2026-01-15T10:00:00.000Z',
            label: 'через 10 дней',
            scheduledDays: 10,
          },
        ],
      },
    ],
    ...overrides,
  };
}

/**
 * Подменить ручки экрана `/cards` в браузере.
 *
 * Пути сравниваем по `pathname` (как `stubProfilePanelData` в
 * `chat-sessions-profile.spec.ts`): клиент идёт на свой origin (`/api/**`), а
 * префикс `E2E_API_URL` (backend на 3001) в браузерных запросах не участвует.
 * Стаб на `POST /api/reviews` регистрируется последним, но пути у ручек разные,
 * поэтому «продукция» и «оценка» не перекрываются.
 *
 * Оценки **не пробрасываются** на backend: прогон не должен создавать настоящие
 * `reviews` владельца (D23 — оценки не редактируются и не удаляются).
 */
async function stubCardsApi(page: Page, options: StubOptions = {}): Promise<CardsCalls> {
  const calls: CardsCalls = { queue: 0, production: [], reviews: [] };
  const queue = queueStub(options.queue);
  const production = options.production ?? { status: 200, body: GRADE };

  await page.route(
    (url) => url.pathname === '/api/cards/queue',
    (route) => {
      calls.queue += 1;
      return route.fulfill({ status: 200, json: queue });
    },
  );

  await page.route(
    (url) => url.pathname === '/api/progress/topics',
    (route) => route.fulfill({ status: 200, json: TOPICS }),
  );

  await page.route(
    (url) => url.pathname === '/api/reviews/production',
    (route) => {
      calls.production.push(route.request().postDataJSON());
      return route.fulfill({ status: production.status, json: production.body });
    },
  );

  await page.route(
    (url) => url.pathname === '/api/reviews',
    (route) => {
      calls.reviews.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, json: { ok: true } });
    },
  );

  return calls;
}

/**
 * Открыть `/cards` клиентским переходом и включить режим «Своими словами».
 *
 * Почему не `page.goto('/cards')` — см. шапку файла: SSR-запрос очереди идёт с
 * сервера Nuxt и `page.route` его не перехватывает. Переход по ссылке рейла
 * заставляет `useAsyncData` отработать в браузере, и очередь приходит из стаба.
 */
async function openCardsInProductionMode(page: Page, calls: CardsCalls): Promise<void> {
  const rail = page.getByRole('navigation', { name: 'Разделы приложения' });
  await rail.getByRole('link', { name: 'Карточки', exact: true }).click();
  await page.waitForURL(/\/cards$/, { timeout: 15_000 });

  const segment = modeGroup(page);
  await expect(segment).toBeVisible({ timeout: 20_000 });

  // Стаб применился: очередь запрошена браузером, а не сервером Nuxt.
  await expect
    .poll(() => calls.queue, {
      timeout: 20_000,
      message:
        'клиентский переход на /cards должен запрашивать очередь из браузера — иначе стаб не применён',
    })
    .toBeGreaterThan(0);

  const productionButton = segment.getByRole('button', { name: 'Своими словами' });
  await expect(productionButton, 'по умолчанию режим самооценки').toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await productionButton.click();
  await expect(productionButton).toHaveAttribute('aria-pressed', 'true');
}

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

uiDescribe('Экран /cards: режим «Своими словами» (UI)', () => {
  test('ответ → разбор модели → «Подтвердить» пишет ровно одну оценку с mode = production', async ({
    connectedPage,
  }) => {
    // Экран делает несколько последовательных запросов (очередь, «проверить»,
    // оценка, перезапрос очереди) — даём запас по времени.
    test.setTimeout(120_000);

    const page = connectedPage;
    await page.setViewportSize({ width: 1440, height: 900 });

    await loginInBrowser(page);
    // Дашборд — точка старта клиентского перехода в раздел (SSR-загрузка без стабов).
    await page.goto(`${BASE_URL}/`);
    await waitForHydration(page);
    await hideDevOverlay(page);

    const calls = await stubCardsApi(page);
    await openCardsInProductionMode(page, calls);

    // ── Карточка продукции: слово и контекст, оборот (перевод) скрыт ──
    const card = cardRootLocator(page);
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card).toContainText(WORD);
    await expect(card, {
      message: 'в продукции контекст — подсказка, он виден и без оборота',
    }).toContainText(CONTEXT);
    await expect(card, {
      message: 'перевод нельзя видеть до ответа: владелец пишет определение по памяти',
    }).not.toContainText(TRANSLATION);

    // ── Поле ответа: подпись, счётчик символов, предел 2000 ──
    const field = page.getByLabel('Ваше определение своими словами');
    await expect(field).toBeVisible();
    await expect(field).toHaveAttribute('maxlength', '2000');
    await expect(page.getByText('0 / 2000')).toBeVisible();

    await field.fill(ANSWER);
    await expect(page.getByText(`${ANSWER.length} / 2000`)).toBeVisible();

    // ── «Проверить» → разбор модели ──
    const checkButton = page.getByRole('button', { name: /^Проверить/ });
    await expect(checkButton, 'кнопка проверки активна при непустом ответе').toBeEnabled();
    await checkButton.click();

    await expect(page.getByText('по смыслу верно')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(GRADE.feedback)).toBeVisible();

    // Ошибка письма: подпись темы из справочника, «как было → как надо».
    const errorRow = page.locator('li', { hasText: 'Артикли' }).first();
    await expect(errorRow).toBeVisible();
    await expect(errorRow).toContainText(GRADE_ERROR.excerpt);
    await expect(errorRow).toContainText(GRADE_ERROR.correction);
    await expect(errorRow, { message: 'вместо кода темы — подпись из справочника' }).not.toContainText(
      GRADE_ERROR.topicCode,
    );

    // ── Право переоценки: предложение модели предвыбрано ──
    await expect(page.getByText(/Модель считает:/)).toContainText('Good');
    const confirm = page.getByRole('button', { name: /^Подтвердить: Good/ });
    await expect(confirm).toBeVisible();

    // Рядом — ровно три остальные оценки (предложенная ушла в подтверждение).
    const ratings = page.getByRole('group', { name: 'Оценка карточки' });
    await expect(ratings.getByRole('button')).toHaveCount(3);
    await expect(ratings.getByRole('button', { name: /^Hard/ })).toBeVisible();
    await expect(ratings.getByRole('button', { name: /^Easy/ })).toBeVisible();
    await expect(ratings.getByRole('button', { name: /^Again/ })).toBeVisible();

    // Проверка — один запрос к модели, FSRS не двигался: оценку ставит владелец.
    expect(calls.production).toHaveLength(1);
    expect(calls.production[0]).toMatchObject({ cardId: CARD_ID, answer: ANSWER });
    expect(calls.reviews, '«Проверить» не пишет оценку').toHaveLength(0);

    // ── Клавиатура: Shift+Enter — перенос строки, Enter — проверка ──
    await field.press('Shift+Enter');
    await expect(field).toHaveValue(`${ANSWER}\n`);
    expect(calls.production, 'Shift+Enter не должен проверять ответ').toHaveLength(1);

    // Хвостовой перенос строки — **не** изменение ответа: экран сравнивает тексты
    // без крайних пробелов (на проверку уходит `answer.trim()`), сервер — тоже
    // (кэш разбора и `error_events` считаются по обрезанному тексту). Разбор
    // остаётся актуальным, поэтому подсказки нет: иначе она пугала бы владельца,
    // который просто начал новую строку.
    await expect(
      page.getByText(/Ответ изменился/),
      'перенос строки в конце не делает разбор устаревшим — на сервер уходит тот же текст',
    ).toBeHidden();

    // Настоящая правка текста → разбор относится к прежнему ответу, экран это говорит.
    const staleHint = page.getByText(/Ответ изменился/);
    await field.fill(`${ANSWER} Always repay it.`);
    await expect(staleHint).toBeVisible();

    // Вернули прежний текст — разбор снова актуален.
    await field.fill(ANSWER);
    await expect(staleHint).toBeHidden();

    await field.press('Enter');
    await expect
      .poll(() => calls.production.length, {
        timeout: 20_000,
        message: 'Enter в поле — это «Проверить»',
      })
      .toBe(2);
    expect(calls.production[1], 'на проверку уходит ответ без хвостовых переводов строк').toMatchObject(
      { cardId: CARD_ID, answer: ANSWER },
    );
    await expect(page.getByText(/Ответ изменился/)).toBeHidden();

    // ── «Подтвердить» → одна запись `POST /api/reviews` ──
    await confirm.click();

    await expect
      .poll(() => calls.reviews.length, {
        timeout: 20_000,
        message: 'подтверждение оценки должно отправить ровно один POST /api/reviews',
      })
      .toBe(1);

    expect(calls.reviews[0]).toMatchObject({
      cardId: CARD_ID,
      rating: 'good',
      mode: 'production',
      answer: ANSWER,
    });
    expect(
      calls.reviews[0],
      'подтвердил предложение модели — llmRating не нужен (сервер возьмёт его сам)',
    ).not.toHaveProperty('llmRating');

    // Карточка ушла из очереди до следующего срока — экран показывает «всё».
    await expect(page.getByText('На сегодня всё')).toBeVisible({ timeout: 20_000 });
    await expect(field).toBeHidden();
    expect(calls.reviews, 'вторая запись не появляется').toHaveLength(1);
  });

  test('переоценка владельцем: своя оценка уходит с llmRating = предложение модели', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await page.setViewportSize({ width: 1440, height: 900 });

    await loginInBrowser(page);
    await page.goto(`${BASE_URL}/`);
    await waitForHydration(page);
    await hideDevOverlay(page);

    const calls = await stubCardsApi(page);
    await openCardsInProductionMode(page, calls);

    const field = page.getByLabel('Ваше определение своими словами');
    await expect(field).toBeVisible({ timeout: 20_000 });
    await field.fill(ANSWER);
    await page.getByRole('button', { name: /^Проверить/ }).click();
    await expect(page.getByRole('button', { name: /^Подтвердить: Good/ })).toBeVisible({
      timeout: 20_000,
    });

    // Владелец не согласен с моделью: модель сказала Good, он ставит Hard.
    const ratings = page.getByRole('group', { name: 'Оценка карточки' });
    await ratings.getByRole('button', { name: /^Hard/ }).click();

    await expect
      .poll(() => calls.reviews.length, {
        timeout: 20_000,
        message: 'своя оценка должна записаться одним POST /api/reviews',
      })
      .toBe(1);

    expect(calls.reviews[0]).toMatchObject({
      cardId: CARD_ID,
      rating: 'hard',
      mode: 'production',
      answer: ANSWER,
      llmRating: 'good',
    });
    await expect(page.getByText('На сегодня всё')).toBeVisible({ timeout: 20_000 });
  });

  test('лимит дня: productionRemaining = 0 — объяснение по-человечески и ни одной отправки', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await page.setViewportSize({ width: 1440, height: 900 });

    await loginInBrowser(page);
    await page.goto(`${BASE_URL}/`);
    await waitForHydration(page);
    await hideDevOverlay(page);

    // Лимит 3 и остаток 0 — ветка «сегодня не осталось» (не «выключено в настройках»).
    const calls = await stubCardsApi(page, {
      queue: { productionPerDay: 3, productionRemaining: 0 },
    });
    await openCardsInProductionMode(page, calls);

    // ── Вместо поля — объяснение и что делать дальше ──
    await expect(
      page.getByText(/Продуктивных повторов на сегодня не осталось — 3 из 3/),
      { message: 'остаток лимита объясняется словами, а не кодом 429' },
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel('Ваше определение своими словами')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Проверить/ })).toHaveCount(0);

    const toSelf = page.getByRole('button', { name: 'К самооценке' });
    await expect(toSelf).toBeVisible();
    await expect(page.getByRole('button', { name: 'С выбором ответа' })).toBeVisible();

    // Ни проверки, ни оценки: отправлять нечего.
    expect(calls.production, 'при исчерпанном лимите модель не спрашивают').toHaveLength(0);
    expect(calls.reviews, 'при исчерпанном лимите оценка не пишется').toHaveLength(0);

    // ── Возврат к узнаванию работает и ничего не записывает ──
    await toSelf.click();
    await expect(page.getByRole('button', { name: /^Показать ответ/ })).toBeVisible({
      timeout: 20_000,
    });
    expect(calls.production).toHaveLength(0);
    expect(calls.reviews).toHaveLength(0);
  });

  test('деградация без модели: 503 — текст ответа остаётся в поле, отправку можно повторить', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await page.setViewportSize({ width: 1440, height: 900 });

    await loginInBrowser(page);
    await page.goto(`${BASE_URL}/`);
    await waitForHydration(page);
    await hideDevOverlay(page);

    const calls = await stubCardsApi(page, {
      production: { status: 503, body: LLM_UNAVAILABLE },
    });
    await openCardsInProductionMode(page, calls);

    const field = page.getByLabel('Ваше определение своими словами');
    await expect(field).toBeVisible({ timeout: 20_000 });
    await field.fill(ANSWER);

    const checkButton = page.getByRole('button', { name: /^Проверить/ });
    await checkButton.click();

    // ── Алерт «репетитора нет»: это не «ошибка сервера» и не «плохой ответ» ──
    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible({ timeout: 20_000 });
    await expect(alert).toContainText('Репетитор сейчас недоступен');
    await expect(alert).toContainText('Ответ сохранён');

    // Написанное не пропало, и отправку можно повторить.
    await expect(field, { message: 'при отказе модели текст ответа не теряется' }).toHaveValue(
      ANSWER,
    );
    await expect(checkButton).toBeEnabled();

    // Оценку владелец вправе поставить сам, не дожидаясь репетитора: предлагать
    // модели нечего, поэтому в ряду все четыре оценки.
    const ratings = page.getByRole('group', { name: 'Оценка карточки' });
    await expect(ratings.getByRole('button')).toHaveCount(4);

    // Модель отказала — оценки «вслепую» не пишутся.
    expect(calls.reviews, 'без разбора моделью оценка сама не уходит').toHaveLength(0);

    // ── Повторная проверка доступна: тот же текст уходит ещё раз ──
    await checkButton.click();
    await expect
      .poll(() => calls.production.length, {
        timeout: 20_000,
        message: 'после отказа модели отправку можно повторить',
      })
      .toBe(2);
    expect(calls.production[1], 'на повторную проверку уходит тот же текст').toMatchObject({
      cardId: CARD_ID,
      answer: ANSWER,
    });
    await expect(field).toHaveValue(ANSWER);
  });
});
