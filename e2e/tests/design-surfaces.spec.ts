import { test, expect } from '../fixtures';
import type { Locator, Page } from '@playwright/test';

// Поверхности макета на всех экранах (`tasks/todo/02_design_surfaces_all_screens.md`).
//
// Правило, которое вводит задача: **панель экрана и карточка — один слой**. В макете
// нет серых «карточек на белом»: поверхность отделяется границей и световой гранью,
// а не заливкой. Поэтому `UCard` получил те же токены, что класс `.surface-panel`
// (радиус 28px, фон `--surface-panel-bg`, граница 1px, вместо внешней тени —
// внутренняя световая грань), ручные панели переведены на `.surface-panel`, строки —
// на `.surface-row` (16px), а подсветка наведения — на `.surface-hover` с отдельным
// токеном `--surface-hover-bg` (в тёмной теме `bg-elevated` совпадал с цветом панели,
// и строка не подсвечивалась вовсе).
//
// Стиль — браузерный: суть задачи в вычисленных стилях, а не в бизнес-логике.
// Что покрыто:
//   1. `UCard` — тот же слой, что панель: радиус 28px, фон панели (или мягкая
//      подложка у `variant="subtle"`), граница 1px, `boxShadow` совпадает с
//      `--surface-panel-ring` и состоит только из `inset`-слоёв (внешнего
//      ring/shadow-sm нет); в светлой теме панель не «серый остров» — её фон
//      равен фону холста и отличается от `--ui-bg-elevated`;
//   2. строка `.surface-row` — радиус 16px из токена, фон/граница из токенов;
//      `.surface-hover` в светлой теме подменяет фон на `--surface-hover-bg` и
//      возвращает его, когда мышь ушла;
//   3. тёмная тема: панель отличима от холста, `UCard` равен панели, ховер строки
//      тоже виден (фон строки и фон наведения — разные цвета);
//   4. рабочие экраны (`/`, `/cards`, `/dictionary`, `/progress`, `/chat`,
//      `/admin`, `/admin/files`): внутри панели нет «панели в панели», все
//      панели/строки/карточки держат токен, горизонтального скролла нет, а фон
//      `UCard` совпадает с фоном панели на `/`;
//   5. кнопки (`tasks/todo/pill_buttons.md`): у `UButton` полное скругление торцов
//      — `border-radius` не меньше половины высоты, то есть капсула, а иконочные
//      кнопки шапки — круги (ширина = высота). Проверяются «Продолжить» (`solid`),
//      «Карточки» (`outline`), кнопки темы и настроек вида (`ghost`, 36×36) и
//      профиль внизу рейла (`ghost` + `block`) — в светлой и тёмной теме.
//      Обратный инвариант там же: панель остаётся на `--radius-panel` (28px) и
//      пилюлей не становится.
//
// ПОЧЕМУ так:
//   * никаких hex/oklch в ожиданиях: значения токенов «разрешаются» в браузере
//     (`getComputedStyle` на одноразовом пробнике с `width: var(--radius-panel)`,
//     `background-color: var(--surface-panel-bg)`, `box-shadow: var(--surface-panel-ring)`).
//     Это и есть проверка «экран берёт вид из токенов, а не из своих классов»:
//     поменяется токен — тест поедет за ним, а не упадёт на устаревшем числе;
//   * жёстко зафиксированы только числа из критериев задачи (28 и 16): они —
//     часть макета, а не вычисление темы;
//   * `UCard` ищем структурно — `[data-slot="root"]:has(> [data-slot="body"])`
//     (так размечает `UCard` из Nuxt UI). По классам вида `rounded-[var(--radius-panel)]`
//     искать нельзя: тест тогда проверял бы реализацию конфига, а не вид;
//   * сравниваем цвета строками `getComputedStyle`, а не через `toHaveCSS`:
//     токены бывают `color-mix`/`oklch`, и нормализация форматов в ассерте
//     сравнивала бы разные записи одного цвета;
//   * на экранах с данными часть элементов появляется не всегда (`/dictionary`
//     с пустым словарём показывает карточку-заглушку вместо строк, `/progress`
//     без журнала — мягкую карточку). Поэтому в обходе экранов инвариант
//     проверяется на всех найденных элементах, а не на «ровно N штук»; пустоты,
//     которая сделала бы проверку бессмысленной, не допускается явными порогами
//     для `/cards` и `/dictionary`;
//   * каждый тест получает свежий контекст (`fixtures.ts`), поэтому гость
//     проверяется без сброса cookie, а тёмная тема — установкой cookie
//     `nuxt-color-mode` ДО первой загрузки: тогда тему отрисует уже SSR.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Радиусы из макета (`--radius-panel` / `--radius-row`). */
const PANEL_RADIUS = 28;
const ROW_RADIUS = 16;

/** Десктоп: на нём рейл развёрнут и видны все панели экранов. */
const DESKTOP = { width: 1440, height: 900 };

/** Телефон из критериев: на нём в шапке включаются иконочные кнопки поиска и меню. */
const MOBILE = { width: 390, height: 844 };

/**
 * Экраны, на которых вид поверхностей обязателен.
 *
 * `/cards`, `/dictionary`, `/progress`, `/chat` требуют входа; `/admin*` — админка
 * со своим лейаутом: она не перестраивается, но карточки получает те же самые.
 */
