import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';
import zlib from 'node:zlib';
import { randomFillSync } from 'node:crypto';

// Профили вида в продукте (`tasks/todo/03_theme_profiles_server.md`, критерий 19):
// кастомизация темы живёт **на сервере** (до 3 профилей на пользователя), а выбор
// активного профиля — **на устройстве** (cookie `theme_profile` с одним только id).
// Отсюда три слоя, которые проверяются здесь:
//   1. сервер (`GET/POST/PATCH/DELETE /api/theme-profiles`, лимит 3, `404` на чужой
//      id, белый список настроек, фото ≤ 2 МБ) — API-стиль через axios;
//   2. панель «Настройки вида» в шапке оболочки (`ThemePanel.vue`): открывается из
//      шапки, при 3 профилях «Создать профиль» disabled с подсказкой о лимите;
//   3. применение профиля на `<html>` — класс `accent-*`/`font-*`/`surface-glass` и
//      числа в inline-стиле, в том числе **после перезагрузки другой страницы**:
//      это доказывает, что вид считает SSR по cookie, а не дорисовывает клиент.
//
// Что покрыто:
//   1. API: три профиля создаются (порядок `id ASC`), четвёртый — `409` с
//      `code: 'PROFILE_LIMIT'`; на трёх профилях `PATCH` (переименование) и
//      `DELETE` (`204`) работают, удалённый id потом отвечает `404`
//      (`THEME_PROFILE_NOT_FOUND`), как и вообще несуществующий;
//   2. API: настройки проходят белый список (неизвестный акцент/шрифт/узор и
//      проценты вне 0–100 → дефолт/зажим, а не `500`), имя режется по `trim` и
//      проверяется 1–40 символов (`400` на одни пробелы и на 41 символ),
//      `PATCH settings` сливается с текущими (не сбрасывает остальное);
//   3. API: фото фона — 2 МБ проходит (`201 { fileKey, fileId }`), больше 2 МБ —
//      `413` с человеческим текстом (лимит держит сервер, клиенту верить нельзя);
//   4. UI: панель открывается кнопкой `aria-label="Настройки вида"` в шапке; при
//      3 профилях «Создать профиль» disabled + подсказка «Достигнут лимит 3 профиля»,
//      а после удаления одного профиля (данные пришли с сервера) кнопка снова активна;
//   5. UI: выбор профиля `accent: 'teal'` ставит на `<html>` `accent-teal` и меняет
//      `--ui-primary`; после `goto('/cards')` + `reload()` класс и числа сохраняются
//      (cookie `theme_profile`), и они же есть в **SSR-разметке** ответа;
//   6. UI: «Вернуть чистые темы» снимает классы и cookie, плотность возвращается к
//      100%, а профили в списке остаются (снят только выбор на устройстве);
//   7. UI: загрузка фото 2 МБ через панель → слой фото на странице → «Сохранить» →
//      в профиле на сервере появляется `photo: { fileId, url }`; файл 3 МБ даёт
//      ошибку **в панели** (`p[role="alert"]`), профиль при этом не портится;
//   8. UI: удаление активного профиля → чистые темы (классов нет, cookie снята),
//      профиль исчезает из списка;
//   9. UI (критерий 20 — плотность/полупрозрачность): при плотности 72% из профиля
//      панель становится полупрозрачной и получает `blur`, но радиус/граница
//      остаются токенными — то есть `design-surfaces.spec.ts` продолжает мерить
//      «чистые темы» и остаётся верным, а вид под профилем покрыт здесь.
//
// ПОЧЕМУ так:
//   * API-часть — axios без браузера: лимит и валидация живут на сервере, браузер
//     для них не нужен, и такая проверка работает при `E2E_USE_BROWSER=false`;
//   * браузерная часть — под `uiDescribe`: при выключенном браузере фикстура
//     `connectedPage` сознательно бросает исключение (`e2e/fixtures.ts`), поэтому
//     группа пропускается целиком (тот же приём, что в `shell-rail.spec.ts`);
//   * состояние между браузером и axios общее только по данным: профили создаём
//     через API **до** первой загрузки страницы, чтобы SSR сразу видел список (иначе
//     панель открылась бы с пустым списком и тест ловил бы гонку `refresh()`);
//   * профили после себя **убираем** (`resetProfiles` в начале каждого теста и в
//     `afterAll`): лимит 3 общий для пользователя, и «мусор» от упавшего прогона
//     сломал бы следующие спеки на этом стенде. На стенде e2e профили вида —
//     одноразовые тестовые данные (владельческих там нет: `DB_SYNCHRONIZE=true`,
//     база пересоздаётся);
//   * активный профиль проверяем cookie, классом на `<html>` и `--ui-primary`
//     (разрешая токен в настоящий цвет через пробник): сравнивать строки токенов
//     нельзя — `accent-teal` и бренд отдают разные записи одного и того же цвета;
//   * `--ui-primary` до/после сравниваем между собой, а не с конкретным teal:
//     в тёмной теме ступень другая, а «акцент переключился» — инвариант;
//   * SSR проверяем запросом `page.request.get(...)`: контекст запроса делит cookie
//     с браузером, поэтому в ответе видно ровно то, что сервер отдал до гидрации
//     (это и есть критерий «нет вспышки чистой темы»);
//   * фото: у панели скрытый `input[type=file]` (`class="hidden"`) — грузим в него
//     `setInputFiles` с буфером в памяти, без файлов на диске; картинку генерируем
//     настоящим PNG (`noisePng`), чтобы «прошло» означало «браузер сможет нарисовать»;
//   * ошибки ищем в `p[role="alert"]` внутри панели (так их рендерит `ThemePanel`),
//     а не по консоли: критерий задачи — «понятная ошибка в панели, не в консоль»;
//   * у каждого теста свой контекст (`connectedPage`), поэтому cookie `theme_profile`
//     и `theme_draft` не протекают между кейсами.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

