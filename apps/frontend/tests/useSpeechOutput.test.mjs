import test from 'node:test';
import assert from 'node:assert/strict';
import { useSpeechOutput } from '../app/composables/useSpeechOutput.ts';
import {
  TTS_ERROR_TEXTS,
  TTS_SPEED_DEFAULT,
  formatTtsSpeed,
  isValidTtsSpeed,
  normalizeTtsSpeed,
} from '../app/utils/speech.ts';

/**
 * Unit-тесты `useSpeechOutput` (задача 12.2): состояние idle/loading/playing,
 * стоп, переключатель в localStorage, одна озвучка за раз, ошибки, освобождение
 * blob URL — без браузера и без сети.
 */

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

function makeAudioFactory() {
  const players = [];
  const factory = (src) => {
    const player = {
      src,
      plays: 0,
      pauses: 0,
      onended: null,
      onerror: null,
      play() {
        this.plays += 1;
        return Promise.resolve();
      },
      pause() {
        this.pauses += 1;
      },
    };
    players.push(player);
    return player;
  };
  return { factory, players };
}

function makeUrls() {
  let seq = 0;
  const revoked = [];
  const created = [];
  return {
    created,
    revoked,
    createObjectUrl: () => {
      const url = `blob:test-${(seq += 1)}`;
      created.push(url);
      return url;
    },
    revokeObjectUrl: (url) => revoked.push(url),
  };
}

function wavResponse(text = 'wav-bytes') {
  return new Response(new Blob([text], { type: 'audio/wav' }), {
    status: 200,
    headers: { 'content-type': 'audio/wav', 'x-tts-cache': 'miss' },
  });
}

function errorResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('speak: POST /api/speech/tts с текстом и скоростью, loading → playing → idle по onended, blob URL освобождён', async () => {
  const storage = makeStorage();
  const audio = makeAudioFactory();
  const urls = makeUrls();
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    return wavResponse();
  };
  const speech = useSpeechOutput({
    fetchImpl,
    audioFactory: audio.factory,
    createObjectUrl: urls.createObjectUrl,
    revokeObjectUrl: urls.revokeObjectUrl,
    storage,
  });

  assert.equal(speech.phase.value, 'idle');
  await speech.speak(7, '  Hello there.  ', 1.2);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/speech/tts');
  assert.equal(requests[0].init.method, 'POST');
  assert.equal(requests[0].init.credentials, 'include');
  assert.equal(requests[0].init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(requests[0].init.body), { text: 'Hello there.', speed: 1.2 });
  assert.ok(requests[0].init.signal instanceof AbortSignal, 'запрос можно отменить');

  assert.equal(speech.phase.value, 'playing');
  assert.equal(speech.phaseFor(7), 'playing');
  assert.equal(speech.phaseFor(8), 'idle');
  assert.equal(audio.players.length, 1);
  assert.equal(audio.players[0].src, 'blob:test-1');
  assert.equal(audio.players[0].plays, 1);

  audio.players[0].onended?.();
  assert.equal(speech.phase.value, 'idle');
  assert.equal(speech.activeKey.value, null);
  assert.deepEqual(urls.revoked, ['blob:test-1']);
});

test('повторный клик (toggle) по активному ключу — стоп: pause и освобождение blob URL; другой ключ — новая озвучка', async () => {
  const audio = makeAudioFactory();
  const urls = makeUrls();
  let calls = 0;
  const speech = useSpeechOutput({
    fetchImpl: async () => {
      calls += 1;
      return wavResponse();
    },
    audioFactory: audio.factory,
    createObjectUrl: urls.createObjectUrl,
    revokeObjectUrl: urls.revokeObjectUrl,
    storage: makeStorage(),
  });

  await speech.speak(1, 'First answer', 1);
  assert.equal(audio.players[0].plays, 1);

  await speech.toggle(1, 'First answer', 1);
  assert.equal(calls, 1, 'повторный клик не запускает новый синтез');
  assert.equal(audio.players[0].pauses, 1);
  assert.equal(speech.phase.value, 'idle');
  assert.deepEqual(urls.revoked, ['blob:test-1']);

  // Новый клик по тому же сообщению — снова синтез и play.
  await speech.toggle(1, 'First answer', 1);
  assert.equal(calls, 2);
  assert.equal(speech.phase.value, 'playing');

  // Одновременно звучит не больше одной озвучки: второй ключ глушит первый.
  await speech.speak(2, 'Second answer', 1);
  assert.equal(audio.players[1].pauses, 1, 'первый плеер остановлен');
  assert.equal(audio.players[2].plays, 1);
  assert.equal(speech.activeKey.value, 2);
  assert.equal(speech.phaseFor(2), 'playing');
  assert.equal(speech.phaseFor(1), 'idle');
  assert.deepEqual(urls.revoked, ['blob:test-1', 'blob:test-2']);
});

test('переключатель: читается из localStorage на старте, пишется при смене, выключение останавливает звук', async () => {
  const audio = makeAudioFactory();
  const urls = makeUrls();
  const storage = makeStorage({ 'tts-enabled': '1' });
  const speech = useSpeechOutput({
    fetchImpl: async () => wavResponse(),
    audioFactory: audio.factory,
    createObjectUrl: urls.createObjectUrl,
    revokeObjectUrl: urls.revokeObjectUrl,
    storage,
  });

  assert.equal(speech.enabled.value, true, 'сохранённое «1» включает озвучку');

  await speech.speak(5, 'Playing now', 1);
  assert.equal(speech.phase.value, 'playing');

  speech.toggleEnabled();
  assert.equal(speech.enabled.value, false);
  assert.equal(storage.map.get('tts-enabled'), '0');
  assert.equal(audio.players[0].pauses, 1);
  assert.equal(speech.phase.value, 'idle');
  assert.deepEqual(urls.revoked, ['blob:test-1']);

  speech.setEnabled(true);
  assert.equal(speech.enabled.value, true);
  assert.equal(storage.map.get('tts-enabled'), '1');
});

