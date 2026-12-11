/**
 * Перевод предложения и абзаца в читалке: типы, клиентский кэш и вызов
 * `POST /api/translate`.
 *
 * Почему перевод не в браузере: словарь StarDict переводит **слова** офлайн
 * (`utils/stardict.ts`), а предложение и абзац переводит модель на сервере
 * (`apps/backend/src/translation/`). Фрагмент уходит провайдеру только по
 * действию владельца — глава целиком не отправляется никогда.
 *
 * Кэш на клиенте — вторая линия после серверного (`translations`): пока владелец
 * читает главу, один и тот же абзац открывается повторно, и второй запрос
 * (пусть и дешёвый для сервера) не нужен. Храним `Map` в модуле:
 *   - ключ — вид перевода + сам текст. Это **не** серверный `sha256(kind + text
 *     + model)`: модель на клиенте неизвестна до ответа, а цель кэша — «не
 *     повторять запрос за тот же текст», поэтому ключ проще и надёжнее (смена
 *     модели в настройках не делает уже показанный перевод недействительным);
 *   - значения живут до перезагрузки страницы (сессия), в `localStorage` не
 *     пишем: текст книги не должен оставаться на диске без нужды.
 */

/** Вид перевода: одно предложение (из поповера слова) или абзац целиком. */
export type TranslationKind = 'sentence' | 'paragraph';

/** Ответ `POST /api/translate`. */
export interface TranslationResponse {
  /** Перевод простым текстом: без markdown-оберток (сервер чистит ответ модели). */
  translation: string;
  /** `true` — перевод взят из серверного кэша `translations` (токены не тратились). */
  cached: boolean;
  /** Модель, которая перевела. */
  model: string;
}

/** Предел текста одного запроса — зеркало `TRANSLATION_TEXT_MAX` на сервере. */
export const TRANSLATION_MAX_CHARS = 4000;

/** Результат запроса: перевод плюс признак «взяли из клиентского кэша». */
export interface TranslationResult extends TranslationResponse {
  /** `true` — ответили из кэша браузера, запроса к серверу не было. */
  fromCache: boolean;
}

/**
 * Ошибка перевода с кодом: интерфейс по коду выбирает текст, а не показывает
 * техническое сообщение (`DESIGN.md` §5). `offline` — сети нет вовсе.
 */
export class TranslationError extends Error {
  readonly code: string;
  readonly offline: boolean;

  constructor(message: string, code = 'translation_failed', offline = false) {
    super(message);
    this.name = 'TranslationError';
    this.code = code;
    this.offline = offline;
  }
}

/** «Нечего переводить» — своя проверка клиента (сервер ответит так же). */
const EMPTY_TEXT_ERROR = 'Нечего переводить: текст пуст.';

/** Тексты ошибок по коду шлюза (те же, что отдаёт сервер, но без `details`). */
export const TRANSLATION_ERROR_TEXTS: Record<string, string> = {
  llm_unavailable: 'Модель сейчас не отвечает. Попробуйте ещё раз через минуту.',
  llm_model_unavailable: 'Выбранная модель недоступна. Нажмите «Повторить» — сервер попробует другую.',
  llm_budget_exceeded: 'На сегодня лимит токенов исчерпан — перевод вернётся завтра. Чтение и словарь работают.',
  llm_invalid_json: 'Модель вернула пустой перевод. Попробуйте ещё раз.',
  llm_paid_model_forbidden:
    'Настроена платная модель, а разрешены только бесплатные. Нужна правка настроек сервера.',
  translation_empty: EMPTY_TEXT_ERROR,
};

/** Нет соединения — это не ошибка модели, текст другой (и «Повторить» поможет). */
export const TRANSLATION_OFFLINE_TEXT = 'Перевод требует соединения. Текст главы и словарь работают и без сети.';

/** Общая подпись на случай, когда код неизвестен. */
export const TRANSLATION_FALLBACK_TEXT = 'Перевод сейчас не получился. Попробуйте ещё раз.';

/**
 * Русский текст ошибки перевода по коду шлюза.
 *
 * Порядок: код → серверное сообщение → общий текст. Серверное сообщение берём,
 * только если оно русское: текст `500 Internal server error` на экран не
 * пускаем (`DESIGN.md` §5 — без технических кодов и английских простыней).
 */
export function translationErrorText(code?: string | null, fallback?: string | null): string {
  if (code && TRANSLATION_ERROR_TEXTS[code]) return TRANSLATION_ERROR_TEXTS[code];

  const message = String(fallback ?? '').trim();
  if (message && /[А-Яа-яЁё]/.test(message)) return message;

  return TRANSLATION_FALLBACK_TEXT;
}

