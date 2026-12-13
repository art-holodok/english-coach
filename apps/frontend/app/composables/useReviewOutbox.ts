import { getCurrentScope, onScopeDispose } from 'vue';
import { useApi } from '~/composables/useApi';
import { useOnline } from '~/composables/useOnline';
import type { DayCounters } from '~/utils/cards';
import {
  addOutboxEvent,
  countOutboxEvents,
  readOutboxEvents,
  removeOutboxEvents,
  type OfflineReviewEvent,
} from '~/utils/offline-cards';

/**
 * Синхронизация офлайн-оценок с сервером (D23): очередь `outbox` → `POST /api/reviews/batch`.
 *
 * Что здесь живёт и почему здесь:
 *  - счётчик «N оценок ждут связи» (из IndexedDB, не из памяти вкладки: перезапуск
 *    браузера очередь не теряет);
 *  - сама отправка пачкой с backoff — она нужна и при открытии экрана, и по
 *    событию `online`, и после новой офлайн-оценки, если сеть уже вернулась;
 *  - удаление из очереди ровно того, что сервер подтвердил (`applied`) или
 *    признал ненужным (`skipped`: `duplicate`, `card_not_found`). При `5xx` и
 *    обрыве сети события **не** удаляются — они уйдут со следующей попыткой.
 *
 * Чего здесь нет: FSRS и счётчиков дня. Сервер — единственный источник состояния
 * карточек, поэтому после успешной отправки экран делает один
 * `GET /api/cards/queue` (`onFlushed`) и берёт счётчики оттуда.
 */

/** Предел пачки — как `REVIEW_BATCH_LIMIT` на сервере (`review-batch.dto.ts`). */
const OUTBOX_BATCH_LIMIT = 50;

/**
 * Задержки повторной попытки (backoff), мс: обрыв сети — обычное дело в метро,
 * долбить сервер каждую секунду бессмысленно. После последней задержки продолжаем
 * пробовать с той же частотой, пока экран открыт (кнопка «Повторить» не нужна).
 */
const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000] as const;

/** Событие пачки, которое сервер записал. */
export interface BatchAppliedEvent {
  clientEventId: string;
  reviewId: number;
  card: {
    id: number;
    direction: string;
    state: string;
    dueAt: string | null;
  };
  counters: DayCounters;
}

/** Почему событие пропущено: повтор или карточки уже нет. Это не ошибка. */
export interface BatchSkippedEvent {
  clientEventId: string;
  reason: 'duplicate' | 'card_not_found';
}

/** Ответ `POST /api/reviews/batch`. */
export interface ReviewBatchResponse {
  applied: BatchAppliedEvent[];
  skipped: BatchSkippedEvent[];
}

export interface FlushResult {
  applied: number;
  skipped: number;
}

export interface ReviewOutboxOptions {
  /**
   * Что сделать после успешной отправки (хоть одной пачки). Экран обновляет
   * очередь и счётчики — здесь, чтобы фоновая отправка по таймеру тоже их
   * обновляла, а не только отправка «по кнопке».
   */
  onFlushed?: (result: FlushResult) => void | Promise<void>;
}

/** Ошибка «сеть недоступна» (у $fetch тогда нет HTTP-статуса). */
function httpStatus(error: unknown): number | null {
  const candidate = error as { status?: number; statusCode?: number; response?: { status?: number } };
  const status = candidate?.status ?? candidate?.statusCode ?? candidate?.response?.status;
  return typeof status === 'number' ? status : null;
}

/**
 * Стоит ли повторять: обрыв сети (нет статуса), ответ 5xx и `429` — временные
 * причины. `400`/`401`/`403` — постоянные: повтор не поможет, а очередь
 * сохранится (владелец увидит «ждут связи» и сможет разобраться).
 */
function isRetryable(error: unknown): boolean {
  const status = httpStatus(error);
  if (status === null) return true;
  return status >= 500 || status === 429;
}

