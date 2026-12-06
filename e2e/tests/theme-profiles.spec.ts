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
// Подвал панели (`tasks/todo/theme_panel_save_overlap.md`):
//  15. UI: панель — flex-колонка, скроллится только тело настроек, а подвал с
//      «Сохранить» стоит **вне** скролла. После прокрутки тела до конца последний
//      контрол (чип шрифта) полностью виден над подвалом, прямоугольники подвала и
//      видимых контролов не пересекаются ни в одной позиции прокрутки (подвал при
//      этом не уезжает), а «Сохранить» после прокрутки отправляет `PATCH` и сбрасывает
//      несохранённые правки. Раньше подвал был `sticky bottom-0` внутри скролла с
//      отрицательными отступами и висел поверх настроек — последние контролы было
//      не увидеть и не нажать.
//
// Режимы фона в панели (`tasks/todo/remove_theme_bg_mode.md`):
//  16. UI: в группе «Фон» ровно три чипа — «Цвет», «Узор», «Фото»; чипа «Тема»
//      нет ни в каком состоянии панели (legacy-значение `theme` осталось только
//      внутри модели/API). У чистого профиля (`bg: 'theme'` с сервера) «Цвет»
//      показан активным (`aria-pressed`), а «Цвет фона» и «Насыщенность фона»
//      видны сразу; клик «Цвет» ставит слой тонирования (`page-bg-tint wash-plain`,
//      доля 0% — та же картинка), выбор цвета и насыщенности сразу меняет слой,
//      а «Сохранить» отправляет `PATCH` с `bg: 'color'` и выбранной парой цветов;
//  17. UI: старый профиль с `bg: 'theme'` открывается без ошибок (акцент на месте,
//      слоя нет, `p[role="alert"]` пуст), «Цвет» активен, контролы цвета видны
//      сразу; открытие панели само legacy-значение не мигрирует, а правка цвета
//      без клика по чипу сразу включает «Цвет» (`tintOnEdit`) и сохраняется как
//      `bg: 'color'` — так старые профили переезжают без поломки контракта API.
//
// Изоляция профилей (`tasks/todo/theme_profile_isolation.md`):
//  10. UI: A (`accent: teal`) → черновик в A → B (`accent: orange`) → A: классы на
//      `<html>` разные, черновик A не появляется в B (cookie `theme_draft` пуста),
//      а возврат к A показывает **сохранённый** A; на сервере настройки не тронуты;
//  11. UI: правка A без «Сохранить» → уход в B → возврат к A: сохранённые акцент,
//      шрифт и плотность A, брошенных правок нет (и на сервере их тоже нет);
//  12. UI: создание профиля при активном другом начинается с **чистых тем**
//      (`DEFAULT_TUNE`), а не с черновика активного (подпись в форме + сервер);
//  13. UI: «Выйти» → cookie `theme_profile`/`theme_draft` удалены, вход вторым
//      пользователем (`POST /users` с уникальным логином прогона) → на `<html>` нет
//      `accent-teal`, в SSR-разметке первой строки `<html>` тоже, в панели — только
//      его профили;
//  14. UI: возврат первым пользователем → профиль A на месте (список с сервера)
//      и снова применяется на `<html>`.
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
//     и `theme_draft` не протекают между кейсами;
//   * смену аккаунта делаем **через интерфейс** (меню профиля в рейле → «Выйти»):
//     сброс темы живёт в `useAuth.logout/login`, и обойти его запросом `POST /auth/logout`
//     значило бы проверять не то поведение, на котором ломался сценарий владельца;
//   * второго пользователя создаём и убираем через API (`POST /users` + `DELETE`),
//     логин — уникальный на прогон: иначе повторный запуск после падения получил бы
//     `409` на создании, а «мусорный» пользователь остался бы на стенде;
//   * «нет чужой темы в SSR» проверяем по **первому тегу `<html …>`**, а не по всему
//     ответу: в dev CSS может приехать инлайном, и подстрока `accent-teal` нашлась бы
//     в правилах стилей, даже когда класс не навешен.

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
/** Cookie несохранённых правок: правки принадлежат устройству так же, как и выбор. */
const DRAFT_COOKIE = 'theme_draft';

/** Пароль второго пользователя прогона (логин уникален, пароль можно держать постоянным). */
const SECOND_USER_PASSWORD = 'e2e-theme-pass-123';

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

/**
 * Токен произвольного пользователя: тот же `POST /auth/login`, что делает форма.
 *
 * Нужен, чтобы готовить данные второго аккаунта (его профили) **до** входа в браузере:
 * SSR увидит список сразу, без гонки `refresh()` в панели.
 */
async function tokenFor(login: string, password: string): Promise<string> {
  const res = await axios.post('/auth/login', { login, password }, API);
  expect(res.status, `вход «${login}» через API`).toBe(200);
  return res.data.access_token as string;
}

