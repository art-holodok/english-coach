import { test, expect } from '../fixtures';
import type { Locator, Page } from '@playwright/test';
import axios from 'axios';

// Оболочка приложения: рейл 240px (свёрнутый — 64px) слева и шапка-панель сверху,
// прокручивается только контент.
//
// Стиль — браузерный (DOM + `getBoundingClientRect`): проверяется раскладка в
// числах (рейл ровно 240px, отступы контейнера, скролл только в `<main>`),
// содержимое шапки, вход в палитру команд и поведение мобильного drawer'а.
// Один запрос axios нужен, чтобы увидеть SSR-разметку: строка даты считается на
// сервере (`useState('shell:today-label')`), а не дорисовывается после гидрации.
//
// Что покрыто:
//   1. `lg+` (1440): рейл по умолчанию 240px на всю высоту контейнера, документ не
//      прокручивается (`scrollHeight === innerHeight` после снятия dev-оверлеев
//      стенда хелпером `hideDevOverlay`), прокручивается только `main`;
//      состояний два (`expanded` / `icons`), третьего «спрятать» нет;
//   2. свёрнутый рейл: шеврон и `Ctrl+B` переключают 240 ↔ 64, подписи уходят в
//      `sr-only` и приходят в тултипе, состояние живёт в cookie `shell_rail` и
//      рендерится на сервере (в SSR-разметке уже `lg:w-16`), контент добирает ширину;
//   4. шапка — панель (`surface-panel`): название раздела из маршрута («Дашборд»)
//      размером 16px/20px (`text-base`/`leading-5`) в одну строку без обрезки —
//      на 1440 и на 390, и дата дня по-русски (12px, на `<sm` скрыта; та же
//      строка в SSR-разметке), `h1` в шапке нет, `ThemeToggle` остаётся 36×36,
//      высота шапки одна на всех разделах;
//   3. поле поиска в шапке (208×32, `aria-keyshortcuts="Meta+K"`) открывает
//      палитру команд, `Escape` и Ctrl+K её закрывают, Ctrl+K открывает снова;
//   5. профиль внизу рейла: меню «Меню профиля: …» с пунктами «Прогресс» и «Выйти»;
//   6. `<lg` (390): рейл скрыт, «бургер» 36×36 открывает drawer (240px, отступ 14),
//      `Escape` закрывает и возвращает фокус на «бургер», клик по затемнению тоже
//      закрывает; документ не прокручивается, горизонтального скролла нет;
//   7. активный раздел на вложенном маршруте (`/reading` → `aria-current="page"`
//      на «Чтение», шапка показывает «Чтение»); на `/progress` в рейле ничего не
//      подсвечено — «Прогресс» живёт в меню профиля (D29);
//   8. «Активность за неделю» — только на главной: виджет рендерит страница, а не
//      лейаут, поэтому в рейле и в остальных разделах его нет;
//   9. график «Активность за неделю» тянется на свободную высоту правой колонки
//      панели (`week_activity_panel_scale`): на 1440×900 он ≥96px и строго выше
//      96px, низ графика совпадает с низом панели ±2px, 7 подписей дней видны
//      и не обрезаны, `aria-label` сводки на месте; на 1440×800, 1024×768, 768 и
//      390 высота не опускается ниже пола 96px, а при росте окна (1440×1000)
//      график становится выше — то есть высота гибкая, а не фиксированная.
//
// ПОЧЕМУ так:
//   * числа раскладки снимаем `getBoundingClientRect` в браузере: это ровно то,
//     что видит пользователь. У рейла на `lg+` теперь есть переход ширины
//     (`transition-[transform,width]`, 200мс), поэтому ширину после клика по
//     шеврону ждём через `expect.poll`, а не мерим в первом кадре;
//   * шапку ищем фильтром по `aria-keyshortcuts="Meta+K"`: у страниц в контенте
//     есть свои `<header>` (в них `h1`), и `page.locator('header')` без фильтра
//     поймал бы их вместо шапки оболочки;
//   * «бургера» ищем по `[aria-controls="app-rail"]`, а не по роли: на `lg+` он
//     `display: none` и в дерево доступности не попадает, а CSS-локатор позволяет
//     честно сказать «скрыт» (`toBeHidden`) и найти его же на телефоне;
//   * у затемнения drawer'а нет роли (декоративный слой), поэтому перед кликом
//     проверяем `document.elementFromPoint`: в точке клика сверху должен быть
//     именно слой с `backdrop-blur`, а `mouse.click` отдаёт клик верхнему элементу;
//   * дату сравниваем с той же строкой `Intl.DateTimeFormat('ru-RU', …)`, которую
//     строит лейаут: сервер и тест — один хост и один TZ. Ту же строку ищем в
//     SSR-разметке — это и есть доказательство «считается на сервере» (иначе
//     сервер и клиент разошлись бы на гидрации);
//   * `Escape` — `window`-shortcut (`defineShortcuts`): после закрытия фокус обязан
//     вернуться на «бургер», иначе следующая Tab начнётся с начала страницы;
//   * палитру ищем по доступному имени (`getByRole('dialog', { name: … })`), а не
//     по роли без имени: онбординг Nuxt DevTools (если его включат обратно) висит в
//     DOM панелью `role="dialog"` (та же грабля, что в `dictionary.spec.ts`);
//   * DevTools в `nuxt.config.ts` отключён (`devtools.enabled: false`): раньше его
//     `<devframes-onboard>` накидывал ровно +24px к `documentElement.scrollHeight`
//     даже на нетронутых `/` и `/login`, и страница, ровно вписанная в экран,
//     получала полосу прокрутки. Второй такой артефакт — бейдж ошибок `my-bad`
//     (`<nuxt-error-overlay-badge>` с `div.mb-sr-only` 1×1 на нижней границе окна):
//     он даёт ровно +1px. Оба снимаются хелпером `hideDevOverlay`; без них сравнение
//     строгое (`===`, без допуска в 1px/24px), и реальное переполнение документа
//     по-прежнему ловится;
//   * axios идёт с `proxy: false`: в шелле агента заданы http(s)_proxy, и запрос
//     к localhost через них получает 503 от гейтвея; cookie контекста (включая
//     httpOnly `auth_token`) передаём заголовком;
//   * у каждого теста свой браузерный контекст (фикстура `connectedPage`), поэтому
//     cookie и состояние drawer'а не протекают между кейсами;
//   * высоту графика и низ панели снимаем одним `evaluate` по живой разметке
//     (`getBoundingClientRect` + `getComputedStyle`): важно не «сколько пикселей
//     в CSS», а сколько их реально получилось после флекса. Панель — не `<section>`
//     виджета, а её родитель (`px-4 py-3`): низ графика обязан совпасть с низом
//     панели за вычетом нижнего внутреннего отступа, поэтому `padding-bottom`
//     берём из вычисленного стиля, а не из класса;

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Десктоп (lg+ активен) и телефон из критериев (390). */
const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

/**
 * Разделы оболочки с названием в шапке — по одному на каждую подпись из
 * `APP_SECTIONS`/личных ссылок: «Дашборд», «Чтение», «Занятия», «Карточки»,
 * «Упражнения», «Словарь», «План» и «Прогресс» (последний — из меню профиля, D29).
 * «План» включён на этапе 8.1 (`tasks/todo/08.1_planner_activity.md`): раньше он
 * стоял `soon`-заглушкой и в шапку не вёл.
 *
 * Название в шапке — самое длинное из подписей (`truncate` в `min-w-0`-колонке),
 * поэтому проверки «одна строка и не обрезано» гоняем по всем: «Упражнения»
 * (10 знаков) — самая длинная подпись, на 390 она и есть крайний случай.
 *
 * `/essays` («Сочинения») в списке нет — так было и до «Упражнений»; раздел
 * живёт в том же лейауте, но его шапку эти кейсы не покрывают.
 */
const SHELL_PATHS = [
  '/',
  '/reading',
  '/chat',
  '/cards',
  '/exercises',
  '/dictionary',
  '/plan',
  '/progress',
] as const;

