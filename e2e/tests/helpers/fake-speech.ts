import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Фейковый Groq STT-провайдер для e2e (`SPEECH_BASE_URL`).
 *
 * Зачем. Распознавание речи (задача 12.1) ходит в `POST {SPEECH_BASE_URL}/audio/transcriptions`
 * multipart-запросом. Живой Groq тратит общую квоту владельца и не даёт
 * детерминированных ответов, поэтому тест поднимает свой HTTP-сервер в процессе
 * Playwright и направляет на него стенд:
 *
 *   SPEECH_BASE_URL=http://127.0.0.1:4011/v1 npm run dev:backend:log
 *
 * `GROQ_API_KEY` должен быть непустым (из .env.local); фейку само значение не
 * нужно, он запоминает только факт заголовка Authorization (без ключа).
 *
 * Сценарий выбирается маркером в байтах аудиофайла (`zzq-stt-...`):
 *   - `zzq-stt-empty` — пустой текст (`{ text: "" }`);
 *   - `zzq-stt-429` — лимит Groq (`429`);
 *   - `zzq-stt-504` — таймаут/ошибка шлюза (`504`);
 *   - `zzq-stt-500` — ошибка провайдера (`500`, всегда);
 *   - `zzq-stt-flaky` — первый запрос `500`, второй `200` (проверка одного повтора).
 *
 * Каждый вызов пишется в `hits`: поля multipart (`model`, `response_format`,
 * `language`, имя/тип/размер файла) — по ним спек проверяет контракт запроса.
 */

export const FAKE_SPEECH_PORT = Number(process.env.E2E_FAKE_SPEECH_PORT || 4011);

export const FAKE_SPEECH_TEXT = 'I would like to practice speaking English.';

export const FAKE_SPEECH_SETUP_HINT =
  'backend не направлен на фейковый STT-провайдер. Перезапустите его с ' +
  `SPEECH_BASE_URL=http://127.0.0.1:${FAKE_SPEECH_PORT}/v1 ` +
  '(GROQ_API_KEY должен быть непустым в apps/backend/.env.local): ' +
  `SPEECH_BASE_URL=http://127.0.0.1:${FAKE_SPEECH_PORT}/v1 npm run dev:backend:log`;

export interface FakeSpeechHit {
  at: number;
  model: string | null;
  responseFormat: string | null;
  language: string | null;
  filename: string | null;
  mimeType: string | null;
  fileBytes: number;
  /** Был ли заголовок Authorization: Bearer … (сам ключ не сохраняется). */
  hasAuth: boolean;
}

export interface FakeSpeech {
  baseUrl: string;
  port: number;
  hits: FakeSpeechHit[];
  reset(): void;
  close(): Promise<void>;
}

interface ParsedMultipart {
  fields: Record<string, string>;
  file: { filename: string; mimeType: string; bytes: Buffer } | null;
}

function parseMultipart(raw: Buffer, contentType: string): ParsedMultipart {
  const result: ParsedMultipart = { fields: {}, file: null };
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  const boundary = boundaryMatch ? `--${(boundaryMatch[1] || boundaryMatch[2]).trim()}` : '';
  if (!boundary) return result;

  const text = raw.toString('latin1');
  const parts = text.split(boundary);
  for (const part of parts.slice(1)) {
    if (part.startsWith('--')) break;
    const trimmed = part.replace(/^\r\n/, '');
    const headerEnd = trimmed.indexOf('\r\n\r\n');
    if (headerEnd < 0) continue;
    const headers = trimmed.slice(0, headerEnd);
    let body = trimmed.slice(headerEnd + 4);
    if (body.endsWith('\r\n')) body = body.slice(0, -2);

    const nameMatch = /name="([^"]+)"/i.exec(headers);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    const filenameMatch = /filename="([^"]*)"/i.exec(headers);
    const typeMatch = /content-type:\s*([^\r\n]+)/i.exec(headers);
    const bytes = Buffer.from(body, 'latin1');

    if (name === 'file' || filenameMatch) {
      result.file = {
        filename: filenameMatch?.[1] ?? '',
        mimeType: (typeMatch?.[1] ?? '').trim() || 'application/octet-stream',
        bytes,
      };
    } else {
      result.fields[name] = bytes.toString('utf8');
    }
  }
  return result;
}

function tryListen(server: http.Server, port: number): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve((server.address() as AddressInfo).port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port);
  });
}

export async function startFakeSpeech(port = FAKE_SPEECH_PORT): Promise<FakeSpeech> {
  const hits: FakeSpeechHit[] = [];
  const markerCalls = new Map<string, number>();

  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && String(req.url ?? '').includes('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [] }));
      return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const parsed = parseMultipart(raw, String(req.headers['content-type'] ?? ''));

      hits.push({
        at: Date.now(),
        model: parsed.fields.model ?? null,
        responseFormat: parsed.fields.response_format ?? null,
        language: parsed.fields.language ?? null,
        filename: parsed.file?.filename ?? null,
        mimeType: parsed.file?.mimeType ?? null,
        fileBytes: parsed.file?.bytes.byteLength ?? 0,
        hasAuth: /^Bearer\s+\S+/i.test(String(req.headers.authorization ?? '')),
      });

      const fileText = parsed.file?.bytes.toString('latin1') ?? '';
      const marker = fileText.match(/zzq-stt-[a-z0-9-]+/i)?.[0]?.toLowerCase() ?? '';
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };

      if (marker.includes('empty')) {
        json(200, { text: '' });
        return;
      }
      if (marker.includes('429') || marker.includes('rate')) {
        json(429, { error: { message: 'rate limit exceeded (fake)' } });
        return;
      }
      if (marker.includes('504') || marker.includes('timeout')) {
        json(504, { error: { message: 'gateway timeout (fake)' } });
        return;
      }
      if (marker.includes('500') || marker.includes('fail')) {
        json(500, { error: { message: 'upstream boom (fake)' } });
        return;
      }
      if (marker.includes('flaky')) {
        const count = (markerCalls.get(marker) ?? 0) + 1;
        markerCalls.set(marker, count);
        if (count === 1) {
          json(500, { error: { message: 'temporary failure (fake)' } });
          return;
        }
      }

      json(200, { text: FAKE_SPEECH_TEXT });
    });
  });

  let actualPort: number;
  try {
    actualPort = await tryListen(server, port);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    actualPort = await tryListen(server, 0);
  }

  return {
    baseUrl: `http://127.0.0.1:${actualPort}/v1`,
    port: actualPort,
    hits,
    reset(): void {
      hits.length = 0;
      markerCalls.clear();
    },
    async close(): Promise<void> {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
