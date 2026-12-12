import { test, expect } from '../fixtures';
import type { Locator, Page } from '@playwright/test';
import axios from 'axios';

// Главная «Дашборд» для вошедшего и публичная карточка для гостя
// (`tasks/todo/today_home_mock.md`).
//
// Стиль — смешанный: экран собран из блоков, инвариант которых живёт в DOM
// (`h1` по времени суток, полоса показателей, «скоро» в плане,
// ссылки-переходы), поэтому основная проверка — браузерная (`connectedPage`).
// axios нужен, чтобы (а) подготовить данные (занятие, слово) и (б) знать
// ожидаемые числа: метрики экрана выводятся из четырёх API, и «правильное»
// значение — это ровно то, что отдаёт API перед загрузкой страницы. Хардкодить
// числа нельзя: dev-БД живёт вместе с настоящими данными владельца.
//
// Что покрыто:
//   1. приветствие (панель начинается с `h1` — метки раздела над ним нет,
//      а сам раздел «Дашборд» остаётся в шапке оболочки и рейле; `h1` «Доброе
//      утро/день/вечер, <Логин>», строка под ним) + полоса 4 показателей
//      с числами + заголовок вкладки
//      «Дашборд · <бренд>» + `href` кнопок «Продолжить» и «Карточки»;
//   2. «План на сегодня»: реальный пункт повторения (или «Повторений нет»),
//      две заглушки «скоро» без перехода, выключенная «Весь план»;
//   3. «Последние занятия»: созданное через API занятие в списке, «Продолжить»
//      ведёт в него, «Все занятия» — в `/chat`;
//   4. «Слово дня»: пустой словарь — заглушка и «Добавить слово» → `/dictionary`,
//      после добавления слова блок непустой (слово, перевод, бейдж, выключенная
//      озвучка);
//   5. «Что подтянуть» (`weak_spots_top3`): до трёх самых частых тем из
//      `progress.topics` — подпись темы, частота «N / 100 слов», число ошибок
//      с согласованием («1 ошибка / 2 ошибки / 5 ошибок») и полоска, нормированная
//      к максимуму показанных тем; меньше трёх тем — остальные строки-прочерки,
//      высота блока при этом одна и та же (3 строки по 36px, шаг 46 в просторном
//      режиме и 44 в компактном `short` — 128px и 124px на список);
//   6. гость (без cookie) видит прежнюю публичную карточку со статистикой, а
//      дашборда на странице нет;
//   7. геометрия приветствия (`home_greeting_metrics` + `greeting_remove_section_label`):
//      высота панели 82px на 1440×900 и 54px в компактном режиме на 1440×800
//      (`short:` — окно ≤ 820px; после удаления метки «Сегодня» панель стала ровно
//      на неё ниже), подзаголовок на 800 скрыт, кнопка «Продолжить» — 32px на
//      десктопе и ≥36px на тач-ширине 390 (`max-lg:min-h-9`);
//   8. прокрутка главной (`home_fit_viewport`): на 1440×900 и 1440×800 при полном
//      списке занятий (пять строк) не прокручиваются ни документ, ни `<main>` —
//      проверяется действием (`scrollTo(0, 500)` → `scrollTop/scrollY` остались 0),
//      горизонтального переполнения нет; на 800 включается `short` и строки занятий
//      с индексом > 1 скрыты; правая колонка панели — область прокрутки с
//      `tabindex="0"`/`role="region"`, которая либо вписывается, либо прокручивается
//      сама; на 390 страница по-прежнему прокручивается до последнего блока.
//
// ПОЧЕМУ так:
//   * всё ищем внутри `main`: в рейле оболочки есть пункт «Дашборд» и кнопка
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
//     в этом же тесте;
//   * «Что подтянуть» ждёт данные из `topics`, а не из `focus`: в фокусе по
//     правилу D29 не больше двух тем (и в него попадают закрытые темы), поэтому
//     ожидаемые строки считаются по тому же правилу, что и в `topWeakSpots`
//     (`utils/today.ts`), — фильтр `closed`/`events = 0`, порядок по `events`
//     (при равенстве — по `per100Words`), срез до трёх, фолбэк на `focus`.
//     Dev-БД принадлежит владельцу: журнал ошибок может быть каким угодно,
//     поэтому тест проверяет ту ветку, которая сейчас возможна, и помечает её
//     аннотацией (`weak-spots-source`) — видно, проверился ли случай «3+ темы»;
//   * «нет прокрутки» проверяется действием (`window.scrollTo(0, 500)` → `scrollY`,
//     `main.scrollTo(0, 500)` → `scrollTop`), а не только сравнением
//     `scrollHeight`/`clientHeight`: у оболочки корень `h-[100svh] overflow-hidden`,
//     поэтому переполненный `<main>` не сдвинул бы окно, а равенство высот само по
//     себе не доказывает отсутствие полосы прокрутки. Заодно снимается dev-оверлей
//     Nuxt DevTools (+24px к `documentElement.scrollHeight` в dev).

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

/* ──────────────────── «Что подтянуть»: форма блока ──────────────────── */

/** Сколько строк в витрине (`WEAK_SPOTS_COUNT` в `utils/today.ts`). */
const WEAK_SPOTS_COUNT = 3;

/** Высота строки: `min-h-9` = 36px (подпись 16 + отступ 4 + полоска/ошибки 16). */
const WEAK_ROW_HEIGHT = 36;

