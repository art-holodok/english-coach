import { test, expect } from '../fixtures';
import type { Locator, Page } from '@playwright/test';
import axios from 'axios';

// Главная «Сегодня» для вошедшего и публичная карточка для гостя
// (`tasks/todo/today_home_mock.md`).
//
// Стиль — смешанный: экран собран из блоков, инвариант которых живёт в DOM
// (метка «Сегодня», `h1` по времени суток, полоса показателей, «скоро» в плане,
// ссылки-переходы), поэтому основная проверка — браузерная (`connectedPage`).
// axios нужен, чтобы (а) подготовить данные (занятие, слово) и (б) знать
// ожидаемые числа: метрики экрана выводятся из четырёх API, и «правильное»
// значение — это ровно то, что отдаёт API перед загрузкой страницы. Хардкодить
// числа нельзя: dev-БД живёт вместе с настоящими данными владельца.
//
// Что покрыто:
//   1. приветствие (метка «Сегодня», `h1` «Доброе утро/день/вечер, <Логин>»,
//      строка под ним) + полоса 4 показателей с числами + заголовок вкладки
//      «Сегодня · <бренд>» + `href` кнопок «Продолжить» и «Карточки»;
//   2. «План на сегодня»: реальный пункт повторения (или «Повторений нет»),
//      две заглушки «скоро» без перехода, выключенная «Весь план»;
//   3. «Последние занятия»: созданное через API занятие в списке, «Продолжить»
//      ведёт в него, «Все занятия» — в `/chat`;
//   4. «Слово дня»: пустой словарь — заглушка и «Добавить слово» → `/dictionary`,
//      после добавления слова блок непустой (слово, перевод, бейдж, выключенная
//      озвучка);
//   5. «Что подтянуть»: три строки с подписью «N / 100 слов» (или прочерки при
//      пустом журнале ошибок) и полосками;
//   6. гость (без cookie) видит прежнюю публичную карточку со статистикой, а
//      дашборда на странице нет;
//   7. геометрия приветствия (`home_greeting_metrics`): высота панели 100px на
//      1440×900 и 68px в компактном режиме на 1440×800 (`short:` — окно ≤ 820px),
//      подзаголовок на 800 скрыт, кнопка «Продолжить» — 32px на десктопе и
//      ≥36px на тач-ширине 390 (`max-lg:min-h-9`).
//
// ПОЧЕМУ так:
//   * всё ищем внутри `main`: в рейле оболочки есть пункт «Сегодня» и кнопка
//     «Карточки» — без этой границы локаторы по тексту попадают в два места и
//     ломают строгий режим;
//   * блоки находим от их `h2` (`heading → parent`), а не по классам: классы
//     меняются при редизайне, заголовки — нет (как в `page-titles.spec.ts`);
//   * «дней подряд» сверяем форматом числа, а не снимком API: при заходе на
//     страницу плагин `app-opens.client.ts` пишет открытие, и `streak` может
//     вырасти прямо во время теста — снимок «до» был бы неверным ожиданием;
//   * у каждого теста свой браузерный контекст (`fixtures.ts`), поэтому гость
//     проверяется без сброса cookie — их просто нет;
//   * созданные данные убираем в `finally` (занятие — мягким `DELETE`, слово —
//     `DELETE /lexemes/:id`): в dev-БД рядом лежат настоящие занятия и слова;
//   * абсолютные счётчики словаря/занятий не «зашиты»: сравниваем с ответом API
//     в этом же тесте.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к
// admin123. В шелле агента заданы http(s)_proxy — для localhost прокси
// отключаем явно, иначе 503 от прокси-гейтвея.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Уникальный хвост прогона: наши занятие и слово не пересекаются с реальными. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;

/** Маркер данных этого прогона. */
const MARK = `e2e-today-${RUN_ID}`;

/** Подпись метрики «что подтянуть»: «4,1 / 100 слов» (или «0», если частота нулевая). */
const PER100_LABEL = /^(?:\d+(?:[.,]\d+)? \/ 100 слов|0)$/;

/** Подписи четырёх показателей полосы — порядок и текст из `Dashboard.vue`. */
const STAT_LABELS = ['дней подряд', 'слова к повторению', 'слов в словаре', 'занятия за неделю'] as const;

/* ──────────────────── геометрия приветствия (макет) ──────────────────── */

