import { test, expect } from '@playwright/test';
import axios from 'axios';
import fs from 'fs';
import path from 'path';

// Озвучка ответов репетитора (задача 12.2, D24) — только API.
//
// Проверяем `POST /api/speech/tts` с заглушкой Piper (`e2e/fixtures/fake-piper.sh`):
//   * 401 без JWT (заглушка не вызывается);
//   * 400: пустой/пробельный/длинный (>2000) текст, скорость вне 0.7..1.3 и не
//     кратная 0.05 — русские тексты, синтез не запускается;
//   * 200 `audio/wav` + валидный RIFF/WAVE (22050 Гц, mono, 16 бит) и
//     `X-TTS-Cache: miss`; текст и `--length-scale = 1/speed` дошли до Piper;
//   * кэш: повтор того же текста и скорости → `X-TTS-Cache: hit`, счётчик
//     вызовов не растёт; другой `speed` → новый синтез (`miss`, счётчик +1);
//     параллельные запросы одного ключа делят один синтез;
//   * 502 при падении заглушки и при таймауте (PIPER_TIMEOUT_MS=15000);
//   * 503 при `TTS_ENABLED=false` (если стенд так запущен, иначе честный skip).
//
// МОДЕЛЬНЫЕ (реально синтезирующие) КЕЙСЫ требуют, чтобы стенд смотрел на
// заглушку: в `apps/backend/.env.local`:
//   TTS_ENABLED=true
//   PIPER_BIN=<корень репо>/e2e/fixtures/fake-piper.sh
//   PIPER_MODEL_PATH=<существующий файл модели (или любой существующий файл)>
// и перезапуск backend (`npm run dev:backend:log`). Переменные читаются только
// на старте. Без этого кейсы пропускаются с `FAKE_PIPER_SETUP_HINT`, а
// 401/400 проверяются всегда.
//
// Данные: кэш wav лежит в `apps/backend/data/tts` (gitignored); тексты
// уникальны (RUN_ID), уборка не нужна. axios — с `proxy: false`.

const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

const STATE_DIR = process.env.E2E_FAKE_PIPER_STATE_DIR || '/tmp/ec-fake-piper';
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;

const TTS_CALL_TIMEOUT_MS = 45_000;

function fakeStateDir(): string {
  return STATE_DIR;
}

function setPiperMode(mode: 'ok' | 'fail' | 'slow'): void {
  fs.mkdirSync(fakeStateDir(), { recursive: true });
  fs.writeFileSync(path.join(fakeStateDir(), 'mode'), `${mode}\n`);
}

function resetPiperCount(): void {
  fs.mkdirSync(fakeStateDir(), { recursive: true });
  fs.writeFileSync(path.join(fakeStateDir(), 'count'), '0\n');
}

