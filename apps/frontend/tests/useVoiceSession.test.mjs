import test from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';
import { useVoiceSession } from '../app/composables/useVoiceSession.ts';
import {
  SPEECH_ERROR_TEXTS,
  TTS_ERROR_TEXTS,
  VOICE_TEXTS,
} from '../app/utils/speech.ts';

/**
 * Unit-тесты `useVoiceSession` (задача 12.3, D24): полный цикл на фейковых
 * recorder/output/fetch, barge-in, пустой текст, ошибки каждого шага,
 * probe-сегменты со стоп-словом и деградация после 429 — без браузера и сети.
 */

async function waitFor(check, label = 'условие', timeoutMs = 1500) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      if (check()) return;
    } catch {
      /* условие ещё не готово */
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Не дождались: ${label}`);
}

function sseResponse(frames) {
  const body = frames
    .map(({ event, data }) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('');
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
  });
}

function okSse(reply, sessionId = 1) {
  return sseResponse([
    { event: 'start', data: { sessionId, userMessageId: 10, title: 'Занятие', retry: false } },
    { event: 'delta', data: { text: reply.slice(0, 5) } },
    { event: 'delta', data: { text: reply.slice(5) } },
    { event: 'done', data: { messageId: 11, tokensIn: 1, tokensOut: 1, interrupted: false } },
  ]);
}

function makeRecorderFactory(options = {}) {
  const instances = [];
  let index = 0;
  const factory = (handlers) => {
    const behavior = options.behaviors?.[index] ?? {};
    index += 1;
    const rec = {
      handlers,
      state: ref('idle'),
      error: ref(null),
      stream: ref(behavior.stream === undefined ? { getTracks: () => [] } : behavior.stream),
      startCalls: 0,
      stopCalls: 0,
      disposeCalls: 0,
      async start() {
        rec.startCalls += 1;
        rec.error.value = null;
        if (behavior.startError) {
          rec.error.value = behavior.startError;
          rec.state.value = 'error';
          return;
        }
        rec.state.value = 'recording';
      },
      stop() {
        rec.stopCalls += 1;
        if (rec.state.value === 'recording') rec.state.value = 'transcribing';
      },
      dispose() {
        rec.disposeCalls += 1;
        rec.state.value = 'idle';
      },
      emitText(text) {
        rec.state.value = 'idle';
        rec.error.value = null;
        handlers.onText(text);
      },
      fail(message) {
        rec.error.value = message;
        rec.state.value = 'error';
      },
    };
    instances.push(rec);
    return rec;
  };
  return { factory, instances };
}

function makeOutput() {
  const phase = ref('idle');
  const error = ref(null);
  const audioElement = ref(null);
  const calls = [];
  let failMessage = null;
  const out = {
    phase,
    error,
    audioElement,
    calls,
    disposeCalls: 0,
    failNext(message) {
      failMessage = message;
    },
    async speak(key, text, speed) {
      calls.push({ key, text, speed });
      error.value = null;
      if (failMessage) {
        const message = failMessage;
        failMessage = null;
        error.value = message;
        phase.value = 'idle';
        return;
      }
      phase.value = 'playing';
    },
    stop() {
      if (phase.value !== 'idle') phase.value = 'idle';
    },
    end() {
      phase.value = 'idle';
    },
    dispose() {
      out.disposeCalls += 1;
      phase.value = 'idle';
    },
  };
  return out;
}

function makeProbeFactory() {
  const instances = [];
  const factory = () => {
    const rec = {
      state: 'inactive',
      mimeType: 'audio/webm',
      ondataavailable: null,
      onstop: null,
      onerror: null,
      startCalls: 0,
      stopCalls: 0,
      start() {
        rec.startCalls += 1;
        rec.state = 'recording';
      },
      stop() {
        rec.stopCalls += 1;
        if (rec.state === 'inactive') return;
        rec.state = 'inactive';
        rec.ondataavailable?.({ data: new Blob(['probe'], { type: 'audio/webm' }) });
        rec.onstop?.();
      },
    };
    instances.push(rec);
    return rec;
  };
  return { factory, instances };
}

test('полный цикл: тап → запись → тап → SSE → озвучка → снова «слушаю»', async () => {
  const { factory, instances } = makeRecorderFactory();
  const output = makeOutput();
  const messages = [];
  let transcriptions = 0;
  const fetchImpl = async (url, init) => {
    if (String(url).includes('/api/speech/transcriptions')) {
      transcriptions += 1;
      return new Response(JSON.stringify({ text: '' }), { status: 200 });
    }
    if (String(url).includes('/api/sessions/42/messages')) {
      messages.push(JSON.parse(init.body));
      assert.equal(init.method, 'POST');
      assert.equal(init.headers.Accept, 'text/event-stream');
      return okSse('Good job!', 42);
    }
    throw new Error(`неожиданный запрос ${url}`);
  };

  const session = useVoiceSession({
    sessionId: 42,
    fetchImpl,
    recorderFactory: factory,
    output,
    stopWords: [],
    ttsSpeed: 1.1,
  });

  try {
    assert.equal(session.state.value, 'idle');
    assert.equal(session.statusText.value, VOICE_TEXTS.idle);

    await session.tap();
    await waitFor(() => session.state.value === 'listening' && instances.length === 1);
    await waitFor(() => instances[0].state.value === 'recording');
    assert.equal(session.statusText.value, VOICE_TEXTS.listening);
    assert.equal(transcriptions, 0);

    await session.tap();
    assert.equal(instances[0].stopCalls, 1);
    assert.equal(session.state.value, 'transcribing');
    assert.equal(session.statusText.value, VOICE_TEXTS.thinking);

    instances[0].emitText('  I like apples.  ');
    await waitFor(() => messages.length === 1);
    assert.deepEqual(messages[0], { content: 'I like apples.' });

    await waitFor(() => output.calls.length === 1);
    assert.equal(output.calls[0].text, 'Good job!');
    assert.equal(output.calls[0].speed, 1.1);
    await waitFor(() => session.state.value === 'speaking');
    assert.equal(session.statusText.value, VOICE_TEXTS.speaking);
    assert.equal(output.phase.value, 'playing');

    output.end();
    await waitFor(() => session.state.value === 'listening' && instances.length === 2);
    assert.equal(session.statusText.value, VOICE_TEXTS.listening);
    await waitFor(() => instances[1].startCalls === 1);
    assert.equal(instances[0].disposeCalls, 1);
    assert.equal(session.error.value, null);
  } finally {
    session.dispose();
  }
});

test('barge-in во время озвучки: стоп аудио и сразу новая запись', async () => {
  const { factory, instances } = makeRecorderFactory();
  const output = makeOutput();
  const fetchImpl = async (url) => {
    if (String(url).includes('/messages')) return okSse('Long answer', 7);
    throw new Error(`неожиданный запрос ${url}`);
  };
  const session = useVoiceSession({
    sessionId: 7,
    fetchImpl,
    recorderFactory: factory,
    output,
    stopWords: [],
  });

  try {
    await session.tap();
    await waitFor(() => instances.length === 1 && instances[0].state.value === 'recording');
    await session.tap();
    instances[0].emitText('Hello');
    await waitFor(() => session.state.value === 'speaking' && output.calls.length === 1);

    await session.tap();
    await waitFor(() => session.state.value === 'listening' && instances.length === 2);
    assert.equal(output.phase.value, 'idle', 'аудио остановлено');
    await waitFor(() => instances[1].startCalls === 1);
    assert.equal(instances.length, 2, 'старый поток озвучки не запустил лишнюю запись');
  } finally {
    session.dispose();
  }
});

test('barge-in во время «думаю»: SSE обрывается и начинается новая запись', async () => {
  const { factory, instances } = makeRecorderFactory();
  const output = makeOutput();
  let aborted = false;
  let started = false;
  const fetchImpl = async (url, init) => {
    if (!String(url).includes('/messages')) throw new Error(`неожиданный запрос ${url}`);
    started = true;
    return new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        aborted = true;
        const error = new Error('Aborted');
        error.name = 'AbortError';
        reject(error);
      });
    });
  };
  const session = useVoiceSession({
    sessionId: 8,
    fetchImpl,
    recorderFactory: factory,
    output,
    stopWords: [],
  });

  try {
    await session.tap();
    await waitFor(() => instances.length === 1 && instances[0].state.value === 'recording');
    await session.tap();
    instances[0].emitText('Tell me a story');
    await waitFor(() => session.state.value === 'thinking' && started);

    await session.tap();
    await waitFor(() => aborted && session.state.value === 'listening' && instances.length === 2);
    await waitFor(() => instances[1].startCalls === 1);
    assert.equal(output.calls.length, 0);
    assert.equal(session.error.value, null);
  } finally {
    session.dispose();
  }
});

test('пустой текст: возврат в «слушаю» с подсказкой, без отправки и без ошибки', async () => {
  const { factory, instances } = makeRecorderFactory();
  const output = makeOutput();
  let chatCalls = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('/messages')) chatCalls += 1;
    throw new Error('чат не должен вызываться');
  };
  const session = useVoiceSession({
    sessionId: 9,
    fetchImpl,
    recorderFactory: factory,
    output,
    stopWords: [],
  });

  try {
    await session.tap();
    await waitFor(() => instances.length === 1 && instances[0].state.value === 'recording');
    await session.tap();
    instances[0].fail(SPEECH_ERROR_TEXTS.empty);

    await waitFor(() => session.hint.value === VOICE_TEXTS.emptyHint);
    await waitFor(() => session.state.value === 'listening' && instances.length === 2);
    assert.equal(session.error.value, null);
    assert.equal(session.statusText.value, VOICE_TEXTS.listening);
    await waitFor(() => instances[1].state.value === 'recording');
    assert.equal(chatCalls, 0);
    assert.equal(output.calls.length, 0);
  } finally {
    session.dispose();
  }
});

test('финальный текст из одних стоп-слов: та же подсказка и новая запись', async () => {
  const { factory, instances } = makeRecorderFactory();
  const output = makeOutput();
  let chatCalls = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('/messages')) chatCalls += 1;
    throw new Error('чат не должен вызываться');
  };
  const session = useVoiceSession({
    sessionId: 10,
    fetchImpl,
    recorderFactory: factory,
    output,
    stopWords: ['stop'],
  });

  try {
    await session.tap();
    await waitFor(() => instances.length === 1 && instances[0].state.value === 'recording');
    await session.tap();
    instances[0].emitText('Stop.');
    await waitFor(() => session.hint.value === VOICE_TEXTS.emptyHint);
    await waitFor(() => session.state.value === 'listening' && instances.length === 2);
    assert.equal(chatCalls, 0);
    assert.equal(session.error.value, null);
  } finally {
    session.dispose();
  }
});

test('ошибка микрофона: состояние error с русским текстом и «Повторить»', async () => {
  const { factory, instances } = makeRecorderFactory({
    behaviors: [
      { startError: SPEECH_ERROR_TEXTS.noMic },
      {},
    ],
  });
  const output = makeOutput();
  const session = useVoiceSession({
    sessionId: 11,
    fetchImpl: async () => {
      throw new Error('сеть не нужна');
    },
    recorderFactory: factory,
    output,
    stopWords: [],
  });

  try {
    await session.tap();
    await waitFor(() => session.state.value === 'error');
    assert.equal(session.error.value, SPEECH_ERROR_TEXTS.noMic);
    assert.equal(session.statusText.value, VOICE_TEXTS.error);

    await session.retry();
    await waitFor(() => session.state.value === 'listening' && instances.length === 2);
    await waitFor(() => instances[1].state.value === 'recording');
    assert.equal(session.error.value, null);
  } finally {
    session.dispose();
  }
});

test('ошибка STT (503) и 429 финальной транскрибации: error, «Повторить» начинает запись заново', async () => {
  const { factory, instances } = makeRecorderFactory({
    behaviors: [{}, {}, {}],
  });
  const output = makeOutput();
  const session = useVoiceSession({
    sessionId: 12,
    fetchImpl: async () => {
      throw new Error('сеть не нужна');
    },
    recorderFactory: factory,
    output,
    stopWords: [],
  });

  try {
    await session.tap();
    await waitFor(() => instances.length === 1 && instances[0].state.value === 'recording');
    await session.tap();
    instances[0].fail(SPEECH_ERROR_TEXTS.notConfigured);
    await waitFor(() => session.state.value === 'error');
    assert.equal(session.error.value, 'Распознавание речи не настроено');

    await session.retry();
    await waitFor(() => session.state.value === 'listening' && instances.length === 2);
    await waitFor(() => instances[1].state.value === 'recording');
    await session.tap();
    instances[1].fail(SPEECH_ERROR_TEXTS.rateLimited);
    await waitFor(() => session.state.value === 'error');
    assert.equal(session.error.value, 'Слишком много запросов, попробуйте через минуту');

    await session.retry();
    await waitFor(() => session.state.value === 'listening' && instances.length === 3);
  } finally {
    session.dispose();
  }
});

test('ошибки SSE: событие error и обрыв сети дают русский статус и «Повторить»', async () => {
  const { factory, instances } = makeRecorderFactory({ behaviors: [{}, {}, {}] });
  const output = makeOutput();
  let mode = 'event';
  const fetchImpl = async (url) => {
    if (!String(url).includes('/messages')) throw new Error(`неожиданный запрос ${url}`);
    if (mode === 'event') {
      return sseResponse([
        { event: 'start', data: { sessionId: 13, userMessageId: 1, title: 'З', retry: false } },
        {
          event: 'error',
          data: { code: 'llm_unavailable', message: 'Репетитор не ответил', details: 'x' },
        },
      ]);
    }
    if (mode === 'http') {
      return new Response(JSON.stringify({ message: 'Занятие не найдено' }), { status: 404 });
    }
    throw new TypeError('fetch failed');
  };
  const session = useVoiceSession({
    sessionId: 13,
    fetchImpl,
    recorderFactory: factory,
    output,
    stopWords: [],
  });

  try {
    await session.tap();
    await waitFor(() => instances.length === 1 && instances[0].state.value === 'recording');
    await session.tap();
    instances[0].emitText('Hello');
    await waitFor(() => session.state.value === 'error');
    assert.equal(session.error.value, 'Репетитор не ответил');
    assert.equal(output.calls.length, 0);

    mode = 'http';
    await session.retry();
    await waitFor(() => session.state.value === 'listening' && instances.length === 2);
    await waitFor(() => instances[1].state.value === 'recording');
    await session.tap();
    instances[1].emitText('Hello again');
    await waitFor(() => session.state.value === 'error');
    assert.equal(session.error.value, 'Занятие не найдено');

    mode = 'network';
    await session.retry();
    await waitFor(() => session.state.value === 'listening' && instances.length === 3);
    await waitFor(() => instances[2].state.value === 'recording');
    await session.tap();
    instances[2].emitText('Hi');
    await waitFor(() => session.state.value === 'error');
    assert.equal(session.error.value, SPEECH_ERROR_TEXTS.network);
  } finally {
    session.dispose();
  }
});

test('ошибка TTS 502: error + «Повторить»; 503: диалог без озвучки и статус «Озвучка недоступна»', async () => {
  const { factory, instances } = makeRecorderFactory({ behaviors: [{}, {}, {}, {}] });
  const output = makeOutput();
  const fetchImpl = async (url) => {
    if (!String(url).includes('/messages')) throw new Error(`неожиданный запрос ${url}`);
    return okSse('Reply', 14);
  };
  const session = useVoiceSession({
    sessionId: 14,
    fetchImpl,
    recorderFactory: factory,
    output,
    stopWords: [],
  });

  try {
    // 502 от синтеза — ошибка шага и «Повторить».
    output.failNext(TTS_ERROR_TEXTS.failed);
    await session.tap();
    await waitFor(() => instances.length === 1 && instances[0].state.value === 'recording');
    await session.tap();
    instances[0].emitText('First');
    await waitFor(() => session.state.value === 'error');
    assert.equal(session.error.value, TTS_ERROR_TEXTS.failed);

    // 503 — не ошибка: озвучка отключается, цикл продолжается.
    await session.retry();
    await waitFor(() => session.state.value === 'listening' && instances.length === 2);
    await waitFor(() => instances[1].state.value === 'recording');
    output.failNext(TTS_ERROR_TEXTS.unavailable);
    await session.tap();
    instances[1].emitText('Second');
    await waitFor(() => session.ttsUnavailable.value === true);
    await waitFor(() => session.state.value === 'listening' && instances.length === 3);
    assert.equal(session.hint.value, VOICE_TEXTS.ttsUnavailable);
    assert.equal(session.statusText.value, VOICE_TEXTS.listening);
    assert.equal(session.error.value, null);

    // Следующая реплика: диалог идёт, синтез уже не вызывается.
    await waitFor(() => instances[2].state.value === 'recording');
    const speaksBefore = output.calls.length;
    await session.tap();
    instances[2].emitText('Third');
    await waitFor(() => session.state.value === 'listening' && instances.length === 4);
    assert.equal(output.calls.length, speaksBefore, 'повторный TTS не запрашивается');

    // Выход из режима сбрасывает «Озвучка недоступна»: повторный вход пробует TTS снова.
    session.dispose();
    assert.equal(session.ttsUnavailable.value, false);
    assert.equal(session.degraded.value, false);
  } finally {
    session.dispose();
  }
});

test('probe-сегменты: ~8 с по умолчанию, следующий сегмент стартует сразу, стоп-слово вырезается из финала', async () => {
  const { factory, instances } = makeRecorderFactory();
  const probes = makeProbeFactory();
  const output = makeOutput();
  let transcriptionCalls = 0;
  const probeTexts = ['hello there', 'Okay, stop.'];
  const messages = [];
  const fetchImpl = async (url, init) => {
    if (String(url).includes('/api/speech/transcriptions')) {
      transcriptionCalls += 1;
      const text = probeTexts[transcriptionCalls - 1] ?? 'hello again';
      return new Response(JSON.stringify({ text }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (String(url).includes('/api/sessions/15/messages')) {
      messages.push(JSON.parse(init.body));
      return okSse('Nice!', 15);
    }
    throw new Error(`неожиданный запрос ${url}`);
  };

  const session = useVoiceSession({
    sessionId: 15,
    fetchImpl,
    recorderFactory: factory,
    probeRecorderFactory: probes.factory,
    probeSegmentMs: 15,
    output,
    stopWords: ['stop'],
  });

  try {
    await session.tap();
    await waitFor(() => instances.length === 1 && instances[0].state.value === 'recording');
    await waitFor(() => probes.instances.length >= 1);

    // Первый сегмент закончился → второй стартовал сразу, запрос ушёл.
    await waitFor(() => transcriptionCalls >= 1 && probes.instances.length >= 2);
    assert.equal(probes.instances[0].stopCalls, 1);

    // Второй сегмент содержит стоп-слово → основная запись остановлена.
    await waitFor(() => instances[0].stopCalls === 1, 'стоп-слово остановило основную запись');
    await waitFor(() => transcriptionCalls >= 2);
    assert.equal(session.state.value, 'transcribing');

    // Финальная транскрибация всей записи: стоп-фраза вырезается перед отправкой.
    instances[0].emitText('Stop. I like apples.');
    await waitFor(() => messages.length === 1);
    assert.equal(messages[0].content, 'I like apples.');
    assert.ok(!messages[0].content.toLowerCase().includes('stop'));

    const probesAfterStop = probes.instances.length;
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(probes.instances.length, probesAfterStop, 'новые probe-сегменты не создаются');
  } finally {
    session.dispose();
  }
});

test('429 на probe: тост «Лимит распознавания…», деградация до ручного тапа, запись продолжается', async () => {
  const { factory, instances } = makeRecorderFactory();
  const probes = makeProbeFactory();
  const output = makeOutput();
  const notices = [];
  let transcriptionCalls = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('/api/speech/transcriptions')) {
      transcriptionCalls += 1;
      return new Response(JSON.stringify({ code: 'speech_rate_limited' }), { status: 429 });
    }
    throw new Error(`неожиданный запрос ${url}`);
  };

  const session = useVoiceSession({
    sessionId: 16,
    fetchImpl,
    recorderFactory: factory,
    probeRecorderFactory: probes.factory,
    probeSegmentMs: 15,
    output,
    stopWords: ['stop'],
    onNotice: (message) => notices.push(message),
  });

  try {
    await session.tap();
    await waitFor(() => instances.length === 1 && instances[0].state.value === 'recording');
    await waitFor(() => session.degraded.value === true);
    assert.deepEqual(notices, [VOICE_TEXTS.rateLimitHint]);
    assert.equal(session.notice.value, VOICE_TEXTS.rateLimitHint);
    assert.equal(session.state.value, 'listening');
    assert.equal(instances[0].stopCalls, 0, 'основная запись не остановлена');

    const probesAfter = probes.instances.length;
    await new Promise((resolve) => setTimeout(resolve, 45));
    assert.equal(probes.instances.length, probesAfter, 'probe больше не запускаются');
    assert.equal(transcriptionCalls, 1);

    // Ручной тап по-прежнему завершает запись и отправляет реплику.
    await session.tap();
    assert.equal(instances[0].stopCalls, 1);
  } finally {
    session.dispose();
  }
});

test('внешний sendMessage с обычным Error: русская причина показывается, а не общий «нет связи»', async () => {
  const { factory, instances } = makeRecorderFactory({ behaviors: [{}] });
  const output = makeOutput();
  const session = useVoiceSession({
    sessionId: 17,
    fetchImpl: async () => {
      throw new Error('неожиданный сетевой вызов');
    },
    recorderFactory: factory,
    output,
    stopWords: [],
    sendMessage: async () => {
      throw new Error('Репетитор не ответил');
    },
  });

  try {
    await session.tap();
    await waitFor(() => instances.length === 1 && instances[0].state.value === 'recording');
    await session.tap();
    instances[0].emitText('Hello there');
    await waitFor(() => session.state.value === 'error');
    assert.equal(session.error.value, 'Репетитор не ответил');
  } finally {
    session.dispose();
  }
});
