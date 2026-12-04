import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';

// Один заголовок раздела на странице + title вкладки
// (`tasks/todo/pages_single_title.md`).
//
// Стиль — браузерный (DOM) + один API-запрос: сам инвариант заголовков живёт в
// разметке и во вкладке, поэтому проверяется в браузере (`connectedPage`), а
// бренд берётся из `GET /api/branding` — он настраивается в проде
// (`BRAND_TITLE`) и хардкодить «English Coach» нельзя.
//
// Что покрыто:
//   1. в каждом из пяти разделов ровно один `h1`, его имя — название раздела,
//      под ним ровно один абзац-описание, метки-надзаголовка «Раздел» нет
//      (раньше над `h1` стоял отдельный `<p>Раздел</p>`);
//   2. `document.title` каждого раздела — «<Раздел> · <бренд>», все пять
//      заголовков разные; на клиентском переходе (рейл → «Карточки») title
//      обновляется так же — это отдельный сценарий для unhead: `title` ставят и
//      `useBranding()` (лейаут), и страница, поэтому важно, что при переходе
//      побеждает именно страница, а не бренд.
//
// ПОЧЕМУ так:
//   * пиксельный ритм (8px до описания, 16px до контента) и размер `h1` здесь
//     не меряем — это `scripts/design-check.mjs`; e2e держит только инвариант
//     «один заголовок, и он не дублируется»;
//   * отсутствие метки «Раздел» ловим структурой, а не поиском по тексту всей
//     страницы: слово «Раздел» осталось в `aria-label` рейла («Разделы
//     приложения») и в подсказках будущих пунктов, поэтому смотрим только
//     `header` вокруг `h1`: там ровно один `p`, и он не равен названию раздела
//     и не «Раздел»;
//   * ожидаемый title собираем из `/branding`, повторяя дефолт `useBranding()`
//     для пустого бренда, — иначе тест сломается на первом же деплое с другим
//     `BRAND_TITLE`;
//   * axios идёт с `proxy: false`: в шелле агента заданы http(s)_proxy, и
//     запрос к localhost через них получает 503 от гейтвея;
//   * вложенные экраны (`/reading/:id`, `/chat/:id`, `/progress/drill/:topic`)
//     не трогаем: их title собирается из названия книги/занятия/темы, то есть
//     требует подготовленных данных (загрузка книги, сессия с LLM) — это не
//     регресс от снятия надзаголовка, и покрывать его здесь дорого.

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

// UI-часть включается только при `E2E_USE_BROWSER=true` (`e2e/.env`): при `false`
// браузер не поднимается, и фикстура `connectedPage` сознательно бросает
// исключение (см. `e2e/fixtures.ts`). Поэтому группа пропускается целиком
// через `describe.skip` — `test.skip` внутри теста не годится: фикстуры
// разрешаются ещё до проверки условия.
const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/** Пять разделов приложения: путь и название раздела (оно же `h1`). */
const SECTIONS = [
  { path: '/reading', title: 'Чтение' },
  { path: '/chat', title: 'Занятия' },
  { path: '/cards', title: 'Карточки' },
  { path: '/dictionary', title: 'Словарь' },
  { path: '/progress', title: 'Прогресс' },
] as const;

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

uiDescribe('Один заголовок раздела (DESIGN.md §4)', () => {
  test('в каждом разделе ровно один h1 с названием раздела и одна строка описания', async ({
    connectedPage,
  }) => {
    // Первый заход в dev-режиме компилируется Vite — пять разделов идут подряд.
    test.setTimeout(120_000);

    const page = connectedPage;
    await loginInBrowser(page);

    for (const section of SECTIONS) {
      await test.step(`${section.path} — заголовок «${section.title}»`, async () => {
        await page.goto(`${BASE_URL}${section.path}`);

        // Ровно один `h1` на странице: второй появлялся из дубля названия, а
        // надзаголовок «Раздел» был ещё и отдельным абзацем над ним.
        const h1 = page.getByRole('heading', { level: 1 });
        await expect(h1, 'на странице должен быть ровно один h1').toHaveCount(1, {
          timeout: 20_000,
        });
        await expect(h1).toHaveText(section.title);

        // Заголовок живёт в шапке раздела — там же описание и кнопки действий.
        const header = sectionHeader(page);
        await expect(header, 'h1 должен лежать в <header> раздела').toHaveCount(1);

        // Описание — единственный абзац в шапке. Метка-надзаголовок «Раздел»
        // добавляла второй `<p>` над `h1` — именно её и убрали.
        const description = header.locator('p');
        await expect(description, 'в шапке раздела должен быть один абзац — описание').toHaveCount(
          1,
        );

        const text = (await description.first().innerText()).trim();
        expect(text, 'метки-надзаголовка «Раздел» нет').not.toBe('Раздел');
        expect(
          text.startsWith(section.title),
          `описание не должно начинаться с названия раздела (дубль): «${text}»`,
        ).toBe(false);
      });
    }
  });

  test('title вкладки — «<Раздел> · <бренд>», включая клиентский переход', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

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
    await page.goto(`${BASE_URL}/reading`);
    await page.getByRole('heading', { level: 1, name: 'Чтение' }).waitFor({ timeout: 20_000 });
    await waitForHydration(page);

    const rail = page.getByRole('navigation', { name: 'Разделы приложения' });
    await rail.getByRole('link', { name: 'Карточки', exact: true }).click();
    await page.waitForURL(/\/cards$/, { timeout: 15_000 });

    await expect(page.getByRole('heading', { level: 1, name: 'Карточки' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page).toHaveTitle(`Карточки · ${brand}`);
  });
});
