import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';

// Озвучка ответов репетитора: UI (задача 12.2, D24).
//
// Без живого Piper и без реального звука:
//   * `HTMLMediaElement.prototype.play/pause` подменяются через addInitScript —
//     считаем запуски/остановки и не издаём звук;
//   * `POST /api/speech/tts` подменяется `page.route` (валидный RIFF/WAV или 503);
//   * SSE ответа репетитора и `GET /api/sessions/:id` после стрима — стабы.
//
// Что проверяем:
//   1. переключатель «Озвучка» в шапке (aria-pressed, localStorage): при
//      включённом новый ответ после SSE озвучивается сам (POST с текстом
//      ответа и текущей скоростью, play), выключение останавливает звук;
//   2. кнопка «Озвучить» у сообщения 36×36: клик → синтез и play, состояние
//      «Остановить озвучку», повторный клик → pause; новое сообщение обрывает;
//   3. «Стоп» генерации обрывает озвучку;
//   4. 503 → тихий русский тост «Озвучка недоступна», сообщение на месте;
//   5. ползунок «Скорость речи» в /settings → PATCH /api/settings → `speed` в
//      теле POST /api/speech/tts; блок «Озвучка» на витрине /design.
//
// Данные: свои занятия с MARK удаляются в finally; настройка speech.ttsSpeed
// исходная снимается и возвращается тем же PATCH.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';
const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;
const MARK = `e2e-tts-${RUN_ID}`;

const ANSWER_TEXT = 'Good job! Let us keep talking.';
const SECOND_ANSWER_TEXT = 'Now tell me about your day.';