/** Ширина рейла по макету: `w-60` = 240px, на `lg+` постоянная. */
const RAIL_WIDTH = 240;
/** Свёрнутый рейл — `lg:w-16`: только значки (подписи остаются в `sr-only`). */
const RAIL_WIDTH_ICONS = 64;

/** Отступ контейнера от края окна: `lg:p-5` = 20px, `<sm`/мобильный drawer — `3.5` = 14px. */
const EDGE_DESKTOP = 20;
const EDGE_MOBILE = 14;

/** Зазор рейл ↔ контент на `lg+`: `lg:gap-4` = 16px. */
const GAP_DESKTOP = 16;

/* ───────────────────────── помощники ───────────────────────── */

/** Ждём гидрации Vue: до неё клики уходят мимо обработчиков (dev-рендер медленный). */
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
 * Войти и открыть раздел внутри оболочки (по умолчанию `/`).
 *
 * Вход администратора приземляет на `/admin` — там свой лейаут, без рейла
 * разделов. Оболочка живёт в `layouts/app.vue` и включается middleware `shell`.
 */
async function openApp(
  page: Page,
  viewport: { width: number; height: number } = DESKTOP,
  path = '/',
) {
  await page.setViewportSize(viewport);
  await loginInBrowser(page);
  await page.goto(`${BASE_URL}${path}`);
  await waitForHydration(page);
  // Шапка оболочки — общий признак того, что лейаут отрисован (на `<lg` рейл
  // скрыт, поэтому по нему ждать нельзя).
  await expect(shellHeader(page).first(), 'шапка оболочки').toBeVisible({ timeout: 20_000 });
}

/** Рейл оболочки — единственный `aside` с id; его ширину и видимость и проверяем. */
function railOf(page: Page): Locator {
  return page.locator('#app-rail');
}

/** Пункты разделов в рейле (доступное имя сохраняют остальные спеки — не менять). */
function railNav(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Разделы приложения' });
}

/**
 * Шапка оболочки (лейаут), а не шапка раздела в контенте.
 *
 * В контенте страниц есть свои `<header>` вокруг `h1` (`page-titles.spec.ts`
 * держит этот инвариант), поэтому шапку оболочки опознаём по входу в палитру:
 * поле/иконка поиска несут `aria-keyshortcuts="Meta+K"`.
 */
function shellHeader(page: Page): Locator {
  return page.locator('header').filter({ has: page.locator('[aria-keyshortcuts="Meta+K"]') });
}

/**
 * Профиль внизу рейла — кнопка с меню (прогресс, витрина, админка, «Выйти»).
 * Доступное имя собирается из содержимого и начинается с «Меню профиля:».
 */
function profileTrigger(page: Page): Locator {
  return railOf(page).getByRole('button', { name: /^Меню профиля:/ });
}

/**
 * Кнопка-«бургер» мобильного drawer'а.
 *
 * На `lg+` она спрятана (`lg:hidden`) и в дерево доступности не попадает,
 * поэтому локатор — по `aria-controls`, а не по роли: так её видно и на
 * телефоне (клик), и на десктопе (`toBeHidden`).
 */
function railButton(page: Page): Locator {
  return page.locator('[aria-controls="app-rail"]');
}

/**
 * Палитра команд — диалог по доступному имени (заголовок `UModal` «Команды
 * приложения»), а не по одной роли.
 *
 * `getByRole('dialog')` без имени в dev-режиме ловит ещё и панель онбординга
 * Nuxt DevTools (`.devframes-onboard-panel` с `role="dialog"`): она висит в DOM
 * всегда и прячется не через `display: none`, а через `display: block`
 * + `opacity: 0`, поэтому для Playwright она «видима».
 */
function paletteDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: 'Команды приложения' });
}

/** Дата дня так, как её строит лейаут: «Суббота, 5 декабря» (Intl ru-RU + заглавная). */
function expectedTodayLabel(): string {
  const formatted = new Intl.DateTimeFormat('ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date());
  const text = formatted.replace(/\.$/, '').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Убрать из раскладки dev-оверлеи стенда: Nuxt DevTools и бейдж ошибок `my-bad`.
 *
 * 1. Nuxt DevTools. Раньше он в dev всегда вставлял в `<body>` хост-кастом-элемент
 * `<devframes-onboard>` (онбординг панели, разметка лежит в его shadow-root).
 * В потоке он нулевой (`display: inline`, высота 0), но содержимое shadow-root
 * вылезало за нижнюю границу окна и добавляло к `documentElement.scrollHeight`
 * ровно +24px — в том числе на неизменённых `/` и `/login`, то есть к оболочке
 * отношения не имело. Теперь DevTools отключён в `nuxt.config.ts`
 * (`devtools.enabled: false`), поэтому узла нет и проверки строгие; хелпер
 * оставлен на случай возврата DevTools.
 *
 * 2. Бейдж ошибок `my-bad` (dev-Vite-плагин Nuxt монтирует его в `<body>` как
 * `<nuxt-error-overlay-badge>` с shadow-root). Внутри лежит `div.mb-sr-only` —
 * «визуально скрытая» подпись бренда (`position: absolute; width/height: 1px`).
 * Абсолютный бокс садится ровно на нижнюю границу окна (`y = innerHeight`,
 * `bottom = innerHeight + 1`), и `documentElement.scrollHeight` становится
 * `innerHeight + 1` — проверка «документ ровно по окну» падает на пустом месте,
 * хотя в `<body>` ничего не переполнено. Артефакт стенда, а не оболочки:
 * на 1440 он давал 901 при `innerHeight = 900`, на 390 — 845 при 844 (проверено
 * 2026-12-12 и с прежним `text-sm` в названии шапки, и с `text-base leading-5`:
 * результат один и тот же, высота шапки в обоих случаях 54px). Хост —
 * `display: contents`, поэтому документное `display: none !important` его
 * перекрывает (`:host` в shadow-root — обычная декларация, `!important` сильнее).
 * Прячем именно хост: внутренности shadow-root документным CSS недоступны, но и
 * не нужны — выключенный хост забирает из раскладки всю плашку.
 *
 * Поэтому перед замером «документ не прокручивается» убираем оверлеи из
 * раскладки (`display: none`), а не ослабляем проверку допуском в 1/24px:
 * после этого сравниваем строго `scrollHeight === innerHeight`, и настоящий
 * скролл документа проверка по-прежнему ловит (любой лишний блок в `<body>`,
 * в том числе реальные «лишние» 1px оболочки, сразу поднимает `scrollHeight`).
 *
 * Правило добавляем стилем, а не удалением узла: и DevTools, и бейдж дописывают
 * свои узлы повторно (бейдж — на каждой навигации), а CSS-правило накрывает и
 * уже вставленный узел, и последующие.
 */
async function hideDevOverlay(page: Page) {
  await page.addStyleTag({
    content:
      '[data-vue-devtools], devframes-onboard, #devframes-onboard, .devframes-onboard, .devframes-onboard-panel, ' +
      'nuxt-error-overlay-badge, [data-my-bad] { display: none !important; }',
  });
}

/** Метрики прокрутки документа и `<main>` в текущем кадре (без округлений). */
async function scrollMetrics(page: Page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const main = document.querySelector('main');
    return {
      docScrollHeight: doc.scrollHeight,
      docClientHeight: doc.clientHeight,
      docScrollWidth: doc.scrollWidth,
      docClientWidth: doc.clientWidth,
      innerHeight: window.innerHeight,
      mainScrollHeight: main?.scrollHeight ?? 0,
      mainClientHeight: main?.clientHeight ?? 0,
    };
  });
}

