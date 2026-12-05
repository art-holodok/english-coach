import { test, expect } from '../fixtures';
import type { Locator, Page } from '@playwright/test';
import axios from 'axios';

// Оболочка приложения: верхняя шапка убрана, рейл живёт в трёх состояниях
// (`tasks/todo/shell_rail_states.md`).
//
// Стиль — браузерный: проверяется раскладка (ширина рейла в px), поведение
// hover/focus у зоны раскрытия и клавиатурные входы (Tab/Enter, ⌘K/Ctrl+K).
// axios нужен для одного запроса — чтобы увидеть SSR-разметку целиком (что
// состояние рейла приходит с сервера, а не дорисовывается после гидрации).
//
// Что покрыто:
//   1. дефолт — рейл развёрнут (240px, «остров» с отступом 20px), верхней шапки нет, контент от верха,
//      горизонтального скролла нет, «Найти»/профиль/тема — в рейле (тема 36×36
//      с русской подписью);
//   2. шеврон `[data-rail-toggle]` → «иконки» (64px), подписи уходят в `sr-only`
//      (доступные имена остаются), состояние лежит в cookie `shell_rail` и
//      приезжает уже с SSR после reload;
//   3. «Скрыть» → `hidden` (0px, `visibility: hidden`), у левого края 12px зона:
//      наведение проявляет кнопку раскрытия, уход мыши её убирает, клик по ней
//      раскрывает рейл и переносит фокус на шеврон;
//   4. Tab без мыши доводит до кнопки раскрытия (`focus-visible` её проявляет),
//      Enter раскрывает рейл и переводит фокус на шеврон;
//   5. «Найти» в рейле и Ctrl+K открывают одну и ту же палитру (⌘K здесь —
//      переключатель: то же сочетание закрывает и открывает её снова);
//   6. на 390 полоса ≤ 44px без названия раздела, гамбургер открывает drawer,
//      который всегда развёрнут (240px) — cookie состояния на `<lg` не влияет.
//   7. виджет «Активность за неделю» живёт только на главной: в остальных разделах
//      оболочки его нет (`week_activity_home_only`), а шапка виджета — одна строка
//      (строки «Сегодня: N» больше нет: число за сегодня — в `aria-label` графика),
//      и в рейле (`layouts/app.vue`) виджета тоже нет.
//
// ПОЧЕМУ так:
//   * ширина меряется через `toHaveCSS('width')`, а не `boundingBox()`: у рейла
//     `transition-[width]` 200мс, а `toHaveCSS` опрашивает до совпадения;
//   * hover проверяется движениями мыши к левому краю (`mouse.move(6, …)`):
//     `opacity-0` для Playwright — «видимый» элемент, поэтому `toBeVisible()`
//     тут ничего не доказывает, а `opacity` различает состояния честно;
//   * Tab не «прибит» к номеру остановки (в оболочку могут добавить элементы):
//     тест жмёт Tab до 8 раз и проверяет, что среди остановок есть кнопка
//     раскрытия, — это и есть требование «достижима клавиатурой»;
//   * cookie `shell_rail` ставится/читается через контекст Playwright: она не
//     httpOnly (`useCookie`), поэтому видна и серверу, и тесту;
//   * SSR-разметку забираем axios'ом с `proxy: false`: в шелле агента заданы
//     http(s)_proxy, и запрос к localhost через них получает 503 от гейтвея;
//     cookie контекста (включая httpOnly `auth_token`) передаём заголовком;
//   * каждый тест получает СВЕЖИЙ контекст (фикстура `connectedPage`), поэтому
//     cookie от предыдущего теста не протекает: дефолт проверяется на чистом
//     состоянии без сбросов.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Ширины рейла по макету `/preview`: «остров» 240px, иконки 64px, скрыт 0px. */
const RAIL_EXPANDED = 240;
const RAIL_ICONS = 64;
const RAIL_HIDDEN = 0;

/** Десктоп (lg+ активен) и телефон из критериев (390). */
const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

/** Подпись кнопки раскрытия в скрытом состоянии (`aria-label`). */
const REVEAL_LABEL = 'Показать меню';

type RailState = 'expanded' | 'icons' | 'hidden';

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
 * Войти и открыть раздел внутри оболочки (`/`).
 *
 * Вход администратора приземляет на `/admin` — там свой лейаут без рейла
 * разделов. Рейл живёт в `layouts/app.vue`, поэтому идём на `/`: middleware
 * `shell` подключает оболочку для вошедшего.
 */
