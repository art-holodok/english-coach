import { Agent, Dispatcher, ProxyAgent, request } from 'undici';
import { SPEECH_TIMEOUT_MS, type SpeechConfig } from './speech.config';

/**
 * HTTP-клиент к Groq STT (OpenAI-совместимый `POST /audio/transcriptions`).
 *
 * Без Nest-зависимостей: транспорт (multipart, прокси, таймаут, ретрай)
 * проверяется e2e через фейковый провайдер (`e2e/tests/helpers/fake-speech.ts`).
 *
 * Правила (задача 12.1):
 *   - multipart `file` + `model` + `response_format=json` (+ `language`, только если задан);
 *   - трафик через `ProxyAgent(SPEECH_PROXY_URL || LLM_PROXY_URL)`; пусто — напрямую;
 *   - таймаут запроса 60 с;
 *   - 5xx и сетевые ошибки — **один** повтор; 429 — без долгих ретраев (сразу наружу);
 *   - ключ не попадает ни в сообщения ошибок, ни в логи (`maskSpeechSecret`).
 */

export type SpeechErrorKind = 'rate_limited' | 'timeout' | 'upstream';

export type SpeechResult =
  | { ok: true; text: string; model: string; ms: number }
  | { ok: false; kind: SpeechErrorKind; message: string; httpStatus?: number };

export interface SpeechTranscriptionInput {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  language?: string;
}

const RETRYABLE_TRANSPORT_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'EAI_AGAIN',
  'ENOTFOUND',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
]);

