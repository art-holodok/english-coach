import { test, expect } from '../fixtures';
import type { Locator, Page } from '@playwright/test';
import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Раздел «Настройки» (`tasks/todo/settings_page_llm_model.md`): одна страница
// `/settings` с блоками «Повторение», «Занятия», «Модели», «Аккаунт», «Внешний
// вид» и выбором двух LLM-моделей из зашитого каталога бэкенда.
//
// Стиль — смешанный: логика настроек живёт на сервере (`GET/PATCH /api/settings`),
// поэтому контракт проверяется API-запросами (axios), а вход в раздел и
// сохранение через селекты — в браузере (`connectedPage`).
//
// Что покрыто:
//   1. API-контракт `GET /api/settings`: секция `llm` с каталогом из 5 бесплатных
//      моделей (подписи, заметки, `supportsJson`), текущий выбор — id каталога;
//   2. API-валидация выбора: платная модель → 403 `llm_paid_model_forbidden`
//      (тот же код, что у шлюза), id вне каталога → 400 `llm_model_unknown`,
//      модель без строгого JSON в роли «мозга» → 400 `llm_model_no_json`, при
//      этом для роли «общение» та же модель допустима; каталог — только чтение;
//      без JWT настройки закрыты (401);
//   3. API-санитизация чтения: битое/чужое значение прямо в БД (не JSON, платная
//      модель, id вне каталога, «мозг» без JSON) читается дефолтом каталога —
//      ручная правка БД не может «сломать» ни занятия, ни разбор ошибок;
//   4. UI-вход: гость на `/settings` отправляется на `/login`, пункт «Настройки»
//      с иконкой `i-lucide-settings` живёт в меню профиля (и в палитре Cmd+K),
//      а не в рейле; страница несёт `sr-only h1`, название раздела в шапке,
//      title «Настройки · <бренд>», пять блоков и вход в штатную панель вида;
//   5. UI-сохранение: модель общения — в блоке «Занятия», основная модель — в
//      «Моделях», каждая со своей кнопкой (имена различимы и однозначны, общей
//      «Сохранить модели» больше нет); в теле PATCH уходит только своя настройка
//      (`llm.chat` / `llm.brain`), поэтому вторая модель и режим занятий не
//      сбрасываются; обе настройки и лимит карточек видны после перезагрузки, а
//      лимит совпадает с тем, что показывает `/cards` (одна запись в БД).
//   6. Типографика экрана (`tasks/todo/settings_typography_readability.md`):
//      заголовки блоков — не мельче 16px, описания под ними — не мельче 14px;
//      пояснения внутри компонентов («От 1 до 200…», «Все модели в списке
//      бесплатные…», описание режима занятий, «Минимум 4 символа») и описания
//      полей — не мельче 14px; строки аккаунта («Логин»/«Роль») — 16px; и
//      нижняя граница по всему контенту экрана: текста мельче 14px там нет. Всё
//      по вычисленному `font-size`, а не по классам: читаемость — это px.
//   7. Сводка текущего вида (`tasks/todo/settings_appearance_summary.md`): в блоке
//      «Внешний вид» под описанием есть чипы «профиль (или Чистые темы) · тема ·
//      акцент · заливка + плотность · фон · шрифт» и бейдж «черновик» при
//      несохранённых правках; сводка живая (правка в штатной панели видна сразу,
//      без перезагрузки), блок компактен на 1440 и переносится на 390. У активного
//      профиля в чипе — его имя (а не «Чистые темы») и его настройки (акцент,
//      плотность, узор, шрифт), а «Вернуть чистые темы» возвращает чипы к дефолтам;
//      «Отменить правки» снимает бейдж «черновик» и возвращает прежние значения.
//   8. Контраст плейсхолдеров (`tasks/todo/01_placeholders_contrast_and_esc.md`):
//      подсказки в полях (`UInput`/`USelect`/`UInputMenu`) измерены через
//      `getComputedStyle(el, '::placeholder')` и формулу WCAG и не опускаются ниже
//      4.5:1 ни в светлой, ни в тёмной теме — на самом экране настроек (поле
//      палитры команд) и на витрине `/design`; при этом подсказка остаётся
//      приглушённее значения в поле, а `text-muted`-текст — AA, то есть правка
//      роли не «осветлила всё». Подробности — в блоке «контраст плейсхолдеров»
//      в конце файла.
//
// ПОЧЕМУ так:
//   * живой LLM-провайдер не нужен ни одному кейсу: проверяются настройки и их
//     валидация, а не ответ модели (на стенде `OPENROUTER_API_KEY` может быть
//     пуст — `chat-sessions-profile.spec.ts` уже исходит из этого);
//   * настройки — данные владельца: исходные значения снимаются до правок и
//     возвращаются в `finally` тем же `PATCH`, чтобы прогон не «переезжал» на
//     чужие модели и лимит;
//   * «битое значение в БД» проверяется единственным честным способом — записью
//     строки `llm` в таблицу `settings` напрямую (API такое значение отклонит,
//     в этом и смысл валидации). Драйвер берём `node:sqlite` (Node 22+), с
//     запасным `sqlite3` из корня; если БД не SQLite или файла нет — кейс
//     честно пропускается, а не «зеленеет» впустую;
//   * axios идёт с `proxy: false`: в шелле агента заданы http(s)_proxy, и запрос
//     к localhost через них получает 503 от гейтвея;
//   * локаторы держим по ролям и доступным именам (`combobox` с `aria-label`
//     из `LlmModels.vue`, `spinbutton` из `CardsLimit.vue`), а не по классам:
//     классы — дизайн-слой, который меняется при редизайне;
//   * шапку оболочки опознаём по входу в палитру (`aria-keyshortcuts="Meta+K"`):
//     у страниц в контенте есть свои `<header>`, и `locator('header')` без
//     фильтра поймал бы их (тот же приём, что в `page-titles.spec.ts`).

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Десктоп: рейл с профилем виден только на `lg+`. */
const DESKTOP = { width: 1440, height: 900 };

/** Дефолты каталога (`apps/backend/src/llm/llm-catalog.ts`) — их же ждём при санитизации. */
const DEFAULT_BRAIN_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
// С 2026-12-11 обе роли по умолчанию — одна и та же проверенная модель: с
// отключёнными рассуждениями она отвечает за ~1 с, тогда как прежний дефолт
// общения (`google/gemma-4-31b-it:free`) отдавал 429 на каждом повторе.
const DEFAULT_CHAT_MODEL = 'nvidia/nemotron-3.5-super-vl:free';

/** В каталоге ровно пять бесплатных моделей (критерий задачи). */
const CATALOG_SIZE = 5;

/** Платная модель: без суффикса `:free` её отсекает и шлюз, и настройки. */
const PAID_MODEL = 'openai/gpt-4o';

/** Бесплатная по форме, но отсутствующая в каталоге — 400, а не «тихо сохранили». */
const UNKNOWN_MODEL = 'acme/unknown-model:free';

/** Дефолт `useBranding()`, если бренд не настроен (`BRAND_TITLE` пуст). */
const DEFAULT_BRAND = 'VibeSetup UI';

/** Пять блоков страницы — подписи `h2` из `pages/settings.vue`. */
const SETTINGS_BLOCKS = ['Повторение', 'Занятия', 'Модели', 'Аккаунт', 'Внешний вид'] as const;

// UI-часть включается только при `E2E_USE_BROWSER=true`: при `false` фикстура
// `connectedPage` сознательно бросает исключение, поэтому группа пропускается
// целиком через `describe.skip` (фикстуры разрешаются до проверки условий).
const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/* ───────────────────────── типы ответов API ───────────────────────── */

/** Модель каталога — ровно то, что отдаёт `llm.catalog` и строит селекторы. */
interface LlmCatalogModel {
  id: string;
  label: string;
  note: string;
  supportsJson: boolean;
}

/** Ответ `GET/PATCH /api/settings` (в `llm` — ещё и каталог, только чтение). */
interface SettingsResponse {
  cards: { newPerDay: number };
  chat: { coaching: boolean };
  drills: { last: Record<string, string> };
  llm: { brain: string; chat: string; catalog: LlmCatalogModel[] };
}

/* ───────────────────────── помощники API ───────────────────────── */

