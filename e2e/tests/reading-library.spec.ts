import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';
import {
  buildBrokenEpub,
  buildEpubBook,
  buildFb2Book,
  buildPlainTextBook,
  CHAPTER_ONE_TEXT,
  CHAPTER_ONE_TITLE,
  CHAPTER_TWO_TEXT,
  CHAPTER_TWO_TITLE,
  FB2_SECTION_ONE_TEXT,
  FB2_SECTION_ONE_TITLE,
} from './helpers/book-fixtures';

// Библиотека книг и читалка (`tasks/todo/reader_library_and_reading.md`).
//
// Два стиля в одном файле:
//   * API (axios) — загрузка/разбор/главы/прогресс/удаление и негативные коды;
//   * UI (браузер) — библиотека `/reading` и читалка `/reading/:id`.
//
// UI-часть включается только при `E2E_USE_BROWSER=true` (`e2e/.env`): при `false`
// браузер не поднимается, и фикстура `connectedPage` сознательно бросает
// исключение (см. `e2e/fixtures.ts`). Поэтому группа пропускается целиком через
// `describe.skip` — `test.skip` внутри теста не годится: фикстуры разрешаются
// ещё до проверки условия.
//
// Данные: каждая спека загружает СВОИ книги с уникальным названием (RUN_ID) и
// удаляет только их по id. Книги, которые уже лежат в dev-БД, не трогаем и не
// используем — тест не зависит от состояния библиотеки пользователя.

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

/** Уникальный хвост прогона: названия книг не конфликтуют с прошлыми запусками. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;
const uniqueTitle = (kind: string) => `E2E Reading ${kind} ${RUN_ID}`;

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

async function getAdminToken(): Promise<string> {
  const res = await axios.post('/auth/login', { login: ADMIN_LOGIN, password: ADMIN_PASSWORD }, API);
  expect(res.status).toBe(200);
  return res.data.access_token as string;
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

/**
 * Загрузка книги multipart-полем `file`.
 *
 * FormData/Blob — нативные (Node 18+); axios 1.x сам ставит `multipart/form-data`
 * с boundary, поэтому заголовок руками не выставляем — иначе boundary потеряется
 * и multer не разберёт тело.
 */
async function uploadBook(token: string, fileName: string, data: Buffer) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(data)]), fileName);

  return axios.post('/books', form, {
    ...API,
    headers: authHeaders(token),
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
  });
}