/**
 * Замер названия раздела в шапке: размеры шрифта, обрезка и число строк текста.
 *
 * Почему так, а не «по классам»:
 *   * `truncate` — это `overflow: hidden` + `white-space: nowrap` + многоточие.
 *     Обрезанный текст остаётся в разметке, поэтому «поместилось» проверяем
 *     сравнением `scrollWidth`/`clientWidth`: у влезшего текста они равны,
 *     у обрезанного `scrollWidth` больше (браузер лишь рисует «…»);
 *   * число строк берём боксами текста (`Range.getClientRects()`), а не боксом
 *     элемента: у блочного `<p>` `getClientRects()` всегда вернёт один бокс,
 *     сколько бы строк внутри ни было. Боксы одной строки (текст и пробелы —
 *     разные узлы) склеиваем по округлённому `top`, поэтому `lines` — это
 *     именно число визуальных строк;
 *   * `getComputedStyle` — потому что интересует вычисленный пиксель, а не имя
 *     класса: `text-base` обязан дать ровно 16px, а `leading-5` — 20px
 *     (иначе `text-base` по умолчанию дал бы строку 24px и шапку 58px).
 */
async function sectionTitleMetrics(page: Page) {
  return shellHeader(page)
    .locator('p')
    .first()
    .evaluate((el) => {
      const computed = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      const lineRects = Array.from(range.getClientRects()).filter(
        (line) => line.width > 0 && line.height > 0,
      );

      return {
        text: (el.textContent ?? '').trim(),
        fontSize: Number.parseFloat(computed.fontSize),
        lineHeight: Number.parseFloat(computed.lineHeight),
        fontWeight: Number.parseInt(computed.fontWeight, 10),
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        lines: new Set(lineRects.map((line) => Math.round(line.top))).size,
        rect: {
          x: rect.x,
          y: rect.y,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
      };
    });
}

/**
 * Общие инварианты названия раздела в шапке (на любой ширине).
 *
 * Крупнее — не значит «обрублено»: 16px обязаны уместиться в одну строку без
 * многоточия и не вылезти за шапку. Проверяется геометрией, а не классом
 * `truncate`, потому что `truncate` как раз и прячет переполнение.
 */
function expectTitleFitsHeader(
  title: Awaited<ReturnType<typeof sectionTitleMetrics>>,
  headerBox: { x: number; y: number; width: number; height: number },
  label: string,
) {
  expect(title.lines, `${label}: название раздела — одна строка`).toBe(1);
  expect(
    title.scrollWidth,
    `${label}: название не обрезано многоточием (${title.scrollWidth}/${title.clientWidth}px)`,
  ).toBeLessThanOrEqual(title.clientWidth + 1);
  expect(
    title.rect.right,
    `${label}: название не выходит за правый край шапки`,
  ).toBeLessThanOrEqual(headerBox.x + headerBox.width + 1);
  expect(
    title.rect.bottom,
    `${label}: название не выходит за низ шапки`,
  ).toBeLessThanOrEqual(headerBox.y + headerBox.height + 1);
  expect(
    title.rect.x,
    `${label}: название начинается внутри шапки`,
  ).toBeGreaterThanOrEqual(headerBox.x - 1);
}

/** Прямоугольник элемента в пикселях браузера (`getBoundingClientRect`). */
async function rectOf(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement | null;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      bottom: rect.bottom,
      right: rect.right,
    };
  }, selector);
}

/**
 * SSR-разметка `/` глазами сервера — с cookie браузерного контекста.
 *
 * Запрос идёт мимо прокси (`proxy: false`), иначе из шелла агента он уйдёт в
 * http(s)_proxy и вернёт 503 вместо страницы.
 */
async function fetchServerHtml(page: Page): Promise<string> {
  const cookies = await page.context().cookies();
  const cookieHeader = cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');

  const res = await axios.get<string>(`${BASE_URL}/`, {
    proxy: false,
    headers: { cookie: cookieHeader },
    responseType: 'text',
    validateStatus: () => true,
  });

  expect(res.status, `SSR-запрос / вернул: ${String(res.data).slice(0, 300)}`).toBe(200);
  return String(res.data);
}

// UI-часть включается только при `E2E_USE_BROWSER=true` (`e2e/.env`): при `false`
// браузер не поднимается, и фикстура `connectedPage` сознательно бросает
// исключение (см. `e2e/fixtures.ts`). Поэтому группа пропускается целиком через
// `describe.skip` — `test.skip` внутри теста не годится: фикстуры разрешаются
// ещё до проверки условия.
const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/* ══════════════════ раскладка оболочки на lg+ ══════════════════ */