async function getAdminToken(): Promise<string> {
  const res = await axios.post(
    `${API_URL}/auth/login`,
    { login: ADMIN_LOGIN, password: ADMIN_PASSWORD },
    API,
  );
  expect(res.status, 'POST /api/auth/login должен отдавать токен').toBe(200);
  return res.data.access_token as string;
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

async function getSettings(token: string): Promise<SettingsResponse> {
  const res = await axios.get('/settings', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /api/settings').toBe(200);
  return res.data as SettingsResponse;
}

function patchSettings(token: string, body: unknown) {
  return axios.patch('/settings', body, { ...API, headers: authHeaders(token) });
}

/* ─────────────── помощники профилей вида (для проверки сводки) ─────────────── */
//
// Профили вида живут на сервере (`/api/theme-profiles`, до 3 на пользователя), а
// выбор активного — на устройстве (cookie `theme_profile` с одним только id).
// Другого способа «сделать профиль активным» в продукте нет, поэтому сводка с
// профилем проверяется этой парой: профиль через API + cookie до загрузки страницы.

/** Профиль вида в ответе API (`settings` — уже нормализованный сервером объект). */
interface ApiThemeProfile {
  id: number;
  name: string;
  settings: Record<string, unknown>;
}

/** Список профилей пользователя и лимит — лимит 3 общий, поэтому тест убирает за собой. */
async function listThemeProfiles(
  token: string,
): Promise<{ items: ApiThemeProfile[]; limit: number }> {
  const res = await axios.get('/theme-profiles', { ...API, headers: authHeaders(token) });
  expect(res.status, 'GET /api/theme-profiles').toBe(200);
  return { items: res.data.items as ApiThemeProfile[], limit: res.data.limit as number };
}

/** Профиль вида на сервере: сводка читает именно его (`activeProfile.name`/`settings`). */
async function createThemeProfile(
  token: string,
  name: string,
  settings: Record<string, unknown>,
): Promise<ApiThemeProfile> {
  const res = await axios.post(
    '/theme-profiles',
    { name, settings },
    { ...API, headers: authHeaders(token) },
  );
  expect(res.status, `POST профиля вида «${name}»`).toBe(201);
  return res.data as ApiThemeProfile;
}

/** Убрать профиль прогона: лимит 3 общий, «мусор» от упавшего теста сломал бы следующие. */
async function deleteThemeProfile(token: string, id: number): Promise<void> {
  const res = await axios.delete(`/theme-profiles/${id}`, { ...API, headers: authHeaders(token) });
  expect(res.status, `DELETE профиля вида ${id} при очистке`).toBe(204);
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

/** Шапка оболочки (лейаут), а не шапка раздела в контенте — опознаём по входу в палитру. */
function shellHeader(page: Page): Locator {
  return page.locator('header').filter({ has: page.locator('[aria-keyshortcuts="Meta+K"]') });
}

/** Рейл оболочки: в нём живёт профиль с меню личных разделов. */
function railOf(page: Page): Locator {
  return page.locator('#app-rail');
}

/** Блок страницы настроек по `aria-labelledby` секции (`settings-cards-title` и т.д.). */
function settingsSection(page: Page, labelledBy: string): Locator {
  return page.locator(`section[aria-labelledby="${labelledBy}"]`);
}

/**
 * Сводка текущего вида в блоке «Внешний вид» (`SettingsAppearanceSummary`).
 *
 * Опознаём по `role="group"` с именем «Текущий вид», а не по классам: группа —
 * смысл («это сводка вида»), классы — дизайн-слой, который меняется в редизайне.
 */
function appearanceSummary(page: Page): Locator {
  return settingsSection(page, 'settings-appearance-title').getByRole('group', {
    name: 'Текущий вид',
  });
}

/**
 * Чип сводки по его расшифровке (`title` бейджа: «Профиль вида», «Тема»…).
 *
 * Текст чипа — это значение («Ночь, 100%», «Rubik»), а `title` — что именно
 * значит этот чип; поэтому проверка «видно тему и шрифт» опирается на пару
 * «подпись + значение», а не на порядок бейджей в разметке.
 */
function summaryChip(page: Page, title: string): Locator {
  return appearanceSummary(page).getByTitle(title, { exact: true });
}

/** Геометрия элемента: `sr-only h1` проверяем боксом, а не `toBeVisible()`. */
async function measure(element: Locator) {
  return element.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
}

/** Бренд из `GET /api/branding` — тот же, что кладёт в title `useBranding()`. */
async function fetchBrandTitle(): Promise<string> {
  const res = await axios.get('/branding', API);
  expect(res.status, 'GET /api/branding должен отдавать брендинг').toBe(200);

  const title = typeof res.data?.title === 'string' ? res.data.title.trim() : '';
  return title || DEFAULT_BRAND;
}

/* ───────────────────── прямой доступ к таблице `settings` ───────────────────── */
//
// Зачем: критерий «битое/чужое значение в БД читается дефолтом» проверяется
// только записью в БД — через API такое значение не проходит (в этом и смысл
// валидации `SettingsService.update`). Тест читает/подменяет одну строку
// (`key = 'llm'`) и в `finally` возвращает её как было.

/** Минимум, который нужен тесту от таблицы `settings`. */
interface SettingsDb {
  read(key: string): Promise<string | null>;
  write(key: string, valueJson: string): Promise<void>;
  restore(key: string, valueJson: string | null): Promise<void>;
  close(): Promise<void>;
}

/** Одна строка на раздел: `key` уникален (`UQ_settings_key`), значение — JSON. */
const UPSERT_SETTING =
  'INSERT INTO settings (key, value_json) VALUES (?, ?) ' +
  'ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Файл БД на стенде либо `null`.
 *
 * `DB_SQLITE_PATH` в `apps/backend/.env` относительный (`./data/database.sqlite`),
 * а бэкенд запускается с cwd `apps/backend` — поэтому разрешаем его оттуда же.
 * При `DB_TYPE=postgres` прямого доступа нет: кейс пропускается.
 */
function sqliteFile(): string | null {
  if ((process.env.DB_TYPE || 'sqlite').trim().toLowerCase() === 'postgres') return null;

  const configured = (process.env.DB_SQLITE_PATH || './data/database.sqlite').trim();
  const file = path.isAbsolute(configured)
    ? configured
    : path.resolve(REPO_ROOT, 'apps/backend', configured);

  return fs.existsSync(file) ? file : null;
}

/** Повтор записи: бэкенд держит тот же файл, изредка ловим `SQLITE_BUSY`. */
async function retryBusy<T>(action: () => Promise<T>, attempts = 4): Promise<T> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    }
  }

  throw lastError;
}

/** Драйвер `node:sqlite` (Node 22+): синхронный API, оборачиваем в промисы. */
async function openWithNodeSqlite(file: string): Promise<SettingsDb> {
  const nodeSqlite: any = await import('node:sqlite' as string);
  const db = new nodeSqlite.DatabaseSync(file, { timeout: 5_000 });

  const read = (key: string): string | null => {
    const row = db.prepare('SELECT value_json AS valueJson FROM settings WHERE key = ?').get(key);
    return row?.valueJson ?? null;
  };

  return {
    async read(key) {
      return read(key);
    },
    async write(key, valueJson) {
      await retryBusy(async () => db.prepare(UPSERT_SETTING).run(key, valueJson));
    },
    async restore(key, valueJson) {
      await retryBusy(async () => {
        if (valueJson === null) db.prepare('DELETE FROM settings WHERE key = ?').run(key);
        else db.prepare(UPSERT_SETTING).run(key, valueJson);
      });
    },
    async close() {
      db.close();
    },
  };
}

/** Запасной драйвер `sqlite3` из корня репозитория (Node < 22.5 / без `node:sqlite`). */
async function openWithSqlite3(file: string): Promise<SettingsDb> {
  const mod: any = await import('sqlite3' as string);
  const sqlite3 = mod.default ?? mod;

  let handle: any;
  await new Promise<void>((resolve, reject) => {
    handle = new sqlite3.Database(file, (error: any) => (error ? reject(error) : resolve()));
  });
  handle.configure('busyTimeout', 5_000);

  const all = (sql: string, params: unknown[]) =>
    new Promise<any[]>((resolve, reject) =>
      handle.all(sql, params, (error: any, rows: any[]) => (error ? reject(error) : resolve(rows))),
    );
  const run = (sql: string, params: unknown[]) =>
    new Promise<void>((resolve, reject) =>
      handle.run(sql, params, (error: any) => (error ? reject(error) : resolve())),
    );

  return {
    async read(key) {
      const rows = await all('SELECT value_json AS valueJson FROM settings WHERE key = ?', [key]);
      return rows[0]?.valueJson ?? null;
    },
    async write(key, valueJson) {
      await retryBusy(() => run(UPSERT_SETTING, [key, valueJson]));
    },
    async restore(key, valueJson) {
      await retryBusy(() =>
        valueJson === null
          ? run('DELETE FROM settings WHERE key = ?', [key])
          : run(UPSERT_SETTING, [key, valueJson]),
      );
    },
    async close() {
      await new Promise<void>((resolve) => handle.close(() => resolve()));
    },
  };
}

/** Открыть БД стенда любым доступным драйвером; `null` — доступа нет. */
async function openSettingsDb(): Promise<SettingsDb | null> {
  const file = sqliteFile();
  if (!file) return null;

  for (const open of [openWithNodeSqlite, openWithSqlite3]) {
    try {
      return await open(file);
    } catch {
      // Драйвера нет или файл не открылся — пробуем следующий.
    }
  }
  return null;
}

/* ══════════════════ API: каталог, валидация выбора, закрытость ══════════════════ */

