import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';
import { buildEpubBook } from './helpers/book-fixtures';

// Карточки, часть 1: FSRS и экран повторения (`tasks/todo/cards_srs_review.md`).
//
// Два стиля в одном файле:
//   * API (axios) — `cards`/`reviews`/`settings`: две карточки на слово, оценка
//     FSRS, окно идемпотентности, дневной лимит новых, негативные коды;
//   * UI (браузер) — экран `/cards`: карточка, «Показать ответ», четыре кнопки
//     с интервалами, режим «С выбором» с разбором, настройка лимита, а также
//     сегмент режима «Самооценка / С выбором / Своими словами / Упражнения»
//     (`03_cards_production_review_ui.md`, `tasks/todo/10.1_primitive_exercises_to_cards.md`):
//     четыре кнопки, зона ≥ 36×36, выбор в cookie `cards-mode` и SSR без прыжка.
//     Сам продуктивный режим (поле ответа, разбор модели, лимит дня, деградация) —
//     в `cards-production-ui.spec.ts`, поток упражнений — в `exercises-ui.spec.ts`.
//
// UI-часть включается только при `E2E_USE_BROWSER=true` (`e2e/.env`): при `false`
// браузер не поднимается, и фикстура `connectedPage` сознательно бросает
// исключение (см. `e2e/fixtures.ts`). Поэтому группа пропускается целиком через
// `describe.skip` — `test.skip` внутри теста не годится: фикстуры разрешаются
// ещё до проверки условия.
//
// Данные. Приложение однопользовательское, и очередь карточек общая: в dev-БД
// рядом с нашими словами лежат реальные лексемы владельца, их карточки тоже
// попадают в `queue` (и в счётчики `due`/`newRemaining`/`done`). Поэтому:
//   * каждая спека загружает СВОЮ книгу и создаёт СВОИ лексемы (уникальный
//     `RUN_ID` в тексте/переводе), а в `finally` удаляет их и возвращает
//     `settings.cards.newPerDay` к тому значению, что было до теста;
//   * абсолютные счётчики не проверяются — только дельты и «не больше лимита»;
//   * дневной лимит новых поднимается до 200 на время теста: новые карточки
//     выдаются в порядке `createdAt`, наше слово — самое свежее, поэтому при
//     дефолтном лимите (10) оно в окно новых просто не попало бы;
//   * UI-тест сверяет экран с очередью из API (`cards[0]`), а не с «нашей»
//     карточкой: в dev-БД первыми стоят чужие новые карточки. Само состояние
//     FSRS (`srs_json`/`due_at`) — производные данные, которые обновляет
//     автоматика (`30-ai-and-agents.md`), но чужих лексем тест не создаёт и не
//     удаляет, а настроек после себя не оставляет.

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
const uniqueTitle = (kind: string) => `E2E Cards ${kind} ${RUN_ID}`;

/** Слово, перевод и контекст теста — уникальны, чтобы не спутать с чужими. */
const wordFor = (kind: string) => `e2e-cards-${kind}-${RUN_ID}`;
const translationFor = (kind: string) => `повторение ${kind} ${RUN_ID}`;
const CONTEXT = 'The e2e cards spec keeps this sentence for the word context.';

/** Окно идемпотентности на бэкенде (`REVIEW_DEDUP_WINDOW_MS` в `cards.service.ts`). */
const DEDUP_WINDOW_MS = 5_000;

/** Максимальный дневной лимит новых карточек (границы DTO — 1..200). */
const MAX_NEW_PER_DAY = 200;

/** ISO-время → миллисекунды (в ответах API даты — ISO-строки UTC). */
const at = (iso: string | null | undefined) => Date.parse(String(iso));

const HOUR_MS = 60 * 60 * 1000;

/* ───────────────────────── типы ответов API ───────────────────────── */

/** Интервал для кнопки оценки (считает сервер, `srs.ts`). */
interface CardOption {
  rating: 'again' | 'hard' | 'good' | 'easy';
  dueAt: string;
  label: string;
  scheduledDays: number;
}

/** Карточка в очереди повторения. */
interface QueueCard {
  id: number;
  direction: 'word_tr' | 'tr_word';
  state: string;
  lexeme: { text: string; translation: string; context: string };
  choices: string[] | null;
  options: CardOption[];
}

/** Счётчики дня. */
interface DayCounters {
  due: number;
  newTotal: number;
  newRemaining: number;
  done: number;
  newPerDay: number;
  /** Дневной лимит продуктивных карточек (`0` — выключено). */
  productionPerDay: number;
  /** Сколько продуктивных карточек ещё можно оценить сегодня. */
  productionRemaining: number;
}

/** Ответ `GET /api/cards/queue`. */
interface CardsQueue extends DayCounters {
  nextDueAt: string | null;
  cards: QueueCard[];
}

/** Ответ `POST /api/reviews`. */
interface ReviewResponse {
  card: { id: number; direction: string; state: string; dueAt: string | null };
  review: { id: number; rating: string; mode: string; reviewedAt: string; elapsedDays: number };
  duplicate: boolean;
  counters: DayCounters;
}

/**
 * Ответ `GET/PATCH /api/settings`: полный объект настроек (`cards`, `chat`,
 * `drills`). Спека карточек правит и проверяет только раздел `cards` — остальные
 * разделы принадлежат другим спекам (`progress-drills.spec.ts`).
 */
interface AppSettings {
  cards: { newPerDay: number; productionPerDay: number };
  chat: { coaching: boolean };
  drills: { last: Record<string, string> };
}