// В окружении агента заданы http(s)_proxy — для localhost прокси отключаем явно,
// иначе axios получает 503 от прокси-гейтвея.
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Лимит профилей на пользователя (сервер, `THEME_PROFILE_LIMIT`). */
const PROFILE_LIMIT = 3;
/** Лимит фото фона (клиентский `PHOTO_MAX_BYTES` = серверный `MAX_IMAGE_BYTES`). */
const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
/** Текст подсказки о лимите в панели (UI переводит `409 PROFILE_LIMIT` в фразу). */
const LIMIT_HINT = `Достигнут лимит ${PROFILE_LIMIT} профиля`;
/** Cookie активного профиля: id, а не настройки. */
const ACTIVE_COOKIE = 'theme_profile';
/** Подпись кнопки панели в шапке оболочки (`aria-label` в `ThemePanel.vue`). */
const PANEL_BUTTON = 'Настройки вида';

/** Профиль в ответе API (`settings` — уже нормализованный объект). */
interface ApiProfile {
  id: number;
  name: string;
  settings: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

/** Пустое состояние панели/списка, которое видно пользователю. */
const CLEAN_STATE_TEXT = 'Сейчас — чистые темы продукта.';

/* ───────────────────────── помощники API ───────────────────────── */

/** Токен админа для API-вызовов (cookie здесь не нужен: Bearer проще). */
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

/**
 * Убрать все профили пользователя.
 *
 * Нужно и до, и после каждого теста: лимит 3 общий, поэтому «осиротевший» профиль
 * от упавшего прогона сломал бы следующий запуск (и соседние спеки).
 */
async function resetProfiles(token: string): Promise<void> {
  const { items } = await listProfiles(token);
  for (const profile of items) {
    const res = await axios.delete(`/theme-profiles/${profile.id}`, auth(token));
    expect(res.status, `DELETE профиля ${profile.id} при очистке`).toBe(204);
  }
}

/** Загрузка картинки тем же multipart-запросом, что делает панель. */
async function uploadPhotoRequest(token: string, png: Buffer) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'photo.png');
  return axios.post('/files', form, auth(token));
}

/* ───────────────────────── помощники браузера ───────────────────────── */

/**
 * Ждём **настоящей** гидрации Vue: до неё клики уходят мимо обработчиков.
 *
 * `#__nuxt.__vue_app__` появляется раньше, чем заканчивается гидрация: страницы
 * с `await useAsyncData` в `setup` гидрируются асинхронно внутри `<Suspense>`
 * (на стенде разрыв — ~120 мс в dev). Клик в этот зазор теряется молча (кнопка
 * «нажата», обработчика ещё нет), поэтому ждём флаг самой Nuxt:
 * `$nuxt.isHydrating` снимается только когда закрылись все отложенные гидрации
 * (`deferHydration` в `nuxt-root`/`nuxt-layout`/`nuxt-page`).
 */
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

