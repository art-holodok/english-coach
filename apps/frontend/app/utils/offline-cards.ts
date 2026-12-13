/**
 * Офлайн-слой экрана повторения (`/cards`, D23): снимок due-карточек и очередь
 * оценок (outbox) в IndexedDB.
 *
 * Зачем IndexedDB, а не `localStorage`: снимок — это до 50 карточек с вариантами
 * выбора, а outbox пополняется каждой офлайн-оценкой; `localStorage` пришлось бы
 * читать/переписывать целиком и он синхронный. Библиотеку (`idb-keyval` и т.п.) не
 * берём: нужно ровно три операции (сохранить снимок, добавить событие, удалить
 * отправленные), а лишняя зависимость в бандле офлайн-оболочки — лишний риск.
 *
 * Границы (D23/D26):
 *  - снимок хранит **только узнавание** (`self`/`choice`): продукция требует
 *    оценщика-модель и офлайн недоступна;
 *  - сервер — единственный источник FSRS: клиент не считает сроки, а лишь
 *    добавляет факты оценок (`reviews`, append-only). Поэтому слияние офлайна и
 *    онлайна не конфликтует;
 *  - `clientEventId` (uuid) генерируется здесь и живёт в outbox до подтверждения
 *    сервером: повторная отправка не создаёт вторую оценку.
 *
 * Все функции «мягкие»: если IndexedDB недоступен (приватный режим Safari,
 * выключённое хранилище сайта) — чтение возвращает пустоту, запись молча
 * пропускается. Экран при этом работает как обычный онлайн-экран, а не падает.
 *
 * Только браузер: на сервере (SSR) все функции ничего не делают и возвращают
 * пустые значения — вызывающий код проверяет `import.meta.client`.
 */

import type { CardDirection, CardsQueue, QueueCard, ReviewRating } from '~/utils/cards';

/** Сценарий ответа, возможный без сети: узнавание. Продукция — только онлайн. */
export type OfflineReviewMode = 'self' | 'choice';

/**
 * Карточка снимка — та же форма, что отдаёт `GET /api/cards/snapshot`.
 *
 * Никаких сроков FSRS и `state`: офлайн их некому пересчитать, а `front`/`back`
 * уже посчитаны сервером по направлению карточки.
 */
export interface OfflineCard {
  id: number;
  direction: CardDirection;
  /** Лицо карточки: `word_tr` — слово, `tr_word` — перевод. */
  front: string;
  /** Оборот: то, что показывается после «Показать ответ». */
  back: string;
  /** Варианты выбора (только режим `choice`); нет — карточка самооценки. */
  choices?: string[];
}

/** Счётчики дня на момент снимка — чтобы офлайн шапка не показывала нули. */
export interface OfflineCounters {
  due: number;
  newTotal: number;
  newRemaining: number;
  done: number;
  newPerDay: number;
}

/** Ответ `GET /api/cards/snapshot` (D23) — компактный снимок только для узнавания. */
export interface CardsSnapshotResponse {
  /** Когда снимок собран (ISO UTC). */
  generatedAt: string;
  /** Дневной лимит новых карточек. */
  newPerDay: number;
  cards: OfflineCard[];
}

/**
 * Снимок, который лежит в IndexedDB: ответ ручки + счётчики очереди и версия
 * сборки.
 *
 * `version` — хеш сборки (`useRuntimeConfig().app.buildId`): снимок другой
 * сборки может не совпасть по полям, поэтому его честнее отбросить и попросить
 * сеть, чем показывать карточки «неизвестного формата».
 */
export interface OfflineSnapshot extends CardsSnapshotResponse {
  version: string;
  counters: OfflineCounters;
}

/** Одно офлайн-событие outbox — ровно то, что принимает `POST /api/reviews/batch`. */
export interface OfflineReviewEvent {
  clientEventId: string;
  cardId: number;
  rating: ReviewRating;
  mode: OfflineReviewMode;
  /** Когда владелец ответил на самом деле (ISO): сервер запишет это в `reviewed_at`. */
  answeredAt: string;
}

