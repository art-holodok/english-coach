import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';

// Название раздела живёт в шапке оболочки; в контенте — скрытый `h1` и описание
// (`tasks/todo/section_remove_visible_title.md`, DESIGN.md §4).
//
// Стиль — браузерный (DOM) + один API-запрос: сам инвариант заголовков живёт в
// разметке и во вкладке, поэтому проверяется в браузере (`connectedPage`), а
// бренд берётся из `GET /api/branding` — он настраивается в проде
// (`BRAND_TITLE`) и хардкодить «English Coach» нельзя.
//
// Что покрыто:
//   1. в каждом из пяти разделов ровно один `h1`, его имя — название раздела,
//      но визуально он скрыт (`sr-only`): первый видимый текст раздела — абзац
//      описание, а не название (владелец: «убери название раздела внутри
//      раздела — оставь только описание»). Кнопки действий раздела остались в
//      шапке и не уехали вместе с `h1`;
//   2. `document.title` каждого раздела — «<Раздел> · <бренд>», все пять
//      заголовков разные; на клиентском переходе (рейл → «Карточки») title
//      обновляется так же — это отдельный сценарий для unhead: `title` ставят и
//      `useBranding()` (лейаут), и страница, поэтому важно, что при переходе
//      побеждает именно страница, а не бренд;
//   3. на 390 описание не обрезано и не наезжает на кнопки действий, а контент
//      не шире `<main>` — снятие видимого `h1` не должно «схлопнуть» шапку.
//
// ПОЧЕМУ так:
//   * `toBeVisible()` на `h1` больше НЕ годится и не является проверкой: текст,
//     скрытый утилитой `sr-only`, остаётся в дереве доступности (иначе пострадал
//     бы скринридер) и продолжает считаться видимым для Playwright — бокс у него
//     ненулевой (1×1). Поэтому «визуальную скрытость» меряем геометрией: бокс
//     `h1` не больше 1.5px по каждой стороне;
//   * «первый видимый текст» считаем обходом текстовых узлов `<main>` с отбросом
//     невидимых предков (`sr-only` с `clip`, `display:none`,
//     `visibility:hidden`). `innerText`/`textContent` всей страницы для этого не
//     годятся: `sr-only` не выбрасывается из `innerText`, и проверка стала бы
//     тавтологией;
//   * пиксельный ритм (16px до контента) и размеры шрифта здесь не меряем — это
//     `scripts/design-check.mjs` и визуальные эталоны (`design-visual.spec.ts`).
//     e2e держит инвариант «один заголовок, он скрыт, и описание — первый текст»;
//   * отсутствие метки «Раздел» ловим структурой, а не поиском по тексту всей
//     страницы: слово «Раздел» осталось в `aria-label` рейла («Разделы
//     приложения») и в подсказках будущих пунктов, поэтому смотрим только
//     `header` вокруг `h1`: там ровно один `p`, и он не равен названию раздела и
//     не «Раздел»;
//   * ожидаемый title собираем из `/branding`, повторяя дефолт `useBranding()`
//     для пустого бренда, — иначе тест сломается на первом же деплое с другим
//     `BRAND_TITLE`;
//   * axios идёт с `proxy: false`: в шелле агента заданы http(s)_proxy, и
//     запрос к localhost через них получает 503 от гейтвея;
//   * вложенные экраны (`/reading/:id`, `/chat/:id`, `/progress/drill/:topic`)
//     не трогаем: там `h1` — название книги/занятия/темы, а не раздела, и его
//     title требует подготовленных данных (загрузка книги, сессия с LLM).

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

/** Дефолт `useBranding()`, если бренд не настроен (`BRAND_TITLE` пуст). */
const DEFAULT_BRAND = 'VibeSetup UI';

/** Телефонная ширина из `DESIGN.md`/критериев задачи. */
const MOBILE = { width: 390, height: 844 };

