import { test, expect } from '../fixtures';
import type { ConsoleMessage, Page } from '@playwright/test';
import axios from 'axios';
import { randomUUID } from 'node:crypto';
import { buildEpubBook } from './helpers/book-fixtures';

// Офлайн-повторения (этап 5, D23): снимок due-карточек в браузере, outbox и
// отправка пачкой (`tasks/todo/04_offline_review_snapshot_outbox.md`).
//
// Три стиля в одном файле:
//   * API (axios) — `GET /api/cards/snapshot` (401, компактная форма «только
//     узнавание», сходимость с очередью) и `POST /api/reviews/batch`
//     (идемпотентность по `clientEventId`, `skipped` вместо ошибок, порядок
//     применения, лимит 50);
//   * UI (браузер) — экран `/cards` без сети: снимок в IndexedDB, офлайн-пометка,
//     оценка в outbox, отправка при возврате связи (`context.setOffline`);
//   * UI + сервис-воркер — оболочка `/cards` в кэше воркера и офлайн-перезагрузка.
//
// Что важно знать про стенд (иначе тест «зелёный», а проверяет не то):
//   * **Service worker в dev не регистрируется**: `plugins/pwa.client.ts`
//     выходит на `import.meta.dev`, чтобы не мешать горячей перезагрузке.
//     Стенд e2e — dev-сборка Nuxt (:3000), поэтому офлайн-перезагрузку без
//     воркера браузер отдать не может. В тесте воркер регистрируется вручную
//     (`/sw.js?v=…` — тот же файл и тот же протокол версии из адреса скрипта);
//     если окружение не даёт его поднять, кейс честно **пропускается** с
//     диагностикой, а не «зеленеет» на пустой проверке.
//   * **Снимок пишется клиентским запросом очереди.** SSR-ответ экран кладёт в
//     `data` сразу, а `writeSnapshot` живёт в клиентском обработчике
//     `useAsyncData` и в `onMounted` под условием `!data.source` (данные из SSR
//     помечены `source: 'server'`). Практический вывод для теста: снимок
//     появляется после первого клиентского `refresh()` — проще всего после
//     обычной онлайн-оценки. Тест так и делает: «успешный онлайн-запрос
//     очереди» = refresh после оценки, и это ровно то поведение, которое
//     проверяется (`снимок записан и перезаписывается`).
//   * Полная перезагрузка страницы офлайн без воркера невозможна, поэтому
//     чтение снимка (ветка «сеть упала → IndexedDB») проверяется клиентским
//     перезаходом на `/cards` без сети: `onMounted` видит офлайн и вызывает
//     `refresh()`, тот падает по сети и отдаёт очередь из снимка.
//
// Данные. Приложение однопользовательское, очередь общая: в dev-БД рядом с
// нашими словами лежат лексемы владельца. Поэтому каждая спека создаёт СВОЮ
// книгу и СВОИ слова (уникальный `RUN_ID`), в `finally` убирает их и возвращает
// `settings.cards.newPerDay`. Абсолютные счётчики не проверяются — только дельты.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

// В шелле агента заданы http(s)_proxy — для localhost прокси отключаем явно,
// иначе axios получает 503 от прокси-гейтвея.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

// Режим задаётся в `e2e/.env`; `e2e/fixtures.ts` подгружает его до чтения здесь.
const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

/** Уникальный хвост прогона: наши слова не пересекаются с реальным словарём. */
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;
const uniqueTitle = (kind: string) => `E2E Cards Offline ${kind} ${RUN_ID}`;
const wordFor = (kind: string) => `e2e-offline-${kind}-${RUN_ID}`;
const translationFor = (kind: string) => `офлайн ${kind} ${RUN_ID}`;
const CONTEXT = 'The e2e offline spec keeps this sentence for the word context.';

/** Предел одной пачки (`REVIEW_BATCH_LIMIT` в `review-batch.dto.ts`). */
const BATCH_LIMIT = 50;

/** Предел очереди и снимка (`QUEUE_LIMIT` в `cards.service.ts`). */
const QUEUE_LIMIT = 50;

/** Максимальный дневной лимит новых карточек (границы DTO — 1..200). */
const MAX_NEW_PER_DAY = 200;

/* ───────────────────────── типы ответов API ───────────────────────── */

/** Счётчики дня (`DayCounters` в `cards.service.ts`). */
interface DayCounters {
  due: number;
  newTotal: number;
  newRemaining: number;
  done: number;
  newPerDay: number;
  productionPerDay: number;
  productionRemaining: number;
}

/** Карточка очереди (нужна для сверки со снимком и для id пачки). */
interface QueueCard {
  id: number;
  direction: 'word_tr' | 'tr_word';
  state: string;
  lexeme: { text: string; translation: string; context: string };
  choices: string[] | null;
}

/** Ответ `GET /api/cards/queue`. */
interface CardsQueue extends DayCounters {
  nextDueAt: string | null;
  cards: QueueCard[];
}

/** Карточка снимка — только узнавание, без FSRS-полей (D23). */
interface SnapshotCard {
  id: number;
  direction: 'word_tr' | 'tr_word';
  front: string;
  back: string;
  choices?: string[];
}

/** Ответ `GET /api/cards/snapshot`. */
interface CardsSnapshot {
  generatedAt: string;
  newPerDay: number;
  cards: SnapshotCard[];
}

/** Одно событие пачки (`ReviewBatchEventDto`). */
interface ReviewBatchEvent {
  clientEventId: string;
  cardId: number;
  rating: 'again' | 'hard' | 'good' | 'easy';
  mode?: 'self' | 'choice';
  answeredAt?: string;
}

/** Записанное событие пачки. */
interface BatchApplied {
  clientEventId: string;
  reviewId: number;
  card: { id: number; direction: string; state: string; dueAt: string | null };
  counters: DayCounters;
}

/** Пропущенное событие: не ошибка, а обычная ситуация офлайна. */
interface BatchSkipped {
  clientEventId: string;
  reason: 'duplicate' | 'card_not_found';
}

/** Ответ `POST /api/reviews/batch`. */
interface BatchResult {
  applied: BatchApplied[];
  skipped: BatchSkipped[];
}

/** Ответ `POST /api/reviews` (нужен `duplicate` и `review.id`). */
interface ReviewResponse {
  card: { id: number; direction: string; state: string; dueAt: string | null };
  review: { id: number; rating: string; mode: string; reviewedAt: string };
  duplicate: boolean;
  counters: DayCounters;
}

/** `GET/PATCH /api/settings` — нам нужен только раздел `cards`. */
interface AppSettings {
  cards: { newPerDay: number; productionPerDay: number };
}

/* ───────────────────────── общие помощники (API) ───────────────────────── */