/** Убирает книгу (идемпотентно): из `finally`, чтобы прогон не копил мусор в БД. */
async function deleteBook(token: string, id: number | undefined) {
  if (!id) return;
  await axios.delete(`/books/${id}`, { ...API, headers: authHeaders(token) });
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
 * Карточка книги в библиотеке, найденная по уникальному названию.
 *
 * Классы Nuxt UI меняются при редизайне, а вот роль полосы прогресса
 * (`role="progressbar"` от reka-ui) — часть разметки для доступности. Берём
 * ближайший контейнер вокруг заголовка, внутри которого есть полоса прогресса:
 * в него попадают название, формат, число глав, процент и кнопка «Читать».
 */
function bookCard(page: Page, title: string) {
  return page
    .getByRole('heading', { name: title, exact: true })
    .locator('xpath=ancestor::div[.//*[@role="progressbar"]][1]');
}

test.describe('Книги: загрузка, чтение, прогресс (API)', () => {
  // ── Основной сценарий целиком ─────────────────────────────────────
  // Логин → загрузка EPUB → библиотека → глава → прогресс (две записи) →
  // удаление → 404. Один тест: шаги проверяют одно состояние книги и идут
  // только в такой последовательности (удалили — дальше книга недоступна).
  test('загружает EPUB, отдаёт главы, хранит прогресс и удаляет книгу', async () => {
    const token = await getAdminToken();
    const title = uniqueTitle('EPUB');
    let bookId: number | undefined;

    try {
      // ── Загрузка: две главы из spine, заголовок и автор из OPF ──
      const created = await uploadBook(token, 'e2e-reading.epub', buildEpubBook({ title }));
      expect(created.status).toBe(201);

      bookId = created.data.id;
      expect(typeof bookId).toBe('number');
      expect(created.data).toMatchObject({
        title,
        author: 'E2E Author',
        format: 'epub',
        chapters: 2,
        percent: 0,
      });

      // ── Библиотека: книга видна в списке и открывается в деталях ──
      const list = await axios.get('/books', { ...API, headers: authHeaders(token) });
      expect(list.status).toBe(200);

      const inList = (list.data.items as Array<{ id: number; title: string; chapters: number }>).find(
        (item) => item.id === bookId,
      );
      expect(inList, { message: 'загруженная книга должна быть в библиотеке' }).toBeTruthy();
      expect(inList).toMatchObject({ title, chapters: 2 });

      const detail = await axios.get(`/books/${bookId}`, { ...API, headers: authHeaders(token) });
      expect(detail.status).toBe(200);
      expect(detail.data.title).toBe(title);
      expect(detail.data.format).toBe('epub');
      // Оглавление: только номера и заголовки, без тела глав.
      expect(detail.data.chapters).toEqual([
        { index: 0, title: CHAPTER_ONE_TITLE },
        { index: 1, title: CHAPTER_TWO_TITLE },
      ]);
      expect(detail.data.progress).toMatchObject({ chapterIndex: 0, charOffset: 0, percent: 0 });

      // ── Глава: тело отдаётся только здесь, `total` — число глав ──
      const chapter = await axios.get(`/books/${bookId}/chapters/1`, {
        ...API,
        headers: authHeaders(token),
      });
      expect(chapter.status).toBe(200);
      expect(chapter.data.index).toBe(1);
      expect(chapter.data.title).toBe(CHAPTER_TWO_TITLE);
      expect(chapter.data.html).toContain(CHAPTER_TWO_TEXT);
      expect(chapter.data.html).toContain(`<h1>${CHAPTER_TWO_TITLE}</h1>`);
      expect(chapter.data.total).toBe(2);
      expect(chapter.data.length).toBeGreaterThan(0);

      // Несуществующая глава — 404 с кодом, а не 500 и не пустая страница.
      const missingChapter = await axios.get(`/books/${bookId}/chapters/99`, {
        ...API,
        headers: authHeaders(token),
      });
      expect(missingChapter.status).toBe(404);
      expect(missingChapter.data.code).toBe('chapter_not_found');

      // ── Прогресс: первая позиция сохраняется и читается обратно ──
      const saved = await axios.patch(
        `/books/${bookId}/progress`,
        { chapterIndex: 1, charOffset: 42, percent: 75 },
        { ...API, headers: authHeaders(token) },
      );
      expect(saved.status).toBe(200);
      expect(saved.data).toMatchObject({ chapterIndex: 1, charOffset: 42, percent: 75 });

      const progress = await axios.get(`/books/${bookId}/progress`, {
        ...API,
        headers: authHeaders(token),
      });
      expect(progress.status).toBe(200);
      expect(progress.data).toMatchObject({ chapterIndex: 1, charOffset: 42, percent: 75 });

      // ── Вторая позиция перезаписывает ту же запись (одна на книгу) ──
      const moved = await axios.patch(
        `/books/${bookId}/progress`,
        { chapterIndex: 0, charOffset: 7, percent: 10 },
        { ...API, headers: authHeaders(token) },
      );
      expect(moved.status).toBe(200);

      const progressAfterMove = await axios.get(`/books/${bookId}/progress`, {
        ...API,
        headers: authHeaders(token),
      });
      expect(progressAfterMove.data).toMatchObject({ chapterIndex: 0, charOffset: 7, percent: 10 });

      // Библиотека отдаёт тот же процент — из него UI рисует «Продолжить».
      const listAfterProgress = await axios.get('/books', { ...API, headers: authHeaders(token) });
      const itemAfterProgress = (
        listAfterProgress.data.items as Array<{ id: number; percent: number }>
      ).find((item) => item.id === bookId);
      expect(itemAfterProgress?.percent).toBe(10);

      // ── Удаление: мягкое, книга исчезает из API ──
      const removed = await axios.delete(`/books/${bookId}`, { ...API, headers: authHeaders(token) });
      expect(removed.status).toBe(200);
      expect(removed.data).toEqual({ ok: true });

      const afterDelete = await axios.get(`/books/${bookId}`, { ...API, headers: authHeaders(token) });
      expect(afterDelete.status).toBe(404);
      expect(afterDelete.data.code).toBe('book_not_found');

      const chapterAfterDelete = await axios.get(`/books/${bookId}/chapters/0`, {
        ...API,
        headers: authHeaders(token),
      });
      expect(chapterAfterDelete.status).toBe(404);

      const listAfterDelete = await axios.get('/books', { ...API, headers: authHeaders(token) });
      const idsAfterDelete = (listAfterDelete.data.items as Array<{ id: number }>).map((item) => item.id);
      expect(idsAfterDelete).not.toContain(bookId);

      // Повторное удаление — тоже 404 (а не тихий успех).
      const secondDelete = await axios.delete(`/books/${bookId}`, {
        ...API,
        headers: authHeaders(token),
      });
      expect(secondDelete.status).toBe(404);

      // Книга уже удалена — в finally убирать нечего.
      bookId = undefined;
    } finally {
      await deleteBook(token, bookId);
    }
  });

  // ── FB2: секции → главы, метаданные из description ────────────────
  test('загружает FB2 и разбирает секции в главы', async () => {
    const token = await getAdminToken();
    const title = uniqueTitle('FB2');
    let bookId: number | undefined;

    try {
      const created = await uploadBook(token, 'e2e-reading.fb2', buildFb2Book({ title }));
      expect(created.status).toBe(201);

      bookId = created.data.id;
      expect(created.data).toMatchObject({ title, author: 'E2E Author', format: 'fb2', chapters: 2 });

      const chapter = await axios.get(`/books/${bookId}/chapters/0`, {
        ...API,
        headers: authHeaders(token),
      });
      expect(chapter.status).toBe(200);
      expect(chapter.data.title).toBe(FB2_SECTION_ONE_TITLE);
      expect(chapter.data.html).toContain(FB2_SECTION_ONE_TEXT);
      expect(chapter.data.total).toBe(2);
    } finally {
      await deleteBook(token, bookId);
    }
  });

  // ── Негативные коды: формат и битый архив ─────────────────────────
  test('отклоняет неподдерживаемый формат (.txt) с кодом ошибки', async () => {
    const token = await getAdminToken();

    const res = await uploadBook(token, 'e2e-reading.txt', buildPlainTextBook());
    expect(res.status).toBe(400);
    expect(res.data.code).toBe('unsupported_format');
    expect(typeof res.data.message).toBe('string');
    expect(res.data.message.length).toBeGreaterThan(0);
  });

  test('отклоняет битый архив с расширением .epub', async () => {
    const token = await getAdminToken();

    const res = await uploadBook(token, 'e2e-broken.epub', buildBrokenEpub());
    expect(res.status).toBe(400);
    expect(res.data.code).toBe('bad_archive');
    expect(typeof res.data.message).toBe('string');
  });

  // ── Защита доступа ────────────────────────────────────────────────
  test('не отдаёт библиотеку без авторизации', async () => {
    const list = await axios.get('/books', API);
    expect(list.status).toBe(401);

    const detail = await axios.get('/books/1', API);
    expect(detail.status).toBe(401);

    // Загрузка без cookie/Bearer: 401 отдаёт guard, ещё до разбора формата файла.
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buildPlainTextBook())]), 'e2e-reading.txt');
    const upload = await axios.post('/books', form, API);
    expect(upload.status).toBe(401);
  });

  test('несуществующая книга → 404', async () => {
    const token = await getAdminToken();

    const res = await axios.get('/books/999999999', { ...API, headers: authHeaders(token) });
    expect(res.status).toBe(404);
    expect(res.data.code).toBe('book_not_found');
  });
});

