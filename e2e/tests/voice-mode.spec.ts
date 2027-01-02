import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';

// Голосовой режим в чате: UI (`tasks/todo/12.3_voice_mode.md`, D24).
//
// Без живого микрофона, Groq и Piper:
//   * `navigator.mediaDevices.getUserMedia`, `MediaRecorder`, `AudioContext` /
//     `AnalyserNode` и `HTMLMediaElement.play/pause` подменяются через
//     `page.addInitScript`; «конец озвучки» тест посылает сам
//     (`window.__voiceMedia.finish()`), чтобы проверить авто-возврат в «слушаю»;
//   * `POST /api/speech/transcriptions` и `POST /api/speech/tts` — `page.route`
//     (текст / фейковый WAV), SSE чата — стаб `start`/`delta`/`done`;
//   * реплики сохраняются в настоящее занятие (создаётся через API и удаляется
//     в `finally`), но UI ленты сообщений в голосовом режиме нет.
//
// Что проверяем:
//   1. кнопка «Голосовой режим» в шапке `/chat/:id` → полноэкранный экран,
//      круг-кнопка ≈45vmin (≤320px, ≥64px), статус `aria-live`; тап → запись →
//      тап → автоотправка → озвучка играет → по `ended` снова «слушаю»; `Esc`
//      возвращает в занятие;
//   2. barge-in во время озвучки: тап останавливает аудио и сразу начинает запись;
//   3. отказ микрофона и браузер без MediaRecorder/getUserMedia: русский статус
//      ошибки и «Повторить», круг не зависает;
//   4. стоп-слово (probe-сегмент ~8 с) само останавливает запись и вырезается из
//      финального текста перед отправкой;
//   5. `prefers-reduced-motion`: статичные состояния с текстовыми подписями и без
//      CSS-анимаций;
//   6. «Настройки голоса» сохраняют стоп-слова в `settings.speech.stopWords`,
//      ползунок скорости — в `settings.speech.ttsSpeed`.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;
const MARK = `e2e-voice-mode-${RUN_ID}`;

const DEFAULT_STOP_WORDS = [
  'stop',
  'done',
  "that's all",
  'finished',
  'стоп',
  'готово',
  'хватит',
  'всё',
];

const ANSWER_TEXT = 'Good job! Let us keep talking.';

interface VoiceInitConfig {
  mode?: 'ok' | 'denied' | 'unsupported';
}

/**
 * Стабы браузерных API голосового режима: микрофон, MediaRecorder (основной и
 * probe-сегменты), аудиоплеер и Web Audio (амплитуда для круга).
 */
