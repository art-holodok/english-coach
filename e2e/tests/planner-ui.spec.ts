import { test, expect } from '../fixtures';
import type { Locator, Page } from '@playwright/test';

// Экран «План» `/plan` — UI-часть задач `tasks/todo/08.1_planner_activity.md`,
// `08.2_planner_tutor.md` и `plan_reading_activity.md` (чтение в «Плане»:
// строка «Чтение» в миксе, пятое поле «Чтение» в форме цели, доля чтения в
// карточке предложения и в черновике).
//
// Контракт ручек (`GET /api/planner/stats`, `PATCH /api/planner/goal`,
// `POST /api/planner/time`, `GET/PATCH /api/planner/plan`, `POST
// /api/planner/plan/propose`) уже покрыт `planner.spec.ts` и `planner-plan.spec.ts`
// (API-стиль, живой backend). Здесь проверяется то, что видит и делает владелец:
// «сегодня против цели», недельный график с ДВУМЯ показателями на день (баллы и
// минуты), серия дней и дни без занятий, открытия (D25) отдельной строкой, микс
// разделов, сохранение цели, анкета «зачем вы учите язык» с сохранением и
// предложением плана (карточка + черновик в форме цели), дрейф-подсказка,
// состояние ошибки с «Повторить», ошибка модели без «поломки» экрана и телефон 390.
//
// ПОЧЕМУ МОКИ (`page.route`). Числа «Плана» считаются по живым таблицам
// владельца (`reviews`, `exercise_attempts`, `essays`, `session_messages`,
// `drill_attempts`, `reading_events`, `planner_activity_time`) — детерминированно
// получить в dev-БД «12,5 балла за сегодня при цели 40» и «серию 2 при 2 пропусках» нельзя,
// а `PATCH /goal`, `PATCH /plan` и `POST /plan/propose` меняли бы настоящую цель
// и анкету владельца (и тратили бы токены модели). Поэтому `GET /planner/stats`,
// `PATCH /planner/goal`, `GET/PATCH /planner/plan` и `POST /planner/plan/propose`
// подменяются стабами: данные, серия, цель, анкета и предложение заданы в тесте.
// Ни один из `PATCH`/`POST` на backend НЕ пробрасывается — прогон не трогает
// секцию `planner` в `settings` и не зовёт модель.
//
// ГРАБЛЯ (та же, что в `exercises-ui.spec.ts`). `page.route` видит **только
// клиентские** запросы. Страница грузит статистику в `await useAsyncData(...)`,
// поэтому при `page.goto('/plan')` запрос уходит с сервера Nuxt и стаб не
// применяется. Лечится клиентским переходом: поднимаемся на `/` (дашборд, SSR)
// и заходим в раздел по ссылке рейла (на 390 рейл — drawer, его открывает
// «бургер») — тогда `useAsyncData` выполняется в браузере и попадает в стаб.
// Это и настоящий путь владельца, а не обход.
//
// UI-часть включается только при `E2E_USE_BROWSER=true` (`e2e/.env`): при
// `false` фикстура `connectedPage` бросает исключение, а фикстуры разрешаются
// ещё до условий внутри теста — поэтому группа пропускается целиком
// (`describe.skip`), как в `exercises-ui.spec.ts`/`page-titles.spec.ts`.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Десктоп (`lg+`: рейл виден) и телефон из критериев (390). */
const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

/* ───────────────────────── стабы: типы и данные ───────────────────────── */

type PlannerModule = 'cards' | 'exercises' | 'essays' | 'chat' | 'drills' | 'reading';
type PlannerMixModule = 'cards' | 'exercises' | 'essays' | 'chat' | 'reading';

interface PlannerDayStub {
  date: string;
  intensity: number;
  seconds: number;
  byModule: Record<PlannerModule, number>;
}

interface PlannerGoalStub {
  dailyIntensity: number;
  mix: Record<PlannerMixModule, number>;
}

interface PlannerStatsStub {
  today: { date: string; intensity: number; seconds: number; goalIntensity: number };
  goal: PlannerGoalStub;
  days: PlannerDayStub[];
  streak: number;
  daysWithoutStudy: number;
  opens: { week: number; today: number; streak: number };
  /** Подсказка «план великоват/маловат» (`null` — всё в норме или цели нет). */
  drift: PlannerDriftStub;
}

type PlannerDriftStub = 'under' | 'over' | null;

interface PlannerProposalStub {
  dailyIntensity: number;
  mix: Record<PlannerMixModule, number>;
  rationale: string;
  generatedAt: string;
}

interface PlannerPlanStub {
  kind: 'maintain' | 'level_up' | null;
  targetLevel?: string;
  deadline?: string;
  minutesPerDay?: number;
  focus: 'speaking' | 'grammar' | 'both' | null;
  proposed: PlannerProposalStub | null;
}

/** Что тест перехватил у страницы. */
interface PlannerCalls {
  /** Сколько раз браузер запросил статистику (заход + «Повторить»). */
  stats: number;
  /** Тела `PATCH /api/planner/goal` — по одному на сохранение цели. */
  goalPatches: Array<Record<string, unknown>>;
  /** Тела `PATCH /api/planner/plan` — по одному на сохранение анкеты. */
  planPatches: Array<Record<string, unknown>>;
  /** Сколько раз звали модель (`POST /api/planner/plan/propose`). */
  proposes: number;
}

/** Нули по модулям — база для дня без активности. */
function zeroByModule(): Record<PlannerModule, number> {
  return { cards: 0, exercises: 0, essays: 0, chat: 0, drills: 0, reading: 0 };
}

/** Цель «не задана»: ноль баллов и нулевой микс (пять долей — с чтением). */
function zeroGoal(): PlannerGoalStub {
  return { dailyIntensity: 0, mix: { cards: 0, exercises: 0, essays: 0, chat: 0, reading: 0 } };
}

/**
 * Неделя `2026-12-14` (понедельник): 8..14 декабря, пустые дни — нули.
 *
 * Числа подобраны так, чтобы сходились все показатели экрана:
 *  - сумма интенсивности недели `4 + 8 + 5 + 12,5 = 29,5` → «29,5 балла»;
 *  - сумма секунд `300 + 600 + 120 + 480 = 1500` → «25 мин»;
 *  - микс недели (без отработок): карточки 18, упражнения 2, сочинения 7,5,
 *    занятия 2, чтение 0 → доли 61 / 7 / 25 / 7 / 0 %;
 *  - сегодня 12,5 при цели 40 → 31 %;
 *  - серия 2 (13 и 14 декабря), пропусков 2 (10 и 12 декабря) — ровно как
 *    считает сервер: полные дни без активности от первого дня занятий (9 дек.).
 */
