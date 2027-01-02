import { computed, getCurrentInstance, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  SPEECH_ERROR_TEXTS,
  pickSpeechMime,
  speechErrorForStatus,
  speechFileExtension,
  type SpeechPhase,
} from '../utils/speech.ts';

/**
 * Запись голоса с микрофона и серверная транскрибация (задача 12.1, D24).
 *
 * Автостопа нет: запись идёт до ручного стопа. Клик по микрофону: `idle` →
 * `requesting` (getUserMedia) → `recording` → (стоп) → `transcribing` →
 * `idle`/`error`. Аудио на сервере не сохраняется, на экран приходит только
 * текст (`onText`) — дальше обычная отправка реплики.
 *
 * Трек освобождается при стопе и уходе со страницы. Последний записанный Blob
 * остаётся в памяти до успеха — «Повторить» отправляет его же, не теряя аудио.
 * Ошибки — русские тексты из `utils/speech.ts`, без кодов провайдера.
 */
export interface SpeechRecorderOptions {
  /** Распознанный непустой текст (дописать в поле ввода). */
  onText?: (text: string) => void;
  /** Подмена fetch для unit-тестов. */
  fetchImpl?: typeof fetch;
}

function detectSupport(): boolean {
  if (typeof window === 'undefined') return true;
  const nav = (globalThis as any).navigator;
  const Recorder = (window as any).MediaRecorder;
  return (
    typeof Recorder === 'function' &&
    typeof nav?.mediaDevices?.getUserMedia === 'function'
  );
}

function isSecureOrigin(): boolean {
  if (typeof window === 'undefined') return true;
  const { protocol, hostname } = window.location;
  if (protocol === 'https:') return true;
  return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);
}

