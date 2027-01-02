import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';

// Голосовой режим «С чатом» и скорость речи в шапке /chat/:id
// (задача 12.3, D24; решение владельца 2027-01-02).
//
// Без живого микрофона, Groq и Piper:
//   * `navigator.mediaDevices.getUserMedia`, `MediaRecorder`, `AudioContext` /
//     `AnalyserNode` и `HTMLMediaElement.play/pause` подменяются через
//     `page.addInitScript`; «конец озвучки» тест посылает сам
//     (`window.__voiceMedia.finish()`);
//   * `POST /api/speech/transcriptions` и `POST /api/speech/tts` — `page.route`
//     (текст / фейковый WAV), SSE чата и `GET /api/sessions/:id` после стрима —
//     стабы; `PATCH /api/settings` перехватывается для проверки тела;
//   * реплики сохраняются в настоящее занятие (создаётся через API и удаляется
//     в `finally`), настройки возвращаются исходными.
//
// Что проверяем:
//   1. меню «Голосовой режим» → «С чатом»: лента видна, композера нет, есть
//      панель с мини-кругом/статусом/настройками/выходом; тап → запись → тап →
//      автоотправка, в ленте распознанный текст и ответ репетитора, TTS со
//      скоростью из настроек, после конца озвучки снова «слушаю»; `Esc` и
//      крестик выходят — возвращается композер;
//   2. скорость речи в шапке: кнопка всегда (даже при выключенной «Озвучке»),
//      поповер-ползунок 0.7–1.3/0.05 → `PATCH /api/settings { speech: { ttsSpeed } }`,
//      новое значение уходит в следующий TTS (ручная «Озвучить» и автоозвучка);
//      ошибка PATCH → тихий русский тост.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;
const MARK = `e2e-chat-voice-mode-${RUN_ID}`;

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

const RECOGNIZED_TEXT = 'I want to practice English.';
const ANSWER_TEXT = 'Good job! Let us keep talking.';
const SECOND_ANSWER_TEXT = 'Now tell me about your day.';
const PATCH_ERROR_TEXT = 'Не удалось сохранить скорость — проверьте соединение';

/** Стабы браузерных API голосового режима: микрофон, MediaRecorder, аудио и Web Audio. */
function voiceInitScript(): void {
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
        data: new Blob(['zzq-ui-chat-voice-mode-audio'], { type: this.mimeType }),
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

function sseFrames(sessionId: number, answerText: string, assistantId: number): string {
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

/** Занятие после стрима: реплика ученика + ответ репетитора. */
function sessionDetailStub(
  sessionId: number,
  userText: string,
  answerText: string,
  assistantId: number,
) {
  const now = new Date().toISOString();
  return {
    id: sessionId,
    kind: 'chat',
    title: `${MARK} занятие`,
    occurredAt: now,
    createdAt: now,
    summary: null,
    messages: [
      {
        id: assistantId - 1,
        role: 'user',
        content: userText,
        interrupted: false,
        tokensIn: null,
        tokensOut: null,
        createdAt: now,
      },
      {
        id: assistantId,
        role: 'assistant',
        content: answerText,
        interrupted: false,
        tokensIn: 10,
        tokensOut: 5,
        createdAt: now,
      },
    ],
  };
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
  options: { texts?: string[] } = {},
): Promise<{ requests: Array<{ text: string; speed?: number }> }> {
  const wav = fakeWav();
  const requests: Array<{ text: string; speed?: number }> = [];
  const texts = [...(options.texts ?? [RECOGNIZED_TEXT])];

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
    await route.fulfill({
      status: 200,
      contentType: 'audio/wav',
      headers: { 'X-TTS-Cache': 'miss' },
      body: wav,
    });
  });

  return { requests };
}

