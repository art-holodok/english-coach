import { computed, getCurrentInstance, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  TTS_ERROR_TEXTS,
  TTS_SPEED_DEFAULT,
  normalizeTtsSpeed,
  ttsErrorForStatus,
  type SpeechOutputPhase,
} from '../utils/speech.ts';

/**
 * Озвучка ответов репетитора (задача 12.2, D24): запрос `POST /api/speech/tts`,
 * blob URL и воспроизведение через `Audio`.
 *
 * Состояния: `idle` → `loading` (ждём wav) → `playing` → `idle`. Одновременно
 * звучит не больше одной озвучки: новый `speak()` останавливает предыдущую.
 * `stop()` обрывает запрос (`AbortController`), ставит `pause()`, освобождает
 * blob URL. Переключатель «Озвучка» хранится в `localStorage` устройства;
 * выключение сразу останавливает текущую озвучку.
 *
 * Ошибки (503/502/400/сеть) не теряют сообщение: `onError` получает русский
 * текст для тихого тоста, состояние возвращается в `idle`.
 *
 * Композабл не зависит от Nuxt-контекста: в SSR `enabled` читается после
 * гидрации (`onMounted`), а для unit-тестов можно подменить `fetchImpl`,
 * `audioFactory` и хранилище.
 */
export const TTS_STORAGE_KEY = 'tts-enabled';

export interface SpeechOutputAudio {
  play(): Promise<void> | void;
  pause(): void;
  currentTime?: number;
  onended?: (() => void) | null;
  onerror?: (() => void) | null;
}

export interface SpeechOutputStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface SpeechOutputOptions {
  /** Подмена `fetch` для unit-тестов. */
  fetchImpl?: typeof fetch;
  /** Фабрика аудиоплеера (по умолчанию `new Audio(url)`). */
  audioFactory?: (src: string) => SpeechOutputAudio;
  /** Подмена `URL.createObjectURL`. */
  createObjectUrl?: (blob: Blob) => string;
  /** Подмена `URL.revokeObjectURL`. */
  revokeObjectUrl?: (url: string) => void;
  /** Хранилище переключателя (по умолчанию `localStorage`). */
  storage?: SpeechOutputStorage | null;
  /** Русский текст ошибки для тихого тоста. */
  onError?: (message: string) => void;
}