// UI-часть включается только при `E2E_USE_BROWSER=true` (`e2e/.env`): при `false`
// браузер не поднимается, и фикстура `connectedPage` сознательно бросает
// исключение (см. `e2e/fixtures.ts`). Поэтому группа пропускается целиком
// через `describe.skip` — `test.skip` внутри теста не годится: фикстуры
// разрешаются ещё до проверки условия.
const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/**
 * Пять разделов приложения: путь, название раздела (оно же текст скрытого `h1`)
 * и кнопка действия в шапке раздела (`null` — действий нет).
 *
 * Роль кнопки указана явно: `UButton` с `@click` — это `<button>`, а `UButton`
 * с `to` (прогресс → «К занятиям») рендерится ссылкой.
 */
const SECTIONS = [
  { path: '/reading', title: 'Чтение', action: null },
  {
    path: '/chat',
    title: 'Занятия',
    action: { role: 'button', name: 'Настройки профиля' } as const,
  },
  { path: '/cards', title: 'Карточки', action: null },
  {
    path: '/dictionary',
    title: 'Словарь',
    action: { role: 'button', name: 'Добавить слово' } as const,
  },
  {
    path: '/progress',
    title: 'Прогресс',
    action: { role: 'link', name: 'К занятиям' } as const,
  },
] as const;

/** Приводит текст к сравнимому виду: одиночные пробелы, без краёв. */
function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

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
 * Бренд из `GET /api/branding` — то же, что кладёт в title `useBranding()`.
 *
 * Пустой/отсутствующий бренд заменяем дефолтом `useBranding()`, иначе ожидание
 * расходится с реальной вкладкой при незаданном `BRAND_TITLE`.
 */
async function fetchBrandTitle(): Promise<string> {
  const res = await axios.get('/branding', API);
  expect(res.status, 'GET /api/branding должен отдавать брендинг').toBe(200);

  const title = typeof res.data?.title === 'string' ? res.data.title.trim() : '';
  return title || DEFAULT_BRAND;
}

/** Шапка раздела: ближайший `<header>` вокруг `h1` (там же описание и кнопки). */
function sectionHeader(page: Page) {
  return page.locator('h1').first().locator('xpath=ancestor::header[1]');
}

/** Геометрия элемента — своя, а не `boundingBox()`: `null` у неё значит «не отрисован». */
function measure(element: ReturnType<Page['locator']>) {
  return element.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
}

/**
 * Первый видимый текст внутри `<main>` (в порядке документа).
 *
 * Обходим текстовые узлы и отбрасываем всё, чего не видно глазами: `sr-only`
 * (бокс 1×1 + `clip: rect(0,0,0,0)`), `display:none`, `visibility:hidden`,
 * `clip-path: inset(50%)`. Возвращаем `innerText` ближайшего блочного предка —
 * так первая фраза приходит целиком, а не обрывком текстового узла.
 *
 * `innerText`/`textContent` всего `<main>` здесь не годятся: скрытый `h1` из
 * `innerText` не исчезает (это не `display:none`), и проверка «первый текст —
 * описание» стала бы тавтологией.
 */
function firstVisibleTextInMain(page: Page): Promise<string> {
  return page.getByRole('main').evaluate((main) => {
    const isVisible = (element: Element): boolean => {
      const style = window.getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden') return false;

      const rect = element.getBoundingClientRect();
      // `sr-only`: бокс 1×1, текст обрезан — глазами его нет.
      if (rect.width <= 1 && rect.height <= 1) return false;

      const clip = style.getPropertyValue('clip');
      if (/^rect\(\s*0(px)?[\s,]+0(px)?[\s,]+0(px)?[\s,]+0(px)?\s*\)$/.test(clip)) return false;

      const clipPath = style.getPropertyValue('clip-path');
      if (clipPath.includes('inset(50%')) return false;

      return true;
    };

    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue?.trim()) return NodeFilter.FILTER_REJECT;
        const tag = node.parentElement?.tagName ?? '';
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent) continue;

      let visible = true;
      for (let el: Element | null = parent; el && el !== main; el = el.parentElement) {
        if (!isVisible(el)) {
          visible = false;
          break;
        }
      }
      if (!visible) continue;

      const block = parent.closest('p, h1, h2, h3, h4, h5, h6, li, button, a') ?? parent;
      return (block as HTMLElement).innerText.replace(/\s+/g, ' ').trim();
    }

    return '';
  });
}

