import { test, expect } from '../fixtures';
import type { Locator, Page } from '@playwright/test';
import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildEpubBook } from './helpers/book-fixtures';

// Перевод предложения и абзаца в читалке (`tasks/todo/reader_sentence_paragraph_translation.md`).
//
// Три вещи проверяются в одном файле:
//   * API (axios) — `POST /api/translate`: закрытость без JWT (перевод тратит
//     дневной лимит токенов и отправляет фрагмент книги провайдеру), валидация
//     тела (`400` на пустой/длинный текст и неизвестный `kind`, сообщения
//     по-русски, а не `500`) и деградация без модели (`503 llm_unavailable`
//     вместо пустого экрана);
//   * API (axios) — кэш `translations`: первый запрос нового текста пишет строку
//     (`cached: false`), повторный отдаёт её как `cached: true` и **не** зовёт
//     модель (это и есть «повтор не тратит токены»), в таблице ровно одна строка
//     на текст (уникальный `hash`);
//   * UI (браузер) — кнопка «Перевести абзац» у абзаца: на телефоне (390) видна
//     всегда и в зоне ≥36×36, на десктопе ненавязчива (проявляется при наведении
//     и при фокусе — значит доступна с клавиатуры); по нажатию под абзацем
//     появляется перевод либо понятная русская ошибка с «Повторить», интерфейс
//     не залипает в `loading`, а уже полученный перевод возвращается из
//     клиентского кэша без нового запроса.
//
// ПОЧЕМУ проверки выдерживают ЛЮБОЙ исход модели. На стенде
// `OPENROUTER_API_KEY`/`LLM_PROXY_URL` пусты (см. `apps/backend/.env`), поэтому
// ручка штатно отвечает `503 llm_unavailable` — это ожидаемое поведение, а не
// дефект (та же логика, что у чата в `chat-sessions-profile.spec.ts` и у лексики
// в `chat-lexeme-extraction.spec.ts`). Живого перевода тесты не требуют: где
// нужен текст от модели, проверяются инварианты, одинаковые для отказа
// (`503`/`429`/`502`) и для живого ответа (`200`). Ветка кэша без модели не
// выполнима вовсе (нечего кэшировать) — там тест честно пропускается с
// причиной, а не «зеленеет» впустую. Качество перевода — живая приёмка после
// деплоя, как и записано в задаче.
//
// Данные. Приложение однопользовательское, в dev-БД лежит настоящая библиотека
// владельца, поэтому:
//   * книга для UI-кейса грузится своя, с уникальным названием (`RUN_ID`), и
//     удаляется в `finally`; id копятся ещё и в `afterAll` — если тест убьёт
//     таймаут, `finally` не выполнится, а мусор в библиотеке останется;
//   * тексты для перевода содержат маркер прогона: строки кэша `translations`
//     принадлежат нашему тексту, и убрать их можно точечно (`DELETE … WHERE
//     text LIKE '%маркер%'`), не задевая кэш чтения владельца;
//   * словарь и книга владельца не используются: тест не зависит от состояния
//     библиотеки.
//
// axios идёт с `proxy: false`: в шелле агента заданы http(s)_proxy, и запрос к
// localhost через них получает 503 от прокси-гейтвея.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Уникальный хвост прогона: ни книга, ни тексты не пересекаются с прошлыми запусками. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;

/** Маркер в текстах: по нему же убираются строки кэша `translations` этого прогона. */
const MARK = `e2e-translate-${RUN_ID}`;

/**
 * Текст для API-кейсов (предложение в роли абзаца).
 *
 * Маркер внутри текста гарантирует, что кэш прошлых прогонов не подсунет
 * `cached: true` на первый же запрос — иначе проверка «первый запрос пишет
 * кэш» ничего не значит.
 */
const API_TEXT = `The old king walked along the river bank near the mill (${MARK}) and remembered every summer of his long life.`;

