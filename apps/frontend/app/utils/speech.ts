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

/* ───────────────────────── Озвучка ответов (12.2, D24) ───────────────────────── */

/** Состояния озвучки: ничего не происходит, грузится wav, играет. */
export type SpeechOutputPhase = 'idle' | 'loading' | 'playing';

/** Границы и шаг скорости речи — зеркало серверной валидации (`tts.validation.ts`). */
export const TTS_SPEED_MIN = 0.7;
export const TTS_SPEED_MAX = 1.3;
export const TTS_SPEED_STEP = 0.05;
export const TTS_SPEED_DEFAULT = 1;

/** Предел длины текста для синтеза (как `TTS_TEXT_MAX` на сервере). */
export const TTS_TEXT_MAX = 2000;

/** Тексты интерфейса озвучки. */
export const TTS_TEXTS = {
  label: 'Озвучка',
  speak: 'Озвучить',
  stop: 'Остановить озвучку',
  loading: 'Загрузка озвучки',
  speedLabel: 'Скорость речи',
  enabled: 'Озвучка включена',
  disabled: 'Озвучка выключена',
} as const;

/** Русские тексты ошибок озвучки (тихий тост на экране). */
export const TTS_ERROR_TEXTS = {
  unavailable: 'Озвучка недоступна',
  failed: 'Не удалось озвучить текст — попробуйте ещё раз',
  empty: 'Пустой текст — нечего озвучивать',
  session: 'Сессия истекла — войдите заново',
  network: 'Не удалось связаться с сервером — проверьте соединение',
  play: 'Не удалось воспроизвести запись — нажмите «Озвучить»',
} as const;

/** Допустимая скорость речи: 0.7..1.3 с шагом 0.05. */
export function isValidTtsSpeed(value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  const cents = Math.round(value * 100);
  if (Math.abs(value * 100 - cents) > 1e-6) return false;
  if (cents < 70 || cents > 130) return false;
  return (cents - 70) % 5 === 0;
}

/** Скорость из настроек: битое/вне границ значение → дефолт 1.0. */
export function normalizeTtsSpeed(value: unknown, fallback = TTS_SPEED_DEFAULT): number {
  return isValidTtsSpeed(value) ? Math.round(value * 100) / 100 : fallback;
}

/** Подпись скорости для ползунка: `1.00×`, `1.05×`. */
export function formatTtsSpeed(value: number): string {
  const safe = Number.isFinite(value) ? value : TTS_SPEED_DEFAULT;
  return `${safe.toFixed(2)}×`;
}

/** HTTP-статус синтеза → русский текст для тихого тоста. */
export function ttsErrorForStatus(status: number, serverMessage?: unknown): string {
  if (status === 400) {
    const message = typeof serverMessage === 'string' ? serverMessage.trim() : '';
    return /[А-Яа-яЁё]/.test(message) ? message : TTS_ERROR_TEXTS.empty;
  }
  switch (status) {
    case 401:
      return TTS_ERROR_TEXTS.session;
    case 502:
    case 504:
      return TTS_ERROR_TEXTS.failed;
    case 503:
      return TTS_ERROR_TEXTS.unavailable;
    default:
      return TTS_ERROR_TEXTS.failed;
  }
}

/* ───────────────────────── Голосовой режим (12.3, D24) ───────────────────────── */

/** Состояния голосового диалога: покой → слушаю → распознаю → думаю → говорю → снова слушаю. */
export type VoiceState =
  | 'idle'
  | 'listening'
  | 'transcribing'
  | 'thinking'
  | 'speaking'
  | 'error';

