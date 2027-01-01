import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import * as frontTune from '../../apps/frontend/app/utils/theme-tune';

// Наборы вида из макета `/preview` в продукте (`tasks/todo/02_mockup_surfaces_tokens.md`,
// критерий 10). Задача перенесла «макетный» вид из `mock.css` в `main.css` как
// продуктовые токены и классы (без префикса `mock-`): заливку поверхностей и её
// плотность (`--surface-fill`, `--surface-fill-alpha`, `--surface-row-alpha`),
// холст (`--page-bg-tint`, `--wash-a/b`), узоры (`--pattern-opacity`, `pattern-*`),
// пять акцентов (`--accent-ink`, `--accent-solid`, `accent-*`) и четыре шрифта
// (`font-*`). Витрина `/design` показывает каждый набор образцом.
//
// Стиль — браузерный: суть задачи в вычисленных стилях, а не в бизнес-логике.
// Что покрыто:
//   1. дефолт без настроек («чистые темы»): `--surface-fill-alpha: 100%`,
//      `--pattern-opacity: 0`, `--surface-row-alpha` — 0.72 от плотности, на
//      `<html>` нет ни одного класса наборов, панель сплошная, с рамкой 1px и
//      без `backdrop-filter`;
//   2. плотность заливки: 100% — сплошная панель без размытия; 72% и 18% —
//      полупрозрачный фон и `blur(24px)` у панели, `blur(12px)` у строки
//      (класс `.surface-glass`, как его ставит витрина); отдельный кейс —
//      плотность доходит и до карточки (`UCard` = панель), поля ввода и селекта
//      (роль строки) на реальных экранах, а не только до классов витрины;
//   3. пять акцентов: класс `accent-<id>` на `<html>` задаёт `--accent-ink`,
//      `--accent-solid` и `--ui-primary`, и все три переключаются вместе с
//      акцентом (значения пяти акцентов различаются между собой); значения —
//      настоящие цвета для браузера (`oklch()`/`oklab()`/`rgb()`/hex), а не
//      неподставленный `var(...)` (шкалы Radix Colors — задача
//      `design_theme_palettes_refine`);
//   4. четыре шрифта: класс `font-<id>` на `<html>` меняет `--font-sans`, и
//      `getComputedStyle(document.body).fontFamily` содержит нужное семейство;
//   5. узор: слой `pattern-*` не перехватывает клики (`pointer-events: none` —
//      `elementFromPoint` в точке слоя достаётся контенту под ним), а при
//      `--pattern-opacity: 0` слой не рисуется вовсе;
//   6. `/` без настроек (вошедшим — дашборд «Сегодня», у гостя панелей нет):
//      те же дефолтные токены, панель с рамкой 1px и фоном из
//      `--surface-fill` — регрессия CSS-слоёв (когда утилита `text-primary` из
//      слоя перебивала unlayered-классы) не вернулась.
//
// ПОЧЕМУ так:
//   * значения токенов «разрешаются» в браузере, а не сравниваются с числами из
//     макета: пробник получает `background-color: var(--surface-fill)`, и тест
//     сравнивает панель с тем же цветом, что отдаёт токен. Поменяется токен —
//     проверка поедет за ним, а не упадёт на устаревшем hex;
//   * форматы цветов не «зашиты» одним: палитра Tailwind 4 отдаёт `oklch()`
//     (`--accent-ink` для teal = `oklch(51.1% 0.096 186.391)`), Nuxt UI может
//     отдать `var()`-цепочку до hex. Поэтому проверяется не конкретная функция,
//     а две вещи: (а) значение непустое и уже подставлено (нет `var(`), (б) всё
//     это — цвет *для браузера*: пробник красится значением и обязан дать
//     непрозрачный результат. Литерал `var(--accent-ink)` или мусор дадут
//     `rgba(0, 0, 0, 0)` — так проверка ловит «токен не подставился»;
//   * жёстко зафиксированы только числа из критериев задачи: 100% / 72% / 18%,
//     0.72 у строки, `blur(24px)`/`blur(12px)` и рамка 1px — это макет;
//   * у полупрозрачного фона проверяется альфа: `getComputedStyle` отдаёт
//     `color-mix(...)` уже разрешённым цветом, и его альфа-канал (rgba/slash-
//     запись/hex) читается маленьким парсером — так «полупрозрачный» проверяется
//     числом (0.72/0.18), а не «фон отличается от сплошного»;
//   * классы наборов ставим на `<html>` и снимаем в том же `page.evaluate`: панель
//     настроек (задача 03) будет делать ровно это, а витрина ставит классы только
//     на образцы, поэтому «включаемость через корень» проверяется явно;
//   * маркеры витрины (`[data-fill-density]`, `[data-pattern]`, `[data-accent]`,
//     `[data-font]`) — часть контракта витрины из задачи, по ним и ищем образцы;
//   * `/design` доступна без входа, поэтому первые пять кейсов идут гостем;
//     `/` открываем **вошедшим**: панели (`.surface-panel`) на главной есть
//     только у дашборда «Сегодня» (`today/Dashboard.vue`), гость видит прежнюю
//     публичную карточку без панелей — мерить было бы нечего (так же поступают
//     `design-surfaces.spec.ts` и `today-home.spec.ts`);
//   * `hideDevOverlay` здесь не нужен: раскладку и прокрутку не меряем,
//     а `getComputedStyle`/`elementFromPoint` от оверлея Nuxt DevTools не зависят;
//   * у каждого теста свой браузерный контекст (фикстура `connectedPage`),
//     поэтому классы на `<html>` и cookie не протекают между кейсами.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Пять акцентов макета (кружки в панели настроек, данные-маркер `[data-accent]`). */
const ACCENTS = ['indigo', 'teal', 'green', 'brown', 'orange'] as const;

