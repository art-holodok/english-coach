import {
  computed,
  getCurrentInstance,
  onBeforeUnmount,
  ref,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue';
import { useSpeechRecorder } from './useSpeechRecorder.ts';
import {
  useSpeechOutput,
  type SpeechOutputAudio,
  type SpeechOutputOptions,
} from './useSpeechOutput.ts';
import { createSseBuffer, type ChatSseFrame } from '../utils/chat.ts';
import {
  SPEECH_ERROR_TEXTS,
  STOP_WORDS_DEFAULT,
  TTS_ERROR_TEXTS,
  TTS_SPEED_DEFAULT,
  VOICE_TEXTS,
  hasStopPhrase,
  normalizeStopWords,
  normalizeTtsSpeed,
  pickSpeechMime,
  removeStopPhrases,
  speechFileExtension,
  type SpeechOutputPhase,
  type SpeechPhase,
  type VoiceState,
} from '../utils/speech.ts';

/**
 * Голосовой режим в чате (задача 12.3, D24): hands-free цикл
 * `idle → listening → transcribing → thinking → speaking → listening` + `error`.
 *
 * Опора — готовые 12.1/12.2: запись/финальная транскрибация идёт через
 * `useSpeechRecorder`, озвучка — через `useSpeechOutput`, отправка реплики —
 * тем же `POST /api/sessions/:id/messages` (SSE собирается целиком, текст в UI
 * не показывается). Поверх — три вещи, которых нет в обычном чате:
 *
 *   1. **Стоп-слова.** Пока идёт основная запись, параллельно (на том же
 *      потоке микрофона, отдельным `MediaRecorder`) пишутся короткие probe-
 *      сегменты (~8 с); каждый готовый сегмент уходит в
 *      `POST /api/speech/transcriptions`. Если в тексте сегмента встречается
 *      стоп-фраза, основная запись останавливается, а фразы вырезаются из
 *      финального текста (`removeStopPhrases`). Финальный текст — одна
 *      транскрибация всей записи, поэтому качество не зависит от нарезки.
 *      При 429 от Groq probe-запись отключается (деградация до ручного тапа),
 *      показывается русский тост «Лимит распознавания, продолжу без стоп-слов».
 *   2. **Barge-in.** Тап во время `transcribing`/`thinking`/`speaking` рвёт
 *      текущий шаг (запрос/SSE/аудио) и сразу начинает новую запись.
 *   3. **Ошибки без зависания.** Нет микрофона, 429/502/503 STT, ошибка/обрыв
 *      SSE, ошибка TTS → `error` с русским текстом и «Повторить». 503 TTS не
 *      обрывает диалог: озвучка отключается до конца сессии, статус
 *      «Озвучка недоступна», цикл продолжается. Пустой текст → возврат в
 *      «слушаю» с подсказкой «Не расслышал, попробуйте ещё раз».
 *
 * Композабл не зависит от Nuxt-контекста: recorder/output/fetch можно
 * подменить в unit-тестах (`apps/frontend/tests/useVoiceSession.test.mjs`).
 * Амплитуда для круга (`level`) считается через `AnalyserNode` на потоке
 * микрофона и на проигрываемом аудио; без Web Audio/потока остаётся 0.
 */

export interface VoiceRecorderHandlers {
  /** Распознанный финальный текст реплики (одна транскрибация записи). */
  onText: (text: string) => void;
}

/** Минимальный контракт `useSpeechRecorder`, нужный сессии (удобно подменять). */
export interface VoiceRecorderLike {
  state: Ref<SpeechPhase>;
  error: Ref<string | null>;
  stream?: Ref<MediaStream | null>;
  start(): Promise<void>;
  stop(): void;
  dispose(): void;
}

/** Минимальный контракт `useSpeechOutput`, нужный сессии. */
export interface VoiceOutputLike {
  phase: Ref<SpeechOutputPhase>;
  error: Ref<string | null>;
  audioElement?: Ref<SpeechOutputAudio | null>;
  speak(key: string | number, text: string, speed?: number): Promise<void>;
  stop(): void;
  dispose?(): void;
}

/** Отдельный MediaRecorder одного probe-сегмента (в браузере — `MediaRecorder`). */
export interface VoiceProbeRecorder {
  state?: string;
  mimeType?: string;
  start(): void;
  stop(): void;
  ondataavailable?: ((event: { data: Blob }) => void) | null;
  onstop?: (() => void) | null;
  onerror?: (() => void) | null;
}

export interface VoiceSessionOptions {
  /** Занятие, в которое сохраняются реплики. */
  sessionId: number;
  /** Подмена `fetch` для unit-тестов (STT probe и SSE чата). */
  fetchImpl?: typeof fetch;
  /** Фабрика recorder на один цикл записи (по умолчанию — `useSpeechRecorder`). */
  recorderFactory?: (handlers: VoiceRecorderHandlers) => VoiceRecorderLike;
  /** Готовая озвучка (по умолчанию — `useSpeechOutput`). */
  output?: VoiceOutputLike;
  /** Опции `useSpeechOutput` (audioFactory, blob URL, хранилище). */
  outputOptions?: Omit<SpeechOutputOptions, 'fetchImpl' | 'onError'>;
  /** Фабрика probe-рекордера (по умолчанию — `MediaRecorder` браузера). */
  probeRecorderFactory?: (stream: unknown) => VoiceProbeRecorder | null;
  /** Длина probe-сегмента, мс (по умолчанию 8000 — ~7.5 запросов/мин). */
  probeSegmentMs?: number;
  /** Стоп-слова (по умолчанию дефолтный список; `[]` — выключить). */
  stopWords?: MaybeRefOrGetter<string[]>;
  /** Скорость озвучки (`settings.speech.ttsSpeed`). */
  ttsSpeed?: MaybeRefOrGetter<number>;
  /**
   * Отправка реплики механизмом страницы (вид «С чатом» на `/chat/:id`):
   * возвращает текст нового ответа репетитора. Без неё сессия шлёт SSE сама.
   */
  sendMessage?: (content: string) => Promise<string>;
  /** Прервать внешнюю отправку (barge-in, выход из режима). */
  abortMessage?: () => void;
  /** Всплывающее уведомление (429 probe → тост на экране). */
  onNotice?: (message: string) => void;
}

/** Ошибка с уже готовым русским текстом (сеть/SSE/STT). */
class VoiceSessionError extends Error {}

function abortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

function defaultProbeRecorderFactory(stream: unknown): VoiceProbeRecorder | null {
  const Ctor = (globalThis as any).MediaRecorder;
  if (typeof Ctor !== 'function' || !stream) return null;
  try {
    const mime = pickSpeechMime(
      typeof Ctor.isTypeSupported === 'function'
        ? Ctor.isTypeSupported.bind(Ctor)
        : undefined,
    );
    return (mime ? new Ctor(stream, { mimeType: mime }) : new Ctor(stream)) as VoiceProbeRecorder;
  } catch {
    return null;
  }
}

export function useVoiceSession(options: VoiceSessionOptions) {
  const fetchImpl: typeof fetch =
    options.fetchImpl ?? ((input, init) => fetch(input, init));

  const recorderFactory =
    options.recorderFactory ??
    ((handlers: VoiceRecorderHandlers) =>
      useSpeechRecorder({ onText: handlers.onText, fetchImpl }) as VoiceRecorderLike);

  const output: VoiceOutputLike =
    options.output ??
    (useSpeechOutput({
      ...(options.outputOptions ?? {}),
      fetchImpl,
    }) as unknown as VoiceOutputLike);

  const probeSegmentMs =
    Number(options.probeSegmentMs) > 0 ? Number(options.probeSegmentMs) : 8000;
  const probeFactory = options.probeRecorderFactory ?? defaultProbeRecorderFactory;

  /** Состояние цикла. `transcribing` — ждём финальную транскрибацию, `thinking` — SSE. */
  const state = ref<VoiceState>('idle');
  /** Русский текст ошибки для состояния `error`. */
  const error = ref<string | null>(null);
  /** Подсказка под статусом: пустой текст, недоступная озвучка. */
  const hint = ref<string | null>(null);
  /** Последнее уведомление (429 probe); экран показывает его тостом. */
  const notice = ref<string | null>(null);
  /** Уровень звука 0..1 для анимации круга. */
  const level = ref(0);
  /** Probe-стоп-слова отключены после 429 — только ручной тап. */
  const degraded = ref(false);
  /** Синтез вернул 503 — до конца сессии идём без озвучки. */
  const ttsUnavailable = ref(false);

  const statusText = computed<string>(() => {
    switch (state.value) {
      case 'listening':
        return VOICE_TEXTS.listening;
      case 'transcribing':
      case 'thinking':
        return VOICE_TEXTS.thinking;
      case 'speaking':
        return VOICE_TEXTS.speaking;
      case 'error':
        return VOICE_TEXTS.error;
      case 'idle':
      default:
        return VOICE_TEXTS.idle;
    }
  });

  let turn = 0;
  let recorder: VoiceRecorderLike | null = null;
  let recorderStopWatch: (() => void) | null = null;
  let thinkController: AbortController | null = null;

  /* ───────────────────────── probe-стоп-слова ───────────────────────── */

  let probeActive = false;
  let probeTimer: ReturnType<typeof setTimeout> | null = null;
  let probeRecorder: VoiceProbeRecorder | null = null;

  /* ───────────────────────── амплитуда (AnalyserNode) ───────────────────────── */

  let audioCtx: AudioContext | null = null;
  let levelRaf: number | null = null;
  let levelAnalyser: AnalyserNode | null = null;
  let levelSource: { disconnect?: () => void } | null = null;

  function currentStopWords(): string[] {
    const raw = options.stopWords === undefined ? STOP_WORDS_DEFAULT : toValue(options.stopWords);
    return normalizeStopWords(raw);
  }

  function currentTtsSpeed(): number {
    const raw = options.ttsSpeed === undefined ? TTS_SPEED_DEFAULT : toValue(options.ttsSpeed);
    return normalizeTtsSpeed(raw, TTS_SPEED_DEFAULT);
  }

  function ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (typeof Ctor !== 'function') return null;
    try {
      if (!audioCtx) audioCtx = new Ctor() as AudioContext;
      if (audioCtx.state === 'suspended') {
        try {
          void (audioCtx as any).resume?.();
        } catch {
          /* автозапуск запрещён — не критично для амплитуды */
        }
      }
      return audioCtx;
    } catch {
      return null;
    }
  }

  function stopLevelLoop(): void {
    if (levelRaf !== null && typeof cancelAnimationFrame === 'function') {
      try {
        cancelAnimationFrame(levelRaf);
      } catch {
        /* кадр уже отменён */
      }
    }
    levelRaf = null;
    try {
      levelSource?.disconnect?.();
    } catch {
      /* источник уже отключён */
    }
    levelSource = null;
    levelAnalyser = null;
    level.value = 0;
  }

  function runLevelLoop(analyser: AnalyserNode): void {
    if (typeof requestAnimationFrame !== 'function') return;
    let data: Uint8Array;
    try {
      data = new Uint8Array(analyser.fftSize || 256);
    } catch {
      return;
    }
    const tick = () => {
      if (levelAnalyser !== analyser) return;
      try {
        analyser.getByteTimeDomainData(data as unknown as Uint8Array<ArrayBuffer>);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          const sample = data[i] ?? 128;
          const value = (sample - 128) / 128;
          sum += value * value;
        }
        const rms = Math.sqrt(sum / data.length);
        const target = Math.min(1, Math.max(0, rms * 3));
        level.value = Math.round((level.value * 0.55 + target * 0.45) * 100) / 100;
      } catch {
        stopLevelLoop();
        return;
      }
      levelRaf = requestAnimationFrame(tick);
    };
    levelRaf = requestAnimationFrame(tick);
  }

  function startMicAnalyser(stream: MediaStream | null): void {
    if (!stream) return;
    const ctx = ensureAudioContext();
    if (!ctx) return;
    stopLevelLoop();
    try {
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.7;
      source.connect(analyser);
      levelSource = source;
      levelAnalyser = analyser;
      runLevelLoop(analyser);
    } catch {
      stopLevelLoop();
    }
  }

  function startOutputAnalyser(element: SpeechOutputAudio | null | undefined): void {
    if (!element) return;
    if (typeof HTMLMediaElement !== 'undefined' && !(element instanceof HTMLMediaElement)) {
      return;
    }
    const ctx = ensureAudioContext();
    if (!ctx) return;
    stopLevelLoop();
    try {
      const source = ctx.createMediaElementSource(element as unknown as HTMLMediaElement);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.7;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      levelSource = source;
      levelAnalyser = analyser;
      runLevelLoop(analyser);
    } catch {
      stopLevelLoop();
    }
  }

  /* ───────────────────────── probe-цикл ───────────────────────── */

  function stopProbeCycle(): void {
    probeActive = false;
    if (probeTimer) {
      clearTimeout(probeTimer);
      probeTimer = null;
    }
    const current = probeRecorder;
    probeRecorder = null;
    if (current) {
      current.ondataavailable = null;
      current.onstop = null;
      current.onerror = null;
      try {
        if (current.state !== 'inactive') current.stop();
      } catch {
        /* рекордер уже остановлен */
      }
    }
  }

  function stopCurrentProbeSegment(): void {
    if (probeTimer) {
      clearTimeout(probeTimer);
      probeTimer = null;
    }
    const current = probeRecorder;
    probeRecorder = null;
    if (!current) return;
    try {
      if (current.state !== 'inactive') current.stop();
    } catch {
      /* рекордер уже остановлен */
    }
  }

  function startNextProbeSegment(my: number, stream: unknown): void {
    if (!probeActive || my !== turn) return;
    let current: VoiceProbeRecorder | null = null;
    try {
      current = probeFactory(stream);
    } catch {
      current = null;
    }
    if (!current) {
      probeActive = false;
      return;
    }
    probeRecorder = current;
    const chunks: Blob[] = [];
    const type = current.mimeType || 'audio/webm';

    current.ondataavailable = (event) => {
      if (event?.data && event.data.size > 0) chunks.push(event.data);
    };
    current.onstop = () => {
      if (probeRecorder === current) probeRecorder = null;
      if (!probeActive || my !== turn) return;
      const blob = new Blob(chunks, { type });
      chunks.length = 0;
      // Стоп сегмента → сразу старт следующего, распознавание — параллельно.
      startNextProbeSegment(my, stream);
      void handleProbeBlob(my, blob);
    };
    current.onerror = () => {
      if (probeRecorder === current) probeRecorder = null;
      stopProbeCycle();
    };

    try {
      current.start();
    } catch {
      probeActive = false;
      return;
    }

    if (probeTimer) clearTimeout(probeTimer);
    probeTimer = setTimeout(() => {
      probeTimer = null;
      if (!probeActive || my !== turn) return;
      stopCurrentProbeSegment();
    }, probeSegmentMs);
  }

  function startProbeCycle(my: number, stream: unknown): void {
    if (degraded.value) return;
    if (currentStopWords().length === 0) return;
    if (!stream && !options.probeRecorderFactory) return;
    probeActive = true;
    startNextProbeSegment(my, stream);
  }

  async function handleProbeBlob(my: number, blob: Blob): Promise<void> {
    if (my !== turn) return;
    const form = new FormData();
    form.append('file', blob, `probe.${speechFileExtension(blob.type)}`);
    try {
      const response = await fetchImpl('/api/speech/transcriptions', {
        method: 'POST',
        body: form,
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (my !== turn) return;

      if (response.status === 429) {
        degraded.value = true;
        stopProbeCycle();
        notice.value = VOICE_TEXTS.rateLimitHint;
        options.onNotice?.(VOICE_TEXTS.rateLimitHint);
        return;
      }
      if (!response.ok) return;

      const payload = await response.json().catch(() => null);
      if (my !== turn) return;
      const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
      if (text && hasStopPhrase(text, currentStopWords())) {
        stopProbeCycle();
        stopListening();
      }
    } catch {
      /* шум probe-запроса не должен ломать основную запись */
    }
  }

  /* ───────────────────────── recorder ───────────────────────── */

  function disposeRecorder(): void {
    if (recorderStopWatch) {
      recorderStopWatch();
      recorderStopWatch = null;
    }
    const current = recorder;
    recorder = null;
    if (current) {
      try {
        current.dispose();
      } catch {
        /* рекордер уже освобождён */
      }
    }
  }

  function abortThinking(): void {
    const controller = thinkController;
    thinkController = null;
    if (controller) {
      try {
        controller.abort();
      } catch {
        /* запрос уже завершён */
      }
    }
    try {
      options.abortMessage?.();
    } catch {
      /* внешняя отправка уже завершена */
    }
  }

  function handleRecorderError(my: number, message: string): void {
    if (my !== turn) return;
    stopProbeCycle();
    stopLevelLoop();
    if (message === SPEECH_ERROR_TEXTS.empty) {
      disposeRecorder();
      hint.value = VOICE_TEXTS.emptyHint;
      error.value = null;
      state.value = 'listening';
      void startListening({ keepHint: true });
      return;
    }
    fail(message);
  }

  function createTurnRecorder(my: number): VoiceRecorderLike {
    const created = recorderFactory({
      onText: (text) => {
        void onRecorderText(my, text);
      },
    });
    recorder = created;
    let errorHandled = false;
    let probeStarted = false;

    recorderStopWatch = watch([created.state, created.error], ([recState, recError]) => {
      if (my !== turn || recorder !== created) return;

      if (recState === 'recording') {
        if (!probeStarted) {
          probeStarted = true;
          const stream = created.stream?.value ?? null;
          startMicAnalyser(stream);
          startProbeCycle(my, stream);
        }
        return;
      }

      if (recState === 'transcribing') {
        if (state.value === 'listening') state.value = 'transcribing';
        stopProbeCycle();
        stopLevelLoop();
        return;
      }

      if (recState === 'error' && !errorHandled) {
        errorHandled = true;
        handleRecorderError(my, recError ?? SPEECH_ERROR_TEXTS.failed);
      }
    });

    return created;
  }

  function stopListening(): void {
    if (state.value !== 'listening') return;
    const current = recorder;
    if (!current) return;

    if (current.state.value === 'requesting') {
      turn += 1;
      stopProbeCycle();
      stopLevelLoop();
      disposeRecorder();
      state.value = 'idle';
      return;
    }
    if (current.state.value !== 'recording') return;

    stopProbeCycle();
    stopLevelLoop();
    state.value = 'transcribing';
    current.stop();
  }

  /* ───────────────────────── чат (SSE) и озвучка ───────────────────────── */

  async function sendChat(my: number, content: string): Promise<string> {
    const controller = new AbortController();
    thinkController = controller;
    try {
      const response = await fetchImpl(`/api/sessions/${options.sessionId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        credentials: 'include',
        body: JSON.stringify({ content }),
        signal: controller.signal,
      });

      if (my !== turn) throw abortError();
      if (!response.ok || !response.body) {
        const payload = await response.json().catch(() => null);
        throw new VoiceSessionError(
          payload?.message || 'Сообщение не отправилось — проверьте соединение',
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const sse = createSseBuffer();
      let reply = '';
      let done = false;
      let streamError: string | null = null;

      const handleFrames = (frames: ChatSseFrame[]): void => {
        for (const frame of frames) {
          if (frame.event === 'delta') {
            reply += String((frame.data as { text?: unknown }).text ?? '');
          } else if (frame.event === 'error') {
            const message = (frame.data as { message?: unknown }).message;
            streamError =
              typeof message === 'string' && message.trim()
                ? message.trim()
                : 'Репетитор не ответил';
          } else if (frame.event === 'done') {
            done = true;
          }
        }
      };

      while (true) {
        const { done: readDone, value } = await reader.read();
        if (readDone) break;
        if (my !== turn) throw abortError();
        handleFrames(sse.push(decoder.decode(value, { stream: true })));
      }
      handleFrames(sse.flush());

      if (my !== turn) throw abortError();
      if (streamError) throw new VoiceSessionError(streamError);
      if (!done) {
        throw new VoiceSessionError(
          'Связь прервалась во время ответа. Проверьте, что ответ сохранился.',
        );
      }
      const text = reply.trim();
      if (!text) throw new VoiceSessionError('Репетитор не ответил');
      return text;
    } catch (err: any) {
      if (my !== turn) throw err;
      if (err instanceof VoiceSessionError) throw err;
      if (err?.name === 'AbortError') throw err;
      throw new VoiceSessionError(SPEECH_ERROR_TEXTS.network);
    } finally {
      if (thinkController === controller) thinkController = null;
    }
  }

  function waitForOutputEnd(my: number): Promise<void> {
    return new Promise((resolve) => {
      let stopWatch: (() => void) | null = null;
      const finish = (): void => {
        if (stopWatch) {
          stopWatch();
          stopWatch = null;
        }
        resolve();
      };
      stopWatch = watch(output.phase, (phase) => {
        if (my !== turn) {
          finish();
          return;
        }
        if (phase === 'idle') finish();
      });
      if (output.phase.value === 'idle') finish();
    });
  }

  function handleOutputError(my: number, message: string): void {
    if (my !== turn) return;
    stopLevelLoop();
    if (message === TTS_ERROR_TEXTS.unavailable) {
      ttsUnavailable.value = true;
      hint.value = VOICE_TEXTS.ttsUnavailable;
      void startListening({ keepHint: true });
      return;
    }
    fail(message);
  }

  function finishSpeaking(my: number): void {
    if (my !== turn) return;
    stopLevelLoop();
    void startListening();
  }

  async function speakReply(my: number, reply: string): Promise<void> {
    if (my !== turn) return;
    if (ttsUnavailable.value) {
      hint.value = VOICE_TEXTS.ttsUnavailable;
      await startListening({ keepHint: true });
      return;
    }

    state.value = 'speaking';
    hint.value = null;
    error.value = null;
    if (output.error) output.error.value = null;

    try {
      await output.speak('voice', reply, currentTtsSpeed());
    } catch {
      /* ошибку отдаёт output.error / фаза */
    }
    if (my !== turn || state.value !== 'speaking') return;

    if (output.error?.value) {
      handleOutputError(my, output.error.value);
      return;
    }
    if (output.phase.value === 'idle') {
      finishSpeaking(my);
      return;
    }
    if (output.phase.value === 'playing' && output.audioElement?.value) {
      startOutputAnalyser(output.audioElement.value);
    }

    await waitForOutputEnd(my);
    if (my !== turn || state.value !== 'speaking') return;
    if (output.error?.value) {
      handleOutputError(my, output.error.value);
      return;
    }
    finishSpeaking(my);
  }

  async function onRecorderText(my: number, rawText: string): Promise<void> {
    if (my !== turn) return;
    stopProbeCycle();
    stopLevelLoop();
    disposeRecorder();

    const cleaned = removeStopPhrases(rawText, currentStopWords());
    if (!cleaned) {
      hint.value = VOICE_TEXTS.emptyHint;
      error.value = null;
      state.value = 'listening';
      await startListening({ keepHint: true });
      return;
    }

    hint.value = null;
    error.value = null;
    state.value = 'thinking';

    let reply: string;
    try {
      reply = options.sendMessage ? await options.sendMessage(cleaned) : await sendChat(my, cleaned);
      if (my !== turn) return;
    } catch (err: any) {
      if (my !== turn) return;
      // Внешний `sendMessage` (режим «С чатом») отклоняет с обычным `Error` с
      // русской причиной из ленты — её и показываем, а не общий «нет связи».
      const own = typeof err?.message === 'string' ? err.message.trim() : '';
      const message =
        err instanceof VoiceSessionError
          ? err.message
          : own || SPEECH_ERROR_TEXTS.network;
      fail(message);
      return;
    }
    if (my !== turn) return;
    await speakReply(my, reply);
  }

  /* ───────────────────────── управление циклом ───────────────────────── */

  function fail(message: string): void {
    turn += 1;
    stopProbeCycle();
    stopLevelLoop();
    abortThinking();
    try {
      output.stop();
    } catch {
      /* плеер уже остановлен */
    }
    disposeRecorder();
    error.value = message;
    hint.value = null;
    state.value = 'error';
  }

  async function startListening(opts: { keepHint?: boolean } = {}): Promise<void> {
    turn += 1;
    const my = turn;
    stopProbeCycle();
    stopLevelLoop();
    abortThinking();
    try {
      output.stop();
    } catch {
      /* плеер уже остановлен */
    }
    if (output.error) output.error.value = null;
    disposeRecorder();

    error.value = null;
    if (!opts.keepHint) {
      hint.value = ttsUnavailable.value ? VOICE_TEXTS.ttsUnavailable : null;
    }
    state.value = 'listening';

    const created = createTurnRecorder(my);
    try {
      await created.start();
    } catch {
      /* ошибки старта useSpeechRecorder кладёт в state/error — их ловит watcher */
    }
    if (my !== turn) {
      try {
        created.dispose();
      } catch {
        /* уже освобождён */
      }
    }
  }

  /** Тап по кругу: старт/стоп записи или barge-in на любом другом шаге. */
  async function tap(): Promise<void> {
    if (state.value === 'listening') {
      stopListening();
      return;
    }
    await startListening();
  }

  /** «Повторить» в состоянии ошибки: сбрасывает ошибку и снова слушает. */
  async function retry(): Promise<void> {
    if (state.value !== 'error') return;
    error.value = null;
    hint.value = null;
    await startListening();
  }

  function dispose(): void {
    turn += 1;
    stopProbeCycle();
    stopLevelLoop();
    abortThinking();
    try {
      output.stop();
    } catch {
      /* плеер уже остановлен */
    }
    disposeRecorder();
    try {
      output.dispose?.();
    } catch {
      /* уже освобождён */
    }
    if (audioCtx) {
      try {
        void audioCtx.close?.();
      } catch {
        /* контекст уже закрыт */
      }
      audioCtx = null;
    }
    state.value = 'idle';
    error.value = null;
    hint.value = null;
    level.value = 0;
    // Деградация (429 на probe) и «Озвучка недоступна» (503 TTS) — свойства
    // голосового входа, а не страницы: выйдя из режима и войдя снова, цикл
    // снова пробует стоп-слова и озвучку.
    degraded.value = false;
    ttsUnavailable.value = false;
    notice.value = null;
  }

  if (getCurrentInstance()) {
    onBeforeUnmount(dispose);
  }

  return {
    state,
    error,
    hint,
    notice,
    level,
    degraded,
    ttsUnavailable,
    statusText,
    tap,
    retry,
    stopListening,
    dispose,
  };
}