/** Русские тексты экрана голосового режима. */
export const VOICE_TEXTS = {
  title: 'Голосовой режим',
  entry: 'Голосовой режим',
  exit: 'Выйти из голосового режима',
  menuWithChat: 'С чатом',
  menuWithoutChat: 'Без чата',
  idle: 'Нажмите, чтобы говорить',
  listening: 'Слушаю…',
  thinking: 'Думаю…',
  speaking: 'Говорю…',
  error: 'Ошибка',
  emptyHint: 'Не расслышал, попробуйте ещё раз',
  rateLimitHint: 'Лимит распознавания, продолжу без стоп-слов',
  ttsUnavailable: 'Озвучка недоступна',
  retry: 'Повторить',
  settings: 'Настройки голоса',
  settingsDescription:
    'Стоп-слова завершают реплику без тапа. Через запятую, до 20 фраз, каждая до 40 символов.',
  stopWordsLabel: 'Стоп-слова',
  stopWordsPlaceholder: "stop, done, that's all, finished, стоп, готово, хватит, всё",
  save: 'Сохранить',
  saved: 'Настройки голоса сохранены',
  saveError: 'Не удалось сохранить настройки голоса — проверьте соединение',
  speedLabel: TTS_TEXTS.speedLabel,
  listen: 'Слушаю',
  think: 'Думаю',
  speak: 'Говорю',
  rest: 'Покой',
  exitError: 'Не удалось сохранить скорость — проверьте соединение',
} as const;

/** Доступные имена круга по состоянию (он же `aria-label`). */
export const VOICE_ORB_LABELS = {
  idle: 'Нажмите, чтобы говорить',
  listening: 'Слушаю — нажмите, чтобы остановить',
  transcribing: 'Думаю — нажмите, чтобы прервать',
  thinking: 'Думаю — нажмите, чтобы прервать',
  speaking: 'Говорю — нажмите, чтобы прервать',
  error: 'Ошибка — нажмите, чтобы повторить',
} as const;

/** Разделы голосового режима: короткие подписи для статичного круга. */
export const VOICE_STATE_CAPTIONS = {
  idle: VOICE_TEXTS.rest,
  listening: VOICE_TEXTS.listen,
  transcribing: VOICE_TEXTS.think,
  thinking: VOICE_TEXTS.think,
  speaking: VOICE_TEXTS.speak,
  error: VOICE_TEXTS.error,
} as const;

/* ───────────────────────── Стоп-слова (12.3) ───────────────────────── */

/** Дефолтный список стоп-фраз — зеркало сервера (`stop-words.validation.ts`). */
export const STOP_WORDS_DEFAULT = [
  'stop',
  'done',
  "that's all",
  'finished',
  'стоп',
  'готово',
  'хватит',
  'всё',
] as const;

export const STOP_WORDS_MAX = 20;
export const STOP_WORD_MAX_LENGTH = 40;

/** Обрезка краёв и схлопывание пробелов в одной фразе. */
export function normalizeStopWord(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ');
}

/** Текст ошибки для списка стоп-слов; `null` — список корректен. */
export function stopWordsError(value: unknown): string | null {
  if (!Array.isArray(value)) return 'Стоп-слова должны быть списком фраз';
  if (value.length > STOP_WORDS_MAX) {
    return `Не больше ${STOP_WORDS_MAX} стоп-фраз`;
  }
  for (const item of value) {
    if (typeof item !== 'string') return 'Каждая стоп-фраза должна быть текстом';
    const phrase = normalizeStopWord(item);
    if (!phrase) return 'Пустая стоп-фраза — уберите лишнюю запятую';
    if (phrase.length > STOP_WORD_MAX_LENGTH) {
      return `Стоп-фраза не длиннее ${STOP_WORD_MAX_LENGTH} символов`;
    }
  }
  return null;
}

/** Список из ответа/настроек: битое значение → дефолтный список. */
export function normalizeStopWords(
  value: unknown,
  fallback: readonly string[] = STOP_WORDS_DEFAULT,
): string[] {
  if (stopWordsError(value) !== null) return fallback.map((phrase) => normalizeStopWord(phrase));
  return (value as string[]).map((phrase) => normalizeStopWord(phrase));
}

/** Textarea «через запятую» → список фраз (пустые отбрасываются). */
export function parseStopWordsText(text: string): string[] {
  const phrases = String(text ?? '')
    .split(/[,\n]/)
    .map((part) => normalizeStopWord(part))
    .filter(Boolean);
  return phrases;
}

/** Список фраз → строка для textarea. */
export function formatStopWordsText(stopWords: readonly string[] | null | undefined): string {
  return (Array.isArray(stopWords) ? stopWords : []).join(', ');
}

interface StopToken {
  norm: string;
  start: number;
  end: number;
}