const SCREEN_PAGES: ReadonlyArray<{ path: string; label: string }> = [
  { path: '/', label: 'Дашборд' },
  { path: '/cards', label: 'Карточки' },
  { path: '/dictionary', label: 'Словарь' },
  { path: '/progress', label: 'Прогресс' },
  { path: '/chat', label: 'Занятия' },
  { path: '/admin', label: 'Админка' },
  { path: '/admin/files', label: 'Админка: файлы' },
];

/** Вычисленные стили, которые участвуют в проверках вида. */
interface SurfaceStyles {
  borderRadius: string;
  borderTopWidth: string;
  backgroundColor: string;
  boxShadow: string;
}

/** Значения токенов поверхности, разрешённые браузером в конкретной теме. */
interface SurfaceTokens {
  radiusPanel: number;
  radiusRow: number;
  panelBg: string;
  panelBorder: string;
  panelRing: string;
  rowBg: string;
  rowBorder: string;
  hoverBg: string;
  /** Фон холста (`--ui-bg`) — с ним сравниваем панель. */
  canvasBg: string;
  /** «Утопленная» подложка (`--ui-bg-elevated`) — её у панели быть не должно. */
  elevatedBg: string;
}

/* ───────────────────────── помощники ───────────────────────── */

/** Ждём гидрации Vue: до неё клики уходят мимо обработчиков (dev-рендер медленный). */
async function waitForHydration(page: Page) {
  await page.waitForFunction(() => Boolean((document.querySelector('#__nuxt') as any)?.__vue_app__));
}

/**
 * Ждём, пока экран перестанет быть «в скелетонах» и догрузит таблицы.
 *
 * `USkeleton` размечается `role="alert" aria-busy="true"`, а `UTable` на время
 * загрузки вешает `aria-busy="true"` на `<table>`. Ждать нужно и гидрацию
 * (иначе `ClientOnly` в `/admin` и `/admin/files` успевает перемонтировать
 * карточку из fallback-скелетонов в таблицу уже после первых замеров), и
 * окончание загрузки: `evaluateAll` по отсоединённому узлу возвращает пустые
 * строки `getComputedStyle`, и проверка панели падает на "" вместо "28px".
 */
async function waitForScreenContent(page: Page) {
  await waitForHydration(page);
  await expect(
    page.locator('main [aria-busy="true"]'),
    'экран догрузился: скелетонов и загружающихся таблиц не осталось',
  ).toHaveCount(0);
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
 * Карточки Nuxt UI (`UCard`) на странице.
 *
 * Разметка карточки: `div[data-slot="root"]` с дочерним `div[data-slot="body"]`
 * (или `header`/`footer`). Так `UCard` отличим от остальных компонентов, у которых
 * тоже есть `data-slot="root"` (прогресс, таблица, тулбар админки).
 */
function cardsOn(scope: Page | Locator): Locator {
  return scope.locator('[data-slot="root"]:has(> [data-slot="body"])');
}

/** Вычисленные стили элемента (цвета — как их сериализует браузер). */
function stylesOf(locator: Locator): Promise<SurfaceStyles> {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      borderRadius: style.borderRadius,
      borderTopWidth: style.borderTopWidth,
      backgroundColor: style.backgroundColor,
      boxShadow: style.boxShadow,
    };
  });
}

/** То же для набора элементов — одним обращением к странице. */
function stylesOfAll(locator: Locator): Promise<SurfaceStyles[]> {
  return locator.evaluateAll((elements) =>
    elements.map((el) => {
      const style = getComputedStyle(el);
      return {
        borderRadius: style.borderRadius,
        borderTopWidth: style.borderTopWidth,
        backgroundColor: style.backgroundColor,
        boxShadow: style.boxShadow,
      };
    }),
  );
}

/** Текущий фон элемента — для проверки ховера «до/после» (без учёта переходов). */
function backgroundColorOf(locator: Locator): Promise<string> {
  return locator.evaluate((el) => getComputedStyle(el).backgroundColor);
}

/**
 * Разрешает токены темы в реальные значения.
 *
 * Пробник — пустой `div` вне потока: пишем ему `width: var(--radius-panel)`,
 * `background-color: var(--surface-panel-bg)`, `box-shadow: var(--surface-panel-ring)`
 * и читаем вычисленное значение. Так `rem` превращается в px, а `color-mix`/`oklch`
 * — в ту самую запись, которой браузер потом отдаёт стиль настоящих элементов.
 */
async function resolveTokens(page: Page): Promise<SurfaceTokens> {
  return page.evaluate(() => {
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText =
      'position:fixed;top:0;left:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
    const probe = document.createElement('div');
    host.appendChild(probe);
    document.body.appendChild(host);

    const length = (value: string): number => {
      probe.style.cssText = `width:${value};height:0`;
      return parseFloat(getComputedStyle(probe).width);
    };
    const color = (value: string): string => {
      probe.style.cssText = `background-color:${value}`;
      return getComputedStyle(probe).backgroundColor;
    };
    const shadow = (value: string): string => {
      probe.style.cssText = `box-shadow:${value}`;
      return getComputedStyle(probe).boxShadow;
    };

    const tokens = {
      radiusPanel: length('var(--radius-panel)'),
      radiusRow: length('var(--radius-row)'),
      panelBg: color('var(--surface-panel-bg)'),
      panelBorder: color('var(--surface-panel-border)'),
      panelRing: shadow('var(--surface-panel-ring)'),
      rowBg: color('var(--surface-row-bg)'),
      rowBorder: color('var(--surface-row-border)'),
      hoverBg: color('var(--surface-hover-bg)'),
      canvasBg: color('var(--ui-bg)'),
      elevatedBg: color('var(--ui-bg-elevated)'),
    };

    host.remove();
    return tokens;
  });
}