const TODAY = '2026-12-14';

function weekDays(): PlannerDayStub[] {
  return [
    { date: '2026-12-08', intensity: 0, seconds: 0, byModule: zeroByModule() },
    {
      date: '2026-12-09',
      intensity: 4,
      seconds: 300,
      byModule: { ...zeroByModule(), cards: 4 },
    },
    { date: '2026-12-10', intensity: 0, seconds: 0, byModule: zeroByModule() },
    {
      date: '2026-12-11',
      intensity: 8,
      seconds: 600,
      byModule: { ...zeroByModule(), cards: 8 },
    },
    { date: '2026-12-12', intensity: 0, seconds: 0, byModule: zeroByModule() },
    {
      date: '2026-12-13',
      intensity: 5,
      seconds: 120,
      byModule: { ...zeroByModule(), exercises: 2, essays: 3 },
    },
    {
      date: TODAY,
      intensity: 12.5,
      seconds: 480,
      byModule: { ...zeroByModule(), cards: 6, essays: 4.5, chat: 2 },
    },
  ];
}

/** Цель владельца: 40 баллов в день и микс 40/30/20/10/0 (чтение пока не в цели). */
const GOAL_STUB: PlannerGoalStub = {
  dailyIntensity: 40,
  mix: { cards: 40, exercises: 30, essays: 20, chat: 10, reading: 0 },
};

/** Данные «Плана» с целью и активностью. */
function statsWithGoal(): PlannerStatsStub {
  const days = weekDays();
  return {
    today: { date: TODAY, intensity: 12.5, seconds: 480, goalIntensity: GOAL_STUB.dailyIntensity },
    goal: GOAL_STUB,
    days,
    streak: 2,
    daysWithoutStudy: 2,
    opens: { week: 5, today: 1, streak: 3 },
    drift: null,
  };
}

/** Те же данные, но цель стабильно не добирается — подсказка «великоват». */
function statsWithDrift(drift: PlannerDriftStub): PlannerStatsStub {
  return { ...statsWithGoal(), drift };
}

/** Данные «Плана» без цели и без активности: честные нули. */
function statsQuiet(): PlannerStatsStub {
  return {
    today: { date: TODAY, intensity: 0, seconds: 0, goalIntensity: 0 },
    goal: zeroGoal(),
    days: weekDays().map((day) => ({
      date: day.date,
      intensity: 0,
      seconds: 0,
      byModule: zeroByModule(),
    })),
    streak: 0,
    daysWithoutStudy: 0,
    opens: { week: 0, today: 0, streak: 0 },
    drift: null,
  };
}

/* ───────────────────────── стабы анкеты и предложения (8.2) ───────────────────────── */

/** Пустая анкета: так она выглядит до первого ответа владельца. */
const PLAN_EMPTY: PlannerPlanStub = { kind: null, focus: null, proposed: null };

/**
 * Заполненная анкета: «поднять уровень до B2 к 15.03.2026, 20 минут в день,
 * важнее говорение». Срок — в будущем относительно 2026-12-14 (день недели
 * выше), поэтому он проходит серверную проверку «строго позже сегодня».
 */
const PLAN_FILLED: PlannerPlanStub = {
  kind: 'level_up',
  targetLevel: 'B2',
  deadline: '2027-03-15',
  minutesPerDay: 20,
  focus: 'speaking',
  proposed: null,
};

/** Что вернула модель: числа ОТЛИЧНЫЕ от сохранённой цели (40), чтобы было видно подмену. */
const PROPOSAL_STUB: PlannerProposalStub = {
  dailyIntensity: 75,
  mix: { cards: 40, exercises: 20, essays: 20, chat: 10, reading: 10 },
  rationale:
    'За две недели вы занимались 9 дней из 14. Нагрузка 75 баллов и упор на разговор — посильный шаг к цели.',
  generatedAt: '2026-12-16T09:00:00.000Z',
};

/** Та же анкета, но с уже сохранённым предложением (карточка до следующего). */
const PLAN_WITH_PROPOSAL: PlannerPlanStub = { ...PLAN_FILLED, proposed: PROPOSAL_STUB };

/**
 * Та же неделя, что `weekDays()`, но нулями — сводка графика для тихого экрана.
 * Собирается тем же правилом, что `summary` в `WeekIntensity.vue`.
 */
const QUIET_WEEK_SUMMARY =
  'Интенсивность и время по дням. ' +
  'Вт 8: 0 баллов, 0 мин; ' +
  'Ср 9: 0 баллов, 0 мин; ' +
  'Чт 10: 0 баллов, 0 мин; ' +
  'Пт 11: 0 баллов, 0 мин; ' +
  'Сб 12: 0 баллов, 0 мин; ' +
  'Вс 13: 0 баллов, 0 мин; ' +
  'Пн 14 (сегодня): 0 баллов, 0 мин';

/**
 * Сводка недельного графика для `weekDays()` — та же строка, что уходит в
 * `aria-label` (`role="img"`): «Вт 8: 0 баллов, 0 мин; … Пн 14 (сегодня): …».
 */
const WEEK_SUMMARY =
  'Интенсивность и время по дням. ' +
  'Вт 8: 0 баллов, 0 мин; ' +
  'Ср 9: 4 балла, 5 мин; ' +
  'Чт 10: 0 баллов, 0 мин; ' +
  'Пт 11: 8 баллов, 10 мин; ' +
  'Сб 12: 0 баллов, 0 мин; ' +
  'Вс 13: 5 баллов, 2 мин; ' +
  'Пн 14 (сегодня): 12,5 балла, 8 мин';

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
 * `cards-srs.spec.ts`/`shell-rail.spec.ts`).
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

/**
 * Войти, встать на дашборд и зайти в `/plan` **клиентским переходом** по ссылке
 * рейла — тогда `useAsyncData` страницы отработает в браузере и статистика
 * придёт из стаба (почему не `page.goto` — см. шапку файла).
 */
async function openDashboard(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await loginInBrowser(page);
  // Вход администратора приземляет на `/admin` — там свой лейаут, без рейла.
  await page.goto(`${BASE_URL}/`);
  await waitForHydration(page);
  await hideDevOverlay(page);
}

/** Клик по «Плану» в рейле (десктоп: рейл виден всегда). */
async function openPlanDesktop(page: Page, calls: PlannerCalls) {
  await railNav(page).getByRole('link', { name: 'План', exact: true }).click();
  await page.waitForURL(/\/plan$/, { timeout: 15_000 });

  // Стаб применился: статистика запрошена браузером, а не сервером Nuxt.
  await expect
    .poll(() => calls.stats, {
      timeout: 20_000,
      message:
        'клиентский переход на /plan должен запрашивать статистику из браузера — иначе стаб не применён',
    })
    .toBeGreaterThan(0);
}