async function stubMessages(
  page: Page,
  sessionId: number,
  answer: string | ((index: number) => string) = ANSWER_TEXT,
): Promise<{ sent: string[] }> {
  const sent: string[] = [];
  await page.route(`**/api/sessions/${sessionId}/messages`, async (route) => {
    const body = route.request().postDataJSON() as { content?: string };
    sent.push(String(body?.content ?? ''));
    const index = sent.length;
    const answerText = typeof answer === 'function' ? answer(index) : answer;
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      headers: { 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' },
      body: sseFrames(sessionId, answerText, 910 + index * 10),
    });
  });
  return { sent };
}

/** `GET /api/sessions/:id` после отправки отдаёт сохранённые реплики (стаб). */
async function stubSessionAfterSend(
  page: Page,
  sessionId: number,
  sent: string[],
  answer: string | ((index: number) => string),
): Promise<void> {
  await page.route(`**/api/sessions/${sessionId}`, async (route) => {
    if (route.request().method() !== 'GET' || sent.length === 0) {
      await route.continue();
      return;
    }
    const index = sent.length;
    const answerText = typeof answer === 'function' ? answer(index) : answer;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        sessionDetailStub(sessionId, sent[index - 1] ?? '', answerText, 910 + index * 10),
      ),
    });
  });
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

