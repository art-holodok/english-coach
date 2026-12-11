import { test, expect } from '../fixtures';
import type { Locator, Page } from '@playwright/test';
import axios from 'axios';
import { buildEpubBook, LOOKUP_CHAPTER_TEXT, LOOKUP_SENTENCES } from './helpers/book-fixtures';
import { dictionaryHeadword, isDictionaryAvailable } from './helpers/dict-fixtures';

// Читалка, часть 2: «слово в контексте» (`tasks/todo/reader_word_lookup.md`).
//
// Два стиля в одном файле:
//   * API (axios) — словарь `lexemes`: идемпотентное добавление, список,
//     мягкое удаление, негативные коды. Он работает всегда, словарь-артефакт
//     ему не нужен;
//   * UI (браузер) — клик по слову в читалке → поповер с переводом из
//     офлайн-словаря → «В словарь» → «В словаре ✓» → `lexemes` через API.
//
// UI-часть включается только при `E2E_USE_BROWSER=true` (`e2e/.env`): при `false`
// браузер не поднимается, и фикстура `connectedPage` сознательно бросает
// исключение (см. `e2e/fixtures.ts`). Поэтому группа пропускается целиком через
// `describe.skip` — `test.skip` внутри теста не годится: фикстуры разрешаются
// ещё до проверки условия.
//
// Словарь — артефакт, а не код: `npm run dict:fetch` качает koreader-dicts en-ru
// в `apps/frontend/public/dict/en-ru/` (каталог в `.gitignore`). Если его нет или
// в нём нет слов из фикстуры, UI-тест пропускается с пояснением — падать на
// отсутствующем артефакте он не должен.
//
// Данные: каждая спека загружает СВОЮ книгу с уникальным названием (RUN_ID) и
// убирает за собой и книгу, и созданные лексемы. Книги и слова, которые уже
// лежат в dev-БД, не трогаем и не используем — тест не зависит от состояния
// библиотеки пользователя.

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

/** Видимая атрибуция словаря: CC BY-SA 4.0 требует подписи источника. */
const DICT_ATTRIBUTION = 'Словарь: koreader-dicts en-ru (WordNet 3.0, Wiktionary) · CC BY-SA 4.0';

/** Уникальный хвост прогона: названия книг не конфликтуют с прошлыми запусками. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;
const uniqueTitle = (kind: string) => `E2E Lookup ${kind} ${RUN_ID}`;

/** Слово из словаря в ответах API. */
interface LexemeItem {
  id: number;
  text: string;
  translation: string | null;
  context: string;
  sourceBookId: number;
  sourceChapterIndex: number;
  sourceOffset: number;
  status: string;
}

/* ───────────────────────── общие помощники ───────────────────────── */