/** То же на 390: рейл там — выезжающий drawer, его открывает «бургер». */
async function openPlanMobile(page: Page, calls: PlannerCalls) {
  const burger = page.locator('[aria-controls="app-rail"]');
  await expect(burger, '«бургер» мобильного drawer’а').toBeVisible({ timeout: 20_000 });
  await burger.click();

  const link = railNav(page).getByRole('link', { name: 'План', exact: true });
  await expect(link, 'пункт «План» в открытом drawer’е').toBeVisible({ timeout: 10_000 });
  await link.click();

  await page.waitForURL(/\/plan$/, { timeout: 15_000 });
  await expect
    .poll(() => calls.stats, {
      timeout: 20_000,
      message: 'на 390 статистика тоже должна прийти из браузерного стаба',
    })
    .toBeGreaterThan(0);
}

/**
 * Подменить ручки «Плана» в браузере.
 *
 * Пути сравниваем по `pathname`: клиент идёт на свой origin (`/api/**`, через
 * прокси Nitro), префикс `E2E_API_URL` (backend на 3001) в браузерных запросах
 * не участвует — как в `exercises-ui.spec.ts`.
 *
 * `PATCH /goal` **не пробрасывается** на backend: прогон не должен менять цель
 * владельца. Ответ — присланная цель (её же ждёт форма).
 */
async function stubPlannerApi(
  page: Page,
  options: {
    /** `GET /api/planner/stats` — объект или функция, отдающая `{ status, json }`. */
    stats: PlannerStatsStub | (() => { status: number; json: unknown });
    /** `GET /api/planner/plan` — анкета (по умолчанию пустая). */
    plan?: PlannerPlanStub | (() => { status: number; json: unknown });
    /** Обработка `PATCH /planner/goal`: по умолчанию — эхо присланного тела. */
    patch?: (body: Record<string, unknown>) => { status: number; json: unknown };
    /** Обработка `PATCH /planner/plan`: по умолчанию — эхо поверх пустой анкеты. */
    planPatch?: (body: Record<string, unknown>) => { status: number; json: unknown };
    /** `POST /planner/plan/propose`: по умолчанию — `PROPOSAL_STUB` с `200`. */
    propose?: () => { status: number; json: unknown };
  },
): Promise<PlannerCalls> {
  const calls: PlannerCalls = { stats: 0, goalPatches: [], planPatches: [], proposes: 0 };

  await page.route(
    (url) => url.pathname === '/api/planner/stats',
    (route) => {
      calls.stats += 1;
      const payload = typeof options.stats === 'function' ? options.stats() : null;
      if (payload) return route.fulfill({ status: payload.status, json: payload.json as any });
      return route.fulfill({ status: 200, json: options.stats as any });
    },
  );

  await page.route(
    (url) => url.pathname === '/api/planner/goal',
    (route) => {
      const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
      calls.goalPatches.push(body);
      const handler = options.patch ?? (() => ({ status: 200, json: body }));
      const result = handler(body);
      return route.fulfill({ status: result.status, json: result.json as any });
    },
  );

  // Анкета: в одном пути и чтение, и сохранение — различаем по методу.
  await page.route(
    (url) => url.pathname === '/api/planner/plan',
    (route) => {
      if (route.request().method() === 'PATCH') {
        const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
        calls.planPatches.push(body);
        const handler =
          options.planPatch ??
          ((patch) => ({ status: 200, json: { ...PLAN_EMPTY, ...patch, proposed: null } }));
        const result = handler(body);
        return route.fulfill({ status: result.status, json: result.json as any });
      }

      const payload = typeof options.plan === 'function' ? options.plan() : null;
      if (payload) return route.fulfill({ status: payload.status, json: payload.json as any });
      return route.fulfill({ status: 200, json: (options.plan ?? PLAN_EMPTY) as any });
    },
  );

  // Предложение плана: модель не зовётся — отвечает стаб.
  await page.route(
    (url) => url.pathname === '/api/planner/plan/propose',
    (route) => {
      calls.proposes += 1;
      const handler = options.propose ?? (() => ({ status: 200, json: PROPOSAL_STUB }));
      const result = handler();
      return route.fulfill({ status: result.status, json: result.json as any });
    },
  );

  return calls;
}

/**
 * Секция экрана по её `h2` — так локаторы не зависят от порядка панелей.
 *
 * У каждой секции `aria-labelledby` на свой заголовок, поэтому в дереве
 * доступности она — `region` с именем панели («Сегодня», «Неделя», …).
 *
 * ГРАБЛЯ `filter({ has })` (из-за неё спека и падала): внутренний локатор в
 * `has:` ищется **относительно** внешнего элемента, поэтому `main.locator('h2…')`
 * внутри `has:` разворачивается в `section >> main >> h2…` и не совпадает никогда.
 * Роль `region` — и короче, и не зависит от вложенности.
 */
function panel(main: Locator, title: string): Locator {
  return main.getByRole('region', { name: title, exact: true });
}

/**
 * Полоса прогресса по её подписи.
 *
 * ГРАБЛЯ Nuxt UI v4: `:aria-label` у `UProgress` уходит на внешнюю обёртку
 * (`div[data-slot="root"]`), а сам `role="progressbar"` (reka-ui `ProgressRoot`)
 * получает имя только из процентов — «31%». Поэтому ищем обёртку по подписи, а
 * прогрессбар — внутри неё: проверяется и подпись, и сама полоса.
 */
function progressByLabel(root: Locator, label: string): Locator {
  return root.locator(`[data-slot="root"][aria-label="${label}"]`).getByRole('progressbar');
}

/**
 * Плашка `UAlert` по её заголовку.
 *
 * Своей роли у `UAlert` нет (страница передаёт `role="alert"` только алертам
 * ошибок), поэтому ищем по разметке: `data-slot="root"` с `data-slot="title"`.
 * Внутренний локатор в `has:` строится от `page` — он применяется относительно
 * внешнего элемента (см. `panel`).
 */
function alertWithTitle(root: Locator, title: string): Locator {
  return root.locator('[data-slot="root"]').filter({
    has: root.page().locator(`[data-slot="title"]:text-is("${title}")`),
  });
}

