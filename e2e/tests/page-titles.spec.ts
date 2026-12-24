import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';

// Название и описание раздела живут в шапке оболочки; в контенте — только скрытый
// `h1` (DESIGN.md §4).
//
// Стиль — браузерный (DOM) + один API-запрос: сам инвариант заголовков живёт в
// разметке и во вкладке, поэтому проверяется в браузере (`connectedPage`), а
// бренд берётся из `GET /api/branding` — он настраивается в проде
// (`BRAND_TITLE`) и хардкодить «English Coach» нельзя.
//
// Что покрыто:
//   1. в каждом из семи разделов ровно один `h1`, его имя — название раздела,
//      но визуально он скрыт (`sr-only`), а описания в контенте нет вовсе:
//      текст раздела («Зачем этот экран») живёт подсказкой у названия в шапке
//      оболочки (`description` в `utils/app-nav.ts`). Кнопки действий раздела
//      остались строкой над контентом и не уехали вместе с `h1`;
//   2. `document.title` каждого раздела — «<Раздел> · <бренд>», все семь
//      заголовков разные; на клиентском переходе (рейл → «Карточки») title
//      обновляется так же — это отдельный сценарий для unhead: `title` ставят и
//      `useBranding()` (лейаут), и страница, поэтому важно, что при переходе
//      побеждает именно страница, а не бренд;
//   3. на 390 кнопки действий видны, не вылезают за экран, а контент не шире
//      `<main>` — снятие видимого `h1` не должно «схлопнуть» шапку.
//
// ПОЧЕМУ так:
//   * `toBeVisible()` на `h1` больше НЕ годится и не является проверкой: текст,
//     скрытый утилитой `sr-only`, остаётся в дереве доступности (иначе пострадал
//     бы скринридер) и продолжает считаться видимым для Playwright — бокс у него
//     ненулевой (1×1). Поэтому «визуальную скрытость» меряем геометрией: бокс
//     `h1` не больше 1.5px по каждой стороне;
//   * подсказку проверяем через её содержимое (`role="tooltip"`), а не по
//     атрибутам: текст должен прийти из `app-nav.ts`, а не из разметки страницы
//     (иначе описание снова расползётся по экранам). Триггер — название раздела
//     в шапке оболочки (`p[tabindex="0"]`: фокус с клавиатуры тоже открывает
//     подсказку);
//   * шапку оболочки опознаём по входу в палитру (`aria-keyshortcuts="Meta+K"`):
//     в контенте у страниц есть свои `<header>`, и `page.locator('header')` без
//     фильтра поймал бы их;
//   * отсутствие описания в контенте проверяем по фрагменту текста из
//     `app-nav.ts`: если кто-то вернёт абзац на страницу, тест упадёт;
//   * ожидаемый title собираем из `/branding`, повторяя дефолт `useBranding()`
//     для пустого бренда, — иначе тест сломается на первом же деплое с другим
//     `BRAND_TITLE`;
//   * axios идёт с `proxy: false`: в шелле агента заданы http(s)_proxy, и
//     запрос к localhost через них получает 503 от гейтвея;
//   * вложенные экраны (`/reading/:id`, `/chat/:id`, `/progress/drill/:topic`)
//     не трогаем: там `h1` — название книги/занятия/темы, а не раздела, и его
//     title требует подготовленных данных (загрузка книги, сессия с LLM).
//     Исключение — `/exercises/new` и `/exercises/:id`: шаг 10.2b ставит им
//     свой `title` через `useHead`, поэтому они проверяются отдельным тестом
//     (упражнение для `/:id` создаётся через API и убирается в `finally`).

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
 * Семь разделов приложения: путь, название раздела (оно же текст скрытого `h1`),
 * фрагмент описания из `app-nav.ts` (оно же подсказка в шапке оболочки) и кнопка
 * действия над контентом (`null` — действий нет).
 *
 * Роль кнопки указана явно: `UButton` с `@click` — это `<button>`, а `UButton`
 * с `to` (прогресс → «К занятиям») рендерится ссылкой.
 *
 * `/exercises` — библиотека учебниковых упражнений (D32, шаг 10.2b): над
 * контентом есть кнопка «Добавить упражнение» (в пустом состоянии — CTA
 * карточки, `role="link"`), она и проверяется как действие раздела.
 */
