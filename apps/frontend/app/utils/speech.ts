/**
 * Голосовой ввод в чате (задача 12.1, D24): типы, тексты и мелкие помощники.
 *
 * Все русские тексты ошибок и состояний собраны здесь — их показывают кнопка
 * микрофона и композер, и они же проверяются e2e (`chat-voice.spec.ts`).
 */

/** Состояния записи/распознавания. `error` — с сохранённым аудио для «Повторить». */
export type SpeechPhase = 'idle' | 'requesting' | 'recording' | 'transcribing' | 'error';

/** Порядок предпочтения форматов записи (Safari/iOS даст `audio/mp4`). */
export const SPEECH_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
] as const;

/** Тексты интерфейса и ошибок — по заданию 12.1. */
export const SPEECH_ERROR_TEXTS = {
  label: 'Голосовой ввод',
  listening: 'Слушаю',
  requesting: 'Запрашиваю доступ…',
  transcribing: 'Распознаю…',
  retry: 'Повторить',
  empty: 'Ничего не расслышал',
  notConfigured: 'Распознавание речи не настроено',
  rateLimited: 'Слишком много запросов, попробуйте через минуту',
  https: 'Нужен HTTPS или localhost',
  noMic: 'Нет доступа к микрофону — разрешите его в настройках браузера',
  noDevice: 'Микрофон не найден — проверьте подключение',
  micFailed: 'Не удалось включить микрофон — попробуйте ещё раз',
  unsupported: 'Браузер не поддерживает запись с микрофона — используйте текстовый ввод',
  tooLarge: 'Запись больше 25 МБ — попробуйте короче',
  invalidAudio: 'Пустая запись или неподдерживаемый формат — попробуйте ещё раз',
  timeout: 'Сервер не ответил вовремя — попробуйте ещё раз',
  unavailable: 'Не удалось распознать речь — попробуйте ещё раз',
  network: 'Не удалось связаться с сервером — проверьте соединение',
  session: 'Сессия истекла — войдите заново',
  failed: 'Не удалось распознать речь — попробуйте ещё раз',
} as const;

/**
 * Первый поддерживаемый формат записи. Браузер без `isTypeSupported` получает
 * пустую строку: тогда `MediaRecorder` выберет формат сам.
 */
export function pickSpeechMime(
  isTypeSupported?: (mime: string) => boolean,
): string {
  if (typeof isTypeSupported !== 'function') return '';
  for (const mime of SPEECH_MIME_CANDIDATES) {
    try {
      if (isTypeSupported(mime)) return mime;
    } catch {
      /* формат не проверить — пробуем следующий */
    }
  }
  return '';
}

/** Расширение для имени файла в multipart — по MIME записи. */
export function speechFileExtension(mime: string): string {
  const value = String(mime || '').toLowerCase();
  if (value.includes('mp4') || value.includes('m4a')) return 'm4a';
  if (value.includes('ogg')) return 'ogg';
  if (value.includes('mpeg') || value.includes('mp3')) return 'mp3';
  if (value.includes('wav')) return 'wav';
  return 'webm';
}

/** Длительность записи `м:сс` (например, `0:07`). */
export function formatSpeechDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

/** Дописать распознанный текст к набранному через пробел (пустое поле — как есть). */
export function appendSpeechText(current: string, addition: string): string {
  const text = String(addition ?? '').trim();
  if (!text) return current;
  const base = String(current ?? '');
  return base.trim() ? `${base.trimEnd()} ${text}` : text;
}

/** HTTP-статус ответа распознавания → русский текст для алерта. */
export function speechErrorForStatus(status: number, serverMessage?: unknown): string {
  if (status === 400) {
    const message = typeof serverMessage === 'string' ? serverMessage.trim() : '';
    return /[А-Яа-яЁё]/.test(message) ? message : SPEECH_ERROR_TEXTS.invalidAudio;
  }
  switch (status) {
    case 401:
      return SPEECH_ERROR_TEXTS.session;
    case 413:
      return SPEECH_ERROR_TEXTS.tooLarge;
    case 429:
      return SPEECH_ERROR_TEXTS.rateLimited;
    case 502:
      return SPEECH_ERROR_TEXTS.unavailable;
    case 503:
      return SPEECH_ERROR_TEXTS.notConfigured;
    case 504:
      return SPEECH_ERROR_TEXTS.timeout;
    default:
      return SPEECH_ERROR_TEXTS.failed;
  }
}