const DB_NAME = 'en-coach-offline';
const DB_VERSION = 1;
const SNAPSHOT_STORE = 'snapshot';
const OUTBOX_STORE = 'outbox';
/** Ключ единственного снимка: снимок перезаписывается, а не накапливается. */
const SNAPSHOT_KEY = 'cards';

/* ───────────────────────── открытие базы ───────────────────────── */

let dbPromise: Promise<IDBDatabase> | null = null;

/** Доступно ли хранилище: на SSR и в приватном режиме — нет. */
export function offlineStorageAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    // Схема создаётся один раз: снимок (один ключ) и outbox (ключ — событие).
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) db.createObjectStore(SNAPSHOT_STORE);
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        db.createObjectStore(OUTBOX_STORE, { keyPath: 'clientEventId' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB не открылась'));
    request.onblocked = () => reject(new Error('IndexedDB заблокирована другой вкладкой'));
  });

  // Неудачное открытие не должно «залипнуть» навсегда: следующая попытка — новая.
  dbPromise.catch(() => {
    dbPromise = null;
  });

  return dbPromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Запрос IndexedDB не выполнен'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Транзакция IndexedDB упала'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Транзакция IndexedDB отменена'));
  });
}

/* ───────────────────────── clientEventId ───────────────────────── */

/**
 * `clientEventId` — uuid v4, сгенерированный на клиенте.
 *
 * `crypto.randomUUID` есть во всех актуальных браузерах, но он доступен только
 * в защищённом контексте (https/localhost). Фолбэк — `getRandomValues` с ручной
 * простановкой версии/варианта: сервер валидирует строку как uuid, поэтому
 * формат важен.
 */
