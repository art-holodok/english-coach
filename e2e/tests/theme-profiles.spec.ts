import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import * as frontTune from '../../apps/frontend/app/utils/theme-tune';

// Серверное зеркало лежит в CJS-пакете backend (`export` в .ts), поэтому
// импортировать его как ESM нельзя — читаем файл и транспилируем в CommonJS
// ровно теми же `typescript`, что и сборка. Так тест сравнивает **настоящий**
// серверный контракт, а не копию списков.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backTune: any = (() => {
  const source = fs.readFileSync(
    path.resolve(__dirname, '../../apps/backend/src/theme-profiles/theme-tune.ts'),
    'utf8',
  );
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
  const moduleObj: { exports: Record<string, any> } = { exports: {} };
  new Function('exports', 'module', js)(moduleObj.exports, moduleObj);
  return moduleObj.exports;
})();

// Профили вида в продукте (`tasks/todo/design_theme_palettes.md`):
// кастомизация темы живёт **на сервере** (до 3 профилей на пользователя), а выбор
// активного профиля — **на устройстве** (cookie `theme_profile` с одним только id).
// Модель сжата до курируемых палитр: `palette` + `accent` (только из списка
// палитры) + `pattern` + `glass` (плотность `glassAlpha` 55–95%, дефолт 72%) + `font`.
//
// Отсюда четыре слоя, которые проверяются здесь:
//   1. единицами — зеркала фронта и сервера совпадают, `normalizeTune`
//      переводит старую форму JSON (fill/bgColor/fillDensity/фото/… ) в новую,
//      сбрасывает недопустимый акцент, «чистые темы» не дают ни классов, ни style;
//   2. API (`GET/POST/PATCH/DELETE /api/theme-profiles`): лимит 3, `404` на чужой
//      id, белый список (новая и старая форма `settings`, мусор → дефолт без 400);
//   3. панель «Настройки вида» в шапке оболочки (`ThemePanel.vue`): пять блоков
//      (Набор, Акцент, Узор, Панели, Шрифт), удалённых контролов нет;
//   4. применение профиля на `<html>` — классы `accent-*`/`fill-*`/`font-*`/
//      `surface-glass`, числа в inline-стиле и слои фона, в том числе после
//      перезагрузки другой страницы и в SSR-разметке.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

const PROFILE_LIMIT = 3;
const LIMIT_HINT = `Достигнут лимит ${PROFILE_LIMIT} профиля`;
const ACTIVE_COOKIE = 'theme_profile';
const DRAFT_COOKIE = 'theme_draft';
const SECOND_USER_PASSWORD = 'e2e-theme-pass-123';
const PANEL_BUTTON = 'Настройки вида';
const CLEAN_STATE_TEXT = 'Сейчас — чистые темы продукта.';

/** Курируемая таблица палитр — тот же контракт, что в `theme-tune.ts`. */
const PALETTE_TABLE = [
  {
    id: 'clean',
    label: 'Чистые темы',
    fill: { light: null, dark: null },
    wash: { light: null, dark: null },
    accents: ['indigo', 'teal', 'green', 'brown', 'orange'],
  },
  {
    id: 'mist',
    label: 'Дымка',
    fill: { light: 'mist', dark: 'night' },
    wash: { light: 'sky', dark: 'indigo' },
    accents: ['indigo', 'teal', 'brown'],
  },
  {
    id: 'garden',
    label: 'Сад',
    fill: { light: 'mint', dark: 'pine' },
    wash: { light: 'mint', dark: 'pine' },
    accents: ['green', 'teal', 'indigo'],
  },
  {
    id: 'sand',
    label: 'Песок',
    fill: { light: 'sand', dark: 'graphite' },
    wash: { light: 'sand', dark: 'amber' },
    accents: ['brown', 'orange', 'indigo'],
  },
  {
    id: 'lilac',
    label: 'Сирень',
    fill: { light: 'lilac', dark: 'plum' },
    wash: { light: 'lavender', dark: 'berry' },
    accents: ['indigo', 'orange', 'brown'],
  },
  {
    id: 'graphite',
    label: 'Графит',
    fill: { light: 'theme', dark: 'graphite' },
    wash: { light: 'graphite', dark: 'graphite' },
    accents: ['indigo', 'teal', 'orange', 'brown'],
  },
] as const;

/** Профиль в ответе API (`settings` — уже нормализованный объект новой формы). */
interface ApiProfile {
  id: number;
  name: string;
  settings: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

/* ───────────────────────── помощники API ───────────────────────── */

async function adminToken(): Promise<string> {
  const res = await axios.post('/auth/login', { login: ADMIN_LOGIN, password: ADMIN_PASSWORD }, API);
  expect(res.status, 'вход админом через API').toBe(200);
  return res.data.access_token as string;
}

function auth(token: string) {
  return { ...API, headers: { Authorization: `Bearer ${token}` } };
}

async function listProfiles(token: string): Promise<{ items: ApiProfile[]; limit: number }> {
  const res = await axios.get('/theme-profiles', auth(token));
  expect(res.status, 'GET /theme-profiles').toBe(200);
  return { items: res.data.items as ApiProfile[], limit: res.data.limit as number };
}

async function createProfile(
  token: string,
  name: string,
  settings: Record<string, unknown> = {},
): Promise<ApiProfile> {
  const res = await axios.post('/theme-profiles', { name, settings }, auth(token));
  expect(res.status, `POST профиля «${name}»`).toBe(201);
  return res.data as ApiProfile;
}

async function resetProfiles(token: string): Promise<void> {
  const { items } = await listProfiles(token);
  for (const profile of items) {
    const res = await axios.delete(`/theme-profiles/${profile.id}`, auth(token));
    expect(res.status, `DELETE профиля ${profile.id} при очистке`).toBe(204);
  }
}

async function tokenFor(login: string, password: string): Promise<string> {
  const res = await axios.post('/auth/login', { login, password }, API);
  expect(res.status, `вход «${login}» через API`).toBe(200);
  return res.data.access_token as string;
}

function uniqueLogin(prefix = 'e2e_theme'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

async function createApiUser(login: string, password: string): Promise<{ id: number; login: string }> {
  const res = await axios.post('/users', { login, password, role: 'user' }, auth(token));
  expect(res.status, `POST /users («${login}»)`).toBe(201);
  return { id: res.data.id as number, login: res.data.login as string };
}

async function deleteApiUser(id: number): Promise<void> {
  const res = await axios.delete(`/users/${id}`, auth(token));
  expect([200, 204], `DELETE /users/${id}`).toContain(res.status);
}

/* ───────────────────────── помощники браузера ───────────────────────── */

async function waitForHydration(page: Page) {
  await page.waitForFunction(
    () => {
      const app = (document.querySelector('#__nuxt') as any)?.__vue_app__;
      return Boolean(app?.$nuxt) && app.$nuxt.isHydrating === false;
    },
    null,
    { timeout: 20_000, polling: 20 },
  );
}

async function loginAs(page: Page, login: string, password: string) {
  await page.goto(`${BASE_URL}/login`);
  await page.getByPlaceholder('admin').waitFor({ state: 'visible', timeout: 10_000 });
  await waitForHydration(page);

  await page.getByPlaceholder('admin').fill(login);
  await page.getByPlaceholder('••••••••').fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();

  await page.waitForURL(/\/admin$/, { timeout: 15_000 });
}

function loginInBrowser(page: Page) {
  return loginAs(page, ADMIN_LOGIN, ADMIN_PASSWORD);
}

async function logoutViaRail(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });

  const profile = page.locator('#app-rail').getByRole('button', { name: /^Меню профиля:/ });
  await expect(profile, 'профиль внизу рейла').toBeVisible({ timeout: 20_000 });
  await profile.click();

  await page.getByRole('menuitem', { name: 'Выйти', exact: true }).click();
  await page.waitForURL(/\/login$/, { timeout: 15_000 });
}

/** Кружок акцента в панели (доступное имя — `Основной цвет: <подпись>`). */
function accentButton(page: Page, label: string) {
  return page.getByRole('button', { name: `Основной цвет: ${label}` });
}

/** Плитка набора в панели (доступное имя — `Набор: <подпись>`). */
function paletteButton(page: Page, label: string) {
  return page.getByRole('button', { name: `Набор: ${label}`, exact: true });
}

/** Чип узора внутри группы «Узор». */
function patternButton(page: Page, label: string) {
  return page
    .locator('[role="dialog"] section[aria-labelledby="theme-pattern-label"]')
    .getByRole('button', { name: label, exact: true });
}

/** Сегмент «Панели»: «Сплошные» / «Стекло». */
function glassButton(page: Page, label: string) {
  return page
    .locator('[role="dialog"] section[aria-labelledby="theme-glass-label"]')
    .getByRole('button', { name: label, exact: true });
}

function ssrHtmlTag(html: string): string {
  return html.match(/<html[^>]*>/i)?.[0] ?? '';
}

async function openApp(page: Page, path = '/') {
  await loginInBrowser(page);
  await page.goto(`${BASE_URL}${path}`);
  await waitForHydration(page);
  await expect(page.getByRole('button', { name: PANEL_BUTTON }), 'кнопка панели в шапке').toBeVisible(
    { timeout: 20_000 },
  );
}

function panelButton(page: Page) {
  return page.getByRole('button', { name: PANEL_BUTTON });
}

async function openThemePanel(page: Page) {
  const listing = page
    .waitForResponse(
      (response) =>
        response.url().includes('/api/theme-profiles') && response.request().method() === 'GET',
      { timeout: 15_000 },
    )
    .catch(() => null);

  await panelButton(page).click();
  await listing;
  await expect(profilesSection(page), 'блок профилей в панели').toBeVisible();
}

function profilesSection(page: Page) {
  return page.locator('section[aria-labelledby="theme-profiles-label"]');
}

function profileRow(page: Page, name: string) {
  return profilesSection(page).getByRole('button', { name, exact: true });
}

function saveButton(page: Page) {
  return page.getByRole('button', { name: 'Сохранить', exact: true });
}

function panelBody(page: Page) {
  return page.locator('[role="dialog"] .overflow-y-auto');
}

function panelFooter(page: Page) {
  return saveButton(page).locator('xpath=..');
}

