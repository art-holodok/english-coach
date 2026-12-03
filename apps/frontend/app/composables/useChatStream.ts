import {
  createSseBuffer,
  type ChatDoneEvent,
  type ChatErrorEvent,
  type ChatStartEvent,
  type ChatSseFrame,
} from '~/utils/chat';

/** Что страница хочет знать о стриме. */
export interface ChatStreamCallbacks {
  /** Сервер принял реплику: сохранил её и, возможно, поменял заголовок занятия. */
  onStart?: (event: ChatStartEvent) => void;
  /** Очередная порция текста ответа. */
  onDelta?: (text: string) => void;
  /** Ответ сохранён целиком. */
  onDone?: (event: ChatDoneEvent) => void;
  /** Ошибка шлюза, сети или отмена — с понятным русским текстом. */
  onError?: (event: ChatErrorEvent) => void;
  /** Поток закончился любым способом (успех, ошибка, «Стоп»). */
  onClose?: () => void;
}

/**
 * Стриминг ответа репетитора.
 *
 * Почему `fetch` + `ReadableStream`, а не `$fetch`: нужен доступ к телу потока
 * по мере поступления, а не «JSON целиком в конце». `credentials: 'include'`
 * отправляет httpOnly cookie `auth_token` (запрос идёт на свой origin, через
 * Nitro-прокси `/api/**` → Nest).
 *
 * Отмена — `AbortController`: «Стоп» на экране и уход со страницы (`onUnmounted`)
 * закрывают соединение, сервер по `close` сохраняет частичный ответ с пометкой
 * «оборван» (см. `chat.service.ts`). После отмены ошибку не показываем — это
 * действие пользователя, а не сбой.
 *
 * Чанки склеиваются накопителем (`createSseBuffer`): границы чанков не совпадают
 * с границами событий, а `TextDecoder({ stream: true })` не рвёт многобайтовый UTF-8.
 */
export function useChatStream(callbacks: ChatStreamCallbacks = {}) {
  const streaming = ref(false);

  let controller: AbortController | null = null;
  let stoppedByUser = false;

  /** Раздать один кадр SSE подписчикам. */
  function handleFrame(frame: ChatSseFrame): void {
    switch (frame.event) {
      case 'start':
        callbacks.onStart?.(frame.data as unknown as ChatStartEvent);
        return;
      case 'delta':
        callbacks.onDelta?.(String((frame.data as { text?: string }).text ?? ''));
        return;
      case 'done':
        callbacks.onDone?.(frame.data as unknown as ChatDoneEvent);
        return;
      case 'error':
        callbacks.onError?.(frame.data as unknown as ChatErrorEvent);
        return;
      default:
        return;
    }
  }

  /** Отправить реплику и прочитать ответ потоком. */
  async function send(
    sessionId: number,
    content: string,
    options: { retry?: boolean } = {},
  ): Promise<void> {
    if (import.meta.server || streaming.value) return;

    streaming.value = true;
    stoppedByUser = false;
    controller = new AbortController();
    const sse = createSseBuffer();

    try {
      const response = await fetch(`/api/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        credentials: 'include',
        body: JSON.stringify({ content, retry: Boolean(options.retry) }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        // Отказ до потока (404 — занятие удалили, 400 — кривое тело) — это JSON.
        const payload = await response.json().catch(() => null);
        callbacks.onError?.({
          code: `http_${response.status}`,
          message: payload?.message || 'Сообщение не отправилось — проверьте соединение',
        });
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const frame of sse.push(decoder.decode(value, { stream: true }))) handleFrame(frame);
      }
      for (const frame of sse.flush()) handleFrame(frame);
    } catch (error: any) {
      if (stoppedByUser || error?.name === 'AbortError') {
        // Отмена — не ошибка: частичный ответ сервер уже сохранил.
        return;
      }
      callbacks.onError?.({
        code: 'network',
        message: 'Связь прервалась во время ответа. Проверьте, что ответ сохранился.',
      });
    } finally {
      streaming.value = false;
      controller = null;
      callbacks.onClose?.();
    }
  }

  /** «Стоп»: закрыть соединение. Сервер сохранит частичный ответ с пометкой. */
  function stop(): void {
    if (!streaming.value) return;
    stoppedByUser = true;
    controller?.abort();
  }

  return { streaming, send, stop };
}