/* ───────────────────────────── клиентский кэш ───────────────────────────── */

/**
 * Кэш уже полученных переводов в пределах сессии.
 *
 * Модульная переменная, а не `ref`: значение не рисуется напрямую — компоненты
 * спрашивают его в момент действия. Так кэш не участвует в гидрации и не
 * создаёт рассинхрона серверного и клиентского HTML.
 */
const cache = new Map<string, string>();

/** Ключ кэша: вид перевода + текст (текст уже нормализован вызывающим кодом). */
export function translationCacheKey(kind: TranslationKind, text: string): string {
  return `${kind}\u0000${text}`;
}

/** Готовый перевод из клиентского кэша (или `null`, если не переводили). */
export function cachedTranslation(kind: TranslationKind, text: string): string | null {
  return cache.get(translationCacheKey(kind, text)) ?? null;
}

/** Запомнить перевод: повторное открытие того же фрагмента обойдётся без запроса. */
export function rememberTranslation(kind: TranslationKind, text: string, translation: string): void {
  const value = String(translation ?? '').trim();
  if (!value) return;
  cache.set(translationCacheKey(kind, text), value);
}

/* ─────────────────────────────── запрос ─────────────────────────────── */

/** Сеть есть? В офлайне переводить нечем — сообщаем это до запроса. */
function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Перевести фрагмент.
 *
 * Сначала клиентский кэш (тогда запроса нет вообще), потом `POST /api/translate`.
 * `$fetch` на клиенте идёт на свой же origin (`/api` проксирует Nitro), cookie
 * авторизации уходит автоматически.
 *
 * Ошибка всегда приходит как `TranslationError`: по `code` интерфейс берёт
 * русский текст, `offline` отделяет «нет сети» от «модель не ответила».
 */
export async function requestTranslation(
  kind: TranslationKind,
  text: string,
): Promise<TranslationResult> {
  const source = String(text ?? '').trim();
  if (!source) throw new TranslationError(EMPTY_TEXT_ERROR, 'translation_empty');

  const local = cachedTranslation(kind, source);
  if (local) return { translation: local, cached: true, model: '', fromCache: true };

  if (isOffline()) throw new TranslationError(TRANSLATION_OFFLINE_TEXT, 'offline', true);

  try {
    const response = await $fetch<TranslationResponse>('/api/translate', {
      method: 'POST',
      body: { kind, text: source },
    });

    rememberTranslation(kind, source, response.translation);
    return { ...response, fromCache: false };
  } catch (error: any) {
    // Сеть пропала посреди работы: `$fetch` не получил ответа вовсе.
    if (!error?.response) throw new TranslationError(TRANSLATION_OFFLINE_TEXT, 'offline', true);

    const code = String(error?.data?.code ?? '') || null;
    throw new TranslationError(
      translationErrorText(code, error?.data?.message),
      code ?? 'translation_failed',
    );
  }
}

/* ───────────────────────────── обрезка абзаца ───────────────────────────── */

/** Результат обрезки абзаца по пределу запроса. */
export interface TruncatedText {
  /** Текст в пределах `limit` (обрезан по границе предложения, если не влезает). */
  text: string;
  /** `true` — исходный абзац был длиннее предела и его пришлось обрезать. */
  truncated: boolean;
}

/**
 * Привести абзац к пределу запроса (4000 символов).
 *
 * Режем **по границе предложения**, а не посреди слова: обрывок «…he had gone
 * eighty-four» переводится бессмысленно. Если границы предложения в пределах
 * нет (длинный поток без точек), отступаем к последнему пробелу. Обрезка всегда
 * сопровождается предупреждением под переводом — тихо терять часть абзаца нельзя.
 */
export function truncateForTranslation(text: string, limit = TRANSLATION_MAX_CHARS): TruncatedText {
  const source = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (source.length <= limit) return { text: source, truncated: false };

  const cut = source.slice(0, limit);

  // Границы предложений: ищем последнюю точку/!/?/… (в т.ч. с закрывающей кавычкой).
  const sentenceEnd = /[.!?…][)"'»”]?(?=\s)/g;
  let boundary = -1;
  for (const match of cut.matchAll(sentenceEnd)) {
    boundary = (match.index ?? 0) + match[0].length;
  }

  if (boundary < limit * 0.3) {
    // Предложений в пределах нет — берём последний пробел, а не режем слово.
    const space = cut.lastIndexOf(' ');
    boundary = space > limit * 0.3 ? space : limit;
  }

  return { text: cut.slice(0, boundary).trim(), truncated: true };
}