/**
 * Размеры окна, на которых высота панели приветствия обязана совпадать с
 * макетом `/preview` (`apps/frontend/app/pages/preview.vue` — та же разметка).
 *
 * `short` — кастомный вариант `@media (max-height: 820px)`
 * (`apps/frontend/app/assets/css/main.css`): 800 в него попадает, 900 — нет.
 * `mobile` — ширина < `lg` (1024), где у кнопок вместо 32px включается
 * `max-lg:min-h-9` (36px).
 */
const GREETING_VIEWPORT = {
  roomy: { width: 1440, height: 900 },
  compact: { width: 1440, height: 800 },
  mobile: { width: 390, height: 844 },
} as const;

/**
 * Пороги высоты панели приветствия, px (±4px от макета).
 *
 * Просторный режим (100px) = `py-3.5` 14+14 + метка 16 + 2 + `h1` 28 +
 * 4 + подзаголовок 20 + рамка 2. Компактный (68px) = `py-2.5` 10+10 +
 * метка 16 + 2 + `h1` 28 (`short:text-lg`) + рамка 2; подзаголовок скрыт.
 */
const GREETING_HEIGHT_ROOMY = [96, 104] as const;
const GREETING_HEIGHT_COMPACT = [64, 72] as const;

/** Кнопка `md` в Nuxt UI — 32px; тач-зона `min-h-9` — 36px (`DESIGN.md` §5). */
const BUTTON_HEIGHT_MD = 32;
const BUTTON_TOUCH_MIN = 36;

/* ───────────────────────── типы ответов API ───────────────────────── */

/** Счётчики дня (`GET /api/cards/queue`). */
interface CardsQueue {
  due: number;
  newTotal: number;
  newRemaining: number;
  done: number;
  newPerDay: number;
  cards: unknown[];
}

/** Занятие в списке (`GET /api/sessions`). */
interface SessionSummary {
  id: number;
  title: string;
  occurredAt: string;
  messageCount: number;
}

/** Ответ `GET /api/sessions`. */
interface SessionList {
  items: SessionSummary[];
  total: number;
  weekCount: number;
}

/** Тема в фокусе (`GET /api/progress`). */
interface FocusTopic {
  code: string;
  labelRu: string;
  per100Words: number;
  events: number;
}

/** Ответ `GET /api/progress` в объёме, который нужен экрану. */
interface ProgressOverview {
  focus: FocusTopic[];
  totals: { events: number; sessions: number; words: number; lexemes: number };
}

/** Ответ `GET /api/app-opens/stats`. */
interface AppOpensStats {
  total: number;
  week: number;
  today: number;
  streak: number;
  days: Array<{ date: string; count: number }>;
}

/** Ответ `GET /api/lexemes/word-of-day` (`null` — словарь пуст). */
interface WordOfDay {
  text: string;
  translation: string | null;
  context: string;
}

/** Публичная статистика (`GET /api/users/count`). */
interface UserCount {
  total: number;
  adminCount: number;
}

/* ───────────────────────── помощники API ───────────────────────── */