/**
 * Внешние слои тени, которые реально что-то рисуют (не `inset` и не нулевые).
 *
 * Почему не «любой слой без inset»: Nuxt UI собирает фон карточки из Tailwind-
 * утилит, а `ring-0` (он обязателен, иначе внешнее кольцо остаётся поверх нашей
 * границы) оставляет в вычисленном `box-shadow` слой нулевого размера
 * (`<цвет> 0px 0px 0px 0px`). Такой слой невидим — это не тень, и падать на нём
 * тест не должен. Поэтому отбрасываем слои, у которых все смещения/радиусы — нули.
 *
 * Сначала вырезаем цветовые функции (`rgb(…)`, `oklch(…)`, `color(…)`): внутри них
 * есть запятые, и наивный `split(',')` разрезал бы один слой на несколько.
 */
function visibleOuterShadowLayers(shadow: string): string[] {
  if (!shadow || shadow === 'none') return [];
  return shadow
    .replace(/[a-z-]+\([^)]*\)/g, ' ')
    .split(',')
    .map((layer) => layer.trim())
    .filter((layer) => layer.length > 0 && !layer.includes('inset'))
    .filter((layer) => {
      const numbers = layer.match(/-?\d+(?:\.\d+)?/g) ?? [];
      return numbers.some((value) => Math.abs(parseFloat(value)) > 0);
    });
}

/* ───────────────────────── проверки вида ───────────────────────── */

/**
 * Инвариант панели: радиус из `--radius-panel`, граница 1px, фон из токена и
 * световая грань только внутри (`inset`), без внешней тени.
 */
async function expectPanelLook(locator: Locator, tokens: SurfaceTokens, where: string) {
  const style = await stylesOf(locator);

  expect(style.borderRadius, `${where}: радиус панели из --radius-panel`).toBe(
    `${tokens.radiusPanel}px`,
  );
  expect(style.borderTopWidth, `${where}: границу даёт border, а не ring`).toBe('1px');
  expect(style.backgroundColor, `${where}: фон панели из --surface-panel-bg`).toBe(tokens.panelBg);
  expect(style.boxShadow, `${where}: вместо внешней тени — --surface-panel-ring`).toContain(
    tokens.panelRing,
  );
  expect(
    visibleOuterShadowLayers(style.boxShadow),
    `${where}: внешней тени/ring быть не должно`,
  ).toEqual([]);
}

/**
 * Инвариант карточки: тот же слой, что панель, но фон — либо панельный (обычная
 * карточка), либо мягкая подложка (`variant="subtle"`; её смысл сохранён).
 */
async function expectCardLook(
  style: SurfaceStyles,
  tokens: SurfaceTokens,
  where: string,
  allowedBackgrounds: string[],
) {
  expect(style.borderRadius, `${where}: радиус карточки — как у панели`).toBe(
    `${tokens.radiusPanel}px`,
  );
  expect(style.borderTopWidth, `${where}: граница 1px`).toBe('1px');
  expect(style.boxShadow, `${where}: световая грань — как у панели`).toContain(tokens.panelRing);
  expect(
    visibleOuterShadowLayers(style.boxShadow),
    `${where}: внешней тени (ring/shadow-sm) у карточки нет`,
  ).toEqual([]);
  expect(
    allowedBackgrounds,
    `${where}: фон карточки (${style.backgroundColor}) должен быть панельным или мягким: ${allowedBackgrounds.join(' | ')}`,
  ).toContain(style.backgroundColor);
}

/* ───────────────── радиусы кнопок: «пилюля» и «круг» ───────────────── */

/**
 * Габариты элемента и радиусы четырёх его углов — в пикселях, как их посчитал браузер.
 *
 * Строку `border-radius` сравнивать нельзя: Tailwind 4 задаёт `rounded-full` как
 * `border-radius: calc(infinity * 1px)`, и Chromium отдаёт в `getComputedStyle`
 * предельное для float значение (`3.40282e+38px`), а не `9999px` третьей версии.
 * Поэтому инвариант формулируется числом: «каждый угол скруглён не меньше, чем на
 * половину высоты». Такая проверка принимает и огромное значение, и `50%`, и
 * кламп, которым браузер рисует капсулу, но по-прежнему падает на прежних 6px.
 */
interface RadiusReport {
  /** `border-radius` целиком — попадает в сообщения, чтобы падение было читаемым. */
  borderRadius: string;
  width: number;
  height: number;
  /** Наименьший из четырёх углов радиус по горизонтали (px). */
  minRadiusX: number;
  /** То же по вертикали (px). */
  minRadiusY: number;
}