async function scrollPanelBody(page: Page, fraction: number) {
  await panelBody(page).evaluate((element, share) => {
    const el = element as HTMLElement;
    el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * share);
  }, fraction);

  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

async function controlsUnderFooter(page: Page): Promise<string[]> {
  const footerBox = await panelFooter(page).boundingBox();
  if (!footerBox) throw new Error('подвал панели не измеряется');

  return panelBody(page).evaluate((element, footer) => {
    const el = element as HTMLElement;
    const area = el.getBoundingClientRect();
    const nodes = Array.from(
      el.querySelectorAll<HTMLElement>('button, [role="slider"], input, [role="checkbox"]'),
    );
    const covered: string[] = [];

    for (const node of nodes) {
      const box = node.getBoundingClientRect();
      const visible = {
        top: Math.max(box.top, area.top),
        bottom: Math.min(box.bottom, area.bottom),
        left: Math.max(box.left, area.left),
        right: Math.min(box.right, area.right),
      };
      if (visible.bottom - visible.top <= 0.5 || visible.right - visible.left <= 0.5) continue;

      const crosses =
        visible.bottom > footer.y + 0.5 &&
        visible.top < footer.y + footer.height - 0.5 &&
        visible.right > footer.x + 0.5 &&
        visible.left < footer.x + footer.width - 0.5;
      if (crosses) {
        covered.push(
          node.getAttribute('aria-label') ||
            (node.textContent ?? '').trim().slice(0, 40) ||
            node.tagName.toLowerCase(),
        );
      }
    }

    return covered;
  }, footerBox);
}

function panelAlert(page: Page) {
  return page.locator('p[role="alert"]');
}

/** Слой-холст с тонированием (`ThemeBackdrop`: `page-bg-tint wash-*`). */
function tintLayer(page: Page) {
  return page.locator('div[aria-hidden="true"] > .page-bg-tint');
}

/** Слой узора (`ThemeBackdrop`: `pattern pattern-* [wash-*]`). */
function patternLayer(page: Page) {
  return page.locator('div[aria-hidden="true"] > .pattern');
}

function htmlClasses(page: Page): Promise<string[]> {
  return page.evaluate(() => Array.from(document.documentElement.classList));
}

/** `style` атрибут на `<html>` (inline-переменные вида из SSR-плагина). */
async function htmlStyle(page: Page): Promise<string> {
  return ((await page.locator('html').getAttribute('style')) ?? '').trim();
}

/** Классы набора на `<html>`: без служебного класса темы `light`/`dark`. */
function profileClasses(classes: string[]): string[] {
  return classes.filter((name) => name !== 'light' && name !== 'dark');
}

function rootVar(page: Page, name: string): Promise<string> {
  return page.evaluate(
    (token) => getComputedStyle(document.documentElement).getPropertyValue(token).trim(),
    name,
  );
}

function resolveColor(page: Page, value: string): Promise<string> {
  return page.evaluate((css) => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden';
    probe.style.backgroundColor = css;
    document.body.appendChild(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  }, value);
}

function resolveLength(page: Page, value: string): Promise<number> {
  return page.evaluate((css) => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden';
    probe.style.width = css;
    document.body.appendChild(probe);
    const width = parseFloat(getComputedStyle(probe).width);
    probe.remove();
    return width;
  }, value);
}

function alphaOf(color: string): number {
  const value = color.trim();
  if (value === 'transparent') return 0;

  if (value.startsWith('#')) {
    return value.length === 9 ? parseInt(value.slice(7, 9), 16) / 255 : 1;
  }

  const slash = value.match(/\/\s*([\d.]+)(%?)\s*\)/);
  if (slash) {
    return slash[2] === '%' ? parseFloat(slash[1]!) / 100 : parseFloat(slash[1]!);
  }

  const legacy = value.match(/^rgba?\(([^)]+)\)$/);
  if (legacy) {
    const parts = legacy[1]!.split(/[,/]/).map((part) => part.trim());
    return parts.length === 4 ? parseFloat(parts[3]!) : 1;
  }

  return 1;
}

async function cookieValue(page: Page, name: string): Promise<string | undefined> {
  const cookies = await page.context().cookies();
  return cookies.find((cookie) => cookie.name === name)?.value;
}

/** Текущая сторона темы в браузере (`light`/`dark`). */
async function themeSide(page: Page): Promise<'light' | 'dark'> {
  return (await page.evaluate(() => document.documentElement.classList.contains('dark')))
    ? 'dark'
    : 'light';
}

/** «Чистые темы» на `<html>`: ни классов набора, ни style, ни слоёв фона. */
async function expectCleanHtml(page: Page) {
  // Реактивность Vue обновляет `<html>` не в тот же микротакт: ждём `poll`.
  await expect
    .poll(async () => profileClasses(await htmlClasses(page)), {
      timeout: 10_000,
      message: 'на <html> нет классов набора',
    })
    .toEqual([]);
  await expect
    .poll(() => htmlStyle(page), { timeout: 10_000, message: 'на <html> нет style' })
    .toBe('');
  await expect
    .poll(() => rootVar(page, '--surface-fill-alpha'), { timeout: 10_000 })
    .toBe('100%');
  expect(parseFloat(await rootVar(page, '--pattern-opacity')), 'узора нет').toBe(0);
  await expect(tintLayer(page), 'слоя тонирования нет').toHaveCount(0);
  await expect(patternLayer(page), 'слоя узора нет').toHaveCount(0);
}

/* ═══════════════════ 0. модель: зеркала и нормализация ═══════════════════ */