async function openApp(page: Page, viewport: { width: number; height: number } = DESKTOP) {
  await page.setViewportSize(viewport);
  await loginInBrowser(page);
  await page.goto(`${BASE_URL}/`);
  await waitForHydration(page);
  await expect(page.getByRole('navigation', { name: 'Разделы приложения' })).toBeVisible({
    timeout: 20_000,
  });
}

/** Рейл — единственный `aside` с id; его ширину и видимость и проверяем. */
function railOf(page: Page): Locator {
  return page.locator('#app-rail');
}

/** Выставить состояние рейла ДО первой загрузки страницы (проверка SSR). */
async function setRailCookie(page: Page, value: RailState) {
  await page.context().addCookies([{ name: 'shell_rail', value, url: BASE_URL }]);
}

/** Текущее значение cookie `shell_rail` (undefined — cookie ещё не записана). */
async function railCookieValue(page: Page): Promise<string | undefined> {
  const cookies = await page.context().cookies();
  return cookies.find((cookie) => cookie.name === 'shell_rail')?.value;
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

/**
 * Палитра команд — диалог по доступному имени (заголовок `UModal` «Команды
 * приложения»), а не по одной роли.
 *
 * `getByRole('dialog')` без имени в dev-режиме ловит ещё и панель онбординга
 * Nuxt DevTools (`.devframes-onboard-panel` с `role="dialog"`): она висит в DOM
 * всегда и прячется не через `display: none`, а через `display: block`
 * + `opacity: 0`, поэтому для Playwright она «видима». Из-за неё проверка
 * «Ctrl+K закрыл палитру» не могла пройти в принципе — даже когда палитра
 * действительно закрывалась (та же грабля описана в `dictionary.spec.ts`).
 */
function paletteDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: 'Команды приложения' });
}

/** Куда сейчас смотрит клавиатурный фокус — так проверяем порядок табуляции. */
async function focusedLabel(page: Page): Promise<string> {
  return page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    return active?.getAttribute('aria-label') ?? active?.textContent?.trim() ?? '(без имени)';
  });
}

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/* ═══════════════════════ состояния рейла (UI) ═══════════════════════ */