function radiusReportOf(locator: Locator): Promise<RadiusReport> {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();

    /** Длина угла: проценты разрешаются от ширины (X) или высоты (Y). */
    const toPx = (raw: string, basis: number): number => {
      const value = parseFloat(raw);
      // `Infinitypx` и любая нечисловая запись — тем более полное скругление.
      if (!Number.isFinite(value)) return Number.POSITIVE_INFINITY;
      return raw.trim().endsWith('%') ? (value / 100) * basis : value;
    };

    // Угол записывается как `<x>` или `<x> <y>` (эллиптический радиус).
    const corner = (raw: string): { x: number; y: number } => {
      const [horizontal = '0px', vertical] = raw.trim().split(/\s+/);
      return {
        x: toPx(horizontal, rect.width),
        y: toPx(vertical ?? horizontal, rect.height),
      };
    };

    const corners = [
      style.borderTopLeftRadius,
      style.borderTopRightRadius,
      style.borderBottomRightRadius,
      style.borderBottomLeftRadius,
    ].map(corner);

    return {
      borderRadius: style.borderRadius,
      width: rect.width,
      height: rect.height,
      minRadiusX: Math.min(...corners.map((item) => item.x)),
      minRadiusY: Math.min(...corners.map((item) => item.y)),
    };
  });
}

/**
 * Инвариант «кнопка полностью скруглена»: каждый угол — не меньше половины высоты.
 *
 * Половина высоты, а не половина ширины: высота задаёт форму торца. У широкой
 * кнопки с иконкой и текстом это капсула, у иконочной 36×36 — круг (там ширина
 * равна высоте, и равенство проверяется отдельно). Допуск 0.5px — округление
 * при масштабировании, в прежние 6px (`rounded-md`) он не влезает.
 */
function expectFullRounding(report: RadiusReport, where: string) {
  expect(report.height, `${where}: у элемента нет высоты — мерить нечего`).toBeGreaterThan(0);

  const half = report.height / 2;
  expect(
    report.minRadiusY,
    `${where}: торец скруглён на половину высоты — border-radius: ${report.borderRadius}, высота ${Math.round(report.height)}px`,
  ).toBeGreaterThanOrEqual(half - 0.5);
  expect(
    report.minRadiusX,
    `${where}: скругление по горизонтали тоже не меньше половины высоты — капсула, а не «квадрат со скруглением» (border-radius: ${report.borderRadius})`,
  ).toBeGreaterThanOrEqual(half - 0.5);
}

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/* ═══════════════════ карточка = панель (светлая тема) ═══════════════════ */