export function useReviewOutbox(options: ReviewOutboxOptions = {}) {
  const api = useApi();
  const { online } = useOnline();

  /** Сколько оценок лежит в outbox. */
  const pending = ref(0);
  /** Идёт отправка (кнопки/пометки не должны мигать). */
  const syncing = ref(false);
  /** Последняя ошибка отправки (постоянная — повторять не будем). */
  const syncError = ref<string | null>(null);

  let attempt = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  function clearRetry(): void {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  async function refreshPending(): Promise<void> {
    pending.value = await countOutboxEvents();
  }

  /** Положить оценку в очередь (офлайн-ответ). `false` — хранилище не дало записать. */
  async function enqueue(event: OfflineReviewEvent): Promise<boolean> {
    const stored = await addOutboxEvent(event);
    if (stored) await refreshPending();
    return stored;
  }

  function scheduleRetry(): void {
    if (disposed) return;
    clearRetry();

    const index = Math.min(attempt, RETRY_DELAYS_MS.length - 1);
    const delay = RETRY_DELAYS_MS[index] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1] ?? 60_000;
    attempt += 1;

    retryTimer = setTimeout(() => {
      retryTimer = null;
      void flush();
    }, delay);
  }

  /**
   * Отправить накопленное пачками.
   *
   * Возвращает `null`, если отправлять нечего / нет сети / уже идёт отправка, и
   * `{ applied, skipped }` после успеха (в том числе частичного — тогда экран всё
   * равно должен обновить счётчики).
   */
  async function flush(): Promise<FlushResult | null> {
    if (!import.meta.client || disposed) return null;
    if (!online.value || syncing.value) return null;

    clearRetry();

    let events = await readOutboxEvents();
    if (!events.length) {
      pending.value = 0;
      return null;
    }

    syncing.value = true;
    let applied = 0;
    let skipped = 0;

    try {
      while (events.length > 0) {
        const batch = events.slice(0, OUTBOX_BATCH_LIMIT);
        const result = await api.request<ReviewBatchResponse>('/reviews/batch', {
          method: 'POST',
          body: { events: batch },
        });

        applied += result.applied?.length ?? 0;
        skipped += result.skipped?.length ?? 0;

        // Подтверждённое и «уже не нужное» (duplicate / карточки больше нет)
        // убираем из очереди. Событие, про которое сервер промолчал, остаётся —
        // лучше отправить его ещё раз, чем потерять оценку.
        const acknowledged = new Set<string>([
          ...(result.applied ?? []).map((item) => item.clientEventId),
          ...(result.skipped ?? []).map((item) => item.clientEventId),
        ]);
        const removable = batch
          .map((event) => event.clientEventId)
          .filter((clientEventId) => acknowledged.has(clientEventId));

        await removeOutboxEvents(removable);

        // Защита от бесконечного цикла: сервер не подтвердил ни одного события —
        // дальше повторять ту же пачку бессмысленно.
        if (removable.length === 0) break;
        events = await readOutboxEvents();
      }

      attempt = 0;
      syncError.value = null;
      pending.value = await countOutboxEvents();
    } catch (error) {
      const status = httpStatus(error);
      const message = (error as { data?: { message?: string } })?.data?.message;

      syncError.value =
        message ||
        (status === null
          ? 'Нет связи — оценки уйдут, когда сеть появится'
          : 'Сервер не принял оценки — попробуем позже');

      // Сеть пропала прямо во время отправки: обработчик `offline` сам ничего не
      // делает, поэтому таймер ставим здесь же.
      if (isRetryable(error)) scheduleRetry();

      pending.value = await countOutboxEvents();
      // Часть пачек могла примениться — экран обязан обновить счётчики.
      if (applied > 0) {
        await options.onFlushed?.({ applied, skipped });
        return { applied, skipped };
      }
      return null;
    } finally {
      syncing.value = false;
    }

    if (applied > 0 || skipped > 0) {
      await options.onFlushed?.({ applied, skipped });
      return { applied, skipped };
    }
    return null;
  }

  /**
   * Сеть вернулась — отправляем сразу, не дожидаясь таймера backoff.
   * `attempt` сбрасываем: это новая связь, а не продолжение прошлой попытки.
   */
  watch(online, (value) => {
    if (!value) return;
    attempt = 0;
    clearRetry();
    void flush();
  });

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
      clearRetry();
    });
  }

  return { pending, syncing, syncError, enqueue, flush, refreshPending };
}