test.describe('Настройки и модели LLM (API)', () => {
  test('GET отдаёт каталог из 5 моделей, PATCH проверяет выбор и не принимает платную модель', async () => {
    const token = await getAdminToken();
    const original = await getSettings(token);
    const originalLlm = { brain: original.llm.brain, chat: original.llm.chat };

    try {
      // ── Каталог: пять бесплатных моделей с подписями ──
      const catalog = original.llm.catalog;
      expect(Array.isArray(catalog), 'llm.catalog приходит в GET /api/settings').toBe(true);
      expect(catalog, 'в каталоге ровно пять моделей').toHaveLength(CATALOG_SIZE);

      for (const model of catalog) {
        expect(typeof model.id).toBe('string');
        expect(model.id.trim().length).toBeGreaterThan(0);
        // Все модели в списке бесплатные — это и есть пометка «платить не за что».
        expect(model.id, `модель ${model.id} должна быть бесплатной (:free)`).toMatch(/:free$/i);
        expect(typeof model.label, `у ${model.id} есть подпись для селектора`).toBe('string');
        expect(model.label.trim().length).toBeGreaterThan(0);
        expect(typeof model.note, `у ${model.id} есть фраза «зачем она»`).toBe('string');
        expect(model.note.trim().length).toBeGreaterThan(0);
        expect(typeof model.supportsJson, `у ${model.id} есть признак строгого JSON`).toBe(
          'boolean',
        );
      }

      const ids = catalog.map((model) => model.id);
      expect(new Set(ids).size, 'id моделей в каталоге уникальны').toBe(ids.length);

      // Дефолты каталога на месте: «мозг» умеет строгий JSON, модель общения — из каталога.
      expect(ids, 'дефолтный «мозг программы» есть в каталоге').toContain(DEFAULT_BRAIN_MODEL);
      expect(ids, 'дефолтная модель для общения есть в каталоге').toContain(DEFAULT_CHAT_MODEL);
      expect(
        catalog.find((model) => model.id === DEFAULT_BRAIN_MODEL)?.supportsJson,
        'дефолтный «мозг» умеет строгий JSON (дистилляция просит response_format)',
      ).toBe(true);

      // Текущий выбор — id каталога (чужое значение сюда не доходит из БД).
      expect(ids, 'текущий brain — модель каталога').toContain(originalLlm.brain);
      expect(ids, 'текущий chat — модель каталога').toContain(originalLlm.chat);

      // ── Платная модель: тот же отказ, что у шлюза ──
      const paid = await patchSettings(token, { llm: { brain: PAID_MODEL } });
      expect(paid.status, 'платная модель — 403').toBe(403);
      expect(paid.data.code).toBe('llm_paid_model_forbidden');

      // ── id вне каталога → 400 ──
      const unknown = await patchSettings(token, { llm: { chat: UNKNOWN_MODEL } });
      expect(unknown.status, 'id вне каталога — 400').toBe(400);
      expect(unknown.data.code).toBe('llm_model_unknown');

      // Отклонённое не сохранилось: значения остались прежними.
      const afterRejects = await getSettings(token);
      expect(afterRejects.llm, 'отклонённые значения не записались').toMatchObject(originalLlm);

      // ── Модель без строгого JSON: «мозгом» нельзя, для общения — можно ──
      const noJsonModels = catalog.filter((model) => !model.supportsJson);
      // Каталог из задачи содержит такую модель (Nemotron Ultra) — иначе проверка ниже пустая.
      expect(
        noJsonModels.length,
        'в каталоге есть модель без строгого JSON (иначе роль «мозга» ничем не ограничена)',
      ).toBeGreaterThan(0);
      const noJsonId = noJsonModels[0].id;

      const noJsonBrain = await patchSettings(token, { llm: { brain: noJsonId } });
      expect(noJsonBrain.status, 'модель без JSON в роли «мозга» — 400').toBe(400);
      expect(noJsonBrain.data.code).toBe('llm_model_no_json');

      const noJsonChat = await patchSettings(token, { llm: { chat: noJsonId } });
      expect(noJsonChat.status, 'для общения модель без JSON допустима').toBe(200);
      expect(noJsonChat.data.llm.chat).toBe(noJsonId);
      expect(
        noJsonChat.data.llm.catalog,
        'каталог отдаётся и в ответе PATCH (фронт не держит своей копии)',
      ).toHaveLength(CATALOG_SIZE);

      // ── Осмысленный выбор обеих моделей сохраняется ──
      const brainTarget = catalog.find(
        (model) => model.supportsJson && model.id !== originalLlm.brain,
      );
      expect(brainTarget, 'в каталоге есть другая модель с JSON').toBeTruthy();
      const chatTarget = catalog.find(
        (model) => model.id !== originalLlm.chat && model.id !== brainTarget!.id,
      );
      expect(chatTarget, 'в каталоге есть ещё одна модель для общения').toBeTruthy();

      const saved = await patchSettings(token, {
        llm: { brain: brainTarget!.id, chat: chatTarget!.id },
      });
      expect(saved.status, 'выбор моделей каталога сохраняется').toBe(200);
      expect(saved.data.llm.brain).toBe(brainTarget!.id);
      expect(saved.data.llm.chat).toBe(chatTarget!.id);

      // Значения в БД, а не только в ответе: перечитываем тем же GET.
      const reread = await getSettings(token);
      expect(reread.llm, 'выбор переживает перечитывание (одинаков на всех устройствах)')
        .toMatchObject({ brain: brainTarget!.id, chat: chatTarget!.id });

      // ── Каталог — только чтение: PATCH его игнорирует (whitelist) ──
      const catalogPatch = await patchSettings(token, {
        llm: { catalog: [{ id: PAID_MODEL, label: 'подмена', note: 'подмена', supportsJson: true }] },
      });
      expect(catalogPatch.status).toBe(200);
      expect(
        catalogPatch.data.llm.catalog.map((model: LlmCatalogModel) => model.id),
        'каталог приходит с сервера, клиент его не подменяет',
      ).toEqual(ids);
      expect(catalogPatch.data.llm.brain, 'подмена каталога не задела выбранную модель').toBe(
        brainTarget!.id,
      );

      // ── Без JWT настройки закрыты: это данные владельца ──
      const anonymousGet = await axios.get('/settings', API);
      expect(anonymousGet.status, 'GET /api/settings без токена — 401').toBe(401);

      const anonymousPatch = await axios.patch('/settings', { llm: { brain: noJsonId } }, API);
      expect(anonymousPatch.status, 'PATCH /api/settings без токена — 401').toBe(401);
    } finally {
      // Настройки — данные владельца: возвращаем выбор, который был до теста.
      await patchSettings(token, { llm: originalLlm });
    }
  });

  // Критерий «битое/чужое значение в БД → дефолт при чтении». Через API такое
  // значение не записать (валидация не пустит), поэтому пишем строку напрямую и
  // проверяем, что `GET /settings` всё равно отдаёт корректный объект.
  test('битое и чужое значение в БД читается дефолтом каталога', async () => {
    const token = await getAdminToken();
    const before = await getSettings(token);

    const db = await openSettingsDb();
    if (!db) {
      test.skip(true, 'нет прямого доступа к SQLite (не sqlite-стенд, нет файла БД или драйвера)');
      return;
    }

    const originalRow = await db.read('llm');

    try {
      // ── 1. Не JSON: чтение не падает, обе модели — дефолт ──
      await db.write('llm', '{"brain": "обрыв строки"');
      const notJson = await getSettings(token);
      expect(notJson.llm.brain, 'не JSON в БД → дефолтный «мозг»').toBe(DEFAULT_BRAIN_MODEL);
      expect(notJson.llm.chat, 'не JSON в БД → дефолтная модель общения').toBe(DEFAULT_CHAT_MODEL);

      // ── 2. Чужие id: платная модель и модель, которой нет в каталоге ──
      await db.write('llm', JSON.stringify({ brain: PAID_MODEL, chat: UNKNOWN_MODEL }));
      const foreign = await getSettings(token);
      expect(foreign.llm.brain, 'платная модель из БД → дефолт').toBe(DEFAULT_BRAIN_MODEL);
      expect(foreign.llm.chat, 'id вне каталога из БД → дефолт').toBe(DEFAULT_CHAT_MODEL);

      // ── 3. Модель без строгого JSON в роли «мозга» → дефолт, для чата годится ──
      const noJsonId = before.llm.catalog.find((model) => !model.supportsJson)?.id;
      if (noJsonId) {
        await db.write('llm', JSON.stringify({ brain: noJsonId, chat: noJsonId }));
        const mixed = await getSettings(token);
        expect(
          mixed.llm.brain,
          '«мозг» без response_format недопустим даже из БД — читается дефолтом',
        ).toBe(DEFAULT_BRAIN_MODEL);
        expect(mixed.llm.chat, 'для общения та же модель подходит').toBe(noJsonId);
      }

      // Каталог отдаётся независимо от содержимого строки: экран моделей не пустой.
      const withCatalog = await getSettings(token);
      expect(withCatalog.llm.catalog, 'каталог не зависит от битого значения в БД').toHaveLength(
        CATALOG_SIZE,
      );
    } finally {
      // Возвращаем строку как было (или убираем, если её не было — тогда снова дефолты).
      try {
        await db.restore('llm', originalRow);
      } finally {
        await db.close();
      }
    }

    // После восстановления — прежние значения владельца.
    const restored = await getSettings(token);
    expect(restored.llm, 'восстановленная строка настроек читается как до теста').toMatchObject({
      brain: before.llm.brain,
      chat: before.llm.chat,
    });
  });
});

/* ══════════════════ UI: вход в раздел и содержимое страницы ══════════════════ */