/** Строка итогов: подпись слева, число справа (`surface-row`). */
function totalsRow(main: Locator, label: string): Locator {
  return main.locator('.surface-row').filter({ hasText: label });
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

/* ══════ экран /plan с целью и активностью (UI, 1440) ══════ */

uiDescribe('Экран /plan: сегодня, неделя, итоги, микс (UI)', () => {
  test('сегодня/цель, два показателя дня, streak и дни без занятий, открытия, микс — по данным сервера', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubPlannerApi(page, { stats: statsWithGoal() });
    await openPlanDesktop(page, calls);

    const main = page.getByRole('main');

    // Один `h1` раздела — скрытый (`sr-only`): имя в дереве доступности есть,
    // визуально заголовок живёт в шапке оболочки (`pages_single_title`).
    await expect(
      main.getByRole('heading', { level: 1, name: 'План' }),
      'в разметке ровно один h1 раздела',
    ).toHaveCount(1, { timeout: 20_000 });

    /* ── Сегодня: интенсивность против цели ── */
    const today = panel(main, 'Сегодня');
    await expect(today, 'панель «Сегодня»').toBeVisible();
    await expect(today.getByText('12,5 балла', { exact: true }), 'факт за сегодня').toBeVisible();
    await expect(
      today.getByText('из 40 баллов — цель дня', { exact: true }),
      'знаменатель — цель из настроек',
    ).toBeVisible();
    // Цель 40, факт 12,5 → 31 % (полоса не переполнена и подписана словами).
    await expect(
      progressByLabel(today, 'Прогресс дня: 31% от цели'),
      'полоса прогресса дня с доступным именем',
    ).toBeVisible();
    await expect(
      today.getByText('Время в приложении сегодня: 8 мин'),
      'время за сегодня — отдельной строкой (480 с)',
    ).toBeVisible();

    /* ── Итоги: серия, пропуски, открытия (D25) ── */
    const totals = panel(main, 'Итоги');
    await expect(totals, 'панель «Итоги»').toBeVisible();
    await expect(
      totalsRow(main, 'Дней подряд с занятиями').locator('span').last(),
      'серия по активности — 2 (13 и 14 декабря)',
    ).toHaveText('2');
    await expect(
      totalsRow(main, 'Дней без занятий').locator('span').last(),
      'дней без занятий — 2 (10 и 12 декабря)',
    ).toHaveText('2');
    await expect(
      totalsRow(main, 'Открытий за неделю').locator('span').last(),
      'счётчик открытий (D25) — отдельной строкой, не смешан с активностью',
    ).toHaveText('5');

    /* ── Неделя: два показателя на день ── */
    const week = panel(main, 'Неделя');
    await expect(week, 'панель «Неделя»').toBeVisible();
    await expect(
      week.getByText('29,5 балла · 25 мин', { exact: true }),
      'сводка недели словами: баллы и минуты',
    ).toBeVisible();

    const chart = week.getByRole('img');
    await expect(chart, 'график недели — ровно одна сводка `role="img"`').toHaveCount(1);
    await expect(
      chart,
      'aria-label перечисляет все 7 дней с двумя показателями и помечает сегодняшний',
    ).toHaveAttribute('aria-label', WEEK_SUMMARY);

    // У каждого дня — ДВА столбика: интенсивность и время. Пустые дни дают
    // нулевые столбики (минимум 6 %), а не пропуск дня из ряда.
    const bars = chart.locator('[style*="height"]');
    await expect(bars, '14 столбиков = 7 дней × 2 показателя').toHaveCount(14);
    await expect(bars.nth(0), 'столбик интенсивности пустого дня — минимум 6 %').toHaveAttribute(
      'style',
      /height:\s*6%/,
    );
    await expect(bars.nth(0), 'интенсивность буднего дня — приглушённый акцент').toHaveClass(
      /bg-primary\/40/,
    );
    await expect(bars.nth(1), 'второй столбик дня — минуты (нейтральная метрика)').toHaveClass(
      /bg-accented/,
    );
    await expect(bars.nth(12), 'сегодняшний день выделен полным акцентом').not.toHaveClass(
      /bg-primary\/40/,
    );
    await expect(bars.nth(12), 'сегодняшняя интенсивность — `bg-primary`').toHaveClass(
      /bg-primary(?!\/)/,
    );

    // Подписи дней: 7 штук, двубуквенные, последняя — сегодняшняя (выделена).
    const dayLabels = chart.locator('span');
    await expect(dayLabels, '7 подписей дней под столбиками').toHaveCount(7);
    expect(
      await dayLabels.allTextContents(),
      'подписи — сокращённые дни недели по календарю сервера',
    ).toEqual(['Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс', 'Пн']);
    await expect(dayLabels.last(), 'сегодняшний день подписан жирнее').toHaveClass(/text-highlighted/);

    // Легенда объясняет оба показателя (а не только цвет).
    await expect(week.getByText('Интенсивность, баллы')).toBeVisible();
    await expect(week.getByText('Время, минуты')).toBeVisible();

    /* ── Микс разделов: фактические доли недели против цели ── */
    const mix = panel(main, 'Микс разделов');
    await expect(mix, 'панель «Микс разделов»').toBeVisible();
    const mixRows: Array<[string, string]> = [
      ['Карточки', '61 % · цель 40 %', 'Карточки: 61 процентов недели'],
      ['Упражнения', '7 % · цель 30 %', 'Упражнения: 7 процентов недели'],
      ['Сочинения', '25 % · цель 20 %', 'Сочинения: 25 процентов недели'],
      ['Занятия', '7 % · цель 10 %', 'Занятия: 7 процентов недели'],
      // Чтение (этап 9) — такая же строка микса, как остальные разделы:
      // в этих данных глав не читали, доля честно нулевая.
      ['Чтение', '0 % · цель 0 %', 'Чтение: 0 процентов недели'],
    ];
    await expect(
      mix.getByRole('progressbar'),
      'в миксе пять разделов — с чтением (пятая доля не потерялась)',
    ).toHaveCount(5);
    for (const [name, text, aria] of mixRows) {
      await expect(mix, `доля раздела «${name}» — факт против цели (${text})`).toContainText(text);
      await expect(progressByLabel(mix, aria), `полоса доли «${name}»`).toBeVisible();
    }
  });

  test('сохранение цели: один PATCH с формой, «Сегодня» сразу считает по новой цели', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    // Первый `PATCH` — успешный (эхо присланной цели), второй — отказ `400`:
    // так на одном экране проверяются оба состояния формы — «сохранено» и ошибка.
    let patches = 0;
    const calls = await stubPlannerApi(page, {
      stats: statsWithGoal(),
      patch: (body) => {
        patches += 1;
        if (patches === 1) return { status: 200, json: body };
        return {
          status: 400,
          json: {
            statusCode: 400,
            code: 'planner_mix_sum',
            message: 'Доли разделов должны в сумме давать 100 % — или быть нулями, если микс не задан',
          },
        };
      },
    });
    await openPlanDesktop(page, calls);

    const main = page.getByRole('main');
    const goal = panel(main, 'Цель');

    // ── Форма показывает сохранённую цель: 40 баллов и микс 40/30/20/10/0 ──
    const intensityInput = main.getByLabel('Интенсивность в день, баллов');
    await expect(intensityInput, 'поле «интенсивность в день»').toHaveValue('40');
    const cardsInput = main.getByLabel('Доля раздела «Карточки», процентов');
    const readingInput = main.getByLabel('Доля раздела «Чтение», процентов');
    await expect(cardsInput, 'доля карточек').toHaveValue('40');
    await expect(main.getByLabel('Доля раздела «Упражнения», процентов')).toHaveValue('30');
    await expect(main.getByLabel('Доля раздела «Сочинения», процентов')).toHaveValue('20');
    await expect(main.getByLabel('Доля раздела «Занятия», процентов')).toHaveValue('10');
    // Чтение (этап 9) — пятое поле формы цели: та же доля, что и у остальных.
    await expect(readingInput, 'новое поле «Чтение» в форме цели').toBeVisible();
    await expect(readingInput, 'сохранённая доля чтения — ноль').toHaveValue('0');

    const saveButton = main.getByRole('button', { name: 'Сохранить цель' });
    await expect(saveButton, 'пока ничего не изменилось, сохранять нечего').toBeDisabled();
    expect(calls.goalPatches, 'до клика PATCH не отправлялся').toHaveLength(0);

    // ── Меняем интенсивность 40 → 60 и отдаём чтению 10 % (карточки 40 → 30) ──
    await intensityInput.fill('60');
    await cardsInput.fill('30');
    await readingInput.fill('10');
    await expect(saveButton, 'черновик изменился — кнопка активна').toBeEnabled();
    await saveButton.click();

    // ── Ровно один PATCH с полным телом (интенсивность + микс из пяти долей) ──
    await expect
      .poll(() => calls.goalPatches.length, { message: 'PATCH /api/planner/goal ушёл один раз' })
      .toBe(1);
    expect(calls.goalPatches[0], 'в теле — новая интенсивность и микс с долей чтения').toEqual({
      dailyIntensity: 60,
      mix: { cards: 30, exercises: 30, essays: 20, chat: 10, reading: 10 },
    });

    // ── «Сегодня» пересчиталось без перезагрузки: знаменатель и процент ──
    const today = panel(main, 'Сегодня');
    await expect(
      today.getByText('из 60 баллов — цель дня', { exact: true }),
      'новая цель сразу в блоке «Сегодня»',
    ).toBeVisible();
    await expect(
      progressByLabel(today, 'Прогресс дня: 21% от цели'),
      '12,5 из 60 → 21 %',
    ).toBeVisible();

    // ── Состояние «сохранено» (AC: «сохранено»/ошибка) ──
    // ВНИМАНИЕ на возможную находку: страница подставляет новую цель обратно в
    // `:goal`, а `watch(() => props.goal, …)` в `GoalForm.vue` сбрасывает `saved`.
    // Если проверка упала здесь — править надо компонент (не гасить «сохранено»,
    // когда пришедшая цель совпадает с отправленной), а не эту строку.
    await expect(
      goal.getByText('Цель сохранена'),
      'после успешного PATCH форма показывает «Цель сохранена»',
    ).toBeVisible();

    // ── Ошибка сохранения: русское сообщение сервера, без «сохранено» ──
    await intensityInput.fill('90');
    await expect(saveButton, 'правка черновика снова включает кнопку').toBeEnabled();
    await saveButton.click();
    await expect
      .poll(() => calls.goalPatches.length, { message: 'второй PATCH после правки черновика' })
      .toBe(2);
    expect(calls.goalPatches[1], 'во втором теле — новая интенсивность').toMatchObject({
      dailyIntensity: 90,
    });

    const failure = goal.getByRole('alert').filter({ hasText: 'Цель не сохранилась' });
    await expect(failure, 'отказ сервера — алерт формы').toBeVisible({ timeout: 15_000 });
    await expect(failure, 'текст ошибки по-русски').toContainText(
      'Доли разделов должны в сумме давать 100 %',
    );
    await expect(
      goal.getByText('Цель сохранена'),
      'при ошибке «сохранено» не показывается',
    ).toHaveCount(0);
  });
});

