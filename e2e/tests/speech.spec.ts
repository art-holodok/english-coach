import { test, expect } from '@playwright/test';
import axios from 'axios';
import {
  FAKE_SPEECH_SETUP_HINT,
  FAKE_SPEECH_TEXT,
  startFakeSpeech,
  type FakeSpeech,
} from './helpers/fake-speech';

// Голосовой ввод: распознавание речи (задача 12.1, D24) — только API.
//
// Проверяем:
//   * закрытость: без JWT — 401, фейковый провайдер не дёргается;
//   * валидацию: 400 на пустой файл / не-аудио / неизвестный язык, 413 на файл
//     больше 25 МБ (провайдер не вызывается);
//   * 503 без `GROQ_API_KEY` (если стенд запущен без ключа — иначе честный skip);
//   * контракт запроса к Groq через фейковый провайдер (`helpers/fake-speech.ts`):
//     multipart-поля `model`, `response_format=json`, `file`, `language` не ушёл
//     при авто и ушёл `en` при явном языке; `200 { text }`;
//   * ошибки Groq: 429 → 429, 5xx → 502 (один повтор), 504 → 504, пустой текст
//     приходит как `200 { text: "" }` (текст «Ничего не расслышал» показывает UI);
//   * ключ не светится в ответах (нет `gsk_` и Bearer-токена).
//
// МОДЕЛЬНЫЕ СЛУЧАИ требуют, чтобы стенд ходил на фейк (`SPEECH_BASE_URL`
// читается backend только на старте). Без этого тесты честно пропускаются с
// `FAKE_SPEECH_SETUP_HINT`, а 401/400/413 проверяются всегда.
//
// Данные: аудио не сохраняется на сервере, в БД ничего не пишется — уборка не
// нужна. axios идёт с `proxy: false`: в шелле агента задан http(s)_proxy.

const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

/** Предел файла — зеркало `MAX_SPEECH_BYTES` (`speech.config.ts`). */
const MAX_SPEECH_BYTES = 25 * 1024 * 1024;

const TINY_AUDIO = Buffer.from('ID3 fake webm audio for e2e speech probe');

let token: string;
let fake: FakeSpeech;
let wired = false;
let probe: { status: number; data: any } = { status: 0, data: null };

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

/** multipart-форма для `POST /api/speech/transcriptions`. */
function audioForm(
  content: Buffer,
  filename = 'voice.webm',
  mimeType = 'audio/webm',
  extra: Record<string, string> = {},
): FormData {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(content)], { type: mimeType }), filename);
  for (const [key, value] of Object.entries(extra)) form.append(key, value);
  return form;
}

function postSpeech(value: string | null, form: FormData) {
  return axios.post('/speech/transcriptions', form, {
    ...API,
    headers: value ? authHeaders(value) : undefined,
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    timeout: 60_000,
  });
}

/** Ключ не должен светиться ни в теле, ни в тексте ошибки. */
function expectNoSecret(data: unknown): void {
  const text = JSON.stringify(data ?? '');
  expect(text).not.toMatch(/gsk_/i);
  expect(text).not.toMatch(/Bearer\s+[A-Za-z0-9._-]{8,}/i);
  expect(text).not.toContain('GROQ_API_KEY');
}

test.beforeAll(async () => {
  fake = await startFakeSpeech();
  token = await getAdminToken();

  // Проба: направлен ли backend на наш фейк. Побочных эффектов нет (аудио не
  // сохраняется), но при ненаправленном стенде уходит один крошечный запрос
  // провайдеру — как и у остальных модельных спек.
  const res = await postSpeech(token, audioForm(TINY_AUDIO, 'probe.webm'));
  probe = { status: res.status, data: res.data };
  wired = fake.hits.length > 0;
});

test.afterAll(async () => {
  await fake?.close();
});