const SECTIONS = [
  {
    path: '/reading',
    title: 'Чтение',
    description: 'Книги на английском с сохранением позиции',
    action: null,
  },
  {
    path: '/chat',
    title: 'Занятия',
    description: 'Разговор с репетитором текстом',
    action: { role: 'button', name: 'Настройки профиля' } as const,
  },
  {
    path: '/cards',
    title: 'Карточки',
    description: 'Повторение слов из чтения с интервалами',
    action: null,
  },
  {
    path: '/exercises',
    title: 'Упражнения',
    description:
      'Учебниковые упражнения (Мёрфи): вставьте текст из учебника — приложение разберёт его на пропуски и эталоны, а вы пройдёте упражнение и получите разбор.',
    action: { role: 'link', name: 'Добавить упражнение' } as const,
  },
  {
    path: '/dictionary',
    title: 'Словарь',
    description: 'Слова и фразы, которые вы сохранили из книг',
    action: { role: 'button', name: 'Добавить слово' } as const,
  },
  {
    path: '/progress',
    title: 'Прогресс',
    description: 'Что уже получается и что стоит подтянуть',
    action: { role: 'link', name: 'К занятиям' } as const,
  },
  {
    // «План» включён на этапе 8.1 (`tasks/todo/08.1_planner_activity.md`): до
    // этого он стоял в рейле `soon`-заглушкой и в шапку не вёл. Кнопки
    // действия над контентом у экрана нет — он весь состоит из панелей.
    path: '/plan',
    title: 'План',
    description: 'Сколько сделано за день и за неделю',
    action: null,
  },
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

/**
 * Токен админа для API: вложенный экран `/exercises/:id` требует упражнение в
 * БД (как и `basic.spec.ts` — логин админа возвращает `access_token`).
 */
async function fetchAdminToken(): Promise<string> {
  const res = await axios.post(
    '/auth/login',
    { login: ADMIN_LOGIN, password: ADMIN_PASSWORD },
    API,
  );
  expect(res.status, 'POST /api/auth/login').toBe(200);
  return res.data.access_token;
}

/**
 * Создать временное учебниковое упражнение через API (вернёт id).
 *
 * Нужно только ради `title` вложенного экрана `/exercises/:id` — там оно берётся
 * из названия упражнения (`useHead` в `pages/exercises/[id].vue`). Убирается в
 * `finally` вместе с попытками (`DELETE` уносит и их).
 */
async function createTextbookExercise(token: string, title: string): Promise<number> {
  const res = await axios.post(
    '/textbook-exercises',
    {
      title,
      source: 'Murphy Unit 1',
      instruction: 'Вставьте am/is/are.',
      bank: null,
      items: [{ segments: ['I ', ' here.'], answers: ['am'] }],
    },
    { ...API, headers: { Authorization: `Bearer ${token}` } },
  );
  expect(res.status, 'POST /api/textbook-exercises').toBe(201);
  return res.data.id;
}

/**
 * Шапка оболочки (лейаут), а не шапка раздела в контенте.
 *
 * Опознаём по входу в палитру: поле/иконка поиска несут
 * `aria-keyshortcuts="Meta+K"`, тогда как `<header>` страниц — нет.
 */
function shellHeader(page: Page) {
  return page.locator('header').filter({ has: page.locator('[aria-keyshortcuts="Meta+K"]') });
}

/** Геометрия элемента — своя, а не `boundingBox()`: `null` у неё значит «не отрисован». */
function measure(element: ReturnType<Page['locator']>) {
  return element.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
}

uiDescribe('Название раздела — только в шапке оболочки (DESIGN.md §4)', () => {
  test('в каждом разделе ровно один h1 (визуально скрыт), описание живёт подсказкой в шапке', async ({
    connectedPage,
  }) => {
    // Первый заход в dev-режиме компилируется Vite — семь разделов идут подряд.
    test.setTimeout(180_000);

    const page = connectedPage;
    await loginInBrowser(page);

    for (const section of SECTIONS) {
      await test.step(`${section.path} — «${section.title}» скрыт, описание в подсказке`, async () => {
        await page.goto(`${BASE_URL}${section.path}`);

        const main = page.getByRole('main');
        await expect(main, 'раздел отрисовался').toBeVisible({ timeout: 20_000 });
        // Подсказка — клиентская (Vue-обработчики `pointermove`): до гидрации
        // наведение ничего не откроет, а курсор уже будет стоять на названии.
        await waitForHydration(page);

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

        // Описания в контенте нет: текст ушёл подсказкой в шапку оболочки, и
        // вернуть его на страницу — регресс (иначе он снова «первый абзац»).
        await expect(
          main.getByText(section.description),
          `описание «${section.title}» не должно дублироваться в контенте`,
        ).toHaveCount(0);

        // Подсказка: наведение на название раздела в шапке оболочки.
        const header = shellHeader(page);
        await expect(header, 'шапка оболочки одна').toHaveCount(1);
        const hint = header.locator('p[tabindex="0"]');
        await expect(hint, `название «${section.title}» — триггер подсказки`).toHaveText(
          section.title,
        );
        // Наводим мышью «как человек»: Playwright-овский `hover()` может не
        // породить `pointermove` на триггере (reka открывает подсказку именно
        // по нему), поэтому уводим курсор и приходим на название несколькими
        // шагами.
        const hintBox = await hint.boundingBox();
        expect(hintBox, `название «${section.title}» видно`).not.toBeNull();
        await page.mouse.move(4, 4);
        await page.mouse.move(hintBox!.x + hintBox!.width / 2, hintBox!.y + hintBox!.height / 2, {
          steps: 5,
        });
        await expect(
          page.getByRole('tooltip'),
          `подсказка «${section.title}» приходит из app-nav.ts`,
        ).toContainText(section.description, { timeout: 10_000 });

        // Кнопки действий остались строкой над контентом: снимали абзац, не шапку.
        if (section.action) {
          await expect(
            main.getByRole(section.action.role, { name: section.action.name }),
            `кнопка «${section.action.name}» над контентом`,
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

  test('на 390 кнопки действий видны и не вылезают за экран, горизонтального скролла нет', async ({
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

        // Кнопки действий — первая видимая строка раздела: описания над ними
        // больше нет, поэтому они не должны ни пропасть, ни уехать за край.
        if (section.action) {
          const action = main.getByRole(section.action.role, {
            name: section.action.name,
          });
          await expect(action, `кнопка «${section.action.name}» видна на 390`).toBeVisible();

          const actionBox = await measure(action);
          expect(actionBox.width, 'кнопка не схлопнулась').toBeGreaterThan(0);
          expect(actionBox.x, `«${section.action.name}» начинается в пределах экрана`)
            .toBeGreaterThanOrEqual(0);
          expect(
            actionBox.x + actionBox.width,
            `«${section.action.name}» не вылезает за правый край`,
          ).toBeLessThanOrEqual(MOBILE.width + 1);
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

  test('вложенные экраны /exercises/new и /exercises/:id — свой видимый h1 и title «<Имя> · Упражнения · <бренд>»', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    const brand = await fetchBrandTitle();
    await loginInBrowser(page);

    // `/exercises/new` — без данных: заголовок экрана и title свои, не раздел.
    await page.goto(`${BASE_URL}/exercises/new`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Новое упражнение' }),
      'у формы добавления видимый h1 «Новое упражнение»',
    ).toBeVisible({ timeout: 20_000 });
    await expect(page, 'title вложенного экрана — «Новое упражнение · Упражнения · <бренд>»').toHaveTitle(
      `Новое упражнение · Упражнения · ${brand}`,
      { timeout: 20_000 },
    );

    // `/exercises/:id` — нужен экземпляр: создаём через API, убираем в `finally`.
    const token = await fetchAdminToken();
    const title = `Вложенный заголовок ${Date.now()}`;
    const id = await createTextbookExercise(token, title);
    try {
      await page.goto(`${BASE_URL}/exercises/${id}`);
      await expect(
        page.getByRole('heading', { level: 1, name: title }),
        'у прохождения h1 — название упражнения (видимый)',
      ).toBeVisible({ timeout: 20_000 });
      await expect(
        page,
        'title вложенного экрана — «<Название> · Упражнения · <бренд>»',
      ).toHaveTitle(`${title} · Упражнения · ${brand}`, { timeout: 20_000 });
    } finally {
      const res = await axios.delete(`/textbook-exercises/${id}`, {
        ...API,
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status, 'DELETE /api/textbook-exercises/:id убирает упражнение').toBe(200);
    }
  });
});