/** Четыре шрифта-кандидата: класс `font-<id>` и семейство, которое он включает. */
const FONTS = [
  { id: 'rubik', family: 'Rubik' },
  { id: 'manrope', family: 'Manrope' },
  { id: 'nunito', family: 'Nunito Sans' },
  { id: 'jakarta', family: 'Plus Jakarta Sans' },
] as const;

/** Три плотности заливки витрины: значение ползунка и ожидаемая альфа фона. */
const DENSITIES = [
  { value: 100, alpha: 1 },
  { value: 72, alpha: 0.72 },
  { value: 18, alpha: 0.18 },
] as const;

/** Прозрачность узора, которую витрина ставит образцам (`showcasePatternOpacity`). */
const SHOWCASE_PATTERN_OPACITY = 0.35;

/** `--surface-row-alpha` — 0.72 от плотности (в макете строка легче панели). */
const ROW_ALPHA_RATIO = 0.72;

/** Префиксы классов наборов: без настроек на `<html>` их быть не должно. */
const SET_CLASS_PREFIXES = ['accent-', 'fill-', 'wash-', 'pattern-', 'font-'];

/**
 * Форматы, в которых браузер отдаёт вычисленный цвет токена.
 *
 * CSS с новыми токенами — это `oklch()`/`oklab()` (палитра Tailwind 4) и
 * `color(...)`; `color-mix()` браузер разрешает в один из них. Прежние
 * `rgb()/rgba()`/hex (`--color-brown-700`) тоже законны, поэтому список широкий:
 * он ловит не «правильную функцию», а «это вообще запись цвета».
 */
const COLOR_SYNTAX = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|^#[\da-f]{3,8}$/i;

/** Как браузер записывает «цвета нет»: столько даёт пробник с невалидным цветом. */
const NO_COLOR = 'rgba(0, 0, 0, 0)';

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

/** Витрина дизайн-системы: доступна без входа, образцы всех наборов — здесь. */
async function openDesign(page: Page) {
  await page.goto(`${BASE_URL}/design`);
  await expect(page.getByRole('main'), 'витрина /design открылась').toBeVisible({
    timeout: 20_000,
  });
  await waitForHydration(page);
  // Мышь в угол: иначе строка под курсором уже подсвечена `surface-hover`.
  await page.mouse.move(0, 0);
}

/**
 * `/` вошедшим (дашборд «Сегодня»).
 *
 * Гость на главной видит публичную карточку (`pages/index.vue`) — `.surface-panel`
 * там нет вовсе: панели живут только в дашборде `today/Dashboard.vue`. Поэтому
 * сначала вход, а `/` открываем уже с cookie (как `design-surfaces.spec.ts` и
 * `today-home.spec.ts`). Вход приземляет на `/admin`, поэтому главную открываем
 * отдельным переходом.
 */
async function openHome(page: Page) {
  await loginInBrowser(page);
  await page.goto(`${BASE_URL}/`);
  await waitForHydration(page);

  await expect(page.getByRole('main'), 'главная открылась').toBeVisible({ timeout: 25_000 });
  // Приветствие — единственный `h1` дашборда: ждём именно его, чтобы проверки
  // панелей не гонялись со скелетонами загрузки.
  await expect(
    page.getByRole('main').getByRole('heading', { level: 1 }),
    'на / отрисован дашборд «Сегодня» (вошедший)'
  ).toBeVisible({ timeout: 25_000 });
  await page.mouse.move(0, 0);
}

/** Вычисленное значение custom property на `<html>` (с подставленными `var()`). */
function rootToken(page: Page, name: string): Promise<string> {
  return page.evaluate(
    (token) => getComputedStyle(document.documentElement).getPropertyValue(token).trim(),
    name,
  );
}

/** Классы на `<html>` (тема + всё, что поставили наборы). */
function rootClasses(page: Page): Promise<string[]> {
  return page.evaluate(() => Array.from(document.documentElement.classList));
}