function voiceInitScript(config: VoiceInitConfig = {}): void {
  const mode = config.mode ?? 'ok';
  const state: any = {
    getUserMedia: [],
    tracksStopped: 0,
    recorders: [],
    started: 0,
    stopped: 0,
  };
  (window as any).__voice = state;

  const mediaState: any = { plays: [], pauses: 0, ended: 0, current: null };
  (window as any).__voiceMedia = mediaState;

  HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
    mediaState.plays.push(this.src || 'audio');
    mediaState.current = this;
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function pause(this: HTMLMediaElement) {
    mediaState.pauses += 1;
  };
  (mediaState as any).finish = () => {
    const current = mediaState.current;
    if (!current) return;
    mediaState.current = null;
    mediaState.ended += 1;
    current.dispatchEvent(new Event('ended'));
  };

  class FakeAnalyserNode {
    fftSize = 256;
    smoothingTimeConstant = 0.7;
    connect(): void {}
    disconnect(): void {}
    getByteTimeDomainData(data: Uint8Array): void {
      const phase = Date.now() / 120;
      for (let i = 0; i < data.length; i += 1) {
        data[i] = 128 + Math.round(Math.sin(phase + i / 8) * 28);
      }
    }
  }
  class FakeAudioContext {
    state = 'running';
    destination = {};
    createMediaStreamSource() {
      return { connect() {}, disconnect() {} };
    }
    createMediaElementSource() {
      return { connect() {}, disconnect() {} };
    }
    createAnalyser() {
      return new FakeAnalyserNode();
    }
    resume() {
      return Promise.resolve();
    }
    close() {
      return Promise.resolve();
    }
  }
  (window as any).AnalyserNode = FakeAnalyserNode;
  (window as any).AudioContext = FakeAudioContext;
  (window as any).webkitAudioContext = FakeAudioContext;

  const makeStream = () => {
    const tracks = [
      {
        kind: 'audio',
        stop() {
          state.tracksStopped += 1;
        },
      },
    ];
    return { getTracks: () => tracks };
  };

  if (mode === 'unsupported') {
    try {
      Object.defineProperty(window, 'MediaRecorder', { value: undefined, configurable: true });
    } catch {
      /* уже не переопределить */
    }
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    return;
  }

  class FakeMediaRecorder {
    static isTypeSupported(mime: string): boolean {
      return (
        mime === 'audio/webm;codecs=opus' ||
        mime === 'audio/webm' ||
        mime === 'audio/mp4' ||
        mime === 'audio/ogg'
      );
    }
    state = 'inactive';
    mimeType: string;
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: (() => void) | null = null;

    constructor(_stream: unknown, options?: { mimeType?: string }) {
      this.mimeType = options?.mimeType || 'audio/webm';
      state.recorders.push(this);
    }
    start(): void {
      this.state = 'recording';
      state.started += 1;
    }
    stop(): void {
      if (this.state === 'inactive') return;
      this.state = 'inactive';
      state.stopped += 1;
      this.ondataavailable?.({
        data: new Blob(['zzq-ui-voice-mode-audio'], { type: this.mimeType }),
      });
      setTimeout(() => this.onstop?.(), 0);
    }
  }

  Object.defineProperty(window, 'MediaRecorder', {
    value: FakeMediaRecorder,
    configurable: true,
    writable: true,
  });

  const mediaDevices = {
    getUserMedia: async (constraints: unknown) => {
      state.getUserMedia.push(constraints);
      if (mode === 'denied') {
        const error = new Error('Permission denied');
        error.name = 'NotAllowedError';
        throw error;
      }
      return makeStream();
    },
  };
  Object.defineProperty(navigator, 'mediaDevices', { value: mediaDevices, configurable: true });
}

/** Небольшой валидный WAV (22050 Гц mono 16 бит) для ответа-заглушки. */
function fakeWav(): Buffer {
  const dataSize = 200;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(22050, 24);
  buf.writeUInt32LE(44100, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

function sseFrames(sessionId: number, answerText: string, assistantId = 911): string {
  return [
    `event: start\ndata: ${JSON.stringify({
      sessionId,
      userMessageId: assistantId - 1,
      title: `${MARK} занятие`,
      retry: false,
    })}\n\n`,
    `event: delta\ndata: ${JSON.stringify({ text: answerText })}\n\n`,
    `event: done\ndata: ${JSON.stringify({
      messageId: assistantId,
      tokensIn: 10,
      tokensOut: 5,
      interrupted: false,
    })}\n\n`,
  ].join('');
}

async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const app = (document.querySelector('#__nuxt') as any)?.__vue_app__;
      if (!app) return false;
      const nuxtApp = (window as any).useNuxtApp?.();
      return typeof nuxtApp?.isHydrating === 'boolean' ? nuxtApp.isHydrating === false : true;
    },
    undefined,
    { timeout: 60_000 },
  );
}

async function loginInBrowser(page: Page): Promise<void> {
  await page.goto(`${BASE_URL}/login`);
  await page.getByPlaceholder('admin').waitFor({ state: 'visible', timeout: 10_000 });
  await waitForHydration(page);
  await page.getByPlaceholder('admin').fill(ADMIN_LOGIN);
  await page.getByPlaceholder('••••••••').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL(/\/admin$/, { timeout: 15_000 });
}

async function getAdminToken(): Promise<string> {
  const res = await axios.post(
    '/auth/login',
    { login: ADMIN_LOGIN, password: ADMIN_PASSWORD },
    API,
  );
  expect(res.status).toBe(200);
  return res.data.access_token as string;
}