/** Войти и открыть раздел оболочки (по умолчанию `/`): там в шапке живёт панель. */
async function openApp(page: Page, path = '/') {
  await loginInBrowser(page);
  await page.goto(`${BASE_URL}${path}`);
  await waitForHydration(page);
  await expect(page.getByRole('button', { name: PANEL_BUTTON }), 'кнопка панели в шапке').toBeVisible(
    { timeout: 20_000 },
  );
}

/** Кнопка-триггер панели настроек (ghost-кнопка `i-lucide-sliders-horizontal`). */
function panelButton(page: Page) {
  return page.getByRole('button', { name: PANEL_BUTTON });
}

/**
 * Открыть панель и дождаться, пока она перечитает список профилей.
 *
 * `ThemePanel` при открытии делает `refresh()` (список мог измениться на другом
 * устройстве), поэтому ждём именно `GET /api/theme-profiles`: без этого клик по
 * строке профиля мог бы попасть в список, который через кадр заменят.
 */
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

/** Блок профилей — единственная секция с такой подписью (id из `ThemePanel.vue`). */
function profilesSection(page: Page) {
  return page.locator('section[aria-labelledby="theme-profiles-label"]');
}

/** Строка профиля в списке (доступное имя — само название). */
function profileRow(page: Page, name: string) {
  return profilesSection(page).getByRole('button', { name, exact: true });
}

/** Кнопка «Сохранить» в подвале панели (не путать с «Сохранить» в форме переименования). */
function saveButton(page: Page) {
  return page.getByRole('button', { name: 'Сохранить', exact: true });
}

/** Скрытое поле выбора фото (`accept="image/png,image/jpeg,image/webp"`). */
function photoInput(page: Page) {
  return page.locator('input[type="file"][accept*="image/webp"]');
}

/** Ошибка панели (единственное `p[role="alert"]` в разметке панели). */
function panelAlert(page: Page) {
  return page.locator('p[role="alert"]');
}

/**
 * Фото фона **страницы** — декоративный слой `ThemeBackdrop`.
 *
 * На странице с фото ровно два `<img src="/api/files/stream...">`: этот слой и
 * превью в панели, поэтому `locator('img[src*=…]')` падал на strict mode. Слой
 * берём по `aria-hidden`-обёртке (фон — декорация, `ThemeBackdrop.vue`),
 * превью — по диалогу поповера (`PopoverContentImpl` ставит `role="dialog"`).
 */
function backdropPhoto(page: Page) {
  return page.locator('div[aria-hidden="true"] > img[src*="/api/files/stream"]');
}

/** Превью фото внутри панели настроек (`img alt="Фото фона профиля"`). */
function panelPhoto(page: Page) {
  return page.locator('[role="dialog"] img[src*="/api/files/stream"]');
}

/** Классы `<html>` в текущем кадре. */
function htmlClasses(page: Page): Promise<string[]> {
  return page.evaluate(() => Array.from(document.documentElement.classList));
}

/**
 * Классы, которые «включает» профиль (акцент, шрифт, стекло, узор, холст).
 *
 * `fill-theme`/`fill-night` в списке нет намеренно: набор заливки ставится
 * **всегда** (это явный выбор, у дефолта он совпадает с текущей поверхностью —
 * `main.css`: `.fill-theme { --surface-fill: var(--ui-bg) }`), поэтому «чистые
 * темы» — это `light/dark` + `fill-theme|fill-night` и ничего больше.
 */
function profileClasses(classes: string[]): string[] {
  return classes.filter(
    (name) => name !== 'light' && name !== 'dark' && !/^fill-(theme|night)$/.test(name),
  );
}

/** Значение токена на `<html>` (inline-стиль из SSR-плагина или CSS). */
function rootVar(page: Page, name: string): Promise<string> {
  return page.evaluate(
    (token) => getComputedStyle(document.documentElement).getPropertyValue(token).trim(),
    name,
  );
}

/**
 * Разрешить значение токена в настоящий цвет.
 *
 * Сравнивать записи токенов (`var(--color-brand-600)` против `var(--color-teal-500)`)
 * бессмысленно: важно, что браузер получает **другой цвет**. Пробник вне потока
 * получает `background-color: var(--ui-primary)`, и читается вычисленное значение.
 */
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

/** Разрешить длину токена в пиксели (для `--radius-panel`). */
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

/** Альфа-канал вычисленного цвета (rgba / slash-запись / #rrggbbaa). */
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

/** Cookie контекста по имени (`undefined` — куки нет). */
async function cookieValue(page: Page, name: string): Promise<string | undefined> {
  const cookies = await page.context().cookies();
  return cookies.find((cookie) => cookie.name === name)?.value;
}