/**
 * Разрешить CSS-значение в цвет так, как его отдаёт браузер.
 *
 * Пробник вне потока получает `background-color: <значение>` и возвращает
 * вычисленную запись (`rgb(...)`, `oklab(...)`) — ту же, которой браузер
 * отвечает на вопрос «какого цвета панель». Принимает и `var(--token)`, и
 * готовую запись цвета (`oklch(...)`, `#rrggbb`) — второе нужно акцентам:
 * невалидное значение браузер отбрасывает, и пробник отвечает `NO_COLOR`.
 */
function resolveColor(page: Page, value: string): Promise<string> {
  return page.evaluate((cssValue) => {
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none';
    probe.style.backgroundColor = cssValue;
    document.body.appendChild(probe);
    const resolved = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return resolved;
  }, value);
}

/** Фон элемента (в записи браузера — без сравнения с ожидаемым форматом). */
function backgroundOf(locator: ReturnType<Page['locator']>): Promise<string> {
  return locator.evaluate((el) => getComputedStyle(el).backgroundColor);
}

/**
 * Альфа-канал цвета из `getComputedStyle`.
 *
 * Браузер отдаёт `color-mix(...)` уже разрешённым: сплошной цвет — `rgb()`,
 * `#rrggbb` или `oklab(...)` без альфы, полупрозрачный — `rgba()`,
 * `#rrggbbaa` или запись со `/ 0.18`. Все варианты разбираем, чтобы
 * «полупрозрачный» проверять числом, а не «отличается от сплошного».
 */
function alphaOf(color: string): number {
  const value = color.trim();
  if (value === 'transparent') return 0;

  if (value.startsWith('#')) {
    return value.length === 9 ? parseInt(value.slice(7, 9), 16) / 255 : 1;
  }

  // Современная запись: `oklab(...)`, `color(srgb ...)` — альфа после `/`.
  const slash = value.match(/\/\s*([\d.]+)(%?)\s*\)/);
  if (slash) {
    return slash[2] === '%' ? parseFloat(slash[1]) / 100 : parseFloat(slash[1]);
  }

  // Классическая запись: `rgb(r, g, b)` / `rgba(r, g, b, a)`.
  const legacy = value.match(/^rgba?\(([^)]+)\)$/);
  if (legacy) {
    const parts = legacy[1]!.split(/[,/]/).map((part) => part.trim());
    return parts.length === 4 ? parseFloat(parts[3]!) : 1;
  }

  return 1;
}

/* ───────────── группа включается только при `E2E_USE_BROWSER=true` ─────────────
   При `false` браузер не поднимается, и фикстура `connectedPage` сознательно
   бросает исключение (см. `e2e/fixtures.ts`), поэтому группа пропускается
   целиком: `test.skip` внутри теста не годится — фикстуры разрешаются раньше. */
const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/* ═══════════════════ 1. дефолт без настроек ═══════════════════ */

uiDescribe('Токены вида: дефолт «чистые темы» (UI)', () => {
  test('плотность 100%, узора нет, классов наборов на <html> нет, панель сплошная и без blur', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openDesign(page);

    // ── Токены плотности и узора ──
    expect(await rootToken(page, '--surface-fill-alpha'), 'заливка по умолчанию сплошная').toBe(
      '100%',
    );
    expect(
      parseFloat(await rootToken(page, '--pattern-opacity')),
      'узора по умолчанию нет (0)',
    ).toBe(0);

    // `--surface-row-alpha` считается от плотности: `calc(100% * 0.72)`.
    // `calc` в custom property не вычисляется до числа, поэтому разрешаем его
    // через `opacity` пробника — 0.72 и есть «строка на 72% от панели».
    const rowAlpha = await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;width:0;height:0;visibility:hidden;pointer-events:none';
      probe.style.opacity = 'var(--surface-row-alpha)';
      document.body.appendChild(probe);
      const value = getComputedStyle(probe).opacity;
      probe.remove();
      return Number(value);
    });
    expect(rowAlpha, '--surface-row-alpha = 0.72 от плотности').toBeCloseTo(ROW_ALPHA_RATIO, 2);

    // Цвет заливки по умолчанию — фон холста: вид не должен поменяться от переноса.
    const fill = await resolveColor(page, 'var(--surface-fill)');
    expect(fill, '--surface-fill разрешается в цвет').toMatch(/^(rgb|oklab|color|#)/);

    // ── Ничего не включено глобально ──
    const classes = await rootClasses(page);
    const setClasses = classes.filter((name) =>
      SET_CLASS_PREFIXES.some((prefix) => name.startsWith(prefix)),
    );
    expect(setClasses, `на <html> не должно быть классов наборов (есть: ${classes.join(' ')})`).toEqual(
      [],
    );

    // ── Панель-эталон витрины ──
    const panel = page.locator('main .surface-panel').first();
    await expect(panel, 'на витрине есть панель-эталон').toBeVisible();
    await expect(panel, 'рамку даёт border, а не ring').toHaveCSS('border-top-width', '1px');
    await expect(panel, 'при 100% размытия нет').toHaveCSS('backdrop-filter', 'none');
    expect(await backgroundOf(panel), 'фон панели — сплошной --surface-fill').toBe(fill);
    expect(
      alphaOf(await backgroundOf(panel)),
      'при плотности 100% фон панели непрозрачный',
    ).toBeCloseTo(1, 3);
  });
});