/* ══════ ошибка загрузки и «Повторить» (UI, 1440) ══════ */

uiDescribe('Экран /plan: ошибка загрузки и «Повторить» (UI)', () => {
  test('500 от /planner/stats: алерт с русским текстом и «Повторить», после повтора — данные', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    // Отказ держится, пока тест не нажмёт «Повторить», а дальше отдаётся статистика.
    //
    // ПОЧЕМУ НЕ «упасть один раз»: после ошибки Nuxt повторяет запрос сам
    // (`useAsyncData` на клиенте видит `status !== 'success'` и запускает fetch
    // ещё раз), поэтому второй запрос сразу получил бы `200` — экран показал бы
    // данные, а алерта с «Повторить» не было бы вовсе.
    let failing = true;
    const calls = await stubPlannerApi(page, {
      stats: () => {
        if (failing) {
          return { status: 500, json: { statusCode: 500, message: 'Сервис плана недоступен' } };
        }
        return { status: 200, json: statsWithGoal() };
      },
    });

    await openPlanDesktop(page, calls);

    const main = page.getByRole('main');

    // ── Ошибка: алерт, а не пустой экран ──
    const alert = main.getByRole('alert').first();
    await expect(alert, 'ошибка загрузки — алерт').toBeVisible({ timeout: 20_000 });
    await expect(alert, 'заголовок алерта').toContainText('План не открылся');
    await expect(alert, 'сообщение сервера по-русски').toContainText('Сервис плана недоступен');

    // Пока ошибка — панелей с числами нет (иначе нули читались бы как факт).
    await expect(main.getByRole('heading', { name: 'Сегодня', level: 2 })).toHaveCount(0);
    await expect(main.getByRole('heading', { name: 'Цель', level: 2 })).toHaveCount(0);

    // ── «Повторить» перезапрашивает статистику и показывает экран ──
    const retry = main.getByRole('button', { name: 'Повторить' });
    await expect(retry, 'в алерте есть «Повторить»').toBeVisible();

    // Считаем от момента клика, а не «ровно 2»: до него Nuxt уже успел
    // повторить упавший запрос самостоятельно (см. комментарий к стабу).
    const statsBeforeRetry = calls.stats;
    failing = false;
    await retry.click();

    await expect
      .poll(() => calls.stats, { message: '«Повторить» перезапрашивает /planner/stats' })
      .toBeGreaterThan(statsBeforeRetry);

    const today = panel(main, 'Сегодня');
    await expect(today, 'после повтора экран показывает данные').toBeVisible({ timeout: 20_000 });
    await expect(today.getByText('12,5 балла', { exact: true })).toBeVisible();
    await expect(main.getByRole('alert'), 'алерт ошибки ушёл').toHaveCount(0);
  });
});