/* ───────────────────────── фикстура-картинка ───────────────────────── */

/**
 * Настоящий PNG **точно** заданного размера в байтах.
 *
 * Зачем свой энкодер: нужны два файла «чуть меньше лимита» и «заметно за
 * лимитом» (~1.9 МБ и 3 МБ), а бинарник такого размера в репозитории держать
 * незачем. Но размер здесь — проверяемое значение, а не «около»: ошибка даже в
 * 30 КБ переворачивает ожидаемый результат (так и вышло в прошлой версии —
 * фикстура «на 2 МБ» весила 32 КБ).
 *
 * Как получается точный размер:
 *   * пиксели — настоящий шум (`randomFillSync`) в `IDAT`; никакого самописного
 *     ГПСЧ на `double` (`seed * 1103515245` не влезает в 53 бита точности,
 *     последовательность вырождалась в короткий цикл и «шум» ужимался до 32 КБ);
 *   * остаток добивается приватным ancillary-чанком `ruNp`: такие чанки
 *     декодер обязан игнорировать (PNG-спек — буквы типа `r`/`u` — ancillary
 *     и private), при этом `IHDR`/`IDAT`/`IEND` настоящие, и картинку рисует
 *     любой браузер (в UI-тесте это проверяется через `naturalWidth`).
 *
 * Свой энкодер вместо `sharp`/`canvas`: генерация не тянет нативные зависимости
 * в e2e - только `node:zlib`/`node:crypto`.
 */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Приватный ancillary-чанк для добивки: `r` — ancillary, `u` — private, `N` — reserved, `p` — unsafe-to-copy. */
const PADDING_CHUNK = 'ruNp';

/** Размер «чуть ниже лимита» (2 МиБ − 64 КиБ = 1.94 МиБ) — 1.9–2.0 МБ. */
const PHOTO_OK_BYTES = PHOTO_MAX_BYTES - 64 * 1024;
/** Размер за лимитом — 3 МиБ (в 1.5 раза больше лимита). */
const PHOTO_TOO_BIG_BYTES = 3 * 1024 * 1024;

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

/**
 * PNG с шумом ровно `size` байт.
 *
 * `width × height` маленькие намеренно: картинка нужна как «валидный PNG», а
 * не как контент, поэтому основной вес — в добивке, и размер файла не зависит
 * от того, как сожмётся шум.
 */
function noisePng(size: number, width = 128, height = 128): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // глубина 8 бит
  header[9] = 2; // truecolor RGB
  header[10] = 0; // deflate
  header[11] = 0; // фильтры
  header[12] = 0; // без interlace

  // Строки: байт фильтра 0 + width * 3 байта настоящего шума (не сжимается).
  const raw = randomFillSync(Buffer.alloc(height * (1 + width * 3)));
  for (let y = 0; y < height; y += 1) raw[y * (1 + width * 3)] = 0;

  const signature = PNG_SIGNATURE;
  const ihdr = pngChunk('IHDR', header);
  const idat = pngChunk('IDAT', zlib.deflateSync(raw));
  const iend = pngChunk('IEND', Buffer.alloc(0));

  // Добивка до точного размера: 12 байт — обвязка чанка (length + type + crc).
  const padding = size - (signature.length + ihdr.length + idat.length + iend.length) - 12;
  if (padding < 0) {
    throw new Error(`noisePng: ${size} байт мало для картинки ${width}×${height}`);
  }

  const parts = [signature, ihdr, idat];
  if (padding > 0) parts.push(pngChunk(PADDING_CHUNK, randomFillSync(Buffer.alloc(padding))));
  parts.push(iend);

  const png = Buffer.concat(parts);
  if (png.length !== size) {
    throw new Error(`noisePng: ожидали ${size} байт, получили ${png.length}`);
  }
  return png;
}

/* ═══════════════════ 1. лимит и CRUD на сервере (API) ═══════════════════ */

let token = '';