async function getAdminToken(): Promise<string> {
  const res = await axios.post('/auth/login', { login: ADMIN_LOGIN, password: ADMIN_PASSWORD }, API);
  expect(res.status).toBe(200);
  return res.data.access_token as string;
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

/**
 * Загрузка книги multipart-полем `file` (как в `reading-library.spec.ts`).
 *
 * FormData/Blob — нативные (Node 18+) и axios 1.x сам ставит boundary, поэтому
 * заголовок руками не выставляем — иначе multer не разберёт тело.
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

/**
 * Убирает лексемы, привязанные к книге теста.
 *
 * Лексемы удаляем по `sourceBookId`, а не по id из ответа: если тест упал между
 * `POST` и проверкой, id мог не сохраниться, а мусор в словаре пользователя
 * остался бы навсегда. Книга к этому моменту могла быть уже удалена — `DELETE
 * /lexemes/:id` книгу не проверяет, поэтому порядок не важен.
 */
async function deleteLexemesOfBook(token: string, bookId: number | undefined) {
  if (!bookId) return;

  const list = await axios.get('/lexemes?limit=200', { ...API, headers: authHeaders(token) });
  const items = (list.data?.items ?? []) as LexemeItem[];
  const ids = items.filter((item) => item.sourceBookId === bookId).map((item) => item.id);

  for (const id of ids) {
    await axios.delete(`/lexemes/${id}`, { ...API, headers: authHeaders(token) });
  }
}

/* ───────────────────────── API: словарь lexemes ───────────────────────── */

test.describe('Словарь слов: добавление, список, удаление (API)', () => {
  // Один тест: шаги проверяют одно состояние записи и идут только в такой
  // последовательности (сохранили → сверили → удалили → дальше записи нет).
  test('сохраняет слово из книги, не дублирует его и убирает из словаря', async () => {
    const token = await getAdminToken();
    const title = uniqueTitle('API');
    let bookId: number | undefined;

    try {
      // ── Книга-источник: слово должно ссылаться на существующую книгу ──
      const book = await uploadBook(token, 'e2e-word-lookup.epub', buildEpubBook({ title }));
      expect(book.status).toBe(201);
      bookId = book.data.id as number;

      const payload = {
        text: 'wielded',
        translation: 'владеть, орудовать',
        context: 'The old king wielded his sword with care.',
        sourceBookId: bookId,
        sourceChapterIndex: 0,
        sourceOffset: 14,
      };

      // ── Первое добавление: 201 и новая строка ──
      const first = await axios.post('/lexemes', payload, { ...API, headers: authHeaders(token) });
      expect(first.status).toBe(201);
      expect(typeof first.data.id).toBe('number');
      expect(first.data).toMatchObject({ ...payload, status: 'new' });

      const lexemeId = first.data.id as number;

      // Сколько слов в словаре после первого добавления — от этого числа
      // считаем дельты: в dev-БД могут быть чужие слова, абсолютные значения
      // проверять нельзя.
      const baseTotal = await listTotal(token);

      // ── Повтор того же слова из того же места: 200 и та же запись ──
      const second = await axios.post('/lexemes', payload, { ...API, headers: authHeaders(token) });
      expect(second.status).toBe(200);
      expect(second.data.id).toBe(lexemeId);
      expect(second.data.text).toBe('wielded');

      // Дубликата нет: и в списке, и в счётчике — одна запись.
      expect(await listTotal(token)).toBe(baseTotal);

      const list = await axios.get('/lexemes?limit=200', { ...API, headers: authHeaders(token) });
      expect(list.status).toBe(200);
      expect(Array.isArray(list.data.items)).toBe(true);
      expect(typeof list.data.total).toBe('number');

      const saved = (list.data.items as LexemeItem[]).find((item) => item.id === lexemeId);
      expect(saved, { message: 'слово должно быть в списке словаря' }).toBeTruthy();
      expect(saved).toMatchObject({
        text: 'wielded',
        translation: 'владеть, орудовать',
        context: payload.context,
        sourceBookId: bookId,
        sourceChapterIndex: 0,
        sourceOffset: 14,
      });

      // Свежие сверху: только что добавленное слово — первое в списке.
      expect((list.data.items as LexemeItem[])[0]?.id).toBe(lexemeId);

      // ── Удаление: 200, слово пропадает из списка и из счётчика ──
      const removed = await axios.delete(`/lexemes/${lexemeId}`, {
        ...API,
        headers: authHeaders(token),
      });
      expect(removed.status).toBe(200);
      expect(removed.data).toEqual({ ok: true });

      const afterDelete = await axios.get('/lexemes?limit=200', {
        ...API,
        headers: authHeaders(token),
      });
      const idsAfterDelete = (afterDelete.data.items as LexemeItem[]).map((item) => item.id);
      expect(idsAfterDelete).not.toContain(lexemeId);
      expect(afterDelete.data.total).toBe(baseTotal - 1);

      // Повторное удаление — 404, а не тихий успех и не 500.
      const secondDelete = await axios.delete(`/lexemes/${lexemeId}`, {
        ...API,
        headers: authHeaders(token),
      });
      expect(secondDelete.status).toBe(404);
      expect(secondDelete.data.code).toBe('lexeme_not_found');

      // ── Несуществующая книга: слово не к чему привязывать ──
      const noBook = await axios.post(
        '/lexemes',
        { ...payload, sourceBookId: 999999 },
        { ...API, headers: authHeaders(token) },
      );
      expect(noBook.status).toBe(404);
      expect(noBook.data.code).toBe('book_not_found');

      // ── Удалённая книга: та же ошибка, что и для несуществующей ──
      const deletedBook = await axios.delete(`/books/${bookId}`, {
        ...API,
        headers: authHeaders(token),
      });
      expect(deletedBook.status).toBe(200);

      const afterBookDelete = await axios.post(
        '/lexemes',
        { ...payload, sourceOffset: 15 },
        { ...API, headers: authHeaders(token) },
      );
      expect(afterBookDelete.status).toBe(404);
      expect(afterBookDelete.data.code).toBe('book_not_found');

      // Книгу уже удалили — в finally убирать её не нужно.
      bookId = undefined;
    } finally {
      await deleteLexemesOfBook(token, bookId);
      await deleteBook(token, bookId);
    }
  });

  test('не отдаёт словарь без авторизации и валидирует параметры', async () => {
    // Без JWT: и чтение, и запись закрыты guard'ом.
    const anonymousList = await axios.get('/lexemes', API);
    expect(anonymousList.status).toBe(401);

    const anonymousPost = await axios.post(
      '/lexemes',
      {
        text: 'wielded',
        context: 'The old king wielded his sword with care.',
        sourceBookId: 1,
        sourceChapterIndex: 0,
        sourceOffset: 0,
      },
      API,
    );
    expect(anonymousPost.status).toBe(401);

    const token = await getAdminToken();

    // limit ограничен 200: тянуть весь словарь одним запросом нельзя.
    const tooMany = await axios.get('/lexemes?limit=500', { ...API, headers: authHeaders(token) });
    expect(tooMany.status).toBe(400);

    const negativeOffset = await axios.get('/lexemes?offset=-1', {
      ...API,
      headers: authHeaders(token),
    });
    expect(negativeOffset.status).toBe(400);

    // Пустой контекст и пустое слово — ошибка валидации, а не запись с мусором.
    const emptyContext = await axios.post(
      '/lexemes',
      {
        text: 'wielded',
        context: '   ',
        sourceBookId: 1,
        sourceChapterIndex: 0,
        sourceOffset: 0,
      },
      { ...API, headers: authHeaders(token) },
    );
    expect(emptyContext.status).toBe(400);

    const emptyText = await axios.post(
      '/lexemes',
      {
        text: '',
        context: 'The old king wielded his sword with care.',
        sourceBookId: 1,
        sourceChapterIndex: 0,
        sourceOffset: 0,
      },
      { ...API, headers: authHeaders(token) },
    );
    expect(emptyText.status).toBe(400);
  });
});

/** Сколько всего слов в словаре — для проверки, что повторный POST не создаёт дубль. */
async function listTotal(token: string): Promise<number> {
  const res = await axios.get('/lexemes?limit=200', { ...API, headers: authHeaders(token) });
  expect(res.status).toBe(200);
  return res.data.total as number;
}

/* ───────────────────────── UI: слово в контексте ───────────────────────── */

/** Ждём гидрации Vue: иначе клик уйдёт до навешивания обработчиков (dev-рендер медленный). */
async function waitForHydration(page: Page) {
  await page.waitForFunction(() => Boolean((document.querySelector('#__nuxt') as any)?.__vue_app__));
}

/** Сколько раз пробуем кликнуть: текст главы пересобирается, узел может успеть замениться. */
const CLICK_ATTEMPTS = 5;

/**
 * Ждём тишины в тексте главы: последняя пересборка DOM закончилась.
 *
 * `ReadingTextBody` вставляет текст через `v-html`, а Vue при гидрации
 * выставляет `innerHTML` ещё раз — уже **после** появления `__vue_app__`
 * (в dev-режиме — примерно через 150 мс). Сам `<article>` при этом остаётся, а
 * вот абзацы внутри заменяются новыми узлами: элемент, найденный в этот
 * момент, к первому действию уже detached (`Element is not attached to the
 * DOM`). Тишину ловим `MutationObserver`-ом, а не фиксированной паузой: если
 * пересборки нет вовсе, ожидание заканчивается сразу же.
 */
async function waitForReaderSettled(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const host = document.querySelector('#__nuxt article');
        if (!host) return resolve();

        let timer = window.setTimeout(done, 150);
        const observer = new MutationObserver(() => {
          window.clearTimeout(timer);
          timer = window.setTimeout(done, 150);
        });

        function done(): void {
          observer.disconnect();
          resolve();
        }

        observer.observe(host, { childList: true, subtree: true, attributes: true });
      }),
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