/* ══════ цель не задана и активности нет — честные нули (UI) ══════ */

uiDescribe('Экран /plan: цель не задана и активности нет (UI)', () => {
  test('честные нули и подсказка, а не пустой экран; «цель не задана» вместо полосы', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubPlannerApi(page, { stats: statsQuiet() });
    await openPlanDesktop(page, calls);

    const main = page.getByRole('main');

    // ── Подсказка «что делать» вместо пустоты ──
    // (плашка `UAlert` без `role="alert"` — ищем по разметке, см. `alertWithTitle`)
    const quiet = alertWithTitle(main, 'Пока тихо');
    await expect(quiet, 'подсказка при нулевой активности').toBeVisible({ timeout: 20_000 });
    await expect(quiet, 'подсказка объясняет, что делать').toContainText(
      'Как только позанимаетесь — здесь появятся баллы, минуты и серия дней',
    );
    await expect(
      quiet.getByRole('link', { name: 'К упражнениям' }),
      'ссылка ведёт на упражнения',
    ).toHaveAttribute('href', '/exercises');

    // ── Сегодня: ноль и «цель не задана» (полосы прогресса нет) ──
    const today = panel(main, 'Сегодня');
    await expect(today.getByText('0 баллов', { exact: true })).toBeVisible();
    await expect(today.getByText('цель не задана', { exact: true })).toBeVisible();
    await expect(
      today.getByText('Поставьте цель ниже, и здесь появится полоса прогресса.'),
      'вместо пустой полосы — подсказка словами',
    ).toBeVisible();
    await expect(today.getByRole('progressbar'), 'при цели 0 полосы прогресса нет').toHaveCount(0);
    await expect(today.getByText('Время в приложении сегодня: 0 мин')).toBeVisible();

    // ── Итоги: нули, а не прочерки ──
    await expect(totalsRow(main, 'Дней подряд с занятиями').locator('span').last()).toHaveText('0');
    await expect(totalsRow(main, 'Дней без занятий').locator('span').last()).toHaveText('0');
    await expect(totalsRow(main, 'Открытий за неделю').locator('span').last()).toHaveText('0');

    // ── Неделя: 7 нулевых дней, ряд не «схлопнулся» ──
    const week = panel(main, 'Неделя');
    await expect(week.getByText('0 баллов · 0 мин', { exact: true })).toBeVisible();
    const chart = week.getByRole('img');
    await expect(chart, 'aria-label нулевой недели').toHaveAttribute(
      'aria-label',
      QUIET_WEEK_SUMMARY,
    );
    await expect(chart.locator('[style*="height"]'), 'нулевые дни — 6 %-ные столбики').toHaveCount(
      14,
    );
    await expect(chart.locator('span'), 'все семь дней на месте').toHaveCount(7);

    // ── Микс: делить нечего — словами, а не пустыми полосами ──
    const mix = panel(main, 'Микс разделов');
    await expect(mix.getByText('За неделю активности нет — делить пока нечего.')).toBeVisible();
    await expect(mix.getByRole('progressbar'), 'полос микса без активности нет').toHaveCount(0);

    // ── Форма цели показывает нули и неактивную кнопку ──
    await expect(main.getByLabel('Интенсивность в день, баллов')).toHaveValue('0');
    await expect(main.getByLabel('Доля раздела «Карточки», процентов')).toHaveValue('0');
    await expect(
      main.getByLabel('Доля раздела «Чтение», процентов'),
      'поле чтения есть и в нулевой цели',
    ).toHaveValue('0');
    await expect(
      main.getByRole('button', { name: 'Сохранить цель' }),
      'нулевая цель — сохранять нечего',
    ).toBeDisabled();

    // ── Дрейф-подсказки без цели нет ──
    // Цель `0` — «не задана»: говорить «план великоват» нечего, и дрейф в ответе `null`.
    await expect(
      alertWithTitle(main, 'План стоит пересмотреть'),
      'без цели подсказки о дрейфе нет',
    ).toHaveCount(0);
  });
});

/* ══════ анкета «зачем вы учите язык» и предложение плана (UI, 1440) ══════ */

/** Панель анкеты по её `h2` — тем же приёмом, что и остальные панели. */
function surveyPanel(main: Locator): Locator {
  return panel(main, 'Зачем вы учите язык');
}

