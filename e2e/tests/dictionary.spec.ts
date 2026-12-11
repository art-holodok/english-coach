import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';

// Словарь: раздел `/dictionary` и полный CRUD слова (`tasks/todo/cards_intake_and_list.md`).
//
// Два стиля в одном файле:
//   * API (axios) — `lexemes`: ручное добавление (201), дедупликация по
//     `LOWER(text)` среди ручных слов (200 + `existing: true`), поиск по слову и
//     переводу, фильтры/сортировка, правка перевода без сброса FSRS, мягкое
//     удаление (слово и его карточки уходят из очереди и счётчиков), пределы
//     ручного ввода и закрытость без JWT;
//   * UI (браузер) — рейл «Словарь» → `/dictionary`: счётчики, форма добавления
//     (`UModal` на десктопе), `Esc` закрывает диалог, добавление слова и подсветка
//     дубликата («Это слово уже есть»), поиск с debounce, пустой результат
//     фильтра, состояние фильтров/сортировки в query-параметрах URL и его
//     переживание перезагрузкой, раскрытие детали, правка и удаление.
//
// UI-часть включается только при `E2E_USE_BROWSER=true` (`e2e/.env`): при `false`
// браузер не поднимается, и фикстура `connectedPage` сознательно бросает
// исключение (см. `e2e/fixtures.ts`). Поэтому группы UI пропускаются целиком
// через `describe.skip` — `test.skip` внутри теста не годится: фикстуры
// разрешаются ещё до проверки условия.
//
// Данные. Приложение однопользовательское, в dev-БД рядом лежат настоящие слова
// владельца, поэтому:
//   * каждый тест создаёт СВОИ слова с уникальным маркером (`RUN_ID` + имя
//     теста) — так их не спутать с реальным словарём и не задеть чужие записи;
//   * абсолютные счётчики не проверяются — только дельты (`total + 1`);
//   * в `finally` тест убирает свои слова (поиском по маркеру — даже если упал
//     до сохранения id) и возвращает `settings.cards.newPerDay`, потому что
//     лимит новых карточек он поднимает на время прогона: в dev-БД перед нашими
//     карточками стоят чужие новые, при дефолтном лимите (10) наше слово в окно
//     новых не попало бы, и проверять очередь было бы не на чем.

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

/** Уникальный хвост прогона: наши слова не пересекаются с реальным словарём. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;

/** Максимальный дневной лимит новых карточек (границы DTO — 1..200). */
const MAX_NEW_PER_DAY = 200;

/* ───────────────────────── типы ответов API ───────────────────────── */

type LexemeStatus = 'new' | 'learning' | 'mature';
type LexemeSource = 'book' | 'manual';
type CardDirection = 'word_tr' | 'tr_word';

/** Прогресс слова — сводка по его карточкам (считает сервер). */
interface LexemeProgress {
  status: LexemeStatus;
  wordTrState: string | null;
  trWordState: string | null;
  nextDueAt: string | null;
  maxIntervalDays: number;
  reviews: number;
  lastReviewedAt: string | null;
}

/** Слово в ответах API. */
interface Lexeme {
  id: number;
  text: string;
  translation: string | null;
  context: string;
  source: LexemeSource;
  sourceBookId: number | null;
  bookId: number | null;
  bookTitle: string | null;
  status: LexemeStatus;
  createdAt: string;
  progress: LexemeProgress;
  recentReviews: Array<{ reviewedAt: string; rating: string; direction: string; mode: string }>;
  /** `true` — `POST /api/lexemes` вернул уже существующую запись (HTTP 200). */
  existing?: boolean;
}

/** Ответ `GET /api/lexemes`. */
interface LexemeList {
  items: Lexeme[];
  total: number;
  counts: { total: number; new: number; learning: number; mature: number };
}

/** Карточка в очереди повторения (нужны только направление и лексема). */
interface QueueCard {
  id: number;
  direction: CardDirection;
  state: string;
  lexeme: { text: string; translation: string; context: string };
}