/** Уникальность логина на прогон: повтор после падения не должен ловить `409`. */
function uniqueLogin(prefix = 'e2e_theme'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Второй аккаунт на этом устройстве (`POST /users` — только через админский токен). */
async function createApiUser(login: string, password: string): Promise<{ id: number; login: string }> {
  const res = await axios.post('/users', { login, password, role: 'user' }, auth(token));
  expect(res.status, `POST /users («${login}»)`).toBe(201);
  return { id: res.data.id as number, login: res.data.login as string };
}

/** Убрать пользователя прогона (его профили уезжают каскадом по FK `ON DELETE CASCADE`). */
async function deleteApiUser(id: number): Promise<void> {
  const res = await axios.delete(`/users/${id}`, auth(token));
  // Nest на `DELETE` без тела отдаёт `200`, на явный `204` — тоже валидно.
  expect([200, 204], `DELETE /users/${id}`).toContain(res.status);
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

/**
 * Вход через форму с произвольными кредами: httpOnly cookie хранит сам контекст.
 *
 * Вход всегда приземляет на `/admin` (так делает `pages/login.vue`); оболочка
 * с рейлом и панелью живёт на `/` — туда идём отдельно (`openApp`).
 */
async function loginAs(page: Page, login: string, password: string) {
  await page.goto(`${BASE_URL}/login`);
  await page.getByPlaceholder('admin').waitFor({ state: 'visible', timeout: 10_000 });
  await waitForHydration(page);

  await page.getByPlaceholder('admin').fill(login);
  await page.getByPlaceholder('••••••••').fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();

  await page.waitForURL(/\/admin$/, { timeout: 15_000 });
}

/** Вход админом (кревы из окружения; логика — в `loginAs`). */
function loginInBrowser(page: Page) {
  return loginAs(page, ADMIN_LOGIN, ADMIN_PASSWORD);
}

/**
 * Выход **через интерфейс**: меню профиля внизу рейла → «Выйти».
 *
 * Именно этот путь сбрасывает вид (`useAuth.logout` → `resetThemeSession`), поэтому
 * проверять смену аккаунта нужно через него, а не запросом `POST /auth/logout`.
 * Рейл виден только на `lg+` — выставляем десктопный вьюпорт, как `shell-rail.spec.ts`.
 */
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

/**
 * Первый тег `<html …>` из SSR-ответа.
 *
 * Проверять вхождения по всему телу нельзя: в dev CSS может приехать инлайном, и
 * `accent-teal` нашёлся бы в правилах стилей даже тогда, когда класса на корне нет.
 */
function ssrHtmlTag(html: string): string {
  return html.match(/<html[^>]*>/i)?.[0] ?? '';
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

/**
 * Тело настроек в поповере — единственный скролл-контейнер панели.
 *
 * Геометрию перекрытия (`theme_panel_save_overlap`) меряем именно здесь: если
 * скролл «расползётся» на всю панель вместе с подвалом, этот локатор перестанет
 * находить тело, и кейс упадёт раньше, чем соврёт.
 */
function panelBody(page: Page) {
  return page.locator('[role="dialog"] .overflow-y-auto');
}

/**
 * Подвал панели с «Сохранить» — родитель кнопки.
 *
 * Он должен стоять **вне** скролла (`shrink-0` во flex-колонке), а не `sticky`
 * внутри него: иначе подвал висит поверх настроек и последние контролы не нажать.
 */
function panelFooter(page: Page) {
  return saveButton(page).locator('xpath=..');
}

/** Прокрутить тело настроек к доле `fraction` (0…1) и дождаться пересчёта кадра. */
async function scrollPanelBody(page: Page, fraction: number) {
  await panelBody(page).evaluate((element, share) => {
    const el = element as HTMLElement;
    el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * share);
  }, fraction);

  // Два кадра: без них `boundingBox` может прийти из положения до прокрутки.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

/**
 * Подписи видимых контролов, которые накрывает подвал.
 *
 * Считается **видимая** часть контрола (пересечение с областью прокрутки):
 * уехавший за край тела контрол обрезан `overflow`, и это не перекрытие. А вот
 * `sticky`-подвал внутри скролла накрывает именно видимую часть — ровно тот
 * дефект, из-за которого владелец не мог добраться до настроек.
 */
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
      // Контрол целиком вне области прокрутки — его не видно, перекрывать нечего.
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

/* ─────────── режимы фона (`tasks/todo/remove_theme_bg_mode.md`) ─────────── */

/** Группа чипов фона в панели (единственная с подписью «Фон»). */
function bgGroup(page: Page) {
  return page.locator('[role="dialog"] div[role="group"][aria-labelledby="theme-bg-label"]');
}

/**
 * Чипы режима фона: у них доступное имя — собственный текст.
 *
 * Кружки цвета лежат в соседней группе и названы через `aria-label`
 * («Цвет фона: …»), поэтому `:not([aria-label])` отделяет именно чипы режимов
 * от образцов цвета и кнопки «Загрузить» (у неё нет `aria-pressed`).
 */
function bgChips(page: Page) {
  return bgGroup(page).locator('button[aria-pressed]:not([aria-label])');
}

/** Конкретный чип режима фона («Цвет» / «Узор» / «Фото»). */
function bgChip(page: Page, name: string) {
  return bgGroup(page).getByRole('button', { name, exact: true });
}

/** Блок «Цвет фона · <тема>» с насыщенностью — виден у `theme`/`color`/`pattern`. */
function bgColorGroup(page: Page) {
  return page.locator('[role="dialog"] div[role="group"][aria-labelledby="theme-bg-color-label"]');
}

/** Ползунок насыщенности фона (доступное имя приходит из `aria-label` у `USlider`). */
function bgSaturationSlider(page: Page) {
  return page.getByRole('slider', { name: 'Насыщенность фона' });
}

/**
 * Слой-холст с тонированием (`ThemeBackdrop`: `page-bg-tint wash-*`).
 *
 * Это отдельный слой, а не класс на `<html>`: `.page-bg-tint` красит фон самого
 * элемента, а корень перекрыт непрозрачным `body`. У «холста темы»
 * (`bg: 'theme'`) элемента нет вовсе (`v-if="backdrop.tintClass"`), поэтому
 * `toHaveCount(0)` — осмысленная проверка «слоя нет», а не «не нашли селектор».
 */
function tintLayer(page: Page) {
  return page.locator('div[aria-hidden="true"] > .page-bg-tint');
}

/** Тёмная ли тема: подписи цветов фона у половин разные (`BG_COLORS_LIGHT`/`_DARK`). */
async function isDarkTheme(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.classList.contains('dark'));
}

/** Цвет фона и его подпись для текущей темы (id из `utils/theme-tune.ts`). */
function bgColorChoice(dark: boolean): { id: string; label: string } {
  return dark ? { id: 'pine', label: 'Хвоя' } : { id: 'mint', label: 'Мята' };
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

  /* ══════ 2.2 режимы фона: три чипа без «Темы» (`remove_theme_bg_mode.md`) ══════ */

  test('чипов фона три (без «Темы»): у чистого профиля «Цвет» активен, выбор цвета уходит в PATCH как bg: color', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);
    const page = connectedPage;

    await resetProfiles(token);
    // Пустые настройки → сервер отдаёт DEFAULT_TUNE с legacy `bg: 'theme'`:
    // ровно тот случай, который жалоба называла «неработающей кнопкой-дублем».
    const profile = await createProfile(token, 'e2e фон цвет', {});
    expect(profile.settings.bg, 'сервер по-прежнему отдаёт legacy theme').toBe('theme');

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, profile.name).click();

    // Чистый профиль: холст темы — слоя тонирования нет, классов наборов нет.
    await expect(tintLayer(page), 'у холста темы слоя тонирования нет').toHaveCount(0);
    expect(profileClasses(await htmlClasses(page)), 'профиль без настроек — чистые темы').toEqual([]);

    // ── режимов фона ровно три: «Цвет», «Узор», «Фото» ──
    await expect(bgChips(page), 'чипов фона три').toHaveCount(3);
    expect(
      (await bgChips(page).allTextContents()).map((text) => text.trim()),
      'подписи чипов фона',
    ).toEqual(['Цвет', 'Узор', 'Фото']);
    expect(
      (await bgGroup(page).locator('button').allTextContents()).map((text) => text.trim()),
      'в группе фона нет кнопки «Тема»',
    ).toEqual(['Цвет', 'Узор', 'Фото', 'Загрузить']);
    await expect(
      page.locator('[role="dialog"]').getByRole('button', { name: 'Тема', exact: true }),
      'чипа «Тема» в панели нет',
    ).toHaveCount(0);

    // ── legacy `theme` читается как «Цвет»: он активен, контролы цвета видны сразу ──
    await expect(bgChip(page, 'Цвет'), 'у чистого профиля «Цвет» активен').toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(bgChip(page, 'Узор')).toHaveAttribute('aria-pressed', 'false');
    await expect(bgChip(page, 'Фото')).toHaveAttribute('aria-pressed', 'false');
    await expect(bgColorGroup(page), '«Цвет фона» виден сразу').toBeVisible();
    await expect(
      bgColorGroup(page).locator('button[aria-label^="Цвет фона:"]'),
      'образцы цвета фона доступны',
    ).toHaveCount(6);
    await expect(bgSaturationSlider(page), '«Насыщенность фона» видна сразу').toBeVisible();

    const dark = await isDarkTheme(page);
    const color = bgColorChoice(dark);
    const side = dark ? 'dark' : 'light';

    // ── клик «Цвет»: появляется слой тонирования, вид не прыгает (plain + 0%) ──
    await bgChip(page, 'Цвет').click();
    const tint = tintLayer(page);
    await expect(tint, 'после «Цвета» на странице слой тонирования').toHaveCount(1, {
      timeout: 10_000,
    });
    await expect(tint).toHaveClass(/page-bg-tint/);
    await expect(tint, 'холст по умолчанию — пара plain').toHaveClass(/wash-plain/);
    await expect
      .poll(() => rootVar(page, '--page-bg-tint-mix'), {
        timeout: 10_000,
        message: 'насыщенность 0% — доля подмешивания в CSS',
      })
      .toBe('0%');
    await expect(bgChip(page, 'Цвет')).toHaveAttribute('aria-pressed', 'true');

    // ── выбор цвета и насыщенности: слой меняется сразу, без «Сохранить» ──
    await page.getByRole('button', { name: `Цвет фона: ${color.label}` }).click();
    await expect(tint, 'выбранная пара цветов — в классе слоя').toHaveClass(
      new RegExp(`wash-${color.id}`),
    );

    const saturation = bgSaturationSlider(page);
    await saturation.focus();
    await page.keyboard.press('End');
    await expect(saturation, 'ползунок насыщенности — на максимуме').toHaveAttribute(
      'aria-valuenow',
      '100',
    );
    await expect
      .poll(() => rootVar(page, '--page-bg-tint-mix'), {
        timeout: 10_000,
        message: 'насыщенность ушла в переменную холста',
      })
      .toBe('100%');

    // ── «Сохранить»: на сервер уходит `bg: 'color'` с выбранным цветом ──
    await expect(saveButton(page), 'при правках сохранение доступно').toBeEnabled();
    const patch = page.waitForRequest(
      (request) =>
        request.url().includes(`/api/theme-profiles/${profile.id}`) && request.method() === 'PATCH',
      { timeout: 20_000 },
    );
    await saveButton(page).click();
    const payload = (await patch).postDataJSON() as { settings?: Record<string, any> };

    expect(payload.settings?.bg, 'PATCH уносит bg: color').toBe('color');
    expect(payload.settings?.bgColor?.[side], 'выбранный цвет — в PATCH').toBe(color.id);
    expect(payload.settings?.bgSaturation, 'насыщенность — в PATCH').toBe(100);

    // После сохранения ни слой, ни активный чип не меняются, а правок больше нет.
    await expect(saveButton(page), 'после сохранения правок нет').toBeDisabled();
    await expect(tint).toHaveCount(1);
    await expect(bgChip(page, 'Цвет')).toHaveAttribute('aria-pressed', 'true');

    const stored = (await listProfiles(token)).items.find((item) => item.id === profile.id);
    expect(stored?.settings.bg, 'на сервере — bg: color').toBe('color');
    expect(stored?.settings.bgColor?.[side], 'цвет сохранён на сервере').toBe(color.id);
    expect(stored?.settings.bgSaturation, 'насыщенность сохранена').toBe(100);
  });

  test('legacy-профиль с bg: "theme" открывается без ошибок: «Цвет» активен, правка цвета сохраняется как color', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);
    const page = connectedPage;

    await resetProfiles(token);
    // Legacy-значение сервер принимает (контракт API не менялся) — так выглядят
    // профили, сохранённые до задачи.
    const legacy = await createProfile(token, 'e2e legacy тема', { bg: 'theme', accent: 'teal' });
    expect(legacy.settings.bg, 'сервер принимает legacy theme').toBe('theme');

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, legacy.name).click();

    // Профиль применяется, ошибок нет: акцент на месте, слоя тонирования нет.
    await expect(page.locator('html'), 'акцент legacy-профиля').toHaveClass(/accent-teal/);
    await expect(panelAlert(page), 'ошибок в панели нет').toHaveCount(0);
    await expect(tintLayer(page), 'холст темы — без слоя тонирования').toHaveCount(0);

    // «Темы» в панели нет, «Цвет» показан активным, контролы цвета — сразу.
    await expect(
      page.locator('[role="dialog"]').getByRole('button', { name: 'Тема', exact: true }),
      'чипа «Тема» в панели нет',
    ).toHaveCount(0);
    await expect(bgChip(page, 'Цвет'), 'legacy theme подсвечивает «Цвет»').toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(bgChip(page, 'Узор')).toHaveAttribute('aria-pressed', 'false');
    await expect(bgChip(page, 'Фото')).toHaveAttribute('aria-pressed', 'false');
    await expect(bgColorGroup(page), '«Цвет фона» виден сразу').toBeVisible();
    await expect(bgSaturationSlider(page), '«Насыщенность фона» видна сразу').toBeVisible();

    // Открытие панели само по себе ничего не мигрирует: на сервере по-прежнему theme,
    // черновика правок нет.
    expect(
      (await listProfiles(token)).items.find((item) => item.id === legacy.id)?.settings.bg,
      'открытие панели не меняет legacy-значение',
    ).toBe('theme');
    expect(await cookieValue(page, DRAFT_COOKIE), 'без правок черновика нет').toBeUndefined();

    // ── правка цвета у legacy-холста сразу включает «Цвет» (`tintOnEdit`) ──
    const dark = await isDarkTheme(page);
    const color = bgColorChoice(dark);
    const side = dark ? 'dark' : 'light';
    await page.getByRole('button', { name: `Цвет фона: ${color.label}` }).click();

    const tint = tintLayer(page);
    await expect(tint, 'правка цвета включила слой тонирования').toHaveCount(1, {
      timeout: 10_000,
    });
    await expect(tint, 'выбранная пара цветов — в классе слоя').toHaveClass(
      new RegExp(`wash-${color.id}`),
    );
    await expect(bgChip(page, 'Цвет'), '«Цвет» остался активным').toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // ── «Сохранить»: legacy `theme` превращается в `color`, остальное не трогаем ──
    const patch = page.waitForRequest(
      (request) =>
        request.url().includes(`/api/theme-profiles/${legacy.id}`) && request.method() === 'PATCH',
      { timeout: 20_000 },
    );
    await saveButton(page).click();
    const payload = (await patch).postDataJSON() as { settings?: Record<string, any> };
    expect(payload.settings?.bg, 'после правки на сервер уходит color, а не legacy theme').toBe(
      'color',
    );
    expect(payload.settings?.bgColor?.[side], 'выбранный цвет — в PATCH').toBe(color.id);

    const stored = (await listProfiles(token)).items.find((item) => item.id === legacy.id);
    expect(stored?.settings.bg, 'legacy theme мигрировал в color по «Сохранить»').toBe('color');
    expect(stored?.settings.accent, 'остальные настройки профиля целы').toBe('teal');
  });

  /* ══════ 2.1 подвал панели вне скролла (`theme_panel_save_overlap.md`) ══════ */

  test('подвал с «Сохранить» не перекрывает настройки: шрифт виден над ним после прокрутки, PATCH уходит', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);
    const page = connectedPage;

    await resetProfiles(token);
    // Профиль с узором: контролов в панели больше, тело настроек гарантированно
    // прокручивается, и низ (шрифт) уезжает под подвал — тот самый случай из жалобы.
    // Шрифт профиля — Rubik (дефолт), чтобы клик по последнему чипу давал именно правку.
    const profile = await createProfile(token, 'e2e подвал панели', {
      accent: 'teal',
      bg: 'pattern',
      pattern: 'dots',
      font: 'rubik',
    });

    // Окно пониже: 70vh панели должно оказаться меньше тела настроек, иначе
    // проверять нечего (панель помещается целиком и скролла нет).
    await page.setViewportSize({ width: 1280, height: 720 });
    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e подвал панели').click();
    await expect(page.locator('html'), 'активный профиль применён').toHaveClass(/accent-teal/);

    const body = panelBody(page);
    const footer = panelFooter(page);

    // «Manrope» — последний чип списка `FONTS`, то есть последний контрол панели.
    // Проверяем это, иначе геометрия ниже мерила бы не то место.
    expect(
      ((await body.locator('button').last().textContent()) ?? '').trim(),
      'последний контрол тела настроек — чип шрифта',
    ).toBe('Manrope');
    const lastControl = body
      .locator('section[aria-labelledby="theme-font-label"]')
      .getByRole('button', { name: 'Manrope', exact: true });

    // ── прокрутка тела до конца: скролл есть и он настоящий ──
    await scrollPanelBody(page, 1);
    const scroll = await body.evaluate((element) => {
      const el = element as HTMLElement;
      return { top: el.scrollTop, max: el.scrollHeight - el.clientHeight };
    });
    expect(scroll.max, 'тело настроек прокручивается (иначе кейс пустой)').toBeGreaterThan(40);
    expect(Math.abs(scroll.top - scroll.max), 'прокрутили до самого конца').toBeLessThanOrEqual(1);

    // ── подвал снаружи скролла: его верх не выше низа прокручиваемой области ──
    const bodyBox = await body.boundingBox();
    const footerBox = await footer.boundingBox();
    expect(bodyBox, 'тело настроек измеряется').toBeTruthy();
    expect(footerBox, 'подвал измеряется').toBeTruthy();
    expect(
      footerBox!.y,
      'подвал стоит ниже прокручиваемого тела, а не поверх него',
    ).toBeGreaterThanOrEqual(bodyBox!.y + bodyBox!.height - 1);

    // ── последний контрол полностью виден над подвалом (и не обрезан сверху) ──
    await expect(lastControl, 'последний контрол видим').toBeVisible();
    const lastBox = await lastControl.boundingBox();
    expect(lastBox, 'последний контрол измеряется').toBeTruthy();
    expect(lastBox!.y + lastBox!.height, 'низ шрифта выше подвала').toBeLessThanOrEqual(
      footerBox!.y + 0.5,
    );
    expect(lastBox!.y, 'шрифт не уехал за верхнюю границу скролла').toBeGreaterThanOrEqual(
      bodyBox!.y - 0.5,
    );

    // ── ни один видимый контрол не пересекается с подвалом — в любой позиции прокрутки,
    //    а сам подвал при прокрутке не уезжает и не меняет высоту ──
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

    // ── последний контрол можно нажать после прокрутки (это и есть критерий) ──
    await scrollPanelBody(page, 1);
    await expect(saveButton(page), 'кнопка «Сохранить» видна').toBeVisible();
    await lastControl.click();
    await expect(page.locator('html'), 'правка последнего контрола применилась').toHaveClass(
      /font-manrope/,
    );

    // Подвал вырос (подсказка о правках и «Отменить правки») — тело стало ниже. И в
    // этом состоянии низ настроек обязан остаться видимым над подвалом, а не под ним.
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

    // ── «Сохранить» после прокрутки: PATCH уходит, состояние dirty сбрасывается ──
    const patch = page.waitForRequest(
      (request) =>
        request.url().includes(`/api/theme-profiles/${profile.id}`) && request.method() === 'PATCH',
      { timeout: 15_000 },
    );
    await saveButton(page).click();
    const sent = await patch;
    const payload = sent.postDataJSON() as { settings?: Record<string, unknown> };
    expect(payload.settings?.font, 'PATCH уносит правку шрифта').toBe('manrope');

    await expect(saveButton(page), 'после сохранения правок нет — кнопка недоступна').toBeDisabled();
    await expect(
      page.getByText(/Есть несохранённые правки/),
      'подсказка о несохранённых правках исчезла',
    ).toHaveCount(0);
    expect(await cookieValue(page, DRAFT_COOKIE), 'черновик сброшен').toBeUndefined();

    const savedFooter = await footer.boundingBox();
    expect(savedFooter, 'подвал после сохранения измеряется').toBeTruthy();
    expect(savedFooter!.height, 'подвал вернулся к высоте без правок').toBeCloseTo(
      footerBox!.height,
      0,
    );

    // И сервер это подтверждает: шрифт сохранён, остальные настройки профиля целы.
    const stored = (await listProfiles(token)).items.find((item) => item.id === profile.id);
    expect(stored?.settings.font, 'шрифт сохранён на сервере').toBe('manrope');
    expect(stored?.settings.accent, 'акцент профиля не тронут').toBe('teal');
    expect(stored?.settings.bg, 'режим фона профиля не тронут').toBe('pattern');
  });

  /* ══════════════ 3. изоляция профилей (AC `theme_profile_isolation`) ══════════════ */

  test('переключение A → B → A: у каждого профиля свои классы, черновик A не переезжает в B', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);
    const page = connectedPage;

    await resetProfiles(token);
    const profileA = await createProfile(token, 'e2e профиль A', { accent: 'teal' });
    const profileB = await createProfile(token, 'e2e профиль B', { accent: 'orange' });

    await openApp(page);
    await openThemePanel(page);

    // ── A: бирюза ──
    await profileRow(page, 'e2e профиль A').click();
    await expect(page.locator('html'), 'акцент профиля A').toHaveClass(/accent-teal/);
    const tealPrimary = await resolveColor(page, 'var(--ui-primary)');

    // Черновик в A: меняем акцент и не сохраняем — правка применяется сразу и живёт в cookie.
    await accentButton(page, 'Зелёный').click();
    await expect(page.locator('html'), 'правка A применена сразу').toHaveClass(/accent-green/);
    expect(await cookieValue(page, DRAFT_COOKIE), 'несохранённая правка A — в черновике').toBeTruthy();

    // ── B: оранжевый — свой вид и ни одного класса A ──
    await profileRow(page, 'e2e профиль B').click();
    await expect(page.locator('html'), 'акцент профиля B').toHaveClass(/accent-orange/);
    await expect(page.locator('html'), 'акцента A на B нет').not.toHaveClass(/accent-teal/);
    await expect(page.locator('html'), 'черновик A в B не переехал').not.toHaveClass(
      /accent-green/,
    );
    expect(await cookieValue(page, ACTIVE_COOKIE), 'активен профиль B').toBe(String(profileB.id));
    expect(
      await cookieValue(page, DRAFT_COOKIE),
      'при переключении черновик очищен',
    ).toBeUndefined();
    const orangePrimary = await resolveColor(page, 'var(--ui-primary)');
    expect(orangePrimary, 'акценты A и B — разные цвета').not.toBe(tealPrimary);

    // ── назад в A: сохранённый A, а не брошенный черновик ──
    await profileRow(page, 'e2e профиль A').click();
    await expect(page.locator('html'), 'снова сохранённый акцент A').toHaveClass(/accent-teal/);
    await expect(page.locator('html'), 'брошенная правка не вернулась').not.toHaveClass(
      /accent-green/,
    );
    expect(await resolveColor(page, 'var(--ui-primary)'), 'акцент A восстановлен').toBe(
      tealPrimary,
    );
    expect(await cookieValue(page, ACTIVE_COOKIE), 'активен профиль A').toBe(String(profileA.id));

    // Сервер не тронут: черновик не уехал ни в A, ни в B.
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
      accent: 'teal',
      font: 'manrope',
      fillDensity: { light: 72, dark: 72 },
    });
    await createProfile(token, 'e2e второй B', { accent: 'orange' });

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e сохранённый A').click();
    await expect(page.locator('html'), 'сохранённый акцент A').toHaveClass(/accent-teal/);
    await expect(page.locator('html'), 'сохранённый шрифт A').toHaveClass(/font-manrope/);
    expect(await rootVar(page, '--surface-fill-alpha'), 'плотность из профиля A').toBe('72%');

    // ── правки A: другой акцент и другой шрифт, без «Сохранить» ──
    await accentButton(page, 'Коричневый').click();
    await page.getByRole('button', { name: 'Nunito', exact: true }).click();
    await expect(page.locator('html'), 'правка акцента в черновике').toHaveClass(/accent-brown/);
    await expect(page.locator('html'), 'правка шрифта в черновике').toHaveClass(/font-nunito/);
    // «Сохранить» доступна (правки есть), но мы её сознательно не нажимаем: в этом суть кейса.
    await expect(saveButton(page), 'при правках сохранение доступно').toBeEnabled();

    // ── уходим в B и возвращаемся в A ──
    await profileRow(page, 'e2e второй B').click();
    await expect(page.locator('html'), 'вид B').toHaveClass(/accent-orange/);
    await profileRow(page, 'e2e сохранённый A').click();

    await expect(page.locator('html'), 'вернулся сохранённый акцент A').toHaveClass(/accent-teal/);
    await expect(page.locator('html'), 'вернулся сохранённый шрифт A').toHaveClass(
      /font-manrope/,
    );
    await expect(page.locator('html'), 'правка акцента не сохранилась').not.toHaveClass(
      /accent-brown/,
    );
    await expect(page.locator('html'), 'правка шрифта не сохранилась').not.toHaveClass(
      /font-nunito/,
    );
    expect(await rootVar(page, '--surface-fill-alpha'), 'плотность A прежняя').toBe('72%');
    expect(await cookieValue(page, DRAFT_COOKIE), 'черновик не остался').toBeUndefined();

    // И на сервере у A — прежние значения (правки не уехали молча).
    const stored = (await listProfiles(token)).items.find((item) => item.id === profileA.id);
    expect(stored?.settings.accent, 'A на сервере — бирюза').toBe('teal');
    expect(stored?.settings.font, 'шрифт A на сервере — Manrope').toBe('manrope');
  });

  test('новый профиль при активном другом начинается с чистых тем, а не с черновика', async ({
    connectedPage,
  }) => {
    test.setTimeout(150_000);
    const page = connectedPage;

    await resetProfiles(token);
    const profileA = await createProfile(token, 'e2e база A', {
      accent: 'teal',
      font: 'manrope',
      fillDensity: { light: 72, dark: 72 },
    });

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e база A').click();
    await expect(page.locator('html')).toHaveClass(/accent-teal/);

    // Именно эти правки раньше уезжали в новый профиль («настройки A переехали в B»).
    await accentButton(page, 'Коричневый').click();
    await page.getByRole('button', { name: 'Nunito', exact: true }).click();
    await expect(page.locator('html')).toHaveClass(/accent-brown/);
    expect(await cookieValue(page, DRAFT_COOKIE), 'правки A — в черновике').toBeTruthy();

    // Форма честно предупреждает, с какой базы начнётся новый профиль.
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

    // Сразу после создания на `<html>` — чистые темы: правки A не переехали.
    await expect(page.locator('html'), 'акцента A у нового профиля нет').not.toHaveClass(
      /accent-brown/,
    );
    await expect(page.locator('html'), 'шрифта A у нового профиля нет').not.toHaveClass(
      /font-nunito/,
    );
    expect(profileClasses(await htmlClasses(page)), 'новый профиль нарисован чистыми темами').toEqual(
      [],
    );
    expect(await rootVar(page, '--surface-fill-alpha'), 'плотность у него дефолтная').toBe('100%');

    // На сервере: новый профиль — ровно чистые темы, а A не тронут черновиком.
    const items = (await listProfiles(token)).items;
    const created = items.find((item) => item.name === 'e2e база B');
    expect(created, 'профиль создан').toBeTruthy();
    expect(created!.settings.accent, 'акцент нового профиля — бренд').toBe('indigo');
    expect(created!.settings.font, 'шрифт — продукт').toBe('rubik');
    expect(created!.settings.fillDensity, 'плотность — 100%').toEqual({ light: 100, dark: 100 });
    const storedA = items.find((item) => item.id === profileA.id);
    expect(storedA?.settings.accent, 'черновик A не уехал на сервер').toBe('teal');
    expect(storedA?.settings.font, 'шрифт A не тронут').toBe('manrope');
    expect(await cookieValue(page, ACTIVE_COOKIE), 'активным стал новый профиль').toBe(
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
      accent: 'teal',
      fillDensity: { light: 72, dark: 72 },
    });

    // Логин уникален на прогон: повторный запуск после падения не получит `409`.
    const secondLogin = uniqueLogin();
    let secondId: number | null = null;

    try {
      // Второй аккаунт и его тема готовятся заранее через API: SSR увидит его список сразу
      // (иначе панель открылась бы пустой и тест ловил бы гонку `refresh()`).
      secondId = (await createApiUser(secondLogin, SECOND_USER_PASSWORD)).id;
      const secondToken = await tokenFor(secondLogin, SECOND_USER_PASSWORD);
      const secondProfile = await createProfile(secondToken, 'e2e аккаунт2 тема', {
        accent: 'green',
      });

      // ── первый аккаунт: своя тема + несохранённая правка ──
      await openApp(page);
      await openThemePanel(page);
      await profileRow(page, 'e2e аккаунт1 тема').click();
      await expect(page.locator('html'), 'первый аккаунт со своей темой').toHaveClass(
        /accent-teal/,
      );
      await accentButton(page, 'Коричневый').click();
      await expect(page.locator('html'), 'черновик первого аккаунта').toHaveClass(/accent-brown/);
      expect(
        await cookieValue(page, DRAFT_COOKIE),
        'у первого аккаунта есть черновик',
      ).toBeTruthy();
      await page.keyboard.press('Escape');

      // ── выход через интерфейс (меню профиля в рейле) ──
      await logoutViaRail(page);
      // AC: cookie темы именно удалены, а не «просто не применяются».
      expect(
        await cookieValue(page, ACTIVE_COOKIE),
        'после выхода cookie активного профиля удалена',
      ).toBeUndefined();
      expect(
        await cookieValue(page, DRAFT_COOKIE),
        'после выхода cookie черновика удалена',
      ).toBeUndefined();

      // ── вход вторым пользователем ──
      await loginAs(page, secondLogin, SECOND_USER_PASSWORD);
      await page.goto(`${BASE_URL}/`);
      await waitForHydration(page);

      // На `<html>` — его чистые темы: ни акцента первого, ни его черновика.
      await expect(page.locator('html'), 'акцента первого аккаунта нет').not.toHaveClass(
        /accent-teal/,
      );
      await expect(page.locator('html'), 'черновика первого аккаунта нет').not.toHaveClass(
        /accent-brown/,
      );
      expect(profileClasses(await htmlClasses(page)), 'на <html> чистые темы').toEqual([]);
      expect(await cookieValue(page, ACTIVE_COOKIE), 'cookie не от первого аккаунта').not.toBe(
        String(firstProfile.id),
      );
      expect(await cookieValue(page, ACTIVE_COOKIE), 'чужого выбора в cookie нет').toBeUndefined();
      expect(await cookieValue(page, DRAFT_COOKIE), 'чужого черновика в cookie нет').toBeUndefined();

      // SSR тоже не отдаёт классы первого: cookie общая для браузера, выбор валидирует сервер.
      const ssr = await page.request.get(`${BASE_URL}/`);
      expect(ssr.status(), 'SSR-ответ /').toBe(200);
      expect(
        ssrHtmlTag(await ssr.text()),
        'в SSR-разметке нет акцента первого аккаунта',
      ).not.toContain('accent-teal');

      // ── в панели — только его профили ──
      await openThemePanel(page);
      await expect(profileRow(page, 'e2e аккаунт2 тема'), 'профиль второго аккаунта').toBeVisible();
      await expect(
        profileRow(page, 'e2e аккаунт1 тема'),
        'профиля первого аккаунта не видно',
      ).toHaveCount(0);
      await expect(profilesSection(page), 'счётчик — только его профили').toContainText('1 из 3');

      // Его профиль работает: список и настройки пришли с сервера целыми.
      await profileRow(page, 'e2e аккаунт2 тема').click();
      await expect(page.locator('html'), 'вид второго аккаунта').toHaveClass(/accent-green/);
      expect(await cookieValue(page, ACTIVE_COOKIE), 'активен его профиль').toBe(
        String(secondProfile.id),
      );
    } finally {
      // Пользователь прогона убирается в любом случае: иначе он останется на стенде.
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
      accent: 'teal',
      fillDensity: { light: 72, dark: 72 },
    });

    await openApp(page);
    await openThemePanel(page);
    await profileRow(page, 'e2e возврат A').click();
    await expect(page.locator('html')).toHaveClass(/accent-teal/);
    expect(await cookieValue(page, ACTIVE_COOKIE)).toBe(String(profile.id));
    await page.keyboard.press('Escape');

    // Выход: выбор на устройстве снимается (cookie удалена).
    await logoutViaRail(page);
    expect(await cookieValue(page, ACTIVE_COOKIE), 'после выхода cookie снята').toBeUndefined();

    // Возврат тем же пользователем. Сессия могла истечь раньше, чем cookie темы, поэтому
    // устройство всё ещё помнит выбранный профиль — возвращаем cookie (сценарий AC:
    // «cookie/id валиден в его списке»), а вход делаем обычной формой.
    await page.context().addCookies([
      { name: ACTIVE_COOKIE, value: String(profile.id), url: BASE_URL },
    ]);
    await loginAs(page, ADMIN_LOGIN, ADMIN_PASSWORD);
    await page.goto(`${BASE_URL}/`);
    await waitForHydration(page);

    // Вид восстановился сам, без клика по профилю, и он же в SSR-разметке.
    await expect(page.locator('html'), 'профиль применяется сразу после входа').toHaveClass(
      /accent-teal/,
    );
    expect(await rootVar(page, '--surface-fill-alpha'), 'настройки профиля целы').toBe('72%');
    const ssr = await page.request.get(`${BASE_URL}/`);
    expect(ssrHtmlTag(await ssr.text()), 'класс профиля в SSR-разметке').toContain('accent-teal');

    // И профиль на месте в списке — выбранным.
    await openThemePanel(page);
    await expect(profileRow(page, 'e2e возврат A'), 'профиль первого аккаунта на месте').toBeVisible();
    await expect(
      profileRow(page, 'e2e возврат A'),
      'профиль отмечен активным',
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(profilesSection(page)).toContainText('1 из 3');
  });
});