uiDescribe('Экран /plan: анкета «зачем вы учите язык» (UI)', () => {
  test('анкета: режим, ступень, срок, минуты, приоритет → один PATCH с полной анкетой', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubPlannerApi(page, { stats: statsWithGoal(), plan: PLAN_EMPTY });
    await openPlanDesktop(page, calls);

    const main = page.getByRole('main');
    const survey = surveyPanel(main);
    await expect(survey, 'панель «Зачем вы учите язык»').toBeVisible({ timeout: 20_000 });

    // ── Пустая анкета: пока режим не выбран, ни сохранять, ни предлагать нечего ──
    const saveAnswers = survey.getByRole('button', { name: 'Сохранить ответы' });
    const propose = survey.getByRole('button', { name: 'Предложить план' });
    await expect(saveAnswers, 'пустая анкета — сохранять нечего').toBeDisabled();
    await expect(
      propose,
      'без ответа на «зачем» кнопка выключена (сервер без него ответит 400)',
    ).toBeDisabled();
    await expect(
      survey.getByRole('combobox', { name: 'До какого уровня' }),
      'список ступеней появляется только в режиме «поднять уровень»',
    ).toHaveCount(0);

    // ── Режим «Поднять уровень» → открывается список ступеней CEFR ──
    await survey.getByRole('button', { name: 'Поднять уровень' }).click();
    const levelSelect = survey.getByRole('combobox', { name: 'До какого уровня' });
    await expect(levelSelect, 'ступень — только при «поднять уровень»').toBeVisible();
    await expect(propose, 'режим отвечен — можно просить план').toBeEnabled();

    await levelSelect.click();
    const listbox = page.getByRole('listbox');
    await expect(listbox.getByRole('option'), 'в списке — вся лестница CEFR').toHaveCount(7);
    await listbox.getByRole('option', { name: 'B2', exact: true }).click();
    await expect(levelSelect, 'выбранная ступень видна в селекте').toContainText('B2');

    // ── Срок, минуты, приоритет ──
    await survey.getByLabel('Срок').fill('2027-03-15');
    await survey.getByLabel('Минут в день').fill('20');
    await survey.getByRole('button', { name: 'Говорение' }).click();
    await expect(
      survey.getByRole('button', { name: 'Говорение' }),
      'выбранный приоритет озвучен aria-pressed',
    ).toHaveAttribute('aria-pressed', 'true');

    await expect(saveAnswers, 'черновик изменился — кнопка активна').toBeEnabled();
    await saveAnswers.click();

    // ── Ровно один PATCH с полной анкетой ──
    await expect
      .poll(() => calls.planPatches.length, { message: 'PATCH /api/planner/plan ушёл один раз' })
      .toBe(1);
    expect(calls.planPatches[0], 'в теле — все ответы анкеты').toEqual({
      kind: 'level_up',
      targetLevel: 'B2',
      deadline: '2027-03-15',
      minutesPerDay: 20,
      focus: 'speaking',
    });
    expect(calls.goalPatches, 'цель анкетой не меняется').toHaveLength(0);

    await expect(
      survey.getByText('Ответы сохранены'),
      'после успешного PATCH — состояние «сохранено»',
    ).toBeVisible();
    await expect(
      saveAnswers,
      'эхо сохранённой анкеты не включает кнопку снова',
    ).toBeDisabled();
  });

  test('«Предложить план»: карточка с «почему так» и черновик в форме цели; цель сама не меняется', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubPlannerApi(page, { stats: statsWithGoal(), plan: PLAN_FILLED });
    await openPlanDesktop(page, calls);

    const main = page.getByRole('main');
    const survey = surveyPanel(main);
    await expect(survey, 'панель анкеты').toBeVisible({ timeout: 20_000 });

    // ── Сохранённые ответы видны в полях ──
    await expect(
      survey.getByRole('button', { name: 'Поднять уровень' }),
      'режим из анкеты',
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      survey.getByRole('button', { name: 'Сохранить ответы' }),
      'сохранённую анкету пересохранять нечего',
    ).toBeDisabled();

    // ── До предложения — сохранённая цель 40/40/30/20/10 ──
    const intensity = main.getByLabel('Интенсивность в день, баллов');
    await expect(intensity, 'до предложения — цель из настроек').toHaveValue('40');
    await expect(main.locator('[data-plan-proposal]'), 'карточки предложения ещё нет').toHaveCount(0);

    // ── «Предложить план»: один запрос к модели ──
    await survey.getByRole('button', { name: 'Предложить план' }).click();
    await expect.poll(() => calls.proposes, { message: 'POST /planner/plan/propose ушёл' }).toBe(1);
    expect(calls.planPatches, 'анкета уже сохранена — лишнего PATCH нет').toHaveLength(0);

    // ── Карточка: «почему так» и предложенные числа ──
    const card = survey.locator('[data-plan-proposal]');
    await expect(card, 'карточка предложения').toBeVisible({ timeout: 15_000 });
    await expect(card.locator('[data-plan-proposal-rationale]'), '«почему так» от модели').toContainText(
      'За две недели вы занимались 9 дней из 14',
    );
    await expect(card, 'предложенная нагрузка').toContainText('75 баллов');
    await expect(card, 'предложенные доли разделов').toContainText('Карточки — 40 %');
    await expect(card, 'доля чтения в карточке предложения').toContainText('Чтение — 10 %');

    // ── Черновик формы цели заполнен предложением (все пять долей) ──
    await expect(intensity, 'нагрузка из предложения — в черновике').toHaveValue('75');
    await expect(main.getByLabel('Доля раздела «Карточки», процентов')).toHaveValue('40');
    await expect(main.getByLabel('Доля раздела «Упражнения», процентов')).toHaveValue('20');
    await expect(main.getByLabel('Доля раздела «Сочинения», процентов')).toHaveValue('20');
    await expect(main.getByLabel('Доля раздела «Занятия», процентов')).toHaveValue('10');
    await expect(
      main.getByLabel('Доля раздела «Чтение», процентов'),
      'доля чтения из предложения — в черновике формы',
    ).toHaveValue('10');

    // ── Предложение — черновик: цель не улетела на сервер сама ──
    await expect(
      main.getByRole('button', { name: 'Сохранить цель' }),
      'черновик отличается от цели — кнопка активна',
    ).toBeEnabled();
    expect(calls.goalPatches, 'без «Сохранить цель» цель не меняется').toHaveLength(0);
  });

  test('дрейф-подсказка «план великоват» и кнопка «Пересобрать» ведёт к предложению', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubPlannerApi(page, {
      stats: statsWithDrift('under'),
      plan: PLAN_FILLED,
    });
    await openPlanDesktop(page, calls);

    const main = page.getByRole('main');

    // ── Мягкая подсказка: словами, без «двоек» и без автоправки цели ──
    const hint = alertWithTitle(main, 'План стоит пересмотреть');
    await expect(hint, 'подсказка о дрейфе').toBeVisible({ timeout: 20_000 });
    await expect(hint, 'текст подсказки — «великоват»').toContainText('План, видимо, великоват');
    expect(calls.goalPatches, 'дрейф не меняет цель сам').toHaveLength(0);

    // ── «Пересобрать» — это та же кнопка «Предложить план» в анкете ──
    await hint.getByRole('button', { name: 'Пересобрать' }).click();
    await expect.poll(() => calls.proposes, { message: '«Пересобрать» зовёт модель' }).toBe(1);

    const survey = surveyPanel(main);
    await expect(survey.locator('[data-plan-proposal]'), 'карточка предложения появилась').toBeVisible({
      timeout: 15_000,
    });
    await expect(main.getByLabel('Интенсивность в день, баллов')).toHaveValue('75');
    expect(calls.goalPatches, 'и снова цель не меняется без «Сохранить цель»').toHaveLength(0);
  });

  test('ошибка модели: русский алерт «План не собрался», экран цел', async ({ connectedPage }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubPlannerApi(page, {
      stats: statsWithGoal(),
      plan: PLAN_FILLED,
      propose: () => ({
        status: 503,
        json: {
          statusCode: 503,
          code: 'llm_unavailable',
          message:
            'Репетитор сейчас не отвечает. Попробуйте через минуту — ответы анкеты сохранены.',
        },
      }),
    });
    await openPlanDesktop(page, calls);

    const main = page.getByRole('main');
    const survey = surveyPanel(main);
    await expect(survey, 'панель анкеты').toBeVisible({ timeout: 20_000 });

    await survey.getByRole('button', { name: 'Предложить план' }).click();
    await expect.poll(() => calls.proposes).toBe(1);

    const failure = survey.getByRole('alert').filter({ hasText: 'План не собрался' });
    await expect(failure, 'отказ модели — алерт в панели анкеты').toBeVisible({ timeout: 15_000 });
    await expect(failure, 'текст ошибки по-русски').toContainText('Репетитор сейчас не отвечает');
    await expect(
      survey.locator('[data-plan-proposal]'),
      'при отказе модели карточки предложения нет',
    ).toHaveCount(0);

    // Экран не «сломался»: анкета и цель на месте, черновик не тронут.
    await expect(survey.getByRole('button', { name: 'Сохранить ответы' })).toBeVisible();
    await expect(
      main.getByRole('button', { name: 'Сохранить цель' }),
      'форма цели осталась рабочей',
    ).toBeVisible();
    await expect(main.getByLabel('Интенсивность в день, баллов')).toHaveValue('40');
  });
});