// UI-часть: библиотека и читалка в браузере. Без браузера (`E2E_USE_BROWSER=false`)
// группа пропускается целиком — фикстуры `connectedPage` в этом режиме недоступны.
const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

uiDescribe('Книги: библиотека и читалка (UI)', () => {
  test('библиотека показывает загруженную книгу и ведёт в читалку', async ({ connectedPage }) => {
    const page = connectedPage;
    const token = await getAdminToken();
    const title = uniqueTitle('UI');
    let bookId: number | undefined;

    try {
      const created = await uploadBook(token, 'e2e-reading.epub', buildEpubBook({ title }));
      expect(created.status).toBe(201);
      bookId = created.data.id as number;

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/reading`);

      // ── Карточка книги в библиотеке ──
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible({
        timeout: 15_000,
      });

      const card = bookCard(page, title);
      await expect(card.getByText('EPUB')).toBeVisible();
      await expect(card.getByText('2 главы'), '2 главы — согласованное число глав').toBeVisible();

      // Книгу ещё не начинали — вторая кнопка карточки называется «Читать».
      const readLink = card.getByRole('link', { name: 'Читать' });
      await expect(readLink).toBeVisible();

      // ── Переход в читалку: первая глава и текст ──
      await readLink.click();
      await page.waitForURL(new RegExp(`/reading/${bookId}$`), { timeout: 15_000 });

      await expect(page.getByRole('heading', { name: CHAPTER_ONE_TITLE })).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByText(CHAPTER_ONE_TEXT)).toBeVisible();
      await expect(page.getByText('Глава 1 из 2')).toBeVisible();

      // На первой главе «Назад» дальше некуда.
      await expect(page.getByRole('button', { name: 'Назад' })).toBeDisabled();

      // ── «Вперёд» переключает главу ──
      await waitForHydration(page);
      await page.getByRole('button', { name: 'Вперёд' }).click();

      await expect(page.getByRole('heading', { name: CHAPTER_TWO_TITLE })).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.getByText(CHAPTER_TWO_TEXT)).toBeVisible();
      await expect(page.getByText('Глава 2 из 2')).toBeVisible();

      // Последняя глава — «Вперёд» неактивен.
      await expect(page.getByRole('button', { name: 'Вперёд' })).toBeDisabled();

      // И обратно: текст первой главы возвращается.
      await page.getByRole('button', { name: 'Назад' }).click();
      await expect(page.getByRole('heading', { name: CHAPTER_ONE_TITLE })).toBeVisible({
        timeout: 10_000,
      });
    } finally {
      await deleteBook(token, bookId);
    }
  });

  test('читалка открывает сохранённую позицию и держит её после перезагрузки', async ({
    connectedPage,
  }) => {
    const page = connectedPage;
    const token = await getAdminToken();
    const title = uniqueTitle('Progress');
    let bookId: number | undefined;

    try {
      const created = await uploadBook(token, 'e2e-reading.epub', buildEpubBook({ title }));
      expect(created.status).toBe(201);
      bookId = created.data.id as number;

      // Позиция «вторая глава, прочитано 75%» — как если бы её сохранила читалка.
      const saved = await axios.patch(
        `/books/${bookId}/progress`,
        { chapterIndex: 1, charOffset: 0, percent: 75 },
        { ...API, headers: authHeaders(token) },
      );
      expect(saved.status).toBe(200);

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/reading`);

      // Библиотека: процент прочитанного и «Продолжить» вместо «Читать».
      const card = bookCard(page, title);
      await expect(card.getByText('75%')).toBeVisible({ timeout: 15_000 });

      const continueLink = card.getByRole('link', { name: 'Продолжить' });
      await expect(continueLink).toBeVisible();
      await continueLink.click();

      // «Продолжить» открывает сохранённую главу, а не первую.
      await page.waitForURL(new RegExp(`/reading/${bookId}$`), { timeout: 15_000 });
      await expect(page.getByRole('heading', { name: CHAPTER_TWO_TITLE })).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByText('Глава 2 из 2')).toBeVisible();

      // Перезагрузка — позиция восстанавливается из сервера, а не из памяти вкладки.
      await page.reload();
      await expect(page.getByRole('heading', { name: CHAPTER_TWO_TITLE })).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByText('Глава 2 из 2')).toBeVisible();
    } finally {
      await deleteBook(token, bookId);
    }
  });
});