async function createSession(token: string, title: string): Promise<number> {
  const res = await axios.post(
    '/sessions',
    { title },
    { ...API, headers: { Authorization: `Bearer ${token}` } },
  );
  expect(res.status).toBe(201);
  return res.data.id as number;
}

async function cleanupSessions(token: string, ids: number[]): Promise<void> {
  for (const id of ids) {
    await axios.delete(`/sessions/${id}`, {
      ...API,
      headers: { Authorization: `Bearer ${token}` },
    });
  }
}

async function getSpeechSettings(
  token: string,
): Promise<{ ttsSpeed: number; stopWords: string[] }> {
  const res = await axios.get('/settings', {
    ...API,
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  return {
    ttsSpeed: Number(res.data?.speech?.ttsSpeed ?? 1),
    stopWords: Array.isArray(res.data?.speech?.stopWords)
      ? res.data.speech.stopWords
      : DEFAULT_STOP_WORDS,
  };
}

async function patchSpeech(
  token: string,
  speech: { ttsSpeed?: number; stopWords?: string[] },
): Promise<void> {
  const res = await axios.patch('/settings', { speech }, {
    ...API,
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
}

async function stubSpeech(
  page: Page,
  options: { texts?: string[]; ttsStatus?: number } = {},
): Promise<{ requests: Array<{ text: string; speed?: number }>; texts: string[] }> {
  const wav = fakeWav();
  const requests: Array<{ text: string; speed?: number }> = [];
  const texts = [...(options.texts ?? ['I want to practice English.'])];

  await page.route('**/api/speech/transcriptions', async (route) => {
    const text = texts.length > 1 ? texts.shift()! : texts[0] ?? '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ text }),
    });
  });

  await page.route('**/api/speech/tts', async (route) => {
    const body = route.request().postDataJSON() as { text?: string; speed?: number };
    requests.push({ text: String(body?.text ?? ''), speed: body?.speed });
    if (options.ttsStatus && options.ttsStatus !== 200) {
      await route.fulfill({
        status: options.ttsStatus,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'tts_disabled', message: 'Озвучка недоступна' }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'audio/wav',
      headers: { 'X-TTS-Cache': 'miss' },
      body: wav,
    });
  });

  return { requests, texts };
}

async function stubMessages(
  page: Page,
  sessionId: number,
  answerText = ANSWER_TEXT,
): Promise<{ sent: string[] }> {
  const sent: string[] = [];
  await page.route(`**/api/sessions/${sessionId}/messages`, async (route) => {
    const body = route.request().postDataJSON() as { content?: string };
    sent.push(String(body?.content ?? ''));
    const index = sent.length;
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      headers: { 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' },
      body: sseFrames(sessionId, answerText, 910 + index * 10),
    });
  });
  return { sent };
}

async function voiceState(page: Page): Promise<any> {
  return page.evaluate(() => {
    const voice = (window as any).__voice;
    const media = (window as any).__voiceMedia;
    return {
      getUserMedia: voice.getUserMedia,
      tracksStopped: voice.tracksStopped,
      started: voice.started,
      stopped: voice.stopped,
      media: { plays: media.plays, pauses: media.pauses, ended: media.ended },
    };
  });
}

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

uiDescribe('Голосовой режим (UI)', () => {
  test('вход из шапки занятия → круг → запись → тап → автоотправка → озвучка → снова «слушаю»; Esc выходит', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const sessionId = await createSession(token, `${MARK} cycle`);
      created.push(sessionId);

      await page.addInitScript(voiceInitScript, { mode: 'ok' });
      const speech = await stubSpeech(page);
      const messages = await stubMessages(page, sessionId);

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      // В шапке занятия есть кнопка входа в голосовой режим.
      const entry = page.getByRole('link', { name: 'Голосовой режим' });
      await expect(entry).toBeVisible();
      await entry.click();
      await page.waitForURL(new RegExp(`/voice/${sessionId}$`), { timeout: 15_000 });
      await waitForHydration(page);

      const orbIdle = page.getByRole('button', { name: 'Нажмите, чтобы говорить' });
      await expect(orbIdle).toBeVisible();
      await expect(page.getByRole('status').filter({ hasText: 'Нажмите, чтобы говорить' })).toBeVisible();

      // Круг — кнопка ≈45% меньшей стороны, не меньше 64px и не больше 320px.
      const orbBox = await orbIdle.boundingBox();
      expect(orbBox, 'у круга есть размер').toBeTruthy();
      expect(Math.round(orbBox!.width)).toBe(Math.round(orbBox!.height));
      expect(orbBox!.width).toBeGreaterThanOrEqual(64);
      expect(orbBox!.width).toBeLessThanOrEqual(320);

      // Ленты сообщений нет: композера и ленты нет, только круг/статус/низ.
      await expect(page.getByLabel('Сообщение репетитору')).toHaveCount(0);
      await expect(page.getByRole('log')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Настройки голоса' })).toBeVisible();
      await expect(page.getByRole('slider', { name: 'Скорость речи' })).toBeVisible();

      // Тап → запись идёт, круг и статус говорят «слушаю».
      await orbIdle.click();
      const orbListening = page.getByRole('button', {
        name: 'Слушаю — нажмите, чтобы остановить',
      });
      await expect(orbListening).toBeVisible();
      await expect(page.getByRole('status').filter({ hasText: 'Слушаю…' })).toBeVisible();
      await expect
        .poll(async () => page.evaluate(() => (window as any).__voice.started), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(1);
      expect((await voiceState(page)).getUserMedia.length).toBeGreaterThanOrEqual(1);

      // Тап ещё раз → стоп, распознавание, автоотправка, озвучка.
      await orbListening.click();
      await expect
        .poll(() => messages.sent.length, { timeout: 15_000 })
        .toBe(1);
      expect(messages.sent[0]).toBe('I want to practice English.');

      await expect
        .poll(() => speech.requests.length, { timeout: 15_000 })
        .toBe(1);
      expect(speech.requests[0].text).toBe(ANSWER_TEXT);
      expect(speech.requests[0].speed).toBe(1);

      await expect
        .poll(async () => (await voiceState(page)).media.plays.length, { timeout: 10_000 })
        .toBe(1);
      await expect(page.getByRole('status').filter({ hasText: 'Говорю…' })).toBeVisible();

      // Текст ответа в UI не показывается (ленты нет).
      await expect(page.getByText(ANSWER_TEXT)).toHaveCount(0);

      // Конец аудио → автоматически снова «слушаю» без тапа.
      await page.evaluate(() => (window as any).__voiceMedia.finish());
      await expect(page.getByRole('status').filter({ hasText: 'Слушаю…' })).toBeVisible({
        timeout: 10_000,
      });
      await expect
        .poll(async () => page.evaluate(() => (window as any).__voice.started), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(2);
      expect((await voiceState(page)).getUserMedia.length).toBeGreaterThanOrEqual(2);

      // Esc выходит обратно в занятие.
      await page.keyboard.press('Escape');
      await page.waitForURL(new RegExp(`/chat/${sessionId}$`), { timeout: 15_000 });
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('barge-in во время озвучки: тап останавливает аудио и сразу начинает запись', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const sessionId = await createSession(token, `${MARK} barge-in`);
      created.push(sessionId);

      await page.addInitScript(voiceInitScript, { mode: 'ok' });
      await stubSpeech(page);
      const messages = await stubMessages(page, sessionId);

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/voice/${sessionId}`);
      await waitForHydration(page);

      await page.getByRole('button', { name: 'Нажмите, чтобы говорить' }).click();
      await expect
        .poll(async () => page.evaluate(() => (window as any).__voice.started), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(1);
      await page
        .getByRole('button', { name: 'Слушаю — нажмите, чтобы остановить' })
        .click();

      await expect
        .poll(async () => (await voiceState(page)).media.plays.length, { timeout: 15_000 })
        .toBe(1);
      await expect(page.getByRole('status').filter({ hasText: 'Говорю…' })).toBeVisible();
      const pausesBefore = (await voiceState(page)).media.pauses;

      // Тап по кругу во время «говорю» — barge-in: пауза и новая запись.
      await page.getByRole('button', { name: 'Говорю — нажмите, чтобы прервать' }).click();
      await expect
        .poll(async () => (await voiceState(page)).media.pauses, { timeout: 10_000 })
        .toBeGreaterThan(pausesBefore);
      await expect(page.getByRole('status').filter({ hasText: 'Слушаю…' })).toBeVisible();
      await expect
        .poll(async () => page.evaluate(() => (window as any).__voice.started), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(2);
      expect(messages.sent.length).toBe(1, 'новая реплика ещё не отправлялась');
      expect((await voiceState(page)).media.plays.length).toBe(1, 'новый синтез не запускался');
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('отказ микрофона: русский статус ошибки, «Повторить» сбрасывает состояние', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const sessionId = await createSession(token, `${MARK} denied`);
      created.push(sessionId);

      await page.addInitScript(voiceInitScript, { mode: 'denied' });
      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/voice/${sessionId}`);
      await waitForHydration(page);

      await page.getByRole('button', { name: 'Нажмите, чтобы говорить' }).click();

      await expect(page.getByRole('status').filter({ hasText: 'Ошибка' })).toBeVisible({
        timeout: 10_000,
      });
      await expect(
        page.getByText('Нет доступа к микрофону — разрешите его в настройках браузера'),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Ошибка — нажмите, чтобы повторить' }),
      ).toBeVisible();
      const retry = page.getByRole('button', { name: 'Повторить', exact: true });
      await expect(retry).toBeVisible();

      const callsBefore = await page.evaluate(() => (window as any).__voice.getUserMedia.length);
      await retry.click();
      await expect
        .poll(async () => page.evaluate(() => (window as any).__voice.getUserMedia.length), {
          timeout: 10_000,
        })
        .toBeGreaterThan(callsBefore);
      await expect(page.getByRole('status').filter({ hasText: 'Ошибка' })).toBeVisible();
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('браузер без MediaRecorder/getUserMedia: понятная ошибка и «Повторить»', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const sessionId = await createSession(token, `${MARK} unsupported`);
      created.push(sessionId);

      await page.addInitScript(voiceInitScript, { mode: 'unsupported' });
      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/voice/${sessionId}`);
      await waitForHydration(page);

      await page.getByRole('button', { name: 'Нажмите, чтобы говорить' }).click();

      await expect(page.getByRole('status').filter({ hasText: 'Ошибка' })).toBeVisible({
        timeout: 10_000,
      });
      await expect(
        page.getByText('Браузер не поддерживает запись с микрофона — используйте текстовый ввод'),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Повторить', exact: true })).toBeVisible();
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('стоп-слово останавливает запись и не попадает в текст', async ({ connectedPage }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];
    const originalSpeech = await getSpeechSettings(token);

    try {
      const sessionId = await createSession(token, `${MARK} stop-word`);
      created.push(sessionId);
      await patchSpeech(token, { stopWords: DEFAULT_STOP_WORDS });

      await page.addInitScript(voiceInitScript, { mode: 'ok' });
      // Первый запрос — probe-сегмент со стоп-словом, второй — финальная
      // транскрибация всей записи (стоп-слово в ней тоже есть).
      const speech = await stubSpeech(page, {
        texts: ['Okay, stop.', 'Stop. I like apples.'],
      });
      const messages = await stubMessages(page, sessionId);

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/voice/${sessionId}`);
      await waitForHydration(page);

      await page.getByRole('button', { name: 'Нажмите, чтобы говорить' }).click();
      await expect
        .poll(async () => page.evaluate(() => (window as any).__voice.started), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(1);

      // Ждём, пока probe-сегмент (~8 с) сработает и сам остановит запись:
      // второго тапа нет, реплика сама уходит в чат.
      await expect
        .poll(() => messages.sent.length, { timeout: 20_000 })
        .toBe(1);
      expect(messages.sent[0]).toBe('I like apples.');
      expect(messages.sent[0].toLowerCase()).not.toContain('stop');
      expect(speech.requests.length).toBe(1);

      const stateAfter = await page.evaluate(() => {
        const voice = (window as any).__voice;
        return { stopped: voice.stopped, firstRecorder: voice.recorders[0]?.state };
      });
      expect(stateAfter.firstRecorder, 'основная запись остановлена стоп-словом').toBe(
        'inactive',
      );
      expect(stateAfter.stopped).toBeGreaterThanOrEqual(1);
    } finally {
      await patchSpeech(token, originalSpeech);
      await cleanupSessions(token, created);
    }
  });

  test('prefers-reduced-motion: статичные состояния с подписями и без анимаций', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const sessionId = await createSession(token, `${MARK} reduced-motion`);
      created.push(sessionId);

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.addInitScript(voiceInitScript, { mode: 'ok' });
      await stubSpeech(page);
      await stubMessages(page, sessionId);

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/voice/${sessionId}`);
      await waitForHydration(page);

      // Покой: подпись внутри круга видна, анимации выключены.
      await expect(page.getByText('Покой', { exact: true })).toBeVisible();
      const haloAnimation = await page
        .locator('.orb-halo')
        .evaluate((el) => getComputedStyle(el).animationName);
      expect(haloAnimation).toBe('none');

      // Слушаю: подпись меняется, анимации по-прежнему нет.
      await page.getByRole('button', { name: 'Нажмите, чтобы говорить' }).click();
      await expect(page.getByText('Слушаю', { exact: true })).toBeVisible();
      await expect
        .poll(async () => page.evaluate(() => (window as any).__voice.started), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(1);
      const listeningAnimation = await page
        .locator('.orb-halo')
        .evaluate((el) => getComputedStyle(el).animationName);
      expect(listeningAnimation).toBe('none');

      // Думаю: подпись «Думаю» статична (транскрибация придерживается до проверки).
      let releaseTranscription: (() => void) | null = null;
      const gate = new Promise<void>((resolve) => {
        releaseTranscription = resolve;
      });
      await page.route('**/api/speech/transcriptions', async (route) => {
        await gate;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ text: 'I want to practice English.' }),
        });
      });
      await page
        .getByRole('button', { name: 'Слушаю — нажмите, чтобы остановить' })
        .click();
      await expect(page.getByText('Думаю', { exact: true })).toBeVisible({ timeout: 10_000 });
      const thinkingAnimation = await page
        .locator('.orb-halo')
        .evaluate((el) => getComputedStyle(el).animationName);
      expect(thinkingAnimation).toBe('none');
      releaseTranscription?.();
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('«Настройки голоса»: стоп-слова → settings.speech.stopWords, ползунок → ttsSpeed', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];
    const originalSpeech = await getSpeechSettings(token);

    try {
      const sessionId = await createSession(token, `${MARK} settings`);
      created.push(sessionId);
      await patchSpeech(token, { ttsSpeed: 1, stopWords: DEFAULT_STOP_WORDS });

      await page.addInitScript(voiceInitScript, { mode: 'ok' });
      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/voice/${sessionId}`);
      await waitForHydration(page);

      await expect(page.getByText('1.00×')).toBeVisible();

      // Панель стоп-слов: textarea через запятую → PATCH speech.stopWords.
      await page.getByRole('button', { name: 'Настройки голоса' }).click();
      const textarea = page.getByLabel('Стоп-слова');
      await expect(textarea).toBeVisible();
      await expect(textarea).toHaveValue(DEFAULT_STOP_WORDS.join(', '));
      await textarea.fill('stop, finish, готово');
      await page.getByRole('button', { name: 'Сохранить' }).click();

      await expect
        .poll(async () => (await getSpeechSettings(token)).stopWords, { timeout: 15_000 })
        .toEqual(['stop', 'finish', 'готово']);

      // Ползунок скорости: значение применяется и сохраняется в ttsSpeed.
      const slider = page.getByRole('slider', { name: 'Скорость речи' });
      await slider.focus();
      for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
      await expect(page.getByText('1.20×')).toBeVisible();
      await expect
        .poll(async () => (await getSpeechSettings(token)).ttsSpeed, { timeout: 15_000 })
        .toBe(1.2);
    } finally {
      await patchSpeech(token, originalSpeech);
      await cleanupSessions(token, created);
    }
  });
});