/* ═══════════════════ 2. плотность заливки ═══════════════════ */

uiDescribe('Токены вида: плотность заливки 100 / 72 / 18 (UI)', () => {
  test('100% — сплошная панель; 72% и 18% — полупрозрачный фон, blur(24px) у панели и blur(12px) у строки', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openDesign(page);

    const solidBackground = await backgroundOf(
      page.locator('[data-fill-density="100"] .surface-panel').first(),
    );

    for (const density of DENSITIES) {
      const sample = page.locator(`[data-fill-density="${density.value}"]`);
      await expect(sample, `образец плотности ${density.value}%`).toBeVisible();

      // Плотность на образце задана токеном (витрина ставит только переменные).
      const alphaToken = await sample.evaluate((el) =>
        getComputedStyle(el).getPropertyValue('--surface-fill-alpha').trim(),
      );
      expect(alphaToken, `--surface-fill-alpha на образце ${density.value}%`).toBe(
        `${density.value}%`,
      );

      const panel = sample.locator('.surface-panel').first();
      await expect(panel, `панель ${density.value}% видна`).toBeVisible();

      // ── Фон: сплошной при 100%, полупрозрачный ниже ──
      const panelBackground = await backgroundOf(panel);
      expect(
        alphaOf(panelBackground),
        `фон панели при ${density.value}% (${panelBackground})`,
      ).toBeCloseTo(density.alpha, 2);

      if (density.value === 100) {
        await expect(panel, 'при 100% панель без размытия').toHaveCSS('backdrop-filter', 'none');
        continue;
      }

      // Ниже 100% витрина включает `.surface-glass` на корне образца — он и
      // приносит размытие из макета: панель 24px, строка 12px.
      await expect(panel, `панель ${density.value}% — стекло blur(24px)`).toHaveCSS(
        'backdrop-filter',
        'blur(24px)',
      );

      const row = sample.locator('.surface-row').first();
      await expect(row, `строка ${density.value}% видна`).toBeVisible();
      await expect(row, `строка ${density.value}% — стекло blur(12px)`).toHaveCSS(
        'backdrop-filter',
        'blur(12px)',
      );
    }

    // Сплошная и «стеклянная» панели — разные цвета: 18% заметно прозрачнее.
    const glassBackground = await backgroundOf(
      page.locator('[data-fill-density="18"] .surface-panel').first(),
    );
    expect(glassBackground, 'заливка 18% отличается от сплошной').not.toBe(solidBackground);
  });

  test('плотность доходит до карточки, поля ввода и селекта на реальных экранах, а не только до surface-panel/row', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await loginInBrowser(page);

    /**
     * Включить стекло так, как это делает профиль вида (класс + переменная
     * на `<html>`), и дождаться конца `transition-colors`: у полей и кнопок
     * Nuxt UI фон меняется за 150мс, и мгновенный `getComputedStyle` отдал бы
     * ещё старый (сплошной) цвет.
     */
    const applyGlass = async () => {
      await page.evaluate(() => {
        const root = document.documentElement;
        root.classList.add('surface-glass');
        root.style.setProperty('--surface-fill-alpha', '18%');
      });
      await page.waitForTimeout(400);
    };

    // ── Карточка: тот же слой, что панель (24px, альфа плотности) ──
    await page.goto(`${BASE_URL}/reading`);
    await waitForHydration(page);
    const card = page.locator('[data-slot="root"]:has(> [data-slot="body"])').first();
    await expect(card, 'карточка книги или пустой библиотеки').toBeVisible({ timeout: 20_000 });
    await applyGlass();
    expect(
      alphaOf(await backgroundOf(card)),
      'фон карточки — плотность заливки (UCard = панель)',
    ).toBeCloseTo(0.18, 2);
    await expect(card, 'карточка при плотности <100% — стекло blur(24px)').toHaveCSS(
      'backdrop-filter',
      'blur(24px)',
    );

    // ── Поле и селект: роль строки (0.72 от плотности, 12px) ──
    await page.goto(`${BASE_URL}/dictionary`);
    await waitForHydration(page);
    await applyGlass();

    const expectedAlpha = 0.18 * ROW_ALPHA_RATIO;
    for (const [label, locator] of [
      ['поле поиска', page.locator('input[data-slot="base"]').first()],
      ['селект фильтра', page.locator('button[role="combobox"][data-slot="base"]').first()],
    ] as const) {
      await expect(locator, `${label} на /dictionary`).toBeVisible();
      expect(alphaOf(await backgroundOf(locator)), `${label}: альфа строки`).toBeCloseTo(
        expectedAlpha,
        2,
      );
      await expect(locator, `${label}: стекло blur(12px)`).toHaveCSS(
        'backdrop-filter',
        'blur(12px)',
      );
    }
  });
});