uiDescribe('Оболочка: рейл 240/64 и шапка-панель (UI, lg+)', () => {
  test('рейл по умолчанию 240px на всю высоту, документ не скроллится — скроллится только main', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openApp(page, DESKTOP, '/');

    // ── Рейл: виден всегда, ровно 240px, на всю высоту контейнера ──
    const rail = railOf(page);
    await expect(rail, 'на lg+ рейл виден всегда').toBeVisible();

    const railRect = await rectOf(page, '#app-rail');
    expect(railRect, 'рейл должен быть в DOM').not.toBeNull();
    expect(Math.round(railRect!.width), 'рейл ровно 240px (`w-60`)').toBe(RAIL_WIDTH);
    expect(Math.round(railRect!.x), 'отступ контейнера 20px (`lg:p-5`)').toBe(EDGE_DESKTOP);
    expect(Math.round(railRect!.y), 'рейл начинается с отступом 20px от верха').toBe(
      EDGE_DESKTOP,
    );
    expect(
      Math.round(railRect!.height),
      'рейл на всю высоту контейнера (окно минус два отступа)',
    ).toBe(DESKTOP.height - EDGE_DESKTOP * 2);

    // ── Колонка контента начинается после рейла и зазора 16px (`lg:gap-4`) ──
    const mainBox = await page.getByRole('main').boundingBox();
    expect(mainBox, 'main должен быть виден').not.toBeNull();
    expect(
      Math.round(mainBox!.x),
      'зазор рейл ↔ контент на lg+ — 16px',
    ).toBe(EDGE_DESKTOP + RAIL_WIDTH + GAP_DESKTOP);

    // ── Скролл живёт в main, а не в документе ──
    await expect(page.getByRole('main'), 'прокручивается только контент').toHaveCSS(
      'overflow-y',
      'auto',
    );

    // Оверлей devtools добавляет +24px к `documentElement.scrollHeight`.
    await hideDevOverlay(page);
    const metrics = await scrollMetrics(page);
    expect(
      metrics.docScrollHeight,
      'документ не прокручивается: высота ровно по окну (`h-[100svh] overflow-hidden`)',
    ).toBe(metrics.innerHeight);
    expect(
      metrics.mainScrollHeight,
      'контент прокручивается внутри main',
    ).toBeGreaterThanOrEqual(metrics.mainClientHeight);
    expect(
      metrics.docScrollWidth,
      'горизонтального переполнения страницы нет',
    ).toBeLessThanOrEqual(metrics.docClientWidth + 1);

    // ── Состояний два: по умолчанию развёрнутый, третьего («спрятать») нет ──
    const toggle = page.getByRole('button', { name: 'Свернуть меню до иконок' });
    await expect(toggle, 'шеврон сворачивания есть на lg+').toBeVisible();
    await expect(toggle, 'по умолчанию рейл развёрнут').toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(
      page.getByRole('button', { name: /^(Скрыть|Показать меню)$/ }),
      'третьего состояния «спрятать» нет',
    ).toHaveCount(0);
    await expect(
      railButton(page),
      'на lg+ «бургер» скрыт — drawer там не нужен',
    ).toBeHidden();

    // Cookie появляется только после первого переключения: до него состояние —
    // дефолт `expanded` (см. `useCookie('shell_rail', { default: 'expanded' })`).
    const railCookie = (await page.context().cookies()).find(
      (cookie) => cookie.name === 'shell_rail',
    );
    expect(
      railCookie?.value ?? 'expanded',
      'состояние рейла живёт в cookie `shell_rail`',
    ).toBe('expanded');

    // ── Навигация рейла: доступное имя сохранено, активный пункт — по `aria-current` ──
    const nav = railNav(page);
    await expect(nav, 'навигация рейла').toBeVisible();
    await expect(
      nav.getByRole('link', { name: 'Чтение', exact: true }),
      'пункты рейла остаются ссылками',
    ).toBeVisible();

    // Первый раздел называется «Дашборд» (`rename_today_dashboard`): подпись
    // приходит из `APP_SECTIONS[0]`, маршрут и иконка не менялись.
    const dashboardLink = nav.getByRole('link', { name: 'Дашборд', exact: true });
    await expect(dashboardLink, 'на / активен пункт «Дашборд»').toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(dashboardLink, 'пункт «Дашборд» ведёт на главную').toHaveAttribute(
      'href',
      '/',
    );
    expect(
      await dashboardLink.locator('span').first().getAttribute('class'),
      'иконка раздела осталась `i-lucide-sparkles`',
    ).toContain('sparkles');

    // Старого названия в рейле нет ни как ссылки, ни как текста: раздел один.
    await expect(
      nav.getByRole('link', { name: 'Сегодня', exact: true }),
      'пункта «Сегодня» в рейле больше нет — раздел называется «Дашборд»',
    ).toHaveCount(0);
  });

  test('свёрнутый рейл: шеврон и Ctrl+B дают 64px, подписи в sr-only и тултипе, cookie в SSR', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openApp(page, DESKTOP, '/');

    const toggle = page.getByRole('button', { name: 'Свернуть меню до иконок' });
    await expect(toggle, 'шеврон сворачивания').toBeVisible();

    // ── Свернуть: ширина 64px, контент добирает место ──
    await toggle.click();
    await expect
      .poll(async () => Math.round((await rectOf(page, '#app-rail'))?.width ?? -1), {
        message: 'рейл сворачивается до 64px (`lg:w-16`)',
        timeout: 5_000,
      })
      .toBe(RAIL_WIDTH_ICONS);

    const mainBox = await page.getByRole('main').boundingBox();
    expect(mainBox, 'main виден').not.toBeNull();
    expect(
      Math.round(mainBox!.x),
      'контент сдвигается на освободившиеся 176px',
    ).toBe(EDGE_DESKTOP + RAIL_WIDTH_ICONS + GAP_DESKTOP);

    const collapsedCookie = (await page.context().cookies()).find(
      (cookie) => cookie.name === 'shell_rail',
    );
    expect(collapsedCookie?.value, 'свёрнутое состояние уходит в cookie').toBe('icons');

    // ── Подпись пункта остаётся доступным именем (`sr-only`), а не удаляется ──
    const nav = railNav(page);
    const reading = nav.getByRole('link', { name: 'Чтение', exact: true });
    await expect(reading, 'пункт остаётся ссылкой с прежним именем').toBeVisible();
    const labelBox = await reading.locator('span').last().evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    });
    expect(labelBox.width, 'подпись визуально скрыта (`sr-only`)').toBeLessThanOrEqual(1.5);
    expect(labelBox.height, 'подпись визуально скрыта (`sr-only`)').toBeLessThanOrEqual(1.5);

    // ── Наведение показывает подпись тултипом ──
    await reading.hover();
    await expect(page.getByRole('tooltip'), 'тултип со подписью пункта').toContainText('Чтение', {
      timeout: 5_000,
    });

    // ── Сервер отдаёт уже свёрнутый рейл (cookie, без «прыжка» после гидрации) ──
    const html = await fetchServerHtml(page);
    expect(html, 'в SSR-разметке рейл свёрнут').toContain('lg:w-16');

    // ── Ctrl+B возвращает 240px (то же, что шеврон) ──
    await page.keyboard.press('Control+b');
    await expect
      .poll(async () => Math.round((await rectOf(page, '#app-rail'))?.width ?? -1), {
        message: 'Ctrl+B разворачивает рейл обратно',
        timeout: 5_000,
      })
      .toBe(RAIL_WIDTH);
    const expandedCookie = (await page.context().cookies()).find(
      (cookie) => cookie.name === 'shell_rail',
    );
    expect(expandedCookie?.value, 'развёрнутое состояние тоже в cookie').toBe('expanded');
  });

  test('шапка одной высоты во всех разделах: панель, название раздела, дата дня', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openApp(page, DESKTOP, '/');

    // Высота шапки не должна зависеть от раздела: раньше кнопка-«ⓘ» в разделах
    // с описанием делала строку выше и шапка «прыгала» между экранами.
    const heights: number[] = [];
    for (const path of SHELL_PATHS) {
      await page.goto(`${BASE_URL}${path}`);
      await page.getByRole('main').waitFor({ state: 'visible', timeout: 20_000 });
      await waitForHydration(page);
      const box = await shellHeader(page).boundingBox();
      expect(box, `шапка «${path}» видна`).not.toBeNull();
      heights.push(Math.round(box!.height));

      // Название раздела — `text-base`/`leading-5`: 16px при строке 20px. Оба
      // числа вместе: само по себе `text-base` дало бы строку 24px и шапку 58px.
      const title = await sectionTitleMetrics(page);
      expect(title.text, `название раздела «${path}» не пустое`).not.toBe('');
      expect(
        title.fontSize,
        `название раздела «${path}» — 16px (\`text-base\`), а не 14px (\`text-sm\`)`,
      ).toBeGreaterThanOrEqual(16);
      expect(
        title.lineHeight,
        `строка названия «${path}» — 20px (\`leading-5\`), иначе шапка вырастет`,
      ).toBe(20);
      expect(
        title.fontWeight,
        `вес названия «${path}» — не жирнее \`font-semibold\` (600)`,
      ).toBeLessThanOrEqual(600);

      // Крупнее — но по-прежнему одна строка и без многоточия, и всё внутри
      // шапки: 16px не должны «съесть» место у даты и поиска на 1440.
      expectTitleFitsHeader(title, box!, `1440, «${path}»`);
    }

    // Счётчик высот полон только когда пройдены все семь разделов.
    expect(heights.length, 'проверены все разделы оболочки').toBe(SHELL_PATHS.length);
    expect(new Set(heights).size, `высоты шапки по разделам: ${heights.join(', ')}`).toBe(1);
    expect(heights[0], 'шапка-панель: 36px строки + py-2 + границы').toBe(54);
  });

  test('шапка: название раздела «Дашборд» и дата дня по-русски, h1 в шапке нет', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openApp(page, DESKTOP, '/');

    const header = shellHeader(page);
    await expect(header, 'шапка оболочки одна').toHaveCount(1);
    await expect(header, 'шапка видна').toBeVisible();

    // Название раздела — `<p>`, а не `h1`: единственный заголовок экрана живёт
    // в контенте страницы (`pages_single_title`).
    await expect(header.locator('h1'), 'h1 в шапке быть не должно').toHaveCount(0);
    await expect(
      header.getByRole('heading'),
      'в шапке нет ни одного заголовка (semantic `role="heading"`)',
    ).toHaveCount(0);

    const paragraphs = header.locator('p');
    await expect(paragraphs, 'в шапке два абзаца: раздел и дата').toHaveCount(2);
    await expect(paragraphs.nth(0), 'название раздела из маршрута (`APP_SECTIONS`)').toHaveText(
      'Дашборд',
    );

    // Дата — «Суббота, 5 декабря»: та же строка, что строит лейаут.
    const todayLabel = expectedTodayLabel();
    await expect(paragraphs.nth(1), 'дата дня по-русски').toHaveText(todayLabel);

    // Дата осталась `text-xs` (12px) и не выросла вместе с названием: только так
    // строка названия (20px) + дата (16px) дают 36px контента и шапку 54px.
    await expect(
      paragraphs.nth(1),
      'дата дня — 12px (`text-xs`), а не крупнее',
    ).toHaveCSS('font-size', '12px');
    await expect(paragraphs.nth(1), 'дата дня видна на десктопе (`sm:block`)').toBeVisible();

    // И она приезжает уже с сервера: иначе строка пересчитывалась бы в браузере
    // и при смене суток между рендерами дала бы hydration mismatch.
    expect(
      await fetchServerHtml(page),
      'дата дня должна быть в SSR-разметке (`useState("shell:today-label")`)',
    ).toContain(todayLabel);

    // ThemeToggle остаётся 36×36 и с русской подписью (DESIGN.md §5).
    const themeToggle = header.getByRole('button', { name: /Включить (тёмную|светлую) тему/ });
    const themeBox = await themeToggle.boundingBox();
    expect(themeBox, 'переключатель темы должен быть в шапке').not.toBeNull();
    expect(Math.round(themeBox!.width), 'зона клика темы').toBe(36);
    expect(Math.round(themeBox!.height), 'зона клика темы').toBe(36);
  });

  test('поиск в шапке открывает палитру; Escape и Ctrl+K закрывают, Ctrl+K открывает', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openApp(page, DESKTOP, '/');

    const header = shellHeader(page);
    const searchButton = header.getByRole('button', { name: 'Найти', exact: true });

    await expect(searchButton, 'видимый вход в палитру — в шапке').toBeVisible();
    await expect(searchButton, 'горячая клавиша объявлена доступно').toHaveAttribute(
      'aria-keyshortcuts',
      'Meta+K',
    );

    // Поле поиска — `surface-row w-52`, высота 32px на `lg+` (макет /preview).
    const searchBox = await searchButton.boundingBox();
    expect(searchBox, 'поле поиска должно быть видно').not.toBeNull();
    expect(Math.round(searchBox!.width), 'поле поиска 208px (`w-52`)').toBe(208);
    expect(Math.round(searchBox!.height), 'поле поиска 32px (`lg:h-8`)').toBe(32);

    const dialog = paletteDialog(page);
    const paletteInput = page.getByPlaceholder('Раздел или действие');

    // ── Клик по полю открывает палитру ──
    await searchButton.click();
    await expect(dialog, 'кнопка «Найти» открывает палитру').toBeVisible();
    await expect(paletteInput, 'в палитре есть поле ввода').toBeVisible();

    // ── Escape закрывает; возврат фокуса — работа фокус-ловушки `UModal` ──
    await page.keyboard.press('Escape');
    await expect(dialog, 'Escape закрывает палитру').toBeHidden();

    // ── Ctrl+K: в Nuxt UI `meta_k` на не-Mac — это Ctrl+K, и это тот же
    // переключатель (`defineShortcuts(meta_k)` + `usingInput: true`), поэтому
    // второе нажатие закрывает палитру — даже когда фокус в её поле поиска ──
    await page.keyboard.press('Control+k');
    await expect(dialog, 'Ctrl+K открывает палитру из шапки').toBeVisible();
    await expect(paletteInput).toBeVisible();

    await page.keyboard.press('Control+k');
    await expect(dialog, 'Ctrl+K закрывает палитру').toBeHidden();
  });

  test('палитра команд: раздел «Дашборд» ведёт на /, поиск по подписи его находит', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    // Открываем палитру не с главной: иначе «переход на /» ничего не докажет —
    // маршрут уже `/`.
    await openApp(page, DESKTOP, '/reading');
    await expect(
      shellHeader(page).locator('p').first(),
      'стартовый раздел — «Чтение»',
    ).toHaveText('Чтение');

    const dialog = paletteDialog(page);
    const paletteInput = page.getByPlaceholder('Раздел или действие');
    // Пункт группы «Разделы» — тот же `APP_SECTIONS[0]`, что в рейле.
    const dashboardItem = dialog.getByRole('option', { name: 'Дашборд', exact: true });

    await shellHeader(page).getByRole('button', { name: 'Найти', exact: true }).click();
    await expect(dialog, 'палитра открыта').toBeVisible();
    await expect(paletteInput).toBeVisible();

    // ── Пункт называется «Дашборд» и ведёт на главную ──
    await expect(dashboardItem, 'в палитре есть раздел «Дашборд»').toBeVisible();
    await expect(dashboardItem, 'пункт палитры ведёт на главную').toHaveAttribute('href', '/');
    expect(
      await dashboardItem.locator('[data-slot="itemLeadingIcon"]').first().getAttribute('class'),
      'иконка пункта осталась `i-lucide-sparkles`',
    ).toContain('sparkles');

    // ── Старого названия в палитре нет: раздел один, а не два ──
    await expect(
      dialog.getByRole('option', { name: 'Сегодня', exact: true }),
      'пункта «Сегодня» в палитре больше нет',
    ).toHaveCount(0);

    // ── Поиск по подписи: набранное «Дашборд» оставляет в списке только его ──
    await paletteInput.fill('Дашборд');
    await expect(dashboardItem, 'поиск по подписи находит «Дашборд»').toBeVisible();
    await expect(
      dialog.getByRole('option', { name: 'Чтение', exact: true }),
      'несовпавшие разделы фильтр убирает',
    ).toHaveCount(0);

    // ── Выбор пункта: палитра закрывается, переход — на главную ──
    // Пункт — ссылка (`ULink` внутри `ListboxItem`), поэтому клик уходит в
    // клиентский роутер, без полной перезагрузки (шапка уже отрисована).
    await dashboardItem.click();
    await page.waitForURL((url) => url.pathname === '/', { timeout: 20_000 });
    await expect(dialog, 'после выбора раздела палитра закрывается').toBeHidden();

    await expect(
      shellHeader(page).locator('p').first(),
      'шапка после перехода показывает «Дашборд»',
    ).toHaveText('Дашборд');
    await expect(
      railNav(page).getByRole('link', { name: 'Дашборд', exact: true }),
      'активный пункт рейла — «Дашборд»',
    ).toHaveAttribute('aria-current', 'page');

    // Title ставит сама страница (`useHead` в `pages/index.vue`): на клиентском
    // переходе unhead обязан его пересобрать — «Дашборд · <бренд>».
    await expect(page).toHaveTitle(/^Дашборд · .+$/, { timeout: 20_000 });
  });

  test('профиль внизу рейла: меню «Меню профиля: …» содержит «Прогресс» и «Выйти»', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openApp(page, DESKTOP, '/');

    const profile = profileTrigger(page);
    await expect(profile, 'профиль внизу рейла').toBeVisible();
    await expect(profile, 'в профиле — логин вошедшего').toContainText(ADMIN_LOGIN);
    await expect(
      profile,
      'подпись под именем — роль (уровень B1 бэкенд пока не отдаёт)',
    ).toContainText(/Администратор|Ученик/);

    await profile.click();

    // «Выйти» — ровно из этого меню (в шапке выхода нет): одна копия действия.
    await expect(
      page.getByRole('menuitem', { name: 'Выйти', exact: true }),
      '«Выйти» доступно из меню профиля',
    ).toBeVisible({ timeout: 10_000 });
    // «Прогресс» живёт здесь же: в рейле его намеренно нет (D29).
    await expect(
      page.getByRole('menuitem', { name: 'Прогресс', exact: true }),
      '«Прогресс» — пункт меню профиля, а не рейла',
    ).toBeVisible();
  });
});