export function useSpeechRecorder(options: SpeechRecorderOptions = {}) {
  const state = ref<SpeechPhase>('idle');
  const seconds = ref(0);
  const error = ref<string | null>(null);
  const supported = ref(true);
  /**
   * Текущий поток микрофона (задача 12.3): голосовому режиму он нужен, чтобы
   * повесить на него параллельную probe-запись стоп-слов и анализатор
   * амплитуды. Освобождается там же, где и сам поток.
   */
  const activeStream = ref<MediaStream | null>(null);

  const fetchImpl: typeof fetch =
    options.fetchImpl ?? ((input, init) => fetch(input, init));

  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let timer: ReturnType<typeof setInterval> | null = null;
  let startedAt = 0;
  let lastBlob: Blob | null = null;
  let disposed = false;

  const isRecording = computed(() => state.value === 'recording');
  const isBusy = computed(
    () => state.value === 'requesting' || state.value === 'transcribing',
  );
  const canRetry = computed(() => state.value === 'error' && Boolean(error.value));

  function clearTimer(): void {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function releaseStream(): void {
    const current = stream;
    stream = null;
    activeStream.value = null;
    current?.getTracks?.().forEach((track) => {
      try {
        track.stop();
      } catch {
        /* трек уже остановлен */
      }
    });
  }

  async function transcribe(blob: Blob): Promise<void> {
    if (disposed) return;
    lastBlob = blob;
    state.value = 'transcribing';
    error.value = null;

    const form = new FormData();
    form.append('file', blob, `voice.${speechFileExtension(blob.type)}`);

    try {
      const response = await fetchImpl('/api/speech/transcriptions', {
        method: 'POST',
        body: form,
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (disposed) return;

      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        error.value = speechErrorForStatus(response.status, payload?.message);
        state.value = 'error';
        return;
      }

      const payload = await response.json().catch(() => null);
      const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
      if (!text) {
        error.value = SPEECH_ERROR_TEXTS.empty;
        state.value = 'error';
        return;
      }

      lastBlob = null;
      state.value = 'idle';
      error.value = null;
      options.onText?.(text);
    } catch {
      if (disposed) return;
      error.value = SPEECH_ERROR_TEXTS.network;
      state.value = 'error';
    }
  }

  async function start(): Promise<void> {
    if (state.value === 'requesting' || state.value === 'recording' || state.value === 'transcribing') {
      return;
    }
    disposed = false;
    error.value = null;
    lastBlob = null;

    if (!isSecureOrigin()) {
      error.value = SPEECH_ERROR_TEXTS.https;
      state.value = 'error';
      return;
    }

    if (!detectSupport()) {
      error.value = SPEECH_ERROR_TEXTS.unsupported;
      state.value = 'error';
      return;
    }

    state.value = 'requesting';
    try {
      const nav = (globalThis as any).navigator;
      const media: MediaStream = await nav.mediaDevices.getUserMedia({ audio: true });
      if (disposed) {
        media?.getTracks?.().forEach((track) => track.stop());
        return;
      }

      stream = media;
      activeStream.value = media;
      const RecorderCtor = (window as any).MediaRecorder as typeof MediaRecorder;
      const mime = pickSpeechMime(
        typeof RecorderCtor.isTypeSupported === 'function'
          ? RecorderCtor.isTypeSupported.bind(RecorderCtor)
          : undefined,
      );
      recorder = mime
        ? new RecorderCtor(media, { mimeType: mime })
        : new RecorderCtor(media);
      const actualMime = recorder.mimeType || mime || 'audio/webm';
      chunks = [];

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      };
      recorder.onerror = () => {
        clearTimer();
        releaseStream();
        recorder = null;
        chunks = [];
        error.value = SPEECH_ERROR_TEXTS.failed;
        state.value = 'error';
      };
      recorder.onstop = () => {
        clearTimer();
        releaseStream();
        const active = recorder;
        recorder = null;
        if (disposed) {
          chunks = [];
          return;
        }
        const type = active?.mimeType || actualMime;
        const blob = new Blob(chunks, { type });
        chunks = [];
        void transcribe(blob);
      };

      recorder.start();
      startedAt = Date.now();
      seconds.value = 0;
      state.value = 'recording';
      timer = setInterval(() => {
        seconds.value = Math.floor((Date.now() - startedAt) / 1000);
      }, 250);
    } catch (err: any) {
      releaseStream();
      recorder = null;
      const name = String(err?.name ?? '');
      if (
        name === 'NotAllowedError' ||
        name === 'PermissionDeniedError' ||
        name === 'SecurityError'
      ) {
        error.value = SPEECH_ERROR_TEXTS.noMic;
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        error.value = SPEECH_ERROR_TEXTS.noDevice;
      } else {
        error.value = SPEECH_ERROR_TEXTS.micFailed;
      }
      state.value = 'error';
    }
  }

  function stop(): void {
    if (state.value !== 'recording') return;
    clearTimer();
    state.value = 'transcribing';
    const active = recorder;
    try {
      if (active && active.state !== 'inactive') active.stop();
    } catch {
      recorder = null;
      chunks = [];
      releaseStream();
      error.value = SPEECH_ERROR_TEXTS.failed;
      state.value = 'error';
      return;
    }
    releaseStream();
  }

  function toggle(): void {
    if (state.value === 'recording') {
      stop();
      return;
    }
    if (state.value === 'idle' || state.value === 'error') {
      void start();
    }
  }

  async function retry(): Promise<void> {
    if (state.value !== 'error') return;
    const blob = lastBlob;
    if (blob) {
      await transcribe(blob);
      return;
    }
    await start();
  }

  function dispose(): void {
    disposed = true;
    clearTimer();
    releaseStream();
    const active = recorder;
    recorder = null;
    if (active) {
      active.ondataavailable = null;
      active.onstop = null;
      active.onerror = null;
      try {
        if (active.state !== 'inactive') active.stop();
      } catch {
        /* запись уже остановлена */
      }
    }
    chunks = [];
    lastBlob = null;
    state.value = 'idle';
    error.value = null;
  }

  if (getCurrentInstance()) {
    onMounted(() => {
      supported.value = detectSupport();
    });
    onBeforeUnmount(dispose);
  } else {
    supported.value = detectSupport();
  }

  return {
    state,
    seconds,
    error,
    supported,
    stream: activeStream,
    isRecording,
    isBusy,
    canRetry,
    start,
    stop,
    toggle,
    retry,
    dispose,
  };
}