uiDescribe('Поверхности: карточка — тот же слой, что панель (UI)', () => {
  test('UCard: радиус 28px, фон панели, грань только inset — как .surface-panel', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    // `/design` — витрина: там одновременно лежат и `.surface-panel` (эталон),
    // и обычная карточка, и `variant="subtle"`. Гостю страница доступна, поэтому
    // вид проверяется без входа.
    await page.goto(`${BASE_URL}/design`);
    await expect(page.getByRole('main')).toBeVisible({ timeout: 20_000 });
    await waitForHydration(page);
    await page.mouse.move(0, 0);

    const tokens = await resolveTokens(page);

    // Числа из критериев задачи: 28px панель, 16px строка.
    expect(tokens.radiusPanel, '--radius-panel — 28px (макет)').toBe(PANEL_RADIUS);
    expect(tokens.radiusRow, '--radius-row — 16px (макет)').toBe(ROW_RADIUS);
    expect(tokens.panelRing, 'у панели световая грань, а не внешняя тень').toContain('inset');
    expect(visibleOuterShadowLayers(tokens.panelRing), 'в токене панели только inset-слои').toEqual(
      [],
    );

    // ── Светлая тема: панель не «серый остров» ──
    // Её фон равен фону холста (в макете панель светлее/равна холсту и отделяется
    // границей), и это НЕ утопленная подложка `bg-elevated`.
    expect(tokens.panelBg, 'фон панели совпадает с фоном холста (--ui-bg)').toBe(tokens.canvasBg);
    expect(tokens.panelBg, 'панель — не bg-elevated: серых карточек на белом нет').not.toBe(
      tokens.elevatedBg,
    );

    // ── Эталон: живая панель на витрине ──
    const reference = page.locator('main .surface-panel').first();
    await expect(reference, 'на витрине есть эталонная панель').toBeVisible();
    await expectPanelLook(reference, tokens, '/design: .surface-panel');

    // Образец панели ничего не добавляет от себя — рисует ровно токен.
    const panelStyle = await stylesOf(reference);
    expect(panelStyle.boxShadow, 'панель-эталон рисует ровно --surface-panel-ring').toBe(
      tokens.panelRing,
    );

    // ── Карточки: радиус/граница/грань — как у панели ──
    const cards = cardsOn(page.getByRole('main'));
    const cardStyles = await stylesOfAll(cards);
    expect(cardStyles.length, 'на витрине есть образцы карточек').toBeGreaterThan(0);

    for (const [index, style] of cardStyles.entries()) {
      await expectCardLook(style, tokens, `/design: UCard #${index + 1}`, [
        tokens.panelBg,
        tokens.elevatedBg,
      ]);
    }

    // Обычная карточка — на панельном фоне (главное требование задачи),
    // акцентная (`variant="subtle"`) сохраняет мягкую подложку.
    expect(
      cardStyles.some((style) => style.backgroundColor === tokens.panelBg),
      'обычная UCard — на фоне панели',
    ).toBe(true);
    expect(
      cardStyles.some((style) => style.backgroundColor === tokens.elevatedBg),
      'variant="subtle" сохранил мягкую подложку',
    ).toBe(true);

    // ── Карточка и панель — один слой: те же числа, что у панели ──
    const outlineCard = cardStyles.find((style) => style.backgroundColor === tokens.panelBg)!;
    expect(outlineCard.borderRadius, 'радиус карточки = радиус панели').toBe(
      panelStyle.borderRadius,
    );
    expect(outlineCard.backgroundColor, 'фон карточки = фон панели').toBe(
      panelStyle.backgroundColor,
    );
    expect(outlineCard.boxShadow, 'грань карточки — та же, что у панели').toContain(
      panelStyle.boxShadow,
    );
    expect(
      visibleOuterShadowLayers(outlineCard.boxShadow),
      'внешней тени вокруг карточки нет',
    ).toEqual([]);
  });

  /* ═══════════════════ строка и её ховер ═══════════════════ */

  test('строка .surface-row — 16px, а .surface-hover меняет фон на токен и возвращает обратно', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    await page.goto(`${BASE_URL}/design`);
    await expect(page.getByRole('main')).toBeVisible({ timeout: 20_000 });
    await waitForHydration(page);

    const tokens = await resolveTokens(page);
    expect(tokens.radiusRow, '--radius-row — 16px (макет)').toBe(ROW_RADIUS);

    // Строка-ссылка витрины: `.surface-row` + `.surface-hover` в одном элементе —
    // она и есть образец «строка списка с наведением».
    const row = page.locator('main .surface-row.surface-hover').first();
    await expect(row, 'на витрине есть строка с ховером').toBeVisible();

    const rowStyle = await stylesOf(row);
    expect(rowStyle.borderRadius, 'радиус строки — 16px из --radius-row').toBe(
      `${tokens.radiusRow}px`,
    );
    expect(rowStyle.borderTopWidth, 'у строки своя граница 1px').toBe('1px');

    // Подсветка наведения — отдельный токен: он обязан отличаться от фона строки,
    // иначе ховер «есть, но не виден» (это и была болезнь `hover:bg-elevated/60`).
    expect(tokens.hoverBg, 'фон наведения отличается от фона строки').not.toBe(tokens.rowBg);

    await page.mouse.move(0, 0);
    await expect
      .poll(() => backgroundColorOf(row), { message: 'без наведения строка на --surface-row-bg' })
      .toBe(tokens.rowBg);

    await row.hover();
    await expect
      .poll(() => backgroundColorOf(row), { message: 'наведение красит строку в --surface-hover-bg' })
      .toBe(tokens.hoverBg);

    // Мышь ушла — подсветка снимается (переход 150мс, поэтому опрашиваем).
    await page.mouse.move(0, 0);
    await expect
      .poll(() => backgroundColorOf(row), { message: 'после ухода мыши фон строки прежний' })
      .toBe(tokens.rowBg);
  });
});

/* ═══════════════════ тёмная тема ═══════════════════ */

uiDescribe('Поверхности: тёмная тема (UI)', () => {
  test('панель светлее холста, UCard равен панели, ховер строки виден', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    // Cookie ставим ДО первой загрузки: тему отрисует уже SSR (без мигания и
    // рассинхрона при гидрации). Значение — то же, что пишет ThemeToggle.
    await page.context().addCookies([{ name: 'nuxt-color-mode', value: 'dark', url: BASE_URL }]);

    await page.goto(`${BASE_URL}/design`);
    await expect(page.getByRole('main')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('html'), 'тёмная тема применена к документу').toHaveClass(/dark/);
    await waitForHydration(page);
    await page.mouse.move(0, 0);

    const tokens = await resolveTokens(page);

    // ── Панель в тёмной теме — отдельная поверхность ──
    // `--surface-panel-bg` там slate-800, холст — slate-900: панель обязана
    // отличаться от холста, иначе она растворяется в фоне.
    expect(tokens.panelBg, 'в тёмной теме панель отличается от холста').not.toBe(tokens.canvasBg);
    expect(tokens.panelRing, 'грань остаётся внутренней').toContain('inset');
    expect(visibleOuterShadowLayers(tokens.panelRing), 'внешней тени в тёмной теме нет').toEqual(
      [],
    );

    const reference = page.locator('main .surface-panel').first();
    await expect(reference).toBeVisible();
    await expectPanelLook(reference, tokens, 'dark /design: .surface-panel');

    // ── Карточки: те же радиус/граница/грань, что у панели ──
    const cardStyles = await stylesOfAll(cardsOn(page.getByRole('main')));
    expect(cardStyles.length, 'на витрине есть образцы карточек').toBeGreaterThan(0);
    for (const [index, style] of cardStyles.entries()) {
      await expectCardLook(style, tokens, `dark /design: UCard #${index + 1}`, [
        tokens.panelBg,
        tokens.elevatedBg,
      ]);
    }
    expect(
      cardStyles.some((style) => style.backgroundColor === tokens.panelBg),
      'в тёмной теме обычная карточка — на фоне панели, а не на своём',
    ).toBe(true);

    // ── Ховер строки виден и в тёмной теме ──
    // Раньше строка подсвечивалась `bg-elevated`, который в тёмной теме совпадает
    // с цветом панели (slate-800) — наведения не было видно вообще.
    const row = page.locator('main .surface-row.surface-hover').first();
    await expect(row, 'на витрине есть строка с ховером').toBeVisible();
    expect(tokens.hoverBg, 'фон наведения отличается от фона строки и в тёмной теме').not.toBe(
      tokens.rowBg,
    );

    await expect
      .poll(() => backgroundColorOf(row), { message: 'без наведения строка на --surface-row-bg' })
      .toBe(tokens.rowBg);
    await row.hover();
    await expect
      .poll(() => backgroundColorOf(row), { message: 'наведение видно и в тёмной теме' })
      .toBe(tokens.hoverBg);
    await page.mouse.move(0, 0);
    await expect
      .poll(() => backgroundColorOf(row), { message: 'подсветка снимается' })
      .toBe(tokens.rowBg);
  });
});