/* ══════════════════════ мобильный drawer (<lg) ══════════════════════ */

uiDescribe('Оболочка: мобильный drawer (UI, 390px)', () => {
  test('рейл скрыт, «бургер» открывает drawer 240px, Escape и затемнение закрывают', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openApp(page, MOBILE, '/');

    const rail = railOf(page);
    const burger = railButton(page);

    // ── Закрытое состояние: рейл не в потоке и не ловит Tab ──
    await expect(rail, 'на 390 рейл скрыт').toBeHidden();

    await expect(burger, '«бургер» в шапке').toBeVisible();
    await expect(burger).toHaveAttribute('aria-controls', 'app-rail');
    await expect(burger).toHaveAttribute('aria-expanded', 'false');

    // Тап-таргет ≥ 36×36 (`size="lg"` у UButton — 36×36).
    const burgerBox = await burger.boundingBox();
    expect(burgerBox, '«бургер» должен быть виден').not.toBeNull();
    expect(Math.round(burgerBox!.width), '«бургер» 36×36').toBe(36);
    expect(Math.round(burgerBox!.height), '«бургер» 36×36').toBe(36);

    // ── Документ не прокручивается, горизонтального скролла нет ──
    // Оверлей devtools (+24px к `documentElement.scrollHeight`) убираем из
    // раскладки: иначе проверка меряет артефакт стенда, а не оболочку.
    await hideDevOverlay(page);
    const closedMetrics = await scrollMetrics(page);
    expect(
      closedMetrics.docScrollHeight,
      'документ не прокручивается на телефоне тоже',
    ).toBe(closedMetrics.innerHeight);
    expect(
      closedMetrics.docScrollWidth,
      'горизонтального скролла нет (скрытый drawer не создаёт полосу)',
    ).toBeLessThanOrEqual(closedMetrics.docClientWidth + 1);

    // ── «Бургер» открывает выезжающую колонку ──
    await burger.click();
    await expect(rail, '«бургер» открывает drawer').toBeVisible();
    await expect(burger).toHaveAttribute('aria-expanded', 'true');

    // Геометрию меряем по завершении выезда: у drawer'а `transition-transform`
    // 200мс, и `getBoundingClientRect` в первом кадре поймал бы промежуточное
    // положение. `expect.poll` опрашивает до совпадения.
    await expect
      .poll(async () => Math.round((await rectOf(page, '#app-rail'))?.x ?? -1), {
        message: 'drawer выезжает до отступа 14px от края (`left-3.5`)',
        timeout: 5_000,
      })
      .toBe(EDGE_MOBILE);

    const openRect = await rectOf(page, '#app-rail');
    expect(openRect, 'drawer должен быть в DOM').not.toBeNull();
    expect(Math.round(openRect!.width), 'drawer всегда развёрнут: 240px').toBe(RAIL_WIDTH);
    expect(Math.round(openRect!.y), 'drawer с отступом 14px от верха (`inset-y-3.5`)').toBe(
      EDGE_MOBILE,
    );

    // ── Escape закрывает drawer и возвращает фокус на «бургер» ──
    await page.keyboard.press('Escape');
    await expect(rail, 'Escape закрывает drawer').toBeHidden();
    await expect(burger).toHaveAttribute('aria-expanded', 'false');
    await expect(
      burger,
      'фокус вернулся на «бургер» — Tab не начинается с начала страницы',
    ).toBeFocused();

    // ── Повторное открытие и клик по затемнению ──
    await burger.click();
    await expect(rail, 'drawer открывается снова').toBeVisible();

    // Роли у затемнения нет (декоративный слой), поэтому сначала проверяем, что
    // в точке клика сверху действительно оно, и только потом кликаем мышью:
    // Playwright отдаёт клик верхнему элементу — то есть оверлею.
    const hit = await page.evaluate(() => {
      const el = document.elementFromPoint(350, 300) as HTMLElement | null;
      return { tagName: el?.tagName ?? '', className: String(el?.className ?? '') };
    });
    expect(
      hit.className,
      `в точке клика справа от drawer'а сверху должен быть оверлей, а не ${hit.tagName}`,
    ).toContain('backdrop-blur');

    await page.mouse.click(350, 300);
    await expect(rail, 'клик по затемнению закрывает drawer').toBeHidden();
    await expect(burger).toHaveAttribute('aria-expanded', 'false');
  });
});