function piperCount(): number {
  try {
    const raw = fs.readFileSync(path.join(fakeStateDir(), 'count'), 'utf8').trim();
    const value = Number(raw);
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function lastScale(): number | null {
  try {
    const value = Number(fs.readFileSync(path.join(fakeStateDir(), 'last-scale'), 'utf8').trim());
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function lastInput(): string {
  try {
    return fs.readFileSync(path.join(fakeStateDir(), 'last-input'), 'utf8');
  } catch {
    return '';
  }
}

export const FAKE_PIPER_SETUP_HINT =
  'backend не направлен на заглушку Piper. В apps/backend/.env.local задайте ' +
  'TTS_ENABLED=true, PIPER_BIN=<репо>/e2e/fixtures/fake-piper.sh, ' +
  'PIPER_MODEL_PATH=<существующий файл модели> и перезапустите backend: ' +
  'npm run dev:backend:log. Подробности — docs/areas/speech.md';

export const DISABLED_TTS_HINT =
  'стенд запущен с включённой озвучкой — ветка 503 проверяется на стенде с TTS_ENABLED=false ' +
  '(перезапустите backend с TTS_ENABLED=false)';

let token: string;
let wired = false;
let disabled = false;
let probe: { status: number; data: any; contentType: string } = {
  status: 0,
  data: null,
  contentType: '',
};

async function getAdminToken(): Promise<string> {
  const res = await axios.post(
    '/auth/login',
    { login: ADMIN_LOGIN, password: ADMIN_PASSWORD },
    API,
  );
  expect(res.status, 'POST /api/auth/login должен отдавать токен').toBe(200);
  return res.data.access_token as string;
}

function authHeaders(value: string) {
  return { Authorization: `Bearer ${value}` };
}

function postTts(value: string | null, body: unknown) {
  return axios.post('/speech/tts', body, {
    ...API,
    headers: value ? authHeaders(value) : undefined,
    responseType: 'arraybuffer',
    timeout: TTS_CALL_TIMEOUT_MS,
  });
}

function bodyBuffer(data: any): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Buffer.from(String(data ?? ''), 'utf8');
}

/** Тело ошибки `{ code, message }` (при arraybuffer декодируем вручную). */
function errorBody(res: any): { code?: string; message?: string | string[] } {
  try {
    return JSON.parse(bodyBuffer(res.data).toString('utf8'));
  } catch {
    return {};
  }
}

function messageText(body: { message?: unknown }): string {
  const message = body.message;
  if (Array.isArray(message)) return message.join(' ');
  return String(message ?? '');
}

function expectRussianMessage(body: { message?: unknown }): void {
  expect(messageText(body)).toMatch(/[А-Яа-яЁё]/);
  expect(messageText(body)).not.toMatch(/[A-Za-z]{6,}/);
}

/** Разбор WAV-заголовка: RIFF/WAVE + fmt PCM 16-bit mono 22050 Hz. */
function parseWav(buffer: Buffer) {
  expect(buffer.length).toBeGreaterThan(44);
  expect(buffer.toString('ascii', 0, 4), 'RIFF').toBe('RIFF');
  expect(buffer.toString('ascii', 8, 12), 'WAVE').toBe('WAVE');
  expect(buffer.toString('ascii', 12, 16), 'fmt ').toBe('fmt ');
  const audioFormat = buffer.readUInt16LE(20);
  const channels = buffer.readUInt16LE(22);
  const sampleRate = buffer.readUInt32LE(24);
  const bitsPerSample = buffer.readUInt16LE(34);
  const dataIndex = buffer.indexOf('data', 12, 'ascii');
  const dataSize = dataIndex >= 0 ? buffer.readUInt32LE(dataIndex + 4) : -1;
  return { audioFormat, channels, sampleRate, bitsPerSample, dataSize };
}

test.beforeAll(async () => {
  token = await getAdminToken();
  setPiperMode('ok');
  resetPiperCount();

  // Проба: направлен ли backend на заглушку. Уникальный текст — чтобы не
  // попасть в кэш; если стенд на живом Piper, проба просто синтезирует фразу.
  const res = await postTts(token, { text: `tts probe ${RUN_ID}`, speed: 1 });
  probe = {
    status: res.status,
    data: res.status === 200 ? null : errorBody(res),
    contentType: String(res.headers['content-type'] ?? ''),
  };
  wired = res.status === 200 && piperCount() > 0;
  disabled = res.status === 503 && errorBody(res).code === 'tts_disabled';
});

test.afterAll(() => {
  setPiperMode('ok');
});

test.describe('Озвучка ответов (API)', () => {
  test('401 без JWT: ручка закрыта и Piper не запускается', async () => {
    const before = piperCount();
    const res = await postTts(null, { text: 'hello there', speed: 1 });
    expect(res.status).toBe(401);
    expect(piperCount(), 'анонимный запрос не должен доходить до Piper').toBe(before);
  });

  test('400: пустой/длинный текст и неверная скорость — русские тексты, без синтеза', async () => {
    const before = piperCount();

    const empty = await postTts(token, { text: '', speed: 1 });
    expect(empty.status).toBe(400);
    expectRussianMessage(errorBody(empty));

    const spaces = await postTts(token, { text: '   ', speed: 1 });
    expect(spaces.status).toBe(400);
    expectRussianMessage(errorBody(spaces));

    const missing = await postTts(token, { speed: 1 });
    expect(missing.status).toBe(400);
    expectRussianMessage(errorBody(missing));

    const tooLong = await postTts(token, { text: 'a'.repeat(2001), speed: 1 });
    expect(tooLong.status).toBe(400);
    expectRussianMessage(errorBody(tooLong));

    for (const speed of [0.65, 1.35, 0.72, 1.03, 'fast', '']) {
      const bad = await postTts(token, { text: 'Valid text', speed });
      expect(bad.status, `скорость ${String(speed)} должна отклоняться`).toBe(400);
      expectRussianMessage(errorBody(bad));
    }

    expect(piperCount(), 'валидация не должна запускать Piper').toBe(before);
  });

  test('200 audio/wav: валидный RIFF/WAVE 22050 Гц mono, X-TTS-Cache: miss, аргументы Piper', async () => {
    test.skip(!wired, FAKE_PIPER_SETUP_HINT);

    const text = `Hello from the tutor, cache miss ${RUN_ID}.`;
    const before = piperCount();
    const res = await postTts(token, { text, speed: 1 });

    expect(res.status).toBe(200);
    expect(String(res.headers['content-type'])).toContain('audio/wav');
    expect(String(res.headers['x-tts-cache'])).toBe('miss');
    expect(piperCount(), 'был ровно один синтез').toBe(before + 1);

    const wav = parseWav(bodyBuffer(res.data));
    expect(wav).toEqual({
      audioFormat: 1,
      channels: 1,
      sampleRate: 22050,
      bitsPerSample: 16,
      dataSize: 4410,
    });
    expect(lastInput(), 'текст дошёл до Piper через файл -i').toBe(text);
    expect(lastScale(), 'speed=1 → --length-scale 1').toBeCloseTo(1, 5);
  });

  test('кэш: повтор того же текста и скорости → hit, счётчик Piper не растёт', async () => {
    test.skip(!wired, FAKE_PIPER_SETUP_HINT);

    const text = `Cache check ${RUN_ID}.`;
    const first = await postTts(token, { text, speed: 1 });
    expect(first.status).toBe(200);
    expect(String(first.headers['x-tts-cache'])).toBe('miss');
    const afterFirst = piperCount();

    const second = await postTts(token, { text, speed: 1 });
    expect(second.status).toBe(200);
    expect(String(second.headers['x-tts-cache'])).toBe('hit');
    expect(piperCount(), 'повтор из кэша не запускает Piper').toBe(afterFirst);
    expect(bodyBuffer(second.data).equals(bodyBuffer(first.data)), 'тот же wav').toBe(true);
  });

  test('другой speed — новый синтез (miss), --length-scale = 1/speed', async () => {
    test.skip(!wired, FAKE_PIPER_SETUP_HINT);

    const text = `Speed check ${RUN_ID}.`;
    const base = await postTts(token, { text, speed: 1 });
    expect(base.status).toBe(200);
    const afterBase = piperCount();

    const faster = await postTts(token, { text, speed: 1.25 });
    expect(faster.status).toBe(200);
    expect(String(faster.headers['x-tts-cache'])).toBe('miss');
    expect(piperCount(), 'другая скорость — отдельный ключ кэша').toBe(afterBase + 1);
    expect(lastScale(), 'speed=1.25 → --length-scale 0.8').toBeCloseTo(0.8, 5);
  });

  test('параллельные запросы одного ключа делят один синтез', async () => {
    test.skip(!wired, FAKE_PIPER_SETUP_HINT);

    const text = `Parallel check ${RUN_ID}.`;
    const before = piperCount();
    const [a, b] = await Promise.all([
      postTts(token, { text, speed: 1 }),
      postTts(token, { text, speed: 1 }),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(piperCount(), 'два одновременных запроса — один запуск Piper').toBe(before + 1);
    expect(bodyBuffer(a.data).equals(bodyBuffer(b.data))).toBe(true);
  });

  test('502 при падении Piper: русский текст, код tts_failed', async () => {
    test.skip(!wired, FAKE_PIPER_SETUP_HINT);

    setPiperMode('fail');
    try {
      const res = await postTts(token, { text: `Fail check ${RUN_ID}.`, speed: 1 });
      expect(res.status).toBe(502);
      const body = errorBody(res);
      expect(body.code).toBe('tts_failed');
      expectRussianMessage(body);
    } finally {
      setPiperMode('ok');
    }
  });

  test('502 при таймауте Piper (15 с): русский текст, код tts_timeout', async () => {
    test.skip(!wired, FAKE_PIPER_SETUP_HINT);
    test.setTimeout(60_000);

    setPiperMode('slow');
    try {
      const startedAt = Date.now();
      const res = await postTts(token, { text: `Timeout check ${RUN_ID}.`, speed: 1 });
      const elapsed = Date.now() - startedAt;
      expect(res.status).toBe(502);
      const body = errorBody(res);
      expect(body.code).toBe('tts_timeout');
      expectRussianMessage(body);
      expect(elapsed, 'таймаут около 15 с').toBeGreaterThanOrEqual(14_000);
      expect(elapsed).toBeLessThan(35_000);
    } finally {
      setPiperMode('ok');
    }
  });

  test('параллельные запросы одного ключа при падении Piper — оба 502, не 500', async () => {
    test.skip(!wired, FAKE_PIPER_SETUP_HINT);

    setPiperMode('fail');
    try {
      const text = `Parallel fail check ${RUN_ID}.`;
      const [a, b] = await Promise.all([
        postTts(token, { text, speed: 1 }),
        postTts(token, { text, speed: 1 }),
      ]);
      for (const res of [a, b]) {
        expect(res.status, 'ожидающий общего синтеза получает тот же 502, а не 500').toBe(502);
        const body = errorBody(res);
        expect(body.code).toBe('tts_failed');
        expectRussianMessage(body);
      }
    } finally {
      setPiperMode('ok');
    }
  });

  test('настройки speech.ttsSpeed: null и мусор → 400, валидное значение сохраняется', async () => {
    const read = () => axios.get('/settings', { ...API, headers: authHeaders(token) });
    const patch = (speech: unknown) =>
      axios.patch('/settings', { speech }, { ...API, headers: authHeaders(token) });

    const before = await read();
    expect(before.status).toBe(200);
    const original = before.data?.speech?.ttsSpeed ?? 1;

    try {
      const probe = await patch({ ttsSpeed: 0.72 });
      expect(probe.status, 'скорость не по шагу должна отклоняться').toBe(400);
      const probeBody = { message: probe.data?.message };
      expect(messageText(probeBody)).toMatch(/[А-Яа-яЁё]/);

      for (const bad of [null, 1.35, 0, 'fast']) {
        const res = await patch({ ttsSpeed: bad });
        expect(res.status, `ttsSpeed=${String(bad)} должен отклоняться`).toBe(400);
        expect(messageText({ message: res.data?.message })).toMatch(/[А-Яа-яЁё]/);
      }

      const ok = await patch({ ttsSpeed: 1.15 });
      expect(ok.status).toBe(200);
      expect(ok.data?.speech?.ttsSpeed, 'ответ PATCH уже с новым значением').toBe(1.15);
      const after = await read();
      expect(after.data?.speech?.ttsSpeed).toBe(1.15);
    } finally {
      const restored = await patch({ ttsSpeed: original });
      expect(restored.status).toBe(200);
    }
  });

  test('503 при TTS_ENABLED=false: «Озвучка недоступна»', async () => {
    test.skip(!disabled, DISABLED_TTS_HINT);
    expect(probe.status).toBe(503);
    expect(probe.data.code).toBe('tts_disabled');
    expect(probe.data.message).toBe('Озвучка недоступна');
  });
});