/**
 * Клик по слову внутри абзаца.
 *
 * Читалка распознаёт слово по координатам (`caretRangeFromPoint` на
 * `pointerup`), а не по разметке: слова в тексте книги не обёрнуты в элементы.
 * Поэтому считаем рамку слова через `Range` прямо в браузере и кликаем мышью в
 * её центр — это ровно тот жест, который делает пользователь.
 *
 * Перед кликом дожидаемся, что текст главы перестал пересобираться
 * (`waitForReaderSettled`), и всё равно повторяем попытку, если узел успел
 * замениться между поиском и действием: клик не привязан к конкретному узлу
 * (`page.mouse` + координаты), поэтому повтор безопасен и открывает поповер
 * ровно один раз.
 */
async function clickWordInParagraph(page: Page, paragraph: Locator, word: string) {
  let lastError: unknown = null;

  for (let attempt = 0; attempt < CLICK_ATTEMPTS; attempt += 1) {
    await waitForReaderSettled(page);

    try {
      await paragraph.scrollIntoViewIfNeeded({ timeout: 5_000 });

      const point = await paragraph.evaluate((element, needle) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();

        while (node) {
          const text = node.nodeValue ?? '';
          const at = text.toLowerCase().indexOf(needle.toLowerCase());
          if (at !== -1) {
            const range = document.createRange();
            range.setStart(node, at);
            range.setEnd(node, at + needle.length);

            const rect = range.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            }
          }
          node = walker.nextNode();
        }

        return null;
      }, word);

      expect(point, { message: `в тексте главы не нашлось слова «${word}»` }).not.toBeNull();
      await page.mouse.click(point!.x, point!.y);
      return;
    } catch (error) {
      // Абзац заменился новым узлом (пересборка `v-html`) — повторяем на свежем.
      lastError = error;
    }
  }

  throw lastError;
}

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