uiDescribe('Оболочка: рейл в трёх состояниях (UI)', () => {
  test('по умолчанию рейл развёрнут (240px), верхней шапки нет, горизонтального скролла нет', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openApp(page);

    const rail = railOf(page);
    await expect(rail, 'по умолчанию рейл развёрнут').toHaveCSS('width', `${RAIL_EXPANDED}px`);

    // Верхней шапки на lg+ больше нет: первый элемент колонки — сама страница,
    // название раздела показывается один раз (в `h1` контента).
    await expect(page.locator('header'), 'шапки в оболочке быть не должно').toHaveCount(0);

    const mainBox = await page.getByRole('main').boundingBox();
    expect(mainBox, 'main должен быть виден').not.toBeNull();
    expect(Math.round(mainBox!.y), 'контент начинается от верха (только отступ 24px)')
      .toBeLessThanOrEqual(32);

    // Рейл — «остров»: 20px от верхнего края (макет /preview), не на всю высоту вплотную.
    const railBox = await rail.boundingBox();
    expect(railBox, 'рейл должен быть виден').not.toBeNull();
    expect(Math.round(railBox!.y), 'рейл начинается с отступом 20px от верха').toBe(20);
    expect(Math.round(railBox!.x), 'рейл с отступом 20px от левого края').toBe(20);
    expect(Math.round(railBox!.width)).toBe(RAIL_EXPANDED);

    // Горизонтального скролла нет.
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(metrics.scrollWidth, 'горизонтальное переполнение страницы').toBeLessThanOrEqual(
      metrics.clientWidth + 1,
    );

    // nav сохраняет доступное имя — на него опираются остальные спеки.
    const nav = page.getByRole('navigation', { name: 'Разделы приложения' });
    await expect(nav.getByRole('link', { name: 'Занятия', exact: true })).toBeVisible();

    // «Найти», профиль и тема переехали в рейл.
    await expect(
      rail.getByRole('button', { name: 'Найти', exact: true }),
      'вход в палитру — в рейле, с ярлыком ⌘K',
    ).toHaveAttribute('aria-keyshortcuts', 'Meta+K');
    await expect(rail.getByRole('button', { name: /^Меню профиля:/ })).toBeVisible();

    // ThemeToggle остаётся 36×36 и с русской подписью (DESIGN.md §5).
    const themeToggle = rail.getByRole('button', { name: /Включить (тёмную|светлую) тему/ });
    const themeBox = await themeToggle.boundingBox();
    expect(themeBox, 'переключатель темы должен быть в рейле').not.toBeNull();
    expect(Math.round(themeBox!.width), 'зона клика темы').toBe(36);
    expect(Math.round(themeBox!.height), 'зона клика темы').toBe(36);
  });

  test('шеврон переключает рейл в «иконки» (64px), состояние переживает reload и приходит с SSR', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openApp(page);

    const rail = railOf(page);
    const toggle = page.locator('[data-rail-toggle]');

    await expect(toggle, 'шеврон вверху рейла').toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle).toHaveAttribute('aria-controls', 'app-rail');
    await expect(toggle).toHaveAccessibleName(/свернуть/i);

    await toggle.click();

    // ── Состояние «иконки»: 64px, подписи в sr-only, имена сохраняются ──
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveAccessibleName(/развернуть/i);
    await expect(rail, 'в состоянии «иконки» ширина 64px').toHaveCSS('width', `${RAIL_ICONS}px`);

    const nav = page.getByRole('navigation', { name: 'Разделы приложения' });
    const chatLink = nav.getByRole('link', { name: 'Занятия', exact: true });
    await expect(
      chatLink,
      'пункт рейла остаётся доступным по имени (подпись в sr-only)',
    ).toBeVisible();

    // Подпись остаётся в DOM, но визуально сжата до 1px (`sr-only`) — иначе
    // пункт терял бы доступное имя (`label-content-name-mismatch`).
    const labelBox = await chatLink.locator('span', { hasText: 'Занятия' }).boundingBox();
    expect(labelBox, 'подпись пункта должна остаться в DOM').not.toBeNull();
    expect(Math.round(labelBox!.width), 'визуально подпись спрятана (sr-only)').toBeLessThanOrEqual(2);

    // ── Состояние запоминается в cookie ──
    await expect.poll(() => railCookieValue(page), { timeout: 10_000 }).toBe('icons');

    // ── Reload: ширина та же, и это SSR-разметка, а не эффект после гидрации ──
    await page.reload();
    await waitForHydration(page);
    await expect(rail, 'состояние из cookie должно пережить перезагрузку').toHaveCSS(
      'width',
      `${RAIL_ICONS}px`,
    );

    // SSR: сервер отдал `aside` уже с классом нужного состояния — без мигания
    // и hydration mismatch.
    const asideTag = /<aside[^>]*id="app-rail"[^>]*>/.exec(await fetchServerHtml(page))?.[0] ?? '';
    expect(asideTag, 'SSR должен отрисовать рейл с id=app-rail').not.toBe('');
    expect(asideTag, 'SSR должен отрендерить рейл в состоянии «иконки»').toContain('lg:w-16');
  });

  test('«Скрыть» уводит рейл в hidden (0px), кнопка раскрытия появляется по наведению к левому краю', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openApp(page);

    const rail = railOf(page);
    await rail.getByRole('button', { name: 'Скрыть', exact: true }).click();

    // ── Скрытое состояние: ширина 0 и никакой мёртвой полосы ──
    await expect(rail, 'скрытый рейл занимает 0px').toHaveCSS('width', `${RAIL_HIDDEN}px`);
    await expect(rail, 'невидимые пункты не должны ловить Tab и клики').toHaveCSS(
      'visibility',
      'hidden',
    );
    await expect.poll(() => railCookieValue(page), { timeout: 10_000 }).toBe('hidden');

    const reveal = page.getByRole('button', { name: REVEAL_LABEL });
    await expect(reveal, 'в скрытом состоянии есть кнопка раскрытия').toHaveCount(1);

    const viewport = page.viewportSize()!;
    const middleY = Math.round(viewport.height / 2);
    const middleX = Math.round(viewport.width / 2);

    // Мышь в стороне от края — кнопка не видна (opacity, но остаётся в DOM и в Tab).
    await page.mouse.move(middleX, middleY);
    await expect(reveal).toHaveCSS('opacity', '0');

    // Наведение к левому краю (зона 12px) проявляет кнопку 36×36.
    await page.mouse.move(6, middleY);
    await expect(reveal, 'наведение к левому краю проявляет кнопку').toHaveCSS('opacity', '1');
    const revealBox = await reveal.boundingBox();
    expect(revealBox, 'кнопка раскрытия должна быть видна').not.toBeNull();
    expect(Math.round(revealBox!.width), 'кнопка раскрытия 36×36').toBe(36);
    expect(Math.round(revealBox!.height), 'кнопка раскрытия 36×36').toBe(36);

    // Мышь ушла — кнопка исчезла.
    await page.mouse.move(middleX, middleY);
    await expect(reveal, 'кнопка исчезает, когда мышь ушла').toHaveCSS('opacity', '0');

    // Возвращаемся и раскрываем рейл кнопкой из зоны.
    await page.mouse.move(6, middleY);
    await expect(reveal).toHaveCSS('opacity', '1');
    await reveal.click();

    await expect(rail, 'кнопка раскрытия возвращает развёрнутый рейл').toHaveCSS(
      'width',
      `${RAIL_EXPANDED}px`,
    );
    await expect.poll(() => railCookieValue(page), { timeout: 10_000 }).toBe('expanded');
    await expect(
      page.locator('[data-rail-toggle]'),
      'фокус переезжает на шеврон: зона раскрытия исчезла из DOM',
    ).toBeFocused();
  });

  test('скрытый рейл открывается с клавиатуры: Tab доводит до кнопки, Enter раскрывает', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    await page.setViewportSize(DESKTOP);
    await loginInBrowser(page);
    // Cookie выставляем ДО загрузки страницы: SSR сразу отрисует скрытый рейл,
    // и Tab начнёт с чистого состояния без мышиных событий.
    await setRailCookie(page, 'hidden');
    await page.goto(`${BASE_URL}/`);
    await waitForHydration(page);

    const rail = railOf(page);
    await expect(rail, 'SSR отдал скрытый рейл').toHaveCSS('width', `${RAIL_HIDDEN}px`);

    // Пункты скрытого рейла недоступны (visibility: hidden), поэтому первая же
    // остановка табуляции должна быть кнопкой раскрытия.
    const visited: string[] = [];
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await page.keyboard.press('Tab');
      const label = await focusedLabel(page);
      visited.push(label);
      if (label === REVEAL_LABEL) break;
    }

    expect(visited, `остановки Tab: ${visited.join(' → ')}`).toContain(REVEAL_LABEL);

    const reveal = page.getByRole('button', { name: REVEAL_LABEL });
    await expect(reveal).toBeFocused();
    // `focus-visible` проявляет кнопку: мышь не участвовала вообще.
    await expect(reveal, 'focus-visible делает кнопку видимой').toHaveCSS('opacity', '1');

    await page.keyboard.press('Enter');

    await expect(rail, 'Enter раскрывает рейл').toHaveCSS('width', `${RAIL_EXPANDED}px`);
    await expect(
      page.locator('[data-rail-toggle]'),
      'после раскрытия фокус на шевроне — Tab не начинается сначала',
    ).toBeFocused();
    await expect.poll(() => railCookieValue(page), { timeout: 10_000 }).toBe('expanded');
  });

  test('«Найти» в рейле и Ctrl+K открывают одну и ту же палитру', async ({ connectedPage }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openApp(page);

    const rail = railOf(page);
    const searchButton = rail.getByRole('button', { name: 'Найти', exact: true });
    const dialog = paletteDialog(page);
    const paletteInput = page.getByPlaceholder('Раздел или действие');

    // Видимый вход в палитру (требование DESIGN.md §3 «Клавиатура»).
    await expect(searchButton).toHaveAttribute('aria-keyshortcuts', 'Meta+K');

    await searchButton.click();
    await expect(dialog, 'кнопка «Найти» открывает палитру').toBeVisible();
    await expect(paletteInput).toBeVisible();

    // ⌘K: в Nuxt UI `meta_k` на не-Mac — это Ctrl+K, и это тот же
    // переключатель (`defineShortcuts(meta_k)` + `usingInput: true`), поэтому
    // второе нажатие закрывает палитру — даже когда фокус в её поле поиска.
    await page.keyboard.press('Control+k');
    await expect(dialog, 'Ctrl+K закрывает палитру').toBeHidden();

    await page.keyboard.press('Control+k');
    await expect(dialog, 'Ctrl+K открывает ту же палитру').toBeVisible();
    await expect(paletteInput).toBeVisible();
  });
});