/** Слово из словаря (нужно только `id`: по `sourceBookId` убираем за собой). */
interface LexemeItem {
  id: number;
  text: string;
  sourceBookId: number;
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
 * FormData/Blob — нативные (Node 18+); axios 1.x сам ставит boundary, поэтому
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
 * Удаляем по `sourceBookId`, а не по сохранённым id: если тест упадёт между
 * `POST` и проверкой, id мог не сохраниться, а мусор в словаре остался бы
 * навсегда. Вместе с лексемой из очереди пропадают и её карточки (очередь
 * джойнит `lexemes` и отбрасывает удалённые), поэтому отдельной уборки карточек
 * не нужно.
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

/** Слово в словарь: `201` — новая строка, `200` — уже была (идемпотентный POST). */
async function createLexeme(
  token: string,
  payload: { text: string; translation: string; context: string; sourceBookId: number; sourceOffset: number },
) {
  return axios.post(
    '/lexemes',
    { ...payload, sourceChapterIndex: 0 },
    { ...API, headers: authHeaders(token) },
  );
}

async function getQueue(token: string): Promise<CardsQueue> {
  const res = await axios.get('/cards/queue', { ...API, headers: authHeaders(token) });
  expect(res.status).toBe(200);
  return res.data as CardsQueue;
}

async function getSettings(token: string): Promise<AppSettings> {
  const res = await axios.get('/settings', { ...API, headers: authHeaders(token) });
  expect(res.status).toBe(200);
  return res.data as AppSettings;
}

/** Текущий дневной лимит новых карточек — его тест возвращает в `finally`. */
async function getNewPerDay(token: string): Promise<number> {
  return (await getSettings(token)).cards.newPerDay;
}

async function patchNewPerDay(token: string, value: number) {
  return axios.patch(
    '/settings',
    { cards: { newPerDay: value } },
    { ...API, headers: authHeaders(token) },
  );
}

async function postReview(
  token: string,
  body: { cardId: number; rating: string; mode?: string },
) {
  return axios.post('/reviews', body, { ...API, headers: authHeaders(token) });
}

/** Пауза: окно идемпотентности считается по времени, без неё `again` был бы дублем. */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/* ───────────────────────── API: карточки, оценки, лимит ───────────────────────── */

test.describe('Карточки и повторения (API)', () => {
  // Один тест: шаги проверяют одно состояние записи и идут только в такой
  // последовательности (слово → две карточки → оценка → дубль → `again` →
  // лимит → удаление → коды ошибок).
  test('слово получает две карточки, оценка идемпотентна, лимит новых и удаление работают', async () => {
    // Загрузка книги и ожидание окна идемпотентности (5 с) — больше дефолтных 30 с.
    test.setTimeout(60_000);

    const token = await getAdminToken();
    const originalNewPerDay = await getNewPerDay(token);
    const title = uniqueTitle('API');
    const word = wordFor('api');
    const translation = translationFor('api');

    let bookId: number | undefined;

    try {
      // ── Книга-источник: слово должно ссылаться на существующую книгу ──
      const book = await uploadBook(token, 'e2e-cards.epub', buildEpubBook({ title }));
      expect(book.status).toBe(201);
      bookId = book.data.id as number;

      // Лимит новых поднимаем на время теста: в dev-БД перед нашей карточкой
      // стоят чужие новые, и при дефолтном лимите наше слово в окно не попадёт.
      expect((await patchNewPerDay(token, MAX_NEW_PER_DAY)).status).toBe(200);

      // ── Слово с переводом → сразу две карточки (word → перевод и обратно) ──
      const lexeme = await createLexeme(token, {
        text: word,
        translation,
        context: CONTEXT,
        sourceBookId: bookId,
        sourceOffset: 4,
      });
      expect(lexeme.status).toBe(201);
      expect(typeof lexeme.data.id).toBe('number');

      const queue = await getQueue(token);
      expect(typeof queue.done).toBe('number');
      expect(queue.nextDueAt === null || typeof queue.nextDueAt === 'string').toBe(true);

      const mine = queue.cards.filter((card) => card.lexeme.text === word);
      expect(
        mine.map((card) => card.direction).sort(),
        { message: 'слово с переводом должно дать ровно две карточки: word_tr и tr_word' },
      ).toEqual(['tr_word', 'word_tr']);

      for (const card of mine) {
        // Лексема целиком (слово, перевод, предложение-контекст) и состояние FSRS.
        expect(card.lexeme).toMatchObject({ text: word, translation, context: CONTEXT });
        expect(card.state).toBe('new');
        expect(typeof card.id).toBe('number');

        // Четыре кнопки оценки с готовыми интервалами — считает сервер.
        expect(card.options.map((option) => option.rating).sort()).toEqual([
          'again',
          'easy',
          'good',
          'hard',
        ]);
        for (const option of card.options) {
          expect(option.label).toMatch(/^(меньше минуты|через )/);
          expect(typeof option.scheduledDays).toBe('number');
          expect(at(option.dueAt)).toBeGreaterThan(Date.now() - 60_000);
        }

        // Варианты ответа: либо четыре (правильный + 3 дистрактора), либо null,
        // если дистракторов не хватило. Пять вариантов или дубль — ошибка.
        if (card.choices !== null) {
          expect(card.choices).toHaveLength(4);
          expect(card.choices).toContain(translation);
          expect(new Set(card.choices).size).toBe(4);
          expect(card.choices.every((choice) => choice.trim().length > 0)).toBe(true);
        }
      }

      const wordTr = mine.find((card) => card.direction === 'word_tr')!;
      const trWord = mine.find((card) => card.direction === 'tr_word')!;

      // ── `good`: карточка уехала в будущее, счётчики дня обновились ──
      const doneBefore = queue.done;
      const newTotalBefore = queue.newTotal;

      const good = await postReview(token, { cardId: wordTr.id, rating: 'good', mode: 'self' });
      expect(good.status).toBe(201);
      const goodBody = good.data as ReviewResponse;

      expect(goodBody.duplicate).toBe(false);
      expect(goodBody.card).toMatchObject({ id: wordTr.id, direction: 'word_tr' });
      expect(goodBody.card.state).not.toBe('new');
      expect(at(goodBody.card.dueAt), { message: 'после `good` карточка должна уехать в будущее' })
        .toBeGreaterThan(Date.now());
      expect(goodBody.review).toMatchObject({ rating: 'good', mode: 'self' });
      expect(Number.isInteger(goodBody.review.elapsedDays)).toBe(true);
      expect(goodBody.review.elapsedDays).toBeGreaterThanOrEqual(0);

      // Оценённая карточка перестала быть новой, а сделанных за день стало на одну больше.
      expect(goodBody.counters.done).toBe(doneBefore + 1);
      expect(goodBody.counters.newTotal).toBe(newTotalBefore - 1);

      // ── Двойной клик по той же кнопке: 200, `duplicate`, второй записи нет ──
      const duplicate = await postReview(token, {
        cardId: wordTr.id,
        rating: 'good',
        mode: 'self',
      });
      expect(duplicate.status).toBe(200);
      const duplicateBody = duplicate.data as ReviewResponse;

      expect(duplicateBody.duplicate).toBe(true);
      // Та же самая запись: FSRS второй раз не применялся.
      expect(duplicateBody.review.id).toBe(goodBody.review.id);
      expect(duplicateBody.counters.done, {
        message: 'повторная оценка в окне идемпотентности не должна увеличивать «сделано сегодня»',
      }).toBe(doneBefore + 1);
      expect(duplicateBody.card.dueAt).toBe(goodBody.card.dueAt);

      // ── `again` → карточка возвращается скоро (сегодня), state — learning ──
      // Идемпотентность считается по времени последней оценки, а не по оценке:
      // `again` сразу после `good` был бы принят за дубль, поэтому ждём окно.
      await sleep(DEDUP_WINDOW_MS + 600);

      const again = await postReview(token, { cardId: wordTr.id, rating: 'again', mode: 'self' });
      expect(again.status).toBe(201);
      const againBody = again.data as ReviewResponse;

      expect(againBody.duplicate).toBe(false);
      expect(againBody.review.rating).toBe('again');
      expect(['learning', 'relearning']).toContain(againBody.card.state);

      const againDueMs = at(againBody.card.dueAt);
      expect(againDueMs, { message: '`again` не должен отправлять карточку в далёкое будущее' })
        .toBeGreaterThan(Date.now() - 60_000);
      expect(
        againDueMs - Date.now(),
        { message: 'после `again` карточка должна вернуться в течение часа — сегодня' },
      ).toBeLessThanOrEqual(HOUR_MS);
      expect(againBody.counters.done).toBe(doneBefore + 2);

      // Пока срок не наступил, карточка в очередь не попадает (её нет среди `cards`).
      const queueAfterAgain = await getQueue(token);
      expect(queueAfterAgain.cards.map((card) => card.id)).not.toContain(wordTr.id);

      // ── Дневной лимит новых: не больше `newPerDay` за день ──
      expect((await patchNewPerDay(token, 1)).status).toBe(200);
      const limited = await getQueue(token);
      expect(limited.newPerDay).toBe(1);
      expect(limited.newRemaining).toBeLessThanOrEqual(1);
      expect(
        limited.cards.filter((card) => card.state === 'new').length,
        { message: 'при лимите 1 новая карточка в очереди максимум одна' },
      ).toBeLessThanOrEqual(1);

      // ── Негативные коды ──
      // Неизвестная оценка — 400: опечатка в клиенте не должна портить расписание.
      const badRating = await postReview(token, { cardId: trWord.id, rating: 'nope', mode: 'self' });
      expect(badRating.status).toBe(400);

      const badMode = await postReview(token, { cardId: trWord.id, rating: 'good', mode: 'nope' });
      expect(badMode.status).toBe(400);

      // Неизвестная карточка — 404.
      const unknownCard = await postReview(token, { cardId: 999_999, rating: 'good' });
      expect(unknownCard.status).toBe(404);
      expect(unknownCard.data.code).toBe('card_not_found');

      // Без JWT очередь и оценки закрыты.
      const anonymousQueue = await axios.get('/cards/queue', API);
      expect(anonymousQueue.status).toBe(401);

      const anonymousReview = await axios.post(
        '/reviews',
        { cardId: trWord.id, rating: 'good' },
        API,
      );
      expect(anonymousReview.status).toBe(401);

      // ── Удаление слова: его карточки уходят из очереди ──
      // Лимит возвращаем к максимуму, иначе наша вторая карточка не попала бы в
      // окно новых и проверять было бы нечего.
      expect((await patchNewPerDay(token, MAX_NEW_PER_DAY)).status).toBe(200);

      const beforeDelete = await getQueue(token);
      expect(
        beforeDelete.cards.some((card) => card.id === trWord.id),
        { message: 'вторая карточка слова должна быть в очереди до удаления' },
      ).toBe(true);

      const removed = await axios.delete(`/lexemes/${lexeme.data.id}`, {
        ...API,
        headers: authHeaders(token),
      });
      expect(removed.status).toBe(200);
      expect(removed.data).toEqual({ ok: true });

      const afterDelete = await getQueue(token);
      expect(
        afterDelete.cards.filter((card) => card.lexeme.text === word),
        { message: 'карточки удалённого слова не должны попадать в очередь' },
      ).toHaveLength(0);
      expect(afterDelete.newTotal).toBe(beforeDelete.newTotal - 1);

      // Оценка карточки удалённого слова — 404, а не «тихо ок».
      const reviewDeleted = await postReview(token, { cardId: wordTr.id, rating: 'good' });
      expect(reviewDeleted.status).toBe(404);
      expect(reviewDeleted.data.code).toBe('card_not_found');
    } finally {
      // Настройки — данные владельца: возвращаем лимит к исходному значению.
      await patchNewPerDay(token, originalNewPerDay);
      await deleteLexemesOfBook(token, bookId);
      await deleteBook(token, bookId);
    }
  });

  test('настройки карточек: значения, валидация и закрытость без JWT', async () => {
    const token = await getAdminToken();
    const originalNewPerDay = await getNewPerDay(token);
    const originalProductionPerDay = (await getSettings(token)).cards.productionPerDay;

    // Дефолт и границы: лимит — целое в 1..200.
    expect(Number.isInteger(originalNewPerDay)).toBe(true);
    expect(originalNewPerDay).toBeGreaterThanOrEqual(1);
    expect(originalNewPerDay).toBeLessThanOrEqual(MAX_NEW_PER_DAY);

    try {
      // Частичное обновление с тем же значением: форма ответа стабильна.
      // Проверяем свой раздел точным равенством (лишние ключи в `cards` — уже
      // расхождение контракта), а не всё тело: `chat`/`drills` — не наша зона.
      const same = await patchNewPerDay(token, originalNewPerDay);
      expect(same.status).toBe(200);
      expect(same.data.cards).toEqual({
        newPerDay: originalNewPerDay,
        productionPerDay: originalProductionPerDay,
      });

      // Неизвестные ключи отбрасываются (whitelist в ValidationPipe): мусор в
      // настройках не заводится, известное значение сохраняется.
      const unknownKeys = await axios.patch(
        '/settings',
        { cards: { newPerDay: originalNewPerDay }, unknown: { a: 1 }, mode: 'choice' },
        { ...API, headers: authHeaders(token) },
      );
      expect(unknownKeys.status).toBe(200);
      expect(unknownKeys.data.cards).toEqual({
        newPerDay: originalNewPerDay,
        productionPerDay: originalProductionPerDay,
      });
      expect(unknownKeys.data).not.toHaveProperty('unknown');
      expect(unknownKeys.data).not.toHaveProperty('mode');

      // Ноль бессмыслен (новые не появятся никогда), больше 200 — не пройти за
      // день; и то, и другое — 400 валидации, а не «тихо сохранили».
      for (const invalid of [0, 201, -5, 10.5]) {
        const failed = await patchNewPerDay(token, invalid);
        expect(failed.status, { message: `newPerDay=${invalid} должен быть отклонён` }).toBe(400);
      }

      // Отклонённые значения не изменили настройку.
      expect((await getNewPerDay(token))).toBe(originalNewPerDay);

      // Без JWT настройки закрыты: это данные владельца.
      const anonymousGet = await axios.get('/settings', API);
      expect(anonymousGet.status).toBe(401);

      const anonymousPatch = await axios.patch('/settings', { cards: { newPerDay: 5 } }, API);
      expect(anonymousPatch.status).toBe(401);
    } finally {
      await patchNewPerDay(token, originalNewPerDay);
    }
  });
});

/* ───────────────────────── UI: экран повторения ───────────────────────── */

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
 * Снять dev-плашку Nuxt с пути клика.
 *
 * В dev Nuxt монтирует в `<body>` бейдж предупреждений
 * `<nuxt-error-overlay-badge data-my-bad>` — тот же узел, который `hideDevOverlay`
 * в `shell-rail.spec.ts` и `today-home.spec.ts` убирают перед замерами прокрутки
 * (там он добавлял +1px к `documentElement.scrollHeight`). Здесь он мешает иначе:
 * бейдж висит `position: fixed` в правом нижнем углу окна (~147×34 при 1280×720) и
 * накрывает кнопку «Далее», которая в режиме выбора прижата к правому краю строки
 * (`justify-between`). Playwright честно отказывается кликать —
 * «`<nuxt-error-overlay-badge …>` intercepts pointer events» — и ретраит клик до
 * таймаута теста; в трейсе видно, что кнопка при этом `visible, enabled and stable`,
 * то есть дело не в состоянии экрана.
 *
 * Это артефакт стенда, а не приложения: в прод-сборке узла нет, а единственное
 * сообщение, которое стенд держит в бейдже, — `<Suspense> is an experimental
 * feature` от самого Nuxt (есть в консоли трейса). К `/cards` и к форме ответа
 * `GET /api/cards/queue` оно отношения не имеет: та же плашка висит на любой
 * странице dev-стенда (см. `docs/testing.md` §«Грабли окружения»). Настоящие
 * ошибки приложения при этом по-прежнему видны: полный оверлей — это другой
 * элемент (`<nuxt-error-overlay>`), а упавшая страница не отрисуется и упадёт
 * на предыдущем `expect`. Поэтому убираем из раскладки именно бейдж, а проверки
 * не ослабляем: клик по «Далее» и все assert'ы вокруг остаются прежними.
 *
 * Правило добавляем стилем, а не удалением узла: бейдж монтируется клиентом и
 * пере-добавляется после навигаций, а его host — `display: contents`, так что
 * документное `display: none !important` перекрывает и текущий узел, и будущие.
 */
async function hideDevOverlay(page: Page) {
  await page.addStyleTag({
    content:
      '[data-vue-devtools], devframes-onboard, #devframes-onboard, .devframes-onboard, .devframes-onboard-panel, ' +
      'nuxt-error-overlay-badge, [data-my-bad] { display: none !important; }',
  });
}

/**
 * Значение счётчика дня под его подписью.
 *
 * Подпись и число — соседние элементы одной карточки-плитки (`<p>К повторению</p>`
 * и `<p>{{ n }}</p>`), поэтому идём от подписи к следующему `<p>`. Классы не
 * используем: они меняются при редизайне (так же сделано в `basic.spec.ts`).
 */
function counterValue(page: Page, label: string) {
  return page.getByText(label, { exact: true }).locator('xpath=following-sibling::p[1]');
}

/** Ожидаемый текст лица карточки — то же правило, что `cardFront` во фронте. */
function frontOf(card: QueueCard): string {
  return card.direction === 'tr_word' ? card.lexeme.translation : card.lexeme.text;
}

/** Ожидаемый текст оборота карточки (`cardBack`). */
function backOf(card: QueueCard): string {
  return card.direction === 'tr_word' ? card.lexeme.text : card.lexeme.translation;
}

/** Корень карточки на экране (`aria-label` начинается с «Карточка:»). */
function cardRootLocator(page: Page) {
  return page.locator('div[aria-label^="Карточка:"]');
}

/** Что экран показывает прямо сейчас: направление карточки и текст лица. */
interface ShownCard {
  direction: QueueCard['direction'];
  front: string;
}

/**
 * Лицо карточки, отрисованное экраном, — без ожидания.
 *
 * Внутри корня карточки первые два `<p>` — надпись («Слово»/«Перевод») и сам
 * текст лица (`ReviewCard.vue`). Классы не используем, как и в `counterValue`:
 * они меняются при редизайне. В режиме выбора надпись всегда «Слово», а лицо —
 * слово лексемы (`choicePrompt`). Нет карточки (скелетон, пустое состояние) —
 * `null`: вызывающая сторона решает, ждать или нет.
 */
async function readShownCard(page: Page): Promise<ShownCard | null> {
  const root = cardRootLocator(page);
  if (!(await root.isVisible())) return null;

  const ariaLabel = await root.getAttribute('aria-label');
  const [, front = ''] = await root
    .locator('p')
    .evaluateAll((nodes) => nodes.slice(0, 2).map((node) => (node.textContent ?? '').trim()));

  if (!front) return null;

  return {
    direction: ariaLabel === 'Карточка: перевод → слово' ? 'tr_word' : 'word_tr',
    front,
  };
}

/** Карточка очереди, которая соответствует лицу на экране. */
function matchesShown(card: QueueCard, shown: ShownCard, face: 'front' | 'word'): boolean {
  // В режиме выбора лицо — всегда слово лексемы, направление карточки уже не видно.
  if (face === 'word') return card.lexeme.text === shown.front;
  return card.direction === shown.direction && frontOf(card) === shown.front;
}

/**
 * Данные карточки, которую показывает экран.
 *
 * Тест не знает заранее, какая карточка первая: в dev-БД рядом лежат слова
 * владельца, а очередь ещё и сдвигается во времени (просроченная карточка
 * въезжает в начало между SSR и нашим запросом). Поэтому спрашиваем у экрана
 * лицо и направление и ищем такую карточку в свежем ответе `/cards/queue` — из
 * него берём оборот, варианты и интервалы. `expect.poll` вместо паузы: пока
 * карточка не отрисована или очередь ещё не сошлась с экраном, пробуем снова.
 */
async function shownQueueCard(
  page: Page,
  token: string,
  { face = 'front', excludeId }: { face?: 'front' | 'word'; excludeId?: number } = {},
): Promise<QueueCard> {
  let matched: QueueCard | null = null;

  await expect
    .poll(
      async () => {
        const shown = await readShownCard(page);
        if (!shown) return null;

        const queue = await getQueue(token);
        matched =
          queue.cards.find(
            (card) => card.id !== excludeId && matchesShown(card, shown, face),
          ) ?? null;

        return matched?.id ?? null;
      },
      {
        timeout: 20_000,
        message: excludeId
          ? 'после оценки экран должен показать другую карточку очереди'
          : 'экран должен показать карточку из очереди',
      },
    )
    .not.toBeNull();

  return matched!;
}

/* ── Сегмент режима: cookie ── */

/**
 * Два кадра — и раскладка после `setViewportSize` точно пересчитана.
 *
 * Один `requestAnimationFrame` может ещё отдать докладный кадр со старыми
 * медиазапросами (так же ждёт кадр `theme-profiles.spec.ts` перед `boundingBox`).
 */
async function nextLayoutFrame(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

/**
 * Значение cookie `cards-mode` (`useCardsMode`: `self`/`choice`/`production`/`exercises`) либо `null`.
 *
 * Cookie ставит клиент через `useCookie`, поэтому читаем её из контекста
 * браузера: там же лежит httpOnly-сессия, и не нужно ничего парсить из DOM.
 */
async function cardsModeCookie(page: Page): Promise<string | null> {
  const cookies = await page.context().cookies();
  return cookies.find((cookie) => cookie.name === 'cards-mode')?.value ?? null;
}

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

uiDescribe('Экран повторения /cards (UI)', () => {
  test('показывает карточку, оценки с интервалами, режим выбора и настройки лимита', async ({
    connectedPage,
  }) => {
    // Экран делает несколько последовательных запросов (очередь, оценка,
    // перезапрос очереди) — даём запас по времени.
    test.setTimeout(120_000);

    const page = connectedPage;
    const token = await getAdminToken();
    const originalNewPerDay = await getNewPerDay(token);
    const title = uniqueTitle('UI');
    const word = wordFor('ui');
    const translation = translationFor('ui');

    let bookId: number | undefined;

    try {
      // ── Своя книга и своё слово: экран детерминирован даже на пустой БД ──
      const book = await uploadBook(token, 'e2e-cards.epub', buildEpubBook({ title }));
      expect(book.status).toBe(201);
      bookId = book.data.id as number;

      // Лимит новых — максимум: наши карточки самые свежие, и при дефолтном
      // лимите в dev-БД они не попали бы в окно новых вообще.
      expect((await patchNewPerDay(token, MAX_NEW_PER_DAY)).status).toBe(200);

      const created = await createLexeme(token, {
        text: word,
        translation,
        context: CONTEXT,
        sourceBookId: bookId,
        sourceOffset: 6,
      });
      expect(created.status).toBe(201);

      // Три слова-дистрактора: режим «С выбором ответа» требует минимум три
      // чужих перевода, иначе сервер отдаёт `choices: null` и вариантов не будет.
      for (const kind of ['a', 'b', 'c']) {
        const filler = await createLexeme(token, {
          text: wordFor(`distractor-${kind}`),
          translation: translationFor(`дистрактор-${kind}`),
          context: CONTEXT,
          sourceBookId: bookId,
          sourceOffset: 10 + kind.charCodeAt(0),
        });
        expect(filler.status).toBe(201);
      }

      // ── Снимки очереди вокруг загрузки экрана ──
      // Экран рендерит очередь в момент SSR. Два снимка — до и после загрузки —
      // нужны счётчику «К повторению»: он растёт сам по себе, когда чья-то
      // карточка становится просроченной, и точное значение зависит от того,
      // попала ли такая карточка в SSR. «Новых осталось» и «Сделано сегодня» от
      // времени не зависят (только от оценок, а их здесь никто не делает) — их
      // сверяем точно со снимком после загрузки.
      const queueBefore = await getQueue(token);
      expect(queueBefore.cards.length, {
        message: 'перед загрузкой экрана в очереди должна быть хотя бы одна карточка',
      }).toBeGreaterThan(0);

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/cards`);
      await waitForHydration(page);
      // Бейдж предупреждений Nuxt висит поверх правого нижнего угла и перехватывает
      // клик по «Далее» (см. `hideDevOverlay`).
      await hideDevOverlay(page);

      const queueAfter = await getQueue(token);

      // ── Счётчики дня и прогресс ──
      const dueShown = counterValue(page, 'К повторению');
      await expect(dueShown).toHaveText(/^\d+$/, { timeout: 20_000 });
      const dueOnScreen = Number(await dueShown.innerText());
      expect(
        dueOnScreen,
        { message: '«К повторению» на экране — из очереди, отрисованной экраном' },
      ).toBeGreaterThanOrEqual(queueBefore.due);
      expect(dueOnScreen).toBeLessThanOrEqual(queueAfter.due);

      await expect(counterValue(page, 'Новых осталось')).toHaveText(
        String(queueAfter.newRemaining),
      );
      await expect(counterValue(page, 'Сделано сегодня')).toHaveText(String(queueAfter.done));
      // Прогресс дня: полоса внутри блока с подписью (у самой `role="progressbar"`
      // доступное имя — текущий процент, поэтому опираемся на подпись блока).
      await expect(
        page.locator('[aria-label="Прогресс дня"]').getByRole('progressbar'),
      ).toBeVisible();

      // ── Лицо карточки: направление, надпись и текст ──
      // Какую именно карточку показал экран, спрашиваем у него самого (см.
      // `shownQueueCard`): в dev-БД первыми могут стоять чужие новые карточки,
      // а просроченная может въехать в начало между SSR и нашим запросом.
      const cardRoot = cardRootLocator(page);
      await expect(cardRoot).toBeVisible({ timeout: 20_000 });

      const first = await shownQueueCard(page, token);

      await expect(cardRoot).toHaveAttribute(
        'aria-label',
        first.direction === 'tr_word' ? 'Карточка: перевод → слово' : 'Карточка: слово → перевод',
      );
      await expect(cardRoot).toContainText(
        first.direction === 'tr_word' ? 'Перевод' : 'Слово',
      );
      // Оборот до ответа не показан (сравнивать имеет смысл только разные строки).
      if (backOf(first).trim() && backOf(first) !== frontOf(first)) {
        await expect(cardRoot).not.toContainText(backOf(first));
      }

      // ── «Показать ответ»: перевод и предложение-контекст на обороте ──
      await page.getByRole('button', { name: /Показать ответ/ }).click();
      await expect(cardRoot).toContainText(backOf(first));
      // Контекст подставляет автор лексемы: у чужих слов его может не быть, и
      // тогда проверять нечего (у наших слов он всегда есть).
      const contextHint = first.lexeme.context.trim().slice(0, 40);
      if (contextHint) {
        await expect(cardRoot, {
          message: 'на обороте должен быть контекст, в котором встретилось слово',
        }).toContainText(contextHint);
      }

      // Четыре кнопки оценки с интервалами FSRS — интервалы приходят с сервера.
      const ratings = page.getByRole('group', { name: 'Оценка карточки' });
      await expect(ratings).toBeVisible();
      const ratingButtons = ratings.getByRole('button');
      await expect(ratingButtons).toHaveCount(4);

      // Каждая кнопка — оценка и подпись интервала («через 10 мин», «через 3 дня»).
      for (const label of ['Again', 'Hard', 'Good', 'Easy']) {
        const button = ratings.getByRole('button', { name: new RegExp(`^${label}\\b`) });
        await expect(button, { message: `должна быть кнопка оценки ${label}` }).toBeVisible();
        await expect(button).toHaveText(/(меньше минуты|через \d+)/);
      }
      // Подписи интервалов — ровно те, что посчитал сервер в очереди.
      for (const option of first.options) {
        await expect(ratings, {
          message: `под кнопкой должна быть подпись интервала «${option.label}»`,
        }).toContainText(option.label);
      }

      // ── Оценка `Good`: счётчик «сделано» растёт, экран идёт дальше ──
      // Оценивается та карточка, которая на экране. В dev-БД первыми в очереди
      // стоят чужие новые карточки — их состояние FSRS производное (обновляется
      // автоматикой, `30-ai-and-agents.md`), а лексемы, настройки и книга после
      // теста остаются нетронутыми.
      const doneBefore = Number(await counterValue(page, 'Сделано сегодня').innerText());
      await ratings.getByRole('button', { name: /^Good/ }).click();
      await expect(counterValue(page, 'Сделано сегодня')).toHaveText(String(doneBefore + 1), {
        timeout: 20_000,
      });

      // После оценки экран показывает другую карточку (парная карточка того же
      // слова — уже другая: у неё свой id). Ждём именно смену карточки, а не
      // конкретную строку: очередь могла сдвинуться, пока шла оценка.
      await shownQueueCard(page, token, { excludeId: first.id });

      // ── Режим «С выбором» ──
      // Режимы повторения — один сегмент из четырёх кнопок (`role="group"` +
      // `aria-pressed`), а не свитчи: режимы взаимоисключающие, и два свитча
      // могли бы «включиться» вместе (`03_cards_production_review_ui.md`).
      const modeSegment = page.getByRole('group', { name: 'Режим повторения' });
      const selfModeButton = modeSegment.getByRole('button', { name: 'Самооценка' });
      const choiceModeButton = modeSegment.getByRole('button', { name: 'С выбором' });
      await expect(modeSegment).toBeVisible();
      await expect(selfModeButton, 'по умолчанию режим самооценки').toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(choiceModeButton).toHaveAttribute('aria-pressed', 'false');
      await choiceModeButton.click();
      await expect(choiceModeButton).toHaveAttribute('aria-pressed', 'true');
      await expect(selfModeButton).toHaveAttribute('aria-pressed', 'false');

      // В режиме выбора лицо карточки — всегда слово лексемы (`choicePrompt`),
      // поэтому ищем карточку в очереди по слову, а не по направлению.
      const current = await shownQueueCard(page, token, { face: 'word' });
      expect(current.choices, {
        message: 'на три дистрактора у сервера должно хватать переводов',
      }).not.toBeNull();
      await expect(cardRoot).toContainText('Слово');

      const variants = page.getByRole('group', { name: 'Варианты перевода' });
      await expect(variants).toBeVisible({ timeout: 20_000 });
      const variantButtons = variants.getByRole('button');
      await expect(variantButtons).toHaveCount(4);

      // Текст варианта на кнопке — номер клавиши (`UKbd`) и сам перевод; номер
      // отрезаем, чтобы сравнивать переводы точно.
      const variantTexts = (await variantButtons.allInnerTexts()).map((text) =>
        text.replace(/\s+/g, ' ').replace(/^\d+\s*/, '').trim(),
      );
      // Правильный перевод — таким же нормализованным текстом, как на экране.
      const correctText = current.lexeme.translation.replace(/\s+/g, ' ').trim();
      // Вариантов четыре, и правильный перевод среди них. Сверять набор с
      // `choices` из повторного запроса нельзя: дистракторы выбираются случайно
      // (`ORDER BY RANDOM()`), и второй запрос может вернуть другие. То, что
      // вариантов ровно четыре разных, проверяет API-тест по `choices`.
      expect(
        variantTexts.filter((text) => text === correctText),
        { message: 'среди вариантов должен быть правильный перевод' },
      ).toHaveLength(1);

      // ── Выбор варианта → разбор и «Далее» ──
      // Верный вариант сервер записывает как `good`, неверный — как `again`
      // (`chooseOption` во фронте), поэтому разбор зависит от того, что нажали.
      const chosenCorrect = variantTexts[0] === correctText;
      await variantButtons.first().click();

      await expect(
        page.getByText(
          chosenCorrect ? 'Верно — карточка вернётся позже.' : 'Неверно — карточка вернётся скоро.',
        ),
        { message: 'после выбора варианта должен появиться разбор ответа' },
      ).toBeVisible({ timeout: 20_000 });

      const nextButton = page.getByRole('button', { name: /Далее/ });
      await expect(nextButton).toBeVisible();
      await nextButton.click();
      // «Далее» снимает разбор: карточка ушла из очереди, блок исчез.
      await expect(nextButton).toBeHidden({ timeout: 20_000 });

      // ── Настройка «Новых в день»: слайдовер открывается и закрывается Esc ──
      const limitButton = page.getByRole('button', { name: /Новых в день:/ });
      await expect(limitButton).toContainText(String(MAX_NEW_PER_DAY));
      await limitButton.click();

      const limitInput = page.getByRole('spinbutton');
      await expect(limitInput).toBeVisible({ timeout: 10_000 });
      await expect(limitInput).toHaveValue(String(MAX_NEW_PER_DAY));
      await expect(page.getByText('Настройки повторения')).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(limitInput, { message: 'Esc должен закрывать настройки' }).toBeHidden({
        timeout: 10_000,
      });

      // Продукция («Своими словами») — третий режим сегмента, и он доступен:
      // за ним модель, но включает его владелец сам (`03_cards_production_review_ui.md`).
      const productionModeButton = modeSegment.getByRole('button', { name: 'Своими словами' });
      await expect(productionModeButton).toBeEnabled();
      await expect(productionModeButton).toHaveAttribute('aria-pressed', 'false');
    } finally {
      // Настройки — данные владельца: возвращаем лимит; свои слова и книгу убираем.
      await patchNewPerDay(token, originalNewPerDay);
      await deleteLexemesOfBook(token, bookId);
      await deleteBook(token, bookId);
    }
  });

  // Строка управления режимом. Историю вопроса стоит знать: задача
  // `cards_mode_switch_compact.md` ввела компактный свитч «С выбором ответа»
  // (трек ≤ 24px, зона клика ≥ 36×36), а продукция
  // (`03_cards_production_review_ui.md`) заменила его сегментом из кнопок-пилюль:
  // режимы взаимоисключающие, и два независимых свитча могли
  // «включиться» вместе. С шага 10.1 (D32) режимов четыре: четвёртый —
  // «Упражнения» (дневной набор на примитивах переехал из `/exercises` в
  // «Карточки»). Требования `DESIGN.md` §5 к строке управления при этом
  // не изменились: зона клика ≥ 36×36 у каждого элемента, на 1440 сегмент и
  // «Новых в день» в одной строке, на 390 — перенос без горизонтального скролла,
  // а выбор запоминается в cookie `cards-mode` (SSR рендерит нужный режим сразу,
  // без «прыжка» после гидрации; это проверяется отдельно — тот же `/cards` в
  // контексте с выключенным JavaScript, где гидрации нет вовсе).
  //
  // Своего слова/книги здесь не нужно: строка режима рендерится всегда и от
  // очереди не зависит — ставим только логин и открываем `/cards`.
  test('сегмент режима: четыре кнопки, зона ≥ 36×36, выбор в cookie переживает перезагрузку', async ({
    connectedPage,
    connectedBrowser,
  }) => {
    test.setTimeout(120_000);

    const page = connectedPage;

    // Сначала просторный десктоп: на 1440 сегмент и «Новых в день» в одной строке,
    // поэтому осмысленно проверять центрирование кнопки по строке режима.
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginInBrowser(page);
    await page.goto(`${BASE_URL}/cards`);
    await waitForHydration(page);
    // Тот же dev-бейдж Nuxt (см. `hideDevOverlay`) — убираем, чтобы клики по
    // сегменту и по кнопке настроек не зависели от его положения на экране.
    await hideDevOverlay(page);

    // ── Ровно четыре режима, свитчей на экране не осталось ──
    const segment = page.getByRole('group', { name: 'Режим повторения' });
    await expect(segment).toBeVisible({ timeout: 20_000 });

    const buttons = segment.getByRole('button');
    await expect(buttons, 'режимов четыре: самооценка, выбор, продукция, упражнения').toHaveCount(4);
    await expect(buttons).toHaveText(['Самооценка', 'С выбором', 'Своими словами', 'Упражнения']);
    await expect(
      page.getByRole('switch', { name: 'С выбором ответа' }),
      'режим — один выбор из четырёх, а не независимый свитч',
    ).toHaveCount(0);

    // ── Зона клика ≥ 36×36 у каждой кнопки (`DESIGN.md` §5) ──
    for (const label of ['Самооценка', 'С выбором', 'Своими словами', 'Упражнения']) {
      const box = await segment.getByRole('button', { name: label }).boundingBox();
      expect(box, `у кнопки «${label}» должна быть геометрия`).toBeTruthy();
      expect(
        Math.round(box!.height),
        `«${label}»: высота зоны клика ≥ 36px`,
      ).toBeGreaterThanOrEqual(36);
      expect(
        Math.round(box!.width),
        `«${label}»: ширина зоны клика ≥ 36px`,
      ).toBeGreaterThanOrEqual(36);
    }

    // ── Ряд не разъехался: «Новых в день» правее сегмента и по центру строки ──
    const limitButton = page.getByRole('button', { name: /Новых в день:/ });
    await expect(limitButton).toBeVisible({ timeout: 10_000 });

    const limitBox = await limitButton.boundingBox();
    const segmentBox = await segment.boundingBox();
    expect(limitBox, 'у кнопки «Новых в день» должна быть геометрия').toBeTruthy();
    expect(segmentBox, 'у сегмента режима должна быть геометрия').toBeTruthy();
    expect(
      limitBox!.x,
      'кнопка остаётся справа от сегмента (`ml-auto`)',
    ).toBeGreaterThan(segmentBox!.x + segmentBox!.width - 1);
    expect(
      Math.abs(limitBox!.y + limitBox!.height / 2 - (segmentBox!.y + segmentBox!.height / 2)),
      'кнопка «Новых в день» по центру строки режима (Δ ≤ 2px)',
    ).toBeLessThanOrEqual(2);

    // ── Выбор режима — в cookie `cards-mode` ──
    // Свежий контекст фикстуры → cookie ещё нет, режим по умолчанию — самооценка.
    const selfButton = segment.getByRole('button', { name: 'Самооценка' });
    const choiceButton = segment.getByRole('button', { name: 'С выбором' });
    const productionButton = segment.getByRole('button', { name: 'Своими словами' });

    expect(await cardsModeCookie(page), 'до клика режим выбора не включён').not.toBe('choice');
    await expect(selfButton, 'по умолчанию режим самооценки').toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await choiceButton.click();
    await expect(choiceButton, 'клик по кнопке включает режим выбора').toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(selfButton).toHaveAttribute('aria-pressed', 'false');
    await expect
      .poll(() => cardsModeCookie(page), {
        timeout: 10_000,
        message: 'выбор режима должен записать cookie `cards-mode=choice`',
      })
      .toBe('choice');

    // Cookie читает и сервер (`useCardsMode` → SSR): после перезагрузки режим
    // остаётся тем же, без «прыжка» после гидрации.
    await page.reload();
    await waitForHydration(page);
    // Перезагрузка забирает и стиль-правило: бейдж монтируется заново.
    await hideDevOverlay(page);
    await expect(
      segment.getByRole('button', { name: 'С выбором' }),
      'режим выбора должен пережить перезагрузку (cookie `cards-mode`)',
    ).toHaveAttribute('aria-pressed', 'true');

    // ── Третий режим: продукция тоже живёт в cookie ──
    await productionButton.click();
    await expect(productionButton).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() => cardsModeCookie(page), {
        timeout: 10_000,
        message: 'включение продукции должно записать cookie `cards-mode=production`',
      })
      .toBe('production');

    await page.reload();
    await waitForHydration(page);
    await hideDevOverlay(page);
    await expect(
      segment.getByRole('button', { name: 'Своими словами' }),
      'продукция должна пережить перезагрузку (cookie `cards-mode`)',
    ).toHaveAttribute('aria-pressed', 'true');

    // ── Четвёртый режим: «Упражнения» (D32, шаг 10.1) — тоже в cookie ──
    const exercisesButton = segment.getByRole('button', { name: 'Упражнения' });
    await exercisesButton.click();
    await expect(exercisesButton, 'клик по «Упражнениям» включает четвёртый режим').toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect
      .poll(() => cardsModeCookie(page), {
        timeout: 10_000,
        message: 'включение упражнений должно записать cookie `cards-mode=exercises`',
      })
      .toBe('exercises');

    // В режиме упражнений счётчики и настройки карточек не мешают потоку заданий.
    await expect(
      page.getByRole('button', { name: /Новых в день:/ }),
      'настройки карточек в режиме упражнений скрыты',
    ).toHaveCount(0);
    await expect(
      page.getByText('К повторению'),
      'счётчики дня в режиме упражнений скрыты',
    ).toHaveCount(0);

    await page.reload();
    await waitForHydration(page);
    await hideDevOverlay(page);
    await expect(
      segment.getByRole('button', { name: 'Упражнения' }),
      'режим упражнений должен пережить перезагрузку (cookie `cards-mode`)',
    ).toHaveAttribute('aria-pressed', 'true');

    // Режим не только подсвечен: вместо карточки повторения идёт поток заданий
    // (набор с сервера или честное пустое состояние, если словаря нет).
    await expect(
      page.locator('div[aria-label^="Карточка:"]'),
      'в режиме упражнений карточки повторения нет',
    ).toHaveCount(0);
    await expect(
      page.getByText(/Задание 1 из |Пока нечего упражнять/).first(),
      'вместо карточки — поток упражнений',
    ).toBeVisible({ timeout: 20_000 });

    // ── SSR сразу рисует нужный режим: та же страница, но без JavaScript ──
    // С выключенным JS гидрации нет вовсе, поэтому `aria-pressed` на кнопке
    // может прийти только из серверной разметки (cookie читает `useCardsMode`
    // на сервере). Это и есть «SSR рисует нужный режим без прыжка».
    const cookies = await page.context().cookies();
    const ssrContext = await connectedBrowser.newContext({ javaScriptEnabled: false });
    try {
      await ssrContext.addCookies(cookies);
      const ssrPage = await ssrContext.newPage();
      await ssrPage.goto(`${BASE_URL}/cards`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      expect(
        new URL(ssrPage.url()).pathname,
        'SSR отдал именно `/cards` (сессия из cookie принята), а не форму входа',
      ).toBe('/cards');

      const ssrSegment = ssrPage.getByRole('group', { name: 'Режим повторения' });
      await expect(ssrSegment.getByRole('button'), 'в SSR-разметке те же четыре режима')
        .toHaveCount(4);
      await expect(
        ssrSegment.getByRole('button', { name: 'Упражнения' }),
        'SSR отрисовал режим «Упражнения» из cookie `cards-mode` (без гидрации)',
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(
        ssrSegment.getByRole('button', { name: 'Самооценка' }),
        'остальные режимы в SSR не выбраны',
      ).toHaveAttribute('aria-pressed', 'false');
    } finally {
      await ssrContext.close();
    }

    // Обратно в самооценку: режимы взаимоисключающие, активная кнопка одна.
    await selfButton.click();
    await expect(selfButton).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() => cardsModeCookie(page), {
        timeout: 10_000,
        message: 'возврат к самооценке должен записать cookie `cards-mode=self`',
      })
      .toBe('self');

    // Возврат из «Упражнений» не оставляет пустой экран: в этом режиме очередь
    // не запрашивалась (`immediate` выключен), и при переключении назад страница
    // обязана её догрузить — тогда появляется либо карточка, либо честный итог дня.
    await expect
      .poll(
        async () =>
          (await page.locator('div[aria-label^="Карточка:"]').count()) +
          (await page.getByText('На сегодня всё').count()),
        {
          timeout: 20_000,
          message: 'возврат из «Упражнений» в самооценку должен догрузить очередь карточек',
        },
      )
      .toBeGreaterThan(0);

    // Самооценка тоже переживает перезагрузку: четвёртый режим не «залипает».
    await page.reload();
    await waitForHydration(page);
    await hideDevOverlay(page);
    await expect(
      segment.getByRole('button', { name: 'Самооценка' }),
      'после возврата к самооценке перезагрузка оставляет режим self',
    ).toHaveAttribute('aria-pressed', 'true');
    expect(await cardsModeCookie(page), 'cookie `cards-mode=self` осталась в браузере').toBe('self');

    // ── Тач-ширина 390: кнопки переносятся, но за панель не вылезают ──
    // Перенос кнопки «Новых в день» на вторую строку здесь допустим (задача это
    // разрешает), поэтому центрирование строки проверяем только на 1440.
    await page.setViewportSize({ width: 390, height: 844 });
    await nextLayoutFrame(page);

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(
      overflow.scrollWidth,
      `на 390 горизонтального скролла нет (${overflow.scrollWidth}/${overflow.clientWidth})`,
    ).toBeLessThanOrEqual(overflow.clientWidth + 1);

    for (const label of ['Самооценка', 'С выбором', 'Своими словами', 'Упражнения']) {
      const box = await segment.getByRole('button', { name: label }).boundingBox();
      expect(box, `на 390 у кнопки «${label}» должна быть геометрия`).toBeTruthy();
      expect(
        Math.round(box!.height),
        `на 390 «${label}»: высота зоны клика ≥ 36px`,
      ).toBeGreaterThanOrEqual(36);
    }
  });
});
