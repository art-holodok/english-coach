import { useApi } from '~/composables/useApi';
import { useOnline } from '~/composables/useOnline';
import type { PlannerModule } from '~/utils/planner';

/**
 * `useActivityTime(module)` — замер активного времени на экране модуля.
 *
 * Зачем: в базе есть **что** сделано (повторения, упражнения, отработки,
 * сочинения, реплики), но нет **сколько времени** это заняло — время ниоткуда не
 * выводится, его видит только браузер. Экран «План» показывает минуты рядом с
 * баллами (два показателя дня), поэтому клиент считает активные секунды и
 * присылает их пачками на `POST /api/planner/time`.
 *
 * Как считаем:
 *  - **только видимая вкладка** (`document.visibilityState === 'visible'`): пока
 *    вкладка в фоне, время не идёт;
 *  - **без простоя**: если ~60 секунд не было ни ввода, ни клика, замер стоит
 *    (открытая на ночь вкладка не превращается в «8 часов занятий»). Любое
 *    действие — `keydown`, `pointerdown`, `input` — возобновляет счёт;
 *  - **офлайн не копим**: нет сети (`navigator.onLine` + событие `offline`) —
 *    накопленное сбрасывается. Это важно для офлайн-режима `/cards` (D23):
 *    время — не оценка карточки, у него нет outbox в IndexedDB, и терять замер
 *    там честнее, чем держать очередь, которая никуда не денется;
 *  - **не чаще одного запроса в ~30 секунд** на экран и **на уходе** со страницы
 *    (`pagehide`/`beforeunload`/`visibilitychange`/размонтирование) — через
 *    `navigator.sendBeacon`, чтобы запрос пережил закрытие вкладки;
 *  - **ошибка отправки экран не ломает**: метрика вспомогательная, алертов нет.
 *    Секунды возвращаются в буфер, но буфер ограничен (`MAX_BUFFER_SECONDS`) —
 *    «копить бесконечно» нельзя, иначе после долгого офлайна улетел бы абсурдный
 *    запрос.
 *
 * Границы запроса те же, что у DTO на сервере: `seconds` целое 1..3600 за запрос
 * (`add-time.dto.ts`), поэтому отправка рубится на куски не больше 3600 с.
 *
 * Вызывать **до первого `await`** в `<script setup>` (композабл вешает
 * `onMounted`/`onBeforeUnmount`, а после `await` активного экземпляра компонента
 * уже нет). На сервере (SSR) не делает ничего: ни таймеров, ни `document`.
 */
/** Простой: сколько можно не вводить и не кликать, прежде чем замер встанет. */
const IDLE_MS = 60_000;
/** Шаг накопления, мс (одна «тиковая» секунда). */
const TICK_MS = 1_000;
/** Не чаще одного запроса в 30 с на экран (сервер не должен видеть шквал мелких пачек). */
const FLUSH_MS = 30_000;
/** Потолок буфера, секунды: 30 минут. Дольше — не копим (потеря замера лучше абсурда). */
const MAX_BUFFER_SECONDS = 1_800;
/** Потолок одного запроса — как `@Max(3600)` в `add-time.dto.ts`. */
const MAX_REQUEST_SECONDS = 3_600;

export function useActivityTime(module: PlannerModule): void {
  // Только браузер: на сервере нет ни `document`, ни таймеров, ни смысла мерить.
  if (!import.meta.client) return;

  const api = useApi();
  const { online } = useOnline();

  /** Секунды, ещё не отправленные на сервер. */
  let accumulated = 0;
  /** Когда в последний раз было действие пользователя. */
  let lastActivityAt = Date.now();
  /** Когда в последний раз уходил запрос (`0` — ещё ни разу). */
  let lastFlushAt = 0;
  /** Идёт запрос: второй параллельно не отправляем. */
  let sending = false;
  let ticker: ReturnType<typeof setInterval> | null = null;

  /** Любое действие пользователя продлевает окно активности. */
  function markActive(): void {
    lastActivityAt = Date.now();
  }

  /** Идёт ли счёт прямо сейчас. */
  function isCounting(): boolean {
    if (online.value === false) return false;
    if (document.visibilityState !== 'visible') return false;
    return Date.now() - lastActivityAt <= IDLE_MS;
  }

  /**
   * Отправка накопленного.
   *
   * `useBeacon` — для ухода со страницы: `sendBeacon` не отменяется закрытием
   * вкладки, а обычный `$fetch` может не успеть. Если браузер отказался
   * (например, нет `sendBeacon`), молча идём обычным путём.
   */
  async function flush(useBeacon = false): Promise<void> {
    if (sending || accumulated <= 0) return;

    const seconds = Math.min(MAX_REQUEST_SECONDS, Math.floor(accumulated));
    if (seconds < 1) return;

    accumulated -= seconds;
    lastFlushAt = Date.now();
    const body = { module, seconds };

    if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      try {
        const blob = new Blob([JSON.stringify(body)], { type: 'application/json' });
        if (navigator.sendBeacon('/api/planner/time', blob)) return;
      } catch {
        // Падать из-за метрики нельзя — просто отправим обычным запросом ниже.
      }
    }

    sending = true;
    try {
      await api.request('/planner/time', { method: 'POST', body, keepalive: true });
    } catch {
      // Ошибку не показываем: время — вспомогательная метрика. Секунды
      // возвращаем в буфер с потолком, чтобы не потерять их при обрыве связи
      // и не копить бесконечно при долгой недоступности сервера.
      accumulated = Math.min(MAX_BUFFER_SECONDS, accumulated + seconds);
    } finally {
      sending = false;
    }
  }

  /** Раз в секунду: накопить или остановиться. */
  function tick(): void {
    const now = Date.now();

    if (isCounting()) {
      accumulated = Math.min(MAX_BUFFER_SECONDS, accumulated + 1);
      if (now - lastFlushAt >= FLUSH_MS) void flush();
      return;
    }

    // Офлайн (в том числе офлайн-режим `/cards`): накопленное не держим.
    if (online.value === false) accumulated = 0;
  }

  function onVisibilityChange(): void {
    if (document.visibilityState === 'visible') {
      // Вернулись во вкладку — окно активности начинается заново.
      markActive();
      return;
    }
    void flush(true);
  }

  function onPageHide(): void {
    void flush(true);
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', onVisibilityChange);
    // `capture` — чтобы услышать действие в любом месте экрана (в том числе на
    // кнопках-пилюлях без собственных обработчиков).
    document.addEventListener('pointerdown', markActive, { passive: true, capture: true });
    document.addEventListener('keydown', markActive, { capture: true });
    document.addEventListener('input', markActive, { capture: true });
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    ticker = setInterval(tick, TICK_MS);
  });

  onBeforeUnmount(() => {
    if (ticker) clearInterval(ticker);
    ticker = null;
    document.removeEventListener('visibilitychange', onVisibilityChange);
    document.removeEventListener('pointerdown', markActive, { capture: true });
    document.removeEventListener('keydown', markActive, { capture: true });
    document.removeEventListener('input', markActive, { capture: true });
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('beforeunload', onPageHide);
    // Уходим на другой экран: остаток отдаём сразу, не дожидаясь 30 секунд.
    void flush(true);
  });
}