/* ═══════════════════ рабочие экраны ═══════════════════ */

uiDescribe('Поверхности: рабочие экраны держат токен (UI)', () => {
  test('ни вложенных панелей, ни строк/карточек мимо токена, ни горизонтального скролла', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);
    const page = connectedPage;

    await page.setViewportSize(DESKTOP);
    await loginInBrowser(page);
    await waitForHydration(page);

    // Токены одинаковы на всех экранах (живут в `:root`) — берём их один раз.
    await page.goto(`${BASE_URL}/`);
    await expect(page.getByRole('main')).toBeVisible({ timeout: 20_000 });
    const tokens = await resolveTokens(page);

    /** Фон панели «Дашборд»: с ним сверяем карточки на остальных экранах. */
    let homePanelBg = '';
    /** Карточки `/cards` — смотрим их после обхода уже относительно панели «Дашборд». */
    let cardsPageCardStyles: SurfaceStyles[] = [];

    for (const { path, label } of SCREEN_PAGES) {
      await page.goto(`${BASE_URL}${path}`);
      await expect(page.getByRole('main'), `${label}: экран открылся`).toBeVisible({
        timeout: 25_000,
      });
      // Сначала дожидаемся гидрации и конца загрузки: иначе панели/строки
      // перемонтируются между `count()` и сбором computed-стилей.
      await waitForScreenContent(page);
      // Мышь уводим в угол: иначе строка под курсором уже подсвечена, и фон
      // `.surface-row` не совпадёт с токеном.
      await page.mouse.move(0, 0);

      // ── 1. «Панель в панели» без зазора не читается — такого быть не должно ──
      await expect(
        page.locator('.surface-panel .surface-panel'),
        `${label}: внутри панели не должно быть другой панели`,
      ).toHaveCount(0);

      // ── 2. Панели экрана ──
      const panels = page.locator('main .surface-panel');
      const panelCount = await panels.count();
      const panelStyles = await stylesOfAll(panels);
      for (const [index, style] of panelStyles.entries()) {
        expect(style.borderRadius, `${label}: панель #${index + 1} — радиус из токена`).toBe(
          `${tokens.radiusPanel}px`,
        );
        expect(style.borderTopWidth, `${label}: панель #${index + 1} — граница 1px`).toBe('1px');
        expect(style.backgroundColor, `${label}: панель #${index + 1} — фон из токена`).toBe(
          tokens.panelBg,
        );
        expect(style.boxShadow, `${label}: панель #${index + 1} — грань из токена`).toContain(
          tokens.panelRing,
        );
        expect(
          visibleOuterShadowLayers(style.boxShadow),
          `${label}: панель #${index + 1} — без внешней тени`,
        ).toEqual([]);
      }

      // Панель «Дашборд» — эталон для карточек других экранов (критерий задачи:
      // фон карточки совпадает с панелью на `/`).
      if (path === '/') {
        expect(panelCount, 'на «Дашборде» панели есть').toBeGreaterThan(0);
        homePanelBg = panelStyles[0]!.backgroundColor;
        expect(homePanelBg, 'панель на / — это токен --surface-panel-bg').toBe(tokens.panelBg);
      }

      // ── 3. Строки внутри панелей ──
      const rows = page.locator('main .surface-row');
      const rowStyles = await stylesOfAll(rows);
      for (const [index, style] of rowStyles.entries()) {
        expect(style.borderRadius, `${label}: строка #${index + 1} — радиус 16px`).toBe(
          `${tokens.radiusRow}px`,
        );
        expect(style.borderTopWidth, `${label}: строка #${index + 1} — своя граница 1px`).toBe('1px');
        expect(style.backgroundColor, `${label}: строка #${index + 1} — фон из токена`).toBe(
          tokens.rowBg,
        );
      }

      // ── 4. Карточки ──
      const cardStyles = await stylesOfAll(cardsOn(page.getByRole('main')));
      for (const [index, style] of cardStyles.entries()) {
        await expectCardLook(style, tokens, `${label}: UCard #${index + 1}`, [
          tokens.panelBg,
          tokens.elevatedBg,
        ]);
      }

      if (path === '/cards') cardsPageCardStyles = cardStyles;

      // ── 5. Проверка не должна стать пустой ──
      // `/cards` всегда показывает карточку (очередь или «На сегодня всё»),
      // `/dictionary` — строки слов или карточку-заглушку. Остальные экраны
      // зависят от данных, поэтому там достаточно «что-то нашлось».
      if (path === '/cards') {
        expect(cardStyles.length, `${label}: карточка повторения на месте`).toBeGreaterThan(0);
      }
      if (path === '/dictionary') {
        expect(
          cardStyles.length + rowStyles.length,
          `${label}: строка слова или карточка-заглушка`,
        ).toBeGreaterThan(0);
      }
      expect(
        panelCount + cardStyles.length + rowStyles.length,
        `${label}: поверхности на экране есть`,
      ).toBeGreaterThan(0);

      // ── 6. Ничего не поехало: горизонтального скролла нет ──
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(metrics.scrollWidth, `${label}: горизонтальное переполнение страницы`).toBeLessThanOrEqual(
        metrics.clientWidth + 1,
      );
    }

    // Главное требование задачи, адресно: карточка на `/cards` — того же цвета,
    // что панель «Дашборд» (один слой, а не серый остров сбоку).
    expect(homePanelBg, 'фон панели «Дашборд» получен').not.toBe('');
    expect(cardsPageCardStyles.length, '/cards: карточка повторения на месте').toBeGreaterThan(0);
    expect(
      cardsPageCardStyles.some((style) => style.backgroundColor === homePanelBg),
      'фон карточки на /cards = фон панели на /',
    ).toBe(true);
  });
});