test.describe('theme-tune: зеркала и нормализация', () => {
  test('зеркала фронта и сервера совпадают по контракту', () => {
    expect(backTune.PALETTES, 'списки палитр совпадают').toEqual(frontTune.PALETTES);
    expect([...backTune.PALETTES], 'палитры — те же шесть').toEqual(
      PALETTE_TABLE.map((palette) => palette.id),
    );
    expect(backTune.PATTERNS, 'узоры совпадают').toEqual(frontTune.PATTERNS);
    expect(backTune.FONTS, 'шрифты совпадают').toEqual(frontTune.FONTS);
    expect(backTune.DEFAULT_TUNE, 'дефолт совпадает').toEqual(frontTune.DEFAULT_TUNE);
    expect(frontTune.DEFAULT_TUNE, 'дефолт — чистые темы').toEqual({
      palette: 'clean',
      accent: 'indigo',
      pattern: 'none',
      glass: false,
      font: 'rubik',
      glassAlpha: 72,
    });
    expect(frontTune.GLASS_ALPHA_MIN, 'минимум плотности стекла').toBe(55);
    expect(frontTune.GLASS_ALPHA_MAX, 'максимум плотности стекла').toBe(95);
    expect(frontTune.GLASS_ALPHA_DEFAULT, 'дефолт плотности стекла').toBe(72);
    expect(frontTune.GLASS_TRANSPARENCY_MIN, 'минимум прозрачности').toBe(5);
    expect(frontTune.GLASS_TRANSPARENCY_MAX, 'максимум прозрачности').toBe(45);
    expect(backTune.GLASS_ALPHA_MIN, 'сервер: минимум плотности').toBe(55);
    expect(backTune.GLASS_ALPHA_MAX, 'сервер: максимум плотности').toBe(95);
    expect(backTune.GLASS_ALPHA_DEFAULT, 'сервер: дефолт плотности').toBe(72);
    expect(backTune.GLASS_TRANSPARENCY_MIN, 'сервер: минимум прозрачности').toBe(5);
    expect(backTune.GLASS_TRANSPARENCY_MAX, 'сервер: максимум прозрачности').toBe(45);

    for (const palette of PALETTE_TABLE) {
      const front = (frontTune.PALETTE_DEFS as any)[palette.id];
      const back = (backTune.PALETTE_DEFS as any)[palette.id];
      expect(front.fill, `${palette.id}: fill`).toEqual(palette.fill);
      expect(back.fill, `${palette.id}: серверный fill`).toEqual(palette.fill);
      expect(front.wash, `${palette.id}: wash`).toEqual(palette.wash);
      expect(back.wash, `${palette.id}: серверный wash`).toEqual(palette.wash);
      expect([...front.accents], `${palette.id}: акценты`).toEqual([...palette.accents]);
      expect([...back.accents], `${palette.id}: серверные акценты`).toEqual([...palette.accents]);
      expect(front.label, `${palette.id}: подпись`).toBe(palette.label);
      expect(frontTune.PALETTE_LABELS[palette.id], `${palette.id}: подпись в PALETTE_LABELS`).toBe(
        palette.label,
      );
    }

    const cases: unknown[] = [
      {},
      null,
      { palette: 'mist', accent: 'brown', pattern: 'grid', glass: true, font: 'nunito' },
      { palette: 'mist', accent: 'brown', pattern: 'grid', glass: true, glassAlpha: 60, font: 'nunito' },
      { glassAlpha: '80' },
      { glassAlpha: 10 },
      { glassAlpha: 'garbage' },
      { fill: { light: 'mist', dark: 'night' }, accent: 'teal', fillDensity: { light: 72, dark: 100 } },
      { fill: { light: 'mint' }, accent: 'green', bg: 'pattern', pattern: 'dots' },
      { bgColor: { light: 'lavender' }, accent: 'orange', photo: { fileId: 1, url: '/x' } },
      { palette: 'sand', accent: 'teal', bgSaturation: 60, patternAlpha: 100, patternColor: { light: 'sky' } },
      { palette: 'unknown', accent: 'unknown', pattern: 'zigzag', glass: 'yes', font: 'comic' },
    ];
    for (const raw of cases) {
      expect(
        backTune.normalizeThemeTune(raw),
        `нормализация совпадает для ${JSON.stringify(raw)}`,
      ).toEqual(frontTune.normalizeTune(raw));
    }
  });

  test('старая форма JSON: fill/bgColor → палитра, акцент, glass; старые поля отбрасываются', () => {
    const n = frontTune.normalizeTune;

    expect(n({ fill: { light: 'mist', dark: 'night' }, accent: 'teal' })).toMatchObject({
      palette: 'mist',
      accent: 'teal',
    });
    expect(n({ fill: { light: 'mint', dark: 'pine' }, accent: 'green' })).toMatchObject({
      palette: 'garden',
      accent: 'green',
    });
    expect(n({ fill: { light: 'sand', dark: 'graphite' }, accent: 'brown' })).toMatchObject({
      palette: 'sand',
      accent: 'brown',
    });
    expect(n({ fill: { light: 'lilac', dark: 'plum' }, accent: 'orange' })).toMatchObject({
      palette: 'lilac',
      accent: 'orange',
    });

    expect(n({ bgColor: { light: 'lavender', dark: 'berry' }, accent: 'orange' })).toMatchObject({
      palette: 'lilac',
      accent: 'orange',
    });
    expect(n({ bgColor: { light: 'sky', dark: 'indigo' }, accent: 'teal' })).toMatchObject({
      palette: 'mist',
      accent: 'teal',
    });
    expect(n({ bgColor: { light: 'graphite', dark: 'graphite' }, accent: 'teal' })).toMatchObject({
      palette: 'graphite',
      accent: 'teal',
    });
    expect(
      n({
        fill: { light: 'theme', dark: 'night' },
        bgColor: { light: 'plain', dark: 'plain' },
        accent: 'teal',
      }),
    ).toMatchObject({ palette: 'clean', accent: 'teal' });

    expect(n({ palette: 'mist', accent: 'orange' }).accent, 'оранжевый не в списке Дымки').toBe(
      'indigo',
    );
    expect(n({ palette: 'garden', accent: 'orange' }).accent, 'оранжевый не в списке Сада').toBe(
      'green',
    );
    expect(n({ fill: { light: 'sand' }, accent: 'green' }).accent, 'зелёный не в списке Песка').toBe(
      'brown',
    );

    expect(n({ fillDensity: { light: 72, dark: 100 } }).glass, 'светлая 72% — стекло').toBe(true);
    expect(n({ fillDensity: { light: 100, dark: 72 } }).glass, 'тёмная 72% — стекло').toBe(true);
    expect(n({ fillDensity: { light: 100, dark: 100 } }).glass, 'обе 100% — сплошные').toBe(false);
    expect(n({ fillDensity: { light: '18', dark: '100' } }).glass, 'строка-число читается').toBe(
      true,
    );
    expect(
      n({ glass: false, fillDensity: { light: 72, dark: 72 } }).glass,
      'новое поле glass важнее старой плотности',
    ).toBe(false);

    expect(
      n({
        bg: 'pattern',
        pattern: 'grid',
        font: 'nunito',
        patternColor: { light: 'lavender', dark: 'berry' },
        patternAlpha: 100,
        bgSaturation: 80,
      }),
    ).toMatchObject({ pattern: 'grid', font: 'nunito' });

    const legacy = n({
      accent: 'teal',
      fill: { light: 'mist', dark: 'night' },
      fillDensity: { light: 72, dark: 100 },
      bg: 'image',
      bgColor: { light: 'sky', dark: 'indigo' },
      bgSaturation: 100,
      pattern: 'dots',
      patternColor: { light: 'lavender', dark: 'berry' },
      patternAlpha: 100,
      font: 'manrope',
      photo: { fileId: 7, url: '/api/files/stream?fileKey=abc' },
    });
    expect(Object.keys(legacy).sort()).toEqual([
      'accent',
      'font',
      'glass',
      'glassAlpha',
      'palette',
      'pattern',
    ]);
    expect(JSON.stringify(legacy), 'ни старых полей, ни фото в результате').not.toMatch(
      /photo|bgColor|patternColor|bgSaturation|patternAlpha|fillDensity|"bg"/,
    );
    expect(legacy, 'старая форма с фото привела к осмысленному виду').toEqual({
      palette: 'mist',
      accent: 'teal',
      pattern: 'dots',
      glass: true,
      font: 'manrope',
      glassAlpha: 72,
    });

    expect(n({ palette: 'unknown', accent: 'unknown', pattern: 'zigzag', glass: 'yes', font: 'comic' }))
      .toEqual(frontTune.DEFAULT_TUNE);
    expect(n(null)).toEqual(frontTune.DEFAULT_TUNE);
    expect(n('строка')).toEqual(frontTune.DEFAULT_TUNE);
    expect(n([])).toEqual(frontTune.DEFAULT_TUNE);
  });

  test('стекло: glassAlpha зажимается в 55–95, строки-числа читаются, мусор/старая форма → база', () => {
    const n = frontTune.normalizeTune;
    const back = backTune.normalizeThemeTune;

    expect(n({ glassAlpha: 40 }).glassAlpha, 'ниже 55 → 55').toBe(55);
    expect(n({ glassAlpha: 99 }).glassAlpha, 'выше 95 → 95').toBe(95);
    expect(n({ glassAlpha: '80' }).glassAlpha, 'строка с числом').toBe(80);
    expect(n({ glassAlpha: 60.4 }).glassAlpha, 'округляется').toBe(60);
    expect(n({ glassAlpha: 'abc' }).glassAlpha, 'мусор → дефолт').toBe(72);
    expect(n({ glassAlpha: null }).glassAlpha, 'null → дефолт').toBe(72);
    expect(n({ glassAlpha: '' }).glassAlpha, 'пустая строка → дефолт').toBe(72);
    expect(n({ glassAlpha: '  ' }).glassAlpha, 'пробелы → дефолт').toBe(72);
    expect(n({ glass: true }).glassAlpha, 'старый { glass: true } → 72').toBe(72);
    expect(n({ glass: true, fillDensity: { light: 18, dark: 100 } }), 'старая форма → 72').toMatchObject({
      glass: true,
      glassAlpha: 72,
    });
    expect(n({ glass: true, glassAlpha: 60 }).glassAlpha, 'новое поле сохраняется').toBe(60);
    expect(n({ glass: false, glassAlpha: 60 }), 'glass: false не ломает альфу').toMatchObject({
      glass: false,
      glassAlpha: 60,
    });

    const withGlass = { ...frontTune.DEFAULT_TUNE, glass: true, glassAlpha: 60 };
    expect(n({ palette: 'mist' }, withGlass).glassAlpha, 'PATCH без glassAlpha — текущее значение').toBe(60);
    expect(n({ glassAlpha: 'мусор' }, withGlass).glassAlpha, 'мусор при PATCH — база').toBe(60);

    // Зеркало сервера ведёт себя так же.
    for (const raw of [
      { glassAlpha: 40 },
      { glassAlpha: 99 },
      { glassAlpha: '80' },
      { glassAlpha: 'abc' },
      { glass: true },
      { glass: false, glassAlpha: 60 },
    ]) {
      expect(back(raw), `сервер: ${JSON.stringify(raw)}`).toEqual(n(raw));
    }
  });

  test('«Чистые темы»: glassAlpha не важен при glass: false; style и классы пусты', () => {
    const cleanWithAlpha = { ...frontTune.DEFAULT_TUNE, glassAlpha: 60 };
    expect(frontTune.isCleanTune(cleanWithAlpha), 'сплошные с любой альфой — чистые темы').toBe(true);
    expect(frontTune.tuneToInlineStyle(cleanWithAlpha, false), 'style пуст').toBe('');
    expect(frontTune.tuneToHtmlClasses(cleanWithAlpha, false), 'классов нет').toEqual([]);

    const glassTune = { palette: 'mist', accent: 'indigo', pattern: 'none', glass: true, glassAlpha: 60, font: 'rubik' };
    expect(frontTune.tuneToInlineStyle(glassTune, false), 'glassAlpha 60 → 60%').toContain(
      '--surface-fill-alpha:60%',
    );
  });

  test('палитра + акцент из её списка; смена набора сбрасывает недопустимый акцент', () => {
    for (const palette of PALETTE_TABLE) {
      for (const accent of palette.accents) {
        expect(
          frontTune.normalizeTune({ palette: palette.id, accent }),
          `${palette.id} + ${accent}: допустимая пара сохраняется`,
        ).toMatchObject({ palette: palette.id, accent });
      }
      const forbidden = frontTune.ACCENTS.filter((accent) => !palette.accents.includes(accent));
      for (const accent of forbidden) {
        expect(
          frontTune.normalizeTune({ palette: palette.id, accent }).accent,
          `${palette.id}: недопустимый ${accent} → дефолт палитры`,
        ).toBe(palette.accents[0]);
      }
    }

    expect(frontTune.normalizeTune({ palette: 'mist', accent: 'orange' })).toMatchObject({
      palette: 'mist',
      accent: 'indigo',
    });
    expect(frontTune.normalizeTune({ palette: 'sand', accent: 'teal' })).toMatchObject({
      palette: 'sand',
      accent: 'brown',
    });
    expect(frontTune.normalizeTune({ palette: 'garden', accent: 'teal' })).toMatchObject({
      palette: 'garden',
      accent: 'teal',
    });
  });

  test('«Чистые темы» = <html> без классов и без style; палитры дают классы по таблице', () => {
    expect(frontTune.DEFAULT_TUNE).toEqual({
      palette: 'clean',
      accent: 'indigo',
      pattern: 'none',
      glass: false,
      font: 'rubik',
      glassAlpha: 72,
    });
    for (const dark of [false, true]) {
      expect(frontTune.tuneToHtmlClasses(frontTune.DEFAULT_TUNE, dark), 'чистые темы: классов нет').toEqual(
        [],
      );
      expect(frontTune.tuneToInlineStyle(frontTune.DEFAULT_TUNE, dark), 'чистые темы: style пуст').toBe(
        '',
      );
      expect(frontTune.tuneToBackdrop(frontTune.DEFAULT_TUNE, dark), 'чистые темы: слоёв нет').toEqual({
        tintClass: null,
        patternClass: null,
      });
      expect(frontTune.isCleanTune(frontTune.DEFAULT_TUNE)).toBe(true);
    }

    for (const palette of PALETTE_TABLE) {
      for (const side of ['light', 'dark'] as const) {
        const dark = side === 'dark';
        const accent = palette.accents[0]!;
        const tune = { palette: palette.id, accent, pattern: 'none', glass: false, glassAlpha: 72, font: 'rubik' };
        const classes = frontTune.tuneToHtmlClasses(tune, dark);
        const fill = palette.fill[side];
        const expected: string[] = [];
        if (!(palette.id === 'clean' && accent === 'indigo')) expected.push(`accent-${accent}`);
        if (fill && fill !== 'theme') expected.push(`fill-${fill}`);
        expect(classes, `${palette.id}/${side}: классы`).toEqual(expected);

        const style = frontTune.tuneToInlineStyle(tune, dark);
        expect(style, `${palette.id}/${side}: доля тонировки`).toBe(
          palette.wash[side] ? '--page-bg-tint-mix:16%' : '',
        );
        const backdrop = frontTune.tuneToBackdrop(tune, dark);
        expect(backdrop.tintClass, `${palette.id}/${side}: холст`).toBe(
          palette.wash[side] ? `page-bg-tint wash-${palette.wash[side]}` : null,
        );
        expect(backdrop.patternClass, `${palette.id}/${side}: узора нет`).toBeNull();
      }
    }

    const pastelPattern = {
      palette: 'mist',
      accent: 'indigo',
      pattern: 'dots',
      glass: true,
      glassAlpha: 72,
      font: 'rubik',
    };
    expect(frontTune.tuneToHtmlClasses(pastelPattern, false)).toEqual([
      'accent-indigo',
      'fill-mist',
      'surface-glass',
    ]);
    expect(frontTune.tuneToInlineStyle(pastelPattern, false)).toBe(
      '--surface-fill-alpha:72%;--page-bg-tint-mix:16%;--pattern-opacity:0.20',
    );
    expect(
      frontTune.tuneToInlineStyle({ ...pastelPattern, glassAlpha: 60 }, false),
      'glassAlpha 60 → --surface-fill-alpha:60%',
    ).toBe('--surface-fill-alpha:60%;--page-bg-tint-mix:16%;--pattern-opacity:0.20');
    expect(frontTune.tuneToBackdrop(pastelPattern, false)).toEqual({
      tintClass: 'page-bg-tint wash-sky',
      patternClass: 'pattern pattern-dots wash-sky',
    });
    const cleanPattern = { ...frontTune.DEFAULT_TUNE, pattern: 'grid' };
    expect(frontTune.tuneToBackdrop(cleanPattern, false), 'у clean узор без wash-*').toEqual({
      tintClass: null,
      patternClass: 'pattern pattern-grid',
    });
    expect(frontTune.tuneToInlineStyle(cleanPattern, false)).toBe('--pattern-opacity:0.20');
  });
});