/**
 * Промежуток между строками витрины: `space-y-2.5` = 10px в просторном режиме,
 * `space-y-2` = 8px в компактном `short` (высота окна ≤ 820px, `DESIGN.md` §5).
 * Сама строка в обоих режимах 36px — от режима зависит только шаг.
 */
const WEAK_ROW_GAP = 10;

/** То же в компактном режиме `short`. */
const WEAK_ROW_GAP_SHORT = 8;

/** Допуск на округление геометрии, px: строка с лишней/недостающей линией в него не влезает. */
const GEOMETRY_SLACK = 2;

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
 * Пороги высоты панели приветствия, px (±4px от расчётной высоты).
 *
 * Состав панели после `greeting_remove_section_label` (метки «Сегодня» над `h1`
 * больше нет) — считаем по строкам, как в макете:
 *   - просторный режим (82px) = `py-3.5` 14+14 + `h1` 28 + `mt-1` 4 +
 *     подзаголовок 20 + рамка 2;
 *   - компактный (54px) = `py-2.5` 10+10 + ряд кнопок 32 (в него прячется `h1` 28,
 *     `short:text-lg`) + рамка 2; подзаголовок скрыт (`short:hidden`).
 *
 * Прежние 100/68 из `home_greeting_metrics` включали строку метки (16px) и её
 * отступ (2px) — именно эти 18px и ушли вместе с меткой. Отступ сверху при этом
 * остался прежним (padding панели), его отдельно проверяет первый тест: над `h1`
 * ни текста, ни подписи.
 */
const GREETING_HEIGHT_ROOMY = [78, 86] as const;
const GREETING_HEIGHT_COMPACT = [50, 58] as const;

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

/** Тема в фокусе (`GET /api/progress`) — не больше двух (правило D29). */
interface FocusTopic {
  code: string;
  labelRu: string;
  per100Words: number;
  events: number;
}

/** Тема окна статистики (`GET /api/progress` → `topics`) — источник витрины. */
interface ProgressTopic {
  code: string;
  labelRu: string;
  events: number;
  per100Words: number;
  status: 'problem' | 'improving' | 'closed';
}

/** Ответ `GET /api/progress` в объёме, который нужен экрану. */
interface ProgressOverview {
  focus: FocusTopic[];
  topics: ProgressTopic[];
  totals: { events: number; sessions: number; words: number; lexemes: number };
}

/** Строка витрины «Что подтянуть» — то, что обязано оказаться в DOM. */
interface WeakSpotRow {
  label: string;
  value: string;
  errors: string;
  width: string;
}

/** Откуда взялись строки витрины: `topics` → `focus` → прочерки. */
type WeakSpotSource = 'topics' | 'focus' | 'empty';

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

/* ─────────── «Что подтянуть»: ожидаемые строки из `/api/progress` ─────────── */

// Формулы ниже повторяют `per100Label`, `errorsLabel`, `barWidth` и
// `topWeakSpots` из `apps/frontend/app/utils/today.ts`. Импортировать их из
// фронта нельзя (спека живёт в отдельном воркспейсе и без Nuxt-алиасов `~/`),
// поэтому правило переписано здесь как оракул: ожидание берётся из ответа API,
// а не из разметки, и расхождение ловится по тексту строки.

/** Согласование числа с существительным (общее правило `pluralRu`). */
function pluralRu(count: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.trunc(count));
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** «1 ошибка», «3 ошибки», «12 ошибок» — число ошибок по теме. */
function errorsLabel(count: number): string {
  return `${Math.trunc(count)} ${pluralRu(count, 'ошибка', 'ошибки', 'ошибок')}`;
}

/** «4,1 / 100 слов» (ноль — одним «0», «4,0» — округлением до десятых). */
function per100Label(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  return `${value.toFixed(1).replace('.', ',')} / 100 слов`;
}

/** Ширина полоски: доля от максимума показанных тем, «0%» при нуле. */
function barWidth(value: number, max: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0%';
  const top = Number.isFinite(max) && max > 0 ? max : value;
  return `${Math.round((value / top) * 100)}%`;
}

/** Худшие первыми: больше ошибок, при равенстве — выше частота на 100 слов. */
function byWorstFirst(a: FocusTopic, b: FocusTopic): number {
  return b.events - a.events || b.per100Words - a.per100Words;
}

/**
 * Ожидаемые строки блока «Что подтянуть» вместе с источником данных.
 *
 * Источник — `topics[]` без закрытых тем и тем без ошибок; если после фильтра
 * пусто — фолбэк на `focus[]` (старые ответы/кэши без `topics`); если и там
 * пусто — три прочерка. Строки всегда три: меньше данных — добиваем прочерками,
 * чтобы блок не менял высоту.
 */