/* ═══════════════ название раздела в шапке на телефоне ═══════════════ */

uiDescribe('Оболочка: шапка на телефоне (UI, 390px)', () => {
  test('название раздела — одна строка внутри шапки, дата скрыта (<sm) во всех разделах', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);
    const page = connectedPage;
    await openApp(page, MOBILE, '/');

    // На 390 в шапке тесно: «бургер» 36px, поиск-иконка, вид, тема и аватар
    // справа, между ними — всего ~140px на название. Увеличенное до 16px
    // название не должно ни переноситься, ни обрезаться многоточием, ни
    // вылезать за шапку (иначе шапка той же высоты 54px уже не удержится).
    for (const path of SHELL_PATHS) {
      await page.goto(`${BASE_URL}${path}`);
      await page.getByRole('main').waitFor({ state: 'visible', timeout: 20_000 });
      await waitForHydration(page);

      const headerBox = await shellHeader(page).boundingBox();
      expect(headerBox, `на 390 шапка «${path}» видна`).not.toBeNull();

      const title = await sectionTitleMetrics(page);
      expect(title.text, `на 390 название раздела «${path}» не пустое`).not.toBe('');
      expect(
        title.fontSize,
        `на 390 название «${path}» тоже 16px (\`text-base\`) — размер не зависит от ширины`,
      ).toBeGreaterThanOrEqual(16);
      expectTitleFitsHeader(title, headerBox!, `390, «${path}»`);

      // Дата — `hidden truncate text-xs sm:block`: на 390 (<640px) её нет ни в
      // раскладке, ни в дереве доступности, поэтому она не может вытолкнуть шапку.
      const date = shellHeader(page).locator('p').nth(1);
      await expect(date, `на 390 дата дня «${path}» скрыта (<sm)`).toBeHidden();
      expect(
        await date.evaluate((el) => getComputedStyle(el).display),
        'дата скрыта именно через `display: none` (`hidden` + `sm:block`), а не прозрачностью',
      ).toBe('none');
    }

    // Название не раздуло страницу: горизонтального скролла на 390 нет.
    await hideDevOverlay(page);
    const metrics = await scrollMetrics(page);
    expect(
      metrics.docScrollWidth,
      'на 390 шапка с названием не даёт горизонтального скролла',
    ).toBeLessThanOrEqual(metrics.docClientWidth + 1);
  });
});

/* ═══════════════ активный раздел и личные ссылки ═══════════════ */

uiDescribe('Оболочка: активный раздел (UI)', () => {
  test('на /reading подсвечено «Чтение» и шапка показывает «Чтение»; на /progress подсветки нет', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    // ── /reading: активный пункт и название раздела в шапке ──
    await openApp(page, DESKTOP, '/reading');

    const nav = railNav(page);
    const headerTitle = shellHeader(page).locator('p').first();

    await expect(
      nav.getByRole('link', { name: 'Чтение', exact: true }),
      'активный раздел помечен `aria-current`',
    ).toHaveAttribute('aria-current', 'page');
    await expect(
      nav.getByRole('link', { name: 'Дашборд', exact: true }),
      'остальные пункты не активны',
    ).not.toHaveAttribute('aria-current', 'page');
    await expect(headerTitle, 'шапка показывает раздел маршрута, а не «Дашборд»').toHaveText(
      'Чтение',
    );

    // ── /progress: «Прогресс» намеренно не в рейле (D29) ──
    // Раздел открывается из меню профиля и из виджета на «Дашборде», поэтому в
    // рейле на нём не подсвечено ничего — а шапка всё равно знает раздел.
    await page.goto(`${BASE_URL}/progress`);
    await waitForHydration(page);

    await expect(
      shellHeader(page).locator('p').first(),
      'шапка показывает личный раздел («Прогресс» из `accountLinks`)',
    ).toHaveText('Прогресс', { timeout: 20_000 });
    await expect(
      nav.getByRole('link', { name: 'Прогресс', exact: true }),
      'в рейле пункта «Прогресс» нет — он живёт в меню профиля',
    ).toHaveCount(0);
    await expect(
      nav.locator('[aria-current="page"]'),
      'на /progress в рейле ничего не подсвечено',
    ).toHaveCount(0);
  });
});

/* ═══════════════ виджет недели только на главной ═══════════════ */

/**
 * Разделы оболочки, где виджета недели быть не должно (`week_activity_home_only`).
 * `/design` и `/preview` сюда не входят осознанно: это витрины вида со своим
 * лейаутом и статичным макетом, там `h2` «Активность за неделю» — часть
 * демонстрации, а не живой виджет.
 */
const SHELL_PAGES_WITHOUT_WIDGET = [
  '/chat',
  '/cards',
  '/reading',
  '/dictionary',
  '/plan',
  '/progress',
];

