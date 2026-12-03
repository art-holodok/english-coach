import type { Response } from 'express';

/**
 * SSE-обвязка чата: заголовки, событие, закрытие.
 *
 * Почему руками, а не `@Sse()`: декоратор Nest работает только с GET и своим
 * форматом события, а нам нужен POST с телом и события `start`/`delta`/`done`/
 * `error`. Пишем в `res` напрямую — это те же байты, что ждёт браузер.
 *
 * `X-Accel-Buffering: no` обязателен: без него Caddy и Nitro-прокси склонны
 * копить буфер, и «стрим» приезжает одним куском в конце (проверено скриптом
 * на h3-proxyRequest). `no-transform` в `Cache-Control` — та же страховка.
 */

/** Имена событий чата (совпадают с разбором на клиенте, `utils/chat.ts`). */
export type ChatSseEvent = 'start' | 'delta' | 'done' | 'error';

/** Открыть поток: заголовки и немедленная отправка их клиенту. */
export function openSse(res: Response): void {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // Просьба не буферизовать ни Caddy, ни Nitro, ни любой промежуточный nginx.
  res.setHeader('X-Accel-Buffering', 'no');
  // Заголовки уходят сразу — браузер начинает читать поток до первого токена.
  res.flushHeaders?.();
}

/** Записать одно событие. В закрытый ответ не пишем (клиент уже ушёл). */
export function writeSse(res: Response, event: ChatSseEvent, data: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** Штатно закрыть поток. */
export function endSse(res: Response): void {
  if (res.writableEnded || res.destroyed) return;
  res.end();
}