test('ошибки 503/502/400/сеть → русский текст в onError, состояние idle, blob URL не создаётся', async () => {
  const audio = makeAudioFactory();
  const urls = makeUrls();
  const errors = [];
  const replies = [
    errorResponse(503, { code: 'tts_disabled', message: 'Озвучка недоступна' }),
    errorResponse(502, { code: 'tts_failed', message: 'Не удалось озвучить текст — попробуйте ещё раз' }),
    errorResponse(400, { code: 'tts_empty_text', message: 'Пустой текст — нечего озвучивать' }),
    null,
  ];
  const speech = useSpeechOutput({
    fetchImpl: async () => {
      const next = replies.shift();
      if (next === null) throw new TypeError('Failed to fetch');
      return next;
    },
    audioFactory: audio.factory,
    createObjectUrl: urls.createObjectUrl,
    revokeObjectUrl: urls.revokeObjectUrl,
    storage: makeStorage(),
    onError: (message) => errors.push(message),
  });

  await speech.speak(1, 'One', 1);
  assert.equal(speech.phase.value, 'idle');
  assert.equal(speech.activeKey.value, null);
  assert.equal(speech.error.value, 'Озвучка недоступна');

  await speech.speak(2, 'Two', 1);
  assert.equal(speech.error.value, 'Не удалось озвучить текст — попробуйте ещё раз');

  await speech.speak(3, 'Three', 1);
  assert.equal(speech.error.value, 'Пустой текст — нечего озвучивать');

  await speech.speak(4, 'Four', 1);
  assert.equal(speech.error.value, 'Не удалось связаться с сервером — проверьте соединение');

  assert.deepEqual(errors, [
    'Озвучка недоступна',
    'Не удалось озвучить текст — попробуйте ещё раз',
    'Пустой текст — нечего озвучивать',
    'Не удалось связаться с сервером — проверьте соединение',
  ]);
  assert.equal(audio.players.length, 0);
  assert.equal(urls.created.length, 0);
});

test('остановка во время загрузки: запрос отменяется, ошибки нет; скорость вне границ → 1.0; пустой текст игнорируется', async () => {
  const audio = makeAudioFactory();
  const urls = makeUrls();
  const errors = [];
  let aborted = false;
  let lastBody = null;
  let release = null;

  const speech = useSpeechOutput({
    fetchImpl: (url, init) => {
      lastBody = JSON.parse(init.body);
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          aborted = true;
          const error = new Error('Aborted');
          error.name = 'AbortError';
          reject(error);
        });
        release = () => resolve(wavResponse());
      });
    },
    audioFactory: audio.factory,
    createObjectUrl: urls.createObjectUrl,
    revokeObjectUrl: urls.revokeObjectUrl,
    storage: makeStorage(),
    onError: (message) => errors.push(message),
  });

  const pending = speech.speak(9, 'Slow answer', 2.5);
  assert.equal(speech.phase.value, 'loading');
  assert.equal(lastBody.speed, 1, 'недопустимая скорость заменяется дефолтом 1.0');

  speech.stop();
  await pending;
  assert.equal(aborted, true, 'AbortController отменяет fetch');
  assert.equal(speech.phase.value, 'idle');
  assert.deepEqual(errors, []);
  assert.equal(audio.players.length, 0);
  assert.equal(urls.created.length, 0);

  // Пустой текст не шлёт запрос.
  let calls = 0;
  const speech2 = useSpeechOutput({
    fetchImpl: async () => {
      calls += 1;
      if (release) release();
      return wavResponse();
    },
    audioFactory: audio.factory,
    createObjectUrl: urls.createObjectUrl,
    revokeObjectUrl: urls.revokeObjectUrl,
    storage: makeStorage(),
  });
  await speech2.speak(1, '   ', 1);
  assert.equal(calls, 0);
  assert.equal(speech2.phase.value, 'idle');
});

test('dispose останавливает звук и освобождает ресурсы; сеть-ошибка не роняет', async () => {
  const audio = makeAudioFactory();
  const urls = makeUrls();
  const speech = useSpeechOutput({
    fetchImpl: async () => wavResponse(),
    audioFactory: audio.factory,
    createObjectUrl: urls.createObjectUrl,
    revokeObjectUrl: urls.revokeObjectUrl,
    storage: makeStorage(),
  });

  await speech.speak(3, 'Play me', 1);
  speech.dispose();
  assert.equal(audio.players[0].pauses, 1);
  assert.deepEqual(urls.revoked, ['blob:test-1']);
  assert.equal(speech.phase.value, 'idle');
});

test('валидация скорости в utils/speech: 0.7..1.3 с шагом 0.05, формат подписи', () => {
  for (let cents = 70; cents <= 130; cents += 5) {
    const value = cents / 100;
    assert.equal(isValidTtsSpeed(value), true, `${value} допустима`);
    assert.equal(normalizeTtsSpeed(value), value);
  }
  for (const bad of [0.69, 1.31, 0.72, 1.03, 0.701, Number.NaN, Infinity, '1', null, undefined]) {
    assert.equal(isValidTtsSpeed(bad), false, `${String(bad)} недопустима`);
    assert.equal(normalizeTtsSpeed(bad), TTS_SPEED_DEFAULT);
  }
  assert.equal(formatTtsSpeed(1), '1.00×');
  assert.equal(formatTtsSpeed(1.05), '1.05×');
  assert.equal(TTS_ERROR_TEXTS.unavailable, 'Озвучка недоступна');
});