uiDescribe('Настройки: вход из меню профиля (UI)', () => {
  test('гость не видит страницу, пункт «Настройки» в меню профиля открывает /settings', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await page.setViewportSize(DESKTOP);

    // ── Гость: middleware auth уводит на вход, страницы не видно ──
    await page.goto(`${BASE_URL}/settings`);
    await page.waitForURL(/\/login$/, { timeout: 20_000 });
    await expect(
      page.getByRole('button', { name: 'Войти' }),
      'гость видит форму входа, а не настройки',
    ).toBeVisible({ timeout: 15_000 });

    const brand = await fetchBrandTitle();
    await loginInBrowser(page);
    await page.goto(`${BASE_URL}/`);
    await waitForHydration(page);
    await expect(shellHeader(page).first(), 'шапка оболочки').toBeVisible({ timeout: 20_000 });

    // ── Палитра Cmd+K: раздел там есть и ведёт на /settings ──
    await shellHeader(page).getByRole('button', { name: 'Найти', exact: true }).click();
    const palette = page.getByRole('dialog', { name: 'Команды приложения' });
    const paletteItem = palette.getByRole('option', { name: 'Настройки', exact: true });
    await expect(paletteItem, '«Настройки» — пункт палитры команд').toBeVisible({
      timeout: 10_000,
    });
    await expect(paletteItem, 'пункт палитры ведёт в раздел').toHaveAttribute(
      'href',
      '/settings',
    );
    await page.keyboard.press('Escape');
    await expect(palette, 'Escape закрывает палитру').toBeHidden({ timeout: 10_000 });

    // «Настройки» — личный раздел: в рейле его нет (как и «Прогресса», D29).
    await expect(
      page
        .getByRole('navigation', { name: 'Разделы приложения' })
        .getByRole('link', { name: 'Настройки', exact: true }),
      'в рейле пункта «Настройки» нет — он живёт в меню профиля',
    ).toHaveCount(0);

    // ── Меню профиля: пункт с иконкой i-lucide-settings ──
    const profile = railOf(page).getByRole('button', { name: /^Меню профиля:/ });
    await profile.click();

    const menuItem = page.getByRole('menuitem', { name: 'Настройки', exact: true });
    await expect(menuItem, '«Настройки» — пункт меню профиля').toBeVisible({ timeout: 10_000 });
    expect(
      await menuItem.locator('[data-slot="itemLeadingIcon"]').first().getAttribute('class'),
      'иконка пункта — `i-lucide-settings`',
    ).toContain('settings');

    // ── Клик открывает страницу ──
    await menuItem.click();
    await page.waitForURL(/\/settings$/, { timeout: 15_000 });
    await waitForHydration(page);

    // Title и название раздела в шапке — как у остальных разделов.
    await expect(page, 'вкладка — «Настройки · <бренд>»').toHaveTitle(`Настройки · ${brand}`, {
      timeout: 20_000,
    });
    await expect(
      shellHeader(page).locator('p').first(),
      'шапка показывает личный раздел («Настройки» из `accountLinks`)',
    ).toHaveText('Настройки', { timeout: 20_000 });

    // `h1` ровно один и визуально скрыт (`sr-only`, DESIGN.md §4): текст в
    // контенте дублировал бы название из шапки.
    const h1 = page.getByRole('heading', { level: 1 });
    await expect(h1, 'на странице ровно один h1').toHaveCount(1, { timeout: 20_000 });
    await expect(h1, 'h1 — название раздела').toHaveAccessibleName('Настройки');
    const h1Box = await measure(h1);
    expect(
      h1Box.width,
      `h1 должен быть визуально скрыт (ширина ${h1Box.width}px)`,
    ).toBeLessThanOrEqual(1.5);
    expect(
      h1Box.height,
      `h1 должен быть визуально скрыт (высота ${h1Box.height}px)`,
    ).toBeLessThanOrEqual(1.5);

    // ── Пять блоков одной страницы ──
    for (const title of SETTINGS_BLOCKS) {
      await expect(
        page.getByRole('heading', { level: 2, name: title }),
        `блок «${title}» на /settings`,
      ).toBeVisible({ timeout: 20_000 });
    }

    // Аккаунт: логин и роль приходят из `/api/auth/me`.
    const account = settingsSection(page, 'settings-account-title');
    await expect(account, 'в блоке «Аккаунт» — логин вошедшего').toContainText(ADMIN_LOGIN);
    await expect(account, 'в блоке «Аккаунт» — роль').toContainText(/Администратор|Ученик/);

    // Внешний вид: под описанием — живая сводка текущего вида (профиль, тема,
    // акцент, заливка + плотность, фон, шрифт), ниже — вход в штатную панель.
    // Контролы вида здесь не дублируются (D30): сводка только читает состояние.
    const appearance = settingsSection(page, 'settings-appearance-title');
    await expect(appearanceSummary(page), 'сводка текущего вида').toBeVisible({
      timeout: 20_000,
    });
    await expect(
      summaryChip(page, 'Профиль вида'),
      'профиль вида: «Чистые темы» или имя активного профиля, но не пустота',
    ).toHaveText(/\S+/);
    await expect(summaryChip(page, 'Тема'), 'подпись темы').toHaveText(/^(Светлая|Тёмная)$/);
    await expect(summaryChip(page, 'Шрифт'), 'подпись шрифта').toHaveText(
      /^(Rubik|Nunito|Jakarta|Manrope)$/,
    );

    // Кнопка открывает существующую панель вида (сводка её не заменяет).
    await appearance.getByRole('button', { name: 'Открыть настройки вида' }).click();
    const themeProfiles = page.locator('section[aria-labelledby="theme-profiles-label"]');
    await expect(themeProfiles, 'кнопка открывает существующую панель вида').toBeVisible({
      timeout: 15_000,
    });
    await page.keyboard.press('Escape');
    await expect(themeProfiles, 'Escape закрывает панель вида').toBeHidden({ timeout: 10_000 });
  });
});

/* ══════════════════ UI: сводка текущего вида ══════════════════ */