/* ═══════════════ кнопки: полное скругление, поверхности — нет ═══════════════ */

// `tasks/todo/pill_buttons.md`: владелец попросил «кнопки продолжить, карточки и
// другие подобные сделать с полным скруглением». Правка одна — базовый слот
// `UButton` в `app.config.ts` (`rounded-full`), поэтому проверка идёт не по
// классам и не по экранам, а по вычисленной форме живых кнопок: торец скруглён
// на половину высоты, у иконочной кнопки 36×36 форма круглая.
//
// ПОЧЕМУ так:
//   * «полное скругление» — это про геометрию, а не про имя класса: сравниваем
//     `border-radius` с половиной `getBoundingClientRect().height`. Tailwind 4
//     отдаёт для `rounded-full` `calc(infinity * 1px)`, и Chromium сериализует это
//     как `3.40282e+38px` — строкой такое не поймать (см. `radiusReportOf`);
//   * проверяются все формы, на которые правка действует: `solid` («Продолжить»),
//     `outline` («Карточки»), `ghost` + иконка (`тема`, `настройки вида`) и
//     `ghost` + `block` (профиль в рейле). Если радиус снова начнут править
//     точечно на экране или на варианте, тест это увидит;
//   * обе темы: `border-radius` от темы не зависит, но иконочная кнопка темы —
//     единственный элемент, который переключает тему пользователю, поэтому
//     проверка «после переключения» заодно доказывает, что кнопка не потеряла
//     форму в тёмной теме (там у `ghost` видны границы);
//   * обратный инвариант — панель: тот же прогон падает, если «полное скругление»
//     начнут вешать не на кнопку, а на базовый `<button>`/поверхность. Радиус
//     панели сверяется с токеном `--radius-panel` (28px), а не с числом из кода,
//     и дополнительно проверяется, что он меньше половины высоты — то есть панель
//     не стала «таблеткой». Карточки держат те же 28px — это уже проверяет первый
//     тест файла, дублировать не нужно;
//   * вход в палитру на десктопе — не `UButton`, а свой `<button class="surface-row">`
//     (208×32, радиус строки 16px), поэтому в «иконочные кнопки шапки» он не
//     входит: иконочная кнопка поиска включается только ниже `md` и проверяется
//     отдельно на 390px. Если бы мы требовали пилюлю от поля поиска, тест
//     закреплял бы ошибку, а не инвариант;
//   * профиль в рейле ищем по доступному имени (`/^Меню профиля:/`) — так же, как
//     `shell-rail.spec.ts`: имя собирается из содержимого кнопки;
//   * стартовая тема задаётся cookie `nuxt-color-mode=light` до первой загрузки:
//     проверка идёт в обеих темах, и начинать надо из известного состояния, а не
//     из того, что решит `prefers-color-scheme` браузера. Тёмную включаем кнопкой
//     (путь пользователя), а не подменой cookie.

