import { test, expect, type Page } from '@playwright/test';
import axios from 'axios';

// Nuxt SSR edge (3000), backend API (3001). History-роутинг (без #).
const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

// Креды админа: локально backend сеет admin/admin (apps/backend/.env ADMIN_LOGIN/ADMIN_PASSWORD).
// В окружении агента заданы http(s)_proxy — axios по умолчанию идёт через прокси, поэтому
// для localhost-API прокси отключаем явно, иначе 503 от прокси-гейтвея.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

// Unique user name for this test run (avoids conflicts with previous runs)
const TEST_USER_LOGIN = `test-user-${Date.now()}`;

/**
 * Ждём гидрации Vue. До неё `@submit.prevent` ещё не навешен, и кнопка «Войти»
 * отправляет форму нативным GET (`/login?login=…&password=…`) — тест падает
 * с таймаутом на `waitForURL`. В dev первый рендер страницы компилируется Vite,
 * поэтому окно гонки реально широкое.
 */
async function waitForHydration(page: Page) {
  await page.waitForFunction(() => Boolean((document.querySelector('#__nuxt') as any)?.__vue_app__));
}

test.describe('Basic smoke tests', () => {

  // ── Test 1: Login to admin panel ──────────────────────────────────
  // Cookie-auth: backend ставит httpOnly cookie на /api/auth/login,
  // Playwright context хранит её автоматически — /admin доступен без localStorage.
  test('should login to admin panel and redirect to users page', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);
    await page.getByPlaceholder('admin').waitFor({ state: 'visible', timeout: 10_000 });
    await waitForHydration(page);

    await page.getByPlaceholder('admin').fill(ADMIN_LOGIN);
    await page.getByPlaceholder('••••••••').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Войти' }).click();

    // History-роутинг — ждём /admin (без #).
    await page.waitForURL(/\/admin$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Пользователи' })).toBeVisible({ timeout: 10_000 });
  });

  // ── Test 2: Create a new user via UI ──────────────────────────────
  test('should create a new user', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);
    await waitForHydration(page);
    await page.getByPlaceholder('admin').fill(ADMIN_LOGIN);
    await page.getByPlaceholder('••••••••').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Войти' }).click();
    await page.waitForURL(/\/admin$/, { timeout: 15_000 });
    await page.getByRole('heading', { name: 'Пользователи' }).waitFor({ state: 'visible', timeout: 10_000 });

    await page.getByRole('button', { name: 'Создать пользователя' }).click();

    await page.getByPlaceholder('username').fill(TEST_USER_LOGIN);
    await page.getByPlaceholder('Минимум 4 символа').fill('test1234');
    await page.getByRole('button', { name: 'Создать' }).click();

    await expect(page.getByRole('cell', { name: TEST_USER_LOGIN, exact: true })).toBeVisible({ timeout: 10_000 });
  });

  // ── Test 3: Public page shows user count (SSR) ───────────────────
  test('should show user count on public page', async ({ page }) => {
    const loginRes = await axios.post(`/auth/login`, {
      login: ADMIN_LOGIN,
      password: ADMIN_PASSWORD,
    }, API);
    const token = loginRes.data.access_token;

    try {
      await axios.post(`/users`, {
        login: `test-user-public-${Date.now()}`,
        password: 'test1234',
        role: 'user',
      }, { ...API, headers: { Authorization: `Bearer ${token}` } });
    } catch {
      // Ignore if user already exists
    }

    // Публичная страница — SSR: счётчик уже в HTML с сервера.
    await page.goto(`${BASE_URL}/`);
    await page.waitForSelector('text=Всего пользователей', { timeout: 10_000 });

    // Значение лежит в соседнем <p> под подписью карточки: берём семантикой,
    // а не по классу размера — классы меняются при редизайне (был text-5xl → text-3xl).
    const countValue = page
      .getByText('Всего пользователей')
      .locator('xpath=following-sibling::p[1]');
    await expect(countValue).toHaveText(/^\d+$/, { timeout: 10_000 });
    const count = parseInt((await countValue.textContent()) ?? '0', 10);
    expect(count).toBeGreaterThan(0);
  });

  // ── Test 4: Выход из админки — компактная иконка в строке профиля ──
  // Задача `admin_logout_compact`: широкую текстовую кнопку «Выйти» убрали,
  // вместо неё — ghost-иконка `i-lucide-log-out` в одной строке с логином.
  // Видимого текста у кнопки больше нет, имя даёт `aria-label`, поэтому
  // локатор держим по роли + доступному имени («Выйти»), а не по тексту.
  // Заодно проверяем то, что было сутью задачи: текст не вернулся, зона
  // клика не меньше 36×36 и кнопка стоит в строке с логином, а не под ним.
  test('should sign out from admin via compact icon in profile row', async ({ page }) => {
    // Сайдбар админки на lg+ закреплён; ниже lg он скрыт в drawer — там
    // профильную строку пришлось бы сначала открывать.
    await page.setViewportSize({ width: 1280, height: 720 });

    await page.goto(`${BASE_URL}/login`);
    await page.getByPlaceholder('admin').waitFor({ state: 'visible', timeout: 10_000 });
    await waitForHydration(page);
    await page.getByPlaceholder('admin').fill(ADMIN_LOGIN);
    await page.getByPlaceholder('••••••••').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Войти' }).click();
    await page.waitForURL(/\/admin$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Пользователи' })).toBeVisible({
      timeout: 10_000,
    });

    // Доступное имя «Выйти» теперь целиком из aria-label: текста в кнопке нет.
    const logoutBtn = page.getByRole('button', { name: 'Выйти', exact: true });
    await expect(logoutBtn, 'иконка выхода должна быть в админке').toBeVisible({
      timeout: 10_000,
    });
    await expect(logoutBtn).toHaveAttribute('aria-label', 'Выйти');
    await expect(logoutBtn).toHaveAttribute('title', 'Выйти');
    expect(
      ((await logoutBtn.textContent()) ?? '').trim(),
      'подписи «Выйти» внутри кнопки быть не должно — только иконка',
    ).toBe('');

    // Зона клика не меньше 36×36 (визуально маленькая, попадать — удобно).
    const logoutBox = await logoutBtn.boundingBox();
    expect(logoutBox, 'у видимой кнопки есть геометрия').toBeTruthy();
    expect(Math.round(logoutBox!.width)).toBeGreaterThanOrEqual(36);
    expect(Math.round(logoutBox!.height)).toBeGreaterThanOrEqual(36);

    // Логин и иконка — в одной строке: иконка правее логина и по центру
    // той же высоты (а не отдельной строкой под ним, как было с блочной кнопкой).
    const loginLabel = page.locator('aside').getByText(ADMIN_LOGIN, { exact: true }).first();
    await expect(loginLabel, 'в профильной строке виден логин').toBeVisible({ timeout: 10_000 });
    const loginBox = await loginLabel.boundingBox();
    expect(loginBox).toBeTruthy();
    expect(logoutBox!.x, 'иконка выхода правее логина').toBeGreaterThan(loginBox!.x);
    expect(
      Math.abs(
        logoutBox!.y + logoutBox!.height / 2 - (loginBox!.y + loginBox!.height / 2),
      ),
      'иконка выхода на одной линии с логином',
    ).toBeLessThanOrEqual(12);

    // Клик разлогинивает и уводит на /login (поведение logout() не изменилось).
    await logoutBtn.click();
    await page.waitForURL(/\/login$/, { timeout: 15_000 });

    // Сессия действительно закрыта: /admin снова отправляет на /login.
    await waitForHydration(page);
    await page.goto(`${BASE_URL}/admin`);
    await page.waitForURL(/\/login$/, { timeout: 15_000 });
  });

});