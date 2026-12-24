import { test, expect } from '../fixtures';
import type { Locator, Page } from '@playwright/test';

// Экран «План» `/plan` — UI-часть задач `tasks/todo/08.1_planner_activity.md`,
// `08.2_planner_tutor.md`, `plan_reading_activity.md` и `plan_skill_priorities.md`
// (приоритеты навыков вместо баллов и процентов: шкала 0..10 по шести навыкам,
// в форме цели — только показ и кнопки «Полегче»/«Амбициознее»).
//
// Контракт ручек (`GET /api/planner/stats`, `PATCH /api/planner/goal`,
// `POST /api/planner/time`, `GET/PATCH /api/planner/plan`, `POST
// /api/planner/plan/propose`) уже покрыт `planner.spec.ts` и `planner-plan.spec.ts`
// (API-стиль, живой backend). Здесь проверяется то, что видит и делает владелец:
// «сегодня против цели» в процентах, недельный график с ДВУМЯ показателями на
// день (баллы и минуты), серия дней и дни без занятий, открытия (D25) отдельной
// строкой, микс разделов, цель без ручных чисел (шаг ±20 % и «Сохранить цель»),
// анкета «зачем вы учите язык» с панелью приоритетов (6 навыков, степперы 0..10)
// и предложением плана (карточка + черновик в форме цели), дрейф-подсказка,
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

/** Шесть навыков шкалы приоритетов (D35) — те же имена, что в API и в форме. */
type PlanSkillStub = 'vocabulary' | 'grammar' | 'speaking' | 'writing' | 'reading' | 'listening';
type PlanSkillsStub = Record<PlanSkillStub, number>;

const PLAN_SKILLS: PlanSkillStub[] = [
  'vocabulary',
  'grammar',
  'speaking',
  'writing',
  'reading',
  'listening',
];

/** Русские подписи навыков — из них собраны `aria-label` степперов. */
const SKILL_LABELS: Record<PlanSkillStub, string> = {
  vocabulary: 'Словарный запас',
  grammar: 'Грамматика',
  speaking: 'Разговорная практика',
  writing: 'Письмо',
  reading: 'Чтение',
  listening: 'Понимание на слух',
};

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
  /** Приоритеты навыков по шкале 0..10 (шесть штук, все нули — «не заданы»). */
  skills: PlanSkillsStub;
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

/** Нули по всем шести навыкам — «приоритеты не заданы». */
function zeroSkills(): PlanSkillsStub {
  return { vocabulary: 0, grammar: 0, speaking: 0, writing: 0, reading: 0, listening: 0 };
}

/** Пустая анкета: так она выглядит до первого ответа владельца. */
const PLAN_EMPTY: PlannerPlanStub = { kind: null, skills: zeroSkills(), proposed: null };

/**
 * Приоритеты заполненной анкеты: сильнее всего — разговорная практика (9) и
 * понимание на слух (8), слабее всего — письмо (2).
 */
const FILLED_SKILLS: PlanSkillsStub = {
  vocabulary: 6,
  grammar: 4,
  speaking: 9,
  writing: 2,
  reading: 3,
  listening: 8,
};

/**
 * Заполненная анкета: «поднять уровень до B2 к 15.03.2026, 20 минут в день,
 * приоритеты — говорение и аудирование». Срок — в будущем относительно
 * 2026-12-14 (день недели выше), поэтому он проходит серверную проверку
 * «строго позже сегодня».
 */
const PLAN_FILLED: PlannerPlanStub = {
  kind: 'level_up',
  targetLevel: 'B2',
  deadline: '2027-03-15',
  minutesPerDay: 20,
  skills: FILLED_SKILLS,
  proposed: null,
};

/**
 * Что вернула модель: числа ОТЛИЧНЫЕ от сохранённой цели (40), чтобы было видно
 * подмену. В «почему так» нет баллов: карточка предложения больше их не показывает
 * (баллы — внутренняя величина, D35).
 */