/**
 * Текст главы для UI-кейса: один английский абзац.
 *
 * Кириллицы в нём нет намеренно — по ней видно, что перевод под абзацем
 * пришёл с сервера, а не повторяет оригинал.
 */
const UI_TEXT = `A quiet evening came over the harbour town (${MARK}) and the fishermen folded their wet nets on the pier.`;

/** Заголовок книги теста: уникален, чтобы уборка не зависела от чужих книг. */
const UI_BOOK_TITLE = `E2E Translate ${RUN_ID}`;

/** Предел текста одного запроса — зеркало `TRANSLATION_TEXT_MAX` (`dto/translate.dto.ts`). */
const TEXT_MAX = 4000;

/**
 * Допустимые HTTP-исходы перевода без живого ключа (и с ним).
 *
 * `200` — модель перевела; `503` — модель недоступна; `429` — дневной лимит
 * токенов; `502` — пустой/битый ответ модели. `500` в списке нет намеренно:
 * любая внутренняя ошибка — находка теста.
 */
const TRANSLATE_OK_OR_DEGRADED = [200, 429, 502, 503] as const;

/** Коды шлюза, которые ручка маппит в HTTP (`translation.service.ts`). */
const TRANSLATION_ERROR_CODES = [
  'llm_unavailable',
  'llm_model_unavailable',
  'llm_budget_exceeded',
  'llm_invalid_json',
  'llm_paid_model_forbidden',
  'llm_aborted',
] as const;

/** Ответ `POST /api/translate`. */
interface TranslationResponse {
  translation: string;
  cached: boolean;
  model: string;
}

/** Строка кэша `translations` в объёме, который нужен тесту. */
interface TranslationRow {
  kind: string;
  text: string;
  translation: string;
  model: string;
}

/* ───────────────────────── общие помощники API ───────────────────────── */