/* ═══════════════════════ мобильная полоса и drawer ═══════════════════════ */

uiDescribe('Оболочка: мобильная полоса и drawer (UI, 390px)', () => {
  test('полоса ≤ 44px без названия раздела, гамбургер открывает drawer 240px — cookie не влияет', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    await page.setViewportSize(MOBILE);
    await loginInBrowser(page);
    // Состояние рейла на `<lg` не действует: drawer всегда развёрнут.
    await setRailCookie(page, 'hidden');
    await page.goto(`${BASE_URL}/`);
    await waitForHydration(page);

    const hamburger = page.getByRole('button', { name: 'Открыть меню' });
    const bar = hamburger.locator('xpath=..');

    await expect(bar, 'мобильная полоса на месте').toBeVisible();
    const barBox = await bar.boundingBox();
    expect(barBox, 'полоса должна быть видна').not.toBeNull();
    expect(Math.round(barBox!.height), 'мобильная полоса не выше 44px').toBeLessThanOrEqual(44);

    // Названия раздела в полосе нет: оно одно — в `h1` контента.
    await expect(bar.getByText('Сегодня'), 'названия раздела в полосе быть не должно').toHaveCount(0);
    await expect(bar.locator('h1, [role="heading"]')).toHaveCount(0);

    // В полосе три цели: меню, поиск и аватар профиля 36×36.
    await expect(bar.getByRole('button', { name: 'Найти', exact: true })).toBeVisible();
    const profileTrigger = bar.getByRole('button', { name: /^Меню профиля:/ });
    const profileBox = await profileTrigger.boundingBox();
    expect(profileBox, 'аватар профиля в полосе').not.toBeNull();
    expect(Math.round(profileBox!.width), 'аватар 36×36').toBe(36);
    expect(Math.round(profileBox!.height), 'аватар 36×36').toBe(36);

    const rail = railOf(page);
    await expect(rail, 'закрытый drawer спрятан').toBeHidden();

    // ── Гамбургер открывает drawer: всегда развёрнутый, 240px ──
    await expect(hamburger).toHaveAttribute('aria-expanded', 'false');
    await expect(hamburger).toHaveAttribute('aria-controls', 'app-rail');
    await hamburger.click();
    await expect(rail, 'гамбургер открывает drawer').toBeVisible();
    await expect(
      rail,
      'drawer всегда развёрнут: cookie hidden на <lg не действует',
    ).toHaveCSS('width', `${RAIL_EXPANDED}px`);
    await expect(hamburger).toHaveAttribute('aria-expanded', 'true');

    const nav = page.getByRole('navigation', { name: 'Разделы приложения' });
    const chatLink = nav.getByRole('link', { name: 'Занятия', exact: true });
    await expect(chatLink).toBeVisible();
    const labelBox = await chatLink.locator('span', { hasText: 'Занятия' }).boundingBox();
    expect(labelBox, 'подпись пункта в drawer').not.toBeNull();
    expect(Math.round(labelBox!.width), 'в мобильном drawer подписи видны').toBeGreaterThan(8);

    // «Скрыть» — управление состояния только для `lg+` (`max-lg:hidden`).
    await expect(
      rail.locator('button').filter({ hasText: 'Скрыть' }),
      'в мобильном drawer кнопки «Скрыть» не видно',
    ).toBeHidden();

    // Esc закрывает drawer.
    await page.keyboard.press('Escape');
    await expect(rail, 'Esc закрывает drawer').toBeHidden();
    await expect(hamburger).toHaveAttribute('aria-expanded', 'false');
  });
});