/* ═══════════════════ 3. пять акцентов ═══════════════════ */

uiDescribe('Токены вида: пять акцентов (UI)', () => {
  test('accent-<id> на <html> задаёт --accent-ink, --accent-solid и --ui-primary; у пяти акцентов они различаются', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openDesign(page);

    interface AccentTokens {
      accent: string;
      ink: string;
      solid: string;
      primary: string;
    }

    const accents: AccentTokens[] = [];

    for (const accent of ACCENTS) {
      // Ровно то, что будет делать панель настроек (задача 03): класс на корне.
      const tokens = await page.evaluate((accentId) => {
        const html = document.documentElement;
        for (const id of ['indigo', 'teal', 'green', 'brown', 'orange']) {
          html.classList.remove(`accent-${id}`);
        }
        html.classList.add(`accent-${accentId}`);

        const style = getComputedStyle(html);
        return {
          accent: accentId,
          ink: style.getPropertyValue('--accent-ink').trim(),
          solid: style.getPropertyValue('--accent-solid').trim(),
          primary: style.getPropertyValue('--ui-primary').trim(),
        };
      }, accent);

      accents.push(tokens);
    }

    // Снимаем класс за собой: дальнейшие проверки идут на дефолтном виде.
    await page.evaluate(() => {
      for (const id of ['indigo', 'teal', 'green', 'brown', 'orange']) {
        document.documentElement.classList.remove(`accent-${id}`);
      }
    });

    expect(accents.length, 'проверены все пять акцентов').toBe(ACCENTS.length);

    for (const tokens of accents) {
      const where = `accent-${tokens.accent}`;

      // Значение задано и уже подставлено (`var(--color-*)` разрешён): пустая
      // строка означала бы, что класс не дошёл, а `var(` — что не разрешился.
      for (const [token, value] of [
        ['--accent-ink', tokens.ink],
        ['--accent-solid', tokens.solid],
        ['--ui-primary', tokens.primary],
      ] as const) {
        expect(value, `${where}: ${token} задан`).not.toBe('');
        expect(value, `${where}: ${token} разрешён в цвет`).not.toContain('var(');
        // Запись цвета, а не конкретная функция: `oklch()`/`oklab()` (палитра
        // Tailwind 4) и `color(...)` равноправны с `rgb()`/hex.
        expect(value, `${where}: ${token} — запись цвета (${value})`).toMatch(COLOR_SYNTAX);
        // И главное: этим значением действительно красится элемент. Строка вида
        // `var(--accent-ink)` (не подставился) или мусор дали бы «цвета нет» —
        // так проверка не превращается в «формат ради формата».
        expect(
          await resolveColor(page, value),
          `${where}: ${token} браузер понимает как цвет (${value})`,
        ).not.toBe(NO_COLOR);
      }

      // «Твёрдая» ступень и мелкий текст — из акцента, а не из бренда:
      // у каждого акцента своя краска.
      expect(tokens.solid, `${where}: --accent-solid не пустой`).toBeTruthy();
    }

    // Акценты различаются между собой по всем трём токенам: иначе переключение
    // класса ничего бы не меняло.
    const unique = (values: string[]) => new Set(values).size;
    expect(
      unique(accents.map((tokens) => tokens.ink)),
      `--accent-ink уникален для каждого акцента (${accents.map((t) => t.ink).join(' | ')})`,
    ).toBe(ACCENTS.length);
    expect(
      unique(accents.map((tokens) => tokens.solid)),
      `--accent-solid уникален для каждого акцента (${accents.map((t) => t.solid).join(' | ')})`,
    ).toBe(ACCENTS.length);
    expect(
      unique(accents.map((tokens) => tokens.primary)),
      `--ui-primary уникален для каждого акцента (${accents.map((t) => t.primary).join(' | ')})`,
    ).toBe(ACCENTS.length);

    // Кружки-образцы витрины помечены `[data-accent]` — все пять на месте.
    for (const accent of ACCENTS) {
      await expect(
        page.locator(`[data-accent="${accent}"]`),
        `на витрине есть образец акцента ${accent}`,
      ).toHaveCount(1);
    }
  });
});

/* ═══════════════════ 4. четыре шрифта ═══════════════════ */

