import test from 'node:test';
import assert from 'node:assert/strict';
import { useSpeechRecorder } from '../app/composables/useSpeechRecorder.ts';

/**
 * Unit-тесты `useSpeechRecorder` (задача 12.1): фейковые getUserMedia и
 * MediaRecorder, без браузера. Минимальный раннер — встроенный `node:test`
 * (`npm run test:unit`), других unit-тестов в репозитории нет.
 */

function makeRecorder(payload = 'audio-bytes') {
  const instances = [];
  class FakeMediaRecorder {
    static isTypeSupported(mime) {
      return mime === 'audio/webm;codecs=opus' || mime === 'audio/webm';
    }
    constructor(stream, options = {}) {
      this.stream = stream;
      this.mimeType = options?.mimeType || 'audio/webm';
      this.state = 'inactive';
      this.ondataavailable = null;
      this.onstop = null;
      this.onerror = null;
      instances.push(this);
    }
    start() {
      this.state = 'recording';
    }
    stop() {
      if (this.state === 'inactive') return;
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob([payload], { type: this.mimeType }) });
      this.onstop?.();
    }
  }
  return { FakeMediaRecorder, instances };
}

function installEnv({ getUserMedia, recorderClass, protocol = 'http:', hostname = 'localhost' } = {}) {
  const stopped = [];
  const stream = {
    getTracks: () => [
      {
        kind: 'audio',
        stop: () => stopped.push(Date.now()),
      },
    ],
  };
  const calls = [];
  const media = getUserMedia ?? (async (constraints) => {
    calls.push(constraints);
    return stream;
  });
  globalThis.window = {
    location: { protocol, hostname },
    MediaRecorder: recorderClass === undefined ? undefined : recorderClass,
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: { getUserMedia: media },
    },
  });
  return { stream, stopped, calls, media };
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function waitFor(check, label = 'условие', timeoutMs = 1000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Не дождались: ${label}`);
}

test('старт → запись → стоп → текст в onText, трек освобождён, повторная запись работает', async () => {
  const { FakeMediaRecorder, instances } = makeRecorder();
  const env = installEnv({ recorderClass: FakeMediaRecorder });
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    return jsonResponse(200, { text: 'I would like to practice English.' });
  };
  const texts = [];
  const speech = useSpeechRecorder({ onText: (text) => texts.push(text), fetchImpl });

  await speech.start();
  assert.equal(speech.state.value, 'recording');
  assert.equal(speech.seconds.value, 0);
  assert.deepEqual(env.calls, [{ audio: true }]);
  assert.equal(requests.length, 0, 'до стопа транскрибации нет');

  speech.stop();
  await waitFor(() => texts.length === 1, 'onText после распознавания');
  assert.equal(speech.state.value, 'idle');
  assert.deepEqual(texts, ['I would like to practice English.']);
  assert.equal(env.stopped.length, 1, 'трек микрофона остановлен при стопе');

  const body = requests[0].init.body;
  assert.ok(body instanceof FormData, 'уходит multipart FormData');
  const file = body.get('file');
  assert.ok(file instanceof Blob, 'поле file — Blob');
  assert.equal(file.name, 'voice.webm');
  assert.equal(requests[0].url, '/api/speech/transcriptions');
  assert.equal(requests[0].init.method, 'POST');
  assert.equal(requests[0].init.credentials, 'include');
  assert.equal(requests[0].init.headers.Accept, 'application/json');
  assert.equal(requests[0].init.headers['Content-Type'], undefined, 'Content-Type ставит браузер');

  // Повторная запись после успеха — новый MediaRecorder и новый Blob.
  await speech.start();
  assert.equal(speech.state.value, 'recording');
  assert.equal(instances.length, 2);
  speech.stop();
  await waitFor(() => texts.length === 2, 'второе распознавание');
  assert.equal(requests.length, 2);
  assert.equal(speech.state.value, 'idle');
});

test('нет доступа к микрофону — русская ошибка, можно повторить стартом', async () => {
  const { FakeMediaRecorder } = makeRecorder();
  let allowed = false;
  const media = async (constraints) => {
    if (!allowed) {
      const error = new Error('Permission denied');
      error.name = 'NotAllowedError';
      throw error;
    }
    return { getTracks: () => [{ stop() {} }] };
  };
  installEnv({ recorderClass: FakeMediaRecorder, getUserMedia: media });
  const speech = useSpeechRecorder({ fetchImpl: async () => jsonResponse(200, { text: 'x' }) });

  await speech.start();
  assert.equal(speech.state.value, 'error');
  assert.match(speech.error.value, /Нет доступа к микрофону/);
  assert.equal(speech.canRetry.value, true);

  allowed = true;
  await speech.retry();
  assert.equal(speech.state.value, 'recording');
  speech.dispose();
});

test('пустой текст — «Ничего не расслышал», набранное не трогаем, «Повторить» шлёт то же аудио', async () => {
  const { FakeMediaRecorder } = makeRecorder();
  installEnv({ recorderClass: FakeMediaRecorder });
  const requests = [];
  let replies = [
    jsonResponse(200, { text: '   ' }),
    jsonResponse(200, { text: 'Hello again' }),
  ];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    return replies.shift() ?? jsonResponse(200, { text: 'Hello again' });
  };
  const texts = [];
  const speech = useSpeechRecorder({ onText: (text) => texts.push(text), fetchImpl });

  await speech.start();
  speech.stop();
  await waitFor(() => speech.state.value === 'error', 'пустой текст → error');
  assert.equal(speech.error.value, 'Ничего не расслышал');
  assert.deepEqual(texts, [], 'onText не вызывается при пустом тексте');
  assert.equal(requests.length, 1);

  await speech.retry();
  assert.equal(speech.state.value, 'idle');
  assert.deepEqual(texts, ['Hello again']);
  assert.equal(requests.length, 2, '«Повторить» отправляет сохранённый Blob');
  const first = requests[0].init.body.get('file');
  const second = requests[1].init.body.get('file');
  assert.equal(first.name, second.name);
  assert.equal(first.size, second.size);
});

test('503 → «Распознавание речи не настроено»; 429 → текст про минуту; сеть → понятная ошибка', async () => {
  const { FakeMediaRecorder } = makeRecorder();
  installEnv({ recorderClass: FakeMediaRecorder });
  const replies = [
    jsonResponse(503, { code: 'speech_not_configured', message: 'Распознавание речи не настроено' }),
    jsonResponse(429, { code: 'speech_rate_limited', message: 'Слишком много запросов, попробуйте через минуту' }),
    null,
  ];
  const fetchImpl = async () => {
    const next = replies.shift();
    if (next === null) throw new TypeError('Failed to fetch');
    return next;
  };
  const speech = useSpeechRecorder({ fetchImpl });

  for (const expected of [
    'Распознавание речи не настроено',
    'Слишком много запросов, попробуйте через минуту',
    'Не удалось связаться с сервером — проверьте соединение',
  ]) {
    await speech.start();
    speech.stop();
    await waitFor(() => speech.state.value === 'error', expected);
    assert.equal(speech.error.value, expected);
    assert.equal(speech.canRetry.value, true);
  }
  speech.dispose();
});

test('нужен HTTPS или localhost; браузер без MediaRecorder — кнопка недоступна', async () => {
  const { FakeMediaRecorder } = makeRecorder();
  installEnv({ recorderClass: FakeMediaRecorder, protocol: 'http:', hostname: 'example.com' });
  const speech = useSpeechRecorder();
  await speech.start();
  assert.equal(speech.state.value, 'error');
  assert.equal(speech.error.value, 'Нужен HTTPS или localhost');
  speech.dispose();

  installEnv({ recorderClass: undefined });
  const unsupported = useSpeechRecorder();
  assert.equal(unsupported.supported.value, false);
  await unsupported.start();
  assert.equal(unsupported.state.value, 'error');
  assert.match(unsupported.error.value, /не поддерживает запись/);
});

test('уход со страницы (dispose) освобождает трек и не запускает транскрибацию', async () => {
  const { FakeMediaRecorder } = makeRecorder();
  const env = installEnv({ recorderClass: FakeMediaRecorder });
  let fetched = 0;
  const speech = useSpeechRecorder({
    fetchImpl: async () => {
      fetched += 1;
      return jsonResponse(200, { text: 'no' });
    },
  });

  await speech.start();
  assert.equal(speech.state.value, 'recording');
  speech.dispose();
  assert.equal(speech.state.value, 'idle');
  assert.equal(env.stopped.length, 1);
  assert.equal(fetched, 0);
});