/** Подмена аудиоплеера: считает play/pause, звук не идёт. */
function speechInitScript(): void {
  const state: any = { plays: [] as string[], pauses: 0 };
  (window as any).__speechOut = state;

  HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
    state.plays.push(this.src || 'audio');
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function pause(this: HTMLMediaElement) {
    state.pauses += 1;
  };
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

async function getTtsSpeed(token: string): Promise<number> {
  const res = await axios.get('/settings', {
    ...API,
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  return Number(res.data?.speech?.ttsSpeed ?? 1);
}

async function setTtsSpeed(token: string, ttsSpeed: number): Promise<void> {
  const res = await axios.patch(
    '/settings',
    { speech: { ttsSpeed } },
    { ...API, headers: { Authorization: `Bearer ${token}` } },
  );
  expect(res.status).toBe(200);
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

/** Стаб SSE-ответа репетитора (start/delta/done) одним куском. */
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

interface SpeechStub {
  requests: Array<{ text: string; speed?: number }>;
  setMode(mode: 'ok' | 'unavailable'): void;
}

async function stubSpeech(page: Page): Promise<SpeechStub> {
  const requests: Array<{ text: string; speed?: number }> = [];
  let mode: 'ok' | 'unavailable' = 'ok';
  const wav = fakeWav();

  await page.route('**/api/speech/tts', async (route) => {
    const body = route.request().postDataJSON() as { text?: string; speed?: number };
    requests.push({ text: String(body?.text ?? ''), speed: body?.speed });
    if (mode === 'unavailable') {
      await route.fulfill({
        status: 503,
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

  return { requests, setMode: (next) => (mode = next) };
}

async function speechState(page: Page): Promise<{ plays: string[]; pauses: number }> {
  return page.evaluate(() => (window as any).__speechOut);
}

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

uiDescribe('Озвучка ответов (UI)', () => {
  test('переключатель «Озвучка»: localStorage, автоозвучка нового ответа после SSE, выключение глушит', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];
    const originalSpeed = await getTtsSpeed(token);

    try {
      await setTtsSpeed(token, 1);
      const sessionId = await createSession(token, `${MARK} auto`);
      created.push(sessionId);

      await page.addInitScript(speechInitScript);
      const speech = await stubSpeech(page);

      let sentText = '';
      await page.route(`**/api/sessions/${sessionId}/messages`, async (route) => {
        const body = route.request().postDataJSON() as { content?: string };
        sentText = String(body?.content ?? '');
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          headers: { 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' },
          body: sseFrames(sessionId, ANSWER_TEXT, 911),
        });
      });

      await page.route(`**/api/sessions/${sessionId}`, async (route) => {
        if (route.request().method() !== 'GET' || !sentText) {
          await route.continue();
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(sessionDetailStub(sessionId, sentText, ANSWER_TEXT, 911)),
        });
      });

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      const toggle = page.getByRole('button', { name: 'Озвучка' });
      await expect(toggle).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');

      // Включаем — состояние сохраняется в localStorage устройства.
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      expect(await page.evaluate(() => localStorage.getItem('tts-enabled'))).toBe('1');

      // Перезагрузка: переключатель помнит выбор.
      await page.reload();
      await waitForHydration(page);
      await expect(page.getByRole('button', { name: 'Озвучка' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );

      // Отправляем реплику → SSE → после окончания ответ озвучивается сам.
      const composer = page.getByLabel('Сообщение репетитору');
      await composer.fill('Hello, let us practice.');
      await page.getByRole('button', { name: 'Отправить' }).click();

      await expect(page.getByText(/Good job!/)).toBeVisible({ timeout: 10_000 });
      await expect.poll(() => speech.requests.length, { timeout: 10_000 }).toBe(1);
      expect(speech.requests[0].text).toBe(ANSWER_TEXT);
      expect(speech.requests[0].speed).toBe(1);

      await expect.poll(async () => (await speechState(page)).plays.length).toBe(1);

      // Выключаем переключатель — звук останавливается, в localStorage «0».
      const toggleAfter = page.getByRole('button', { name: 'Озвучка' });
      await toggleAfter.click();
      await expect(toggleAfter).toHaveAttribute('aria-pressed', 'false');
      expect(await page.evaluate(() => localStorage.getItem('tts-enabled'))).toBe('0');
      await expect.poll(async () => (await speechState(page)).pauses).toBeGreaterThanOrEqual(1);
    } finally {
      await cleanupSessions(token, created);
      await setTtsSpeed(token, originalSpeed);
    }
  });

  test('кнопка «Озвучить» у сообщения: синтез и play, повторный клик — стоп, новое сообщение обрывает', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const sessionId = await createSession(token, `${MARK} button`);
      created.push(sessionId);

      await page.addInitScript(speechInitScript);
      const speech = await stubSpeech(page);

      let sentCount = 0;
      let lastSent = '';
      await page.route(`**/api/sessions/${sessionId}/messages`, async (route) => {
        const body = route.request().postDataJSON() as { content?: string };
        sentCount += 1;
        lastSent = String(body?.content ?? '');
        const answer = sentCount === 1 ? ANSWER_TEXT : SECOND_ANSWER_TEXT;
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          headers: { 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' },
          body: sseFrames(sessionId, answer, 911 + sentCount * 10),
        });
      });

      await page.route(`**/api/sessions/${sessionId}`, async (route) => {
        if (route.request().method() !== 'GET' || sentCount === 0) {
          await route.continue();
          return;
        }
        const answer = sentCount === 1 ? ANSWER_TEXT : SECOND_ANSWER_TEXT;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            sessionDetailStub(sessionId, lastSent, answer, 911 + sentCount * 10),
          ),
        });
      });

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      const composer = page.getByLabel('Сообщение репетитору');
      await composer.fill('First message');
      await page.getByRole('button', { name: 'Отправить' }).click();
      await expect(page.getByText(/Good job!/)).toBeVisible({ timeout: 10_000 });

      // Кнопка у сообщения 36×36, доступное имя «Озвучить».
      const speak = page.getByRole('button', { name: 'Озвучить' }).first();
      await expect(speak).toBeVisible();
      const box = await speak.boundingBox();
      expect(box).toBeTruthy();
      expect(Math.round(box!.width), 'кнопка озвучки 36×36').toBe(36);
      expect(Math.round(box!.height), 'кнопка озвучки 36×36').toBe(36);

      await speak.click();
      await expect.poll(() => speech.requests.length).toBe(1);
      expect(speech.requests[0].text).toBe(ANSWER_TEXT);
      await expect.poll(async () => (await speechState(page)).plays.length).toBe(1);

      // Пока играет — кнопка «Остановить озвучку»; повторный клик — стоп.
      const stopSpeak = page.getByRole('button', { name: 'Остановить озвучку' }).first();
      await expect(stopSpeak).toBeVisible();
      await stopSpeak.click();
      await expect.poll(async () => (await speechState(page)).pauses).toBeGreaterThanOrEqual(1);
      await expect(page.getByRole('button', { name: 'Озвучить' }).first()).toBeVisible();

      // Новое сообщение обрывает звук (озвучка снова запущена, затем отправка).
      await speak.click();
      await expect.poll(async () => (await speechState(page)).plays.length).toBe(2);
      const pausesBeforeSend = (await speechState(page)).pauses;
      await composer.fill('Second message');
      await page.getByRole('button', { name: 'Отправить' }).click();
      await expect.poll(async () => (await speechState(page)).pauses).toBeGreaterThan(
        pausesBeforeSend,
      );
      await expect(page.getByText(/Now tell me about your day/)).toBeVisible({ timeout: 10_000 });
      // Автоозвучка выключена (переключатель не трогали) — новых синтезов нет.
      expect(speech.requests.length).toBe(2);
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('«Стоп» генерации обрывает озвучку', async ({ connectedPage }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const sessionId = await createSession(token, `${MARK} stop`);
      created.push(sessionId);

      await page.addInitScript(speechInitScript);
      const speech = await stubSpeech(page);

      let messageCalls = 0;
      let sentOnce = false;
      await page.route(`**/api/sessions/${sessionId}/messages`, async (route) => {
        messageCalls += 1;
        if (messageCalls === 1) {
          sentOnce = true;
          await route.fulfill({
            status: 200,
            contentType: 'text/event-stream; charset=utf-8',
            headers: { 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' },
            body: sseFrames(sessionId, ANSWER_TEXT, 911),
          });
          return;
        }
        // Второй стрим «висит», пока пользователь не нажмёт «Стоп».
        await new Promise<void>((resolve) => setTimeout(resolve, 1500));
        try {
          await route.fulfill({
            status: 200,
            contentType: 'text/event-stream; charset=utf-8',
            body: sseFrames(sessionId, ANSWER_TEXT, 931),
          });
        } catch {
          /* запрос отменён кнопкой «Стоп» */
        }
      });

      await page.route(`**/api/sessions/${sessionId}`, async (route) => {
        if (route.request().method() !== 'GET' || !sentOnce) {
          await route.continue();
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(sessionDetailStub(sessionId, 'First message', ANSWER_TEXT, 911)),
        });
      });

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      const composer = page.getByLabel('Сообщение репетитору');
      await composer.fill('First message');
      await page.getByRole('button', { name: 'Отправить' }).click();
      await expect(page.getByText(/Good job!/)).toBeVisible({ timeout: 10_000 });

      // Второй запрос — идёт генерация, на месте «Отправить» видна «Стоп».
      await composer.fill('Second message');
      await page.getByRole('button', { name: 'Отправить' }).click();
      const stopButton = page.getByRole('button', { name: 'Стоп' });
      await expect(stopButton).toBeVisible({ timeout: 10_000 });

      // Пока стрим идёт, озвучиваем первый ответ, затем жмём «Стоп».
      await page.getByRole('button', { name: 'Озвучить' }).first().click();
      await expect.poll(async () => (await speechState(page)).plays.length).toBe(1);
      await stopButton.click();
      await expect.poll(async () => (await speechState(page)).pauses).toBeGreaterThanOrEqual(1);
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('503: тихий тост «Озвучка недоступна», сообщение остаётся на месте', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const sessionId = await createSession(token, `${MARK} 503`);
      created.push(sessionId);

      await page.addInitScript(speechInitScript);
      const speech = await stubSpeech(page);
      speech.setMode('unavailable');

      let sentOnce = false;
      await page.route(`**/api/sessions/${sessionId}/messages`, async (route) => {
        sentOnce = true;
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          headers: { 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' },
          body: sseFrames(sessionId, ANSWER_TEXT, 911),
        });
      });
      await page.route(`**/api/sessions/${sessionId}`, async (route) => {
        if (route.request().method() !== 'GET' || !sentOnce) {
          await route.continue();
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(sessionDetailStub(sessionId, 'Hello', ANSWER_TEXT, 911)),
        });
      });

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      await page.getByLabel('Сообщение репетитору').fill('Hello');
      await page.getByRole('button', { name: 'Отправить' }).click();
      await expect(page.getByText(/Good job!/)).toBeVisible({ timeout: 10_000 });

      await page.getByRole('button', { name: 'Озвучить' }).first().click();
      await expect.poll(() => speech.requests.length).toBe(1);

      // Тихий тост с русским текстом; сообщение не теряется; звук не играл.
      await expect(page.getByText('Озвучка недоступна').first()).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.getByText(/Good job!/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Озвучить' }).first()).toBeVisible();
      expect((await speechState(page)).plays.length).toBe(0);
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('ползунок «Скорость речи» в /settings → PATCH и speed в запросе TTS; блок на /design', async ({
    connectedPage,
  }) => {
    test.setTimeout(180_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];
    const originalSpeed = await getTtsSpeed(token);

    try {
      await setTtsSpeed(token, 1);

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/settings`);
      await waitForHydration(page);

      const section = page.locator('section[aria-labelledby="settings-speech-title"]');
      await expect(section.getByRole('heading', { name: 'Голос' })).toBeVisible({
        timeout: 20_000,
      });
      await expect(section.getByText('1.00×')).toBeVisible();

      const slider = section.getByRole('slider', { name: 'Скорость речи' });
      await expect(slider).toBeVisible();
      await slider.focus();
      for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
      await expect(section.getByText('1.20×')).toBeVisible();

      let patchBody: any = null;
      page.on('request', (request) => {
        if (request.method() === 'PATCH' && request.url().includes('/api/settings')) {
          try {
            patchBody = request.postDataJSON();
          } catch {
            /* не JSON — не наши кнопки */
          }
        }
      });

      await section.getByRole('button', { name: 'Сохранить скорость' }).click();
      await expect.poll(async () => getTtsSpeed(token), { timeout: 20_000 }).toBe(1.2);
      expect(patchBody).toEqual({ speech: { ttsSpeed: 1.2 } });

      // Перезагрузка: значение пришло с сервера.
      await page.reload();
      await waitForHydration(page);
      await expect(page.locator('section[aria-labelledby="settings-speech-title"]').getByText('1.20×')).toBeVisible({
        timeout: 20_000,
      });

      // Занятие: кнопка «Озвучить» шлёт speed=1.2 из настроек.
      const sessionId = await createSession(token, `${MARK} speed`);
      created.push(sessionId);
      await page.addInitScript(speechInitScript);
      const speech = await stubSpeech(page);
      let sentText = '';
      await page.route(`**/api/sessions/${sessionId}/messages`, async (route) => {
        const body = route.request().postDataJSON() as { content?: string };
        sentText = String(body?.content ?? '');
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          headers: { 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' },
          body: sseFrames(sessionId, ANSWER_TEXT, 911),
        });
      });
      await page.route(`**/api/sessions/${sessionId}`, async (route) => {
        if (route.request().method() !== 'GET' || !sentText) {
          await route.continue();
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(sessionDetailStub(sessionId, sentText, ANSWER_TEXT, 911)),
        });
      });

      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);
      await page.getByLabel('Сообщение репетитору').fill('Hello');
      await page.getByRole('button', { name: 'Отправить' }).click();

      const speak = page.getByRole('button', { name: 'Озвучить' }).first();
      await expect(speak).toBeVisible({ timeout: 20_000 });
      await speak.click();
      await expect.poll(() => speech.requests.length).toBe(1);
      expect(speech.requests[0].text).toBe(ANSWER_TEXT);
      expect(speech.requests[0].speed).toBe(1.2);

      // Витрина /design: блок «Озвучка» с динамиком, кнопками и ползунком.
      await page.goto(`${BASE_URL}/design`);
      await waitForHydration(page);
      await expect(page.getByText('Озвучка').first()).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('slider', { name: 'Скорость речи (витрина)' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Озвучка' }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Озвучить' }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Загрузка озвучки' }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Остановить озвучку' }).first()).toBeVisible();
    } finally {
      await cleanupSessions(token, created);
      await setTtsSpeed(token, originalSpeed);
    }
  });
});