uiDescribe('Токены вида: четыре шрифта (UI)', () => {
  test('font-<id> на <html> меняет --font-sans и fontFamily у body', async ({ connectedPage }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openDesign(page);

    interface FontState {
      id: string;
      family: string;
      token: string;
    }

    const states: FontState[] = [];

    for (const font of FONTS) {
      const state = await page.evaluate((fontId) => {
        const html = document.documentElement;
        for (const id of ['rubik', 'manrope', 'nunito', 'jakarta']) {
          html.classList.remove(`font-${id}`);
        }
        html.classList.add(`font-${fontId}`);

        return {
          id: fontId,
          family: getComputedStyle(document.body).fontFamily,
          token: getComputedStyle(html).getPropertyValue('--font-sans').trim(),
        };
      }, font.id);

      states.push(state);
    }

    await page.evaluate(() => {
      for (const id of ['rubik', 'manrope', 'nunito', 'jakarta']) {
        document.documentElement.classList.remove(`font-${id}`);
      }
    });

    for (const [index, font] of FONTS.entries()) {
      const state = states[index]!;
      expect(state.token, `font-${font.id}: --font-sans переключён`).toContain(font.family);
      expect(
        state.family,
        `font-${font.id}: body рендерится семейством «${font.family}» (получено: ${state.family})`,
      ).toContain(font.family);
    }

    // Четыре разных шрифта — четыре разных стека: переключение реально работает.
    expect(
      new Set(states.map((state) => state.family)).size,
      `все четыре шрифта дают разный fontFamily (${states.map((s) => s.family).join(' | ')})`,
    ).toBe(FONTS.length);

    // Образцы витрины помечены `[data-font]`.
    for (const font of FONTS) {
      await expect(
        page.locator(`[data-font="${font.id}"]`),
        `на витрине есть образец шрифта ${font.id}`,
      ).toHaveCount(1);
    }
  });
});

/* ═══════════════════ 5. узор фона ═══════════════════ */

uiDescribe('Токены вида: узор фона (UI)', () => {
  test('слой pattern-* не перехватывает клики, а при --pattern-opacity: 0 не рисуется', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openDesign(page);

    // ── Образцы узора витрины: слой с `pointer-events: none` ──
    const layers = page.locator('[data-pattern]');
    await expect(layers, 'на витрине пять образцов узора').toHaveCount(5);

    const count = await layers.count();
    for (let index = 0; index < count; index += 1) {
      const layer = layers.nth(index);
      await layer.scrollIntoViewIfNeeded();
      await expect(layer, `слой #${index + 1} не перехватывает клики`).toHaveCSS(
        'pointer-events',
        'none',
      );

      const opacity = Number(await layer.evaluate((el) => getComputedStyle(el).opacity));
      expect(opacity, `слой #${index + 1}: прозрачность образца витрины`).toBeCloseTo(
        SHOWCASE_PATTERN_OPACITY,
        2,
      );

      // Клик в точке узора достаётся контенту под слоем: `elementFromPoint`
      // не видит слой с `pointer-events: none`.
      const box = await layer.boundingBox();
      expect(box, `слой #${index + 1} должен быть в кадре`).not.toBeNull();
      const hit = await page.evaluate(
        ({ x, y }) => {
          const el = document.elementFromPoint(x, y) as HTMLElement | null;
          return {
            tag: el?.tagName ?? 'none',
            inPatternLayer: Boolean(el?.closest('[data-pattern]')),
          };
        },
        { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 },
      );
      expect(hit.tag, `слой #${index + 1}: точка узора попала в кадр`).not.toBe('none');
      expect(hit.inPatternLayer, `слой #${index + 1}: клик уходит контенту под узором`).toBe(false);
    }

    // ── Дефолт продукта: `--pattern-opacity: 0` — слой не рисуется вообще ──
    // Собираем слой тем же классом, что и витрина, но без локальной
    // прозрачности: он должен получить 0 из корня и не перехватить клик.
    const zero = await page.evaluate(() => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;z-index:2147483647';

      const layer = document.createElement('div');
      layer.className = 'pattern pattern-dots';
      layer.style.cssText = 'position:absolute;inset:0';
      host.appendChild(layer);
      document.body.appendChild(host);

      const style = getComputedStyle(layer);
      const hit = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
      const result = {
        opacity: style.opacity,
        pointerEvents: style.pointerEvents,
        backgroundImage: style.backgroundImage,
        hitIsLayer: hit === layer,
        hitIsHost: hit === host,
        hitTag: (hit as HTMLElement | null)?.tagName ?? 'none',
      };

      host.remove();
      return result;
    });

    expect(parseFloat(zero.opacity), 'дефолт: --pattern-opacity 0 — слой не рисуется').toBe(0);
    expect(zero.pointerEvents, 'дефолт: слой не перехватывает клики').toBe('none');
    expect(zero.backgroundImage, 'узоры — градиенты, без картинок').toContain('gradient');
    expect(zero.hitTag, 'точка в кадре найдена').not.toBe('none');
    expect(zero.hitIsLayer, 'прозрачный слой не попадает под клик').toBe(false);
    expect(zero.hitIsHost, 'клик достаётся слою над контентом, а не узору').toBe(true);
  });
});