// Задача `settings_appearance_summary.md`: блок «Внешний вид» занимал полэкрана,
// но внутри была одна кнопка. Теперь там короткая сводка текущего вида + вход в
// панель. Проверяем три вещи, которые видит владелец:
//   1. сводка не пустая: профиль («Чистые темы» без активного профиля), тема,
//      акцент, заливка с плотностью, фон и шрифт;
//   2. сводка живая: правка в штатной панели видна в ней сразу, без перезагрузки,
//      а несохранённые правки помечены словом «черновик» (видно → понятно, что
//      на сервере этого ещё нет); «Отменить правки» возвращает сводку назад;
//   3. блок компактный: на 1440×900 сводка — одна строка чипов (~30px, а не
//      таблица из шести строк), на 390 — переносится без горизонтального скролла
//      и обрезанных подписей.
//
// ПОЧЕМУ так:
//   * в контексте теста нет cookie `theme_profile`, поэтому вид — «чистые темы»
//     с дефолтным тюном (`DEFAULT_TUNE`): ожидаемые подписи известны заранее и
//     не зависят от того, какие профили есть у владельца на сервере;
//   * тест ничего не пишет на сервер: акцент меняется в черновике (cookie
//     `theme_draft`), а потом отменяется — чужие настройки и профили не нужны;
//   * тёмную тему ставим cookie `nuxt-color-mode` (тот же ключ, что читает
//     `useThemeMode`): у половин разные подписи заливки, и без фиксированной
//     темы проверка «Ночь» / «Как в теме» была бы плавающей.
//
// Второй кейс закрывает то, что нельзя увидеть без профиля: у **активного**
// профиля в сводке его имя, а не «Чистые темы», и его настройки, а не дефолты.
// Профиль создаётся через API (ручки «сделать активным» нет — выбор живёт в
// cookie `theme_profile` с одним id), cookie ставится **до** загрузки страницы,
// чтобы вид посчитал SSR (иначе тест ловил бы момент до гидратации). За собой
// убираем в `finally`: лимит 3 общий, и осиротевший профиль сломал бы
// `theme-profiles.spec.ts` на этом же стенде. Настройки профиля выбраны так,
// чтобы подписи не зависели от темы (заливка «как в теме» в обеих половинах,
// узор и шрифт от темы не зависят) — тогда проверка честна при любом
// `nuxt-color-mode`: свой контекст у каждого кейса, но режим темы в нём — системный.
uiDescribe('Настройки: сводка текущего вида (UI)', () => {
  test('сводка заполнена, меняется после правки в панели и остаётся компактной', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);

    const page = connectedPage;
    await page.setViewportSize(DESKTOP);
    await loginInBrowser(page);

    // Тёмная тема — фиксированная точка отчёта для подписей заливки.
    await page.context().addCookies([{ name: 'nuxt-color-mode', value: 'dark', url: BASE_URL }]);
    await page.goto(`${BASE_URL}/settings`);
    await waitForHydration(page);

    const section = settingsSection(page, 'settings-appearance-title');
    await expect(appearanceSummary(page), 'сводка текущего вида').toBeVisible({
      timeout: 20_000,
    });

    // ── 1. Значения сводки: «чистые темы» и дефолты, а не пустота ──
    await expect(
      summaryChip(page, 'Профиль вида'),
      'без активного профиля сводка показывает «Чистые темы»',
    ).toHaveText('Чистые темы');
    await expect(summaryChip(page, 'Тема'), 'тема — та, что включена').toHaveText('Тёмная');
    await expect(summaryChip(page, 'Основной цвет'), 'акцент из дефолта').toHaveText('Индиго');
    await expect(
      summaryChip(page, 'Заливка полей и её плотность'),
      'заливка подписана и с плотностью текущей темы',
    ).toHaveText(/^(Как в теме|Ночь), 100%$/);
    await expect(summaryChip(page, 'Фон'), 'режим фона').toHaveText(/^Фон: /);
    await expect(summaryChip(page, 'Шрифт'), 'шрифт продукта').toHaveText('Rubik');
    await expect(
      appearanceSummary(page).getByText('черновик'),
      'пока правок нет, пометки «черновик» тоже нет',
    ).toHaveCount(0);

    // ── 2. Компактность на десктопе: чипы в строку, а не таблица из шести строк ──
    //
    // Меряем не точную высоту блока (она зависит от того, как ужмётся текст), а
    // две границы: сводка — не колонка строк (6 строк бейджей — это ≥ 200px,
    // две строки — 64px), а сама панель — короче соседнего «Аккаунта»
    // (`self-start`): растянутая панель с пустотой внизу и была жалобой.
    const summaryBox = await measure(appearanceSummary(page));
    expect(
      summaryBox.height,
      `сводка на 1440 — одна-две строки чипов, а не список строк (сейчас ${summaryBox.height}px)`,
    ).toBeLessThanOrEqual(80);

    const sectionBox = await measure(section);
    expect(
      sectionBox.height,
      `блок «Внешний вид» не растянут по соседу (сейчас ${sectionBox.height}px)`,
    ).toBeLessThanOrEqual(240);

    const sectionOverflow = await section.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(
      sectionOverflow.scrollWidth,
      'в блоке «Внешний вид» нет горизонтального переполнения',
    ).toBeLessThanOrEqual(sectionOverflow.clientWidth + 1);

    // ── 3. Сводка живая: правка в панели видна сразу и помечена как черновик ──
    await section.getByRole('button', { name: 'Открыть настройки вида' }).click();
    const panel = page.locator('section[aria-labelledby="theme-profiles-label"]');
    await expect(panel, 'кнопка открывает штатную панель вида').toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Основной цвет: Бирюзовый' }).click();
    await expect(
      summaryChip(page, 'Основной цвет'),
      'акцент в сводке следует за панелью — без перезагрузки',
    ).toHaveText('Бирюзовый');
    await expect(
      appearanceSummary(page).getByText('черновик'),
      'несохранённые правки видны в сводке',
    ).toBeVisible();

    // Панель закрыта, а черновик остался применённым — сводка его не теряет.
    await page.keyboard.press('Escape');
    await expect(panel, 'Escape закрывает панель вида').toBeHidden({ timeout: 10_000 });
    await expect(summaryChip(page, 'Основной цвет'), 'черновик пережил закрытие панели').toHaveText(
      'Бирюзовый',
    );

    // «Отменить правки» — сводка возвращается к сохранённому виду.
    await section.getByRole('button', { name: 'Открыть настройки вида' }).click();
    await expect(panel, 'панель открывается повторно').toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Отменить правки' }).click();
    await expect(summaryChip(page, 'Основной цвет'), 'отмена правок вернула акцент').toHaveText(
      'Индиго',
    );
    await expect(
      appearanceSummary(page).getByText('черновик'),
      'после отмены правок пометки «черновик» нет',
    ).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(panel, 'панель закрыта перед проверкой ширины').toBeHidden({ timeout: 10_000 });

    // ── 4. Смена темы приложения: подписи сводки следуют за ней ──
    await page.context().addCookies([{ name: 'nuxt-color-mode', value: 'light', url: BASE_URL }]);
    await page.reload();
    await waitForHydration(page);
    await expect(summaryChip(page, 'Тема'), 'светлая тема — в сводке «Светлая»').toHaveText(
      'Светлая',
    );
    await expect(
      summaryChip(page, 'Заливка полей и её плотность'),
      'у светлой половины своя подпись заливки (дефолт — «Как в теме»)',
    ).toHaveText('Как в теме, 100%');

    // ── 5. Мобильная ширина: чипы переносятся, подписи не режутся ──
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await settingsSection(page, 'settings-appearance-title').evaluate(
      (el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }),
    );
    expect(
      mobileOverflow.scrollWidth,
      'на 390 блок не выезжает по горизонтали (подписи переносятся)',
    ).toBeLessThanOrEqual(mobileOverflow.clientWidth + 1);
    for (const title of ['Профиль вида', 'Тема', 'Шрифт'] as const) {
      await expect(summaryChip(page, title), `чип «${title}» виден и на 390`).toBeVisible();
    }
  });

  // Критерий «сводка показывает имя активного профиля, когда профиль есть»:
  // первый кейс работает без профиля и видит «Чистые темы», поэтому имя профиля
  // осталось бы непроверенным. Активный профиль — это cookie `theme_profile`
  // (id, а не настройки), поэтому связка такая: профиль создаём через API и
  // ставим cookie до загрузки страницы.
  test('сводка показывает имя активного профиля и его настройки, а «чистые темы» возвращают дефолты', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);

    const page = connectedPage;
    const token = await getAdminToken();

    // Лимит профилей общий для пользователя: если стенд уже полон — честно
    // пропускаем кейс, а не падаем на 409 и не удаляем чужие профили.
    const existing = await listThemeProfiles(token);
    test.skip(
      existing.items.length >= existing.limit,
      `на стенде уже ${existing.limit} профиля вида — лимит не даст создать профиль для проверки`,
    );

    // Имя уникально на прогон: чип должен показать именно его, а не подпись «Чистые темы».
    const profileName = `e2e сводка ${Date.now().toString(36)}`;
    let profileId: number | null = null;

    try {
      const profile = await createThemeProfile(token, profileName, {
        accent: 'orange',
        // Обе половины — «как в теме»: тогда подпись заливки не зависит от того,
        // светлая тема или тёмная, а плотность всё равно видна в чипе (72%).
        fill: { light: 'theme', dark: 'theme' },
        fillDensity: { light: 72, dark: 72 },
        bg: 'pattern',
        pattern: 'dots',
        font: 'nunito',
      });
      profileId = profile.id;

      await page.setViewportSize(DESKTOP);
      await loginInBrowser(page);

      // Выбор профиля на устройстве — cookie с одним id: ставим её до загрузки,
      // чтобы SSR сразу отдал вид по профилю (это же и есть штатный путь выбора).
      await page.context().addCookies([
        { name: 'theme_profile', value: String(profile.id), url: BASE_URL },
      ]);
      await page.goto(`${BASE_URL}/settings`);
      await waitForHydration(page);

      await expect(appearanceSummary(page), 'сводка текущего вида').toBeVisible({
        timeout: 20_000,
      });

      // ── 1. Профиль: имя активного, а не «Чистые темы» ──
      await expect(
        summaryChip(page, 'Профиль вида'),
        `у активного профиля в чипе его имя («${profileName}»), а не «Чистые темы»`,
      ).toHaveText(profileName);

      // ── 2. Остальные чипы — настройки этого профиля, а не дефолты продукта ──
      await expect(summaryChip(page, 'Основной цвет'), 'акцент из профиля').toHaveText(
        'Оранжевый',
      );
      await expect(
        summaryChip(page, 'Заливка полей и её плотность'),
        'заливка из профиля вместе с его плотностью',
      ).toHaveText('Как в теме, 72%');
      await expect(summaryChip(page, 'Фон'), 'режим фона и узор из профиля').toHaveText(
        'Фон: Узор, Точки',
      );
      await expect(summaryChip(page, 'Шрифт'), 'шрифт из профиля').toHaveText('Nunito');
      await expect(
        appearanceSummary(page).getByText('черновик'),
        'сохранённый профиль — это не черновик',
      ).toHaveCount(0);

      // ── 3. Сводка живая: «Вернуть чистые темы» в штатной панели меняет и её ──
      const section = settingsSection(page, 'settings-appearance-title');
      await section.getByRole('button', { name: 'Открыть настройки вида' }).click();
      const panel = page.locator('section[aria-labelledby="theme-profiles-label"]');
      await expect(panel, 'кнопка открывает штатную панель вида').toBeVisible({
        timeout: 15_000,
      });
      await expect(panel, 'панель видит профиль с сервера (список из API)').toContainText(
        profileName,
      );

      await page.getByRole('button', { name: 'Вернуть чистые темы' }).click();
      await expect(
        summaryChip(page, 'Профиль вида'),
        'без активного профиля снова «Чистые темы»',
      ).toHaveText('Чистые темы');
      await expect(summaryChip(page, 'Основной цвет'), 'акцент вернулся к дефолту').toHaveText(
        'Индиго',
      );
      await expect(summaryChip(page, 'Шрифт'), 'шрифт вернулся к дефолту').toHaveText('Rubik');
    } finally {
      // Профиль — данные прогона: убираем даже после упавшей проверки.
      if (profileId !== null) await deleteThemeProfile(token, profileId);
    }
  });
});

/* ══════════════════ UI: сохранение моделей и лимита карточек ══════════════════ */

