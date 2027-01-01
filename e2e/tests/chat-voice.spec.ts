import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';

// Голосовой ввод в чате: UI (`tasks/todo/12.1_speech_input.md`, D24).
//
// Браузерные кейсы без живого микрофона и без живого Groq:
//   * `navigator.mediaDevices.getUserMedia` и `window.MediaRecorder` подменяются
//     через `page.addInitScript` (фейковая запись отдаёт Blob по стопу);
//   * `POST /api/speech/transcriptions` подменяется `page.route` — проверяем UI,
//     а не провайдера;
//   * отправка реплики — тоже стаб SSE (`start`/`delta`/`done`), а `GET` занятия
//     после стрима отдаёт сохранённый ответ, чтобы экран показал реплику
//     репетитора без живой модели.
//
// Что проверяем: клик по микрофону → «Слушаю» + таймер → стоп → текст в поле →
// правка → отправка → ответ репетитора; permission denied; пустой текст →
// «Ничего не расслышал» + «Повторить» не теряет набранное и шлёт то же аудио;
// 503 → «Распознавание речи не настроено»; браузер без MediaRecorder — кнопка
// недоступна с подсказкой.
//
// Данные: свои занятия с уникальным `MARK` удаляются в `finally`.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';

const RUN_ID = `${Date.now().toString(36)}-${process.pid.toString(36)}`;
const MARK = `e2e-voice-${RUN_ID}`;

interface VoiceInitConfig {
  mode: 'ok' | 'denied' | 'unsupported';
}

/**
 * Стаб медиа-API. Выполняется до скриптов страницы, поэтому Nuxt и композер
 * видят уже подменённые `MediaRecorder` и `getUserMedia`.
 */
function voiceInitScript(config: VoiceInitConfig): void {
  const state: any = { getUserMedia: [], tracksStopped: 0, recorders: [], started: 0, stopped: 0 };
  (window as any).__voice = state;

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

  if (config.mode === 'unsupported') {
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
        data: new Blob(['zzq-ui-voice-audio'], { type: this.mimeType }),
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
      if (config.mode === 'denied') {
        const error = new Error('Permission denied');
        error.name = 'NotAllowedError';
        throw error;
      }
      return makeStream();
    },
  };
  Object.defineProperty(navigator, 'mediaDevices', { value: mediaDevices, configurable: true });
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
  const res = await axios.post('/sessions', { title }, { ...API, headers: { Authorization: `Bearer ${token}` } });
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

/** Занятие для `GET /api/sessions/:id` после отправки — с ответом репетитора. */
function sessionDetailStub(sessionId: number, userText: string) {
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
        id: 910,
        role: 'user',
        content: userText,
        interrupted: false,
        tokensIn: null,
        tokensOut: null,
        createdAt: now,
      },
      {
        id: 911,
        role: 'assistant',
        content: 'Good job! Let us keep talking.',
        interrupted: false,
        tokensIn: 10,
        tokensOut: 5,
        createdAt: now,
      },
    ],
  };
}

const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