/* ═══════════════════ 6. дефолт на `/` ═══════════════════ */

// Кейс идёт **вошедшим**: панели на главной живут в дашборде «Сегодня»
// (`today/Dashboard.vue`); гостю `pages/index.vue` показывает прежнюю публичную
// карточку без `.surface-panel`, и проверять было бы нечего. Критерий задачи —
// «панель на рабочем экране с рамкой 1px и фоном из `--surface-fill`» —
// проверяется на реальной панели дашборда.

uiDescribe('Токены вида: главная без настроек (UI)', () => {
  test('/: классов наборов на <html> нет, панель с рамкой 1px и фоном --surface-fill без blur', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    await openHome(page);

    // ── Дефолтные токены те же, что на витрине ──
    expect(await rootToken(page, '--surface-fill-alpha'), '/ : заливка сплошная').toBe('100%');
    expect(
      parseFloat(await rootToken(page, '--pattern-opacity')),
      '/ : узора нет',
    ).toBe(0);

    const classes = await rootClasses(page);
    const setClasses = classes.filter((name) =>
      SET_CLASS_PREFIXES.some((prefix) => name.startsWith(prefix)),
    );
    expect(
      setClasses,
      `на / классы наборов не включаются глобально (есть: ${classes.join(' ')})`,
    ).toEqual([]);

    // ── Панели главной — тот же слой, что на витрине ──
    const panels = page.locator('main .surface-panel');
    const panelCount = await panels.count();
    expect(panelCount, 'на главной (дашборд «Сегодня») есть панели').toBeGreaterThan(0);

    const fill = await resolveColor(page, 'var(--surface-fill)');
    for (let index = 0; index < panelCount; index += 1) {
      const panel = panels.nth(index);
      const where = `/ : панель #${index + 1}`;
      await expect(panel, `${where}: рамка 1px (границу даёт border)`).toHaveCSS(
        'border-top-width',
        '1px',
      );
      await expect(panel, `${where}: при плотности 100% размытия нет`).toHaveCSS(
        'backdrop-filter',
        'none',
      );
      // Регрессия CSS-слоёв: unlayered-классы набора сильнее утилит из `@layer`,
      // иначе панель получила бы чужой фон/границу.
      expect(await backgroundOf(panel), `${where}: фон из --surface-fill`).toBe(fill);
    }
  });
});

/* ═══════════════ 7. все шесть палитр × две темы ═══════════════ */

/**
 * Замер контраста текста/плейсхолдера к эффективному фону (композит предков).
 *
 * Почему canvas: палитра Tailwind отдаёт `oklch()`, Nuxt UI — `color-mix()`,
 * а canvas принимает любой CSS-цвет и возвращает sRGB-байты — то, что видит
 * глаз. Фон собираем по цепочке предков (`source-over`), потому что панели при
 * «стекле» и строки полупрозрачные, а тело страницы тонировано палитрой.
 */
function paletteContrastProbe(target: ReturnType<Page['locator']>, pseudo: string | null = null) {
  return target.evaluate((el, pseudoSelector) => {
    interface Rgba {
      r: number;
      g: number;
      b: number;
      a: number;
    }

    const rgbaOf = (color: string): Rgba => {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return { r: r!, g: g!, b: b!, a: a! / 255 };
    };

    const over = (top: Rgba, bottom: Rgba): Rgba => {
      const alpha = top.a + bottom.a * (1 - top.a);
      const mix = (channelTop: number, channelBottom: number) =>
        alpha === 0 ? 0 : (channelTop * top.a + channelBottom * bottom.a * (1 - top.a)) / alpha;
      return {
        r: mix(top.r, bottom.r),
        g: mix(top.g, bottom.g),
        b: mix(top.b, bottom.b),
        a: alpha,
      };
    };

    const luminance = ({ r, g, b }: Rgba): number => {
      const channel = (value: number) => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };

    const contrast = (first: Rgba, second: Rgba): number => {
      const a = luminance(first);
      const b = luminance(second);
      const light = Math.max(a, b);
      const dark = Math.min(a, b);
      return (light + 0.05) / (dark + 0.05);
    };

    const layers: Rgba[] = [];
    for (let node: Element | null = el; node; node = node.parentElement) {
      layers.push(rgbaOf(getComputedStyle(node).backgroundColor));
    }
    let background: Rgba = { r: 255, g: 255, b: 255, a: 1 };
    for (const layer of layers.reverse()) background = over(layer, background);

    const style = getComputedStyle(el);
    const color = pseudoSelector ? getComputedStyle(el, pseudoSelector).color : style.color;
    if (!color) {
      throw new Error(
        `getComputedStyle не вернул цвет для ${pseudoSelector ?? 'текста'} — элемент не отрисован`,
      );
    }

    return {
      color,
      background: `rgb(${Math.round(background.r)}, ${Math.round(background.g)}, ${Math.round(background.b)})`,
      ratio: contrast(over(rgbaOf(color), background), background),
    };
  }, pseudo);
}