uiDescribe('Кнопки: полное скругление в обеих темах (UI)', () => {
  test('«Продолжить», «Карточки», иконочные кнопки шапки и профиль рейла — пилюля/круг; панель держит 28px', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);
    const page = connectedPage;

    await page.context().addCookies([{ name: 'nuxt-color-mode', value: 'light', url: BASE_URL }]);
    await page.setViewportSize(DESKTOP);
    await loginInBrowser(page);

    // «Дашборд» — экран, который владелец называл в задаче («кнопки продолжить»).
    await page.goto(`${BASE_URL}/`);
    await expect(page.getByRole('main')).toBeVisible({ timeout: 20_000 });
    await waitForHydration(page);
    // Приветствие — единственный `h1` главной: его появление означает, что панель
    // с кнопками уже отрисована (скелетоны нечего мерить).
    await expect(
      page.getByRole('main').getByRole('heading', { level: 1 }),
      'приветствие на «Дашборде» отрисовано',
    ).toBeVisible({ timeout: 25_000 });

    const main = page.getByRole('main');

    // Шапка оболочки, а не шапка раздела: опознаём её по входу в палитру команд
    // (`shell-rail.spec.ts` — там же подробности, почему по `aria-keyshortcuts`).
    const header = page
      .locator('header')
      .filter({ has: page.locator('[aria-keyshortcuts="Meta+K"]') });

    // Подпись кнопки темы описывает действие и меняется после переключения —
    // поэтому локатор по обеим формулировкам.
    const themeButton = header.getByRole('button', { name: /Включить (тёмную|светлую) тему/ });
    const settingsButton = header.getByRole('button', { name: 'Настройки вида', exact: true });

    const continueButton = main.getByRole('link', { name: 'Продолжить' });
    const cardsButton = main.getByRole('link', { name: 'Карточки', exact: true });
    const profileButton = page
      .locator('#app-rail')
      .getByRole('button', { name: /^Меню профиля:/ });

    /** Иконочная кнопка — круг: ширина равна высоте (36×36, `size="lg"`). */
    async function expectRoundIconButton(locator: Locator, where: string) {
      const report = await radiusReportOf(locator);
      expectFullRounding(report, where);
      expect(
        Math.round(report.width),
        `${where}: иконочная кнопка круглая — ширина равна высоте (${Math.round(report.width)}×${Math.round(report.height)})`,
      ).toBe(Math.round(report.height));
    }

    /** Весь инвариант в текущей теме: имя темы уходит в сообщения проверок. */
    async function expectPillsIn(theme: string) {
      await expect(continueButton, `${theme}: кнопка «Продолжить» на месте`).toBeVisible();

      // ── Текстовые кнопки: разные варианты — одна форма ──
      expectFullRounding(await radiusReportOf(continueButton), `${theme}: «Продолжить» (solid)`);
      expectFullRounding(await radiusReportOf(cardsButton), `${theme}: «Карточки» (outline)`);

      // ── Иконочные кнопки шапки: круг, а не «квадрат со скруглением» ──
      await expect(themeButton, `${theme}: кнопка темы в шапке`).toBeVisible();
      await expectRoundIconButton(themeButton, `${theme}: кнопка темы (ghost, 36×36)`);
      await expectRoundIconButton(
        settingsButton,
        `${theme}: кнопка «Настройки вида» (ghost, 36×36)`,
      );

      // ── Профиль внизу рейла: `ghost` + `block` (кнопка во всю ширину) ──
      await expect(profileButton, `${theme}: профиль внизу рейла доступен`).toBeVisible();
      expectFullRounding(
        await radiusReportOf(profileButton),
        `${theme}: профиль в рейле (ghost + block)`,
      );

      // ── Обратный инвариант: поверхность не кнопка ──
      // Ждём, что «полное скругление» не уехало на общий `<button>` или в слой
      // поверхностей: панель приветствия держит радиус токена и «таблеткой» не стала.
      const tokens = await resolveTokens(page);
      const panel = main.locator('.surface-panel').first();
      await expect(panel, `${theme}: панель приветствия на месте`).toBeVisible();
      const panelReport = await radiusReportOf(panel);
      expect(panelReport.borderRadius, `${theme}: панель держит радиус --radius-panel (28px)`).toBe(
        `${tokens.radiusPanel}px`,
      );
      expect(
        panelReport.height,
        `${theme}: панель выше двух радиусов — проверка «не пилюля» осмысленна`,
      ).toBeGreaterThan(tokens.radiusPanel * 2);
      expect(
        panelReport.minRadiusY,
        `${theme}: панель не стала пилюлей — вертикальный радиус меньше половины высоты`,
      ).toBeLessThan(panelReport.height / 2);
      expect(
        panelReport.minRadiusX,
        `${theme}: панель не стала пилюлей — горизонтальный радиус меньше половины высоты`,
      ).toBeLessThan(panelReport.height / 2);
    }

    // ── Светлая тема (стартовая) ──
    await expect(page.locator('html'), 'старт — светлая тема').not.toHaveClass(/dark/);
    await expectPillsIn('светлая тема');

    // ── Переключение кнопкой темы: тёмная тема ──
    await themeButton.click();
    await expect(page.locator('html'), 'кнопка темы включает тёмную тему').toHaveClass(/dark/);
    await expectPillsIn('тёмная тема');

    // ── Иконочные кнопки шапки на телефоне: поиск и «бургер» ──
    // На десктопе поиск — поле 208×32 (свой `<button>` со стилем строки, не
    // `UButton`), поэтому иконочная кнопка поиска включается только ниже `md`.
    // Ресайз, а не новая загрузка: тема и состояние страницы сохраняются.
    await page.setViewportSize(MOBILE);

    const searchIcon = header.getByRole('button', { name: 'Найти', exact: true });
    await expect(searchIcon, 'на 390 поиск — иконочная кнопка в шапке').toBeVisible();
    await expectRoundIconButton(searchIcon, 'тёмная тема, 390px: иконочная кнопка поиска');

    const railToggle = page.locator('[aria-controls="app-rail"]');
    await expect(railToggle, 'на 390 «бургер» меню виден').toBeVisible();
    await expectRoundIconButton(railToggle, 'тёмная тема, 390px: «бургер» меню');
  });
});