uiDescribe('Настройки: сохранение моделей и лимита (UI)', () => {
  test('модель общения и основная модель сохраняются каждая в своём блоке и видны после перезагрузки', async ({
    connectedPage,
  }) => {
    // Две загрузки страницы (SSR + перезагрузка) и переход на /cards — с запасом.
    test.setTimeout(180_000);

    const page = connectedPage;
    const token = await getAdminToken();
    const original = await getSettings(token);
    const catalog = original.llm.catalog;

    // Цели выбираем из каталога с сервера и заведомо отличные от текущих:
    // кнопки сохранения активны только при изменении.
    const brainTarget = catalog.find(
      (model) => model.supportsJson && model.id !== original.llm.brain,
    );
    const chatTarget = catalog.find(
      (model) => model.id !== original.llm.chat && model.id !== brainTarget?.id,
    );
    expect(brainTarget, 'в каталоге есть другая модель с JSON').toBeTruthy();
    expect(chatTarget, 'в каталоге есть вторая модель для общения').toBeTruthy();

    // Лимит — любое целое из 1..200, отличное от текущего (границы держит сервер).
    const targetLimit = original.cards.newPerDay === 42 ? 43 : 42;

    try {
      await page.setViewportSize(DESKTOP);
      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/settings`);
      await waitForHydration(page);

      // Тела `PATCH /api/settings`, которые отправил браузер: так видно, что клиент
      // шлёт частичное изменение (`llm.chat` или `llm.brain`), а не весь объект.
      const sentPatches: Array<Record<string, any>> = [];
      page.on('request', (request) => {
        if (request.method() !== 'PATCH' || !request.url().includes('/settings')) return;
        try {
          sentPatches.push(request.postDataJSON() as Record<string, any>);
        } catch {
          // Тело не JSON — эти кнопки всегда отправляют JSON, страховка на будущее.
        }
      });

      /** Тело последнего PATCH, который менял `llm` (то, что реально ушло на сервер). */
      const lastLlmPatch = () => sentPatches.filter((body) => body?.llm).pop();

      // Модель общения — часть занятий (задача `settings_chat_model_in_lessons`),
      // основная модель — в «Моделях». Контрол у каждой настройки ровно один.
      const lessons = settingsSection(page, 'settings-chat-title');
      const models = settingsSection(page, 'settings-llm-title');
      await expect(lessons.getByRole('heading', { name: 'Занятия' })).toBeVisible({
        timeout: 20_000,
      });
      await expect(models.getByRole('heading', { name: 'Модели' })).toBeVisible();

      const brainSelect = models.getByRole('combobox', {
        name: 'Основная модель (мозг программы)',
      });
      const chatSelect = lessons.getByRole('combobox', {
        name: 'Модель для общения и заданий',
      });
      await expect(brainSelect, 'селект «мозга программы» — в блоке «Модели»').toBeVisible({
        timeout: 20_000,
      });
      await expect(chatSelect, 'селект модели общения — в блоке «Занятия»').toBeVisible();

      // Дублей нет: на странице один селект модели общения и он в «Занятиях».
      await expect(
        page.getByRole('combobox', { name: 'Модель для общения и заданий' }),
        'контрол модели общения существует ровно в одном месте',
      ).toHaveCount(1);
      await expect(
        models.getByRole('combobox', { name: 'Модель для общения и заданий' }),
        'в блоке «Модели» второго селекта модели общения нет',
      ).toHaveCount(0);

      // Кнопки сохранения различимы по доступному имени (скринридер не путает).
      const saveChat = lessons.getByRole('button', { name: 'Сохранить модель общения' });
      const saveBrain = models.getByRole('button', { name: 'Сохранить основную модель' });
      await expect(saveChat, 'кнопка сохранения модели общения').toBeVisible();
      await expect(saveBrain, 'кнопка сохранения основной модели').toBeVisible();

      // Имена не только разные, но и однозначные: каждое принадлежит ровно одной
      // кнопке страницы, а общей «Сохранить модели» (была до переноса) больше нет.
      await expect(
        page.getByRole('button', { name: 'Сохранить модель общения', exact: true }),
        'имя «Сохранить модель общения» — ровно у одной кнопки страницы',
      ).toHaveCount(1);
      await expect(
        page.getByRole('button', { name: 'Сохранить основную модель', exact: true }),
        'имя «Сохранить основную модель» — ровно у одной кнопки страницы',
      ).toHaveCount(1);
      await expect(
        page.getByRole('button', { name: 'Сохранить модели', exact: true }),
        'общей кнопки «Сохранить модели» из старого блока «Модели» больше нет',
      ).toHaveCount(0);

      // Режим занятий на месте — рядом с моделью общения, оба контрола в одном блоке.
      await expect(lessons.getByRole('button', { name: 'Разбор', exact: true })).toBeVisible();
      await expect(
        lessons.getByRole('button', { name: 'Свободный разговор', exact: true }),
      ).toBeVisible();

      // ── Список модели общения: те же пять моделей каталога ──
      const listbox = page.getByRole('listbox');
      await chatSelect.click();
      await expect(listbox, 'селект модели общения открывает список').toBeVisible({
        timeout: 10_000,
      });
      await expect(
        listbox.getByRole('option'),
        'в списке для общения ровно пять моделей каталога (своей копии у фронта нет)',
      ).toHaveCount(CATALOG_SIZE);

      await listbox
        .getByRole('option')
        .filter({ hasText: chatTarget!.label })
        .first()
        .click();
      await expect(chatSelect, 'выбранная модель общения видна в селекте').toContainText(
        chatTarget!.label,
      );
      // Список закрылся: иначе следующий селект открывал бы второй listbox в DOM
      // и локатор по роли стал бы неоднозначным.
      await expect(listbox, 'после выбора список закрывается').toBeHidden({
        timeout: 10_000,
      });

      // ── Сохранение модели общения: уходит только `llm.chat` ──
      await saveChat.click();
      await expect
        .poll(async () => (await getSettings(token)).llm, {
          timeout: 20_000,
          message: 'кнопка в «Занятиях» сохраняет модель общения',
        })
        .toMatchObject({ brain: original.llm.brain, chat: chatTarget!.id });

      // Клиент отправил только модель общения: режим и «мозг» в теле не уходят.
      expect(
        lastLlmPatch(),
        'кнопка «Сохранить модель общения» отправляет на сервер только `llm.chat`',
      ).toEqual({ llm: { chat: chatTarget!.id } });

      // PATCH частичный: режим занятий и основная модель не сброшены.
      const afterChat = await getSettings(token);
      expect(afterChat.chat.coaching, 'смена модели общения не трогает режим занятий').toBe(
        original.chat.coaching,
      );
      expect(afterChat.llm.brain, 'смена модели общения не трогает «мозг программы»').toBe(
        original.llm.brain,
      );

      // ── Список «мозга»: ровно 5 моделей каталога, модель без JSON выключена ──
      await brainSelect.click();
      await expect(listbox, 'селект «мозга» открывает список моделей').toBeVisible({
        timeout: 10_000,
      });
      await expect(
        listbox.getByRole('option'),
        'в списке ровно пять моделей каталога (своей копии списка у фронта нет)',
      ).toHaveCount(CATALOG_SIZE);

      if (catalog.some((model) => !model.supportsJson)) {
        const disabledOption = listbox.getByRole('option').filter({ hasText: 'не умеет JSON' });
        await expect(
          disabledOption,
          'модель без строгого JSON видна, но помечена как непригодная для «мозга»',
        ).toHaveCount(1);
        await expect(disabledOption).toHaveAttribute('aria-disabled', 'true');
      }

      await listbox
        .getByRole('option')
        .filter({ hasText: brainTarget!.label })
        .first()
        .click();
      await expect(brainSelect, 'выбранная основная модель видна в селекте').toContainText(
        brainTarget!.label,
      );
      await expect(listbox, 'после выбора список моделей закрывается').toBeHidden({
        timeout: 10_000,
      });

      // ── Сохранение основной модели: уходит только `llm.brain` ──
      await saveBrain.click();
      await expect
        .poll(async () => (await getSettings(token)).llm, {
          timeout: 20_000,
          message: 'кнопка в «Моделях» сохраняет основную модель',
        })
        .toMatchObject({ brain: brainTarget!.id, chat: chatTarget!.id });

      // Клиент снова отправил только свою настройку — `llm.chat` в теле нет.
      expect(
        lastLlmPatch(),
        'кнопка «Сохранить основную модель» отправляет на сервер только `llm.brain`',
      ).toEqual({ llm: { brain: brainTarget!.id } });

      // И режим занятий на месте: частичный PATCH не задел `chat`.
      expect(
        (await getSettings(token)).chat.coaching,
        'смена основной модели не трогает режим занятий',
      ).toBe(original.chat.coaching);

      // ── Лимит «Повторения»: та же настройка, что на /cards ──
      const cards = settingsSection(page, 'settings-cards-title');
      const limitInput = cards.getByRole('spinbutton', { name: 'Новых карточек в день' });
      await expect(limitInput, 'поле лимита показывает текущее значение').toHaveValue(
        String(original.cards.newPerDay),
      );

      await limitInput.fill(String(targetLimit));
      await cards.getByRole('button', { name: 'Сохранить', exact: true }).click();
      await expect
        .poll(async () => (await getSettings(token)).cards.newPerDay, {
          timeout: 20_000,
          message: 'новый лимит новых карточек должен сохраниться',
        })
        .toBe(targetLimit);

      // ── Перезагрузка: значения приходят с сервера (не из памяти вкладки) ──
      await page.reload();
      await waitForHydration(page);

      await expect(
        settingsSection(page, 'settings-llm-title').getByRole('combobox', {
          name: 'Основная модель (мозг программы)',
        }),
        'выбранный «мозг» пережил перезагрузку',
      ).toContainText(brainTarget!.label, { timeout: 20_000 });
      await expect(
        settingsSection(page, 'settings-chat-title').getByRole('combobox', {
          name: 'Модель для общения и заданий',
        }),
        'выбранная модель общения пережила перезагрузку',
      ).toContainText(chatTarget!.label);
      await expect(
        settingsSection(page, 'settings-cards-title').getByRole('spinbutton', {
          name: 'Новых карточек в день',
        }),
        'лимит пережил перезагрузку',
      ).toHaveValue(String(targetLimit));

      // ── Дублей в БД нет: на /cards тот же лимит ──
      await page.goto(`${BASE_URL}/cards`);
      await waitForHydration(page);
      const cardsLimitOnCards = page.getByRole('button', { name: /Новых в день:/ });
      await expect(cardsLimitOnCards, 'кнопка лимита на /cards').toBeVisible({ timeout: 30_000 });
      await expect(
        cardsLimitOnCards,
        'лимит, сохранённый на /settings, — тот же, что на /cards (одна запись `cards`)',
      ).toContainText(String(targetLimit));
    } finally {
      // Настройки — данные владельца: возвращаем модели и лимит к исходным.
      await patchSettings(token, {
        llm: { brain: original.llm.brain, chat: original.llm.chat },
        cards: { newPerDay: original.cards.newPerDay },
      });
    }
  });
});

/* ══════════════════ UI: типографика экрана настроек ══════════════════ */

// Задача `settings_typography_readability.md`: экран читался как «мелкий
// служебный текст». Проверяем не классы, а вычисленный `font-size` — классы
// дизайн-слой и живут в шаблонах, а читаемость измеряется в пикселях.
uiDescribe('Настройки: типографика (UI)', () => {
  test('заголовки блоков не мельче 16px, описания под ними — не мельче 14px', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await page.setViewportSize(DESKTOP);
    await loginInBrowser(page);
    await page.goto(`${BASE_URL}/settings`);
    await waitForHydration(page);

    /** Вычисленный `font-size` элемента в px — то, что реально видит человек. */
    const fontSizeOf = (element: Locator) =>
      element.evaluate((el) => Number.parseFloat(window.getComputedStyle(el).fontSize));

    /** Пять блоков: `id` заголовка (он же `aria-labelledby` секции) и его подпись. */
    const blocks = [
      ['settings-cards-title', 'Повторение'],
      ['settings-chat-title', 'Занятия'],
      ['settings-llm-title', 'Модели'],
      ['settings-account-title', 'Аккаунт'],
      ['settings-appearance-title', 'Внешний вид'],
    ] as const;

    for (const [id, title] of blocks) {
      const heading = page.locator(`#${id}`);
      await expect(heading, `заголовок блока «${title}»`).toHaveText(title.trim(), {
        timeout: 20_000,
      });

      const headingSize = await fontSizeOf(heading);
      expect(
        headingSize,
        `заголовок блока «${title}» — не мельче 16px (сейчас ${headingSize}px)`,
      ).toBeGreaterThanOrEqual(16);

      // Описание — соседний `p` сразу после `h2`: он есть у всех пяти блоков
      // (component-тексты ниже живут внутри своих компонентов и не в счёт).
      const description = page.locator(`#${id} + p`);
      await expect(description, `описание под заголовком «${title}»`).toBeVisible();

      const descriptionSize = await fontSizeOf(description);
      expect(
        descriptionSize,
        `описание блока «${title}» — не мельче 14px (сейчас ${descriptionSize}px)`,
      ).toBeGreaterThanOrEqual(14);
    }
  });

  // Вторая половина критериев той же задачи: «мелкий служебный текст» жил не
  // только под `h2`, но и внутри компонентов блоков (`text-xs` → `text-sm`), а
  // строки аккаунта должны были стать основным текстом (`text-base`). Отдельный
  // кейс — чтобы падение сразу говорило, что именно «поехало»: заголовки или
  // пояснения.
  test('пояснения в компонентах не мельче 14px, строки аккаунта — 16px, мельче 14px на экране нет', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    await page.setViewportSize(DESKTOP);
    await loginInBrowser(page);
    await page.goto(`${BASE_URL}/settings`);
    await waitForHydration(page);

    /** Вычисленный `font-size` элемента в px — то, что реально видит человек. */
    const fontSizeOf = (element: Locator) =>
      element.evaluate((el) => Number.parseFloat(window.getComputedStyle(el).fontSize));

    /** `text-sm` = 14px — минимальный размер пояснения (`DESIGN.md` §3). */
    const MIN_EXPLANATION_SIZE = 14;
    /** `text-base` = 16px — основной текст экрана (`DESIGN.md` §3). */
    const MIN_BODY_SIZE = 16;

    // ── 1. Пояснения внутри компонентов блоков ──
    //
    // Это не описания под `h2` (они проверены выше), а «предложения для
    // владельца» внутри `CardsLimit`/`ChatMode`/`LlmModels`/`PasswordForm`:
    // именно они были `text-xs` и читались как служебная сноска.
    //
    // Ищем по тексту, а не по классу: класс — дизайн-слой, текст — то, что
    // читает человек. Регулярка (а не строка) важна: `getByText` с регулярным
    // выражением возвращает самый глубокий подходящий элемент, то есть ровно тот
    // `span`/`p`, который несёт размер, а не родителя блока.
    const explanations: Array<[section: string, what: string, text: RegExp]> = [
      ['settings-cards-title', '«От 1 до 200…» в блоке «Повторение»', /От \d+ до \d+\. Уже повторённые/],
      [
        'settings-chat-title',
        'описание режима занятий в блоке «Занятия»',
        /Репетитор мягко поправляет по темам|Без замечаний: только разговор/,
      ],
      [
        'settings-chat-title',
        'пояснение к сохранению модели общения',
        /Режим занятий от этого не меняется/,
      ],
      [
        'settings-chat-title',
        'описание поля модели общения',
        /Отвечает в занятии и заданиях/,
      ],
      [
        'settings-llm-title',
        '«Все модели в списке бесплатные…» в блоке «Модели»',
        /Все модели в списке бесплатные/,
      ],
      [
        'settings-llm-title',
        'описание поля основной модели',
        /Разбор ошибок и извлечение лексики/,
      ],
      ['settings-account-title', '«Минимум 4 символа» в блоке «Аккаунт»', /Минимум \d+ символа?/],
    ];

    for (const [section, what, text] of explanations) {
      const explanation = settingsSection(page, section).getByText(text).first();
      await expect(explanation, `пояснение: ${what}`).toBeVisible({ timeout: 20_000 });

      const size = await fontSizeOf(explanation);
      expect(
        size,
        `пояснение «${what}» — не мельче ${MIN_EXPLANATION_SIZE}px (сейчас ${size}px)`,
      ).toBeGreaterThanOrEqual(MIN_EXPLANATION_SIZE);
    }

    // ── 2. Строки аккаунта: «основной текст», а не подпись ──
    //
    // Критерий задачи: «Логин» и «Роль» — `text-base`, значения — `font-medium`.
    // Размер проверяем и у подписи, и у значения: если подпись вернут в `text-xs`,
    // строка формально останется 16px — поэтому смотрим каждый `span`.
    const account = settingsSection(page, 'settings-account-title');
    const accountRows: Array<[label: string, text: RegExp]> = [
      ['Логин', /^Логин$/],
      ['Роль', /^Роль$/],
    ];

    for (const [label, text] of accountRows) {
      // Регулярка с якорями — чтобы не поймать описание блока («…логин меняется
      // в админке…»): у него другой, более длинный текст.
      const labelSpan = account.getByText(text).first();
      await expect(labelSpan, `строка «${label}» в блоке «Аккаунт»`).toBeVisible({
        timeout: 20_000,
      });

      const labelSize = await fontSizeOf(labelSpan);
      expect(
        labelSize,
        `подпись «${label}» — основной текст, не мельче ${MIN_BODY_SIZE}px (сейчас ${labelSize}px)`,
      ).toBeGreaterThanOrEqual(MIN_BODY_SIZE);

      const valueSpan = labelSpan.locator('xpath=following-sibling::span[1]');
      await expect(valueSpan, `значение строки «${label}»`).toBeVisible();

      const valueSize = await fontSizeOf(valueSpan);
      expect(
        valueSize,
        `значение строки «${label}» — не мельче ${MIN_BODY_SIZE}px (сейчас ${valueSize}px)`,
      ).toBeGreaterThanOrEqual(MIN_BODY_SIZE);
    }

    // ── 3. Нижняя граница по всему контенту экрана ──
    //
    // «Никаких произвольных размеров»: в `main` на `/settings` не остаётся ни
    // одного видимого текста мельче 14px. Обходим только элементы со своим
    // текстовым узлом (иначе родитель «отвечал» бы за весь блок) и пропускаем
    // то, что человек не читает: нативные `<select>/<option>` (текст живёт в
    // списке, а не на экране), `aria-hidden`/`hidden` ветки и `sr-only`-подписи
    // (бокс 1×1).
    const tooSmall = await page.locator('main').evaluate((main, minSize) => {
      const SKIP_TAGS = new Set([
        'SCRIPT',
        'STYLE',
        'NOSCRIPT',
        'SELECT',
        'OPTION',
        'OPTGROUP',
        'INPUT',
        'TEXTAREA',
        'BR',
      ]);
      const offenders: Array<{ where: string; size: number; text: string }> = [];

      for (const element of Array.from(main.querySelectorAll<HTMLElement>('*'))) {
        if (SKIP_TAGS.has(element.tagName)) continue;
        if (element.closest('[aria-hidden="true"], [hidden]')) continue;

        const rect = element.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;

        const ownText = Array.from(element.childNodes)
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent ?? '')
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (!ownText) continue;

        const size = Number.parseFloat(window.getComputedStyle(element).fontSize);
        if (Number.isFinite(size) && size < minSize) {
          offenders.push({
            where: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}`,
            size,
            text: ownText.slice(0, 40),
          });
        }
      }

      return offenders;
    }, MIN_EXPLANATION_SIZE);

    expect(
      tooSmall,
      'в контенте /settings нет текста мельче 14px — нижняя граница шкалы `DESIGN.md` §3',
    ).toEqual([]);
  });
});

/* ══════════════════ UI: контраст плейсхолдеров ══════════════════ */

// Задача `tasks/todo/01_placeholders_contrast_and_esc.md`: подсказки-плейсхолдеры
// во всех полях (`UInput`/`USelect`/`UInputMenu`) давали 2.63:1 в светлой теме и
// 3.74:1 в тёмной при норме `DESIGN.md` §2 «не ниже 4.5:1». Дефект жил незамеченным,
// потому что `axe` плейсхолдеры не проверяет вовсе — значит, проверять их должен
// e2e, и замером, а не «на глаз».
//
// ПОЧЕМУ так:
//   * цвет берём из `getComputedStyle(el, '::placeholder')`: плейсхолдер — не узел
//     DOM (это псевдоэлемент), локатором до него не достать, а `color` самого поля
//     отвечает про значение, а не про подсказку;
//   * отношение считаем по формуле WCAG 2.1 (относительная яркость sRGB →
//     `(L1 + 0.05) / (L2 + 0.05)`). Именно эти числа (2.63 и 3.74 в задаче,
//     4.5 в норме) сопоставимы между собой; `toHaveCSS` цвета такого не даёт;
//   * фон под полем собираем композитом по цепочке предков (`source-over` от
//     `<html>` вниз): и строка ввода (`--surface-row-alpha`), и панель
//     (`color-mix` от `--surface-fill`) полупрозрачные, поэтому сравнение цвета
//     текста с `backgroundColor` самого инпута показало бы «контраст с
//     прозрачностью». Композит повторяет то, как красит браузер; узор/градиенты
//     (`background-image`, `backdrop-filter`) не учитываются — они меняют
//     подложку слабее, чем порог 4.5:1, а цвет подложки берётся из тех же токенов;
//   * цвета разбираем через canvas (`fillRect` + `getImageData`), а не регуляркой
//     по строке: палитра Tailwind 4 отдаёт `oklch()`, Nuxt UI — `color-mix()`, и
//     самодельный парсер сломался бы на первом же новом формате. Canvas всегда
//     отдаёт sRGB-байты — ровно то, что видит глаз;
//   * тему переключаем cookie `nuxt-color-mode` — тот же ключ, что читает
//     `useThemeMode()`; после загрузки проверяем класс `dark` на `<html>`, иначе
//     обе половины кейса мерили бы одну и ту же тему;
//   * плейсхолдер обязан остаться приглушённым: его контраст строго ниже контраста
//     значения в том же поле (иначе «пустое поле / заполненное» перестанут
//     различаться), а вторичный текст (`text-muted`, описание блока) обязан
//     остаться AA — то есть правка не «осветлила всё»;
//   * поля берём те, где плейсхолдер реально виден (пустое поле): ввод палитры
//     команд — единственное поле с подсказкой на самом `/settings` (у паролей и
//     селектов моделей плейсхолдеров нет), и поле витрины `/design` в состоянии
//     ошибки («не заполнено»). Витрина — контракт всех состояний полей, и по
//     задаче её тоже надо проверить; та же роль, но другая поверхность.

/** Порог `DESIGN.md` §2: любой текст, включая подсказки в полях, — не ниже 4.5:1. */
const MIN_CONTRAST = 4.5;

/** Замер контраста элемента (или его псевдоэлемента) — то, что вернул браузер. */
interface ContrastProbe {
  /** Цвет, чей контраст считаем: плейсхолдер при `::placeholder`, иначе текст. */
  color: string;
  /** Цвет значения в поле — «настоящий текст» для сравнения «приглушённости». */
  textColor: string;
  /** Эффективный фон под элементом (композит предков) в записи браузера. */
  background: string;
  /** Контраст `color` к фону по WCAG. */
  ratio: number;
  /** Контраст значения поля к тому же фону. */
  textRatio: number;
}

/**
 * Контраст элемента к его эффективному фону — считается в браузере.
 *
 * `pseudo` — `'::placeholder'` для подсказки в поле; `null` — цвет самого текста
 * (нужен для проверки, что вторичный текст остался AA).
 */
function contrastProbe(target: Locator, pseudo: string | null = null): Promise<ContrastProbe> {
  return target.evaluate((el, pseudoSelector) => {
    interface Rgba {
      r: number;
      g: number;
      b: number;
      a: number;
    }

    /**
     * Любая запись цвета (`rgb`, `oklch`, `color(srgb …)`) → sRGB-байты + альфа.
     *
     * Разбор отдан canvas: он принимает все форматы CSS-цветов и возвращает
     * именно те байты, которыми красится пиксель. Числа — не премультиплицированные,
     * поэтому альфу потом накладываем сами.
     */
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

    /** Наложить слой `top` на уже собранный фон `bottom` (`source-over`). */
    const over = (top: Rgba, bottom: Rgba): Rgba => {
      const alpha = top.a + bottom.a * (1 - top.a);
      // Пустая сумма — деление на ноль: слоёв без альфы не бывает, но страховка честная.
      const mix = (channelTop: number, channelBottom: number) =>
        alpha === 0 ? 0 : (channelTop * top.a + channelBottom * bottom.a * (1 - top.a)) / alpha;
      return {
        r: mix(top.r, bottom.r),
        g: mix(top.g, bottom.g),
        b: mix(top.b, bottom.b),
        a: alpha,
      };
    };

    /** Относительная яркость sRGB — WCAG 2.1, «relative luminance». */
    const luminance = ({ r, g, b }: Rgba): number => {
      const channel = (value: number) => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };

    /** Отношение контраста двух непрозрачных цветов — WCAG 2.1, «contrast ratio». */
    const contrast = (first: Rgba, second: Rgba): number => {
      const a = luminance(first);
      const b = luminance(second);
      const light = Math.max(a, b);
      const dark = Math.min(a, b);
      return (light + 0.05) / (dark + 0.05);
    };

    // Фон под элементом: от `<html>` вниз по предкам. База — белый холст браузера
    // (первый непрозрачный предок всё равно перекрывает его целиком).
    const layers: Rgba[] = [];
    for (let node: Element | null = el; node; node = node.parentElement) {
      layers.push(rgbaOf(getComputedStyle(node).backgroundColor));
    }
    let background: Rgba = { r: 255, g: 255, b: 255, a: 1 };
    for (const layer of layers.reverse()) background = over(layer, background);

    const style = getComputedStyle(el);
    const color = pseudoSelector ? getComputedStyle(el, pseudoSelector).color : style.color;

    // Псевдоэлемент, который браузер не разрешил, вернёт пустую строку. Без этой
    // проверки `rgbaOf('')` молча оставил бы чёрный цвет — и тест «позеленел» бы
    // на пустом месте. Громко падаем — значит, надо искать поле с видимым
    // плейсхолдером, а не верить зелёному.
    if (!color) {
      throw new Error(
        `getComputedStyle не вернул цвет для ${pseudoSelector ?? 'текста'} — элемент или псевдоэлемент не отрисован`,
      );
    }

    return {
      color,
      textColor: style.color,
      background: `rgb(${Math.round(background.r)}, ${Math.round(background.g)}, ${Math.round(background.b)})`,
      ratio: contrast(over(rgbaOf(color), background), background),
      textRatio: contrast(over(rgbaOf(style.color), background), background),
    };
  }, pseudo);
}

/** Замер в записи «6.78:1 (rgb(...) на rgb(...))» — падение теста называет числа. */
function formatProbe(probe: ContrastProbe): string {
  return `${probe.ratio.toFixed(2)}:1 (${probe.color} на ${probe.background})`;
}

uiDescribe('Настройки: контраст плейсхолдеров (UI)', () => {
  test('плейсхолдеры полей ≥4.5:1 в светлой и тёмной теме, значение в поле и вторичный текст читаются лучше', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);

    const page = connectedPage;
    await page.setViewportSize(DESKTOP);
    await loginInBrowser(page);

    for (const theme of ['light', 'dark'] as const) {
      const themeName = theme === 'dark' ? 'тёмной' : 'светлой';

      await page.context().addCookies([{ name: 'nuxt-color-mode', value: theme, url: BASE_URL }]);
      await page.goto(`${BASE_URL}/settings`);
      await waitForHydration(page);

      // Тема действительно применилась: иначе обе половины проверили бы одну.
      // `expect.poll`: класс на `<html>` ставит клиент (Nuxt color mode) — без
      // ожидания можно замерить ещё не переключённую тему.
      await expect
        .poll(
          () => page.evaluate(() => document.documentElement.classList.contains('dark')),
          { timeout: 10_000, message: `тема «${theme}» применилась к <html>` },
        )
        .toBe(theme === 'dark');

      // ── 1. Плейсхолдер поля в палитре команд (модальное окно оболочки) ──
      await shellHeader(page).getByRole('button', { name: 'Найти', exact: true }).click();
      const paletteInput = page.getByPlaceholder('Раздел или действие');
      await expect(paletteInput, 'поле палитры команд открыто').toBeVisible({ timeout: 20_000 });
      await expect(paletteInput, 'плейсхолдер палитры виден: поле пустое').toHaveValue('');

      const palette = await contrastProbe(paletteInput, '::placeholder');
      expect(
        Number.isFinite(palette.ratio),
        `контраст плейсхолдера — число (${JSON.stringify(palette)})`,
      ).toBe(true);
      expect(
        palette.ratio,
        `плейсхолдер «Раздел или действие» в ${themeName} теме — не ниже ${MIN_CONTRAST}:1 (сейчас ${formatProbe(palette)})`,
      ).toBeGreaterThanOrEqual(MIN_CONTRAST);
      expect(
        palette.textRatio,
        `значение в поле палитры (${palette.textColor}) читается лучше плейсхолдера — подсказка осталась приглушённой`,
      ).toBeGreaterThan(palette.ratio);

      await page.keyboard.press('Escape');
      await expect(
        page.getByRole('dialog', { name: 'Команды приложения' }),
        'палитра закрыта перед следующей проверкой',
      ).toBeHidden({ timeout: 10_000 });

      // ── 2. Вторичный текст (`text-muted`) остался AA: «осветлили всё» не случилось ──
      const description = page.locator('#settings-cards-title + p');
      await expect(description, 'описание блока «Повторение»').toBeVisible({ timeout: 20_000 });
      const muted = await contrastProbe(description);
      expect(
        muted.ratio,
        `вторичный текст (описание блока «Повторение») в ${themeName} теме — не ниже ${MIN_CONTRAST}:1 (сейчас ${formatProbe(muted)})`,
      ).toBeGreaterThanOrEqual(MIN_CONTRAST);

      // ── 3. Витрина `/design`: пустое поле в состоянии ошибки ──
      // Та же роль (`--ui-text-dimmed`), но другая поверхность — витрина
      // показывает все состояния полей продукта.
      await page.goto(`${BASE_URL}/design`);
      await waitForHydration(page);

      const showcaseInput = page.getByPlaceholder('не заполнено');
      await expect(showcaseInput, 'поле витрины «не заполнено»').toBeVisible({ timeout: 20_000 });
      await expect(showcaseInput, 'плейсхолдер витрины виден: поле пустое').toHaveValue('');

      const showcase = await contrastProbe(showcaseInput, '::placeholder');
      expect(
        showcase.ratio,
        `плейсхолдер поля витрины в ${themeName} теме — не ниже ${MIN_CONTRAST}:1 (сейчас ${formatProbe(showcase)})`,
      ).toBeGreaterThanOrEqual(MIN_CONTRAST);
      expect(
        showcase.textRatio,
        'на витрине значение поля тоже читается лучше плейсхолдера',
      ).toBeGreaterThan(showcase.ratio);
    }
  });
});