uiDescribe('Голосовой ввод в чате (UI)', () => {
  test('микрофон: запись с таймером → стоп → текст в поле → правка → отправка → ответ репетитора', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const sessionId = await createSession(token, `${MARK} voice`);
      created.push(sessionId);

      await page.addInitScript(voiceInitScript, { mode: 'ok' });

      let speechCalls = 0;
      await page.route('**/api/speech/transcriptions', async (route) => {
        speechCalls += 1;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ text: 'I want to practice English.' }),
        });
      });

      let sentText = '';
      await page.route(`**/api/sessions/${sessionId}/messages`, async (route) => {
        const body = route.request().postDataJSON() as { content?: string };
        sentText = String(body?.content ?? '');
        const frames = [
          `event: start\ndata: ${JSON.stringify({
            sessionId,
            userMessageId: 910,
            title: `${MARK} занятие`,
            retry: false,
          })}\n\n`,
          `event: delta\ndata: ${JSON.stringify({ text: 'Good job! ' })}\n\n`,
          `event: delta\ndata: ${JSON.stringify({ text: 'Let us keep talking.' })}\n\n`,
          `event: done\ndata: ${JSON.stringify({
            messageId: 911,
            tokensIn: 10,
            tokensOut: 5,
            interrupted: false,
          })}\n\n`,
        ];
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          headers: { 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' },
          body: frames.join(''),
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
          body: JSON.stringify(sessionDetailStub(sessionId, sentText)),
        });
      });

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      const composer = page.getByLabel('Сообщение репетитору');
      await expect(composer).toBeVisible();
      await expect(composer).toHaveValue('');

      const mic = page.getByRole('button', { name: 'Голосовой ввод' });
      await expect(mic).toBeVisible();
      await expect(mic).toBeEnabled();
      const box = await mic.boundingBox();
      expect(box, 'кнопка микрофона должна иметь размер').toBeTruthy();
      expect(Math.round(box!.width), 'ширина кнопки 36×36').toBe(36);
      expect(Math.round(box!.height), 'высота кнопки 36×36').toBe(36);

      // Клик → запись идёт, видимая метка «Слушаю» + таймер (не только цвет).
      await mic.click();
      await expect(page.getByRole('status').filter({ hasText: /Слушаю/ })).toBeVisible();
      await expect(page.getByRole('status').filter({ hasText: /Слушаю 0:00/ })).toBeVisible();
      await page.waitForTimeout(1100);
      await expect(page.getByRole('status').filter({ hasText: /Слушаю 0:0[1-9]/ })).toBeVisible();
      expect(speechCalls, 'до стопа транскрибации нет').toBe(0);

      // Клик ещё раз — стоп → «Распознаю…» → текст в поле и фокус в поле.
      await mic.click();
      await expect(composer).toHaveValue('I want to practice English.', { timeout: 10_000 });
      await expect(composer).toBeFocused();
      await expect.poll(() => speechCalls).toBe(1);

      // Правка и обычная отправка кнопкой (без автоотправки).
      await composer.fill('I want to practice English today.');
      const send = page.getByRole('button', { name: 'Отправить' });
      await expect(send).toBeEnabled();
      await send.click();

      await expect.poll(() => sentText).toBe('I want to practice English today.');
      await expect(page.getByText(/Good job!/)).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(/Let us keep talking\./)).toBeVisible({ timeout: 10_000 });

      // Трек микрофона освобождён после стопа.
      const tracksStopped = await page.evaluate(() => (window as any).__voice.tracksStopped);
      expect(tracksStopped).toBeGreaterThanOrEqual(1);
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('нет доступа к микрофону: русский текст ошибки и «Повторить»', async ({ connectedPage }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const sessionId = await createSession(token, `${MARK} denied`);
      created.push(sessionId);

      await page.addInitScript(voiceInitScript, { mode: 'denied' });
      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      const mic = page.getByRole('button', { name: 'Голосовой ввод' });
      await mic.click();

      const alert = page.getByRole('alert').filter({ hasText: /Нет доступа к микрофону/ });
      await expect(alert).toBeVisible({ timeout: 10_000 });
      await expect(alert.getByRole('button', { name: 'Повторить' })).toBeVisible();
      await expect(page.getByLabel('Сообщение репетитору')).toHaveValue('');

      await alert.getByRole('button', { name: 'Повторить' }).click();
      await expect
        .poll(async () => page.evaluate(() => (window as any).__voice.getUserMedia.length))
        .toBeGreaterThanOrEqual(2);
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('пустой текст: «Ничего не расслышал», набранное цело, «Повторить» дописывает результат', async ({
    connectedPage,
  }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const sessionId = await createSession(token, `${MARK} empty`);
      created.push(sessionId);

      await page.addInitScript(voiceInitScript, { mode: 'ok' });
      let calls = 0;
      await page.route('**/api/speech/transcriptions', async (route) => {
        calls += 1;
        const text = calls === 1 ? '' : 'Hello from voice';
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ text }),
        });
      });

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      const composer = page.getByLabel('Сообщение репетитору');
      await composer.fill('Typed text');
      const mic = page.getByRole('button', { name: 'Голосовой ввод' });
      await mic.click();
      await expect(page.getByRole('status').filter({ hasText: /Слушаю/ })).toBeVisible();
      await mic.click();

      const alert = page.getByRole('alert').filter({ hasText: 'Ничего не расслышал' });
      await expect(alert).toBeVisible({ timeout: 10_000 });
      await expect(composer).toHaveValue('Typed text');
      await expect.poll(() => calls).toBe(1);

      // «Повторить» отправляет сохранённый Blob, микрофон заново не запрашиваем.
      await alert.getByRole('button', { name: 'Повторить' }).click();
      await expect(composer).toHaveValue('Typed text Hello from voice', { timeout: 10_000 });
      await expect.poll(() => calls).toBe(2);
      const gUM = await page.evaluate(() => (window as any).__voice.getUserMedia.length);
      expect(gUM).toBe(1);
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('503: «Распознавание речи не настроено» и «Повторить»', async ({ connectedPage }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const sessionId = await createSession(token, `${MARK} 503`);
      created.push(sessionId);

      await page.addInitScript(voiceInitScript, { mode: 'ok' });
      await page.route('**/api/speech/transcriptions', async (route) => {
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 'speech_not_configured',
            message: 'Распознавание речи не настроено',
          }),
        });
      });

      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      const composer = page.getByLabel('Сообщение репетитору');
      await composer.fill('Keep me');
      const mic = page.getByRole('button', { name: 'Голосовой ввод' });
      await mic.click();
      await expect(page.getByRole('status').filter({ hasText: /Слушаю/ })).toBeVisible();
      await mic.click();

      const alert = page.getByRole('alert').filter({ hasText: 'Распознавание речи не настроено' });
      await expect(alert).toBeVisible({ timeout: 10_000 });
      await expect(alert.getByRole('button', { name: 'Повторить' })).toBeVisible();
      await expect(composer).toHaveValue('Keep me');
    } finally {
      await cleanupSessions(token, created);
    }
  });

  test('браузер без MediaRecorder: кнопка недоступна и есть подсказка', async ({ connectedPage }) => {
    test.setTimeout(120_000);
    const page = connectedPage;
    const token = await getAdminToken();
    const created: number[] = [];

    try {
      const sessionId = await createSession(token, `${MARK} unsupported`);
      created.push(sessionId);

      await page.addInitScript(voiceInitScript, { mode: 'unsupported' });
      await loginInBrowser(page);
      await page.goto(`${BASE_URL}/chat/${sessionId}`);
      await waitForHydration(page);

      const mic = page.getByRole('button', { name: 'Голосовой ввод' });
      await expect(mic).toBeVisible();
      await expect(mic).toBeDisabled();
      await expect(page.getByText(/Браузер не поддерживает запись с микрофона/)).toBeVisible();
      await expect(mic).toHaveAttribute('title', /не поддерживает запись/);
    } finally {
      await cleanupSessions(token, created);
    }
  });
});