test.describe('Профили вида: лимит 3 и CRUD на сервере (API)', () => {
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
    const accents = ['teal', 'green', 'brown'];
    const created: ApiProfile[] = [];
    for (const [index, name] of names.entries()) {
      created.push(await createProfile(token, name, { accent: accents[index] }));
    }

    // Список: порядок `id ASC` (созданные раньше — выше) и лимит в ответе.
    const list = await listProfiles(token);
    expect(list.limit, 'лимит приходит с сервера').toBe(PROFILE_LIMIT);
    expect(list.items.map((item) => item.name), 'порядок по id ASC').toEqual(names);
    expect(list.items.map((item) => item.id)).toEqual(
      [...created.map((item) => item.id)].sort((a, b) => a - b),
    );
    expect(list.items.map((item) => item.settings.accent)).toEqual(accents);

    // Четвёртый профиль — `409` с кодом: лимит держит сервер, а не интерфейс.
    const fourth = await axios.post(
      '/theme-profiles',
      { name: 'e2e тема 4', settings: {} },
      auth(token),
    );
    expect(fourth.status, 'четвёртый профиль — 409').toBe(409);
    expect(fourth.data.code).toBe('PROFILE_LIMIT');
    expect(fourth.data.message).toContain(LIMIT_HINT);

    // На трёх профилях PATCH/DELETE работают: лимит — только на создание.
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

    // Освободившееся место снова занимается — лимит не «залипает».
    const again = await createProfile(token, 'e2e тема 4', {});
    expect(again.id).toBeGreaterThan(0);

    // Повторное удаление и вообще несуществующий id — `404`, а не `500`/`403`.
    const gone = await axios.delete(`/theme-profiles/${created[0]!.id}`, auth(token));
    expect(gone.status, 'повторное удаление — 404').toBe(404);
    expect(gone.data.code).toBe('THEME_PROFILE_NOT_FOUND');

    const unknown = await axios.patch('/theme-profiles/99999999', { name: 'x' }, auth(token));
    expect(unknown.status, 'несуществующий id — 404').toBe(404);
    expect(unknown.data.code).toBe('THEME_PROFILE_NOT_FOUND');
  });

  test('настройки проходят белый список, имя — 1–40 после trim, PATCH сливается с текущими', async () => {
    await resetProfiles(token);

    // Мусор в настройках не должен давать `500`: неизвестное — дефолт, проценты — зажим.
    const created = await createProfile(token, '  e2e нормализация  ', {
      accent: 'unknown',
      font: 'comic',
      pattern: 'zigzag',
      bg: 'image',
      fillDensity: { light: 999, dark: -5 },
      photo: { fileId: 'x' },
    });

    expect(created.name, 'имя после trim').toBe('e2e нормализация');
    expect(created.settings.accent, 'неизвестный акцент → бренд').toBe('indigo');
    expect(created.settings.font, 'неизвестный шрифт → Rubik').toBe('rubik');
    expect(created.settings.pattern, 'неизвестный узор → нет узора').toBe('none');
    expect(created.settings.bg, 'валидный режим фона сохраняется').toBe('image');
    expect(created.settings.fillDensity, 'проценты зажимаются в 0–100').toEqual({
      light: 100,
      dark: 0,
    });
    expect(created.settings.photo, 'половина пары фото → null').toBeNull();

    // Имя проверяется на сервере: одни пробелы и 41 символ — `400`.
    const blank = await axios.post('/theme-profiles', { name: '   ', settings: {} }, auth(token));
    expect(blank.status, 'имя из пробелов — 400').toBe(400);

    const long = await axios.post(
      '/theme-profiles',
      { name: 'я'.repeat(41), settings: {} },
      auth(token),
    );
    expect(long.status, 'имя длиннее 40 — 400').toBe(400);

    // `PATCH settings` сливается с текущими: недостающие поля не сбрасываются.
    const patched = await axios.patch(
      `/theme-profiles/${created.id}`,
      { settings: { accent: 'orange' } },
      auth(token),
    );
    expect(patched.status, 'PATCH настроек').toBe(200);
    expect(patched.data.settings.accent).toBe('orange');
    expect(patched.data.settings.bg, 'остальные настройки профиля сохранились').toBe('image');
  });

  test('фото фона: 2 МБ проходит, больше 2 МБ — 413 с понятным текстом', async () => {
    test.setTimeout(120_000);
    await resetProfiles(token);
    const profile = await createProfile(token, 'e2e фото', {});

    // Фикстура — настоящий PNG ровно в 1.9–2.0 МБ: размер здесь проверяемое
    // значение, поэтому он же и утверждается (а не «примерно такой»).
    const photo = noisePng(PHOTO_OK_BYTES);
    expect(photo.length, 'фикстура в диапазоне 1.9–2.0 МБ').toBeGreaterThanOrEqual(
      1.9 * 1024 * 1024,
    );
    expect(photo.length, 'фикстура не больше лимита').toBeLessThanOrEqual(PHOTO_MAX_BYTES);
    expect(photo.length, 'PNG ровно заказанного размера').toBe(PHOTO_OK_BYTES);

    const uploaded = await uploadPhotoRequest(token, photo);
    expect(uploaded.status, '2 МБ — загружается').toBe(201);
    expect(uploaded.data.fileId).toBeGreaterThan(0);
    expect(typeof uploaded.data.fileKey).toBe('string');

    // Ссылку строит панель (`/api/files/stream?fileKey=…`): она не протухает,
    // а доступ к файлу закрывает cookie/JWT.
    const url = `/api/files/stream?fileKey=${encodeURIComponent(uploaded.data.fileKey)}`;
    const saved = await axios.patch(
      `/theme-profiles/${profile.id}`,
      { settings: { photo: { fileId: uploaded.data.fileId, url }, bg: 'image' } },
      auth(token),
    );
    expect(saved.status).toBe(200);
    expect(saved.data.settings.photo, 'фото хранится ссылкой + fileId').toEqual({
      fileId: uploaded.data.fileId,
      url,
    });

    const big = noisePng(PHOTO_TOO_BIG_BYTES);
    expect(big.length, 'фикстура ровно 3 МБ').toBe(PHOTO_TOO_BIG_BYTES);
    expect(big.length, 'фикстура действительно больше 2 МБ').toBeGreaterThan(PHOTO_MAX_BYTES);
    const rejected = await uploadPhotoRequest(token, big);
    expect(rejected.status, 'больше 2 МБ — 413').toBe(413);
    expect(rejected.data.message).toContain('Файл больше 2 МБ');

    // Профиль после отказа не изменился, а загруженный файл не «потерялся».
    const afterReject = (await listProfiles(token)).items.find((item) => item.id === profile.id);
    expect(afterReject?.settings.photo).toEqual({ fileId: uploaded.data.fileId, url });

    // Гигиена: убираем 2-мегабайтный файл со стенда (профиль к этому моменту уже чужой).
    await axios.delete(
      `/files?fileKey=${encodeURIComponent(uploaded.data.fileKey)}`,
      auth(token),
    ).catch(() => null);
  });
});