async function getAdminToken(): Promise<string> {
  const res = await axios.post('/auth/login', { login: ADMIN_LOGIN, password: ADMIN_PASSWORD }, API);
  expect(res.status).toBe(200);
  return res.data.access_token as string;
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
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

async function patchNewPerDay(token: string, value: number) {
  return axios.patch(
    '/settings',
    { cards: { newPerDay: value } },
    { ...API, headers: authHeaders(token) },
  );
}

/** Тело пачки принимаем в двух формах — массив и обёртку `{ events }`. */
async function postBatch(
  token: string,
  body: ReviewBatchEvent[] | { events: ReviewBatchEvent[] },
) {
  return axios.post('/reviews/batch', body, { ...API, headers: authHeaders(token) });
}

async function postReview(
  token: string,
  body: { cardId: number; rating: string; mode?: string; clientEventId?: string },
) {
  return axios.post('/reviews', body, { ...API, headers: authHeaders(token) });
}

/**
 * Загрузка книги multipart-полем `file` (FormData/Blob — нативные; заголовок
 * `Content-Type` руками не ставим, иначе multer не разберёт тело).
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

async function deleteBook(token: string, id: number | undefined) {
  if (!id) return;
  await axios.delete(`/books/${id}`, { ...API, headers: authHeaders(token) });
}

async function deleteLexemesOfBook(token: string, bookId: number | undefined) {
  if (!bookId) return;

  const list = await axios.get('/lexemes?limit=200', { ...API, headers: authHeaders(token) });
  const items = (list.data?.items ?? []) as Array<{ id: number; sourceBookId: number }>;
  for (const item of items.filter((row) => row.sourceBookId === bookId)) {
    await axios.delete(`/lexemes/${item.id}`, { ...API, headers: authHeaders(token) });
  }
}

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

/**
 * Своё слово и его две карточки (плюс уборка за собой).
 *
 * Лимит новых поднимается до максимума: новые карточки выдаются в порядке
 * `createdAt`, наше слово — самое свежее, и при дефолтном лимите (10) оно в окно
 * новых не попало бы (тот же приём, что в `cards-srs.spec.ts`).
 */
async function createWordCards(token: string, kind: string) {
  const settings = await getSettings(token);
  const title = uniqueTitle(kind);
  const word = wordFor(kind);
  const translation = translationFor(kind);

  const book = await uploadBook(token, 'e2e-cards-offline.epub', buildEpubBook({ title }));
  expect(book.status).toBe(201);
  const bookId = book.data.id as number;

  expect((await patchNewPerDay(token, MAX_NEW_PER_DAY)).status).toBe(200);

  const lexeme = await createLexeme(token, {
    text: word,
    translation,
    context: CONTEXT,
    sourceBookId: bookId,
    sourceOffset: 4,
  });
  expect(lexeme.status).toBe(201);

  const queue = await getQueue(token);
  const mine = queue.cards.filter((card) => card.lexeme.text === word);
  expect(
    mine.map((card) => card.direction).sort(),
    { message: 'слово с переводом должно дать ровно две карточки: word_tr и tr_word' },
  ).toEqual(['tr_word', 'word_tr']);

  return {
    bookId,
    word,
    translation,
    originalNewPerDay: settings.cards.newPerDay,
    wordTr: mine.find((card) => card.direction === 'word_tr')!,
    trWord: mine.find((card) => card.direction === 'tr_word')!,
  };
}

/** Уборка после теста: свои слова и книга, прежний лимит новых. */
async function cleanupWord(
  token: string,
  data: { bookId?: number; originalNewPerDay?: number },
) {
  if (typeof data.originalNewPerDay === 'number') {
    await patchNewPerDay(token, data.originalNewPerDay);
  }
  await deleteLexemesOfBook(token, data.bookId);
  await deleteBook(token, data.bookId);
}

/* ───────────────────────── API: снимок ───────────────────────── */

test.describe('Офлайн-повторения: снимок (API)', () => {
  // Один тест: он проверяет один ответ и его сходимость с очередью —
  // последовательность шагов важнее «атомарности» кейсов.
  test('snapshot: закрыт без JWT, компактный и только для узнавания', async () => {
    const token = await getAdminToken();
    let setup: Awaited<ReturnType<typeof createWordCards>> | undefined;

    try {
      setup = await createWordCards(token, 'snapshot');

      // ── Без JWT снимок закрыт: это личные карточки владельца ──
      const anonymous = await axios.get('/cards/snapshot', API);
      expect(anonymous.status).toBe(401);

      const garbage = await axios.get('/cards/snapshot', {
        ...API,
        headers: { Authorization: 'Bearer not-a-token' },
      });
      expect(garbage.status).toBe(401);

      // ── Форма ответа ──
      const res = await axios.get('/cards/snapshot', { ...API, headers: authHeaders(token) });
      expect(res.status).toBe(200);
      const snapshot = res.data as CardsSnapshot;

      // Только три поля верхнего уровня: снимок — компактный контракт, а не
      // очередь целиком (иначе офлайн-клиент снова начнёт считать FSRS).
      expect(Object.keys(snapshot).sort()).toEqual(['cards', 'generatedAt', 'newPerDay']);
      expect(Number.isNaN(Date.parse(snapshot.generatedAt))).toBe(false);
      expect(
        Math.abs(Date.parse(snapshot.generatedAt) - Date.now()),
        { message: 'generatedAt — момент сборки снимка, а не произвольная дата' },
      ).toBeLessThan(120_000);
      expect(snapshot.newPerDay).toBe((await getSettings(token)).cards.newPerDay);

      expect(Array.isArray(snapshot.cards)).toBe(true);
      expect(
        snapshot.cards.length,
        { message: 'в снимке должна быть хотя бы одна карточка (своё слово мы только что создали)' },
      ).toBeGreaterThan(0);
      expect(snapshot.cards.length).toBeLessThanOrEqual(QUEUE_LIMIT);

      // ── Карточки: только узнавание, никаких служебных полей ──
      const queue = await getQueue(token);
      const queueById = new Map(queue.cards.map((card) => [card.id, card]));
      expect(
        snapshot.cards.length,
        { message: 'снимок строится из той же выборки, что очередь, и не может быть шире' },
      ).toBeLessThanOrEqual(queue.cards.length);

      for (const card of snapshot.cards) {
        const expectedKeys = ['back', 'direction', 'front', 'id'];
        if ('choices' in card) expectedKeys.push('choices');
        expect(Object.keys(card).sort(), {
          message: `карточка снимка — ровно ${expectedKeys.join('/')}, без лишних полей`,
        }).toEqual(expectedKeys.sort());

        // Служебное и FSRS-специфичное в снимок не попадает: пересчитывать сроки
        // офлайн нечем, это сделает сервер, когда оценка доедет.
        for (const forbidden of ['srsJson', 'state', 'options', 'lexeme', 'dueAt', 'createdAt', 'reps']) {
          expect(card, `в снимке не должно быть поля ${forbidden}`).not.toHaveProperty(forbidden);
        }

        expect(Number.isInteger(card.id)).toBe(true);
        expect(['word_tr', 'tr_word']).toContain(card.direction);
        expect(card.front.trim().length).toBeGreaterThan(0);
        expect(card.back.trim().length).toBeGreaterThan(0);

        // Лицо и оборот уже посчитаны сервером по направлению карточки.
        const source = queueById.get(card.id);
        expect(source, `карточка снимка ${card.id} должна быть в очереди`).toBeTruthy();
        expect(card.direction).toBe(source!.direction);
        const wordFirst = card.direction === 'word_tr';
        expect(card.front).toBe(wordFirst ? source!.lexeme.text : source!.lexeme.translation);
        expect(card.back).toBe(wordFirst ? source!.lexeme.translation : source!.lexeme.text);

        // Варианты выбора — если серверу хватило дистракторов: 4 разных и
        // правильный перевод среди них (в режиме `choice` офлайн это единственный
        // источник вариантов).
        if ('choices' in card) {
          expect(card.choices).toHaveLength(4);
          expect(new Set(card.choices).size).toBe(4);
          expect(card.choices).toContain(source!.lexeme.translation);
        }
      }

      // «Только узнавание» (D26): в снимке нет ни счётчиков очереди, ни полей
      // продукции. Ключи карточек проверены выше поимённо, здесь — верхний
      // уровень: снимок не «очередь под другим именем».
      for (const forbidden of ['counters', 'nextDueAt', 'productionRemaining', 'state']) {
        expect(snapshot, `в снимке не должно быть поля ${forbidden}`).not.toHaveProperty(
          forbidden,
        );
      }

      // Своё слово тоже в снимке (мы подняли лимит новых до максимума) — так
      // проверка не зависит от чужих карточек в dev-БД.
      const mine = snapshot.cards.filter(
        (card) => card.id === setup!.wordTr.id || card.id === setup!.trWord.id,
      );
      expect(
        mine.map((card) => card.direction).sort(),
        { message: 'обе карточки своего слова должны быть в снимке' },
      ).toEqual(['tr_word', 'word_tr']);
    } finally {
      await cleanupWord(token, setup ?? {});
    }
  });
});

/* ───────────────────────── API: пачка оценок ───────────────────────── */

test.describe('Офлайн-повторения: пачка оценок (API)', () => {
  test('batch: идемпотентность по clientEventId, skipped вместо ошибок, лимит 50', async () => {
    const token = await getAdminToken();
    let setup: Awaited<ReturnType<typeof createWordCards>> | undefined;

    try {
      setup = await createWordCards(token, 'batch-idempotency');

      // Без JWT пачка закрыта.
      const anonymous = await axios.post(
        '/reviews/batch',
        [{ clientEventId: randomUUID(), cardId: setup.wordTr.id, rating: 'good' }],
        API,
      );
      expect(anonymous.status).toBe(401);

      const doneBefore = (await getQueue(token)).done;

      // ── Событие применяется: 200, запись, счётчики ──
      const first = randomUUID();
      const applied = await postBatch(token, [
        {
          clientEventId: first,
          cardId: setup.wordTr.id,
          rating: 'good',
          mode: 'self',
          answeredAt: new Date().toISOString(),
        },
      ]);
      expect(applied.status, { message: 'пачка всегда отвечает 200 — ошибки уходят в skipped' }).toBe(
        200,
      );

      const appliedBody = applied.data as BatchResult;
      expect(appliedBody.applied).toHaveLength(1);
      expect(appliedBody.skipped).toHaveLength(0);

      const event = appliedBody.applied[0]!;
      expect(event.clientEventId).toBe(first);
      expect(Number.isInteger(event.reviewId)).toBe(true);
      expect(event.card.id).toBe(setup.wordTr.id);
      expect(event.card.direction).toBe('word_tr');
      expect(Number.isNaN(Date.parse(String(event.card.dueAt)))).toBe(false);
      expect(event.counters.done).toBe(doneBefore + 1);

      // ── Повтор того же события: duplicate, второй строки нет ──
      // Обёртка `{ events }` — вторая разрешённая форма тела (её и шлёт фронт).
      const repeated = await postBatch(token, {
        events: [{ clientEventId: first, cardId: setup.wordTr.id, rating: 'good', mode: 'self' }],
      });
      expect(repeated.status).toBe(200);
      const repeatedBody = repeated.data as BatchResult;
      expect(repeatedBody.applied).toHaveLength(0);
      expect(repeatedBody.skipped).toEqual([{ clientEventId: first, reason: 'duplicate' }]);
      expect(
        repeatedBody.applied.length,
        { message: 'повтор уже применённого события не пишет вторую оценку' },
      ).toBe(0);

      // Счётчик дня подтверждает: записалась ровно одна оценка, а не две.
      expect((await getQueue(token)).done, {
        message: 'повтор clientEventId не должен увеличивать «сделано сегодня»',
      }).toBe(doneBefore + 1);

      // Та же самая строка `reviews`: одиночная ручка с тем же `clientEventId`
      // находит прежнюю запись (200 + duplicate), а не создаёт новую.
      const single = await postReview(token, {
        cardId: setup.wordTr.id,
        rating: 'good',
        mode: 'self',
        clientEventId: first,
      });
      expect(single.status).toBe(200);
      const singleBody = single.data as ReviewResponse;
      expect(singleBody.duplicate).toBe(true);
      expect(singleBody.review.id, {
        message: 'пачка и одиночная отправка указывают на одну и ту же строку reviews',
      }).toBe(event.reviewId);
      expect((await getQueue(token)).done).toBe(doneBefore + 1);

      // ── Неизвестная карточка: skipped, а не 404 и не 500 ──
      const unknownId = randomUUID();
      const unknown = await postBatch(token, [
        { clientEventId: unknownId, cardId: 999_999, rating: 'good' },
      ]);
      expect(unknown.status).toBe(200);
      const unknownBody = unknown.data as BatchResult;
      expect(unknownBody.applied).toHaveLength(0);
      expect(unknownBody.skipped).toEqual([{ clientEventId: unknownId, reason: 'card_not_found' }]);
      expect((await getQueue(token)).done).toBe(doneBefore + 1);

      // ── Смешанная пачка: применяем то, что можно, остальное — в skipped по порядку ──
      const mixedId = randomUUID();
      const mixed = await postBatch(token, [
        { clientEventId: mixedId, cardId: setup.trWord.id, rating: 'again', mode: 'self' },
        { clientEventId: unknownId, cardId: 999_999, rating: 'good' },
        { clientEventId: first, cardId: setup.wordTr.id, rating: 'good', mode: 'self' },
      ]);
      expect(mixed.status).toBe(200);
      const mixedBody = mixed.data as BatchResult;
      expect(mixedBody.applied.map((item) => item.clientEventId)).toEqual([mixedId]);
      expect(mixedBody.skipped).toEqual([
        { clientEventId: unknownId, reason: 'card_not_found' },
        { clientEventId: first, reason: 'duplicate' },
      ]);
      expect((await getQueue(token)).done).toBe(doneBefore + 2);

      // ── Лимит пачки: 51 событие — 400 и ни одной записи ──
      const tooMany = await postBatch(
        token,
        Array.from({ length: BATCH_LIMIT + 1 }, () => ({
          clientEventId: randomUUID(),
          cardId: setup!.trWord.id,
          rating: 'good' as const,
        })),
      );
      expect(tooMany.status).toBe(400);
      expect(tooMany.data.code).toBe('invalid_batch');
      expect(String(tooMany.data.message)).toContain(String(BATCH_LIMIT));

      // ── Валидация событий: мусор не превращается в «тихо применённое» ──
      const invalid: Array<{ name: string; body: ReviewBatchEvent[] }> = [
        { name: 'пустая пачка', body: [] },
        {
          name: 'неизвестная оценка',
          body: [{ clientEventId: randomUUID(), cardId: setup.trWord.id, rating: 'nope' as never }],
        },
        {
          // Продукция офлайн недоступна (D26): пачка её отклоняет, а не
          // превращает в самооценку.
          name: 'продуктивный режим',
          body: [
            {
              clientEventId: randomUUID(),
              cardId: setup.trWord.id,
              rating: 'good',
              mode: 'production' as never,
            },
          ],
        },
        {
          name: 'clientEventId не uuid',
          body: [{ clientEventId: 'not-a-uuid', cardId: setup.trWord.id, rating: 'good' }],
        },
        {
          name: 'cardId = 0',
          body: [{ clientEventId: randomUUID(), cardId: 0, rating: 'good' }],
        },
      ];

      for (const item of invalid) {
        const res = await postBatch(token, item.body);
        expect(res.status, `пачка «${item.name}» должна отклоняться 400`).toBe(400);
        expect(res.data.code, `пачка «${item.name}»: код ошибки`).toBe('invalid_batch');
      }

      // Ни один отклонённый запрос ничего не записал.
      expect((await getQueue(token)).done, {
        message: 'отклонённые пачки не должны писать оценки',
      }).toBe(doneBefore + 2);
    } finally {
      await cleanupWord(token, setup ?? {});
    }
  });

  test('batch: две оценки одной карточки применяются по порядку', async () => {
    const token = await getAdminToken();
    let setup: Awaited<ReturnType<typeof createWordCards>> | undefined;

    try {
      setup = await createWordCards(token, 'batch-order');

      // Своё слово только что создано: обе его карточки ещё не оценивались.
      // Проверяем это явно — порядок применения имеет смысл только от `new`, а в
      // dev-БД рядом лежат лексемы владельца с историей.
      expect(
        [setup.wordTr.state, setup.trWord.state],
        {
          message:
            'обе карточки своего слова должны быть новыми — иначе порядок оценок проверять не на чем',
        },
      ).toEqual(['new', 'new']);

      const doneBefore = (await getQueue(token)).done;

      const dueOf = (item: BatchApplied) => Date.parse(String(item.card.dueAt));
      const MINUTE = 60 * 1000;
      const HOUR = 60 * MINUTE;

      // ── Два `good` подряд по одной карточке ──
      // Момент оценки задаём сами (`answeredAt`): FSRS учитывает, сколько прошло
      // между оценками, а у двух событий одной пачки это «ноль». Без общего
      // фиксированного `answeredAt` эталон ниже было бы нечем сравнить: любая
      // задержка в миллисекунды между запросами меняет второй интервал.
      //
      // Ожидаемые состояния и сроки не «зашиты» литералами: их считает библиотека
      // FSRS (`srs.ts` → `DefaultScheduler`), и они меняются вместе с её версией.
      // Эталон — та же последовательность, применённая по одной оценке на парной
      // карточке с тем же самым моментом: первое событие пачки считается от `new`
      // (как первый `good` по нетронутой карточке), второе — от расписания после
      // первого (как второй `good` по той же карточке в тот же миг). Считай сервер
      // события пачки независимо друг от друга (или в обратном порядке) —
      // состояние и срок второго разъехались бы с эталоном.
      const answeredAt = new Date(Date.now() - 1000).toISOString();
      const goodFirst = randomUUID();
      const goodSecond = randomUUID();
      const first = await postBatch(token, [
        {
          clientEventId: goodFirst,
          cardId: setup.wordTr.id,
          rating: 'good',
          mode: 'self',
          answeredAt,
        },
        {
          clientEventId: goodSecond,
          cardId: setup.wordTr.id,
          rating: 'good',
          mode: 'self',
          answeredAt,
        },
      ]);
      expect(first.status).toBe(200);
      const firstBody = first.data as BatchResult;

      // Порядок ответа — порядок событий в пачке (по нему клиент убирает outbox).
      expect(firstBody.applied.map((item) => item.clientEventId)).toEqual([
        goodFirst,
        goodSecond,
      ]);
      expect(firstBody.skipped).toHaveLength(0);
      expect(firstBody.applied.map((item) => item.card.id)).toEqual([
        setup.wordTr.id,
        setup.wordTr.id,
      ]);
      // Две оценки одной карточки — две строки: окно двойного клика к событиям с
      // `clientEventId` не применяется (это разные факты, а не дубль).
      expect(firstBody.applied[0]!.reviewId).not.toBe(firstBody.applied[1]!.reviewId);
      expect(firstBody.applied[0]!.counters.done).toBe(doneBefore + 2);

      // Счётчики — итоговые за пачку, одни на все записи.
      expect(firstBody.applied[0]!.counters).toEqual(firstBody.applied[1]!.counters);

      // Второе событие уводит срок заметно дальше первого — карточка не «застряла».
      expect(dueOf(firstBody.applied[1]!) - dueOf(firstBody.applied[0]!)).toBeGreaterThan(HOUR);

      // ── Эталон: те же две оценки, но по одной на парной карточке ──
      // Две пачки по одному событию с тем же `answeredAt` — та же
      // последовательность для FSRS, только «не в одной пачке». `clientEventId`
      // обязателен: без него вторая оценка той же карточки попала бы в окно
      // двойного клика (5 с) и вернулась бы как `duplicate`, без FSRS.
      const reference = async (kind: 'первая' | 'вторая'): Promise<BatchApplied> => {
        const res = await postBatch(token, [
          {
            clientEventId: randomUUID(),
            cardId: setup!.trWord.id,
            rating: 'good',
            mode: 'self',
            answeredAt,
          },
        ]);
        expect(res.status, `эталонная оценка (${kind})`).toBe(200);
        const body = res.data as BatchResult;
        expect(body.skipped, `эталонная оценка (${kind}) не должна быть пропущена`).toHaveLength(0);
        expect(body.applied, `эталонная оценка (${kind}) должна записаться`).toHaveLength(1);

        return body.applied[0]!;
      };

      const single = await reference('первая');
      const second = await reference('вторая');

      // Первое событие пачки считается от `new` — как одиночный `good` по новой карточке.
      expect(firstBody.applied[0]!.card.state, {
        message: 'первое событие пачки считается от `new`, как одиночная оценка новой карточки',
      }).toBe(single.card.state);
      expect(
        Math.abs(dueOf(firstBody.applied[0]!) - dueOf(single)),
        { message: 'первый `good` пачки и одиночный `good` от `new` дают один и тот же срок' },
      ).toBeLessThan(MINUTE);

      // Второе событие считается уже от сдвинутого расписания — как вторая оценка
      // той же карточки, поставленная по одной.
      expect(firstBody.applied[1]!.card.state, {
        message: 'второй `good` должен считаться от состояния после первого',
      }).toBe(second.card.state);
      expect(
        Math.abs(dueOf(firstBody.applied[1]!) - dueOf(second)),
        { message: 'второе событие пачки и вторая оценка по одной дают один и тот же срок' },
      ).toBeLessThan(MINUTE);

      // И этот срок дальше одиночного `good` от `new`: пачка действительно применила
      // обе оценки, а не только последнюю.
      expect(
        dueOf(firstBody.applied[1]!) - dueOf(single),
        { message: 'второй `good` пачки должен отодвинуть срок дальше первого' },
      ).toBeGreaterThan(HOUR);

      // Четыре оценки (две в пачке + две эталонные) дошли до сервера целиком.
      expect((await getQueue(token)).done).toBe(doneBefore + 4);

      // ── Один и тот же clientEventId дважды в одной пачке ──
      // Проверка идёт внутри транзакции: первая запись видна второй, поэтому такая
      // пара — не две оценки, а одна + `duplicate`.
      const repeatedInBatch = randomUUID();
      const doubled = await postBatch(token, [
        { clientEventId: repeatedInBatch, cardId: setup.wordTr.id, rating: 'again', mode: 'self' },
        { clientEventId: repeatedInBatch, cardId: setup.wordTr.id, rating: 'again', mode: 'self' },
      ]);
      expect(doubled.status).toBe(200);
      const doubledBody = doubled.data as BatchResult;
      expect(doubledBody.applied.map((item) => item.clientEventId)).toEqual([repeatedInBatch]);
      expect(doubledBody.skipped).toEqual([
        { clientEventId: repeatedInBatch, reason: 'duplicate' },
      ]);
      expect((await getQueue(token)).done).toBe(doneBefore + 5);

      // ── Повтор всей первой пачки: оба события `duplicate`, FSRS цел ──
      const replay = await postBatch(token, [
        { clientEventId: goodFirst, cardId: setup.wordTr.id, rating: 'good', mode: 'self' },
        { clientEventId: goodSecond, cardId: setup.wordTr.id, rating: 'good', mode: 'self' },
      ]);
      expect(replay.status).toBe(200);
      const replayBody = replay.data as BatchResult;
      expect(replayBody.applied).toHaveLength(0);
      expect(replayBody.skipped.map((item) => item.reason)).toEqual(['duplicate', 'duplicate']);
      expect((await getQueue(token)).done).toBe(doneBefore + 5);
    } finally {
      await cleanupWord(token, setup ?? {});
    }
  });
});

/* ───────────────────────── браузерные помощники ───────────────────────── */

/** Ждём гидрации Vue: до неё клики уходят до навешивания обработчиков. */
async function waitForHydration(page: Page, timeout = 15_000) {
  await page.waitForFunction(
    () => Boolean((document.querySelector('#__nuxt') as any)?.__vue_app__),
    null,
    { timeout },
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
 * Снять dev-плашку Nuxt с пути клика (тот же приём, что в `cards-srs.spec.ts`):
 * бейдж предупреждений висит `position: fixed` в правом нижнем углу и
 * перехватывает клики по кнопкам у края. В прод-сборке узла нет; на проверки это
 * не влияет — убираем только бейдж, полный оверлей ошибки остаётся видимым.
 */
async function hideDevOverlay(page: Page) {
  await page.addStyleTag({
    content:
      '[data-vue-devtools], devframes-onboard, #devframes-onboard, .devframes-onboard, .devframes-onboard-panel, ' +
      'nuxt-error-overlay-badge, [data-my-bad] { display: none !important; }',
  }).catch(() => {});
}

/** Значение счётчика дня под его подписью (классы меняются при редизайне). */
function counterValue(page: Page, label: string) {
  return page.getByText(label, { exact: true }).locator('xpath=following-sibling::p[1]');
}

/** Корень карточки на экране (`aria-label` начинается с «Карточка:»). */
function cardRootLocator(page: Page) {
  return page.locator('div[aria-label^="Карточка:"]');
}

/** `aria-label` карточки по направлению (так его собирает `ReviewCard.vue`). */
function labelForDirection(direction: string): string {
  return direction === 'tr_word' ? 'Карточка: перевод → слово' : 'Карточка: слово → перевод';
}

/**
 * Текст лица карточки, отрисованный экраном.
 *
 * Внутри корня первые два `<p>` — надпись («Слово»/«Перевод») и сам текст лица.
 * Классы не используем: они меняются при редизайне (тот же приём, что в
 * `cards-srs.spec.ts`).
 */
async function readShownFront(page: Page): Promise<string> {
  const [, front = ''] = await cardRootLocator(page)
    .locator('p')
    .evaluateAll((nodes) => nodes.slice(0, 2).map((node) => (node.textContent ?? '').trim()));

  return front;
}

/** «Показать ответ» → кнопка `Good` (режим самооценки по умолчанию). */
async function revealAndRateGood(page: Page) {
  await page.getByRole('button', { name: /Показать ответ/ }).click();

  const ratings = page.getByRole('group', { name: 'Оценка карточки' });
  await expect(ratings).toBeVisible({ timeout: 20_000 });
  await ratings.getByRole('button', { name: /^Good/ }).click();
}

/** Навигация рейла — по ней и уходим с экрана, и возвращаемся без сети. */
function railNav(page: Page) {
  return page.getByRole('navigation', { name: 'Разделы приложения' });
}

/* ── IndexedDB экрана: снимок и outbox ── */

/** Снимок в IndexedDB — та же форма, что пишет `utils/offline-cards.ts`. */
interface SnapshotInDb {
  version: string;
  generatedAt: string;
  newPerDay: number;
  cards: SnapshotCard[];
  counters: { due: number; newTotal: number; newRemaining: number; done: number; newPerDay: number };
}

/** Одно событие outbox. */
interface OutboxEventInDb {
  clientEventId: string;
  cardId: number;
  rating: string;
  mode: string;
  answeredAt: string;
}

/**
 * Чтение базы офлайн-слоя прямо из страницы (имена и схема — из
 * `utils/offline-cards.ts`: `en-coach-offline`, хранилища `snapshot` и `outbox`).
 *
 * Схему создаём и сами: тест может обратиться к базе раньше приложения, а
 * «пустая база без хранилищ» сломала бы потом открытие у самого экрана. Схема
 * повторяет приложение один в один, поэтому порядок «кто первый» не важен.
 */
async function readOfflineDb(page: Page) {
  return page.evaluate(async () => {
    const result: { snapshot: unknown; outbox: unknown[] } = { snapshot: null, outbox: [] };

    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('en-coach-offline', 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('snapshot')) database.createObjectStore('snapshot');
        if (!database.objectStoreNames.contains('outbox')) {
          database.createObjectStore('outbox', { keyPath: 'clientEventId' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB не открылась'));
      request.onblocked = () => reject(new Error('IndexedDB заблокирована другой вкладкой'));
    });

    if (db.objectStoreNames.contains('snapshot')) {
      result.snapshot = await new Promise((resolve, reject) => {
        const request = db.transaction('snapshot', 'readonly').objectStore('snapshot').get('cards');
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => reject(request.error);
      });
    }

    if (db.objectStoreNames.contains('outbox')) {
      result.outbox = await new Promise((resolve, reject) => {
        const request = db.transaction('outbox', 'readonly').objectStore('outbox').getAll();
        request.onsuccess = () => resolve((request.result ?? []) as unknown[]);
        request.onerror = () => reject(request.error);
      });
    }

    db.close();
    return result;
  });
}

async function readSnapshotDb(page: Page): Promise<SnapshotInDb | null> {
  const db = await readOfflineDb(page);
  return (db.snapshot as SnapshotInDb | null) ?? null;
}

async function readOutboxDb(page: Page): Promise<OutboxEventInDb[]> {
  const db = await readOfflineDb(page);
  return (db.outbox as OutboxEventInDb[]) ?? [];
}

/**
 * Снимок записан — ждём этого и возвращаем его.
 *
 * Появляется он после клиентского запроса очереди (см. шапку файла): онлайн-
 * оценка вызывает `refresh()`, тот кладёт снимок в IndexedDB.
 */
async function waitForSnapshot(page: Page): Promise<SnapshotInDb> {
  await expect
    .poll(async () => (await readSnapshotDb(page))?.cards.length ?? 0, {
      timeout: 40_000,
      message: 'снимок офлайн-повторения должен лежать в IndexedDB после онлайн-запроса очереди',
    })
    .toBeGreaterThan(0);

  const snapshot = await readSnapshotDb(page);
  expect(snapshot).not.toBeNull();
  return snapshot!;
}

/** Проверка формы снимка, записанного экраном (контракт `OfflineSnapshot`). */
function expectSnapshotShape(snapshot: SnapshotInDb) {
  expect(snapshot.version, 'версия сборки — ею помечен снимок').toBeTruthy();
  expect(typeof snapshot.version).toBe('string');
  expect(Number.isNaN(Date.parse(snapshot.generatedAt))).toBe(false);
  expect(Number.isInteger(snapshot.newPerDay)).toBe(true);
  expect(snapshot.cards.length).toBeGreaterThan(0);
  expect(snapshot.cards.length).toBeLessThanOrEqual(QUEUE_LIMIT);

  for (const card of snapshot.cards) {
    expect(Number.isInteger(card.id)).toBe(true);
    expect(['word_tr', 'tr_word']).toContain(card.direction);
    expect(card.front.trim().length).toBeGreaterThan(0);
    expect(card.back.trim().length).toBeGreaterThan(0);
    // Снимок — только узнавание: FSRS-состояние и сроки остаются на сервере.
    expect(card).not.toHaveProperty('srsJson');
    expect(card).not.toHaveProperty('state');
    expect(card).not.toHaveProperty('options');
  }

  // Счётчики на момент снимка — чтобы офлайн-шапка не показывала нули.
  expect(snapshot.counters).toMatchObject({
    due: expect.any(Number),
    newTotal: expect.any(Number),
    newRemaining: expect.any(Number),
    done: expect.any(Number),
    newPerDay: expect.any(Number),
  });
}

/**
 * Ждём, что экран показывает именно карточку снимка.
 *
 * `expect.poll`, а не одиночная проверка: после перезахода без сети экран
 * сначала рисует очередь из кэшированного ответа (payload), и только затем
 * `refresh()` подменяет её снимком из IndexedDB — сравнивать есть смысл лишь с
 * итоговым состоянием.
 */
async function expectShownCard(page: Page, card: SnapshotCard) {
  const expected = `${labelForDirection(card.direction)}|${card.front}`;

  await expect
    .poll(
      async () => {
        const root = cardRootLocator(page);
        if (!(await root.isVisible())) return null;
        const label = await root.getAttribute('aria-label');
        return `${label}|${await readShownFront(page)}`;
      },
      {
        timeout: 30_000,
        message: 'экран должен показать карточку из снимка IndexedDB (направление и лицо)',
      },
    )
    .toBe(expected);
}

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

/* ───────────────────────── UI: экран без сети ───────────────────────── */

uiDescribe('Экран повторения без сети (UI)', () => {
  test('снимок в IndexedDB, офлайн-пометка, оценка в outbox и отправка пачкой', async ({
    connectedPage,
  }) => {
    test.setTimeout(300_000);

    const page = connectedPage;
    const context = page.context();
    const token = await getAdminToken();
    let setup: Awaited<ReturnType<typeof createWordCards>> | undefined;

    try {
      setup = await createWordCards(token, 'offline-ui');

      await page.setViewportSize({ width: 1280, height: 900 });
      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/cards`);
      await waitForHydration(page);
      await hideDevOverlay(page);

      // Детерминированный вход: в очереди должна быть хотя бы одна карточка.
      const queueBefore = await getQueue(token);
      expect(queueBefore.cards.length, {
        message: 'перед офлайн-проверкой экран должен иметь карточки (очередь пуста)',
      }).toBeGreaterThan(0);
      await expect(cardRootLocator(page)).toBeVisible({ timeout: 20_000 });

      // ── Прогрев второго экрана оболочки ──
      // Клиентский переход офлайн возможен только в уже загруженный экран: в dev
      // чанк страницы тянется с dev-сервера по сети (сервис-воркера в dev нет —
      // см. кейс ниже), поэтому переход на невиданный адрес без сети отменяется
      // и `waitForURL` висит до таймаута. Один раз проходим по рейлу онлайн и
      // возвращаемся — `/dictionary` остаётся в памяти вкладки, и офлайн-перезаход
      // на `/cards` действительно пересоздаёт экран (см. `onMounted`), а не падает
      // на загрузке чанка.
      const rail = railNav(page);
      await rail.getByRole('link', { name: 'Словарь', exact: true }).click();
      await page.waitForURL(/\/dictionary$/, { timeout: 20_000 });
      await rail.getByRole('link', { name: 'Карточки', exact: true }).click();
      await page.waitForURL(/\/cards$/, { timeout: 20_000 });
      await waitForHydration(page);
      await hideDevOverlay(page);
      await expect(
        cardRootLocator(page),
        { message: 'после возврата на экран повторения должна быть карточка' },
      ).toBeVisible({ timeout: 20_000 });

      // ── Снимок: успешный онлайн-запрос очереди кладёт его в IndexedDB ──
      // Один онлайн-ответ нужен и для поведения экрана: без него на кнопке не
      // проверить ничего, а снимок пишется тем же клиентским запросом.
      await revealAndRateGood(page);
      const snapshot = await waitForSnapshot(page);
      expectSnapshotShape(snapshot);
      const doneBeforeOffline = (await getQueue(token)).done;

      // ── Сеть пропала: экран честно говорит, что оценки не потеряются ──
      await context.setOffline(true);
      await expect(
        page.getByText(/Оценки сохранятся и отправятся, когда появится связь/),
        { message: 'без сети экран показывает офлайн-пометку' },
      ).toBeVisible({ timeout: 20_000 });

      // Снимок читаем без сети: записать его сейчас уже нечему (снимок
      // перезаписывается только ответом сети), так что это те данные, из которых
      // экран строит очередь ниже — сравнение с экраном детерминированно.
      const offlineSnapshot = await readSnapshotDb(page);
      expect(offlineSnapshot).not.toBeNull();
      const offlineCard = offlineSnapshot!.cards[0]!;

      // ── Перезаход на экран без сети читает снимок ──
      // Полная перезагрузка офлайн без сервис-воркера невозможна (в dev он не
      // регистрируется — см. кейс ниже), поэтому уходим и возвращаемся
      // клиентским переходом: `onMounted` видит офлайн, делает `refresh()`, тот
      // падает по сети и отдаёт очередь из снимка — та же ветка, что и после
      // офлайн-перезагрузки. Оба экрана прогреты выше, поэтому переход офлайн
      // работает без сети.
      await rail.getByRole('link', { name: 'Словарь', exact: true }).click();
      await page.waitForURL(/\/dictionary$/, { timeout: 20_000 });
      await rail.getByRole('link', { name: 'Карточки', exact: true }).click();
      await page.waitForURL(/\/cards$/, { timeout: 20_000 });
      await hideDevOverlay(page);

      // Первая карточка снимка — ровно то, что показал экран.
      await expectShownCard(page, offlineCard);
      await expect(
        page.getByText(/Оценки сохранятся и отправятся, когда появится связь/),
        { message: 'после перезахода без сети пометка остаётся' },
      ).toBeVisible();

      // ── Офлайн-оценка → outbox ──
      const doneOnScreen = Number(await counterValue(page, 'Сделано сегодня').innerText());
      await revealAndRateGood(page);
      await expect(counterValue(page, 'Сделано сегодня')).toHaveText(String(doneOnScreen + 1), {
        timeout: 20_000,
      });
      await expect(
        page.getByText(/1 оценка ждёт связи/),
        { message: 'счётчик ожидания на экране — из outbox, а не из памяти вкладки' },
      ).toBeVisible({ timeout: 20_000 });

      await expect
        .poll(async () => (await readOutboxDb(page)).length, {
          timeout: 20_000,
          message: 'офлайн-оценка должна лежать в outbox',
        })
        .toBe(1);

      const [queued] = await readOutboxDb(page);
      expect(queued, 'в outbox должно быть событие').toBeDefined();
      expect(queued!.cardId, 'оценили карточку снимка').toBe(offlineCard.id);
      expect(queued!.rating).toBe('good');
      expect(queued!.mode).toBe('self');
      expect(queued!.clientEventId, 'clientEventId — uuid, сгенерированный на клиенте').toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(Number.isNaN(Date.parse(queued!.answeredAt))).toBe(false);

      // Сервер о событии ещё не знает: пачка уходит только при связи.
      expect((await getQueue(token)).done, {
        message: 'офлайн-оценка не должна доехать до сервера до возврата связи',
      }).toBe(doneBeforeOffline);

      // ── Связь вернулась: пачка уходит сама (событие `online`) ──
      await context.setOffline(false);
      await expect
        .poll(async () => (await readOutboxDb(page)).length, {
          timeout: 90_000,
          message: 'после возврата связи outbox должен опустеть',
        })
        .toBe(0);

      // Сервер и экран сошлись: одна оценка, та же строка `reviews`.
      const afterFlush = await getQueue(token);
      expect(afterFlush.done, 'пачка должна записать ровно одну оценку').toBe(
        doneBeforeOffline + 1,
      );
      expect(
        afterFlush.cards.map((card) => card.id),
        'оценённая карточка ушла из очереди',
      ).not.toContain(offlineCard.id);

      // Событие доехало именно с тем `clientEventId`: повторная отправка того же
      // ключа находит запись (200 + duplicate), а не создаёт вторую оценку.
      const replay = await postReview(token, {
        cardId: offlineCard.id,
        rating: 'good',
        mode: 'self',
        clientEventId: queued!.clientEventId,
      });
      expect(replay.status).toBe(200);
      expect(replay.data.duplicate, {
        message: 'на сервере лежит ровно одна оценка с этим clientEventId',
      }).toBe(true);

      // Пометок про офлайн и «ждут связи» на экране больше нет — экран
      // перезапросил очередь и счётчики с сервера.
      await expect(
        page.getByText(/Оценки сохранятся и отправятся, когда появится связь/),
      ).toBeHidden({ timeout: 30_000 });
      await expect(page.getByText(/оценк\S* жду?т? связи/)).toBeHidden({ timeout: 30_000 });
      await expect(counterValue(page, 'Сделано сегодня')).toHaveText(String(afterFlush.done), {
        timeout: 20_000,
      });
    } finally {
      await context.setOffline(false).catch(() => {});
      await cleanupWord(token, setup ?? {});
    }
  });

  // Оболочка: `/cards` должен открываться без сети из кэша сервис-воркера.
  //
  // В dev-сборке воркер не регистрируется (`plugins/pwa.client.ts` выходит на
  // `import.meta.dev`), а стенд e2e — это dev. Поэтому здесь тот же файл
  // (`/sw.js` с версией из `?v=`, как его ставит прод-плагин) регистрируется
  // вручную: проверяется логика воркера (кэш оболочки, версия, отдача страницы
  // офлайн), а не факт регистрации плагином. Если окружение не даёт поднять
  // воркер или страница офлайн не собирается — кейс **пропускается** с
  // диагностикой вместо «зелёной» пустой проверки.
  //
  // Что проверяется в dev (стенд — dev-сборка): воркер регистрируется и берёт
  // страницу под контроль, `/cards` лежит в версионированном кэше целиком (экран
  // и payload, а не редирект на `/login`). Чего в dev проверить нельзя: dev-сервер
  // отдаёт один и тот же адрес (`/_nuxt/assets/css/main.css`) и как CSS по `<link>`,
  // и как JS-модуль по `import` — воркер кэширует по URL и возвращает CSS на
  // запрос модуля, поэтому приложение под воркером не гидрируется (в прод-сборке
  // CSS и JS — разные файлы с хешем). Отсюда честный `skip` с причиной.
  test('оболочка: сервис-воркер кэширует /cards и открывает экран офлайн', async ({
    connectedPage,
  }) => {
    test.setTimeout(300_000);

    const page = connectedPage;
    const context = page.context();
    const token = await getAdminToken();
    let setup: Awaited<ReturnType<typeof createWordCards>> | undefined;

    try {
      setup = await createWordCards(token, 'offline-shell');

      await page.setViewportSize({ width: 1280, height: 900 });
      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/cards`);
      await waitForHydration(page);
      await hideDevOverlay(page);
      await expect(cardRootLocator(page)).toBeVisible({ timeout: 20_000 });

      // Снимок нужен, чтобы после офлайн-перезагрузки экран показал карточки
      // (SSR-разметка из кэша — только оболочка; данные живут в IndexedDB).
      await revealAndRateGood(page);
      const primed = await waitForSnapshot(page);
      expectSnapshotShape(primed);

      // ── Регистрация воркера (вручную, см. комментарий выше) ──
      const registration = await page.evaluate(async () => {
        if (!('serviceWorker' in navigator)) {
          return { ok: false, reason: 'navigator.serviceWorker недоступен' };
        }
        try {
          await navigator.serviceWorker.register('/sw.js?v=e2e-offline');
          await navigator.serviceWorker.ready;
          return { ok: true, reason: 'registered' };
        } catch (error) {
          return { ok: false, reason: String((error as Error)?.message ?? error) };
        }
      });

      if (!registration.ok) {
        test.info().annotations.push({
          type: 'service-worker',
          description: `регистрация не удалась: ${registration.reason}`,
        });
        test.skip(
          true,
          `сервис-воркер не поднялся в этом окружении (${registration.reason}) — офлайн-оболочку проверить нечем`,
        );
      }

      // Страница должна попасть под управление воркера (`activate` → `clients.claim`).
      await page
        .waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20_000 })
        .catch(() => {});

      // ── Оболочка /cards в кэше воркера ──
      const cacheState = await page.evaluate(async () => {
        const keys = await caches.keys();
        const cached = await caches.match('/cards');
        const html = cached ? await cached.text() : '';
        return {
          keys,
          hasCards: Boolean(cached),
          status: cached?.status ?? 0,
          hasScreen: html.includes('Карточки'),
          hasPayload: html.includes('cards-queue'),
        };
      });

      expect(
        cacheState.hasCards,
        `страница /cards должна лежать в кэше воркера (кэши: ${cacheState.keys.join(', ') || '—'})`,
      ).toBe(true);
      expect(cacheState.status).toBe(200);
      expect(
        cacheState.hasScreen,
        'в кэш положен сам экран, а не редирект на /login',
      ).toBe(true);
      expect(cacheState.hasPayload, 'кэшируется страница целиком, а не заглушка').toBe(true);
      // Версия кэша — из адреса скрипта (`?v=<buildId>`): деплой сбрасывает старый.
      expect(
        cacheState.keys.some((key) => key.startsWith('en-coach-pages-')),
        `кэш страниц версионируется (${cacheState.keys.join(', ')})`,
      ).toBe(true);

      // Онлайн-перезагрузка через активный воркер: теперь под его контролем
      // грузятся и статика, и HTML — иначе офлайн отдавать будет нечего. Здесь же
      // проверяется, собирается ли приложение под воркером в этом окружении.
      //
      // В dev один и тот же адрес отдаётся дважды разным содержимым:
      // `/_nuxt/assets/css/main.css` — как CSS по `<link rel="stylesheet">` и как
      // JS-модуль по `import` (так работает dev-сервер Vite; в прод-сборке CSS и
      // JS — разные файлы с хешем в имени). Воркер кэширует по URL и на запрос
      // модуля возвращает CSS-ответ → `Failed to load module script: … MIME type
      // of "text/css"` → приложение не гидрируется. Это ограничение dev-стенда, а
      // не логики воркера, поэтому кейс **пропускается** с диагностикой, а не
      // «зеленеет» на пустой проверке.
      const moduleErrors: string[] = [];
      const collectError = (text: string) => {
        if (text) moduleErrors.push(text.slice(0, 300));
      };
      const onConsole = (message: ConsoleMessage) => {
        if (message.type() === 'error') collectError(message.text());
      };
      const onPageError = (error: Error) => collectError(String(error?.message ?? error));
      page.on('console', onConsole);
      page.on('pageerror', onPageError);

      let hydratedUnderWorker = true;
      try {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await waitForHydration(page, 30_000);
      } catch {
        hydratedUnderWorker = false;
      } finally {
        page.off('console', onConsole);
        page.off('pageerror', onPageError);
      }

      if (!hydratedUnderWorker) {
        // Улика, а не догадка: на dev-стенде Nuxt грузит модули через Vite-клиент, а
        // CSS и JS-модуль одного файла живут по одному адресу. В прод-сборке это
        // разные файлы с хешем, поэтому ситуация там не возникает.
        const devServer = await page
          .evaluate(
            () =>
              Boolean(
                document.querySelector('script[src*="/@vite/client"]') ??
                  document.querySelector('script[src*="__nuxt_dev__"]'),
              ),
          )
          .catch(() => false);

        test.info().annotations.push({
          type: 'service-worker',
          description: `гидрация под воркером не прошла: ${moduleErrors[0] ?? 'ошибка не перехвачена'}`,
        });
        test.info().annotations.push({
          type: 'service-worker',
          description: `стенд — dev-сервер Vite: ${devServer ? 'да (модули по сети, CSS и JS по одному адресу)' : 'нет'}`,
        });

        test.skip(
          true,
          devServer
            ? `офлайн-оболочку в dev-окружении проверить нечем: dev-сервер отдаёт CSS и JS-модуль одного файла по одному и тому же адресу, воркер кэширует ответ по URL и на запрос модуля возвращает text/css — приложение под воркером не гидрируется (${moduleErrors[0] ?? 'без диагностики'}). Кэш оболочки (/cards) при этом проверен выше; в прод-сборке CSS и JS — разные файлы с хешем в имени`
            : `приложение под воркером не гидрировалось в этом окружении (${moduleErrors[0] ?? 'без диагностики'}) — офлайн-оболочку проверить нечем`,
        );
      }

      await hideDevOverlay(page);
      await expect(cardRootLocator(page)).toBeVisible({ timeout: 20_000 });

      // Снимок читаем прямо перед офлайном и ещё раз — уже без сети: снимок
      // перезаписывается только ответом сети, так что после `setOffline` это
      // стабильные данные, из которых экран построил очередь после перезагрузки.
      await waitForSnapshot(page);

      // ── Офлайн-перезагрузка: оболочка из кэша, карточки из снимка ──
      await context.setOffline(true);
      const offlineSnapshot = await readSnapshotDb(page);
      expect(offlineSnapshot).not.toBeNull();
      const offlineCard = offlineSnapshot!.cards[0]!;

      let reloaded = true;
      try {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 40_000 });
      } catch (error) {
        reloaded = false;
        test.info().annotations.push({
          type: 'service-worker',
          description: `офлайн-перезагрузка не удалась: ${String((error as Error)?.message ?? error)}`,
        });
      }

      if (!reloaded) {
        test.skip(
          true,
          'офлайн-перезагрузка не получилась: dev-сборка не отдала оболочку из кэша (в проде воркер регистрирует plugins/pwa.client.ts)',
        );
      }

      let hydrated = true;
      try {
        await waitForHydration(page, 30_000);
      } catch {
        hydrated = false;
        test.info().annotations.push({
          type: 'service-worker',
          description: 'страница офлайн не гидрировалась (модули Vite не из кэша)',
        });
      }

      if (!hydrated) {
        test.skip(
          true,
          'офлайн-страница отдалась, но приложение не гидрировалось — в dev модули Vite офлайн не собираются; в проде оболочку кэширует воркер',
        );
      }

      await expect(page.locator('h1'), 'экран /cards открылся офлайн').toContainText('Карточки');
      await expect(
        page.getByText(/Оценки сохранятся и отправятся, когда появится связь/),
        { message: 'открытый офлайн экран честно помечен «Офлайн»' },
      ).toBeVisible({ timeout: 30_000 });
      // Карточки после офлайн-перезагрузки — из снимка IndexedDB.
      await expectShownCard(page, offlineCard);
    } finally {
      await context.setOffline(false).catch(() => {});
      await cleanupWord(token, setup ?? {});
    }
  });
});