const TIMEOUT_CODES = new Set([
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Вычищает ключ Groq и всё, что похоже на него, из текста ошибки. */
export function maskSpeechSecret(text: unknown, secret?: string): string {
  let out = String(text ?? '');
  if (secret) out = out.split(secret).join('***');
  return out
    .replace(/gsk_[A-Za-z0-9._-]+/gi, '***')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***');
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function sanitizeFileName(name: string): string {
  return String(name || 'audio.webm').replace(/["\r\n]/g, '_').slice(0, 120) || 'audio.webm';
}

/** Собирает multipart/form-data вручную: undici `request` не умеет FormData. */
function buildMultipart(
  boundary: string,
  fields: Array<[string, string]>,
  file: { buffer: Buffer; fileName: string; mimeType: string },
): Buffer {
  const chunks: Buffer[] = [];
  const push = (text: string) => chunks.push(Buffer.from(text, 'utf8'));

  for (const [name, value] of fields) {
    push(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="${name}"\r\n\r\n` +
        `${value}\r\n`,
    );
  }

  const fileName = sanitizeFileName(file.fileName);
  const contentType = (file.mimeType || 'application/octet-stream').split(';')[0].trim();
  push(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${fileName}"\r\n` +
      `Content-Type: ${contentType || 'application/octet-stream'}\r\n\r\n`,
  );
  chunks.push(file.buffer);
  push(`\r\n--${boundary}--\r\n`);

  return Buffer.concat(chunks);
}

function errorCodeOf(error: any): string {
  return String(error?.code ?? error?.cause?.code ?? '');
}

export class SpeechClient {
  private dispatcher: Dispatcher | null = null;

  constructor(private readonly config: SpeechConfig) {}

  async close(): Promise<void> {
    const dispatcher = this.dispatcher;
    this.dispatcher = null;
    if (dispatcher) await dispatcher.close().catch(() => undefined);
  }

  async transcribe(input: SpeechTranscriptionInput): Promise<SpeechResult> {
    const startedAt = Date.now();
    const boundary = `----ecspeech${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    const fields: Array<[string, string]> = [
      ['model', this.config.model],
      ['response_format', 'json'],
    ];
    if (input.language) fields.push(['language', input.language]);

    const body = buildMultipart(boundary, fields, {
      buffer: input.buffer,
      fileName: input.fileName,
      mimeType: input.mimeType,
    });
    const url = `${this.config.baseUrl}/audio/transcriptions`;
    const headers = {
      Authorization: `Bearer ${this.config.apiKey}`,
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      Accept: 'application/json',
    };

    let lastError: SpeechResult = {
      ok: false,
      kind: 'upstream',
      message: 'Сервис распознавания речи недоступен',
    };

    // Первая попытка + один повтор только на 5xx/сетевые ошибки.
    for (let attempt = 0; attempt <= 1; attempt += 1) {
      if (attempt > 0) await sleep(300);

      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, SPEECH_TIMEOUT_MS);

      try {
        const response = await request(url, {
          method: 'POST',
          headers,
          body,
          dispatcher: this.getDispatcher(),
          headersTimeout: SPEECH_TIMEOUT_MS,
          bodyTimeout: SPEECH_TIMEOUT_MS,
          signal: controller.signal,
        });

        const status = response.statusCode;
        const raw = await response.body.text().catch(() => '');
        clearTimeout(timer);

        if (status >= 200 && status < 300) {
          let parsed: any;
          try {
            parsed = JSON.parse(raw);
          } catch {
            return {
              ok: false,
              kind: 'upstream',
              message: 'Провайдер вернул не-JSON ответ',
              httpStatus: status,
            };
          }
          if (parsed?.error) {
            return {
              ok: false,
              kind: 'upstream',
              message: truncate(
                maskSpeechSecret(
                  typeof parsed.error === 'string'
                    ? parsed.error
                    : parsed.error.message ?? 'ошибка провайдера',
                  this.config.apiKey,
                ),
                300,
              ),
              httpStatus: status,
            };
          }
          if (typeof parsed?.text !== 'string') {
            return {
              ok: false,
              kind: 'upstream',
              message: 'Провайдер вернул ответ без текста',
              httpStatus: status,
            };
          }
          return { ok: true, text: parsed.text, model: this.config.model, ms: Date.now() - startedAt };
        }

        const maskedBody = truncate(maskSpeechSecret(raw, this.config.apiKey), 300);
        if (status === 429) {
          lastError = {
            ok: false,
            kind: 'rate_limited',
            message: `Groq ограничил частоту запросов (429)${maskedBody ? `: ${maskedBody}` : ''}`,
            httpStatus: status,
          };
          return lastError;
        }
        if (status === 408 || status === 504) {
          lastError = {
            ok: false,
            kind: 'timeout',
            message: `Groq не ответил вовремя (${status})`,
            httpStatus: status,
          };
          return lastError;
        }
        lastError = {
          ok: false,
          kind: 'upstream',
          message: `Groq ответил ошибкой ${status}${maskedBody ? `: ${maskedBody}` : ''}`,
          httpStatus: status,
        };
        if (status >= 500 && attempt === 0) continue;
        return lastError;
      } catch (error: any) {
        clearTimeout(timer);
        const code = errorCodeOf(error);
        const message = maskSpeechSecret(
          error?.message ?? String(error ?? ''),
          this.config.apiKey,
        );
        if (timedOut || TIMEOUT_CODES.has(code) || /timeout|aborted/i.test(message)) {
          return {
            ok: false,
            kind: 'timeout',
            message: `Таймаут запроса к Groq (${SPEECH_TIMEOUT_MS} мс)`,
          };
        }
        lastError = {
          ok: false,
          kind: 'upstream',
          message: `Ошибка связи с Groq${code ? ` (${code})` : ''}: ${truncate(message, 200)}`,
        };
        const retryable = RETRYABLE_TRANSPORT_CODES.has(code) || !code;
        if (!retryable || attempt > 0) return lastError;
      }
    }

    return lastError;
  }

  private getDispatcher(): Dispatcher {
    if (this.dispatcher) return this.dispatcher;

    const connect = { timeout: 15_000 };
    if (this.config.proxyUrl) {
      this.dispatcher = new ProxyAgent({
        uri: this.config.proxyUrl,
        connect,
        requestTls: connect,
      });
    } else {
      this.dispatcher = new Agent({ connect });
    }
    return this.dispatcher;
  }
}