function expectedWeakSpots(progress: ProgressOverview): {
  rows: WeakSpotRow[];
  source: WeakSpotSource;
} {
  const fromTopics = (progress.topics ?? [])
    .filter((topic) => topic.status !== 'closed' && topic.events > 0)
    .sort(byWorstFirst)
    .slice(0, WEAK_SPOTS_COUNT);

  const spots = fromTopics.length > 0
    ? fromTopics
    : [...(progress.focus ?? [])].sort(byWorstFirst).slice(0, WEAK_SPOTS_COUNT);

  const source: WeakSpotSource = fromTopics.length > 0
    ? 'topics'
    : spots.length > 0
      ? 'focus'
      : 'empty';

  const max = Math.max(...spots.map((spot) => spot.per100Words), 0);
  const rows: WeakSpotRow[] = spots.map((spot) => ({
    label: spot.labelRu,
    value: per100Label(spot.per100Words),
    errors: errorsLabel(spot.events),
    width: barWidth(spot.per100Words, max),
  }));

  // Прочерк повторяет форму строки: подпись и частота — «—», числа ошибок нет.
  while (rows.length < WEAK_SPOTS_COUNT) {
    rows.push({ label: '—', value: '—', errors: '', width: '0%' });
  }

  return { rows, source };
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
 * Войти и открыть «Дашборд» (`/`).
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

/**
 * Список строк блока «Что подтянуть»: контейнер, стоящий прямо перед подписью
 * «Считается по ошибкам…».
 *
 * Классы не берём (они меняются при редизайне): подпись — постоянная часть
 * блока, строки — её непосредственные предшественники-`div`.
 */
function weakSpotsList(page: Page): Locator {
  return block(page, 'Что подтянуть')
    .getByText('Считается по ошибкам в занятиях и сочинениях.')
    .locator('xpath=preceding-sibling::div[1]');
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

/**
 * Шапка оболочки — та, где живёт вход в палитру команд (`⌘K`).
 *
 * У страниц в контенте есть свои `<header>` вокруг `h1`, поэтому `page.locator('header')`
 * без фильтра неоднозначен (как в `shell-rail.spec.ts`).
 */
function shellHeader(page: Page): Locator {
  return page.locator('header').filter({ has: page.locator('[aria-keyshortcuts="Meta+K"]') });
}

/**
 * Текст, который стоит в панели ДО заголовка (в порядке документа).
 *
 * Задача `greeting_remove_section_label`: метку «Сегодня» над приветствием
 * убрали, панель начинается с `h1`. Проверять это через предыдущий соседний
 * `<p>` нельзя — соседа просто нет; поэтому идём по текстовым узлам панели и
 * останавливаемся на первом узле внутри `h1`: всё собранное до него и есть «то,
 * что стоит над заголовком». Пустая строка — над `h1` ничего нет. Если метку
 * когда-нибудь вернут (или добавят подпись), в сообщении об ошибке будет видно
 * конкретный текст, а не «ожидалось пусто».
 */
async function textBeforeHeading(heading: Locator): Promise<string> {
  return heading.evaluate((el) => {
    const panel = el.closest('section');
    if (!panel) throw new Error('у заголовка нет панели (`section`)');

    const before: string[] = [];
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (el.contains(node)) break;
      before.push(node.textContent ?? '');
    }
    return before.join(' ').replace(/\s+/g, ' ').trim();
  });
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

/**
 * Геометрия витрины «что подтянуть» в заданном режиме окна.
 *
 * Строка — `min-h-9`, то есть ровно 36px в любом режиме: её не сжимают ни
 * данные (прочерк резервирует вторую линию — полоску и число ошибок), ни
 * флекс (строки лежат в блочном контейнере). От режима зависит только шаг:
 * контейнер списка — `space-y-2.5` (10px) в просторном режиме и `space-y-2`
 * (8px) в компактном `short` (высота окна ≤ 820px, `DESIGN.md` §5). Отсюда
 * список из трёх строк — 128px в просторном режиме и 124px в компактном.
 *
 * Размер окна выставляется здесь же, до замера: без явного размера Playwright
 * берёт 1280×720 — высота 720 подпадает под `short`, и замер молча уезжает
 * в компактную геометрию (этим тест и падал: ждал 128, получал 124).
 */
async function expectWeakSpotsGeometry(
  page: Page,
  list: Locator,
  rows: Locator,
  label: string,
  viewport: { width: number; height: number },
  gap: number,
): Promise<void> {
  await page.setViewportSize(viewport);

  const step = WEAK_ROW_HEIGHT + gap;
  const listHeight = WEAK_SPOTS_COUNT * WEAK_ROW_HEIGHT + (WEAK_SPOTS_COUNT - 1) * gap;

  await expectHeightInRange(
    list,
    [listHeight - GEOMETRY_SLACK, listHeight + GEOMETRY_SLACK],
    `${label}: список «что подтянуть» (${WEAK_SPOTS_COUNT} строки по ${WEAK_ROW_HEIGHT}px, шаг ${step})`,
  );

  const boxes: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (let i = 0; i < WEAK_SPOTS_COUNT; i += 1) {
    const box = await rows.nth(i).boundingBox();
    expect(box, `${label}: строка ${i + 1} — геометрия есть`).toBeTruthy();
    boxes.push(box!);
    await expectHeightInRange(
      rows.nth(i),
      [WEAK_ROW_HEIGHT - GEOMETRY_SLACK, WEAK_ROW_HEIGHT + GEOMETRY_SLACK],
      `${label}: строка ${i + 1} (высота ${WEAK_ROW_HEIGHT}px)`,
    );
  }

  for (let i = 1; i < boxes.length; i += 1) {
    const actual = Math.round(boxes[i].y - boxes[i - 1].y);
    expect(
      actual,
      `${label}: шаг между строками ${i} и ${i + 1} — ${step}px`,
    ).toBeGreaterThanOrEqual(step - GEOMETRY_SLACK);
    expect(
      actual,
      `${label}: шаг между строками ${i} и ${i + 1} — ${step}px`,
    ).toBeLessThanOrEqual(step + GEOMETRY_SLACK);
  }
}

/* ──────────────── прокрутка главной: цепочка высот ──────────────── */

/**
 * Сколько занятий обязано быть в «Последних занятиях».
 *
 * `Dashboard.vue` запрашивает `GET /api/sessions?limit=5`, поэтому пять строк —
 * это ровно «полный» список. Именно на нём главная раньше вылезала за экран,
 * так что проверять прокрутку на одном занятии бессмысленно: тест сам доводит
 * список до полного (`createSessions`).
 */
const HOME_SESSION_ROWS = 5;

/** Доступное имя правой колонки панели — она же область прокрутки (`role="region"`). */
const PANEL_REGION_LABEL = 'Слово дня, что подтянуть и активность за неделю';

/**
 * Убрать из раскладки dev-оверлеи стенда: Nuxt DevTools и бейдж ошибок `my-bad`.
 *
 * В dev-стенде Nuxt DevTools раньше всегда держал в `<body>` кастом-элемент
 * `<devframes-onboard>`, содержимое shadow-root которого вылезало за нижнюю
 * границу окна и добавляло ровно +24px к `documentElement.scrollHeight` — даже
 * на нетронутых страницах (в prod узла нет). Теперь DevTools отключён в
 * `nuxt.config.ts` (`devtools.enabled: false`), поэтому оверлея нет и проверки
 * ниже строгие. Хелпер оставлен на случай, если DevTools включат снова (тогда
 * сначала придётся снять оверлей, а не ослаблять проверку допуском в 24px).
 *
 * Второй артефакт — бейдж ошибок `my-bad` (`<nuxt-error-overlay-badge>` с
 * shadow-root): в нём есть `div.mb-sr-only` (`position: absolute`, 1×1), который
 * садится ровно на нижнюю границу окна и даёт +1px к `documentElement.scrollHeight`
 * на любой странице (на 1440: 901 при `innerHeight = 900`; на 390: 845 при 844).
 * Хост — `display: contents`, так что документное `display: none !important` его
 * перекрывает. Подробнее — `docs/testing.md` §«Грабли окружения».
 *
 * Правило-стиль накрывает и уже вставленный узел, и последующие.
 */
async function hideDevOverlay(page: Page) {
  await page.addStyleTag({
    content:
      '[data-vue-devtools], devframes-onboard, #devframes-onboard, .devframes-onboard, .devframes-onboard-panel, ' +
      'nuxt-error-overlay-badge, [data-my-bad] { display: none !important; }',
  });
}

/**
 * Замер прокрутки «по-настоящему», а не по `scrollHeight`.
 *
 * Сравнение `scrollHeight` с `clientHeight` отвечает на вопрос «помещается ли
 * контент», но не «прокручивается ли страница»: у оболочки корень
 * `h-[100svh] overflow-hidden`, поэтому даже переполненный `<main>` не сдвинет
 * `window`. И наоборот: `scrollHeight === clientHeight` сам по себе ничего не
 * говорит о наличии полосы прокрутки. Поэтому каждый контейнер проверяется
 * действием: `scrollTo(0, 500)` → читаем `scrollTop`. Если прокрутки нет,
 * значение остаётся нулевым; если есть — уходит за ноль.
 *
 * Горизонталь проверяется тем же приёмом (`window.scrollTo(500, 0)`). После
 * замеров оба контейнера возвращаются в начало, чтобы геометрия элементов ниже
 * по тесту считалась от исходного кадра.
 */
async function scrollState(page: Page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const main = document.querySelector('main') as HTMLElement | null;

    // 1. Вертикальная прокрутка документа: есть ли у страницы свой скролл.
    window.scrollTo(0, 500);
    const docY = window.scrollY;
    // 2. Горизонтальная прокрутка документа (полоса вбок = переполнение ширины).
    window.scrollTo(500, 0);
    const docX = window.scrollX;
    window.scrollTo(0, 0);

    // 3. Прокрутка `<main>`: у оболочки скроллится именно контент.
    if (main) main.scrollTo(0, 500);
    const mainTop = main?.scrollTop ?? 0;
    if (main) main.scrollTo(0, 0);

    return {
      docY,
      docX,
      mainTop,
      docScrollHeight: doc.scrollHeight,
      docClientHeight: doc.clientHeight,
      docScrollWidth: doc.scrollWidth,
      docClientWidth: doc.clientWidth,
      innerHeight: window.innerHeight,
      mainScrollHeight: main?.scrollHeight ?? 0,
      mainClientHeight: main?.clientHeight ?? 0,
      mainScrollWidth: main?.scrollWidth ?? 0,
      mainClientWidth: main?.clientWidth ?? 0,
    };
  });
}