const STOP_TOKEN_RE =
  /[A-Za-zА-Яа-яЁё0-9]+(?:['’‘ʼ`][A-Za-zА-Яа-яЁё0-9]+)*(?:-[A-Za-zА-Яа-яЁё0-9]+)*/g;

function normalizeStopToken(raw: string): string {
  return raw.toLowerCase().replace(/ё/g, 'е').replace(/[’‘ʼ`]/g, "'");
}

function tokenizeStopText(text: string): StopToken[] {
  const source = String(text ?? '');
  const tokens: StopToken[] = [];
  STOP_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = STOP_TOKEN_RE.exec(source))) {
    tokens.push({ norm: normalizeStopToken(match[0]), start: match.index, end: match.index + match[0].length });
  }
  return tokens;
}

/**
 * Нормализованный текст для сравнения: регистр, `ё → е`, пунктуация,
 * апострофы и пробелы — как при поиске стоп-фраз.
 */
export function normalizeSpeechText(text: string): string {
  return tokenizeStopText(text)
    .map((token) => token.norm)
    .join(' ');
}

export interface StopPhraseMatch {
  /** Фраза из списка (в исходном написании). */
  phrase: string;
  /** Индекс начала в исходном тексте (по первому слову фразы). */
  index: number;
  /** Индекс конца в исходном тексте (после последнего слова фразы). */
  end: number;
  length: number;
}

/**
 * Первое вхождение любой стоп-фразы в тексте.
 *
 * Сравнение идёт по словам: регистр, `ё/е`, пунктуация и апострофы не важны,
 * но границы слов строгие — «nonstop»/«stopping»/«всё-таки» не срабатывают.
 * Поддерживаются многословные фразы («that's all»).
 */
export function findStopPhrase(
  text: string,
  stopWords: readonly string[] | null | undefined,
): StopPhraseMatch | null {
  if (!Array.isArray(stopWords) || stopWords.length === 0) return null;
  const tokens = tokenizeStopText(text);
  if (tokens.length === 0) return null;

  const phrases = stopWords
    .map((phrase) => {
      const normalized = normalizeStopWord(phrase);
      const words = tokenizeStopText(normalized).map((token) => token.norm);
      return { phrase: normalized, words };
    })
    .filter((entry) => entry.words.length > 0);

  let best: (StopPhraseMatch & { words: number }) | null = null;
  for (const entry of phrases) {
    const count = entry.words.length;
    for (let i = 0; i + count <= tokens.length; i += 1) {
      let matched = true;
      for (let j = 0; j < count; j += 1) {
        const token = tokens[i + j];
        const word = entry.words[j];
        if (!token || token.norm !== word) {
          matched = false;
          break;
        }
      }
      if (!matched) continue;
      const first = tokens[i];
      const last = tokens[i + count - 1];
      if (!first || !last) continue;
      const start = first.start;
      const end = last.end;
      if (
        !best ||
        start < best.index ||
        (start === best.index && count > best.words)
      ) {
        best = {
          phrase: entry.phrase,
          index: start,
          end,
          length: end - start,
          words: count,
        };
      }
    }
  }
  if (!best) return null;
  return { phrase: best.phrase, index: best.index, end: best.end, length: best.length };
}

/** Есть ли в тексте стоп-фраза (для probe-сегментов). */
export function hasStopPhrase(
  text: string,
  stopWords: readonly string[] | null | undefined,
): boolean {
  return findStopPhrase(text, stopWords) !== null;
}

/**
 * Вырезает все стоп-фразы из финального текста.
 *
 * Вместе с фразой убирается прилегающая пунктуация и лишние пробелы, чтобы
 * «I like apples, that\'s all.» превратилось в «I like apples», а
 * «Stop. I want to talk» — в «I want to talk».
 */
export function removeStopPhrases(
  text: string,
  stopWords: readonly string[] | null | undefined,
): string {
  let result = String(text ?? '');
  if (!Array.isArray(stopWords) || stopWords.length === 0) return result.trim();

  for (let guard = 0; guard < 64; guard += 1) {
    const match = findStopPhrase(result, stopWords);
    if (!match) break;
    let end = match.end;
    while (end < result.length && /[.,!?;:…"'»”)\]}]/.test(result[end] ?? '')) end += 1;
    result = `${result.slice(0, match.index)} ${result.slice(end)}`;
  }

  return result
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:…])/g, '$1')
    .replace(/^[\s,;:.!?…]+/, '')
    .replace(/[\s,;:]+$/, '')
    .trim();
}