uiDescribe('Название раздела — только в шапке оболочки (DESIGN.md §4)', () => {
  test('в каждом разделе ровно один h1 (визуально скрыт), первый видимый текст — описание', async ({
    connectedPage,
  }) => {
    // Первый заход в dev-режиме компилируется Vite — пять разделов идут подряд.
    test.setTimeout(180_000);

    const page = connectedPage;
    await loginInBrowser(page);

    for (const section of SECTIONS) {
      await test.step(`${section.path} — «${section.title}» скрыт, описание видно`, async () => {
        await page.goto(`${BASE_URL}${section.path}`);

        const main = page.getByRole('main');
        await expect(main, 'раздел отрисовался').toBeVisible({ timeout: 20_000 });

        // Ровно один `h1` на странице. Он остался ради структуры заголовков
        // (страница без `h1` — регресс доступности), но визуально скрыт.
        const h1 = page.getByRole('heading', { level: 1 });
        await expect(h1, 'на странице должен быть ровно один h1').toHaveCount(1, {
          timeout: 20_000,
        });
        await expect(h1, `h1 — название раздела «${section.title}»`).toHaveAccessibleName(
          section.title,
        );

        // Визуальная скрытость = бокс 1×1 (`sr-only`). `toBeVisible()` тут не
        // проверка: скрытый текст остаётся в дереве доступности и для Playwright
        // «видим» (бокс ненулевой).
        const h1Box = await measure(h1);
        expect(
          h1Box.width,
          `h1 «${section.title}» должен быть визуально скрыт (ширина ${h1Box.width}px)`,
        ).toBeLessThanOrEqual(1.5);
        expect(
          h1Box.height,
          `h1 «${section.title}» должен быть визуально скрыт (высота ${h1Box.height}px)`,
        ).toBeLessThanOrEqual(1.5);

        // Заголовок живёт в шапке раздела — там же описание и кнопки действий.
        const header = sectionHeader(page);
        await expect(header, 'h1 должен лежать в <header> раздела').toHaveCount(1);

        // Описание — единственный абзац в шапке. Метка-надзаголовок «Раздел»
        // добавляла второй `<p>` над `h1` — именно её когда-то убрали.
        const description = header.locator('p');
        await expect(
          description,
          'в шапке раздела должен быть один абзац — описание',
        ).toHaveCount(1);
        await expect(description, 'описание видимо — это первый текст раздела').toBeVisible();

        const descriptionText = normalize(await description.innerText());
        expect(
          descriptionText.length,
          `описание раздела «${section.title}» должно быть содержательным`,
        ).toBeGreaterThan(20);
        expect(descriptionText, 'метки-надзаголовка «Раздел» нет').not.toBe('Раздел');
        expect(
          descriptionText.startsWith(section.title),
          `описание не должно начинаться с названия раздела (дубль): «${descriptionText}»`,
        ).toBe(false);

        // Первый видимый текст `<main>` — именно описание. Если бы название
        // осталось видимым (крупный `h1` или абзац-дубль), здесь оказалось бы оно.
        const firstVisible = await firstVisibleTextInMain(page);
        expect(
          firstVisible,
          `первый видимый текст «${section.path}» — описание, а не название раздела`,
        ).toBe(descriptionText);

        // Кнопки действий остались на месте: снимали название, а не шапку.
        if (section.action) {
          await expect(
            header.getByRole(section.action.role, { name: section.action.name }),
            `кнопка «${section.action.name}» в шапке раздела`,
          ).toBeVisible();
        }
      });
    }
  });

  test('title вкладки — «<Раздел> · <бренд>», включая клиентский переход', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);

    const page = connectedPage;
    const brand = await fetchBrandTitle();
    await loginInBrowser(page);

    const titles: string[] = [];
    for (const section of SECTIONS) {
      await test.step(`${section.path} — title «${section.title} · ${brand}»`, async () => {
        await page.goto(`${BASE_URL}${section.path}`);

        const expected = `${section.title} · ${brand}`;
        // `toHaveTitle` опрашивает до совпадения: на клиентской гидрации title
        // пересобирает unhead, и нам нужен итоговый, а не только SSR-снимок.
        await expect(page).toHaveTitle(expected, { timeout: 20_000 });
        titles.push(expected);
      });
    }

    // Каждый раздел отличим по вкладке: title не «схлопнулся» в один бренд.
    expect(new Set(titles).size, 'у каждого раздела свой title').toBe(SECTIONS.length);

    // Клиентский переход (рейл, без полной перезагрузки): `title` ставят и
    // лейаут (`useBranding()`), и страница — выигрывать должна страница.
    // `h1` раздела скрыт (`sr-only`), поэтому ждём его в состоянии `attached`,
    // а не `visible`.
    await page.goto(`${BASE_URL}/reading`);
    await page
      .getByRole('heading', { level: 1, name: 'Чтение' })
      .waitFor({ state: 'attached', timeout: 20_000 });
    await waitForHydration(page);

    const rail = page.getByRole('navigation', { name: 'Разделы приложения' });
    await rail.getByRole('link', { name: 'Карточки', exact: true }).click();
    await page.waitForURL(/\/cards$/, { timeout: 15_000 });

    // Заголовок «Карточки» в разметке уже есть, а видимый первый текст —
    // описание: разметка не «залипла» на предыдущем разделе.
    await expect(
      page.getByRole('heading', { level: 1, name: 'Карточки' }),
      'после клиентского перехода в разметке h1 «Карточки»',
    ).toHaveCount(1, { timeout: 20_000 });
    await expect(page).toHaveTitle(`Карточки · ${brand}`);
  });

  test('на 390 описание не обрезано, кнопки действий не наезжают на текст, горизонтального скролла нет', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);

    const page = connectedPage;
    await page.setViewportSize(MOBILE);
    await loginInBrowser(page);

    for (const section of SECTIONS) {
      await test.step(`${section.path} на 390`, async () => {
        await page.goto(`${BASE_URL}${section.path}`);

        const main = page.getByRole('main');
        await expect(main, 'раздел отрисовался').toBeVisible({ timeout: 20_000 });
        await page
          .getByRole('heading', { level: 1 })
          .waitFor({ state: 'attached', timeout: 20_000 });

        const description = sectionHeader(page).locator('p').first();
        await expect(description, `описание «${section.title}» видно на 390`).toBeVisible();

        // Описание переносится и укладывается в экран: без видимого `h1` оно
        // начинается с верхнего края, и «схлопнуться» в ноль ему нельзя.
        const textBox = await measure(description);
        expect(textBox.width, 'описание занимает ширину колонки, а не схлопнулось').toBeGreaterThan(
          100,
        );
        expect(textBox.x, 'описание начинается в пределах экрана').toBeGreaterThanOrEqual(0);
        expect(
          textBox.x + textBox.width,
          `описание «${section.title}» не вылезает за правый край`,
        ).toBeLessThanOrEqual(MOBILE.width + 1);

        if (section.action) {
          const action = sectionHeader(page).getByRole(section.action.role, {
            name: section.action.name,
          });
          await expect(action, `кнопка «${section.action.name}» видна на 390`).toBeVisible();

          // Выравнивание по описанию (`items-start`) не должно превращаться в
          // наезд: на 390 кнопка уходит под текст, а не поверх него.
          const actionBox = await measure(action);
          const overlaps =
            actionBox.x < textBox.x + textBox.width &&
            textBox.x < actionBox.x + actionBox.width &&
            actionBox.y < textBox.y + textBox.height &&
            textBox.y < actionBox.y + actionBox.height;
          expect(overlaps, `на 390 «${section.action.name}» не наезжает на описание`).toBe(false);
        }

        const overflow = await main.evaluate((el) => ({
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        }));
        expect(
          overflow.scrollWidth,
          `на 390 контент «${section.path}» не шире <main> (${overflow.scrollWidth}/${overflow.clientWidth})`,
        ).toBeLessThanOrEqual(overflow.clientWidth + 1);
      });
    }
  });
});