/* ═══════════════════ 1. API: лимит, CRUD, белый список ═══════════════════ */

let token = '';

test.describe('Профили вида: сервер (API)', () => {
  test.beforeAll(async () => {
    token = await adminToken();
    await resetProfiles(token);
  });

  test.afterAll(async () => {
    await resetProfiles(token);
  });

  test('три профиля создаются, четвёртый — 409 PROFILE_LIMIT; PATCH/DELETE работают, чужой id — 404', async () => {
    await resetProfiles(token);

    const names = ['e2e тема 1', 'e2e тема 2', 'e2e тема 3'];
    const settings = [
      { palette: 'mist', accent: 'teal' },
      { palette: 'garden', accent: 'green', glass: true },
      { palette: 'sand', accent: 'brown', pattern: 'dots' },
    ];
    const created: ApiProfile[] = [];
    for (const [index, name] of names.entries()) {
      created.push(await createProfile(token, name, settings[index]!));
    }

    const list = await listProfiles(token);
    expect(list.limit, 'лимит приходит с сервера').toBe(PROFILE_LIMIT);
    expect(list.items.map((item) => item.name), 'порядок по id ASC').toEqual(names);
    expect(list.items.map((item) => item.id)).toEqual(
      [...created.map((item) => item.id)].sort((a, b) => a - b),
    );
    expect(list.items.map((item) => item.settings.palette)).toEqual(['mist', 'garden', 'sand']);
    expect(list.items.map((item) => item.settings.accent)).toEqual(['teal', 'green', 'brown']);
    for (const item of list.items) {
      expect(Object.keys(item.settings).sort(), 'в ответе все шесть полей новой формы').toEqual([
        'accent',
        'font',
        'glass',
        'glassAlpha',
        'palette',
        'pattern',
      ]);
    }

    const fourth = await axios.post(
      '/theme-profiles',
      { name: 'e2e тема 4', settings: {} },
      auth(token),
    );
    expect(fourth.status, 'четвёртый профиль — 409').toBe(409);
    expect(fourth.data.code).toBe('PROFILE_LIMIT');
    expect(fourth.data.message).toContain(LIMIT_HINT);

    const renamed = await axios.patch(
      `/theme-profiles/${created[0]!.id}`,
      { name: '  e2e переименована  ' },
      auth(token),
    );
    expect(renamed.status, 'PATCH имени').toBe(200);
    expect(renamed.data.name, 'имя режется по trim').toBe('e2e переименована');

    const deleted = await axios.delete(`/theme-profiles/${created[0]!.id}`, auth(token));
    expect(deleted.status, 'DELETE — 204 без тела').toBe(204);

    const afterDelete = await listProfiles(token);
    expect(afterDelete.items.map((item) => item.id)).not.toContain(created[0]!.id);
    expect(afterDelete.items).toHaveLength(PROFILE_LIMIT - 1);

    const again = await createProfile(token, 'e2e тема 4', {});
    expect(again.id).toBeGreaterThan(0);

    const gone = await axios.delete(`/theme-profiles/${created[0]!.id}`, auth(token));
    expect(gone.status, 'повторное удаление — 404').toBe(404);
    expect(gone.data.code).toBe('THEME_PROFILE_NOT_FOUND');

    const unknown = await axios.patch('/theme-profiles/99999999', { name: 'x' }, auth(token));
    expect(unknown.status, 'несуществующий id — 404').toBe(404);
    expect(unknown.data.code).toBe('THEME_PROFILE_NOT_FOUND');
  });

  test('новая форма settings: белый список, 201/200 без 400, PATCH сливается с текущими', async () => {
    await resetProfiles(token);

    const garbage = await createProfile(token, '  e2e нормализация  ', {
      palette: 'unknown',
      accent: 'unknown',
      pattern: 'zigzag',
      glass: 'yes',
      glassAlpha: 'много',
      font: 'comic',
    });
    expect(garbage.name, 'имя после trim').toBe('e2e нормализация');
    expect(garbage.settings, 'мусор заменён дефолтом').toEqual({
      palette: 'clean',
      accent: 'indigo',
      pattern: 'none',
      glass: false,
      font: 'rubik',
      glassAlpha: 72,
    });

    const valid = await createProfile(token, 'e2e валидная', {
      palette: 'lilac',
      accent: 'orange',
      pattern: 'grid',
      glass: true,
      glassAlpha: 60,
      font: 'manrope',
    });
    expect(valid.settings).toEqual({
      palette: 'lilac',
      accent: 'orange',
      pattern: 'grid',
      glass: true,
      font: 'manrope',
      glassAlpha: 60,
    });

    const badAccent = await createProfile(token, 'e2e чужой акцент', {
      palette: 'mist',
      accent: 'orange',
    });
    expect(badAccent.settings.accent, 'оранжевый не в списке Дымки → дефолт').toBe('indigo');
    expect(badAccent.settings.palette).toBe('mist');

    const blank = await axios.post('/theme-profiles', { name: '   ', settings: {} }, auth(token));
    expect(blank.status, 'имя из пробелов — 400').toBe(400);

    const long = await axios.post(
      '/theme-profiles',
      { name: 'я'.repeat(41), settings: {} },
      auth(token),
    );
    expect(long.status, 'имя длиннее 40 — 400').toBe(400);

    const patched = await axios.patch(
      `/theme-profiles/${valid.id}`,
      { settings: { palette: 'mist' } },
      auth(token),
    );
    expect(patched.status, 'PATCH настроек').toBe(200);
    expect(patched.data.settings, 'lilac+orange → mist: недопустимый orange → indigo (дефолт)').toEqual({
      palette: 'mist',
      accent: 'indigo',
      pattern: 'grid',
      glass: true,
      font: 'manrope',
      glassAlpha: 60,
    });

    const fontOnly = await axios.patch(
      `/theme-profiles/${valid.id}`,
      { settings: { font: 'nunito' } },
      auth(token),
    );
    expect(fontOnly.status).toBe(200);
    expect(fontOnly.data.settings).toEqual({
      palette: 'mist',
      accent: 'indigo',
      pattern: 'grid',
      glass: true,
      font: 'nunito',
      glassAlpha: 60,
    });

    const accentOk = await axios.patch(
      `/theme-profiles/${valid.id}`,
      { settings: { accent: 'teal' } },
      auth(token),
    );
    expect(accentOk.status).toBe(200);
    expect(accentOk.data.settings.accent, 'teal есть в списке Дымки').toBe('teal');

    const alphaOk = await axios.patch(
      `/theme-profiles/${valid.id}`,
      { settings: { glassAlpha: 88 } },
      auth(token),
    );
    expect(alphaOk.status, 'PATCH glassAlpha — 200 без 400').toBe(200);
    expect(alphaOk.data.settings.glassAlpha, 'PATCH уносит плотность стекла').toBe(88);

    const alphaClamped = await axios.patch(
      `/theme-profiles/${valid.id}`,
      { settings: { glassAlpha: 12 } },
      auth(token),
    );
    expect(alphaClamped.status, 'PATCH glassAlpha вне диапазона — не 400').toBe(200);
    expect(alphaClamped.data.settings.glassAlpha, 'ниже 55 зажато в 55').toBe(55);
    expect(alphaClamped.data.settings.palette, 'остальные поля не сброшены').toBe('mist');
  });

  test('старая форма settings (fill/bgColor/fillDensity/фото/…) — 201/200 и нормализация', async () => {
    await resetProfiles(token);

    const legacy = await axios.post(
      '/theme-profiles',
      {
        name: 'e2e legacy форма',
        settings: {
          accent: 'orange',
          fill: { light: 'lilac', dark: 'plum' },
          fillDensity: { light: 72, dark: 100 },
          bg: 'image',
          bgColor: { light: 'lavender', dark: 'berry' },
          bgSaturation: 80,
          pattern: 'dots',
          patternColor: { light: 'lavender', dark: 'berry' },
          patternAlpha: 100,
          font: 'nunito',
          photo: { fileId: 7, url: '/api/files/stream?fileKey=legacy' },
        },
      },
      auth(token),
    );
    expect(legacy.status, 'старая форма принимается без 400').toBe(201);
    expect(legacy.data.settings, 'старая форма переведена в новую').toEqual({
      palette: 'lilac',
      accent: 'orange',
      pattern: 'dots',
      glass: true,
      font: 'nunito',
      glassAlpha: 72,
    });
    expect(JSON.stringify(legacy.data.settings), 'старые поля/фото не вернулись').not.toMatch(
      /photo|bgColor|patternColor|bgSaturation|patternAlpha|fillDensity|"bg"/,
    );

    const byBgColor = await axios.post(
      '/theme-profiles',
      {
        name: 'e2e legacy bgColor',
        settings: { bgColor: { light: 'sky', dark: 'indigo' }, accent: 'teal' },
      },
      auth(token),
    );
    expect(byBgColor.status).toBe(201);
    expect(byBgColor.data.settings).toMatchObject({
      palette: 'mist',
      accent: 'teal',
      glass: false,
      glassAlpha: 72,
    });

    const patched = await axios.patch(
      `/theme-profiles/${legacy.data.id}`,
      { settings: { fill: { light: 'mint', dark: 'pine' }, accent: 'green', fillDensity: { light: 100, dark: 100 } } },
      auth(token),
    );
    expect(patched.status, 'PATCH старой формой — 200').toBe(200);
    expect(patched.data.settings, 'PATCH старой формы нормализован поверх текущих').toEqual({
      palette: 'garden',
      accent: 'green',
      pattern: 'dots',
      glass: false,
      font: 'nunito',
      glassAlpha: 72,
    });

    const empty = await createProfile(token, 'e2e пустые', {});
    expect(empty.settings).toEqual({
      palette: 'clean',
      accent: 'indigo',
      pattern: 'none',
      glass: false,
      font: 'rubik',
      glassAlpha: 72,
    });
  });
});