/**
 * «Главная зафиксирована в экран»: ни документ, ни `<main>` не прокручиваются
 * и вбок ничего не вылезает.
 *
 * Допуск 1px на вертикаль — округление `svh`/дробных высот (настоящее
 * переполнение на этих высотах даёт десятки пикселей, см. 1024×768: 82px
 * внутренней прокрутки). Строгое `===` оставлено для `docScrollHeight`:
 * страница обязана быть ровно по окну (`h-[100svh] overflow-hidden`). Dev-оверлеи
 * стенда (DevTools, бейдж ошибок `my-bad` с его `mb-sr-only` 1×1 на нижней
 * границе окна — он даёт +1px) снимаем `hideDevOverlay`: это артефакты стенда,
 * а не оболочки, и без них проверка остаётся строгой и ловит реальное
 * переполнение документа (DevTools накидывал +24px).
 */
async function expectPageFitsViewport(page: Page, label: string) {
  await hideDevOverlay(page);
  const state = await scrollState(page);

  expect(
    state.docY,
    `${label}: документ не прокручивается (window.scrollTo(0, 500) → scrollY остался 0)`,
  ).toBeLessThanOrEqual(1);
  expect(
    state.mainTop,
    `${label}: <main> не прокручивается (main.scrollTo(0, 500) → scrollTop остался 0)`,
  ).toBeLessThanOrEqual(1);
  expect(
    state.mainScrollHeight,
    `${label}: высота контента <main> по видимой области (${state.mainScrollHeight}/${state.mainClientHeight})`,
  ).toBeLessThanOrEqual(state.mainClientHeight + 2);
  expect(
    state.docScrollHeight,
    `${label}: документ ровно по высоте окна (h-[100svh] overflow-hidden)`,
  ).toBe(state.innerHeight);

  // ── Горизонталь: ни документ, ни контент не шире окна ──
  expect(state.docX, `${label}: горизонтальной прокрутки документа нет`).toBeLessThanOrEqual(1);
  expect(
    state.docScrollWidth,
    `${label}: документ не шире окна (${state.docScrollWidth}/${state.docClientWidth})`,
  ).toBeLessThanOrEqual(state.docClientWidth + 1);
  expect(
    state.mainScrollWidth,
    `${label}: контент не шире <main> (${state.mainScrollWidth}/${state.mainClientWidth})`,
  ).toBeLessThanOrEqual(state.mainClientWidth + 1);

  return state;
}