uiDescribe('Голосовой режим «С чатом» и скорость речи в шапке', () => {
  test('меню → «С чатом»: панель вместо композера, лента видит реплики, цикл и выход по Esc', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];
    const originalSpeech = await getSpeechSettings(token);

    try {
      const sessionId = await createSession(token, `${MARK} inline`);
      created.push(sessionId);
      await patchSpeech(token, { ttsSpeed: 1, stopWords: DEFAULT_STOP_WORDS });

      await page.addInitScript(voiceInitScript);
      const speech = await stubSpeech(page);
      const messages = await stubMessages(page, sessionId);
      await stubSessionAfterSend(page, sessionId, messages.sent, ANSWER_TEXT);

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      // Обычный режим: композер и лента на месте.
      await expect(page.getByLabel('Сообщение репетитору')).toBeVisible();
      await expect(page.getByRole('log')).toBeVisible();

      // Меню «Голосовой режим» → «С чатом» (без перехода).
      await page.getByRole('button', { name: 'Голосовой режим' }).click();
      await page.getByRole('menuitem', { name: 'С чатом' }).click();

      const panel = page.getByRole('region', { name: 'Голосовой режим' });
      await expect(panel).toBeVisible();
      // Вход в «С чатом» сразу начинает слушать (как и «Без чата»).
      await expect(panel.getByRole('status')).toContainText('Слушаю…', { timeout: 10_000 });
      await expect(page.getByRole('log')).toBeVisible();
      await expect(page.getByLabel('Сообщение репетитору')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Настройки голоса' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Выйти из голосового режима' })).toBeVisible();

      // Мини-круг: меньше полноэкранного, но не меньше 64px.
      const orbListening = page.getByRole('button', {
        name: 'Слушаю — нажмите, чтобы остановить',
      });
      await expect(orbListening).toBeVisible();
      const orbBox = await orbListening.boundingBox();
      expect(orbBox).toBeTruthy();
      expect(orbBox!.width).toBeGreaterThanOrEqual(64);
      expect(orbBox!.width).toBeLessThanOrEqual(120);
      expect(Math.round(orbBox!.width)).toBe(Math.round(orbBox!.height));

      // Запись уже идёт с входа в режим.
      await expect
        .poll(async () => page.evaluate(() => (window as any).__voice.started), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(1);

      // Тап → стоп, распознавание, автоотправка в ленту.
      await orbListening.click();
      await expect
        .poll(() => messages.sent.length, { timeout: 15_000 })
        .toBe(1);
      expect(messages.sent[0]).toBe(RECOGNIZED_TEXT);

      // В ленте — распознанная речь ученика и ответ репетитора текстом.
      const feed = page.getByRole('log');
      await expect(feed).toContainText(RECOGNIZED_TEXT, { timeout: 15_000 });
      await expect(feed).toContainText(ANSWER_TEXT, { timeout: 15_000 });

      // Ответ озвучен со скоростью из настроек; intermediates в ленте нет.
      await expect
        .poll(() => speech.requests.length, { timeout: 15_000 })
        .toBe(1);
      expect(speech.requests[0].text).toBe(ANSWER_TEXT);
      expect(speech.requests[0].speed).toBe(1);
      await expect
        .poll(async () => (await voiceState(page)).media.plays.length, { timeout: 10_000 })
        .toBe(1);
      await expect(panel.getByRole('status')).toContainText('Говорю…');

      // Конец аудио → снова «слушаю» без тапа.
      await page.evaluate(() => (window as any).__voiceMedia.finish());
      await expect(panel.getByRole('status')).toContainText('Слушаю…', { timeout: 10_000 });
      await expect
        .poll(async () => page.evaluate(() => (window as any).__voice.started), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(2);

      // Esc: стоп сессии/аудио, возврат композера.
      const tracksStoppedBefore = (await voiceState(page)).tracksStopped;
      await page.keyboard.press('Escape');
      await expect(page.getByLabel('Сообщение репетитору')).toBeVisible({ timeout: 10_000 });
      await expect(panel).toHaveCount(0);
      await expect
        .poll(async () => (await voiceState(page)).tracksStopped, { timeout: 10_000 })
        .toBeGreaterThan(tracksStoppedBefore);
    } finally {
      await patchSpeech(token, originalSpeech);
      await cleanupSessions(token, created);
    }
  });

  test('крестик панели выходит из режима, сессия и озвучка останавливаются', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];
    const originalSpeech = await getSpeechSettings(token);

    try {
      const sessionId = await createSession(token, `${MARK} exit`);
      created.push(sessionId);
      await patchSpeech(token, { ttsSpeed: 1, stopWords: DEFAULT_STOP_WORDS });

      await page.addInitScript(voiceInitScript);
      const speech = await stubSpeech(page);
      const messages = await stubMessages(page, sessionId);
      await stubSessionAfterSend(page, sessionId, messages.sent, ANSWER_TEXT);

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      await page.getByRole('button', { name: 'Голосовой режим' }).click();
      await page.getByRole('menuitem', { name: 'С чатом' }).click();

      // Запись стартует сама; тап по кругу останавливает реплику.
      await page.getByRole('button', { name: 'Слушаю — нажмите, чтобы остановить' }).click();
      await expect
        .poll(() => speech.requests.length, { timeout: 15_000 })
        .toBe(1);
      await expect
        .poll(async () => (await voiceState(page)).media.plays.length, { timeout: 10_000 })
        .toBe(1);

      // Выход крестиком во время озвучки — пауза аудио и обычный композер.
      const pausesBefore = (await voiceState(page)).media.pauses;
      await page.getByRole('button', { name: 'Выйти из голосового режима' }).click();
      await expect(page.getByLabel('Сообщение репетитору')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole('region', { name: 'Голосовой режим' })).toHaveCount(0);
      await expect
        .poll(async () => (await voiceState(page)).media.pauses, { timeout: 10_000 })
        .toBeGreaterThan(pausesBefore);
    } finally {
      await patchSpeech(token, originalSpeech);
      await cleanupSessions(token, created);
    }
  });

  test('скорость речи: кнопка в шапке → ползунок → PATCH и новый speed в TTS; ошибка PATCH → тост', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];
    const originalSpeech = await getSpeechSettings(token);

    try {
      const sessionId = await createSession(token, `${MARK} speed`);
      created.push(sessionId);
      await patchSpeech(token, { ttsSpeed: 1, stopWords: DEFAULT_STOP_WORDS });

      const speedPatches: Array<{ speech?: { ttsSpeed?: number } }> = [];
      let patchMode: 'ok' | 'error' = 'ok';
      await page.route('**/api/settings', async (route) => {
        const request = route.request();
        if (request.method() !== 'PATCH') {
          await route.continue();
          return;
        }
        const body = request.postDataJSON() as { speech?: { ttsSpeed?: number } };
        speedPatches.push(body);
        if (patchMode === 'error') {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ message: PATCH_ERROR_TEXT }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            speech: { ttsSpeed: body?.speech?.ttsSpeed, stopWords: DEFAULT_STOP_WORDS },
          }),
        });
      });

      await page.addInitScript(voiceInitScript);
      const speech = await stubSpeech(page);
      const answers = [ANSWER_TEXT, SECOND_ANSWER_TEXT];
      const messages = await stubMessages(page, sessionId, (index) => answers[index - 1] ?? ANSWER_TEXT);
      await stubSessionAfterSend(
        page,
        sessionId,
        messages.sent,
        (index) => answers[index - 1] ?? ANSWER_TEXT,
      );

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      // Кнопка скорости видна всегда, даже при выключенной «Озвучке».
      const toggle = page.getByRole('button', { name: 'Озвучка' });
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');
      const speedButton = page.getByRole('button', { name: 'Скорость речи' });
      await expect(speedButton).toBeVisible();
      await expect(speedButton).toContainText('1.00×');

      // Поповер: ползунок 1.0 → 1.2, значение и подсказка диапазона.
      await speedButton.click();
      const slider = page.getByRole('slider', { name: 'Скорость речи' });
      await expect(slider).toBeVisible();
      await expect(page.getByText(/0\.7 — медленнее, 1\.3 — быстрее/)).toBeVisible();
      await slider.focus();
      for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
      await expect(speedButton).toContainText('1.20×');

      // Debounce → PATCH /api/settings с телом speech.ttsSpeed.
      await expect
        .poll(() => speedPatches.length, { timeout: 10_000 })
        .toBeGreaterThanOrEqual(1);
      expect(speedPatches[speedPatches.length - 1]?.speech?.ttsSpeed).toBe(1.2);

      // Закрываем поповер (Esc уходит reka-ui, режим не трогает).
      await page.keyboard.press('Escape');
      await expect(slider).toBeHidden();

      // Ручная «Озвучить» у ответа берёт новую скорость.
      const composer = page.getByLabel('Сообщение репетитору');
      await composer.fill('First message');
      await page.getByRole('button', { name: 'Отправить' }).click();
      await expect(page.getByRole('log')).toContainText(ANSWER_TEXT, { timeout: 10_000 });

      await page.getByRole('button', { name: 'Озвучить' }).first().click();
      await expect
        .poll(() => speech.requests.length, { timeout: 10_000 })
        .toBe(1);
      expect(speech.requests[0].text).toBe(ANSWER_TEXT);
      expect(speech.requests[0].speed).toBe(1.2);

      // Включаем «Озвучку»: автоозвучка следующего ответа тоже с новой скоростью.
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await composer.fill('Second message');
      await page.getByRole('button', { name: 'Отправить' }).click();
      await expect(page.getByRole('log')).toContainText(SECOND_ANSWER_TEXT, { timeout: 10_000 });
      await expect
        .poll(() => speech.requests.length, { timeout: 10_000 })
        .toBe(2);
      expect(speech.requests[1].text).toBe(SECOND_ANSWER_TEXT);
      expect(speech.requests[1].speed).toBe(1.2);

      // Ошибка сохранения — тихий русский тост; значение локально применилось.
      patchMode = 'error';
      await page.getByRole('button', { name: 'Скорость речи' }).click();
      const sliderAgain = page.getByRole('slider', { name: 'Скорость речи' });
      await expect(sliderAgain).toBeVisible();
      await sliderAgain.focus();
      await page.keyboard.press('ArrowLeft');
      await expect(
        page.locator('[data-slot="title"]').filter({ hasText: PATCH_ERROR_TEXT }).first(),
      ).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole('button', { name: 'Скорость речи' })).toContainText('1.15×');
    } finally {
      await patchSpeech(token, originalSpeech);
      await cleanupSessions(token, created);
    }
  });
});