/* ══════ телефон 390 (UI) ══════ */

uiDescribe('Экран /plan на 390 (UI)', () => {
  test('на 390 нет горизонтального скролла: график, микс и форма цели вписываются в экран', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);

    const page = connectedPage;
    await openDashboard(page, MOBILE);

    const calls = await stubPlannerApi(page, { stats: statsWithGoal() });
    // На 390 рейла нет — в раздел заходим через drawer.
    await openPlanMobile(page, calls);

    const main = page.getByRole('main');
    await expect(panel(main, 'Сегодня'), 'экран отрисовался').toBeVisible({ timeout: 20_000 });

    await expectNoHorizontalOverflow(page, main, 'план целиком');

    const chart = panel(main, 'Неделя').getByRole('img');
    await expect(chart, 'график недели на месте').toHaveAttribute('aria-label', WEEK_SUMMARY);
    await expectNoHorizontalOverflow(page, main, 'после графика недели');

    // Подписи дней видны и не обрезаны: 7 штук, каждая внутри экрана.
    const dayLabels = chart.locator('span');
    await expect(dayLabels, 'семь подписей дней').toHaveCount(7);
    for (let index = 0; index < 7; index += 1) {
      const box = await dayLabels.nth(index).boundingBox();
      expect(box, `подпись дня ${index + 1} отрисована`).not.toBeNull();
      expect(box!.x, `подпись дня ${index + 1} в пределах экрана`).toBeGreaterThanOrEqual(0);
      expect(
        box!.x + box!.width,
        `подпись дня ${index + 1} не вылезает за правый край`,
      ).toBeLessThanOrEqual(MOBILE.width + 1);
    }

    // Поля формы цели — во всю ширину, но не шире экрана.
    const fields = [
      main.getByLabel('Интенсивность в день, баллов'),
      main.getByLabel('Доля раздела «Карточки», процентов'),
      main.getByLabel('Доля раздела «Упражнения», процентов'),
      main.getByLabel('Доля раздела «Сочинения», процентов'),
      main.getByLabel('Доля раздела «Занятия», процентов'),
      main.getByLabel('Доля раздела «Чтение», процентов'),
    ];
    for (const [index, field] of fields.entries()) {
      const box = await field.boundingBox();
      expect(box, `поле цели №${index + 1} отрисовано`).not.toBeNull();
      expect(box!.x, `поле цели №${index + 1} начинается в пределах экрана`).toBeGreaterThanOrEqual(0);
      expect(
        box!.x + box!.width,
        `поле цели №${index + 1} не вылезает за правый край (${Math.round(box!.x + box!.width)}px)`,
      ).toBeLessThanOrEqual(MOBILE.width + 1);
    }

    // Кнопка сохранения тоже в пределах экрана и достаточно крупная (≥36×36).
    await main.getByLabel('Интенсивность в день, баллов').fill('60');
    const save = main.getByRole('button', { name: 'Сохранить цель' });
    await expect(save, 'кнопка сохранения активна после правки').toBeEnabled();
    const saveBox = await save.boundingBox();
    expect(saveBox, 'кнопка «Сохранить цель» отрисована').not.toBeNull();
    expect(saveBox!.x).toBeGreaterThanOrEqual(0);
    expect(saveBox!.x + saveBox!.width, 'кнопка не вылезает за правый край').toBeLessThanOrEqual(
      MOBILE.width + 1,
    );
    expect(Math.round(saveBox!.height), 'зона клика ≥ 36px по высоте').toBeGreaterThanOrEqual(36);
  });

  test('на 390 анкета с предложением вписывается в экран', async ({ connectedPage }) => {
    test.setTimeout(180_000);

    const page = connectedPage;
    await openDashboard(page, MOBILE);

    const calls = await stubPlannerApi(page, {
      stats: statsWithDrift('under'),
      plan: PLAN_WITH_PROPOSAL,
    });
    // На 390 рейла нет — в раздел заходим через drawer.
    await openPlanMobile(page, calls);

    const main = page.getByRole('main');
    const survey = surveyPanel(main);
    await expect(survey, 'панель анкеты на 390').toBeVisible({ timeout: 20_000 });

    // Карточка предложения из анкеты отрисована и не распирает экран.
    await expect(survey.locator('[data-plan-proposal]'), 'карточка предложения').toBeVisible();
    await expectNoHorizontalOverflow(page, main, 'анкета и предложение');

    // Кнопки анкеты в пределах экрана и достаточно крупные (≥36px).
    for (const name of ['Сохранить ответы', 'Предложить план']) {
      const button = survey.getByRole('button', { name });
      const box = await button.boundingBox();
      expect(box, `кнопка «${name}» отрисована`).not.toBeNull();
      expect(box!.x, `кнопка «${name}» начинается в пределах экрана`).toBeGreaterThanOrEqual(0);
      expect(
        box!.x + box!.width,
        `кнопка «${name}» не вылезает за правый край (${Math.round(box!.x + box!.width)}px)`,
      ).toBeLessThanOrEqual(MOBILE.width + 1);
      expect(Math.round(box!.height), `зона клика «${name}» ≥ 36px`).toBeGreaterThanOrEqual(36);
    }

    // Поля анкеты — во всю ширину, но не шире экрана.
    for (const [index, field] of [
      survey.getByLabel('Срок'),
      survey.getByLabel('Минут в день'),
    ].entries()) {
      const box = await field.boundingBox();
      expect(box, `поле анкеты №${index + 1} отрисовано`).not.toBeNull();
      expect(box!.x, `поле анкеты №${index + 1} в пределах экрана`).toBeGreaterThanOrEqual(0);
      expect(
        box!.x + box!.width,
        `поле анкеты №${index + 1} не вылезает за правый край`,
      ).toBeLessThanOrEqual(MOBILE.width + 1);
    }
  });
});