test.describe('Распознавание речи (API)', () => {
  test('401 без JWT: ручка закрыта и провайдер не вызывается', async () => {
    const before = fake.hits.length;
    const res = await postSpeech(null, audioForm(TINY_AUDIO, 'anon.webm'));
    expect(res.status).toBe(401);
    expect(fake.hits.length, 'анонимный запрос не должен доходить до провайдера').toBe(before);
  });

  test('400: пустой файл, файл не-аудио, неизвестный language', async () => {
    const before = fake.hits.length;

    // Файл нулевого размера / без файла.
    const emptyFile = audioForm(Buffer.alloc(0), 'empty.webm');
    const empty = await postSpeech(token, emptyFile);
    expect(empty.status).toBe(400);
    expect(empty.data.code).toBe('speech_empty');
    expect(String(empty.data.message)).toMatch(/[А-Яа-яЁё]/);
    expectNoSecret(empty.data);

    const noFile = new FormData();
    noFile.append('language', 'en');
    const missing = await postSpeech(token, noFile);
    expect(missing.status).toBe(400);
    expect(missing.data.code).toBe('speech_empty');

    // Не аудио: обычный текст с text/plain.
    const notAudio = await postSpeech(
      token,
      audioForm(Buffer.from('hello, this is not audio'), 'note.txt', 'text/plain'),
    );
    expect(notAudio.status).toBe(400);
    expect(notAudio.data.code).toBe('speech_not_audio');
    expect(String(notAudio.data.message)).toMatch(/[А-Яа-яЁё]/);
    expectNoSecret(notAudio.data);

    // Неизвестный язык — 400 от валидации DTO, не 500.
    const badLanguage = await postSpeech(
      token,
      audioForm(TINY_AUDIO, 'lang.webm', 'audio/webm', { language: 'de' }),
    );
    expect(badLanguage.status).toBe(400);
    const badText = Array.isArray(badLanguage.data.message)
      ? badLanguage.data.message.join(' ')
      : String(badLanguage.data.message);
    expect(badText).toMatch(/[А-Яа-яЁё]/);
    expect(badText).toMatch(/language/);

    expect(fake.hits.length, 'валидация не должна доходить до провайдера').toBe(before);
  });

  test('413: файл больше 25 МБ отклоняется без вызова провайдера', async () => {
    test.setTimeout(90_000);
    const before = fake.hits.length;
    const huge = Buffer.alloc(MAX_SPEECH_BYTES + 1024, 1);
    const res = await postSpeech(token, audioForm(huge, 'huge.webm'));
    expect(res.status).toBe(413);
    expectNoSecret(res.data);
    expect(fake.hits.length, 'слишком большой файл не уходит провайдеру').toBe(before);
  });

  test('503 без GROQ_API_KEY: «Распознавание речи не настроено»', async () => {
    const noKey = probe.status === 503 && probe.data?.code === 'speech_not_configured';
    test.skip(
      !noKey,
      'стенд запущен с GROQ_API_KEY — ветка 503 без ключа не воспроизводится (честный пропуск)',
    );
    expect(probe.data.code, 'код ошибки без ключа').toBe('speech_not_configured');
    expect(String(probe.data.message)).toBe('Распознавание речи не настроено');
    expectNoSecret(probe.data);
  });

  test('200 { text }: multipart-поля model/response_format/file, language не ушёл при авто', async () => {
    test.skip(!wired, FAKE_SPEECH_SETUP_HINT);
    fake.reset();

    const content = Buffer.from('ID3 default audio body for e2e speech');
    const res = await postSpeech(token, audioForm(content, 'voice.webm', 'audio/webm'));
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ text: FAKE_SPEECH_TEXT });
    expectNoSecret(res.data);

    expect(fake.hits).toHaveLength(1);
    const hit = fake.hits[0];
    expect(hit.model).toBe('whisper-large-v3-turbo');
    expect(hit.responseFormat).toBe('json');
    expect(hit.language, 'при авто языке language не передаётся').toBeNull();
    expect(hit.filename).toBe('voice.webm');
    expect(hit.mimeType).toContain('audio/webm');
    expect(hit.fileBytes).toBe(content.byteLength);
    expect(hit.hasAuth, 'запрос к Groq идёт с Authorization: Bearer').toBe(true);
  });

  test('200 с language=en: в запрос к Groq ушло language=en', async () => {
    test.skip(!wired, FAKE_SPEECH_SETUP_HINT);
    fake.reset();

    const res = await postSpeech(
      token,
      audioForm(Buffer.from('ID3 english audio'), 'english.webm', 'audio/webm', { language: 'en' }),
    );
    expect(res.status).toBe(200);
    expect(res.data.text).toBe(FAKE_SPEECH_TEXT);
    expect(fake.hits).toHaveLength(1);
    expect(fake.hits[0].language).toBe('en');
  });

  test('пустой текст провайдера приходит как 200 { text: "" }', async () => {
    test.skip(!wired, FAKE_SPEECH_SETUP_HINT);
    fake.reset();

    const res = await postSpeech(
      token,
      audioForm(Buffer.from('ID3 zzq-stt-empty silent audio'), 'silent.webm'),
    );
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ text: '' });
    expect(fake.hits).toHaveLength(1);
  });

  test('429 Groq → 429: «Слишком много запросов, попробуйте через минуту» (без долгих ретраев)', async () => {
    test.skip(!wired, FAKE_SPEECH_SETUP_HINT);
    fake.reset();

    const res = await postSpeech(
      token,
      audioForm(Buffer.from('ID3 zzq-stt-429 audio'), 'rate.webm'),
    );
    expect(res.status).toBe(429);
    expect(res.data.code).toBe('speech_rate_limited');
    expect(res.data.message).toBe('Слишком много запросов, попробуйте через минуту');
    expect(fake.hits, '429 не повторяем').toHaveLength(1);
    expectNoSecret(res.data);
  });

  test('504 Groq → 504 таймаут', async () => {
    test.skip(!wired, FAKE_SPEECH_SETUP_HINT);
    fake.reset();

    const res = await postSpeech(
      token,
      audioForm(Buffer.from('ID3 zzq-stt-504 audio'), 'timeout.webm'),
    );
    expect(res.status).toBe(504);
    expect(res.data.code).toBe('speech_timeout');
    expect(String(res.data.message)).toMatch(/[А-Яа-яЁё]/);
    expect(fake.hits, 'таймаут не повторяем').toHaveLength(1);
    expectNoSecret(res.data);
  });

  test('5xx Groq → 502 после одного повтора; удачный повтор (flaky) возвращает 200', async () => {
    test.skip(!wired, FAKE_SPEECH_SETUP_HINT);

    fake.reset();
    const failed = await postSpeech(
      token,
      audioForm(Buffer.from('ID3 zzq-stt-500 audio'), 'fail.webm'),
    );
    expect(failed.status).toBe(502);
    expect(failed.data.code).toBe('speech_unavailable');
    expect(String(failed.data.message)).toMatch(/[А-Яа-яЁё]/);
    expect(fake.hits, '5xx: первая попытка + один повтор').toHaveLength(2);
    expectNoSecret(failed.data);

    fake.reset();
    const flaky = await postSpeech(
      token,
      audioForm(Buffer.from('ID3 zzq-stt-flaky audio'), 'flaky.webm'),
    );
    expect(flaky.status).toBe(200);
    expect(flaky.data).toEqual({ text: FAKE_SPEECH_TEXT });
    expect(fake.hits, 'flaky: 500 + успешный повтор').toHaveLength(2);
  });
});