uiDescribe('Оболочка: «Активность за неделю» только на «Дашборде» (UI)', () => {
  test('виджет есть на / и отсутствует в рабочих разделах, шапка — одна строка', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openApp(page, DESKTOP, '/');

    const widgetTitle = page.getByRole('heading', { name: 'Активность за неделю', level: 2 });

    // ── Главная: виджет на месте, ровно один ──
    await expect(widgetTitle, 'на «Дашборде» виджет должен быть').toBeVisible();
    await expect(widgetTitle, 'виджет недели должен быть один').toHaveCount(1);

    // Виджет рендерит страница, а не лейаут: в рейле его нет (и не должно быть).
    await expect(
      railOf(page).getByText('Активность за неделю'),
      'в рейле виджета быть не должно — он рендерится страницей, а не лейаутом',
    ).toHaveCount(0);

    const section = page.locator('section').filter({ has: widgetTitle });

    // ── Шапка в одну строку ──
    // Отдельной строки «Сегодня: N» больше нет: она стоила ~24px высоты ради
    // одного числа, а само число ушло в `aria-label` сводки (`role="img"`) —
    // информация для скринридера сохранилась.
    await expect(
      section.getByText(/^Сегодня:/),
      'строки «Сегодня: N» в шапке быть не должно',
    ).toHaveCount(0);

    // Заголовок слева, число за неделю справа — в одной строке (родитель `h2`).
    const header = widgetTitle.locator('xpath=..');
    const weekValue = header.locator('span').first();
    await expect(weekValue, 'число за неделю остаётся в шапке').toHaveText(/^\d+ откр\.$/);

    const titleBox = await widgetTitle.boundingBox();
    const valueBox = await weekValue.boundingBox();
    expect(titleBox, 'название виджета должно быть видно').not.toBeNull();
    expect(valueBox, 'значение недели должно быть видно').not.toBeNull();
    // Одна строка — значит вертикальные центры совпадают (±4px на разницу шрифтов).
    expect(
      Math.abs(
        Math.round(titleBox!.y + titleBox!.height / 2) - Math.round(valueBox!.y + valueBox!.height / 2),
      ),
      'название и значение — на одной строке',
    ).toBeLessThanOrEqual(4);

    // Высота шапки уменьшилась: было ~52px вместе с отступом, стало ~28px.
    // Меряем сам ряд, до столбиков идёт отдельный `mt-2`.
    const headerBox = await header.boundingBox();
    expect(headerBox, 'шапка виджета должна быть видна').not.toBeNull();
    expect(
      Math.round(headerBox!.height),
      'шапка виджета — одна строка (было ~52px, стало ~28px)',
    ).toBeLessThanOrEqual(32);

    // «Сегодня» не потеряно для скринридера: сводка графика озвучивает и
    // неделю, и сегодняшний день.
    const summary = section.getByRole('img');
    await expect(summary, 'сводка графика — один `role="img"`').toHaveCount(1);
    const summaryLabel = await summary.getAttribute('aria-label');
    expect(summaryLabel, 'в aria-label сводки есть число за сегодня').toMatch(
      /Открытий за неделю: \d+, сегодня: \d+/,
    );

    // ── Рабочие разделы оболочки: виджета нет ──
    for (const path of SHELL_PAGES_WITHOUT_WIDGET) {
      await page.goto(`${BASE_URL}${path}`);
      await waitForHydration(page);
      await expect(
        page.getByRole('heading', { name: 'Активность за неделю' }),
        `на ${path} виджета «Активность за неделю» быть не должно`,
      ).toHaveCount(0);
      await expect(
        page.getByText('Активность за неделю'),
        `на ${path} виджета нет ни в каком виде (включая лейаут)`,
      ).toHaveCount(0);
    }
  });
});

/* ══════ «Активность за неделю»: график тянется на высоту панели ══════ */

/**
 * Пол высоты графика, px — `min-h-24` (96px) в `WeekActivity.vue`.
 * Это не «желаемая» высота, а нижняя граница: выше неё график растёт вместе с
 * правой колонкой панели (`flex-1`), потому что старого фиксированного `h-24`
 * больше нет — именно он и давал «сплющенный» вид (`week_activity_panel_scale`).
 */
const CHART_MIN_HEIGHT = 96;

/** Сколько дней в ряду: `GET /api/app-opens/stats` отдаёт ровно 7 (`app-opens.spec.ts`). */
const WEEK_DAYS = 7;

/**
 * Раскладка «Активность за неделю» в текущем кадре.
 *
 * Уровни вложенности (`apps/frontend/app/components/today/Dashboard.vue`):
 * колонка (`role="region"`, на `lg+` — `overflow-y-auto`) → обёртка раздела
 * (`mt-auto flex min-h-0 flex-1 flex-col px-4 py-3`) → `<section>` виджета
 * (`flex min-h-0 flex-1 flex-col`) → график (`role="img"`, `flex-1 min-h-24`).
 */
interface WeekChartMetrics {
  /** Высота контейнера графика (`role="img"`), px (дробная — как в браузере). */
  chartHeight: number;
  /** Вычисленный `min-height` графика: должен быть полом 96px, а не потолком. */
  chartMinHeight: string;
  chartTop: number;
  chartBottom: number;
  /** Низ `<section>` виджета: график — его последний ребёнок. */
  sectionBottom: number;
  /** Низ обёртки раздела (это и есть низ панели по внутреннему отступу). */
  hostBottom: number;
  /** Нижний внутренний отступ обёртки (`py-3` = 12px, `short` = 8px). */
  hostPaddingBottom: number;
  /** Прокрутка колонки: если она прокручена, низ виджета уходит за видимую границу. */
  columnScrollTop: number;
  columnScrollHeight: number;
  columnClientHeight: number;
  ariaLabel: string;
  /** Подписи дней внутри графика. */
  labels: Array<{
    text: string;
    height: number;
    bottom: number;
    scrollHeight: number;
    clientHeight: number;
    scrollWidth: number;
    clientWidth: number;
  }>;
}

/** Один замер по живой разметке: геометрия + вычисленный `min-height` + подписи. */
async function weekChartMetrics(page: Page): Promise<WeekChartMetrics | null> {
  return page.evaluate(() => {
    const heading = Array.from(document.querySelectorAll('h2')).find(
      (node) => (node.textContent ?? '').trim() === 'Активность за неделю',
    );
    if (!heading) return null;

    const section = heading.closest('section');
    const chart = section?.querySelector('[role="img"]') as HTMLElement | null;
    const host = section?.parentElement as HTMLElement | null;
    const column = host?.parentElement as HTMLElement | null;
    if (!section || !chart || !host || !column) return null;

    const chartRect = chart.getBoundingClientRect();
    const sectionRect = section.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();

    return {
      chartHeight: chartRect.height,
      chartMinHeight: getComputedStyle(chart).minHeight,
      chartTop: chartRect.top,
      chartBottom: chartRect.bottom,
      sectionBottom: sectionRect.bottom,
      hostBottom: hostRect.bottom,
      hostPaddingBottom: Number.parseFloat(getComputedStyle(host).paddingBottom),
      columnScrollTop: column.scrollTop,
      columnScrollHeight: column.scrollHeight,
      columnClientHeight: column.clientHeight,
      ariaLabel: chart.getAttribute('aria-label') ?? '',
      labels: Array.from(chart.querySelectorAll('span')).map((node) => {
        const el = node as HTMLElement;
        const rect = el.getBoundingClientRect();
        return {
          text: (el.textContent ?? '').trim(),
          height: rect.height,
          bottom: rect.bottom,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        };
      }),
    };
  });
}

/**
 * Ждёт, пока график наберёт высоту не меньше `min`, и возвращает последний замер.
 *
 * После `setViewportSize` медиазапросы (`short:` = `max-height: 820px`, `max-lg`)
 * и флекс-пересчёт выполняются на следующем кадре, поэтому один замер сразу
 * после ресайза мог бы поймать прошлую раскладку. `expect.poll` ждёт нижнюю
 * границу, а верхние/точные проверки делают вызывающие — так в отчёте видно
 * конкретное число.
 */