export function useSpeechOutput(options: SpeechOutputOptions = {}) {
  const enabled = ref(false);
  const phase = ref<SpeechOutputPhase>('idle');
  const activeKey = ref<string | number | null>(null);
  const error = ref<string | null>(null);

  const fetchImpl: typeof fetch =
    options.fetchImpl ?? ((input, init) => fetch(input, init));

  const audioFactory =
    options.audioFactory ??
    ((src: string) => {
      const Ctor = (globalThis as any).Audio;
      return new Ctor(src) as SpeechOutputAudio;
    });

  const createObjectUrl =
    options.createObjectUrl ?? ((blob: Blob) => URL.createObjectURL(blob));
  const revokeObjectUrl =
    options.revokeObjectUrl ?? ((url: string) => URL.revokeObjectURL(url));

  const storage: SpeechOutputStorage | null =
    options.storage !== undefined
      ? options.storage
      : typeof window !== 'undefined'
        ? (window as any).localStorage ?? null
        : null;

  let controller: AbortController | null = null;
  let audio: SpeechOutputAudio | null = null;
  /** Текущий плеер — для анализатора амплитуды озвучки (голосовой режим, 12.3). */
  const audioElement = ref<SpeechOutputAudio | null>(null);
  let blobUrl: string | null = null;
  let token = 0;

  const isPlaying = computed(() => phase.value === 'playing');
  const isLoading = computed(() => phase.value === 'loading');
  const isActive = computed(() => phase.value !== 'idle');
  const statusLabel = computed(() => {
    if (phase.value === 'playing') return 'Играет';
    if (phase.value === 'loading') return 'Загружается';
    return 'Тихо';
  });

  function readEnabled(): boolean {
    try {
      return storage?.getItem(TTS_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  function writeEnabled(value: boolean): void {
    try {
      storage?.setItem(TTS_STORAGE_KEY, value ? '1' : '0');
    } catch {
      /* приватный режим/квота — переключатель просто не запомнится */
    }
  }

  function releaseAudio(): void {
    const current = audio;
    audio = null;
    audioElement.value = null;
    if (current) {
      current.onended = null;
      current.onerror = null;
      try {
        current.pause();
      } catch {
        /* плеер уже остановлен */
      }
      try {
        current.currentTime = 0;
      } catch {
        /* недоступно у фейкового плеера */
      }
    }
    if (blobUrl) {
      try {
        revokeObjectUrl(blobUrl);
      } catch {
        /* URL уже освобождён */
      }
      blobUrl = null;
    }
  }

  function resetState(): void {
    phase.value = 'idle';
    activeKey.value = null;
  }

  function fail(message: string): void {
    releaseAudio();
    error.value = message;
    resetState();
    options.onError?.(message);
  }

  /** Остановить текущую озвучку/загрузку и освободить ресурсы. */
  function stop(): void {
    token += 1;
    if (controller) {
      try {
        controller.abort();
      } catch {
        /* запрос уже завершён */
      }
      controller = null;
    }
    releaseAudio();
    resetState();
  }

  /**
   * Озвучить текст. Новая озвучка всегда останавливает предыдущую.
   * `key` — идентификатор сообщения (кнопка у сообщения и автоозвучка
   * показывают по нему состояние).
   */
  async function speak(
    key: string | number,
    text: string,
    speedInput?: number,
  ): Promise<void> {
    const content = String(text ?? '').trim();
    if (!content) return;

    stop();
    const my = token;
    const speed = normalizeTtsSpeed(speedInput, TTS_SPEED_DEFAULT);
    error.value = null;
    activeKey.value = key;
    phase.value = 'loading';

    const ctrl = new AbortController();
    controller = ctrl;

    try {
      const response = await fetchImpl('/api/speech/tts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'audio/wav',
        },
        credentials: 'include',
        body: JSON.stringify({ text: content, speed }),
        signal: ctrl.signal,
      });

      if (my !== token) return;

      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        if (my !== token) return;
        controller = null;
        fail(ttsErrorForStatus(response.status, payload?.message));
        return;
      }

      const blob = await response.blob();
      if (my !== token) return;
      controller = null;

      const url = createObjectUrl(blob);
      blobUrl = url;
      const player = audioFactory(url);
      audio = player;
      audioElement.value = player;

      player.onended = () => {
        if (my !== token) return;
        releaseAudio();
        resetState();
      };
      player.onerror = () => {
        if (my !== token) return;
        fail(TTS_ERROR_TEXTS.play);
      };

      phase.value = 'playing';
      try {
        await player.play();
      } catch {
        if (my === token && phase.value === 'playing') {
          fail(TTS_ERROR_TEXTS.play);
        }
      }
    } catch (err: any) {
      if (my !== token || err?.name === 'AbortError') return;
      fail(TTS_ERROR_TEXTS.network);
    }
  }

  /** Кнопка у сообщения: повторный клик по играющей/загружающейся — стоп. */
  async function toggle(
    key: string | number,
    text: string,
    speed?: number,
  ): Promise<void> {
    if (activeKey.value === key && phase.value !== 'idle') {
      stop();
      return;
    }
    await speak(key, text, speed);
  }

  function setEnabled(next: boolean): void {
    enabled.value = next;
    writeEnabled(next);
    if (!next) stop();
  }

  function toggleEnabled(): void {
    setEnabled(!enabled.value);
  }

  /** Состояние кнопки у конкретного сообщения. */
  function phaseFor(key: string | number): SpeechOutputPhase {
    return activeKey.value === key ? phase.value : 'idle';
  }

  function dispose(): void {
    stop();
  }

  if (getCurrentInstance()) {
    onMounted(() => {
      enabled.value = readEnabled();
    });
    onBeforeUnmount(dispose);
  } else {
    enabled.value = readEnabled();
  }

  return {
    enabled,
    phase,
    activeKey,
    error,
    audioElement,
    isPlaying,
    isLoading,
    isActive,
    statusLabel,
    speak,
    toggle,
    stop,
    setEnabled,
    toggleEnabled,
    phaseFor,
    dispose,
  };
}