/**
 * Правая колонка панели — прокручиваемая область (предохранитель цепочки высот).
 *
 * Инвариант не зависит от данных (длина контекста слова, число тем, высота окна):
 * колонка либо вписывается целиком — и тогда `scrollTop` остаётся нулевым, либо
 * не вписывается — и тогда прокручивается именно она, а не документ. Плюс
 * аффорданс для клавиатуры (`DESIGN.md` §5): `tabindex="0"` + `role="region"`
 * с именем, иначе axe ругается `scrollable-region-focusable`.
 */
async function expectPanelColumnScrolls(page: Page, label: string) {
  const region = page.getByRole('region', { name: PANEL_REGION_LABEL });
  await expect(region, `${label}: правая колонка панели — область с именем`).toHaveCount(1);
  await expect(region).toBeVisible();
  await expect(
    region,
    `${label}: область прокрутки достижима с клавиатуры (tabindex="0")`,
  ).toHaveAttribute('tabindex', '0');

  const metrics = await region.evaluate((node) => {
    // `Locator.evaluate` отдаёт `SVGElement | HTMLElement`: колонка — обычный `div`.
    const el = node as HTMLElement;
    el.scrollTo(0, 500);
    const top = el.scrollTop;
    el.scrollTo(0, 0);
    return { top, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
  });

  const overflows = metrics.scrollHeight > metrics.clientHeight + 2;
  const actual = `${metrics.scrollHeight}/${metrics.clientHeight}, scrollTop после scrollTo(0, 500) = ${metrics.top}`;

  if (overflows) {
    // Не влезло: прокрутка живёт внутри колонки — и она работает.
    expect(metrics.top, `${label}: колонка переполнена и прокручивается (${actual})`).toBeGreaterThan(1);
  } else {
    // Влезло целиком: прокрутки нет, и это тоже проверено действием.
    expect(
      metrics.top,
      `${label}: колонка вписалась, прокрутки нет (${actual})`,
    ).toBeLessThanOrEqual(1);
  }
}

/**
 * Создать `count` занятий — чтобы список «Последние занятия» был полон.
 *
 * Заголовки с маркером прогона: чужие занятия владельца не трогаем, а уборка в
 * `finally` удаляет только созданные нами id.
 */
async function createSessions(token: string, count: number, titlePrefix: string): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const res = await createSession(token, { title: `${titlePrefix} ${i + 1}` });
    expect(res.status, 'POST /api/sessions').toBe(201);
    ids.push(res.data.id as number);
  }
  return ids;
}

async function cleanupSessions(token: string, ids: number[]): Promise<void> {
  for (const id of ids) await cleanupSession(token, id);
}

/* ───────────────────────── группы тестов ───────────────────────── */

// UI-часть включается только при `E2E_USE_BROWSER=true` (`e2e/.env`): при `false`
// браузер не поднимается, и фикстура `connectedPage` сознательно бросает
// исключение (см. `e2e/fixtures.ts`). Поэтому группа пропускается целиком через
// `describe.skip` — `test.skip` внутри теста не годится: фикстуры разрешаются
// ещё до проверки условия.
const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