const PROPOSAL_STUB: PlannerProposalStub = {
  dailyIntensity: 75,
  mix: { cards: 40, exercises: 20, essays: 20, chat: 10, reading: 10 },
  rationale:
    'За две недели вы занимались 9 дней из 14. Нагрузка посильная, упор — на разговор и чтение.',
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

/**
 * Ждём гидрации Vue: иначе клик уйдёт до навешивания обработчиков (dev-рендер медленный).
 *
 * ГРАБЛЯ (та же, что в `chat-sessions-profile.spec.ts` и `essays.spec.ts`): мало
 * дождаться `#__nuxt.__vue_app__`. Приложение создаётся ДО того, как гидрация
 * доедет до компонентов страницы: `#__nuxt.__vue_app__` появляется раньше, а
 * `NuxtLayout`/`NuxtPage` лежат под `<Suspense>` (у страницы `await useAsyncData`)
 * и получают обработчики только после его разрешения. Замерено на этом стенде:
 * между `__vue_app__` и готовностью рейла ~115–130 мс.
 *
 * Для этой спеки это критично: клик по «Плану» в рейле в это окно — обычный
 * клик по `<a href="/plan">` без перехвата роутером → полная перезагрузка
 * документа, `useAsyncData` уходит с сервера Nuxt, стаб `page.route` не
 * применяется (`calls.stats` = 0) и ожидание падает по таймауту 20 с.
 *
 * Поэтому ждём, пока Nuxt сбросит `isHydrating` — после этого обработчики на
 * месте. Флаг есть только в dev-сборке; в проде откатываемся к `__vue_app__`.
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

/** Строка навыка в панели «Приоритеты» (группа с `role="group"`). */
function skillRow(root: Locator, skill: PlanSkillStub): Locator {
  return root.locator(`[data-plan-skill="${skill}"]`);
}

/**
 * Число навыка между «−» и «+».
 *
 * Селектор по классу (`tabular-nums`), а не по тексту: в строке есть ещё
 * `sr-only`-фраза «Словарный запас: 3 из 10», и текстовый локатор совпал бы с ней.
 */
function skillValue(root: Locator, skill: PlanSkillStub): Locator {
  return skillRow(root, skill).locator('.tabular-nums');
}

/** Кнопка-степпер навыка: `Меньше: …` / `Больше: …` (подпись — из `aria-label`). */
function skillButton(
  root: Locator,
  skill: PlanSkillStub,
  direction: 'less' | 'more',
): Locator {
  const prefix = direction === 'less' ? 'Меньше' : 'Больше';
  return skillRow(root, skill).getByRole('button', { name: `${prefix}: ${SKILL_LABELS[skill]}` });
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

    /* ── Сегодня: интенсивность против цели (в процентах, без «баллов» у цели) ── */
    const today = panel(main, 'Сегодня');
    await expect(today, 'панель «Сегодня»').toBeVisible();
    await expect(today.getByText('12,5 балла', { exact: true }), 'факт за сегодня').toBeVisible();
    await expect(
      today,
      'цель дня — процентами от неё, без «из N баллов» в интерфейсе',
    ).toContainText('31 % от цели дня');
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
    const mixRows: Array<[string, string, string]> = [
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

  test('цель без ручных чисел: прогресс дня в процентах, «Полегче»/«Амбициознее» и «Сохранить цель»', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    // Первый `PATCH` — успешный (эхо присланной цели), второй — отказ `400`:
    // так на одном экране проверяются оба состояния — «сохранено» и ошибка.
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
            code: 'planner_goal_intensity',
            message: 'Цель дня должна быть целым числом от 0 до 500',
          },
        };
      },
    });
    await openPlanDesktop(page, calls);

    const main = page.getByRole('main');
    const goal = panel(main, 'Цель');

    // ── Ручного ввода баллов и процентов больше нет (D35) ──
    await expect(
      goal.locator('input'),
      'в блоке «Цель» нет полей ввода — только показ и кнопки',
    ).toHaveCount(0);
    await expect(
      main.getByLabel('Интенсивность в день, баллов'),
      'поля «интенсивность в день» больше нет',
    ).toHaveCount(0);
    await expect(main.getByLabel(/Доля раздела/), 'полей процентов больше нет').toHaveCount(0);

    // ── Цель показана по-человечески: 12,5 из 40 → 31 % от цели дня ──
    await expect(goal, 'прогресс дня в процентах').toContainText('31 % от цели дня');
    await expect(
      progressByLabel(goal, 'Прогресс дня: 31% от цели'),
      'полоса прогресса дня',
    ).toBeVisible();
    await expect(goal, 'в блоке цели нет «баллов» в тексте').not.toContainText('баллов');
    // Доли разделов цели — словами, чтобы было с чем сравнить «Микс разделов».
    for (const text of [
      'Карточки — 40 %',
      'Упражнения — 30 %',
      'Сочинения — 20 %',
      'Занятия — 10 %',
      'Чтение — 0 %',
    ]) {
      await expect(goal, `доля цели «${text}»`).toContainText(text);
    }

    // ── Без черновика сохранять нечего: кнопки «Сохранить цель» нет ──
    await expect(
      goal.getByRole('button', { name: 'Сохранить цель' }),
      'без черновика кнопки сохранения нет',
    ).toHaveCount(0);
    expect(calls.goalPatches, 'до клика PATCH не отправлялся').toHaveLength(0);

    // ── «Полегче»: шаг −20 % от текущей цели (40 → 32), без ручного ввода ──
    await goal.getByRole('button', { name: 'Полегче' }).click();
    const draft = goal.locator('[data-plan-goal-draft]');
    await expect(draft, 'черновик цели появился').toBeVisible();
    await expect(
      draft,
      'черновик объясняет изменение по-человечески (процентами, без баллов)',
    ).toContainText('Цель дня станет на 20 % меньше');

    const saveButton = goal.getByRole('button', { name: 'Сохранить цель' });
    await expect(saveButton, 'черновик изменился — кнопка активна').toBeEnabled();
    await saveButton.click();

    // ── Ровно один PATCH: шаг −20 % и микс без изменений (внутренний контракт /goal) ──
    await expect
      .poll(() => calls.goalPatches.length, { message: 'PATCH /api/planner/goal ушёл один раз' })
      .toBe(1);
    expect(calls.goalPatches[0], 'в теле — цель после «Полегче» и тот же микс').toEqual({
      dailyIntensity: 32,
      mix: { cards: 40, exercises: 30, essays: 20, chat: 10, reading: 0 },
    });

    // ── «Сегодня» пересчиталось без перезагрузки: 12,5 из 32 → 39 % ──
    const today = panel(main, 'Сегодня');
    await expect(today, 'новая цель сразу в блоке «Сегодня»').toContainText('39 % от цели дня');
    await expect(progressByLabel(today, 'Прогресс дня: 39% от цели')).toBeVisible();

    // ── Состояние «сохранено» (AC: «сохранено»/ошибка) ──
    // ВНИМАНИЕ на возможную находку: страница подставляет новую цель обратно в
    // `:goal`, а `watch(() => props.goal, …)` в `GoalForm.vue` сбрасывает `saved`.
    // Если проверка упала здесь — править надо компонент (не гасить «сохранено»,
    // когда пришедшая цель совпадает с отправленной), а не эту строку.
    await expect(
      goal.getByText('Цель сохранена'),
      'после успешного PATCH форма показывает «Цель сохранена»',
    ).toBeVisible();

    // ── «Амбициознее» от черновика (32 → 38) и отказ сервера ──
    await goal.getByRole('button', { name: 'Амбициознее' }).click();
    await expect(draft, 'черновик вырос на 19 %').toContainText('Цель дня вырастет на 19 %');
    await expect(saveButton, 'новый черновик — кнопка снова активна').toBeEnabled();
    await saveButton.click();
    await expect
      .poll(() => calls.goalPatches.length, { message: 'второй PATCH после шага «Амбициознее»' })
      .toBe(2);
    expect(calls.goalPatches[1], 'во втором теле — цель после «Амбициознее»').toMatchObject({
      dailyIntensity: 38,
    });

    const failure = goal.getByRole('alert').filter({ hasText: 'Цель не сохранилась' });
    await expect(failure, 'отказ сервера — алерт формы').toBeVisible({ timeout: 15_000 });
    await expect(failure, 'текст ошибки по-русски').toContainText(
      'Цель дня должна быть целым числом от 0 до 500',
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
      today.getByText('Цель появится, когда вы нажмёте «Предложить план» в анкете ниже.'),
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

    // ── Блок «Цель» без цели: подсказка и ни одного поля ввода ──
    const goal = panel(main, 'Цель');
    await expect(goal.locator('input'), 'ручного ввода баллов и процентов нет').toHaveCount(0);
    await expect(goal, 'вместо нулей — подсказка, откуда возьмётся цель').toContainText(
      'Цель пока не задана',
    );
    await expect(goal, 'подсказка ведёт к анкете').toContainText(
      'Нажмите «Предложить план» в анкете выше',
    );
    await expect(
      goal.getByRole('button', { name: 'Сохранить цель' }),
      'нулевая цель — ни черновика, ни кнопки сохранения',
    ).toHaveCount(0);
    await expect(
      goal.getByRole('button', { name: 'Полегче' }),
      'нулевую цель облегчать нечего',
    ).toHaveCount(0);
    await expect(
      goal.getByRole('button', { name: 'Амбициознее' }),
      'и усиливать нечего — шаг считается от непустой цели',
    ).toHaveCount(0);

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
  test('анкета: режим, ступень, срок, минуты и приоритеты → один PATCH с полной анкетой', async ({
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

    // ── Срок, минуты, приоритеты ──
    await survey.getByLabel('Срок').fill('2027-03-15');
    await survey.getByLabel('Минут в день').fill('20');

    // Панель «Приоритеты» (D35): шесть навыков, у каждого — степпер «−/+» 0..10.
    await expect(
      survey.locator('[data-slot="label"]').filter({ hasText: 'Приоритеты' }),
      'подпись панели «Приоритеты»',
    ).toBeVisible();
    await expect(
      survey,
      'подсказка объясняет шкалу',
    ).toContainText('Поставьте больше там, чего хочется больше');
    await expect(
      survey.locator('[data-plan-skill]'),
      'в панели ровно шесть навыков',
    ).toHaveCount(PLAN_SKILLS.length);
    for (const skill of PLAN_SKILLS) {
      await expect(skillRow(survey, skill), `строка «${SKILL_LABELS[skill]}»`).toContainText(
        SKILL_LABELS[skill],
      );
      await expect(skillValue(survey, skill), `стартовое значение «${SKILL_LABELS[skill]}»`).toHaveText(
        '0',
      );
    }

    // Прежнего поля «Что важнее» больше нет.
    await expect(survey.getByRole('button', { name: 'Говорение' })).toHaveCount(0);
    await expect(survey.getByText('Что важнее')).toHaveCount(0);

    // Степпер разговорной практики: на нуле «−» выключено, «+» — работает.
    await expect(
      skillButton(survey, 'speaking', 'less'),
      'на нуле «меньше» выключено',
    ).toBeDisabled();
    for (let click = 0; click < 3; click += 1) {
      await skillButton(survey, 'speaking', 'more').click();
    }
    await expect(skillValue(survey, 'speaking'), 'три нажатия «+» → 3').toHaveText('3');
    await expect(
      skillButton(survey, 'speaking', 'less'),
      'после прибавления «меньше» доступно',
    ).toBeEnabled();

    await expect(saveAnswers, 'черновик изменился — кнопка активна').toBeEnabled();
    await saveAnswers.click();

    // ── Ровно один PATCH с полной анкетой (включая все шесть приоритетов) ──
    await expect
      .poll(() => calls.planPatches.length, { message: 'PATCH /api/planner/plan ушёл один раз' })
      .toBe(1);
    expect(calls.planPatches[0], 'в теле — все ответы анкеты и приоритеты навыков').toEqual({
      kind: 'level_up',
      targetLevel: 'B2',
      deadline: '2027-03-15',
      minutesPerDay: 20,
      skills: { ...zeroSkills(), speaking: 3 },
    });
    expect(calls.planPatches[0]).not.toHaveProperty('focus');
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
    const goal = panel(main, 'Цель');
    await expect(survey, 'панель анкеты').toBeVisible({ timeout: 20_000 });

    // ── Сохранённые ответы видны в полях, приоритеты — в степперах ──
    await expect(
      survey.getByRole('button', { name: 'Поднять уровень' }),
      'режим из анкеты',
    ).toHaveAttribute('aria-pressed', 'true');
    for (const skill of PLAN_SKILLS) {
      await expect(
        skillValue(survey, skill),
        `сохранённый приоритет «${SKILL_LABELS[skill]}»`,
      ).toHaveText(String(FILLED_SKILLS[skill]));
    }
    await expect(
      survey.getByRole('button', { name: 'Сохранить ответы' }),
      'сохранённую анкету пересохранять нечего',
    ).toBeDisabled();

    // ── До предложения — сохранённая цель: 31 % от цели дня и доли словами ──
    await expect(goal, 'до предложения — цель из настроек').toContainText('31 % от цели дня');
    await expect(goal, 'доли цели — словами').toContainText('Карточки — 40 %');
    await expect(main.locator('[data-plan-proposal]'), 'карточки предложения ещё нет').toHaveCount(0);

    // ── «Предложить план»: один запрос к модели ──
    await survey.getByRole('button', { name: 'Предложить план' }).click();
    await expect.poll(() => calls.proposes, { message: 'POST /planner/plan/propose ушёл' }).toBe(1);
    expect(calls.planPatches, 'анкета уже сохранена — лишнего PATCH нет').toHaveLength(0);

    // ── Карточка: «почему так» и предложенные доли (без баллов в тексте) ──
    const card = survey.locator('[data-plan-proposal]');
    await expect(card, 'карточка предложения').toBeVisible({ timeout: 15_000 });
    await expect(card.locator('[data-plan-proposal-rationale]'), '«почему так» от модели').toContainText(
      'За две недели вы занимались 9 дней из 14',
    );
    await expect(card, 'предложенные доли разделов').toContainText('Карточки — 40 %');
    await expect(card, 'доля чтения в карточке предложения').toContainText('Чтение — 10 %');
    await expect(
      card,
      'блока «Интенсивность в день — N баллов» в карточке больше нет',
    ).not.toContainText('Интенсивность в день');
    await expect(card, 'баллов в карточке нет — только доли').not.toContainText('баллов');

    // ── Черновик блока «Цель» заполнен предложением (числа — от модели, не из полей) ──
    const draft = goal.locator('[data-plan-goal-draft]');
    await expect(draft, 'черновик цели из предложения').toBeVisible({ timeout: 15_000 });
    await expect(
      draft,
      'черновик объясняет изменение процентами (75 против 40 — рост на 88 %)',
    ).toContainText('Цель дня вырастет на 88 %');
    await expect(
      goal.getByRole('button', { name: 'Сохранить цель' }),
      'черновик отличается от цели — кнопка активна',
    ).toBeEnabled();
    expect(calls.goalPatches, 'без «Сохранить цель» цель не меняется').toHaveLength(0);
  });

  test('«Предложить план» → черновик → «Сохранить цель»: цель меняется одним PATCH, без ручных чисел', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await openDashboard(page, DESKTOP);

    const calls = await stubPlannerApi(page, { stats: statsWithGoal(), plan: PLAN_FILLED });
    await openPlanDesktop(page, calls);

    const main = page.getByRole('main');
    const survey = surveyPanel(main);
    const goal = panel(main, 'Цель');
    await expect(survey, 'панель анкеты').toBeVisible({ timeout: 20_000 });

    // 1. Просим план у репетитора: числа приходят от модели, а не из полей ввода.
    await survey.getByRole('button', { name: 'Предложить план' }).click();
    await expect.poll(() => calls.proposes, { message: 'POST /planner/plan/propose ушёл' }).toBe(1);

    const draft = goal.locator('[data-plan-goal-draft]');
    await expect(draft, 'черновик цели из предложения').toBeVisible({ timeout: 15_000 });

    // Ни до, ни после черновика ручного ввода баллов и процентов нет.
    await expect(goal.locator('input'), 'в блоке «Цель» нет полей ввода').toHaveCount(0);
    await expect(main.getByLabel('Интенсивность в день, баллов')).toHaveCount(0);
    await expect(main.getByLabel(/Доля раздела/)).toHaveCount(0);

    // 2. «Сохранить цель» — один PATCH с черновиком (`/goal` — внутренний контракт).
    await goal.getByRole('button', { name: 'Сохранить цель' }).click();
    await expect
      .poll(() => calls.goalPatches.length, { message: 'PATCH /api/planner/goal ушёл один раз' })
      .toBe(1);
    expect(calls.goalPatches[0], 'в теле — нагрузка и микс из предложения').toEqual({
      dailyIntensity: 75,
      mix: { cards: 40, exercises: 20, essays: 20, chat: 10, reading: 10 },
    });

    // 3. Экран пересчитался без перезагрузки: 12,5 из 75 → 17 % от цели дня.
    const today = panel(main, 'Сегодня');
    await expect(today, 'новая цель сразу в блоке «Сегодня»').toContainText('17 % от цели дня');
    await expect(progressByLabel(today, 'Прогресс дня: 17% от цели')).toBeVisible();
    await expect(goal.getByText('Цель сохранена'), 'состояние «сохранено»').toBeVisible();
    await expect(goal, 'доли цели обновились из черновика').toContainText('Чтение — 10 %');
    await expect(
      goal.getByRole('button', { name: 'Сохранить цель' }),
      'цель совпала с черновиком — сохранять снова нечего',
    ).toBeDisabled();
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
    // Числа предложения ушли в черновик блока «Цель» — без ручного ввода.
    const draft = panel(main, 'Цель').locator('[data-plan-goal-draft]');
    await expect(draft, 'черновик цели заполнен предложением').toBeVisible();
    await expect(draft, 'черновик говорит о росте на 88 %').toContainText('Цель дня вырастет на 88 %');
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
    const goal = panel(main, 'Цель');
    await expect(goal, 'цель не тронута: те же 31 % от цели дня').toContainText('31 % от цели дня');
    await expect(
      goal.locator('[data-plan-goal-draft]'),
      'отказ модели ничего не подставил в черновик',
    ).toHaveCount(0);
    await expect(
      goal.getByRole('button', { name: 'Амбициознее' }),
      'кнопки шага цели остались на месте',
    ).toBeVisible();
  });
});