/* ───────────── группа включается только при `E2E_USE_BROWSER=true` ───────────── */
const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/* ═══════════════════ 2. панель «Настройки вида» (UI) ═══════════════════ */

uiDescribe('Профили вида: панель в шапке (UI)', () => {
  test.beforeAll(async () => {
    token = await adminToken();
    await resetProfiles(token);
  });

  test.afterAll(async () => {
    await resetProfiles(token);
  });

  test('панель открывается из шапки; при 3 профилях «Создать профиль» disabled и видна подсказка о лимите', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    await resetProfiles(token);
    const created: ApiProfile[] = [];
    for (const name of ['e2e один', 'e2e два', 'e2e три']) {
      created.push(await createProfile(token, name, {}));
    }

    await openApp(page);
    await openThemePanel(page);

    await expect(profilesSection(page), 'счётчик профилей').toContainText('3 из 3');
    for (const name of ['e2e один', 'e2e два', 'e2e три']) {
      await expect(profileRow(page, name), `строка профиля «${name}»`).toBeVisible();
    }

    const createButton = page.getByRole('button', { name: 'Создать профиль' });
    await expect(createButton, 'на трёх профилях создание недоступно').toBeDisabled();
    await expect(profilesSection(page), 'подсказка о лимите').toContainText(LIMIT_HINT);

    await axios.delete(`/theme-profiles/${created[0]!.id}`, auth(token));
    await page.keyboard.press('Escape');
    await expect(createButton, 'после Escape панель закрылась').toBeHidden();

    await openThemePanel(page);
    await expect(profilesSection(page), 'счётчик после удаления').toContainText('2 из 3');
    await expect(page.getByRole('button', { name: 'Создать профиль' })).toBeEnabled();
    await expect(profilesSection(page), 'подсказки о лимите больше нет').not.toContainText(
      LIMIT_HINT,
    );
  });

  test('выбор профиля ставит классы палитры и меняет --ui-primary, вид живёт после перезагрузки и в SSR', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    await resetProfiles(token);
    const profile = await createProfile(token, 'e2e морская волна', {
      palette: 'mist',
      accent: 'teal',
      pattern: 'dots',
      glass: true,
      font: 'manrope',
    });

    await openApp(page);

    const brandPrimary = await resolveColor(page, 'var(--ui-primary)');
    expect(profileClasses(await htmlClasses(page)), 'на чистом виде классов профиля нет').toEqual(
      [],
    );

    await openThemePanel(page);
    await profileRow(page, profile.name).click();

    const side = await themeSide(page);
    const fill = side === 'dark' ? 'fill-night' : 'fill-mist';
    const wash = side === 'dark' ? 'wash-indigo' : 'wash-sky';

    await expect(page.locator('html')).toHaveClass(/accent-teal/);
    await expect(page.locator('html')).toHaveClass(new RegExp(fill));
    await expect(page.locator('html')).toHaveClass(/font-manrope/);
    await expect(page.locator('html')).toHaveClass(/surface-glass/);
    expect(await resolveColor(page, 'var(--ui-primary)'), '--ui-primary переключился').not.toBe(
      brandPrimary,
    );
    expect(await rootVar(page, '--surface-fill-alpha'), 'стекло — 72%').toBe('72%');
    expect(await rootVar(page, '--page-bg-tint-mix'), 'доля тонировки палитры — 16%').toBe('16%');
    expect(parseFloat(await rootVar(page, '--pattern-opacity')), 'узор — 0.20').toBeCloseTo(0.2, 2);
    await expect(tintLayer(page), 'слой холста палитры').toHaveClass(new RegExp(wash));
    await expect(patternLayer(page), 'слой узора цвета палитры').toHaveClass(/pattern-dots/);
    await expect(patternLayer(page)).toHaveClass(new RegExp(wash));

    await expect.poll(() => cookieValue(page, ACTIVE_COOKIE), { message: 'cookie активного профиля', timeout: 5_000 }).toBe(
      String(profile.id),
    );

    await page.goto(`${BASE_URL}/cards`);
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator('html')).toHaveClass(/accent-teal/);
    await expect(page.locator('html')).toHaveClass(/font-manrope/);
    await expect(page.locator('html')).toHaveClass(/surface-glass/);
    expect(await rootVar(page, '--surface-fill-alpha'), 'стекло после перезагрузки').toBe('72%');
    expect(parseFloat(await rootVar(page, '--pattern-opacity')), 'узор после перезагрузки').toBeCloseTo(
      0.2,
      2,
    );

    const ssr = await page.request.get(`${BASE_URL}/cards`);
    expect(ssr.status(), 'SSR-ответ /cards').toBe(200);
    const tag = ssrHtmlTag(await ssr.text());
    expect(tag, 'классы профиля в SSR-разметке').toContain('accent-teal');
    expect(tag, 'палитра в SSR-разметке').toContain(`fill-${side === 'dark' ? 'night' : 'mist'}`);
    expect(tag, 'стекло в SSR-разметке').toContain('surface-glass');
    expect(tag, 'числа вида в SSR-разметке').toContain('--surface-fill-alpha:72%');
  });

  test('«Вернуть чистые темы»: <html> без классов и без style, профили остаются', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    await resetProfiles(token);
    await createProfile(token, 'e2e чистая', { palette: 'garden', accent: 'green', glass: true });

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e чистая').click();
    await expect(page.locator('html')).toHaveClass(/accent-green/);
    await expect(page.locator('html')).toHaveClass(/surface-glass/);

    await page.getByRole('button', { name: 'Вернуть чистые темы' }).click();

    await expectCleanHtml(page);
    await expect.poll(() => cookieValue(page, ACTIVE_COOKIE), { message: 'cookie активного профиля снята', timeout: 5_000 }).toBeUndefined();
    await expect(page.getByText(CLEAN_STATE_TEXT, { exact: true })).toBeVisible();

    await expect(profileRow(page, 'e2e чистая'), 'профиль остался в списке').toBeVisible();
    await expect(profilesSection(page)).toContainText('1 из 3');
    expect((await listProfiles(token)).items, 'на сервере профиль на месте').toHaveLength(1);

    await page.reload();
    await waitForHydration(page);
    await expectCleanHtml(page);
  });

  test('удаление активного профиля возвращает чистые темы и убирает строку из списка', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    await resetProfiles(token);
    await createProfile(token, 'e2e удаляемая', { palette: 'sand', accent: 'brown' });

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e удаляемая').click();
    await expect(page.locator('html')).toHaveClass(/accent-brown/);

    await page.getByRole('button', { name: 'Удалить профиль' }).click();
    await expect(page.getByText(/Удалить профиль «e2e удаляемая»\?/)).toBeVisible();
    await page.getByRole('button', { name: 'Удалить', exact: true }).click();

    await expect(page.getByText(CLEAN_STATE_TEXT, { exact: true })).toBeVisible();
    await expectCleanHtml(page);
    await expect.poll(() => cookieValue(page, ACTIVE_COOKIE), { message: 'cookie активного профиля снята', timeout: 5_000 }).toBeUndefined();

    await expect(profileRow(page, 'e2e удаляемая'), 'строки профиля больше нет').toHaveCount(0);
    await expect(profilesSection(page)).toContainText('0 из 3');
    expect((await listProfiles(token)).items, 'на сервере профилей нет').toHaveLength(0);

    await page.reload();
    await waitForHydration(page);
    await expectCleanHtml(page);
  });

  test('пять блоков без удалённых контролов: палитра+акцент из списка, сброс чужого акцента, узор, стекло, шрифт → PATCH', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);
    const page = connectedPage;

    await resetProfiles(token);
    const profile = await createProfile(token, 'e2e контролы', {});

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, profile.name).click();

    const dialog = page.locator('[role="dialog"]');

    await expect(dialog.locator('input[type="file"]'), 'загрузки фото нет').toHaveCount(0);
    await expect(dialog.getByRole('slider'), 'ни одного ползунка').toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Цвет', exact: true }), 'режима «Цвет» нет').toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Фото', exact: true }), 'режима «Фото» нет').toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Тема', exact: true }), 'режима «Тема» нет').toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Загрузить', exact: true }), 'кнопки загрузки нет').toHaveCount(0);
    await expect(dialog.getByText(/Заливка полей|Насыщенность фона|Прозрачность узора|Цвет фона/)).toHaveCount(0);

    for (const label of ['theme-palette-label', 'theme-accent-label', 'theme-pattern-label', 'theme-glass-label', 'theme-font-label']) {
      await expect(dialog.locator(`[id="${label}"]`), `заголовок блока ${label}`).toBeVisible();
    }
    await expect(dialog.locator('button[aria-label^="Набор:"]'), 'шесть плиток набора').toHaveCount(6);
    for (const palette of PALETTE_TABLE) {
      await expect(
        paletteButton(page, palette.label),
        `плитка набора «${palette.label}»`,
      ).toBeVisible();
    }
    await expect(glassButton(page, 'Сплошные')).toHaveAttribute('aria-pressed', 'true');
    await expect(glassButton(page, 'Стекло')).toHaveAttribute('aria-pressed', 'false');

    await expect(page.locator('[role="dialog"] button[aria-label^="Основной цвет:"]')).toHaveCount(5);

    await accentButton(page, 'Оранжевый').click();
    await expect(page.locator('html')).toHaveClass(/accent-orange/);

    await paletteButton(page, 'Дымка').click();
    const side = await themeSide(page);
    const wash = side === 'dark' ? 'wash-indigo' : 'wash-sky';
    const fill = side === 'dark' ? 'fill-night' : 'fill-mist';
    await expect(page.locator('html'), 'акцент набора Дымка — Индиго').toHaveClass(/accent-indigo/);
    await expect(page.locator('html'), 'старого акцента нет').not.toHaveClass(/accent-orange/);
    await expect(page.locator('html'), 'заливка палитры').toHaveClass(new RegExp(fill));
    await expect(tintLayer(page), 'холст палитры').toHaveClass(/page-bg-tint/);
    await expect(tintLayer(page)).toHaveClass(new RegExp(wash));
    expect(await rootVar(page, '--page-bg-tint-mix'), 'доля тонировки 16%').toBe('16%');
    expect(await htmlStyle(page), 'style несёт только долю тонировки').toMatch(
      /--page-bg-tint-mix:\s*16%/,
    );
    await expect(accentButton(page, 'Индиго')).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.locator('button[aria-label^="Основной цвет:"]'), 'у Дымки три акцента').toHaveCount(3);
    for (const label of ['Индиго', 'Бирюзовый', 'Коричневый']) {
      await expect(accentButton(page, label), `акцент Дымки «${label}»`).toBeVisible();
    }
    await expect(accentButton(page, 'Зелёный'), 'зелёного в Дымке нет').toHaveCount(0);

    await accentButton(page, 'Бирюзовый').click();
    await expect(page.locator('html')).toHaveClass(/accent-teal/);
    await paletteButton(page, 'Сад').click();
    await expect(page.locator('html'), 'бирюзовый есть в Саду — остаётся').toHaveClass(/accent-teal/);
    await paletteButton(page, 'Песок').click();
    await expect(page.locator('html'), 'в Песке бирюзового нет → дефолт brown').toHaveClass(
      /accent-brown/,
    );
    await expect(page.locator('html')).not.toHaveClass(/accent-teal/);

    await expect(patternButton(page, 'Точки')).toBeVisible();
    await expect(patternButton(page, 'Сетка')).toBeVisible();
    await patternButton(page, 'Сетка').click();
    await expect(patternButton(page, 'Сетка')).toHaveAttribute('aria-pressed', 'true');
    expect(parseFloat(await rootVar(page, '--pattern-opacity')), 'прозрачность узора 0.20').toBeCloseTo(
      0.2,
      2,
    );
    await expect(patternLayer(page), 'слой узора').toHaveClass(/pattern-grid/);
    await expect(patternLayer(page), 'узор цвета палитры').toHaveClass(
      new RegExp(side === 'dark' ? 'wash-amber' : 'wash-sand'),
    );

    await glassButton(page, 'Стекло').click();
    await expect(page.locator('html')).toHaveClass(/surface-glass/);
    expect(await rootVar(page, '--surface-fill-alpha'), 'стекло — 72% по умолчанию').toBe('72%');

    // Ползунок «Прозрачность стекла» виден при стекле: дефолт 28% (плотность 72%).
    const opacitySlider = page.getByRole('slider', { name: 'Прозрачность стекла' });
    await expect(opacitySlider, 'ползунок прозрачности виден при стекле').toBeVisible();
    await expect(opacitySlider, 'дефолт прозрачности — 28%').toHaveAttribute('aria-valuenow', '28');
    await expect(
      page.locator('section[aria-labelledby="theme-glass-label"]').getByText('28%', { exact: true }),
      'подпись значения 28%',
    ).toBeVisible();

    // Сдвиг на 45% прозрачности → плотность 55%.
    await opacitySlider.focus();
    await opacitySlider.press('End');
    await expect(opacitySlider, 'ползунок на 45%').toHaveAttribute('aria-valuenow', '45');
    await expect
      .poll(() => rootVar(page, '--surface-fill-alpha'), { timeout: 10_000, message: 'прозрачность 45% → плотность 55%' })
      .toBe('55%');

    await glassButton(page, 'Сплошные').click();
    await expect(page.locator('html')).not.toHaveClass(/surface-glass/);
    expect(await rootVar(page, '--surface-fill-alpha'), 'сплошные — 100%').toBe('100%');
    await expect(opacitySlider, 'при сплошных ползунка прозрачности нет').toHaveCount(0);

    await page.getByRole('button', { name: 'Nunito', exact: true }).click();
    await expect(page.locator('html')).toHaveClass(/font-nunito/);

    await glassButton(page, 'Стекло').click();
    await expect(saveButton(page), 'при правках сохранение доступно').toBeEnabled();
    const patch = page.waitForRequest(
      (request) =>
        request.url().includes(`/api/theme-profiles/${profile.id}`) && request.method() === 'PATCH',
      { timeout: 20_000 },
    );
    await saveButton(page).click();
    const payload = (await patch).postDataJSON() as { settings?: Record<string, any> };

    expect(Object.keys(payload.settings ?? {}).sort(), 'PATCH новой формы').toEqual([
      'accent',
      'font',
      'glass',
      'glassAlpha',
      'palette',
      'pattern',
    ]);
    expect(payload.settings, 'PATCH уносит выбор').toEqual({
      palette: 'sand',
      accent: 'brown',
      pattern: 'grid',
      glass: true,
      font: 'nunito',
      glassAlpha: 55,
    });

    await expect(saveButton(page), 'после сохранения правок нет').toBeDisabled();
    const stored = (await listProfiles(token)).items.find((item) => item.id === profile.id);
    expect(stored?.settings, 'на сервере — новая форма').toEqual({
      palette: 'sand',
      accent: 'brown',
      pattern: 'grid',
      glass: true,
      font: 'nunito',
      glassAlpha: 55,
    });
  });

  test('glass из профиля делает панели полупрозрачными, а форму берёт из токенов', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    await resetProfiles(token);
    await createProfile(token, 'e2e стекло', {
      palette: 'graphite',
      accent: 'indigo',
      glass: true,
      glassAlpha: 60,
    });

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e стекло').click();
    await page.keyboard.press('Escape');

    await expect(page.locator('html')).toHaveClass(/surface-glass/);
    expect(await rootVar(page, '--surface-fill-alpha'), 'плотность из профиля — 60%').toBe('60%');

    const panel = page.locator('main .surface-panel').first();
    await expect(panel, 'панель контента на главной').toBeVisible();
    const look = await panel.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        radius: style.borderRadius,
        borderTopWidth: style.borderTopWidth,
        backgroundColor: style.backgroundColor,
        backdropFilter: style.backdropFilter,
      };
    });

    expect(look.radius, 'радиус панели из --radius-panel').toBe(
      `${await resolveLength(page, 'var(--radius-panel)')}px`,
    );
    expect(look.borderTopWidth, 'границу даёт border, а не ring').toBe('1px');
    expect(alphaOf(look.backgroundColor), 'стекло 60% — фон полупрозрачный').toBeCloseTo(0.6, 2);
    expect(look.backdropFilter, 'стекло — размытие').toContain('blur');
  });

  test('старый профиль (JSON старой формы, в т.ч. с фото) открывается без ошибок и даёт осмысленный вид', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);
    const page = connectedPage;

    const consoleErrors: string[] = [];
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    await resetProfiles(token);
    const legacy = await createProfile(token, 'e2e legacy фото', {
      accent: 'orange',
      fill: { light: 'lilac', dark: 'plum' },
      fillDensity: { light: 72, dark: 100 },
      bg: 'image',
      bgColor: { light: 'lavender', dark: 'berry' },
      bgSaturation: 80,
      pattern: 'dots',
      patternColor: { light: 'lavender', dark: 'berry' },
      patternAlpha: 100,
      font: 'nunito',
      photo: { fileId: 1, url: '/api/files/stream?fileKey=legacy' },
    });
    expect(legacy.settings, 'сервер отдал новую форму').toEqual({
      palette: 'lilac',
      accent: 'orange',
      pattern: 'dots',
      glass: true,
      font: 'nunito',
      glassAlpha: 72,
    });

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, legacy.name).click();

    const side = await themeSide(page);
    const wash = side === 'dark' ? 'wash-berry' : 'wash-lavender';
    const fill = side === 'dark' ? 'fill-plum' : 'fill-lilac';

    await expect(page.locator('html'), 'акцент legacy-профиля').toHaveClass(/accent-orange/);
    await expect(page.locator('html'), 'заливка Сирени').toHaveClass(new RegExp(fill));
    await expect(page.locator('html'), 'шрифт legacy-профиля').toHaveClass(/font-nunito/);
    await expect(page.locator('html'), 'стекло из плотности < 100').toHaveClass(/surface-glass/);
    await expect(page.locator('html'), 'фото на страницу не попало').not.toHaveClass(/pattern-|wash-/);
    await expect(panelAlert(page), 'ошибок в панели нет').toHaveCount(0);
    await expect(patternLayer(page), 'узор цвета Сирени').toHaveClass(/pattern-dots/);
    await expect(patternLayer(page)).toHaveClass(new RegExp(wash));
    await expect(tintLayer(page), 'холст Сирени').toHaveClass(new RegExp(wash));
    expect(await page.locator('div[aria-hidden="true"] img').count(), 'фото под панелями нет').toBe(0);
    expect(await rootVar(page, '--surface-fill-alpha')).toBe('72%');
    expect(parseFloat(await rootVar(page, '--pattern-opacity'))).toBeCloseTo(0.2, 2);

    const stored = (await listProfiles(token)).items.find((item) => item.id === legacy.id);
    expect(stored?.settings).toEqual(legacy.settings);
    expect(consoleErrors, 'ошибок в консоли нет').toEqual([]);
  });

  test('подвал с «Сохранить» не перекрывает настройки: шрифт виден над ним после прокрутки, PATCH уходит', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);
    const page = connectedPage;

    await resetProfiles(token);
    const profile = await createProfile(token, 'e2e подвал панели', {
      palette: 'mist',
      accent: 'teal',
      pattern: 'dots',
      glass: true,
      font: 'rubik',
    });

    await page.setViewportSize({ width: 1280, height: 640 });
    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e подвал панели').click();
    await expect(page.locator('html'), 'активный профиль применён').toHaveClass(/accent-teal/);

    const body = panelBody(page);
    const footer = panelFooter(page);

    expect(
      ((await body.locator('button').last().textContent()) ?? '').trim(),
      'последний контрол тела настроек — чип шрифта',
    ).toBe('Manrope');
    const lastControl = body
      .locator('section[aria-labelledby="theme-font-label"]')
      .getByRole('button', { name: 'Manrope', exact: true });

    await scrollPanelBody(page, 1);
    const scroll = await body.evaluate((element) => {
      const el = element as HTMLElement;
      return { top: el.scrollTop, max: el.scrollHeight - el.clientHeight };
    });
    expect(scroll.max, 'тело настроек прокручивается (иначе кейс пустой)').toBeGreaterThan(40);
    expect(Math.abs(scroll.top - scroll.max), 'прокрутили до самого конца').toBeLessThanOrEqual(1);

    const bodyBox = await body.boundingBox();
    const footerBox = await footer.boundingBox();
    expect(bodyBox, 'тело настроек измеряется').toBeTruthy();
    expect(footerBox, 'подвал измеряется').toBeTruthy();
    expect(
      footerBox!.y,
      'подвал стоит ниже прокручиваемого тела, а не поверх него',
    ).toBeGreaterThanOrEqual(bodyBox!.y + bodyBox!.height - 1);

    await expect(lastControl, 'последний контрол видим').toBeVisible();
    const lastBox = await lastControl.boundingBox();
    expect(lastBox, 'последний контрол измеряется').toBeTruthy();
    expect(lastBox!.y + lastBox!.height, 'низ шрифта выше подвала').toBeLessThanOrEqual(
      footerBox!.y + 0.5,
    );
    expect(lastBox!.y, 'шрифт не уехал за верхнюю границу скролла').toBeGreaterThanOrEqual(
      bodyBox!.y - 0.5,
    );

    for (const fraction of [0, 0.5, 1]) {
      await scrollPanelBody(page, fraction);
      expect(
        await controlsUnderFooter(page),
        `на позиции прокрутки ${fraction} подвал ничего не перекрывает`,
      ).toEqual([]);

      const atPosition = await footer.boundingBox();
      expect(atPosition, 'подвал измеряется при прокрутке').toBeTruthy();
      expect(
        Math.abs(atPosition!.y - footerBox!.y),
        'подвал не уезжает при прокрутке',
      ).toBeLessThanOrEqual(0.5);
      expect(atPosition!.height, 'высота подвала от прокрутки не зависит').toBeCloseTo(
        footerBox!.height,
        0,
      );
      expect(atPosition!.width, 'ширина подвала — по ширине панели (w-72)').toBeCloseTo(
        footerBox!.width,
        1,
      );
    }

    await scrollPanelBody(page, 1);
    await expect(saveButton(page), 'кнопка «Сохранить» видна').toBeVisible();
    await lastControl.click();
    await expect(page.locator('html'), 'правка последнего контрола применилась').toHaveClass(
      /font-manrope/,
    );

    await scrollPanelBody(page, 1);
    const dirtyFooter = await footer.boundingBox();
    expect(dirtyFooter, 'подвал с правками измеряется').toBeTruthy();
    expect(
      dirtyFooter!.height,
      'с правками подвал выше — состояние dirty наступило',
    ).toBeGreaterThan(footerBox!.height);
    const dirtyLast = await lastControl.boundingBox();
    expect(dirtyLast, 'последний контрол с правками измеряется').toBeTruthy();
    expect(
      dirtyLast!.y + dirtyLast!.height,
      'низ шрифта выше подвала и при несохранённых правках',
    ).toBeLessThanOrEqual(dirtyFooter!.y + 0.5);
    expect(await controlsUnderFooter(page), 'подвал с правками тоже ничего не перекрывает').toEqual(
      [],
    );
    await expect(saveButton(page), 'при правках сохранение доступно').toBeEnabled();

    const patch = page.waitForRequest(
      (request) =>
        request.url().includes(`/api/theme-profiles/${profile.id}`) && request.method() === 'PATCH',
      { timeout: 15_000 },
    );
    await saveButton(page).click();
    const payload = (await patch).postDataJSON() as { settings?: Record<string, unknown> };
    expect(payload.settings?.font, 'PATCH уносит правку шрифта').toBe('manrope');

    await expect(saveButton(page), 'после сохранения правок нет — кнопка недоступна').toBeDisabled();
    await expect(
      page.getByText(/Есть несохранённые правки/),
      'подсказка о несохранённых правках исчезла',
    ).toHaveCount(0);
    await expect.poll(() => cookieValue(page, DRAFT_COOKIE), { message: 'черновик сброшен', timeout: 5_000 }).toBeUndefined();

    const savedFooter = await footer.boundingBox();
    expect(savedFooter, 'подвал после сохранения измеряется').toBeTruthy();
    expect(savedFooter!.height, 'подвал вернулся к высоте без правок').toBeCloseTo(
      footerBox!.height,
      0,
    );

    const stored = (await listProfiles(token)).items.find((item) => item.id === profile.id);
    expect(stored?.settings.font, 'шрифт сохранён на сервере').toBe('manrope');
    expect(stored?.settings.palette, 'палитра профиля не тронута').toBe('mist');
    expect(stored?.settings.accent, 'акцент профиля не тронут').toBe('teal');
  });

  /* ══════════════ 3. изоляция профилей ══════════════ */

  test('переключение A → B → A: у каждого профиля свои классы, черновик A не переезжает в B', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);
    const page = connectedPage;

    await resetProfiles(token);
    const profileA = await createProfile(token, 'e2e профиль A', {
      palette: 'mist',
      accent: 'teal',
      glass: true,
    });
    const profileB = await createProfile(token, 'e2e профиль B', {
      palette: 'sand',
      accent: 'orange',
    });

    await openApp(page);
    await openThemePanel(page);

    await profileRow(page, 'e2e профиль A').click();
    await expect(page.locator('html'), 'акцент профиля A').toHaveClass(/accent-teal/);
    await expect(page.locator('html')).toHaveClass(/surface-glass/);
    const tealPrimary = await resolveColor(page, 'var(--ui-primary)');

    await accentButton(page, 'Коричневый').click();
    await expect(page.locator('html'), 'правка A применена сразу').toHaveClass(/accent-brown/);
    await expect.poll(() => cookieValue(page, DRAFT_COOKIE), { message: 'несохранённая правка A — в черновике', timeout: 5_000 }).toBeTruthy();

    await profileRow(page, 'e2e профиль B').click();
    const side = await themeSide(page);
    const fillB = side === 'dark' ? 'fill-graphite' : 'fill-sand';
    await expect(page.locator('html'), 'акцент профиля B').toHaveClass(/accent-orange/);
    await expect(page.locator('html'), 'палитра B').toHaveClass(new RegExp(fillB));
    await expect(page.locator('html'), 'акцента A нет').not.toHaveClass(/accent-teal/);
    await expect(page.locator('html'), 'черновик A не переехал').not.toHaveClass(/accent-brown/);
    await expect(page.locator('html'), 'стекла A нет').not.toHaveClass(/surface-glass/);
    await expect.poll(() => cookieValue(page, ACTIVE_COOKIE), { message: 'активен профиль B', timeout: 5_000 }).toBe(String(profileB.id));
    await expect.poll(() => cookieValue(page, DRAFT_COOKIE), { message: 'при переключении черновик очищен', timeout: 5_000 }).toBeUndefined();
    const orangePrimary = await resolveColor(page, 'var(--ui-primary)');
    expect(orangePrimary, 'акценты A и B — разные цвета').not.toBe(tealPrimary);

    await profileRow(page, 'e2e профиль A').click();
    await expect(page.locator('html'), 'снова сохранённый акцент A').toHaveClass(/accent-teal/);
    await expect(page.locator('html'), 'брошенная правка не вернулась').not.toHaveClass(/accent-brown/);
    await expect(page.locator('html'), 'стекло A на месте').toHaveClass(/surface-glass/);
    expect(await resolveColor(page, 'var(--ui-primary)'), 'акцент A восстановлен').toBe(tealPrimary);
    await expect.poll(() => cookieValue(page, ACTIVE_COOKIE), { message: 'активен профиль A', timeout: 5_000 }).toBe(String(profileA.id));

    const items = (await listProfiles(token)).items;
    expect(items.find((item) => item.id === profileA.id)?.settings.accent, 'A на сервере — бирюза').toBe(
      'teal',
    );
    expect(items.find((item) => item.id === profileB.id)?.settings.accent, 'B на сервере — оранжевый').toBe(
      'orange',
    );
  });

  test('правка A без «Сохранить» → B → возврат к A показывает сохранённый A', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);
    const page = connectedPage;

    await resetProfiles(token);
    const profileA = await createProfile(token, 'e2e сохранённый A', {
      palette: 'lilac',
      accent: 'indigo',
      pattern: 'dots',
      glass: true,
      font: 'manrope',
    });
    await createProfile(token, 'e2e второй B', { palette: 'garden', accent: 'green' });

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e сохранённый A').click();
    await expect(page.locator('html'), 'сохранённый акцент A').toHaveClass(/accent-indigo/);
    await expect(page.locator('html'), 'сохранённый шрифт A').toHaveClass(/font-manrope/);
    await expect(page.locator('html'), 'сохранённый узор A').toHaveClass(/surface-glass/);
    expect(await rootVar(page, '--surface-fill-alpha'), 'стекло из профиля A').toBe('72%');

    await accentButton(page, 'Оранжевый').click();
    await page.getByRole('button', { name: 'Nunito', exact: true }).click();
    await patternButton(page, 'Сетка').click();
    await expect(page.locator('html'), 'правка акцента в черновике').toHaveClass(/accent-orange/);
    await expect(page.locator('html'), 'правка шрифта в черновике').toHaveClass(/font-nunito/);
    await expect(patternLayer(page), 'правка узора в черновике').toHaveClass(/pattern-grid/);
    await expect(saveButton(page), 'при правках сохранение доступно').toBeEnabled();

    await profileRow(page, 'e2e второй B').click();
    await expect(page.locator('html'), 'вид B').toHaveClass(/accent-green/);
    await profileRow(page, 'e2e сохранённый A').click();

    await expect(page.locator('html'), 'вернулся сохранённый акцент A').toHaveClass(/accent-indigo/);
    await expect(page.locator('html'), 'вернулся сохранённый шрифт A').toHaveClass(/font-manrope/);
    await expect(page.locator('html'), 'правка акцента не сохранилась').not.toHaveClass(/accent-orange/);
    await expect(page.locator('html'), 'правка шрифта не сохранилась').not.toHaveClass(/font-nunito/);
    await expect(patternLayer(page), 'вернулся сохранённый узор A').toHaveClass(/pattern-dots/);
    await expect(patternLayer(page)).not.toHaveClass(/pattern-grid/);
    expect(await rootVar(page, '--surface-fill-alpha'), 'стекло A прежнее').toBe('72%');
    await expect.poll(() => cookieValue(page, DRAFT_COOKIE), { message: 'черновик не остался', timeout: 5_000 }).toBeUndefined();

    const stored = (await listProfiles(token)).items.find((item) => item.id === profileA.id);
    expect(stored?.settings.accent, 'A на сервере — индиго').toBe('indigo');
    expect(stored?.settings.font, 'шрифт A на сервере — Manrope').toBe('manrope');
  });

  test('новый профиль при активном другом начинается с чистых тем, а не с черновика', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);
    const page = connectedPage;

    await resetProfiles(token);
    const profileA = await createProfile(token, 'e2e база A', {
      palette: 'mist',
      accent: 'teal',
      pattern: 'dots',
      glass: true,
      font: 'manrope',
    });

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e база A').click();
    await expect(page.locator('html')).toHaveClass(/accent-teal/);

    await accentButton(page, 'Коричневый').click();
    await page.getByRole('button', { name: 'Nunito', exact: true }).click();
    await patternButton(page, 'Сетка').click();
    await expect(page.locator('html')).toHaveClass(/accent-brown/);
    await expect.poll(() => cookieValue(page, DRAFT_COOKIE), { message: 'правки A — в черновике', timeout: 5_000 }).toBeTruthy();

    await page.getByRole('button', { name: 'Создать профиль' }).click();
    await expect(
      page.getByText(/Новый профиль начинается с чистых тем/),
      'подпись о базе в форме создания',
    ).toBeVisible();

    await page.locator('#theme-profile-name').fill('e2e база B');
    const posted = page.waitForResponse(
      (response) =>
        response.url().includes('/api/theme-profiles') && response.request().method() === 'POST',
      { timeout: 20_000 },
    );
    await page.getByRole('button', { name: 'Создать', exact: true }).click();
    expect((await posted).status(), 'POST нового профиля').toBe(201);

    await expectCleanHtml(page);

    const items = (await listProfiles(token)).items;
    const created = items.find((item) => item.name === 'e2e база B');
    expect(created, 'профиль создан').toBeTruthy();
    expect(created!.settings, 'новый профиль — ровно чистые темы').toEqual({
      palette: 'clean',
      accent: 'indigo',
      pattern: 'none',
      glass: false,
      font: 'rubik',
      glassAlpha: 72,
    });
    const storedA = items.find((item) => item.id === profileA.id);
    expect(storedA?.settings.accent, 'черновик A не уехал на сервер').toBe('teal');
    expect(storedA?.settings.font, 'шрифт A не тронут').toBe('manrope');
    await expect.poll(() => cookieValue(page, ACTIVE_COOKIE), { message: 'активным стал новый профиль', timeout: 5_000 }).toBe(
      String(created!.id),
    );
  });

  test('выход и вход вторым пользователем: вид, cookie и профили первого аккаунта не видны', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);
    const page = connectedPage;

    await resetProfiles(token);
    const firstProfile = await createProfile(token, 'e2e аккаунт1 тема', {
      palette: 'garden',
      accent: 'green',
      glass: true,
    });

    const secondLogin = uniqueLogin();
    let secondId: number | null = null;

    try {
      secondId = (await createApiUser(secondLogin, SECOND_USER_PASSWORD)).id;
      const secondToken = await tokenFor(secondLogin, SECOND_USER_PASSWORD);
      const secondProfile = await createProfile(secondToken, 'e2e аккаунт2 тема', {
        palette: 'sand',
        accent: 'brown',
      });

      await openApp(page);
      await openThemePanel(page);
      await profileRow(page, 'e2e аккаунт1 тема').click();
      await expect(page.locator('html'), 'первый аккаунт со своей темой').toHaveClass(
        /accent-green/,
      );
      await accentButton(page, 'Бирюзовый').click();
      await expect(page.locator('html'), 'черновик первого аккаунта').toHaveClass(/accent-teal/);
      await expect.poll(() => cookieValue(page, DRAFT_COOKIE), { message: 'у первого аккаунта есть черновик', timeout: 5_000 }).toBeTruthy();
      await page.keyboard.press('Escape');

      await logoutViaRail(page);
      await expect.poll(() => cookieValue(page, ACTIVE_COOKIE), { message: 'cookie активного профиля удалена', timeout: 5_000 }).toBeUndefined();
      await expect.poll(() => cookieValue(page, DRAFT_COOKIE), { message: 'cookie черновика удалена', timeout: 5_000 }).toBeUndefined();

      await loginAs(page, secondLogin, SECOND_USER_PASSWORD);
      await page.goto(`${BASE_URL}/`);
      await waitForHydration(page);

      await expect(page.locator('html'), 'акцента первого аккаунта нет').not.toHaveClass(
        /accent-green/,
      );
      await expectCleanHtml(page);
      await expect.poll(() => cookieValue(page, ACTIVE_COOKIE), { message: 'cookie не от первого аккаунта', timeout: 5_000 }).not.toBe(
        String(firstProfile.id),
      );
      await expect.poll(() => cookieValue(page, ACTIVE_COOKIE), { message: 'чужого выбора в cookie нет', timeout: 5_000 }).toBeUndefined();
      await expect.poll(() => cookieValue(page, DRAFT_COOKIE), { message: 'чужого черновика в cookie нет', timeout: 5_000 }).toBeUndefined();

      const ssr = await page.request.get(`${BASE_URL}/`);
      expect(ssr.status(), 'SSR-ответ /').toBe(200);
      const tag = ssrHtmlTag(await ssr.text());
      expect(tag, 'в SSR нет акцента первого').not.toContain('accent-green');
      expect(tag, 'в SSR нет класса палитры первого').not.toContain('fill-mint');
      expect(tag, 'в SSR нет style первого').not.toContain('--surface-fill-alpha');

      await openThemePanel(page);
      await expect(profileRow(page, 'e2e аккаунт2 тема'), 'профиль второго аккаунта').toBeVisible();
      await expect(profileRow(page, 'e2e аккаунт1 тема'), 'профиля первого не видно').toHaveCount(0);
      await expect(profilesSection(page), 'счётчик — только его профили').toContainText('1 из 3');

      await profileRow(page, 'e2e аккаунт2 тема').click();
      await expect(page.locator('html'), 'вид второго аккаунта').toHaveClass(/accent-brown/);
      const side = await themeSide(page);
      await expect(page.locator('html')).toHaveClass(
        new RegExp(side === 'dark' ? 'fill-graphite' : 'fill-sand'),
      );
      await expect.poll(() => cookieValue(page, ACTIVE_COOKIE), { message: 'активен его профиль', timeout: 5_000 }).toBe(
        String(secondProfile.id),
      );
    } finally {
      if (secondId !== null) await deleteApiUser(secondId).catch(() => null);
    }
  });

  test('возврат первым пользователем: профиль A на месте и снова применяется', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);
    const page = connectedPage;

    await resetProfiles(token);
    const profile = await createProfile(token, 'e2e возврат A', {
      palette: 'lilac',
      accent: 'orange',
      glass: true,
    });

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e возврат A').click();
    await expect(page.locator('html')).toHaveClass(/accent-orange/);
    await expect.poll(() => cookieValue(page, ACTIVE_COOKIE), { message: 'cookie', timeout: 5_000 }).toBe(String(profile.id));
    await page.keyboard.press('Escape');

    await logoutViaRail(page);
    await expect.poll(() => cookieValue(page, ACTIVE_COOKIE), { message: 'после выхода cookie снята', timeout: 5_000 }).toBeUndefined();

    await page.context().addCookies([
      { name: ACTIVE_COOKIE, value: String(profile.id), url: BASE_URL },
    ]);
    await loginAs(page, ADMIN_LOGIN, ADMIN_PASSWORD);
    await page.goto(`${BASE_URL}/`);
    await waitForHydration(page);

    await expect(page.locator('html'), 'профиль применяется сразу после входа').toHaveClass(
      /accent-orange/,
    );
    const side = await themeSide(page);
    await expect(page.locator('html'), 'палитра профиля').toHaveClass(
      new RegExp(side === 'dark' ? 'fill-plum' : 'fill-lilac'),
    );
    expect(await rootVar(page, '--surface-fill-alpha'), 'настройки профиля целы').toBe('72%');
    const ssr = await page.request.get(`${BASE_URL}/`);
    const tag = ssrHtmlTag(await ssr.text());
    expect(tag, 'класс профиля в SSR-разметке').toContain('accent-orange');
    expect(tag, 'палитра в SSR-разметке').toContain(side === 'dark' ? 'fill-plum' : 'fill-lilac');

    await openThemePanel(page);
    await expect(profileRow(page, 'e2e возврат A'), 'профиль первого аккаунта на месте').toBeVisible();
    await expect(profileRow(page, 'e2e возврат A'), 'профиль отмечен активным').toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(profilesSection(page)).toContainText('1 из 3');
  });
});