uiDescribe('Главная «Дашборд» (UI)', () => {
  test('приветствие по времени суток, четыре показателя и кнопки дня', async ({
    connectedPage,
  }) => {
    // Заход в dev-режиме компилируется Vite, плюс вход через форму.
    test.setTimeout(120_000);

    const page = connectedPage;

    // Десктопное окно: на `lg+` рейл оболочки постоянный, а не выезжающий по
    // кнопке — именно в нём проверяем название раздела «Дашборд». Размер берём
    // тот же, что в тесте геометрии приветствия.
    await page.setViewportSize(GREETING_VIEWPORT.roomy);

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

    // ── Приветствие: заголовок по времени суток и логин ──
    const h1 = main.getByRole('heading', { level: 1 });
    await expect(h1, 'h1 — приветствие с логином вошедшего').toHaveText(
      /^(Доброе утро|Добрый день|Добрый вечер), .+$/,
      { timeout: 20_000 },
    );

    // Имя в приветствии — логин владельца (первая буква заглавная).
    await expect(h1).toContainText(`, ${expectedName()}`);

    // ── Панель начинается с `h1` (`greeting_remove_section_label`): метку
    //    раздела над заголовком убрали — раздел и так называют шапка
    //    оболочки и рейл, а дубль стоил строки в панели. Метка называлась
    //    «Сегодня», теперь раздел — «Дашборд» (`rename_today_dashboard`),
    //    поэтому проверяем текущее название: вернувшийся дубль упадёт здесь. ──
    const panel = greetingPanel(page);
    await expect(panel, 'приветствие — панель вокруг `h1`').toBeVisible();
    await expect(
      panel.getByText('Дашборд', { exact: true }),
      'в панели приветствия нет метки/текста «Дашборд»',
    ).toHaveCount(0);
    expect(
      await textBeforeHeading(h1),
      'над `h1` в панели ничего нет: заголовок — первый элемент панели',
    ).toBe('');

    // Раздел при этом не потерян: «Дашборд» показывают шапка оболочки и пункт
    // рейла (проверяем снаружи `main`, чтобы не спутать с контентом страницы).
    await expect(
      shellHeader(page).locator('p').first(),
      'название раздела «Дашборд» в шапке оболочки',
    ).toHaveText('Дашборд');
    await expect(
      page
        .getByRole('navigation', { name: 'Разделы приложения' })
        .getByRole('link', { name: 'Дашборд', exact: true }),
      'пункт «Дашборд» в рейле на месте',
    ).toBeVisible();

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

    // Заголовок вкладки — «Дашборд · <бренд>» (бренд настраивается, поэтому
    // проверяем форму, а не конкретное название). Старое название раздела
    // «Сегодня» в title вернуться не должно — его ловит якорь `^`.
    await expect(page).toHaveTitle(/^Дашборд · .+$/, { timeout: 20_000 });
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
      // `h1` раздела скрыт визуально (`sr-only`, `section_remove_visible_title.md`):
      // проверяем наличие и текст, а не `toBeVisible()`.
      await expect(page.getByRole('heading', { level: 1, name: 'Занятия' })).toHaveText(
        'Занятия',
        { timeout: 25_000 },
      );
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

  // Задача `weak_spots_top3`: «Что подтянуть» — витрина частот, а не фокус.
  //
  // Было: блок брал `focus[]`, где по правилу D29 не больше двух тем, поэтому на
  // экране стояли две строки и прочерк. Стало: до трёх тем из `topics[]` — без
  // закрытых и без `events = 0`, порядок по числу ошибок (при равенстве — по
  // частоте), в строке тема + «N, N / 100 слов» + «N ошибок» + полоска от
  // максимума, недостающие строки добиваются прочерками.
  //
  // ПОЧЕМУ ожидание считается по API, а не зашито: журнал ошибок — данные
  // владельца в dev-БД, их не пересоздать (события append-only, разбор сочинения
  // требует модели). Поэтому тест берёт снимок `/api/progress`, выводит из него
  // ожидаемые строки по тем же правилам, что `topWeakSpots` в `utils/today.ts`,
  // и сверяет DOM с ним — без хардкода чисел и без выдуманных процентов.
  test('что подтянуть: до трёх частых тем из /api/progress — число ошибок, полоски и постоянная высота', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    const token = await getAdminToken();

    const progress = await getProgress(token);
    const { rows: expected, source } = expectedWeakSpots(progress);
    const realRows = expected.filter((row) => row.label !== '—').length;

    // Ветку данных помечаем в отчёте: видно, проверился ли случай «3+ темы»
    // (три непустые строки) или журнал беднее и третью строку занимает прочерк.
    test.info().annotations.push({
      type: 'weak-spots-source',
      description: `${source}: тем в витрине ${realRows} из ${WEAK_SPOTS_COUNT}`,
    });

    await openToday(page);

    const weakBlock = block(page, 'Что подтянуть');
    await expect(weakBlock, 'блок не исчезает даже без тем').toBeVisible({ timeout: 25_000 });

    // Подпись под строками — постоянная часть блока, не зависит от данных.
    await expect(
      weakBlock.getByText('Считается по ошибкам в занятиях и сочинениях.'),
    ).toBeVisible();

    const list = weakSpotsList(page);
    const rows = list.locator('xpath=./div');

    // Всегда ровно три строки: меньше тем — добиваются прочерками, и блок не
    // «прыгает» по высоте между состояниями (макет `/preview`).
    await expect(rows, `в блоке всегда ${WEAK_SPOTS_COUNT} строки`).toHaveCount(
      WEAK_SPOTS_COUNT,
      { timeout: 25_000 },
    );

    for (let i = 0; i < WEAK_SPOTS_COUNT; i += 1) {
      const row = rows.nth(i);
      const want = expected[i];
      const where = `строка ${i + 1}`;

      // Подпись темы (`labelRu` из `topics`/`focus` либо прочерк).
      await expect(row.locator('span').nth(0), `${where}: тема`).toHaveText(want.label);

      // Частота — «4,1 / 100 слов», а не проценты: знаменателя доли в данных нет.
      await expect(row.locator('span').nth(1), `${where}: частота на 100 слов`).toHaveText(
        want.value,
      );

      // Число ошибок по теме — основа частоты, с согласованием 1/2/5.
      const errorsSpan = row.locator('span').nth(2);
      if (want.errors) {
        await expect(errorsSpan, `${where}: число ошибок`).toHaveText(want.errors);
        await expect(
          errorsSpan,
          `${where}: «N ошибка/ошибки/ошибок» — согласование с числом`,
        ).toHaveText(/^\d+ (?:ошибка|ошибки|ошибок)$/);
      } else {
        // У прочерка числа ошибок нет, но вторая линия на месте — высота та же.
        await expect(errorsSpan, `${where}: у прочерка нет числа ошибок`).toHaveText(/^\s*$/);
      }

      // Полоска нормирована к максимуму из показанных тем (у прочерка — «0%»).
      const style = (await row.locator('div[style*="width"]').first().getAttribute('style')) ?? '';
      const width = /width:\s*([\d.]+)%/.exec(style)?.[1];
      expect(`${width}%`, `${where}: ширина полоски от максимума`).toBe(want.width);

      if (realRows === WEAK_SPOTS_COUNT) {
        // 3+ темы в журнале: все три строки заняты темами, прочерков нет.
        await expect(row.getByText('—', { exact: true }), `${where}: тема, а не прочерк`).toHaveCount(
          0,
        );
      }
    }

    if (source === 'topics') {
      // Закрытые темы — не «что подтянуть»: их подписи в витрину не попадают.
      // Сравниваем только те, что не совпадают с подписями показанных тем.
      const closedOnly = progress.topics
        .filter((topic) => topic.status === 'closed')
        .map((topic) => topic.labelRu)
        .filter((label) => !expected.some((row) => row.label === label));

      for (const label of closedOnly) {
        await expect(
          list.getByText(label, { exact: true }),
          `закрытая тема «${label}» не показывается`,
        ).toHaveCount(0);
      }
    }

    // ── Высота: три строки по 36px — и с темами, и с прочерками ──
    // Скелетон загрузки нарисован той же формы (`min-h-9` + те же две линии),
    // поэтому блок не меняет высоту между загрузкой и данными; здесь проверяем
    // итоговую геометрию в обоих режимах окна: просторном (`space-y-2.5`, шаг 46 →
    // 36 × 3 + 10 × 2 = 128px) и компактном `short` (`space-y-2`, шаг 44 → 124px).
    // Строка на 36px — в обоих случаях: компактный режим уплотняет шаг, но не
    // сжимает сами строки.
    await expectWeakSpotsGeometry(
      page,
      list,
      rows,
      'просторный режим 1440×900',
      GREETING_VIEWPORT.roomy,
      WEAK_ROW_GAP,
    );

    await expectWeakSpotsGeometry(
      page,
      list,
      rows,
      'компактный режим 1440×800',
      GREETING_VIEWPORT.compact,
      WEAK_ROW_GAP_SHORT,
    );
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
  // из-за `size="lg"` у кнопок и отсутствия `short:`-классов. Задача
  // `greeting_remove_section_label` убрала строку метки «Сегодня» — панель стала
  // на неё ниже (82px / 54px), но отступ сверху остался padding'ом панели.
  //
  // Проверяем ровно то, что правилось в `today/Greeting.vue`:
  //   * высоту панели в двух режимах (`short:` — `@media (max-height: 820px)`) —
  //     своё число на режим, чтобы вернувшаяся метка (или новый ряд/кнопка
  //     `lg`) вылезла за порог;
  //   * что компактный режим действительно включился (подзаголовок `short:hidden`);
  //   * высоту кнопки «Продолжить»: 32px дефолтного размера на десктопе и не
  //     меньше 36px тач-зоны на телефоне (`max-lg:min-h-9`).
  //
  // Замер — `boundingBox()`, как в `shell-rail.spec.ts`: это геометрия, а не
  // цвет/шрифт, снимок `design-visual` здесь ничего не добавит. Пороги не «в
  // пиксель»: ±4px — запас на округление, но 36px у кнопки или лишние 18px
  // метки у панели в них уже не влезают.
  test('панель приветствия держит расчётную высоту на 1440×900 и в компактном режиме на 1440×800', async ({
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

  // Задача `home_fit_viewport`: главная раньше открывалась со скроллом — контент
  // (полный список из пяти занятий) выше видимой области,
  // поэтому `<main>` получал полосу прокрутки вместо макетной компоновки «всё в
  // экране». Теперь у дашборда появилась цепочка высот (`lg:h-full`/`min-h-0`/
  // `flex-1`), компактный режим `short` (≤ 820px: `gap-2`, `py-2`, строки занятий
  // с индексом > 1 скрыты) и прокручиваемая правая колонка панели.
  //
  // ПОЧЕМУ проверка действием, а не только числами: у оболочки корень
  // `h-[100svh] overflow-hidden`, поэтому переполненный `<main>` не сдвинет
  // `window` — и наоборот, равенство `scrollHeight === clientHeight` само по себе
  // не доказывает отсутствие полосы. Поэтому каждый контейнер прокручивается
  // программно (`scrollTo(0, 500)`) и проверяется, что он остался на месте.
  // Отдельно снимаем dev-оверлей Nuxt DevTools: он добавляет ровно +24px к
  // `documentElement.scrollHeight` в dev и упал бы на строгом сравнении.
  test('главная зафиксирована в экран: на 1440×900 и 1440×800 не прокручиваются ни документ, ни main', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);

    const page = connectedPage;
    const token = await getAdminToken();
    let sessionIds: number[] = [];

    try {
      // Доводим список до полного (`limit=5`): именно случай «пять занятий + все
      // блоки панели» вылезал за экран. В dev-БД занятий может быть меньше.
      sessionIds = await createSessions(token, HOME_SESSION_ROWS, `${MARK} занятие прокрутки`);

      await page.setViewportSize(GREETING_VIEWPORT.roomy);
      await openToday(page);

      const main = page.getByRole('main');
      const sessionsBlock = block(page, 'Последние занятия');
      const rows = sessionsBlock.locator('li');

      await expect(
        main.getByRole('heading', { name: 'Последние занятия' }),
        'блок занятий отрисован',
      ).toBeVisible({ timeout: 25_000 });
      await expect(rows, 'список занятий полон: пять строк из `limit=5`').toHaveCount(
        HOME_SESSION_ROWS,
        { timeout: 25_000 },
      );

      // ── 1440×900 (900 > 820 → `short` не работает) ──
      await expectPageFitsViewport(page, '1440×900');
      await expect(
        rows.nth(HOME_SESSION_ROWS - 1),
        'на просторной высоте видны все пять занятий — `limit=5` не урезан',
      ).toBeVisible();
      await expectPanelColumnScrolls(page, '1440×900');

      // ── 1440×800 (800 ≤ 820 → включается компактный режим `short`) ──
      await page.setViewportSize(GREETING_VIEWPORT.compact);

      // Признак режима: подзаголовок приветствия скрыт стилями (`short:hidden`),
      // то есть пересчёт медиазапроса уже произошёл, и можно мерить.
      const subtitle = main
        .getByRole('heading', { level: 1 })
        .locator('xpath=following-sibling::p[1]');
      await expect(subtitle, 'на 800 компактный режим включился (`short`, ≤ 820px)').toBeHidden();

      // Строки занятий с индексом > 1 в компактном режиме скрыты, как в макете
      // `/preview`: данные не урезаны (`limit=5`), скрыты только лишние ряды.
      await expect(rows.nth(0), 'в компактном режиме видны первые два занятия').toBeVisible();
      await expect(rows.nth(1)).toBeVisible();
      for (let i = 2; i < HOME_SESSION_ROWS; i += 1) {
        await expect(
          rows.nth(i),
          `на 800 строка занятия ${i + 1} скрыта (index > 1 ? 'short:hidden' : '')`,
        ).toBeHidden();
      }

      await expectPageFitsViewport(page, '1440×800');
      await expectPanelColumnScrolls(page, '1440×800');
    } finally {
      await cleanupSessions(token, sessionIds);
    }
  });

  // Та же задача, вторая половина критериев: на телефоне (390) главная обязана
  // прокручиваться как раньше — цепочка высот включается только на `lg+`
  // (`h-full`/`min-h-0` ниже `lg` сжали бы панель вместо прокрутки).
  test('на 390 главная прокручивается, горизонтального скролла нет, низ страницы достижим', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;

    await page.setViewportSize(GREETING_VIEWPORT.mobile);
    await openToday(page);

    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', { name: 'Последние занятия' }),
      'блок занятий отрисован',
    ).toBeVisible({ timeout: 25_000 });

    await hideDevOverlay(page);
    const state = await scrollState(page);

    // Контент на телефоне заведомо выше окна: карточки стекаются в колонку.
    expect(
      state.mainScrollHeight,
      `на 390 контенту есть куда прокручиваться (${state.mainScrollHeight}/${state.mainClientHeight})`,
    ).toBeGreaterThan(state.mainClientHeight + 40);

    // Прокрутка есть — и она реальная: после `scrollTo(0, 500)` контейнер сдвинулся.
    // Скроллит `<main>` оболочки (у документа `overflow-hidden`), поэтому
    // допускаем любой из двух вариантов — «страница прокручивается» в критериях
    // означает именно это, а не конкретный контейнер.
    expect(
      Math.max(state.mainTop, state.docY),
      'на 390 прокрутка есть: `main`/документ сдвинулся после scrollTo(0, 500)',
    ).toBeGreaterThan(1);

    // Горизонтального скролла нет ни у документа, ни у контента.
    expect(state.docX, 'на 390 горизонтальной прокрутки документа нет').toBeLessThanOrEqual(1);
    expect(
      state.docScrollWidth,
      `на 390 документ не шире окна (${state.docScrollWidth}/${state.docClientWidth})`,
    ).toBeLessThanOrEqual(state.docClientWidth + 1);
    expect(
      state.mainScrollWidth,
      `на 390 контент не шире <main> (${state.mainScrollWidth}/${state.mainClientWidth})`,
    ).toBeLessThanOrEqual(state.mainClientWidth + 1);

    // Низ страницы достижим: прокрутили до конца — последний блок в видимой области.
    await main.evaluate((node) => (node as HTMLElement).scrollTo(0, (node as HTMLElement).scrollHeight));
    await expect(
      main.getByRole('heading', { name: 'Активность за неделю' }),
      'прокрутка доводит до последнего блока главной',
    ).toBeInViewport({ timeout: 10_000 });
  });
});