/* ═══════════════════ виджет недели только на главной ═══════════════════ */

/**
 * Разделы оболочки, где виджета недели быть не должно (`week_activity_home_only`).
 * `/design` и `/preview` сюда не входят осознанно: это витрины вида со своим
 * лейаутом и статичным макетом, там `h2` «Активность за неделю» — часть
 * демонстрации, а не живой виджет.
 */
const SHELL_PAGES_WITHOUT_WIDGET = ['/chat', '/cards', '/reading', '/dictionary', '/progress'];

uiDescribe('Оболочка: «Активность за неделю» только на «Сегодня» (UI)', () => {
  test('виджет есть на / и отсутствует в рабочих разделах, шапка — одна строка', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openApp(page);

    const widgetTitle = page.getByRole('heading', { name: 'Активность за неделю', level: 2 });

    // ── Главная: виджет на месте, ровно один ──
    await expect(widgetTitle, 'на «Сегодня» виджет должен быть').toBeVisible();
    await expect(widgetTitle, 'виджет недели должен быть один').toHaveCount(1);

    // Раньше виджет жил в `layouts/app.vue` (`<aside class="shrink-0 xl:w-72">`) и
    // потому был на всех страницах оболочки. Теперь его в лейауте нет вообще —
    // проверяем это отдельно, чтобы регресс поймался и на главной.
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