async function expectChartHeightAtLeast(
  page: Page,
  min: number,
  label: string,
): Promise<WeekChartMetrics> {
  let measured: WeekChartMetrics | null = null;

  await expect
    .poll(
      async () => {
        measured = await weekChartMetrics(page);
        return measured?.chartHeight ?? 0;
      },
      { message: `${label}: высота контейнера графика не меньше ${min}px`, timeout: 20_000 },
    )
    .toBeGreaterThanOrEqual(min);

  expect(measured, `${label}: разметка виджета «Активность за неделю» найдена`).not.toBeNull();
  return measured!;
}

/**
 * Подписи дней: 7 штук, двубуквенные («Пн»…«Вс»), видны и не обрезаны.
 *
 * Обрезку ловим по геометрии, а не по классам: подпись не должна выходить за
 * нижнюю границу графика (`bottom`) и не должна иметь скрытого текста
 * (`scrollHeight`/`scrollWidth` больше клиентских размеров — так ведёт себя
 * `truncate`/`overflow-hidden`). Допуск 1px — округление дробных строк.
 */
function expectDayLabels(metrics: WeekChartMetrics, label: string) {
  expect(metrics.labels, `${label}: в графике ровно ${WEEK_DAYS} подписей дней`).toHaveLength(
    WEEK_DAYS,
  );

  metrics.labels.forEach((item, index) => {
    expect(item.text, `${label}: подпись дня №${index + 1} — сокращённое название дня`).toMatch(
      /^[А-ЯЁ][а-яё]$/,
    );
    expect(item.height, `${label}: подпись «${item.text}» видна (высота > 0)`).toBeGreaterThan(0);
    expect(
      item.bottom,
      `${label}: подпись «${item.text}» не выходит за низ графика`,
    ).toBeLessThanOrEqual(metrics.chartBottom + 1);
    expect(
      item.scrollHeight,
      `${label}: подпись «${item.text}» не обрезана по высоте`,
    ).toBeLessThanOrEqual(item.clientHeight + 1);
    expect(
      item.scrollWidth,
      `${label}: подпись «${item.text}» не обрезана по ширине`,
    ).toBeLessThanOrEqual(item.clientWidth + 1);
  });
}

/** Локаторы виджета — по тем же якорям, что и в тесте выше (регион «только на /»). */
function weekWidget(page: Page) {
  const title = page.getByRole('heading', { name: 'Активность за неделю', level: 2 });
  const section = page.locator('section').filter({ has: title });
  return { title, section, chart: section.getByRole('img') };
}

uiDescribe('Оболочка: «Активность за неделю» тянется на высоту панели (UI)', () => {
  test('на 1440×900 график выше пола 96px, низ совпадает с низом панели, 7 подписей не обрезаны', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);
    const page = connectedPage;
    await openApp(page, DESKTOP, '/');

    // ── Данные пришли: до них в виджете скелетон (`aria-hidden`, без роли) ──
    const { section, chart } = weekWidget(page);
    await expect(chart, 'сводка графика — один `role="img"`').toHaveCount(1);
    await expect(chart, 'сводка графика с числами за неделю и сегодня').toHaveAttribute(
      'aria-label',
      /^Открытий за неделю: \d+, сегодня: \d+$/,
      { timeout: 25_000 },
    );

    // ── Высота: пол 96px — это минимум, а не сама высота ──
    const metrics = await expectChartHeightAtLeast(page, CHART_MIN_HEIGHT, '1440×900');

    expect(
      metrics.chartMinHeight,
      'пол высоты графика — `min-h-24` (96px), а не фиксированная высота',
    ).toBe(`${CHART_MIN_HEIGHT}px`);
    expect(
      metrics.chartHeight,
      `на 1440×900 график растянут выше пола 96px (факт: ${Math.round(metrics.chartHeight)}px)`,
    ).toBeGreaterThan(CHART_MIN_HEIGHT);

    // ── Низ графика = низ виджета = низ панели по внутреннему отступу ──
    // График — последний ребёнок `<section class="flex flex-col">`, поэтому его низ
    // и есть низ виджета: свободного места под ним оставаться не должно.
    expect(
      Math.abs(Math.round(metrics.chartBottom) - Math.round(metrics.sectionBottom)),
      `низ графика совпадает с низом виджета ±2px (${metrics.chartBottom} vs ${metrics.sectionBottom})`,
    ).toBeLessThanOrEqual(2);

    // Обёртка раздела (`px-4 py-3`) — это и есть «панель»: низ виджета стоит на её
    // нижнем внутреннем отступе. Прокрутка колонки здесь недопустима: иначе низ
    // ушёл бы за видимую границу, и «выровнен по низу панели» было бы неправдой.
    expect(metrics.columnScrollTop, 'правая колонка на 1440×900 не прокручена').toBe(0);
    expect(
      metrics.columnScrollHeight,
      `правая колонка вписывается целиком (${metrics.columnScrollHeight}/${metrics.columnClientHeight})`,
    ).toBeLessThanOrEqual(metrics.columnClientHeight + 1);
    expect(
      Math.abs(
        Math.round(metrics.hostBottom - metrics.hostPaddingBottom) -
          Math.round(metrics.sectionBottom),
      ),
      `низ виджета на нижнем внутреннем отступе панели ±2px (${metrics.hostBottom} − ${metrics.hostPaddingBottom}px)`,
    ).toBeLessThanOrEqual(2);

    // ── Подписи дней: 7 штук, видны, не обрезаны ──
    expectDayLabels(metrics, '1440×900');

    // Сводка не теряется: тот же элемент, что мы мерили, озвучен словами.
    expect(
      metrics.ariaLabel,
      'у графика сохранён `aria-label` сводки (неделя + сегодня)',
    ).toMatch(/^Открытий за неделю: \d+, сегодня: \d+$/);
    await expect(
      section.getByRole('img'),
      'в виджете ровно одна сводка (`role="img"`)',
    ).toHaveCount(1);
  });

  test('график не ниже 96px на 1440×800, 1024×768, 768 и 390 и растёт при увеличении окна', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);
    const page = connectedPage;
    await openApp(page, DESKTOP, '/');

    const { chart } = weekWidget(page);
    await expect(chart, 'сводка графика на месте').toHaveAttribute(
      'aria-label',
      /^Открытий за неделю: \d+, сегодня: \d+$/,
      { timeout: 25_000 },
    );

    // ── Пол высоты держится на всех размерах из критериев ──
    // 1440×800 — компактный режим `short` (≤ 820px по высоте), 1024×768 — нижняя
    // граница `lg` (правая колонка ~201px), 768 и 390 — стек без рейла: виджет не
    // должен стать тоньше/ниже, чем был до задачи.
    const sizes = [
      { viewport: { width: 1440, height: 800 }, label: '1440×800' },
      { viewport: { width: 1024, height: 768 }, label: '1024×768' },
      { viewport: { width: 768, height: 1024 }, label: '768' },
      { viewport: { width: 390, height: 844 }, label: '390' },
    ] as const;

    for (const { viewport, label } of sizes) {
      await page.setViewportSize(viewport);
      const metrics = await expectChartHeightAtLeast(page, CHART_MIN_HEIGHT, label);
      expectDayLabels(metrics, label);
    }

    // ── Гибкость высоты: окно выше → график выше ──
    // Оба замера — в просторном режиме (без `short`), поэтому разница в высоте
    // окна уходит в график, а не в компактные отступы. Пол 96px на 1440×900 уже
    // проверен первым тестом, здесь важна именно разница: фиксированные 96px её
    // дать не могут.
    await page.setViewportSize({ width: 1440, height: 900 });
    const roomy = await expectChartHeightAtLeast(page, CHART_MIN_HEIGHT, '1440×900 (рост)');

    await page.setViewportSize({ width: 1440, height: 1000 });
    const taller = await expectChartHeightAtLeast(page, CHART_MIN_HEIGHT, '1440×1000 (рост)');

    expect(
      taller.chartHeight,
      `график растёт вместе с окном: 1440×1000 (${Math.round(taller.chartHeight)}px) выше 1440×900 (${Math.round(roomy.chartHeight)}px)`,
    ).toBeGreaterThan(roomy.chartHeight);
  });
});