/* ───────────── группа включается только при `E2E_USE_BROWSER=true` ─────────────
   При `false` браузер не поднимается, и фикстура `connectedPage` сознательно
   бросает исключение (см. `e2e/fixtures.ts`), поэтому группа пропускается
   целиком: `test.skip` внутри теста не годится — фикстуры разрешаются раньше. */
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

    // Список и счётчик из серверных данных: 3 из 3.
    await expect(profilesSection(page), 'счётчик профилей').toContainText('3 из 3');
    for (const name of ['e2e один', 'e2e два', 'e2e три']) {
      await expect(profileRow(page, name), `строка профиля «${name}»`).toBeVisible();
    }

    const createButton = page.getByRole('button', { name: 'Создать профиль' });
    await expect(createButton, 'на трёх профилях создание недоступно').toBeDisabled();
    await expect(profilesSection(page), 'подсказка о лимите').toContainText(LIMIT_HINT);

    // Состояние кнопки — из данных, а не «залипло»: удалили один профиль на сервере,
    // переоткрыли панель (она перечитывает список) — создание снова доступно.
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

  test('выбор профиля ставит accent-teal и меняет --ui-primary, выбор живёт после перезагрузки другой страницы', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    await resetProfiles(token);
    const profile = await createProfile(token, 'e2e морская волна', {
      accent: 'teal',
      fillDensity: { light: 72, dark: 72 },
      font: 'manrope',
    });

    await openApp(page);

    // «До»: чистые темы — сплошная заливка и брендовый акцент.
    expect(await rootVar(page, '--surface-fill-alpha'), 'до выбора заливка сплошная').toBe('100%');
    const brandPrimary = await resolveColor(page, 'var(--ui-primary)');
    expect(profileClasses(await htmlClasses(page)), 'на чистом виде классов профиля нет').toEqual(
      [],
    );

    await openThemePanel(page);
    await profileRow(page, profile.name).click();

    // Акцент профиля: класс на `<html>` + реально другой `--ui-primary`.
    await expect(page.locator('html')).toHaveClass(/accent-teal/);
    await expect(page.locator('html')).toHaveClass(/font-manrope/);
    await expect(page.locator('html')).toHaveClass(/surface-glass/);
    const tealPrimary = await resolveColor(page, 'var(--ui-primary)');
    expect(tealPrimary, '--ui-primary переключился на акцент профиля').not.toBe(brandPrimary);
    expect(await rootVar(page, '--surface-fill-alpha'), 'плотность из профиля').toBe('72%');

    // Кука активного профиля хранит только id — на каждом устройстве своя.
    expect(await cookieValue(page, ACTIVE_COOKIE), 'cookie активного профиля').toBe(
      String(profile.id),
    );

    // Другая страница + перезагрузка: вид держится (иначе профиль применялся бы
    // только там, где его выбрали).
    await page.goto(`${BASE_URL}/cards`);
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator('html')).toHaveClass(/accent-teal/);
    await expect(page.locator('html')).toHaveClass(/font-manrope/);
    expect(await rootVar(page, '--surface-fill-alpha'), 'плотность после перезагрузки').toBe('72%');
    expect(await resolveColor(page, 'var(--ui-primary)'), 'акцент после перезагрузки').toBe(
      tealPrimary,
    );

    // И в самой SSR-разметке: классы ставит сервер до гидрации (нет вспышки «чистой темы»).
    const ssr = await page.request.get(`${BASE_URL}/cards`);
    expect(ssr.status(), 'SSR-ответ /cards').toBe(200);
    expect(await ssr.text(), 'классы профиля в SSR-разметке').toContain('accent-teal');
  });

  test('«Вернуть чистые темы» снимает классы и cookie, профили в списке остаются', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    await resetProfiles(token);
    await createProfile(token, 'e2e чистая', { accent: 'green' });

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e чистая').click();
    await expect(page.locator('html')).toHaveClass(/accent-green/);

    await page.getByRole('button', { name: 'Вернуть чистые темы' }).click();

    // Классы профиля сняты, плотность дефолтная, cookie активного профиля удалена.
    await expect(page.locator('html')).not.toHaveClass(/accent-green/);
    expect(profileClasses(await htmlClasses(page)), 'на <html> только дефолтные классы').toEqual([]);
    expect(await rootVar(page, '--surface-fill-alpha'), 'плотность вернулась к 100%').toBe('100%');
    expect(await cookieValue(page, ACTIVE_COOKIE), 'cookie активного профиля снята').toBeUndefined();
    await expect(page.getByText(CLEAN_STATE_TEXT, { exact: true })).toBeVisible();

    // Профиль не удалён — снят только выбор на устройстве.
    await expect(profileRow(page, 'e2e чистая'), 'профиль остался в списке').toBeVisible();
    await expect(profilesSection(page)).toContainText('1 из 3');
    expect((await listProfiles(token)).items, 'на сервере профиль на месте').toHaveLength(1);

    // Перезагрузка не возвращает вид: в cookie больше нет id.
    await page.reload();
    await waitForHydration(page);
    expect(profileClasses(await htmlClasses(page)), 'после перезагрузки вид чистый').toEqual([]);
    expect(await rootVar(page, '--surface-fill-alpha')).toBe('100%');
  });

  test('фото фона: 2 МБ загружается и сохраняется в профиль, 3 МБ — ошибка в панели', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);
    const page = connectedPage;

    await resetProfiles(token);
    const profile = await createProfile(token, 'e2e с фото', {});

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e с фото').click();

    // ── 2 МБ: грузим настоящий PNG в скрытое поле панели ──
    const photo = noisePng(PHOTO_OK_BYTES);
    expect(photo.length, 'фикстура 1.9–2.0 МБ, не больше лимита').toBeLessThanOrEqual(
      PHOTO_MAX_BYTES,
    );
    expect(photo.length, 'фикстура действительно почти лимит').toBeGreaterThanOrEqual(
      1.9 * 1024 * 1024,
    );
    await photoInput(page).setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: photo });

    // Фон-фото применяется сразу (черновик), поэтому слой уже на странице.
    const layer = backdropPhoto(page);
    await expect(layer, 'слой фото фона на странице').toBeVisible({ timeout: 20_000 });
    await expect(panelPhoto(page), 'превью фото в самой панели').toBeVisible();
    // И картинка реально декодируется: это PNG, а не просто «подходящий по весу буфер».
    await expect
      .poll(() => layer.evaluate((img) => (img as HTMLImageElement).naturalWidth), {
        timeout: 20_000,
        message: 'PNG декодируется браузером',
      })
      .toBeGreaterThan(0);
    await expect(panelAlert(page), 'ошибок загрузки нет').toHaveCount(0);

    // «Сохранить» — явная кнопка: черновик уезжает в профиль на сервере.
    const saved = page.waitForResponse(
      (response) =>
        response.url().includes('/api/theme-profiles') && response.request().method() === 'PATCH',
      { timeout: 20_000 },
    );
    await saveButton(page).click();
    expect((await saved).status(), 'PATCH настроек профиля').toBe(200);

    const stored = (await listProfiles(token)).items.find((item) => item.id === profile.id);
    expect(stored?.settings.photo?.fileId, 'fileId сохранён в профиле').toBeGreaterThan(0);
    expect(stored?.settings.photo?.url, 'ссылка на файл сохранена в профиле').toContain(
      '/api/files/stream?fileKey=',
    );

    // ── 3 МБ: клиент обязан отказать до отправки и сказать об этом в панели ──
    const big = noisePng(PHOTO_TOO_BIG_BYTES);
    expect(big.length, 'фикстура ровно 3 МБ, больше лимита').toBeGreaterThan(PHOTO_MAX_BYTES);
    await photoInput(page).setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: big });

    await expect(panelAlert(page), 'ошибка о размере — в панели').toContainText(
      'Файл больше 2 МБ',
    );

    // Неудачная загрузка не портит профиль: там по-прежнему прежнее фото.
    const afterFail = (await listProfiles(token)).items.find((item) => item.id === profile.id);
    expect(afterFail?.settings.photo, 'профиль не изменился после отказа').toEqual(
      stored?.settings.photo,
    );
  });

  test('удаление активного профиля возвращает чистые темы и убирает строку из списка', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    await resetProfiles(token);
    await createProfile(token, 'e2e удаляемая', { accent: 'brown' });

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e удаляемая').click();
    await expect(page.locator('html')).toHaveClass(/accent-brown/);

    // Подтверждение — в самой панели (без вложенных окон).
    await page.getByRole('button', { name: 'Удалить профиль' }).click();
    await expect(page.getByText(/Удалить профиль «e2e удаляемая»\?/)).toBeVisible();
    await page.getByRole('button', { name: 'Удалить', exact: true }).click();

    // Активный профиль удалён → «чистые темы» (сервер на удаление отвечает `204`).
    await expect(page.getByText(CLEAN_STATE_TEXT, { exact: true })).toBeVisible();
    await expect(page.locator('html')).not.toHaveClass(/accent-brown/);
    expect(profileClasses(await htmlClasses(page)), 'классов профиля не осталось').toEqual([]);
    expect(await rootVar(page, '--surface-fill-alpha'), 'плотность вернулась к 100%').toBe('100%');
    expect(await cookieValue(page, ACTIVE_COOKIE), 'cookie активного профиля снята').toBeUndefined();

    await expect(profileRow(page, 'e2e удаляемая'), 'строки профиля больше нет').toHaveCount(0);
    await expect(profilesSection(page)).toContainText('0 из 3');
    expect((await listProfiles(token)).items, 'на сервере профилей нет').toHaveLength(0);

    // Перезагрузка не «воскрешает» профиль: id в cookie больше нет.
    await page.reload();
    await waitForHydration(page);
    expect(profileClasses(await htmlClasses(page)), 'после перезагрузки вид чистый').toEqual([]);
  });

  test('плотность из профиля делает панели полупрозрачными, а форму берёт из токенов', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;

    await resetProfiles(token);
    await createProfile(token, 'e2e плотность', { fillDensity: { light: 72, dark: 72 } });

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e плотность').click();
    // Панель настроек закрываем: она перекрывает панели контента.
    await page.keyboard.press('Escape');

    // Полупрозрачность — это класс на корне + числа в inline-стиле (SSR-плагин).
    await expect(page.locator('html')).toHaveClass(/surface-glass/);
    expect(await rootVar(page, '--surface-fill-alpha'), 'плотность из профиля').toBe('72%');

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

    // Форма поверхности — из токенов и от плотности не зависит.
    expect(look.radius, 'радиус панели из --radius-panel').toBe(
      `${await resolveLength(page, 'var(--radius-panel)')}px`,
    );
    expect(look.borderTopWidth, 'границу даёт border, а не ring').toBe('1px');
    // А заливка — полупрозрачная, с размытием (иначе плотность ни на что не влияет).
    expect(alphaOf(look.backgroundColor), 'плотность 72% — фон панели полупрозрачный').toBeCloseTo(
      0.72,
      2,
    );
    expect(look.backdropFilter, 'стекло появляется ниже 100%').toContain('blur');
  });
});