uiDescribe('Токены вида: все шесть палитр × две темы (UI)', () => {
  test('палитры: приглушённый текст и плейсхолдеры ≥ 4.5:1, без критичных axe и ошибок консоли', async ({
    connectedPage,
  }) => {
    test.setTimeout(300_000);
    const page = connectedPage;

    const consoleErrors: string[] = [];
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    // Витрина показывает все шесть палитр плиткой (источник — theme-tune).
    await openDesign(page);
    for (const paletteId of frontTune.PALETTES) {
      await expect(
        page.locator(`[data-palette="${paletteId}"]`),
        `на витрине есть плитка палитры ${paletteId}`,
      ).toHaveCount(1);
    }

    const MIN_CONTRAST = 4.5;

    for (const theme of ['light', 'dark'] as const) {
      const dark = theme === 'dark';
      await page.context().addCookies([{ name: 'nuxt-color-mode', value: theme, url: BASE_URL }]);
      await page.goto(`${BASE_URL}/design`);
      await expect(page.getByRole('main'), 'витрина /design открылась').toBeVisible({
        timeout: 20_000,
      });
      await waitForHydration(page);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.classList.contains('dark')), {
          timeout: 10_000,
          message: `тема «${theme}» применилась`,
        })
        .toBe(dark);

      for (const paletteId of frontTune.PALETTES) {
        const def = frontTune.PALETTE_DEFS[paletteId];
        const tune = {
          palette: paletteId,
          accent: def.accents[0]!,
          pattern: 'none',
          glass: false,
          glassAlpha: 72,
          font: 'rubik',
        };
        const classes = frontTune.tuneToHtmlClasses(tune, dark);
        const style = frontTune.tuneToInlineStyle(tune, dark);
        const backdrop = frontTune.tuneToBackdrop(tune, dark);

        await page.evaluate(
          ({ paletteTheme, paletteClasses, paletteStyle, tintClass }) => {
            const html = document.documentElement;
            html.className = [
              paletteTheme === 'dark' ? 'dark' : 'light',
              ...paletteClasses,
            ].join(' ');
            if (paletteStyle) html.setAttribute('style', paletteStyle);
            else html.removeAttribute('style');

            // Холст палитры — на `body`: так его видит и контрастный пробник,
            // и axe (в продукте тонировка лежит отдельным слоем под контентом).
            const body = document.body;
            for (const cls of Array.from(body.classList)) {
              if (cls === 'page-bg-tint' || cls.startsWith('wash-')) body.classList.remove(cls);
            }
            if (tintClass) {
              for (const cls of tintClass.split(/\s+/)) body.classList.add(cls);
            }
          },
          { paletteTheme: theme, paletteClasses: classes, paletteStyle: style, tintClass: backdrop.tintClass },
        );
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
            }),
        );

        const where = `${paletteId} / ${theme}`;

        // ── Приглушённый текст на панели — не ниже 4.5:1 ──
        const muted = page.locator('main .surface-panel p.text-muted').first();
        await expect(muted, `${where}: приглушённый текст на панели`).toBeVisible();
        const mutedProbe = await paletteContrastProbe(muted);
        expect(
          mutedProbe.ratio,
          `${where}: приглушённый текст — не ниже ${MIN_CONTRAST}:1 (${mutedProbe.ratio.toFixed(2)}:1, ${mutedProbe.color} на ${mutedProbe.background})`,
        ).toBeGreaterThanOrEqual(MIN_CONTRAST);

        // ── Плейсхолдер поля ввода — не ниже 4.5:1 ──
        const input = page.getByPlaceholder('не заполнено');
        await expect(input, `${where}: поле витрины «не заполнено»`).toBeVisible();
        await expect(input, `${where}: поле пустое`).toHaveValue('');
        const placeholderProbe = await paletteContrastProbe(input, '::placeholder');
        expect(
          placeholderProbe.ratio,
          `${where}: плейсхолдер — не ниже ${MIN_CONTRAST}:1 (${placeholderProbe.ratio.toFixed(2)}:1, ${placeholderProbe.color} на ${placeholderProbe.background})`,
        ).toBeGreaterThanOrEqual(MIN_CONTRAST);

        // ── Критичных нарушений axe нет ──
        const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
        const critical = results.violations.filter((violation) => violation.impact === 'critical');
        expect(
          critical.map((violation) => `${violation.id}: ${violation.help}`),
          `${where}: критичных нарушений axe нет`,
        ).toEqual([]);
      }
    }

    expect(consoleErrors, 'ошибок в консоли нет').toEqual([]);
  });
});