async function getAdminToken(): Promise<string> {
  const res = await axios.post(
    '/auth/login',
    { login: ADMIN_LOGIN, password: ADMIN_PASSWORD },
    API,
  );
  expect(res.status, 'POST /api/auth/login должен отдавать токен').toBe(200);
  return res.data.access_token as string;
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

/** `POST /api/translate`; `token === null` — анонимный запрос. */
function postTranslate(token: string | null, body: unknown) {
  return axios.post('/translate', body, {
    ...API,
    headers: token ? authHeaders(token) : undefined,
  });
}

/**
 * Текст ошибки валидации из ответа Nest.
 *
 * Глобальный `ValidationPipe` (`main.ts`) отдаёт `{ statusCode, message, error }`,
 * где `message` — либо строка, либо массив по одному сообщению на поле; тест не
 * зависит от конкретной формы и склеивает обе.
 */
function errorText(data: any): string {
  const raw = data?.message ?? data?.error ?? '';
  return Array.isArray(raw) ? raw.join(' | ') : String(raw);
}

/** Сообщение для человека: русское, без кодов провайдера и стектрейсов (`DESIGN.md` §5). */
function expectRussianMessage(data: any, what: string): void {
  const text = errorText(data);
  expect(text.trim().length, `${what}: сообщение не пустое`).toBeGreaterThan(0);
  expect(text, `${what}: сообщение по-русски, а не английская простыня`).toMatch(/[А-Яа-яЁё]/);
  expect(text, `${what}: без технических кодов`).not.toMatch(/llm_|Internal server error|TypeError/i);
}

/* ─────────────────── прямой доступ к кэшу `translations` ─────────────────── */
//
// Зачем: у кэша нет публичного API (писать в него может только сервер) — и это
// правильно. Но проверить «строка действительно записалась, и она одна» и
// убрать за собой строки нашего прогона можно только в таблице. Доступ
// опциональный: на postgres-стенде его нет, тогда тест не падает, а проверяет
// только HTTP-контракт.

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Файл БД стенда либо `null`.
 *
 * `DB_SQLITE_PATH` в `apps/backend/.env` относительный (`./data/database.sqlite`),
 * а бэкенд запускается с cwd `apps/backend` — поэтому разрешаем его оттуда же.
 */
function sqliteFile(): string | null {
  if ((process.env.DB_TYPE || 'sqlite').trim().toLowerCase() === 'postgres') return null;

  const configured = (process.env.DB_SQLITE_PATH || './data/database.sqlite').trim();
  const file = path.isAbsolute(configured)
    ? configured
    : path.resolve(REPO_ROOT, 'apps/backend', configured);

  return fs.existsSync(file) ? file : null;
}

/** Выполнить действие с БД стенда; `null` — доступа нет (не sqlite / нет файла / нет драйвера). */
async function withSqlite<T>(action: (db: any) => T): Promise<T | null> {
  const file = sqliteFile();
  if (!file) return null;

  try {
    // `node:sqlite` (Node 22+): синхронный API, внешнего драйвера не нужно.
    const nodeSqlite: any = await import('node:sqlite' as string);
    const db = new nodeSqlite.DatabaseSync(file, { timeout: 5_000 });
    try {
      return action(db);
    } finally {
      db.close();
    }
  } catch (error) {
    console.warn(`Кэш переводов: прямой доступ к БД недоступен: ${String(error).slice(0, 200)}`);
    return null;
  }
}

/** Строки кэша по текстам этого прогона (маркер в `text` уникален). */
async function readTranslationRows(marker: string): Promise<TranslationRow[] | null> {
  return withSqlite(
    (db) =>
      db
        .prepare('SELECT kind, text, translation, model FROM translations WHERE text LIKE ?')
        .all(`%${marker}%`) as TranslationRow[],
  );
}

/**
 * Убрать строки кэша этого прогона.
 *
 * Уборка не должна «красить» прогон: кэш — не данные владельца, а служебная
 * таблица, и её недоступность (postgres) не повод падать.
 */
async function removeTestTranslations(marker: string): Promise<void> {
  await withSqlite((db) =>
    db.prepare('DELETE FROM translations WHERE text LIKE ?').run(`%${marker}%`),
  );
}

/* ───────────────────────── помощники книг ───────────────────────── */

/** Loading книги multipart-полем `file` (как в `reading-library.spec.ts`). */
function uploadBook(token: string, fileName: string, data: Buffer) {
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
async function deleteBook(token: string, id: number | undefined): Promise<void> {
  if (!id) return;
  try {
    await axios.delete(`/books/${id}`, { ...API, headers: authHeaders(token) });
  } catch {
    // Книги уже нет — убирать нечего.
  }
}

/** Книги этого файла: уборка после прогона на случай, если `finally` не дошёл. */
const TEST_BOOK_IDS: number[] = [];

test.afterAll(async () => {
  try {
    const token = await getAdminToken();
    for (const id of [...new Set(TEST_BOOK_IDS)]) {
      await deleteBook(token, id);
    }
    await removeTestTranslations(MARK);
  } catch (error) {
    // Уборка не должна маскировать настоящую причину падения.
    console.warn(`Уборка после прогона не удалась: ${String(error).slice(0, 200)}`);
  }
});

/* ═══════════════ API: закрытость и валидация тела (без модели) ═══════════════ */

test.describe('Перевод фрагмента: закрытость и границы (API)', () => {
  test('без JWT ручка закрыта и перевода не отдаёт', async () => {
    // Перевод отправляет фрагмент книги провайдеру и тратит дневной лимит
    // токенов — анонимно это невозможно ни при каких условиях.
    const anonymous = await postTranslate(null, { kind: 'paragraph', text: API_TEXT });
    expect(anonymous.status, 'без токена — 401').toBe(401);
    expect(anonymous.data).not.toHaveProperty('translation');
    expect(anonymous.data).not.toHaveProperty('cached');

    // Мусорный токен — тоже 401 (не 500): подпись проверяется до обращения к БД.
    const junk = await axios.post(
      '/translate',
      { kind: 'paragraph', text: API_TEXT },
      { ...API, headers: { Authorization: 'Bearer not-a-jwt' } },
    );
    expect(junk.status, 'мусорный токен — 401').toBe(401);
  });

  test('пустой и слишком длинный текст, неизвестный kind — 400 по-русски, а не 500', async () => {
    const token = await getAdminToken();

    // Всё это отсекает DTO (`dto/translate.dto.ts`) до обращения к модели:
    // ни токены, ни кэш не тратятся, а сообщение понятно человеку.
    const cases: Array<{ name: string; body: Record<string, unknown> }> = [
      { name: 'пустой текст', body: { kind: 'paragraph', text: '' } },
      { name: 'текст из пробелов', body: { kind: 'sentence', text: '   ' } },
      {
        name: `текст длиннее ${TEXT_MAX} символов`,
        body: { kind: 'paragraph', text: 'a'.repeat(TEXT_MAX + 1) },
      },
      {
        name: 'неизвестный kind',
        body: { kind: 'word', text: 'The old king walked along the river bank.' },
      },
      { name: 'kind не передан', body: { text: 'The old king walked along the river bank.' } },
      { name: 'text не строка', body: { kind: 'paragraph', text: 42 } },
    ];

    for (const { name, body } of cases) {
      const res = await postTranslate(token, body);
      expect(res.status, `POST /api/translate (${name}) — 400, а не 500`).toBe(400);
      expect(res.data, `(${name}) перевода в ответе быть не может`).not.toHaveProperty('translation');
      expectRussianMessage(res.data, name);
    }

    // Валидный текст здесь не отправляется намеренно: на стенде с живым ключом
    // это был бы лишний расход дневного лимита токенов и мусор в кэше, а предел
    // уже доказан отказом на 4001 символе.
  });
});

/* ═══════════════ API: деградация без модели и кэш перевода ═══════════════ */

test.describe('Перевод фрагмента: модель и кэш (API)', () => {
  test('валидный текст — 200 или 503, но не 500; повтор берётся из кэша', async () => {
    // Один прогон к модели (если ключ есть) — с запасом по времени.
    test.setTimeout(180_000);

    const token = await getAdminToken();
    const body = { kind: 'paragraph', text: API_TEXT };

    try {
      const first = await postTranslate(token, body);
      expect(
        TRANSLATE_OK_OR_DEGRADED as readonly number[],
        `POST /api/translate вернул ${first.status}: ${JSON.stringify(first.data).slice(0, 300)}`,
      ).toContain(first.status);

      if (first.status !== 200) {
        // ── Стенд без ключа: отказ объясняется по-русски, без кода шлюза ──
        expect(
          TRANSLATION_ERROR_CODES as readonly string[],
          `код ошибки из шлюза (${first.data?.code})`,
        ).toContain(first.data?.code);
        expectRussianMessage(first.data, 'отказ модели');
        expect(first.data).not.toHaveProperty('translation');

        // Кэша нет — значит и проверять «повтор дешевле» нечего. Пропускаем
        // именно этот кейс с понятной причиной, а не притворяемся зелёными.
        test.skip(
          true,
          `модель недоступна (${first.data?.code}): на стенде нет LLM-ключа — кэш проверить нечем`,
        );
        return;
      }

      // ── Модель ответила: перевод простым текстом ──
      const fresh = first.data as TranslationResponse;
      expect(typeof fresh.translation, 'translation — строка').toBe('string');
      expect(fresh.translation.trim().length, 'перевод не пустой').toBeGreaterThan(0);
      expect(fresh.translation, 'без markdown-обёрток в ответе').not.toContain('```');
      expect(fresh.translation.trim(), 'без кавычек вокруг всего перевода').not.toMatch(
        /^[«"'].*[»"']$/s,
      );
      expect(fresh.translation.trim(), 'без подписи «Перевод:»').not.toMatch(/^перевод\s*[:：]/i);
      expect(typeof fresh.model, 'model — строка').toBe('string');
      expect(fresh.model.trim().length, 'модель названа (журнал и кэш знают, кто перевёл)')
        .toBeGreaterThan(0);
      expect(fresh.cached, 'текст уникален для прогона — кэша ещё нет').toBe(false);

      // ── Повтор того же текста: из кэша, без вызова модели ──
      const second = await postTranslate(token, body);
      expect(second.status, 'повтор — 200').toBe(200);

      const cached = second.data as TranslationResponse;
      expect(cached.cached, 'повтор отдаётся из кэша `translations` (токены не тратятся)').toBe(true);
      expect(cached.translation, 'кэш отдаёт тот же перевод').toBe(fresh.translation);
      expect(cached.model, 'кэш помнит модель, которая перевела').toBe(fresh.model);

      // ── В таблице ровно одна строка на текст (уникальный `hash`) ──
      const rows = await readTranslationRows(MARK);
      if (rows) {
        const ours = rows.filter((row) => row.text === API_TEXT);
        expect(ours.length, 'повтор не создал вторую строку кэша').toBe(1);
        expect(ours[0]!.kind, 'вид перевода в кэше — как в запросе').toBe('paragraph');
        expect(ours[0]!.translation, 'в кэше лежит тот же перевод').toBe(fresh.translation);
        expect(ours[0]!.model, 'в кэше та же модель').toBe(fresh.model);
      }
    } finally {
      // Строки кэша — служебные, но они наши: убираем по маркеру прогона.
      await removeTestTranslations(MARK);
    }
  });
});

/* ═══════════════ UI: кнопка у абзаца, перевод и «Повторить» ═══════════════ */

// UI-часть включается только при `E2E_USE_BROWSER=true`: при `false` фикстура
// `connectedPage` сознательно бросает исключение, поэтому группа пропускается
// целиком через `describe.skip` (фикстуры разрешаются до проверки условий).
const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/**
 * Ждём гидрации Vue: иначе клик уйдёт до навешивания обработчиков (dev-рендер медленный).
 *
 * Признак — `#__nuxt.__vue_app__` (два подчёркивания с каждой стороны: свойство
 * ставит сам Vue при mount, см. `reading-library.spec.ts`). Ожидание ограничено
 * 15 с, а не таймаутом теста: если гидрация не случилась, тест идёт дальше с
 * запасным признаком и падает на локаторе с понятным сообщением, а не «висит»
 * три минуты.
 */
async function waitForHydration(page: Page) {
  const hydrated = await page
    .waitForFunction(
      () => Boolean((document.querySelector('#__nuxt') as any)?.__vue_app__),
      undefined,
      { timeout: 15_000 },
    )
    .then(() => true)
    .catch(() => false);

  if (hydrated) return;

  // Запасной признак готовности: гидрация могла пройти, но dev-сервер дописал
  // чанки позже — тогда достаточно дождаться тишины в сети.
  await page.waitForLoadState('networkidle').catch(() => {});
}

/**
 * Ждём тишины в тексте главы: последняя пересборка DOM закончилась.
 *
 * `ReadingTextBody` после монтирования раскладывает главу на блоки и рендерит
 * их заново (кнопки у абзацев появляются именно тогда). Как и в
 * `reader-word-lookup.spec.ts`, ловим тишину `MutationObserver`-ом, а не
 * фиксированной паузой: если пересборки нет вовсе, ожидание закончится сразу.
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

/** Десктоп: там кнопка ненавязчивая (проявляется при наведении и фокусе). */
const DESKTOP = { width: 1440, height: 900 };

/** Телефон: кнопка абзаца должна быть видна и достижима пальцем. */
const PHONE = { width: 390, height: 844 };

/** Минимальная зона нажатия на телефоне (`DESIGN.md` §5). */
const MIN_TOUCH = 36;

/** Эффективная непрозрачность кнопки: так проверяется «ненавязчивость» на десктопе. */
async function opacityOf(element: Locator): Promise<number> {
  return element.evaluate((el) =>
    Number.parseFloat(window.getComputedStyle(el as Element).opacity || '1'),
  );
}

/** Размер элемента (для проверки зоны нажатия). */
async function sizeOf(element: Locator) {
  return element.evaluate((el) => {
    const rect = (el as Element).getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  });
}

uiDescribe('Перевод абзаца в читалке: кнопка, ошибка модели и «Повторить» (UI)', () => {
  test('кнопка доступна с телефона и клавиатуры, перевод не залипает в loading', async ({
    connectedPage,
  }) => {
    // SSR-переход, разбор главы в браузере и возможный вызов модели — запас по времени.
    test.setTimeout(180_000);

    const page = connectedPage;
    const token = await getAdminToken();
    let bookId: number | undefined;

    /** Запросы перевода со страницы: по ним видно и клик, и работу клиентского кэша. */
    const translateRequests: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/api/translate')) {
        translateRequests.push(request.url());
      }
    });

    try {
      // ── Книга с детерминированным текстом: один английский абзац ──
      const book = await uploadBook(
        token,
        'e2e-translate.epub',
        buildEpubBook({ title: UI_BOOK_TITLE, chapterTexts: { first: UI_TEXT } }),
      );
      expect(book.status, 'POST /api/books').toBe(201);
      bookId = book.data.id as number;
      TEST_BOOK_IDS.push(bookId);

      await loginInBrowser(page);

      // ── Телефон: кнопка абзаца видна всегда (наведения там нет) ──
      await page.setViewportSize(PHONE);
      await page.goto(`${BASE_URL}/reading/${bookId}`);
      await waitForHydration(page);
      await waitForReaderSettled(page);

      const article = page.getByRole('article').filter({ hasText: UI_TEXT });
      await expect(article, 'глава открылась: текст абзаца на месте').toBeVisible({
        timeout: 20_000,
      });

      const paragraph = article.locator('p').filter({ hasText: UI_TEXT }).first();
      const translateButton = article.getByRole('button', { name: 'Перевести абзац' });
      await expect(translateButton, 'у абзаца есть кнопка «Перевести абзац»').toBeVisible({
        timeout: 20_000,
      });

      // Кнопка не перекрывает слово и не «прячется» на телефоне.
      await expect
        .poll(() => opacityOf(translateButton), { message: 'на телефоне кнопка видна всегда' })
        .toBe(1);

      const phoneSize = await sizeOf(translateButton);
      expect(
        phoneSize.width,
        `зона нажатия по ширине ≥ ${MIN_TOUCH}px (${phoneSize.width})`,
      ).toBeGreaterThanOrEqual(MIN_TOUCH);
      expect(
        phoneSize.height,
        `зона нажатия по высоте ≥ ${MIN_TOUCH}px (${phoneSize.height})`,
      ).toBeGreaterThanOrEqual(MIN_TOUCH);

      // ── Десктоп: кнопка ненавязчива, но доступна с клавиатуры и при наведении ──
      await page.setViewportSize(DESKTOP);
      await page.mouse.move(0, 0);

      // «Ненавязчивость» — это CSS-медиазапрос из `TextBody.vue`. Он зависит от
      // браузера (`hover: hover`), поэтому сначала спрашиваем у страницы, действует
      // ли правило вообще: иначе тест проверял бы медиазапрос, а не поведение.
      const hiddenByDefault = await page.evaluate(() =>
        window.matchMedia('(hover: hover) and (min-width: 768px)').matches,
      );

      if (hiddenByDefault) {
        await expect
          .poll(() => opacityOf(visualButton(page, UI_TEXT)), {
            message: 'на десктопе без наведения кнопка не мешает чтению (прозрачна)',
          })
          .toBe(0);
      }

      // Клавиатура: элемент реально фокусируется, и фокус проявляет кнопку
      // (`:focus-within` у абзаца) — значит перевести абзац можно без мыши.
      await visualButton(page, UI_TEXT).focus();
      await expect
        .poll(() => visualButton(page, UI_TEXT).evaluate((el) => el === document.activeElement), {
          message: 'кнопка абзаца достижима клавиатурой (Tab)',
        })
        .toBe(true);
      await expect
        .poll(() => opacityOf(visualButton(page, UI_TEXT)), {
          message: 'фокус с клавиатуры проявляет кнопку',
        })
        .toBe(1);

      if (hiddenByDefault) {
        // Наведение на абзац — второй способ проявить кнопку на десктопе.
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.mouse.move(0, 0);
        await expect
          .poll(() => opacityOf(visualButton(page, UI_TEXT)), {
            message: 'без фокуса и наведения кнопка снова прозрачна',
          })
          .toBe(0);

        await paragraph.hover();
        await expect
          .poll(() => opacityOf(visualButton(page, UI_TEXT)), {
            message: 'наведение на абзац проявляет кнопку',
          })
          .toBe(1);
      }

      // ── Нажатие: запрос перевода и терминальное состояние под абзацем ──
      // Ответ ждём по URL: так тест одинаково проходит и с живым ключом (200),
      // и на стенде без него (503) — и нигде не ждёт «вечный» скелетон.
      const firstResponse = page.waitForResponse(
        (response) =>
          response.url().includes('/api/translate') && response.request().method() === 'POST',
        { timeout: 120_000 },
      );

      await visualButton(page, UI_TEXT).click();
      const status = (await firstResponse).status();
      expect(
        TRANSLATE_OK_OR_DEGRADED as readonly number[],
        `перевод из UI вернул ${status}`,
      ).toContain(status);

      // Спиннер снят при любом исходе: кнопка снова нажимаема (не `loading`),
      // остальной текст читается.
      await expect(visualButton(page, UI_TEXT), 'кнопка не залипла в loading').toBeEnabled({
        timeout: 30_000,
      });
      await expect(article.getByText(UI_TEXT).first(), 'текст главы остаётся читаемым').toBeVisible();

      // Блок под абзацем (`.reader-translation`) есть в трёх состояниях: скелетон,
      // готовый перевод и ошибка. Состояние различаем по содержимому: «Повторить»
      // бывает только в ошибке, `Перевод` + русский текст — только у готового.
      const retry = article.getByRole('button', { name: 'Повторить' });
      const translationBlock = article.locator('.reader-translation').first();

      if (status === 200) {
        // ── Живой ключ: перевод под абзацем, простым текстом ──
        await expect(retry, 'при 200 ошибки быть не должно').toHaveCount(0);

        await expect(translationBlock, 'перевод показан под абзацем').toBeVisible({
          timeout: 20_000,
        });
        await expect(translationBlock, 'подпись блока перевода').toContainText('Перевод');
        // Русский текст в блоке — это перевод, а не повтор оригинала.
        await expect(translationBlock.locator('p').last()).toContainText(/[А-Яа-яЁё]/, {
          timeout: 20_000,
        });
        await expect(translationBlock, 'markdown-обёрток в переводе нет').not.toContainText('```');

        // ── Клиентский кэш: скрыть → показать, без нового запроса ──
        const requestsAfterFirst = translateRequests.length;
        const hideButton = article.getByRole('button', { name: 'Скрыть перевод абзаца' });
        await expect(hideButton, 'кнопка-переключатель показывает «Скрыть»').toBeVisible({
          timeout: 15_000,
        });
        await hideButton.click();
        await expect(translationBlock, 'повторное нажатие скрывает перевод').toBeHidden({
          timeout: 15_000,
        });

        await visualButton(page, UI_TEXT).click();
        await expect(translationBlock, 'перевод возвращается тем же нажатием').toBeVisible({
          timeout: 15_000,
        });
        // Даём время уйти возможному лишнему запросу: его быть не должно.
        await page.waitForTimeout(500);
        expect(
          translateRequests.length,
          'перевод из клиентского кэша не делает нового запроса к серверу',
        ).toBe(requestsAfterFirst);
      } else {
        // ── Стенд без ключа: понятная русская ошибка и «Повторить» ──
        //
        // Ролевой локатор (`getByRole('alert')`) здесь не годится: `UAlert` в
        // Nuxt UI 4 роль не ставит (её задают руками, как в `LexemeCandidates.vue`),
        // а у `USkeleton` роль `alert` есть по умолчанию — то есть `getByRole('alert')`
        // поймал бы скелетон загрузки, а не сообщение об ошибке. Поэтому ошибку
        // опознаём по блоку перевода под абзацем и кнопке «Повторить».
        await expect(translationBlock, 'ошибка модели показывается под абзацем').toBeVisible({
          timeout: 30_000,
        });
        await expect(translationBlock, 'сообщение по-русски').toContainText(/[А-Яа-яЁё]/);
        // Код шлюза — не для экрана: пользователю нужен текст, а не `llm_unavailable`.
        await expect(translationBlock).not.toContainText('llm_unavailable');
        await expect(translationBlock).not.toContainText('500');

        // «Повторить» есть только в ошибке: скелетон нажатию не поддаётся.
        await expect(retry, 'после ошибки можно повторить').toBeEnabled({ timeout: 15_000 });

        // ── «Повторить»: запрос уходит снова и снова приходит терминальное
        // состояние; интерфейс не залипает в `loading`. ──
        const secondResponse = page.waitForResponse(
          (response) =>
            response.url().includes('/api/translate') && response.request().method() === 'POST',
          { timeout: 120_000 },
        );
        await retry.click();

        const retryStatus = (await secondResponse).status();
        expect(
          TRANSLATE_OK_OR_DEGRADED as readonly number[],
          `повтор перевода вернул ${retryStatus}`,
        ).toContain(retryStatus);

        await expect(visualButton(page, UI_TEXT), 'кнопка снова нажимаема после повтора')
          .toBeEnabled({ timeout: 30_000 });

        // Терминальное состояние, а не вечный скелетон: либо снова понятная
        // ошибка с «Повторить», либо (живой ключ ответил на повтор) перевод.
        if (retryStatus === 200) {
          await expect(translationBlock, 'после повтора показан перевод').toContainText(
            /[А-Яа-яЁё]/,
            { timeout: 20_000 },
          );
          await expect(retry, 'ошибки больше нет').toHaveCount(0);
        } else {
          await expect(
            retry,
            'после повтора снова понятная ошибка, а не вечная загрузка',
          ).toBeEnabled({ timeout: 30_000 });
        }
      }
    } finally {
      await deleteBook(token, bookId);
      // Кэш перевода для текста этого прогона — служебная строка, но она наша.
      await removeTestTranslations(MARK);
    }
  });
});

/**
 * Кнопка перевода абзаца, определённая по тексту абзаца.
 *
 * Кнопка живёт **внутри** `<p class="reader-paragraph">` в конце текста, поэтому
 * ищем её через абзац, а не глобально: в главе абзацев несколько, и глобальный
 * локатор по роли был бы неоднозначным. Подпись — `aria-label` из `TextBody.vue`
 * («Перевести абзац» / «Скрыть перевод абзаца»).
 */
function visualButton(page: Page, paragraphText: string): Locator {
  return page
    .locator('p.reader-paragraph')
    .filter({ hasText: paragraphText })
    .first()
    .locator('button[aria-label="Перевести абзац"], button[aria-label="Скрыть перевод абзаца"]')
    .first();
}