/* ══════ телефон 390 (UI) ══════ */

uiDescribe('Экран /plan на 390 (UI)', () => {
  test('на 390 нет горизонтального скролла: график, микс и цель без ручных чисел вписываются в экран', async ({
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
    // Анкета с панелью приоритетов — самая широкая часть экрана: ждём её до замера
    // переполнения, иначе проверили бы скелетоны вместо настоящей разметки.
    const survey = surveyPanel(main);
    await expect(survey, 'панель анкеты на 390').toBeVisible({ timeout: 20_000 });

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

    // Степперы приоритетов на 390: шесть строк, у каждой две кнопки ≥36×36 и в пределах экрана.
    await expect(
      survey.locator('[data-plan-skill]'),
      'шесть навыков приоритетов на 390',
    ).toHaveCount(PLAN_SKILLS.length);
    for (const skill of PLAN_SKILLS) {
      await expect(skillRow(survey, skill), `строка «${SKILL_LABELS[skill]}» на 390`).toBeVisible();
      for (const direction of ['less', 'more'] as const) {
        const button = skillButton(survey, skill, direction);
        const name = `${direction === 'less' ? 'Меньше' : 'Больше'}: ${SKILL_LABELS[skill]}`;
        const box = await button.boundingBox();
        expect(box, `кнопка «${name}» отрисована`).not.toBeNull();
        expect(box!.x, `кнопка «${name}» начинается в пределах экрана`).toBeGreaterThanOrEqual(0);
        expect(
          box!.x + box!.width,
          `кнопка «${name}» не вылезает за правый край (${Math.round(box!.x + box!.width)}px)`,
        ).toBeLessThanOrEqual(MOBILE.width + 1);
        expect(Math.round(box!.width), `зона клика «${name}» ≥ 36px по ширине`).toBeGreaterThanOrEqual(
          36,
        );
        expect(Math.round(box!.height), `зона клика «${name}» ≥ 36px по высоте`).toBeGreaterThanOrEqual(
          36,
        );
      }
    }

    // Кнопки шага цели — в пределах экрана и достаточно крупные (≥36px).
    const goal = panel(main, 'Цель');
    await expect(goal.locator('input'), 'ручного ввода баллов и процентов на 390 тоже нет').toHaveCount(
      0,
    );
    for (const name of ['Полегче', 'Амбициознее']) {
      const button = goal.getByRole('button', { name });
      const box = await button.boundingBox();
      expect(box, `кнопка «${name}» отрисована`).not.toBeNull();
      expect(box!.x, `кнопка «${name}» начинается в пределах экрана`).toBeGreaterThanOrEqual(0);
      expect(
        box!.x + box!.width,
        `кнопка «${name}» не вылезает за правый край (${Math.round(box!.x + box!.width)}px)`,
      ).toBeLessThanOrEqual(MOBILE.width + 1);
      expect(Math.round(box!.height), `зона клика «${name}» ≥ 36px`).toBeGreaterThanOrEqual(36);
    }

    // «Амбициознее» даёт черновик, «Сохранить цель» — тоже в пределах экрана и ≥36×36.
    await goal.getByRole('button', { name: 'Амбициознее' }).click();
    const save = goal.getByRole('button', { name: 'Сохранить цель' });
    await expect(save, 'кнопка сохранения активна после шага').toBeEnabled();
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
    await expect(
      survey.locator('[data-plan-skill]'),
      'шесть навыков приоритетов на месте',
    ).toHaveCount(PLAN_SKILLS.length);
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