/** Ответ `GET /api/cards/queue`. */
interface CardsQueue {
  cards: QueueCard[];
  newPerDay: number;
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

/** `GET /api/lexemes` с уже собранной строкой query-параметров. */
async function listLexemes(token: string, qs = ''): Promise<LexemeList> {
  const res = await axios.get(`/lexemes${qs ? `?${qs}` : ''}`, { ...API, headers: authHeaders(token) });
  expect(res.status, `GET /lexemes?${qs}`).toBe(200);
  return res.data as LexemeList;
}

/** Заголовочные счётчики словаря (по всему словарю, без фильтров). */
async function counts(token: string) {
  return (await listLexemes(token, 'limit=1')).counts;
}

/** Ручное добавление слова: `201` — новое, `200` — уже было (`existing: true`). */
async function postLexeme(token: string, body: Record<string, unknown>) {
  return axios.post('/lexemes', body, { ...API, headers: authHeaders(token) });
}

async function patchLexeme(token: string, id: number, body: Record<string, unknown>) {
  return axios.patch(`/lexemes/${id}`, body, { ...API, headers: authHeaders(token) });
}

async function removeLexeme(token: string, id: number) {
  return axios.delete(`/lexemes/${id}`, { ...API, headers: authHeaders(token) });
}

async function getQueue(token: string): Promise<CardsQueue> {
  const res = await axios.get('/cards/queue', { ...API, headers: authHeaders(token) });
  expect(res.status).toBe(200);
  return res.data as CardsQueue;
}

async function getNewPerDay(token: string): Promise<number> {
  const res = await axios.get('/settings', { ...API, headers: authHeaders(token) });
  expect(res.status).toBe(200);
  return res.data.cards.newPerDay as number;
}

async function patchNewPerDay(token: string, value: number) {
  return axios.patch('/settings', { cards: { newPerDay: value } }, { ...API, headers: authHeaders(token) });
}

/**
 * Убирает слова теста по уникальному маркеру.
 *
 * Поиском, а не по сохранённым id: если тест упадёт между `POST` и проверкой, id
 * мог не сохраниться, а мусор в словаре владельца остался бы навсегда. Вместе со
 * словом исчезают и его карточки (`DELETE /lexemes/:id` удаляет их), поэтому
 * отдельной уборки карточек не нужно.
 */
async function cleanupMarked(token: string, marker: string): Promise<void> {
  const found = await listLexemes(token, `query=${encodeURIComponent(marker)}&limit=200`);
  for (const item of found.items) {
    await removeLexeme(token, item.id);
  }
}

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

/* ───────────────────────── API: ручное слово ───────────────────────── */

test.describe('Словарь lexemes: ручное добавление, дедупликация, поиск и удаление (API)', () => {
  // Один тест: шаги проверяют одно состояние записи и идут только в такой
  // последовательности (создали → сверили → нашли → удалили).
  test('ручное слово даёт две карточки, повтор в другом регистре не дублирует, поиск и удаление работают', async () => {
    test.setTimeout(60_000);

    const token = await getAdminToken();
    const originalNewPerDay = await getNewPerDay(token);
    const marker = `${RUN_ID}-api1`;

    // Чанк, а не одно слово: словарь принимает фразы («look forward to»).
    const word = `look forward to ${marker}`;
    const translation = `ждать с нетерпением ${marker}`;
    const context = `I look forward to hearing from you (${marker}).`;
    // Второе слово с тем же маркером — для сортировки и проверки счётчиков.
    const secondWord = `aardvark ${marker}`;
    const secondTranslation = `трубкозуб ${marker}`;

    try {
      // Лимит новых поднимаем на время теста: в dev-БД перед нашими новыми
      // карточками стоят чужие, и при дефолтном лимите их не было бы в очереди.
      expect((await patchNewPerDay(token, MAX_NEW_PER_DAY)).status).toBe(200);

      const before = await counts(token);

      // ── Ручное добавление: 201, источник «вручную», прогресс пустой ──
      // Пробелы по краям обрезаются — сервер хранит нормализованный вид.
      const created = await postLexeme(token, { text: `  ${word}  `, translation, context });
      expect(created.status).toBe(201);
      expect(created.data.existing).toBe(false);
      expect(typeof created.data.id).toBe('number');

      const item = created.data as Lexeme;
      expect(item).toMatchObject({
        text: word,
        translation,
        context,
        source: 'manual',
        sourceBookId: null,
        bookId: null,
        bookTitle: null,
        status: 'new',
      });
      expect(item.progress).toMatchObject({ status: 'new', reviews: 0, nextDueAt: null });
      expect(item.recentReviews).toEqual([]);

      // Счётчики: появилось одно новое слово.
      const afterCreate = await counts(token);
      expect(afterCreate.total).toBe(before.total + 1);
      expect(afterCreate.new).toBe(before.new + 1);

      // ── Слово с переводом сразу получает две карточки ──
      const queue = await getQueue(token);
      const mine = queue.cards.filter((card) => card.lexeme.text === word);
      expect(
        mine.map((card) => card.direction).sort(),
        { message: 'ручное слово с переводом должно дать ровно две карточки: word_tr и tr_word' },
      ).toEqual(['tr_word', 'word_tr']);

      for (const card of mine) {
        expect(card.state).toBe('new');
        expect(card.lexeme).toMatchObject({ text: word, translation, context });
      }

      // ── Повтор того же слова в другом регистре: 200 + `existing` ──
      const duplicate = await postLexeme(token, {
        text: word.toUpperCase(),
        translation: 'другой перевод',
        context: 'другой контекст',
      });
      expect(duplicate.status, { message: 'повтор ручного слова — 200, а не 201' }).toBe(200);
      expect(duplicate.data.existing).toBe(true);
      expect(duplicate.data.id).toBe(item.id);
      // Повтор не перезаписывает запись: перевод правят через PATCH, иначе
      // случайная повторная отправка формы затирала бы правку.
      expect(duplicate.data.translation).toBe(translation);
      expect(duplicate.data.context).toBe(context);

      const afterDuplicate = await counts(token);
      expect(afterDuplicate.total, { message: 'дубликат не должен увеличивать словарь' })
        .toBe(afterCreate.total);
      expect(afterDuplicate.new).toBe(afterCreate.new);

      // ── Поиск: по русскому переводу и по фрагменту английского ──
      const byTranslation = await listLexemes(
        token,
        `query=${encodeURIComponent(`нетерпением ${marker}`)}`,
      );
      expect(byTranslation.items.map((row) => row.id)).toContain(item.id);

      const byEnglish = await listLexemes(
        token,
        `query=${encodeURIComponent(`forward to ${marker}`)}`,
      );
      expect(byEnglish.items.map((row) => row.id)).toContain(item.id);

      // Регистр не важен и для поиска.
      const byUpperCase = await listLexemes(token, `query=${encodeURIComponent(word.toUpperCase())}`);
      expect(byUpperCase.items.map((row) => row.id)).toContain(item.id);

      // `%` в вводе — литерал, а не шаблон LIKE. Без экранирования запрос
      // `marker%` вернул бы наше слово (оно заканчивается маркером), с
      // экранированием ищется литеральная подстрока «marker%» — её нет.
      const wildcard = await listLexemes(token, `query=${encodeURIComponent(`${marker}%`)}`);
      expect(wildcard.total, { message: '`%` в поиске должен экранироваться, а не работать шаблоном' })
        .toBe(0);

      // ── Фильтры: источник и статус ──
      const manualOnly = await listLexemes(token, `query=${encodeURIComponent(marker)}&source=manual`);
      expect(manualOnly.items.every((row) => row.source === 'manual')).toBe(true);
      expect(manualOnly.items.map((row) => row.id)).toContain(item.id);

      const bookOnly = await listLexemes(token, `query=${encodeURIComponent(marker)}&source=book`);
      expect(bookOnly.total, { message: 'книжных слов с нашим маркером быть не может' }).toBe(0);

      const newOnly = await listLexemes(token, `query=${encodeURIComponent(marker)}&status=new`);
      expect(newOnly.items.map((row) => row.id)).toContain(item.id);
      expect(newOnly.items.every((row) => row.status === 'new')).toBe(true);

      const matureOnly = await listLexemes(token, `query=${encodeURIComponent(marker)}&status=mature`);
      expect(matureOnly.total, { message: 'только что добавленные слова не могут быть зрелыми' })
        .toBe(0);

      // ── Сортировка и порядок по умолчанию ──
      const second = await postLexeme(token, { text: secondWord, translation: secondTranslation });
      expect(second.status).toBe(201);
      const secondId = second.data.id as number;

      // Свежие сверху: второе добавленное слово — первое в списке.
      const byCreated = await listLexemes(token, `query=${encodeURIComponent(marker)}`);
      expect(byCreated.items[0]?.id).toBe(secondId);

      // Алфавит: «aardvark …» раньше «look forward to …».
      const byAlpha = await listLexemes(
        token,
        `query=${encodeURIComponent(marker)}&sort=alpha`,
      );
      expect(byAlpha.items.map((row) => row.text)).toEqual([secondWord, word]);

      // Сортировка по сроку повторения — список отдаётся, порядок считает SQL.
      const byDue = await listLexemes(token, `query=${encodeURIComponent(marker)}&sort=due`);
      expect(byDue.items.map((row) => row.id).sort()).toEqual([item.id, secondId].sort());

      // ── Удаление: слово и его карточки уходят из очереди и счётчиков ──
      const beforeDeleteQueue = await getQueue(token);
      expect(
        beforeDeleteQueue.cards.some((card) => card.lexeme.text === word),
        { message: 'перед удалением обе карточки должны быть в очереди' },
      ).toBe(true);

      const removed = await removeLexeme(token, item.id);
      expect(removed.status).toBe(200);
      expect(removed.data).toEqual({ ok: true });

      const afterDeleteQueue = await getQueue(token);
      expect(
        afterDeleteQueue.cards.filter((card) => card.lexeme.text === word),
        { message: 'карточки удалённого слова не должны попадать в очередь' },
      ).toHaveLength(0);

      const afterDelete = await counts(token);
      expect(afterDelete.total, { message: 'удалённое слово уходит из счётчика «всего»' })
        .toBe(afterCreate.total);
      expect(afterDelete.new).toBe(afterCreate.new);

      const gone = await listLexemes(token, `query=${encodeURIComponent(word)}`);
      expect(gone.items.map((row) => row.id)).not.toContain(item.id);
      expect(gone.total).toBe(0);

      // Повторное удаление — 404, а не тихий успех и не 500.
      const secondDelete = await removeLexeme(token, item.id);
      expect(secondDelete.status).toBe(404);
      expect(secondDelete.data.code).toBe('lexeme_not_found');
    } finally {
      await cleanupMarked(token, marker);
      await patchNewPerDay(token, originalNewPerDay);
    }
  });
});

test.describe('Словарь lexemes: правка перевода и неприкосновенность FSRS (API)', () => {
  test('PATCH меняет перевод в карточках и не сбрасывает FSRS-состояние', async () => {
    test.setTimeout(60_000);

    const token = await getAdminToken();
    const originalNewPerDay = await getNewPerDay(token);
    const marker = `${RUN_ID}-api2`;

    const word = `patch target ${marker}`;
    const translation = `исходный перевод ${marker}`;
    const context = `First context sentence (${marker}).`;
    const newTranslation = `исправленный перевод ${marker}`;
    const newContext = `Fixed context sentence (${marker}).`;

    try {
      expect((await patchNewPerDay(token, MAX_NEW_PER_DAY)).status).toBe(200);

      const created = await postLexeme(token, { text: word, translation, context });
      expect(created.status).toBe(201);
      const id = created.data.id as number;

      // Оцениваем одну карточку: у слова появляется FSRS-состояние, которое
      // правка перевода обязана сохранить. Лимит новых поднят до максимума,
      // иначе наши (самые свежие) карточки в окно новых не попали бы.
      const queue = await getQueue(token);
      const wordTr = queue.cards.find(
        (card) => card.lexeme.text === word && card.direction === 'word_tr',
      );
      expect(wordTr, { message: 'карточка word_tr должна быть в очереди' }).toBeTruthy();

      const reviewed = await axios.post(
        '/reviews',
        { cardId: wordTr!.id, rating: 'good', mode: 'self' },
        { ...API, headers: authHeaders(token) },
      );
      expect(reviewed.status).toBe(201);
      expect(reviewed.data.duplicate).toBe(false);

      const beforePatch = (await listLexemes(token, `query=${encodeURIComponent(marker)}`))
        .items[0];
      expect(beforePatch.id).toBe(id);
      expect(beforePatch.progress.reviews).toBe(1);
      expect(beforePatch.progress.wordTrState).not.toBe('new');
      expect(beforePatch.progress.nextDueAt).not.toBeNull();
      // Оценка есть, интервал короче зрелого — слово «в повторении».
      expect(beforePatch.status).toBe('learning');

      // ── Правка перевода и контекста ──
      const patched = await patchLexeme(token, id, {
        translation: newTranslation,
        context: newContext,
      });
      expect(patched.status).toBe(200);

      const updated = patched.data as Lexeme;
      expect(updated).toMatchObject({
        id,
        text: word, // слово — identity записи, оно не меняется
        translation: newTranslation,
        context: newContext,
      });

      // FSRS-состояние и история оценок на месте: карточки не пересоздавались.
      expect(updated.progress).toMatchObject({
        reviews: beforePatch.progress.reviews,
        wordTrState: beforePatch.progress.wordTrState,
        nextDueAt: beforePatch.progress.nextDueAt,
        maxIntervalDays: beforePatch.progress.maxIntervalDays,
        status: beforePatch.progress.status,
      });
      expect(updated.recentReviews).toHaveLength(1);
      expect(updated.recentReviews[0]?.rating).toBe('good');

      // ── Карточки отдают новый перевод ──
      // Лицо/оборот считаются из лексемы при каждой выдаче, поэтому правка видна
      // сразу: вторая (ещё новая) карточка в очереди уже с новым переводом.
      const queueAfter = await getQueue(token);
      const trWord = queueAfter.cards.find(
        (card) => card.lexeme.text === word && card.direction === 'tr_word',
      );
      expect(trWord, { message: 'вторая карточка слова должна остаться в очереди' }).toBeTruthy();
      expect(trWord!.lexeme.translation).toBe(newTranslation);
      expect(trWord!.lexeme.context).toBe(newContext);

      // Оценённая карточка не вернулась в «новые»: её нет в очереди, пока не
      // наступил срок (FSRS не сброшен правкой).
      expect(queueAfter.cards.map((card) => card.id)).not.toContain(wordTr!.id);

      // ── `text` неизменяем, пустая правка — ошибка ──
      const withText = await patchLexeme(token, id, { text: 'renamed', translation: 'x' });
      expect(withText.status, { message: 'переименование через PATCH запрещено' }).toBe(400);

      const nothing = await patchLexeme(token, id, {});
      expect(nothing.status).toBe(400);
      expect(nothing.data.code).toBe('nothing_to_update');

      const emptyTranslation = await patchLexeme(token, id, { translation: '   ' });
      expect(emptyTranslation.status).toBe(400);

      // Несуществующее слово — 404.
      const unknown = await patchLexeme(token, 999_999, { translation: 'x' });
      expect(unknown.status).toBe(404);
      expect(unknown.data.code).toBe('lexeme_not_found');

      // Правка ничего не сломала: перевод остался новым.
      const after = (await listLexemes(token, `query=${encodeURIComponent(marker)}`)).items[0];
      expect(after.translation).toBe(newTranslation);
    } finally {
      await cleanupMarked(token, marker);
      await patchNewPerDay(token, originalNewPerDay);
    }
  });
});

test.describe('Словарь lexemes: валидация ручного ввода и закрытость (API)', () => {
  test('пределы ручного ввода, коды ошибок и 401 без JWT', async () => {
    // Без JWT закрыты и чтение, и запись: словарь — личные данные.
    expect((await axios.get('/lexemes', API)).status).toBe(401);
    expect(
      (await axios.post('/lexemes', { text: 'x', translation: 'y' }, API)).status,
    ).toBe(401);
    expect((await axios.patch('/lexemes/1', { translation: 'y' }, API)).status).toBe(401);
    expect((await axios.delete('/lexemes/1', API)).status).toBe(401);

    const token = await getAdminToken();
    const marker = `${RUN_ID}-api3`;
    const before = await counts(token);

    try {
      // Перевод обязателен: без него нечего спрашивать (ручной режим).
      const noTranslation = await postLexeme(token, { text: `no translation ${marker}` });
      expect(noTranslation.status).toBe(400);
      expect(noTranslation.data.code).toBe('invalid_lexeme');

      const blankTranslation = await postLexeme(token, {
        text: `blank translation ${marker}`,
        translation: '   ',
      });
      expect(blankTranslation.status).toBe(400);

      const emptyText = await postLexeme(token, { text: '   ', translation: 'перевод' });
      expect(emptyText.status).toBe(400);

      // Пределы: слово/фраза ≤ 120, перевод и контекст ≤ 400.
      const longText = await postLexeme(token, {
        text: `w${'o'.repeat(120)}`,
        translation: 'перевод',
      });
      expect(longText.status, { message: 'слово длиннее 120 символов — 400' }).toBe(400);

      const longTranslation = await postLexeme(token, {
        text: `long translation ${marker}`,
        translation: 'п'.repeat(401),
      });
      expect(longTranslation.status, { message: 'перевод длиннее 400 символов — 400' }).toBe(400);

      const longContext = await postLexeme(token, {
        text: `long context ${marker}`,
        translation: 'перевод',
        context: 'c'.repeat(401),
      });
      expect(longContext.status, { message: 'контекст длиннее 400 символов — 400' }).toBe(400);

      // Неверные значения фильтров — 400 валидации, а не «тихо проигнорировали».
      for (const query of ['status=bogus', 'source=bogus', 'sort=bogus', 'limit=500', 'offset=-1']) {
        const res = await axios.get(`/lexemes?${query}`, { ...API, headers: authHeaders(token) });
        expect(res.status, { message: `GET /lexemes?${query} должен быть отклонён` }).toBe(400);
      }

      // Ни один отклонённый запрос не создал запись.
      const after = await counts(token);
      expect(after.total).toBe(before.total);
      expect(after.new).toBe(before.new);
    } finally {
      await cleanupMarked(token, marker);
    }
  });
});

/* ───────────────────────── UI: раздел /dictionary ───────────────────────── */

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/**
 * Счётчик заголовка под его подписью (та же разметка, что в `basic.spec.ts`).
 *
 * Блок счётчиков помечен `aria-label="Счётчики словаря"`, подпись и число —
 * соседние `<p>`, поэтому идём от подписи к следующему `<p>`. Классы не
 * используем: они меняются при редизайне.
 */
function counterValue(page: Page, label: string) {
  return page
    .locator('[aria-label="Счётчики словаря"]')
    .getByText(label, { exact: true })
    .locator('xpath=following-sibling::p[1]');
}

/**
 * Строки словаря — `listitem` внутри `main`.
 *
 * Область важна: тосты Nuxt UI — тоже `<li>` и лежат в регионе уведомлений
 * (`Notifications (F8)`) вне `main`. Без этой границы строка словаря и тост
 * «Добавлено в словарь» совпадают по тексту и ломают строгий режим локатора.
 */
function lexemeRows(page: Page) {
  return page.getByRole('main').getByRole('listitem');
}

/** Строка конкретного слова (маркер уникален — совпадение одно). */
function lexemeRow(page: Page, text: string) {
  return lexemeRows(page).filter({ hasText: text });
}

/**
 * Диалог страницы — по доступному имени (заголовку), а не по одной роли.
 *
 * `getByRole('dialog')` без имени в dev-режиме ловит ещё и панель онбординга
 * Nuxt DevTools (`.devframes-onboard-panel` с `role="dialog"`): она появляется
 * в DOM сама и перекрывает выборку, хотя к продукту отношения не имеет. Заголовки
 * диалогов словаря уникальны («Добавить слово» / «Изменить слово» / «Удалить
 * слово?»), поэтому имя — надёжный признак «нашего» диалога.
 */
function pageDialog(page: Page, name: string) {
  return page.getByRole('dialog', { name });
}

uiDescribe('Раздел «Словарь» /dictionary (UI)', () => {
  test('рейл ведёт в словарь, форма добавляет слово, поиск и пустой результат работают', async ({
    connectedPage,
  }) => {
    // Экран делает несколько последовательных запросов (список, добавление,
    // поиск с debounce) — даём запас по времени.
    test.setTimeout(120_000);

    const page = connectedPage;
    const token = await getAdminToken();
    const originalNewPerDay = await getNewPerDay(token);
    const marker = `${RUN_ID}-ui1`;

    const word = `look forward to ${marker}`;
    const translation = `ждать с нетерпением ${marker}`;
    const context = `I look forward to hearing from you (${marker}).`;

    try {
      // Карточки слова проверяем в очереди — лимит новых поднимаем на время теста.
      expect((await patchNewPerDay(token, MAX_NEW_PER_DAY)).status).toBe(200);

      await loginInBrowser(page);

      // Вход администратора приземляет на `/admin` — у админки свой лейаут без
      // рейла разделов (`pages/login.vue` → `navigateTo('/admin')`). Рейл живёт
      // в лейауте приложения, поэтому сначала идём в приложение.
      await page.goto(`${BASE_URL}/`);
      await waitForHydration(page);

      // ── Пункт «Словарь» в рейле открывает раздел ──
      const rail = page.getByRole('navigation', { name: 'Разделы приложения' });
      const dictionaryLink = rail.getByRole('link', { name: 'Словарь', exact: true });
      await expect(dictionaryLink, { message: 'в рейле должен быть активный пункт «Словарь»' })
        .toBeVisible({ timeout: 15_000 });
      await dictionaryLink.click();
      await page.waitForURL(/\/dictionary$/, { timeout: 15_000 });
      // Заголовок раздела визуально скрыт (`sr-only`, `section_remove_visible_title.md`),
      // поэтому `toBeVisible()` здесь не годится: проверяем наличие и текст `h1`,
      // а готовность экрана ловим по кнопке действия — описание живёт подсказкой
      // в шапке оболочки (`app-nav.ts`), в контенте его нет.
      await expect(page.getByRole('heading', { level: 1, name: 'Словарь' })).toHaveText(
        'Словарь',
        { timeout: 15_000 },
      );
      await expect(
        page.getByRole('main').getByRole('button', { name: 'Добавить слово' }),
        'кнопка раздела «Словарь» отрисована',
      ).toBeVisible({ timeout: 15_000 });
      await waitForHydration(page);

      // ── Заголовочные счётчики: всего / новые / в повторении / освоенные ──
      const countsOnScreen = await counts(token);
      await expect(counterValue(page, 'Всего')).toHaveText(String(countsOnScreen.total), {
        timeout: 20_000,
      });
      await expect(counterValue(page, 'Новые')).toHaveText(String(countsOnScreen.new));
      await expect(counterValue(page, 'В повторении')).toHaveText(String(countsOnScreen.learning));
      await expect(counterValue(page, 'Освоенные')).toHaveText(String(countsOnScreen.mature));

      // ── Форма добавления: Esc закрывает диалог ──
      const addButton = page.getByRole('button', { name: 'Добавить слово' }).first();
      await addButton.click();

      const dialog = pageDialog(page, 'Добавить слово');
      await expect(dialog).toBeVisible({ timeout: 10_000 });
      // Форма в диалоге — три поля: слово, перевод, контекст.
      await expect(dialog.getByPlaceholder('look forward to', { exact: true })).toBeVisible();
      await expect(dialog.getByPlaceholder('ждать с нетерпением', { exact: true })).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(dialog, { message: 'Esc должен закрывать форму добавления' }).toBeHidden({
        timeout: 10_000,
      });

      // ── Добавление слова через форму ──
      await addButton.click();
      await expect(dialog).toBeVisible({ timeout: 10_000 });

      await dialog.getByPlaceholder('look forward to', { exact: true }).fill(word);
      await dialog.getByPlaceholder('ждать с нетерпением', { exact: true }).fill(translation);
      await dialog.getByPlaceholder('I look forward to hearing from you.', { exact: true }).fill(context);
      await dialog.getByRole('button', { name: 'Добавить слово' }).click();

      await expect(dialog).toBeHidden({ timeout: 20_000 });
      await expect(page.getByText('Добавлено в словарь', { exact: true })).toBeVisible({
        timeout: 10_000,
      });

      // ── Слово в списке: перевод, источник «Вручную», бейдж «Новое» ──
      const row = lexemeRow(page, word);
      await expect(row).toBeVisible({ timeout: 20_000 });
      await expect(row).toContainText(translation);
      await expect(row).toContainText('Вручную');
      await expect(row).toContainText('Новое');

      // После добавления строка раскрыта: контекст целиком в детали.
      await expect(row).toContainText('Контекст');
      await expect(row).toContainText(context);

      // Счётчик «Всего» вырос на единицу.
      await expect(counterValue(page, 'Всего')).toHaveText(String(countsOnScreen.total + 1));

      // ── API подтверждает то же самое: слово и две карточки ──
      const apiList = await listLexemes(token, `query=${encodeURIComponent(marker)}`);
      expect(apiList.total).toBe(1);
      expect(apiList.items[0]).toMatchObject({ text: word, translation, context, source: 'manual' });

      const queue = await getQueue(token);
      expect(
        queue.cards
          .filter((card) => card.lexeme.text === word)
          .map((card) => card.direction)
          .sort(),
        { message: 'добавленное вручную слово должно получить две карточки' },
      ).toEqual(['tr_word', 'word_tr']);

      // ── Повтор того же слова в другом регистре: «Это слово уже есть» ──
      // Форма не плодит дубликаты: сервер отвечает 200 + `existing`, экран
      // открывает существующую запись и подсвечивает её.
      await addButton.click();
      await expect(dialog).toBeVisible({ timeout: 10_000 });
      await dialog.getByPlaceholder('look forward to', { exact: true }).fill(word.toUpperCase());
      await dialog.getByPlaceholder('ждать с нетерпением', { exact: true }).fill(`${translation} (повтор)`);
      await dialog.getByRole('button', { name: 'Добавить слово' }).click();

      await expect(dialog).toBeHidden({ timeout: 20_000 });
      await expect(page.getByText('Это слово уже есть', { exact: true })).toBeVisible({
        timeout: 10_000,
      });
      await expect(row).toContainText('Это слово уже есть в словаре');

      // Дубликата нет: по маркеру в словаре одна запись, перевод не перезаписан.
      const afterDuplicate = await listLexemes(token, `query=${encodeURIComponent(marker)}`);
      expect(afterDuplicate.total).toBe(1);
      expect(afterDuplicate.items[0]?.translation).toBe(translation);

      // ── Поиск по русскому переводу (debounce) ──
      const search = page.getByLabel('Поиск по словарю');
      await search.fill(`нетерпением ${marker}`);
      // Debounce ~250 мс: дожидаемся, пока запрос уйдёт в URL и список сузится.
      await expect(page).toHaveURL(/[?&]q=/, { timeout: 10_000 });
      await expect(row).toBeVisible({ timeout: 20_000 });

      // ── Поиск по фрагменту английского ──
      await search.fill(`forward to ${marker}`);
      await expect(page).toHaveURL(/q=forward/, { timeout: 10_000 });
      await expect(row).toBeVisible({ timeout: 20_000 });

      // ── Пустой результат фильтра: текст + «Сбросить фильтры» ──
      await search.fill(`ничего-такого-нет-${marker}`);
      await expect(page.getByText('Ничего не найдено')).toBeVisible({ timeout: 20_000 });
      const resetButton = page
        .getByRole('button', { name: 'Сбросить фильтры' })
        .first();
      await expect(resetButton).toBeVisible();

      await resetButton.click();
      // Сброс чистит query-параметры и возвращает весь список.
      await expect(page).not.toHaveURL(/[?&]q=/, { timeout: 10_000 });
      await expect(row).toBeVisible({ timeout: 20_000 });
    } finally {
      await cleanupMarked(token, marker);
      await patchNewPerDay(token, originalNewPerDay);
    }
  });

  test('фильтры и сортировка живут в URL и переживают перезагрузку; деталь, правка и удаление работают', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;
    const token = await getAdminToken();
    const originalNewPerDay = await getNewPerDay(token);
    const marker = `${RUN_ID}-ui2`;

    // Алфавит и порядок создания намеренно разные: так видно, что `sort`
    // действительно применяется, а не совпадает со «свежими сверху».
    const firstWord = `aardvark ${marker}`;
    const lastWord = `zebra ${marker}`;
    const firstTranslation = `трубкозуб ${marker}`;
    const lastTranslation = `зебра ${marker}`;
    const editedTranslation = `зебра, исправлено ${marker}`;
    const context = `Zebra crossing sentence (${marker}).`;

    let firstId: number | undefined;
    let lastId: number | undefined;

    try {
      expect((await patchNewPerDay(token, MAX_NEW_PER_DAY)).status).toBe(200);

      const first = await postLexeme(token, { text: firstWord, translation: firstTranslation });
      expect(first.status).toBe(201);
      firstId = first.data.id as number;

      const last = await postLexeme(token, {
        text: lastWord,
        translation: lastTranslation,
        context,
      });
      expect(last.status).toBe(201);
      lastId = last.data.id as number;

      // Карточки второго слова нужны для проверки очереди после удаления.
      const queueBefore = await getQueue(token);
      expect(
        queueBefore.cards.filter((card) => card.lexeme.text === lastWord),
        { message: 'перед удалением карточки слова должны быть в очереди' },
      ).toHaveLength(2);

      await loginInBrowser(page);

      // ── Состояние фильтров из URL: поиск + источник + статус + сортировка ──
      const filterUrl =
        `${BASE_URL}/dictionary?q=${encodeURIComponent(marker)}&source=manual&status=new&sort=alpha`;
      await page.goto(filterUrl);
      await waitForHydration(page);

      const rows = lexemeRows(page);
      await expect(rows, { message: 'по маркеру должны найтись ровно два наших слова' })
        .toHaveCount(2, { timeout: 20_000 });

      // Сортировка по алфавиту: «aardvark …» раньше «zebra …».
      await expect(rows.nth(0)).toContainText(firstWord);
      await expect(rows.nth(1)).toContainText(lastWord);

      // Фильтры применились: ручные слова в статусе «Новое».
      await expect(rows.nth(0)).toContainText('Вручную');
      await expect(rows.nth(0)).toContainText('Новое');
      await expect(page.getByText('Найдено: 2')).toBeVisible();

      // Поле поиска заполнено из URL — состояние шарится ссылкой.
      await expect(page.getByLabel('Поиск по словарю')).toHaveValue(marker);

      // ── Перезагрузка не сбрасывает фильтры и сортировку ──
      await page.reload();
      await waitForHydration(page);

      await expect(page).toHaveURL(filterUrl);
      await expect(page.getByLabel('Поиск по словарю')).toHaveValue(marker);
      await expect(rows).toHaveCount(2, { timeout: 20_000 });
      await expect(rows.nth(0)).toContainText(firstWord);
      await expect(rows.nth(1)).toContainText(lastWord);

      // ── `sort=created` — свежие сверху: порядок меняется местами ──
      await page.goto(
        `${BASE_URL}/dictionary?q=${encodeURIComponent(marker)}&source=manual&status=new&sort=created`,
      );
      await waitForHydration(page);
      await expect(rows).toHaveCount(2, { timeout: 20_000 });
      await expect(rows.nth(0)).toContainText(lastWord);
      await expect(rows.nth(1)).toContainText(firstWord);

      // ── Раскрытие детали строки ──
      const lastRow = lexemeRow(page, lastWord);
      const rowToggle = lastRow.getByRole('button').first();

      // Клик по строке повторяем, пока она не раскроется.
      //
      // Почему не один клик: `waitForHydration` ждёт корень приложения
      // (`#__nuxt.__vue_app__`), а страница под `<Suspense>` (асинхронный setup
      // с `await useAsyncData`) гидрируется позже корня — SSR-разметка строки уже
      // в DOM, обработчика на кнопке ещё нет, и первый клик после `goto`
      // выполняется «в пустоту» (клик прошёл, `aria-expanded` остался `false`).
      // Инвариант не ослаблен: деталь обязана раскрыться и показать контекст,
      // просто гонимся не за гидрацией, а за состоянием кнопки.
      await expect(async () => {
        if ((await rowToggle.getAttribute('aria-expanded')) !== 'true') {
          await rowToggle.click();
        }
        await expect(rowToggle).toHaveAttribute('aria-expanded', 'true', { timeout: 2_000 });
      }).toPass({ timeout: 20_000 });

      await expect(lastRow).toContainText('Контекст');
      await expect(lastRow).toContainText(context);
      await expect(lastRow).toContainText('Источник');
      await expect(lastRow.getByRole('button', { name: 'Изменить' })).toBeVisible();
      await expect(lastRow.getByRole('button', { name: 'Удалить' })).toBeVisible();

      // ── Правка перевода: слово показано текстом, меняется только перевод ──
      await lastRow.getByRole('button', { name: 'Изменить' }).click();
      const editDialog = pageDialog(page, 'Изменить слово');
      await expect(editDialog).toBeVisible({ timeout: 10_000 });
      await expect(editDialog.getByText(lastWord)).toBeVisible();

      const translationField = editDialog.getByPlaceholder('ждать с нетерпением', { exact: true });
      await expect(translationField).toHaveValue(lastTranslation);
      await translationField.fill(editedTranslation);
      await editDialog.getByRole('button', { name: 'Сохранить' }).click();

      await expect(editDialog).toBeHidden({ timeout: 20_000 });
      await expect(page.getByText('Сохранено', { exact: true })).toBeVisible({ timeout: 10_000 });
      // Новый перевод виден в строке сразу, без перезагрузки.
      await expect(lastRow).toContainText(editedTranslation);

      // API: перевод сохранён, карточка отдаёт его же.
      const afterEdit = await listLexemes(token, `query=${encodeURIComponent(lastWord)}`);
      expect(afterEdit.items[0]?.translation).toBe(editedTranslation);

      // ── Удаление с подтверждением ──
      await lastRow.getByRole('button', { name: 'Удалить' }).click();
      const confirmDialog = pageDialog(page, 'Удалить слово?');
      await expect(confirmDialog).toBeVisible({ timeout: 10_000 });
      await expect(confirmDialog).toContainText('Удалить слово?');

      await confirmDialog.getByRole('button', { name: 'Удалить' }).click();
      await expect(confirmDialog).toBeHidden({ timeout: 20_000 });
      await expect(page.getByText('Удалено', { exact: true })).toBeVisible({ timeout: 10_000 });

      // Строки больше нет ни в списке, ни в API, ни в очереди.
      await expect(lexemeRow(page, lastWord)).toHaveCount(0, { timeout: 20_000 });
      await expect(rows).toHaveCount(1, { timeout: 20_000 });
      await expect(rows.nth(0)).toContainText(firstWord);

      const gone = await listLexemes(token, `query=${encodeURIComponent(lastWord)}`);
      expect(gone.total).toBe(0);

      const queueAfter = await getQueue(token);
      expect(
        queueAfter.cards.filter((card) => card.lexeme.text === lastWord),
        { message: 'карточки удалённого слова не должны оставаться в очереди' },
      ).toHaveLength(0);
    } finally {
      if (lastId) await removeLexeme(token, lastId);
      if (firstId) await removeLexeme(token, firstId);
      await cleanupMarked(token, marker);
      await patchNewPerDay(token, originalNewPerDay);
    }
  });
});