uiDescribe('Слово в контексте: поповер перевода и добавление в словарь (UI)', () => {
  test('клик по слову показывает перевод и сохраняет слово с контекстом', async ({
    connectedPage,
  }) => {
    // Словарь грузится и распаковывается в браузере (21 МБ `.dict`): это дольше
    // обычного теста, поэтому свой таймаут вместо дефолтных 30 с.
    test.setTimeout(120_000);

    // Артефакт словаря не в git: в чистом окружении его нет — честно пропускаем.
    test.skip(
      !isDictionaryAvailable(),
      'офлайн-словарь не скачан: выполните `npm run dict:fetch` (apps/frontend/public/dict/en-ru)',
    );

    const missing = LOOKUP_SENTENCES.filter((item) => !dictionaryHeadword(item.word));
    test.skip(
      missing.length > 0,
      `в словаре нет слов из фикстуры: ${missing.map((item) => item.word).join(', ')}`,
    );

    // Фикстура и словарь должны совпадать: иначе тест проверял бы не то слово.
    for (const item of LOOKUP_SENTENCES) {
      expect(LOOKUP_CHAPTER_TEXT, { message: `фикстура должна содержать «${item.word}»` })
        .toContain(item.word);
    }

    const page = connectedPage;
    const token = await getAdminToken();
    const title = uniqueTitle('UI');
    let bookId: number | undefined;

    try {
      // ── Книга с детерминированным текстом: слова из словаря в своих предложениях ──
      const book = await uploadBook(
        token,
        'e2e-word-lookup.epub',
        buildEpubBook({ title, chapterTexts: { first: LOOKUP_CHAPTER_TEXT } }),
      );
      expect(book.status).toBe(201);
      bookId = book.data.id as number;

      // ── Слово для клика: первое, которого ещё нет в словаре пользователя ──
      // Поповер показывает сохранённый перевод по тексту слова (без привязки к
      // книге), поэтому берём то, что не встречалось в предыдущих прогонах:
      // иначе состояние «В словаре ✓» открылось бы сразу и проверка «В словарь»
      // стала бы бессмысленной.
      const existing = await axios.get('/lexemes?limit=200', {
        ...API,
        headers: authHeaders(token),
      });
      const existingTexts = new Set(
        ((existing.data?.items ?? []) as LexemeItem[]).map((item) => item.text.toLowerCase()),
      );
      const target = LOOKUP_SENTENCES.find((item) => !existingTexts.has(item.word)) ?? LOOKUP_SENTENCES[0]!;
      const headword = dictionaryHeadword(target.word)!;

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/reading/${bookId}`);

      // ── Читалка: текст главы и атрибуция словаря видны до открытия поповера ──
      const article = page.getByRole('article').filter({ hasText: target.sentence });
      await expect(article).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(DICT_ATTRIBUTION)).toHaveCount(1);

      await waitForHydration(page);

      // Словарь — своя статика и разбор в браузере: за переводом слова не должно
      // быть ни одного запроса наружу (никаких словарных API, текст книги не
      // утекает). Слушаем запросы только с момента клика — то есть ровно окно
      // поиска слова, и проверяем, что словарь пришёл из `/dict/en-ru/`.
      const pageOrigin = new URL(BASE_URL).origin;
      const lookupRequests: string[] = [];
      const externalRequests: string[] = [];
      page.on('request', (request) => {
        const url = request.url();
        if (!/^https?:/i.test(url)) return;

        lookupRequests.push(url);
        if (new URL(url).origin !== pageOrigin) externalRequests.push(url);
      });

      // ── Клик по слову → поповер с переводом из офлайн-словаря ──
      const paragraph = article.locator('p').filter({ hasText: target.sentence }).first();
      await clickWordInParagraph(page, paragraph, target.word);

      const addButton = page.getByRole('button', { name: 'В словарь' });
      // Кнопки футера появляются только после загрузки словаря (пока идёт поиск —
      // скелетон), поэтому таймаут здесь такой же, как у статьи.
      await expect(addButton).toBeVisible({ timeout: 60_000 });

      // Headword, а не словоформа: «wielded» → «wield», и это видно в поповере.
      await expect(page.getByText(headword, { exact: true })).toBeVisible({ timeout: 60_000 });
      // Подпись «слово «X» → headword» есть только когда headword отличается от слова.
      if (headword !== target.word.toLowerCase()) {
        await expect(page.getByText(`«${target.word}» → ${headword}`)).toBeVisible();
      }

      // Статья словаря: часть речи и русский перевод (санитизированный HTML).
      const dictRegion = page.getByRole('region', { name: 'Перевод и статья словаря' });
      await expect(dictRegion.locator('.dict-article')).toContainText(/[А-Яа-яЁё]/, {
        timeout: 60_000,
      });

      // Кнопка перевода абзаца есть и работает (задача
      // `reader_sentence_paragraph_translation`): сам перевод проверяет
      // `reader-translation.spec.ts`, а здесь важно, что она не мешает переводу
      // слова и не запрашивает модель без действия пользователя.
      const paragraphButton = page.getByRole('button', { name: 'Перевести абзац' }).first();
      await expect(paragraphButton).toBeVisible();
      await expect(paragraphButton).toBeEnabled();
      expect(
        lookupRequests.some((url) => url.includes('/api/translate')),
        { message: 'перевод абзаца не запрашивается сам — только по нажатию' },
      ).toBe(false);

      // Словарь читается из своей статики, а не через внешний API.
      expect(
        lookupRequests.some((url) => url.includes('/dict/en-ru/en-ru.idx')),
        { message: 'словарь должен загружаться из статики /dict/en-ru/' },
      ).toBe(true);
      expect(externalRequests, {
        message: 'перевод слова не должен ходить во внешние словарные API',
      }).toEqual([]);

      // ── «В словарь»: тост, состояние кнопки, запись на бэкенде ──
      await addButton.click();

      await expect(page.getByText('Добавлено в словарь', { exact: true }).first()).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByRole('button', { name: /В словаре/ })).toBeVisible({
        timeout: 15_000,
      });
      // Сохранённый перевод идёт первым, статья словаря — под раскрывашкой.
      await expect(page.getByRole('button', { name: 'Показать статью' })).toBeVisible();

      // ── API: слово сохранено с контекстом-предложением, а не с пустой строкой ──
      let saved: LexemeItem | undefined;
      await expect
        .poll(
          async () => {
            const list = await axios.get('/lexemes?limit=200', {
              ...API,
              headers: authHeaders(token),
            });
            saved = ((list.data?.items ?? []) as LexemeItem[]).find(
              (item) => item.sourceBookId === bookId && item.text === target.word,
            );
            return Boolean(saved);
          },
          { timeout: 15_000, message: 'слово из поповера должно появиться в словаре' },
        )
        .toBe(true);

      expect(saved!.context).toBe(target.sentence);
      expect(saved!.translation ?? '').toMatch(/[А-Яа-яЁё]/);
      expect(saved!.sourceChapterIndex).toBe(0);
      expect(saved!.sourceOffset).toBeGreaterThan(0);

      // ── Esc закрывает поповер ──
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: /В словаре/ })).toBeHidden({
        timeout: 10_000,
      });

      // Повторный клик по тому же слову снова открывает поповер, но теперь сразу
      // в состоянии «в словаре» — сохранённый перевод приходит из API.
      //
      // Читалка помнит последний тап: повторный тап по тому же слову в пределах
      // 700 мс (`onPick` → `lastPick`) считается закрытием и поповер не открывает.
      // Фиксированную паузу не держим: повторяем клик, пока поповер не откроется, —
      // если первый тап попал в это окно, следующий заведомо выйдет за него.
      const savedButton = page.getByRole('button', { name: /В словаре/ });
      await expect(async () => {
        await clickWordInParagraph(page, paragraph, target.word);
        await expect(savedButton).toBeVisible({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });
      // Сохранённый перевод и контекст-предложение видны сразу, без ожидания словаря.
      await expect(page.getByText(`Контекст: ${saved!.context}`)).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: /В словаре/ })).toBeHidden({
        timeout: 10_000,
      });
    } finally {
      await deleteLexemesOfBook(token, bookId);
      await deleteBook(token, bookId);
    }
  });
});