async function getAdminToken(): Promise<string> {
  const res = await axios.post(
    '/auth/login',
    { login: ADMIN_LOGIN, password: ADMIN_PASSWORD },
    API,
  );
  expect(res.status, 'POST /api/auth/login').toBe(200);
  return res.data.access_token as string;
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

async function getQueue(token: string): Promise<CardsQueue> {
  const res = await axios.get('/cards/queue', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /api/cards/queue').toBe(200);
  return res.data as CardsQueue;
}

async function getSessionList(token: string, limit = 5): Promise<SessionList> {
  const res = await axios.get(`/sessions?limit=${limit}`, { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /api/sessions').toBe(200);
  return res.data as SessionList;
}

async function getProgress(token: string): Promise<ProgressOverview> {
  const res = await axios.get('/progress', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /api/progress').toBe(200);
  return res.data as ProgressOverview;
}

async function getAppOpensStats(): Promise<AppOpensStats> {
  const res = await axios.get('/app-opens/stats', API);
  expect(res.status, 'GET /api/app-opens/stats').toBe(200);
  return res.data as AppOpensStats;
}

/**
 * «Слово дня» из API.
 *
 * Пустой словарь Nest отдаёт пустым телом (`null` не сериализуется), поэтому
 * любую «не-объектную» форму приводим к `null` — ровно как это делает страница
 * в `transform` у `useAsyncData`.
 */
async function getWordOfDay(token: string): Promise<WordOfDay | null> {
  const res = await axios.get('/lexemes/word-of-day', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /api/lexemes/word-of-day').toBe(200);
  const value = res.data;
  return value && typeof value === 'object' ? (value as WordOfDay) : null;
}

async function getUserCount(): Promise<UserCount> {
  const res = await axios.get('/users/count', API);
  expect(res.status, 'GET /api/users/count').toBe(200);
  return res.data as UserCount;
}

async function createSession(token: string, body: Record<string, unknown> = {}) {
  return axios.post('/sessions', body, { ...API, headers: authHeaders(token) });
}

async function deleteSession(token: string, id: number) {
  return axios.delete(`/sessions/${id}`, { ...API, headers: authHeaders(token) });
}

async function postLexeme(token: string, body: Record<string, unknown>) {
  return axios.post('/lexemes', body, { ...API, headers: authHeaders(token) });
}

async function deleteLexeme(token: string, id: number) {
  return axios.delete(`/lexemes/${id}`, { ...API, headers: authHeaders(token) });
}

/**
 * Убрать созданное тестом занятие.
 *
 * Только мягкое удаление (другого API нет) и только по нашим id: чужие занятия
 * владельца не трогаем. Повторный `DELETE` вернёт 404 — ошибки уборки глушим
 * намеренно, чтобы уборка не маскировала исход теста.
 */
async function cleanupSession(token: string, id: number | undefined): Promise<void> {
  if (!id || !Number.isInteger(id)) return;
  try {
    await deleteSession(token, id);
  } catch {
    // Уже удалено/не создалось — убирать нечего.
  }
}

async function cleanupLexeme(token: string, id: number | undefined): Promise<void> {
  if (!id || !Number.isInteger(id)) return;
  try {
    await deleteLexeme(token, id);
  } catch {
    // Уже удалено/не создалось — убирать нечего.
  }
}

/* ───────────────────────── помощники UI ───────────────────────── */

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
 * Войти и открыть «Сегодня» (`/`).
 *
 * Вход администратора приземляет на `/admin` — у админки свой лейаут без рейла.
 * Дашборд живёт на `/`, оболочку подключает middleware `shell` (как в
 * `shell-rail.spec.ts` и `chat-sessions-profile.spec.ts`).
 */
async function openToday(page: Page) {
  await loginInBrowser(page);
  await page.goto(`${BASE_URL}/`);
  await waitForHydration(page);

  // Приветствие — единственный `h1` этой страницы; ждём именно его, чтобы
  // дальнейшие проверки не гонялись со скелетонами.
  await page
    .getByRole('main')
    .getByRole('heading', { level: 1 })
    .waitFor({ state: 'visible', timeout: 25_000 });
}

/**
 * Блок дашборда по его заголовку: `h2` → его контейнер.
 *
 * Классы не используем (они меняются при редизайне), а текст заголовка блока —
 * часть макета. Внутри контейнера лежат строки, полоски и действия блока.
 */
function block(page: Page, heading: string) {
  return page.getByRole('main').getByRole('heading', { name: heading }).locator('xpath=..');
}

/**
 * Значение показателя из полосы «Показатели дня».
 *
 * Разметка плитки: `<span value><span label>`, поэтому от подписи идём к
 * предыдущему соседнему `<span>`. Пока идёт загрузка, значения нет (скелетон) —
 * локатор пуст, а `toHaveText` опрашивает до совпадения.
 */
function statValue(page: Page, label: string) {
  return page
    .locator('[aria-label="Показатели дня"]')
    .getByText(label, { exact: true })
    .locator('xpath=preceding-sibling::span[1]');
}

/** Значение в публичной карточке гостя: `<p label><p value>`. */
function publicStatValue(page: Page, label: string) {
  return page
    .getByRole('main')
    .getByText(label, { exact: true })
    .locator('xpath=following-sibling::p[1]');
}

/** Логин для приветствия: «admin» → «Admin» (как `displayName()` в `utils/today.ts`). */
function expectedName(): string {
  const value = ADMIN_LOGIN.trim();
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * Панель приветствия: ближайший `section` вокруг `h1` главной.
 *
 * Идём от заголовка, а не от класса панели (`surface-panel` меняется при
 * редизайне): «приветствие — раздел, в котором лежит `h1`» — инвариант страницы,
 * а на главной `h1` ровно один (`page-titles.spec.ts`).
 */
function greetingPanel(page: Page): Locator {
  return page
    .getByRole('main')
    .getByRole('heading', { level: 1 })
    .locator('xpath=ancestor::section[1]');
}

/** Кнопка «Продолжить» — акцентное действие дня в приветствии. */
function continueButton(page: Page): Locator {
  return page.getByRole('main').getByRole('link', { name: 'Продолжить' });
}

/** Округлённая высота элемента (0, если геометрии ещё нет — опрос продолжится). */
async function heightOf(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  return box ? Math.round(box.height) : 0;
}

/**
 * Высота элемента в диапазоне `[min, max]`, с опросом.
 *
 * После `setViewportSize` медиазапросы (`short:`, `max-lg:`) пересчитываются на
 * следующем кадре, поэтому один замер сразу после ресайза мог бы поймать старую
 * раскладку. Опрос ждёт нижнюю границу (в сообщении об ошибке Playwright
 * покажет фактическое значение), верхнюю проверяем сразу после него — так в
 * отчёте видно конкретное число, а не «где-то не то».
 */
async function expectHeightInRange(
  locator: Locator,
  [min, max]: readonly [number, number],
  label: string,
): Promise<void> {
  let measured = 0;
  await expect
    .poll(
      async () => {
        measured = await heightOf(locator);
        return measured;
      },
      { message: `${label}: высота не меньше ${min}px`, timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(min);
  expect(measured, `${label}: высота не больше ${max}px`).toBeLessThanOrEqual(max);
}

/* ───────────────────────── группы тестов ───────────────────────── */

// UI-часть включается только при `E2E_USE_BROWSER=true` (`e2e/.env`): при `false`
// браузер не поднимается, и фикстура `connectedPage` сознательно бросает
// исключение (см. `e2e/fixtures.ts`). Поэтому группа пропускается целиком через
// `describe.skip` — `test.skip` внутри теста не годится: фикстуры разрешаются
// ещё до проверки условия.
const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

uiDescribe('Главная «Сегодня» (UI)', () => {
  test('приветствие по времени суток, четыре показателя и кнопки дня', async ({
    connectedPage,
  }) => {
    // Заход в dev-режиме компилируется Vite, плюс вход через форму.
    test.setTimeout(120_000);

    const page = connectedPage;
    const token = await getAdminToken();

    // Ожидаемые числа берём из тех же API, что читает страница: в dev-БД лежат
    // настоящие данные владельца, хардкодить счётчики нельзя.
    const queue = await getQueue(token);
    const progress = await getProgress(token);
    const sessions = await getSessionList(token);
    // `streak` снимаем только для контроля контракта — с ожиданием на экране его
    // не сравниваем: заход на страницу сам пишет открытие (`app-opens.client.ts`).
    const appOpens = await getAppOpensStats();
    expect(typeof appOpens.streak).toBe('number');

    await openToday(page);

    const main = page.getByRole('main');

    // ── Приветствие: метка «Сегодня», заголовок по времени суток и логин ──
    const h1 = main.getByRole('heading', { level: 1 });
    await expect(h1, 'h1 — приветствие с логином вошедшего').toHaveText(
      /^(Доброе утро|Добрый день|Добрый вечер), .+$/,
      { timeout: 20_000 },
    );

    // Имя в приветствии — логин владельца (первая буква заглавная).
    await expect(h1).toContainText(`, ${expectedName()}`);

    // Метка над заголовком — «Сегодня» (в рейле тоже есть такой пункт,
    // поэтому смотрим именно соседний с `h1` абзац).
    await expect(h1.locator('xpath=preceding-sibling::p[1]')).toHaveText('Сегодня');

    // Строка под заголовком: сколько слов к повторению и что в плане. Два
    // допустимых варианта — из `Dashboard.vue` (есть слова / нет слов).
    await expect(h1.locator('xpath=following-sibling::p[1]')).toHaveText(
      /^(?:\d+ (?:слово|слова|слов) к повторению, в плане — повторение карточек\.|Повторений нет — в плане пока только разговор с репетитором\.)$/,
    );

    // ── Полоса показателей: 4 подписи, у каждой числовое значение ──
    const stats = page.locator('[aria-label="Показатели дня"]');
    await expect(stats, 'полоса показателей — одна панель').toHaveCount(1);

    for (const label of STAT_LABELS) {
      await expect(
        stats.getByText(label, { exact: true }),
        `подпись показателя «${label}»`,
      ).toBeVisible({ timeout: 20_000 });
      await expect(statValue(page, label), `значение показателя «${label}»`).toHaveText(
        /^\d+$/,
      );
    }

    // Три метрики детерминированно сверяем с API: заход на страницу их не меняет
    // (в отличие от `streak`, который считает открытия).
    await expect(statValue(page, 'слова к повторению')).toHaveText(
      String(queue.due + queue.newRemaining),
    );
    await expect(statValue(page, 'слов в словаре')).toHaveText(
      String(progress.totals.lexemes),
    );
    await expect(statValue(page, 'занятия за неделю')).toHaveText(String(sessions.weekCount));

    // ── Кнопки дня: «Продолжить» в последнее занятие (или в занятия),
    //    «Карточки» — в карточки ──
    const resume = main.getByRole('link', { name: 'Продолжить' });
    const lastSession = sessions.items[0];
    await expect(resume, '«Продолжить» ведёт в последнее занятие или в /chat').toHaveAttribute(
      'href',
      lastSession ? `/chat/${lastSession.id}` : '/chat',
    );

    const cardsLink = main.getByRole('link', { name: 'Карточки', exact: true });
    await expect(cardsLink, '«Карточки» ведут в раздел повторения').toHaveAttribute(
      'href',
      '/cards',
    );

    // Заголовок вкладки — «Сегодня · <бренд>» (бренд настраивается, поэтому
    // проверяем форму, а не конкретное название).
    await expect(page).toHaveTitle(/^Сегодня · .+$/, { timeout: 20_000 });
  });

  test('план на сегодня: реальное повторение, две заглушки «скоро», «Весь план» выключена', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    const token = await getAdminToken();
    const queue = await getQueue(token);
    /** То же, что считает блок: повторение + оставшиеся новые. */
    const total = queue.due + queue.newRemaining;

    await openToday(page);

    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name: 'План на сегодня' })).toBeVisible({
      timeout: 20_000,
    });

    // Список плана описан для скринридера сводкой — по ней его и находим.
    const plan = main.getByRole('list', {
      name: /Повторений на сегодня нет|Карточек к повторению/,
    });
    const rows = plan.getByRole('listitem');
    await expect(rows, 'в плане три пункта, как в макете').toHaveCount(3, { timeout: 20_000 });

    // ── Первый пункт — единственный настоящий: повторение карточек ──
    const firstRow = rows.nth(0);
    if (total > 0) {
      await expect(firstRow).toContainText('Повторение карточек');
      await expect(firstRow.getByText('сейчас', { exact: true })).toBeVisible();
    } else {
      // Пустой день не схлопывает блок: пункт говорит «Повторений нет».
      await expect(firstRow).toContainText('Повторений нет');
      await expect(firstRow).toContainText('все карточки на сегодня повторены');
    }

    // ── Заглушки: «Занятие» и «Сочинение» помечены «скоро» и никуда не ведут ──
    const soonRows = rows.nth(1);
    const essayRow = rows.nth(2);
    await expect(soonRows).toContainText('Занятие');
    await expect(essayRow).toContainText('Сочинение');
    await expect(plan.getByText('скоро', { exact: true })).toHaveCount(2);
    await expect(
      plan.getByRole('link'),
      'у заглушек нет перехода — только пункт повторения реальный',
    ).toHaveCount(0);

    // ── «Весь план» — планировщика нет: кнопка на месте, но выключена ──
    const fullPlan = main.getByRole('button', { name: 'Весь план' });
    await expect(fullPlan, '«Весь план» пока выключена').toBeDisabled();
    await expect(fullPlan).toHaveAttribute('title', 'План появится позже');
  });

  test('последние занятия: созданное занятие в списке, «Продолжить» и «Все занятия» ведут куда надо', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    const token = await getAdminToken();
    const uiTitle = `${MARK} занятие на главной`;
    let sessionId: number | undefined;

    try {
      // Занятие создаём ДО загрузки страницы: список приходит в SSR-разметке
      // (`useAsyncData` с сервера), перезагружать его не нужно.
      const created = await createSession(token, { title: uiTitle });
      expect(created.status, 'POST /api/sessions').toBe(201);
      sessionId = created.data.id as number;

      await openToday(page);

      const main = page.getByRole('main');
      const sessionsBlock = block(page, 'Последние занятия');
      await expect(sessionsBlock).toBeVisible({ timeout: 25_000 });

      // ── Наше занятие в списке: заголовок, дата и число реплик ──
      const row = sessionsBlock.getByRole('link').filter({ hasText: uiTitle });
      await expect(row, 'созданное занятие должно быть в «Последних занятиях»').toBeVisible({
        timeout: 25_000,
      });
      await expect(row).toHaveAttribute('href', `/chat/${sessionId}`);
      await expect(row, 'новое занятие — сегодняшнее и пустое').toContainText('Сегодня');
      await expect(row).toContainText('0 сообщений');

      // ── «Продолжить» ведёт в это же занятие: оно самое свежее ──
      await expect(
        main.getByRole('link', { name: 'Продолжить' }),
        '«Продолжить» открывает последнее занятие',
      ).toHaveAttribute('href', `/chat/${sessionId}`);

      // ── «Все занятия» ведёт в раздел занятий ──
      const allSessions = sessionsBlock.getByRole('link', { name: 'Все занятия' });
      await expect(allSessions).toHaveAttribute('href', '/chat');

      await allSessions.click();
      await page.waitForURL(/\/chat$/, { timeout: 20_000 });
      await expect(page.getByRole('heading', { level: 1, name: 'Занятия' })).toBeVisible({
        timeout: 25_000,
      });
    } finally {
      await cleanupSession(token, sessionId);
    }
  });

  test('слово дня: пустой словарь — заглушка и «Добавить слово», после добавления блок непустой', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    const token = await getAdminToken();
    const wordText = `focus ${MARK}`;
    const wordTranslation = `сосредоточиться ${MARK}`;
    let lexemeId: number | undefined;

    try {
      // Состояние словаря неизвестно (dev-БД): запоминаем, был ли он пуст, —
      // от этого зависит, какую ветку блока проверяем.
      const wordBefore = await getWordOfDay(token);

      await openToday(page);

      const wordBlock = block(page, 'Слово дня');
      await expect(wordBlock).toBeVisible({ timeout: 25_000 });

      if (wordBefore === null) {
        // ── Пустой словарь: блок не исчезает, вместо слова — прочерк ──
        await expect(wordBlock.getByText('—', { exact: true })).toBeVisible();
        await expect(wordBlock.getByText('Словарь пока пуст', { exact: true })).toBeVisible();

        // Действие пустого состояния — добавление слова в словарь.
        const addWord = wordBlock.getByRole('link', { name: 'Добавить слово' });
        await expect(
          addWord,
          'из пустого «Слова дня» ведёт в словарь',
        ).toHaveAttribute('href', '/dictionary');

        // Добавляем слово через API (как в `dictionary.spec.ts`) и перечитываем
        // страницу: блок должен стать непустым.
        const created = await postLexeme(token, {
          text: wordText,
          translation: wordTranslation,
          context: `Let me focus on this sentence (${MARK}).`,
        });
        expect([200, 201], 'POST /api/lexemes').toContain(created.status);
        lexemeId = created.data.id as number;

        await page.reload();
        await waitForHydration(page);
      }

      // ── Непустой блок: слово, перевод, метка части речи и выключенная озвучка ──
      const word = await getWordOfDay(token);
      expect(word, 'после добавления слова словарь не может быть пустым').not.toBeNull();

      // Слово повторяется и в контексте — там оно подсвечено `span`-ом
      // (`highlightWord`), поэтому просто `getByText` дал бы два совпадения и
      // упал в strict mode. Пересекаем с `p`: слово выводится именно абзацем.
      const wordLine = wordBlock
        .getByText(word!.text, { exact: true })
        .and(wordBlock.locator('p'));

      await expect(wordLine, 'слово дня — то, что выбрал сервер').toBeVisible({
        timeout: 25_000,
      });
      await expect(
        wordBlock.getByText(word!.translation ?? 'перевода пока нет', { exact: true }),
      ).toBeVisible();

      // Части речи в данных нет: бейдж — «фраза» (есть пробел) или «слово».
      const kind = /\s/.test(word!.text.trim()) ? 'фраза' : 'слово';
      await expect(wordBlock.getByText(kind, { exact: true })).toBeVisible();

      // Озвучки (TTS) пока нет: кнопка на месте, но выключена и говорит об этом.
      const voice = wordBlock.getByRole('button', { name: 'Озвучка появится позже' });
      await expect(voice, 'озвучка пока недоступна').toBeDisabled();

      // Пустое состояние на месте слова не осталось.
      await expect(wordBlock.getByText('Словарь пока пуст', { exact: true })).toHaveCount(0);
    } finally {
      await cleanupLexeme(token, lexemeId);
    }
  });

  test('что подтянуть: три строки с подписью «N / 100 слов» (или прочерки при пустом журнале)', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    const token = await getAdminToken();

    // Блок показывает до трёх худших тем из `focus` (`weakSpots()` в `utils/today.ts`):
    // порядок — по частоте ошибок, а не по порядку ответа API.
    const progress = await getProgress(token);
    const spots = [...progress.focus]
      .sort((a, b) => b.per100Words - a.per100Words)
      .slice(0, 3);

    await openToday(page);

    const weakBlock = block(page, 'Что подтянуть');
    await expect(weakBlock).toBeVisible({ timeout: 25_000 });

    // Подпись метрики — «на 100 слов», а не проценты: знаменателя доли нет.
    await expect(
      weakBlock.getByText('Считается по ошибкам в занятиях и сочинениях.'),
    ).toBeVisible();

    if (spots.length === 0) {
      // Пустой журнал ошибок не схлопывает блок: строки-прочерки на месте.
      await expect(
        weakBlock.getByText('—', { exact: true }).first(),
        'без тем блок показывает прочерки',
      ).toBeVisible();
      await expect(weakBlock.getByText(PER100_LABEL)).toHaveCount(0);
    } else {
      // У каждой темы — подпись и частота «N / 100 слов» (ноль показывается как «0»).
      await expect(
        weakBlock.getByText(PER100_LABEL),
        'в блоке столько же подписей частоты, сколько тем',
      ).toHaveCount(spots.length, { timeout: 25_000 });

      for (const spot of spots) {
        await expect(
          weakBlock.getByText(spot.labelRu, { exact: true }),
          `тема «${spot.labelRu}» из /api/progress`,
        ).toBeVisible();
      }

      // Полоска есть у каждой темы: ширину ей ставит `:style` (проценты от
      // максимума). Саму ширину не меряем — это визуал (`design:check`), здесь
      // важно, что строка не осталась без полоски.
      await expect(weakBlock.locator('div[style*="width"]')).toHaveCount(spots.length);
    }
  });

  test('гость без cookie видит публичную карточку со статистикой, а не дашборд', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    // Фикстура даёт СВЕЖИЙ контекст на каждый тест: cookie входа здесь нет, то
    // есть это честный гость — сбрасывать ничего не нужно.
    const page = connectedPage;
    const counts = await getUserCount();

    await page.goto(`${BASE_URL}/`);
    await waitForHydration(page);

    const main = page.getByRole('main');

    // ── Прежняя публичная карточка: две метрики с числами ──
    await expect(main.getByText('Всего пользователей', { exact: true })).toBeVisible({
      timeout: 25_000,
    });
    await expect(main.getByText('Администраторов', { exact: true })).toBeVisible();
    await expect(publicStatValue(page, 'Всего пользователей')).toHaveText(String(counts.total));
    await expect(publicStatValue(page, 'Администраторов')).toHaveText(
      String(counts.adminCount),
    );

    // Вход — в админ-панель (публичный вид её не теряет).
    await expect(main.getByRole('link', { name: 'Войти в админ-панель' })).toHaveAttribute(
      'href',
      '/login',
    );

    // ── Дашборда гостю нет: ни приветствия, ни показателей, ни плана ──
    await expect(main.getByRole('heading', { name: 'План на сегодня' })).toHaveCount(0);
    await expect(page.locator('[aria-label="Показатели дня"]')).toHaveCount(0);
    await expect(main.getByText('дней подряд', { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole('navigation', { name: 'Разделы приложения' }),
      'оболочка приложения — только для вошедшего',
    ).toHaveCount(0);
  });

  // Задача `home_greeting_metrics`: панель приветствия была выше макета
  // `/preview` — на ноутбучной высоте окна (~800px) показывала ~98px вместо 68px
  // из-за `size="lg"` у кнопок и отсутствия `short:`-классов.
  //
  // Проверяем ровно то, что правилось в `today/Greeting.vue`:
  //   * высоту панели в двух режимах (`short:` — `@media (max-height: 820px)`);
  //   * что компактный режим действительно включился (подзаголовок `short:hidden`);
  //   * высоту кнопки «Продолжить»: 32px дефолтного размера на десктопе и не
  //     меньше 36px тач-зоны на телефоне (`max-lg:min-h-9`).
  //
  // Замер — `boundingBox()`, как в `shell-rail.spec.ts`: это геометрия, а не
  // цвет/шрифт, снимок `design-visual` здесь ничего не добавит. Пороги не «в
  // пиксель»: ±4px — запас на округление, но 36px у кнопки или 98px у панели
  // в них уже не влезают.
  test('панель приветствия держит высоту макета на 1440×900 и в компактном режиме на 1440×800', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;

    // ── Просторный режим: окно 900px > 820, `short:` не работает ──
    await page.setViewportSize(GREETING_VIEWPORT.roomy);
    await openToday(page);

    const panel = greetingPanel(page);
    const h1 = page.getByRole('main').getByRole('heading', { level: 1 });
    const subtitle = h1.locator('xpath=following-sibling::p[1]');

    await expect(panel, 'приветствие — раздел вокруг `h1`').toBeVisible();
    await expectHeightInRange(panel, GREETING_HEIGHT_ROOMY, 'панель приветствия на 1440×900');

    // Подзаголовок на просторном экране виден — прячет его только `short:hidden`.
    await expect(subtitle, 'на высоте 900 подзаголовок виден').toBeVisible();

    // Кнопка дефолтного размера (32px), а не `lg` (36px): именно она растягивала
    // панель. Допуск ±2px — округление, но не прежние 36px.
    await expectHeightInRange(
      continueButton(page),
      [BUTTON_HEIGHT_MD - 2, BUTTON_HEIGHT_MD + 2],
      '«Продолжить» на 1440',
    );

    // Обе кнопки в одном ряду: «Карточки» не уехали под «Продолжить» и не
    // добавили панели третий ряд (`flex-wrap` остаётся, но на 1440 места хватает).
    const cards = page.getByRole('main').getByRole('link', { name: 'Карточки', exact: true });
    const resumeBox = await continueButton(page).boundingBox();
    const cardsBox = await cards.boundingBox();
    expect(resumeBox && cardsBox, 'обе кнопки дня видны').toBeTruthy();
    expect(
      Math.abs(cardsBox!.y - resumeBox!.y),
      '«Карточки» в ряду с «Продолжить», а не отдельной строкой',
    ).toBeLessThanOrEqual(2);

    // ── Компактный режим: 800px ≤ 820 → включаются `short:*` ──
    await page.setViewportSize(GREETING_VIEWPORT.compact);

    // Сначала — признак режима: подзаголовок скрыт стилями, а не отсутствием данных.
    await expect(subtitle, 'на высоте 800 подзаголовок скрыт (`short:hidden`)').toBeHidden();
    await expectHeightInRange(panel, GREETING_HEIGHT_COMPACT, 'панель приветствия на 1440×800');

    // Кнопка на той же ширине остаётся 32px: компактный режим её не раздувает.
    await expectHeightInRange(
      continueButton(page),
      [BUTTON_HEIGHT_MD - 2, BUTTON_HEIGHT_MD + 2],
      '«Продолжить» на 1440×800',
    );

    // ── Телефон: ширина < lg → тач-зона кнопки не меньше 36px ──
    await page.setViewportSize(GREETING_VIEWPORT.mobile);

    let touchHeight = 0;
    await expect
      .poll(
        async () => {
          touchHeight = await heightOf(continueButton(page));
          return touchHeight;
        },
        { message: `«Продолжить» на 390: тач-зона не меньше ${BUTTON_TOUCH_MIN}px`, timeout: 15_000 },
      )
      .toBeGreaterThanOrEqual(BUTTON_TOUCH_MIN);

    // Содержимое не обрезано: кнопка целиком внутри панели (она на телефоне
    // переносится под текст, и панель растёт, а не обрезает ряд).
    const mobilePanelBox = await panel.boundingBox();
    const mobileResumeBox = await continueButton(page).boundingBox();
    expect(mobilePanelBox && mobileResumeBox, 'панель и кнопка на телефоне видны').toBeTruthy();
    expect(
      mobileResumeBox!.y + mobileResumeBox!.height,
      'кнопка не вылезает за нижнюю границу панели',
    ).toBeLessThanOrEqual(mobilePanelBox!.y + mobilePanelBox!.height + 1);
    expect(touchHeight, 'тач-зона кнопки — не меньше 36px').toBeGreaterThanOrEqual(
      BUTTON_TOUCH_MIN,
    );
  });
});