export function newClientEventId(): string {
  const cryptoApi = globalThis.crypto;

  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();

  const bytes = new Uint8Array(16);
  if (typeof cryptoApi?.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }

  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/* ───────────────────────── снимок ───────────────────────── */

/**
 * Снимок из IndexedDB.
 *
 * `version` — текущая сборка: снимок другой сборки возвращается как `null`
 * (экран покажет «сначала откройте повторение с интернетом» и попросит сеть).
 */
export async function readSnapshot(version: string): Promise<OfflineSnapshot | null> {
  if (!offlineStorageAvailable()) return null;

  try {
    const db = await openDb();
    const transaction = db.transaction(SNAPSHOT_STORE, 'readonly');
    const stored = await requestResult(transaction.objectStore(SNAPSHOT_STORE).get(SNAPSHOT_KEY));

    if (!stored) return null;
    const snapshot = stored as OfflineSnapshot;
    if (version && snapshot.version !== version) return null;

    return snapshot;
  } catch {
    return null;
  }
}

/** Перезаписать снимок (не накопление: одно и то же место в хранилище). */
export async function writeSnapshot(snapshot: OfflineSnapshot): Promise<void> {
  if (!offlineStorageAvailable()) return;

  try {
    const db = await openDb();
    const transaction = db.transaction(SNAPSHOT_STORE, 'readwrite');
    transaction.objectStore(SNAPSHOT_STORE).put(snapshot, SNAPSHOT_KEY);
    await transactionDone(transaction);
  } catch {
    // Снимок — удобство, а не источник правды: без него экран живёт онлайн.
  }
}

/* ───────────────────────── outbox ───────────────────────── */

/**
 * Добавить офлайн-оценку в очередь (ключ — `clientEventId`, дубли перезаписываются).
 *
 * `false` — сохранить не удалось (приватный режим Safari, запрет хранилища):
 * вызывающий код обязан сказать об этом владельцу, иначе оценка пропадёт молча.
 */
export async function addOutboxEvent(event: OfflineReviewEvent): Promise<boolean> {
  if (!offlineStorageAvailable()) return false;

  try {
    const db = await openDb();
    const transaction = db.transaction(OUTBOX_STORE, 'readwrite');
    transaction.objectStore(OUTBOX_STORE).put(event);
    await transactionDone(transaction);
    return true;
  } catch {
    return false;
  }
}

/**
 * Вся очередь в порядке ответов: сервер применяет пачку по порядку, и две
 * оценки одной карточки (`again`, затем `good`) должны приехать в том же порядке,
 * в каком владелец их поставил. `getAll` отдаёт по ключу (uuid — случаен),
 * поэтому сортируем по `answeredAt`.
 */
export async function readOutboxEvents(): Promise<OfflineReviewEvent[]> {
  if (!offlineStorageAvailable()) return [];

  try {
    const db = await openDb();
    const transaction = db.transaction(OUTBOX_STORE, 'readonly');
    const rows = await requestResult(transaction.objectStore(OUTBOX_STORE).getAll());

    return (rows as OfflineReviewEvent[])
      .filter((event) => Boolean(event?.clientEventId && event?.cardId && event?.rating))
      .sort((left, right) => String(left.answeredAt).localeCompare(String(right.answeredAt)));
  } catch {
    return [];
  }
}

/** Убрать отправленные события: `applied` и `skipped` (duplicate/нет карточки). */
export async function removeOutboxEvents(clientEventIds: string[]): Promise<void> {
  if (!clientEventIds.length || !offlineStorageAvailable()) return;

  try {
    const db = await openDb();
    const transaction = db.transaction(OUTBOX_STORE, 'readwrite');
    const store = transaction.objectStore(OUTBOX_STORE);
    for (const clientEventId of clientEventIds) store.delete(clientEventId);
    await transactionDone(transaction);
  } catch {
    // Не удалили — события отправятся ещё раз, сервер ответит `duplicate`.
  }
}

/** Сколько оценок ждёт связи (для строки «N оценок ждут связи»). */
export async function countOutboxEvents(): Promise<number> {
  if (!offlineStorageAvailable()) return 0;

  try {
    const db = await openDb();
    const transaction = db.transaction(OUTBOX_STORE, 'readonly');
    return await requestResult(transaction.objectStore(OUTBOX_STORE).count());
  } catch {
    return 0;
  }
}

/* ───────────────────────── снимок → экран ───────────────────────── */

/**
 * Снимок → очередь экрана (`CardsQueue`).
 *
 * Сроков FSRS и вариантов ответа «по интервалам» офлайн нет: `options` пуст
 * (кнопки оценок покажутся без подписей интервалов), `productionPerDay` — 0
 * (продукция офлайн недоступна и объясняется отдельно). Счётчики берём те, что
 * были на момент снимка: живых счётчиков без сервера нет.
 */
export function snapshotToQueue(snapshot: OfflineSnapshot): CardsQueue {
  const cards: QueueCard[] = snapshot.cards.map((card) => {
    const wordFirst = card.direction !== 'tr_word';

    return {
      id: card.id,
      direction: card.direction,
      // Состояния FSRS в снимке нет — на экране оно не показывается офлайн.
      state: 'offline',
      lexeme: {
        text: wordFirst ? card.front : card.back,
        translation: wordFirst ? card.back : card.front,
        // Предложение-контекст в снимок не входит: офлайн-карточка короче.
        context: '',
      },
      choices: card.choices ?? null,
      options: [],
    };
  });

  return {
    due: snapshot.counters.due,
    newTotal: snapshot.counters.newTotal,
    newRemaining: snapshot.counters.newRemaining,
    done: snapshot.counters.done,
    newPerDay: snapshot.counters.newPerDay,
    productionPerDay: 0,
    productionRemaining: 0,
    nextDueAt: null,
    cards,
    source: 'snapshot',
  };
}

/**
 * Строка «N оценок ждут связи» с правильным падежом.
 *
 * «1 оценок ждут» — это текст, который владелец читает как ошибку; поэтому
 * склоняем и существительное, и глагол.
 */
export function awaitingSyncLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;

  if (mod10 === 1 && mod100 !== 11) return `${count} оценка ждёт связи`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${count} оценки ждут связи`;
  return `${count} оценок ждут связи`;
}
