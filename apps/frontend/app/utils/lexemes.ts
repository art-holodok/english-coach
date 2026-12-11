/**
 * Типы словаря (`lexemes`) — общие для читалки, раздела «Словарь» и витрины.
 *
 * Повторяют ответы бэкенда (`apps/backend/src/lexemes/lexemes.service.ts`):
 * слово — первичный объект (D20), прогресс (`status`, состояния карточек,
 * ближайшее повторение) считается на сервере из `cards`/`reviews` и приходит
 * готовой сводкой `progress` — клиент не джойнит карточки и не считает статус
 * сам, иначе после каждого повторения он бы расходился с сервером.
 */

/** Статус слова: ни одной оценки / в работе / интервал дошёл до зрелого. */
export type LexemeStatus = 'new' | 'learning' | 'mature';

/** Источник слова: из книги или добавлено вручную. */
export type LexemeSource = 'book' | 'manual';

/** Оценка слова из журнала `reviews`. */
export interface LexemeReviewEntry {
  /** Когда оценили (ISO, UTC). */
  reviewedAt: string;
  /** Оценка FSRS: `again` | `hard` | `good` | `easy`. */
  rating: string;
  /** Направление карточки на момент оценки. */
  direction: string;
  /** Сценарий ответа: `self` | `choice`. */
  mode: string;
}

/** Прогресс слова — сводка по его карточкам (приходит с сервера). */
export interface LexemeProgress {
  status: LexemeStatus;
  /** Состояние карточки «слово → перевод» (`null` — карточки нет). */
  wordTrState: string | null;
  /** Состояние карточки «перевод → слово». */
  trWordState: string | null;
  /** Ближайшее повторение (ISO); `null` — новых карточек ещё не повторяли. */
  nextDueAt: string | null;
  /** Максимальный интервал карточек в сутках. */
  maxIntervalDays: number;
  /** Сколько раз слово оценивали. */
  reviews: number;
  /** Последняя оценка (ISO). */
  lastReviewedAt: string | null;
}

/** Слово в словаре. */
export interface Lexeme {
  id: number;
  /** Слово или фраза в нормализованном виде. */
  text: string;
  /** Перевод; `null` — словарь статью не дал (только у книжных слов). */
  translation: string | null;
  /** Предложение-контекст (у ручных слов может быть пустым). */
  context: string;
  source: LexemeSource;
  /** Книга-источник; `null` — слово добавлено вручную. */
  sourceBookId: number | null;
  /** Книга, если она ещё существует: ссылка «Открыть в книге». */
  bookId: number | null;
  /** Название книги-источника; `null` — книги нет или она удалена. */
  bookTitle: string | null;
  sourceChapterIndex: number;
  sourceOffset: number;
  status: LexemeStatus;
  createdAt: string;
  progress: LexemeProgress;
  /** Последние оценки (до 5, свежие сверху). */
  recentReviews: LexemeReviewEntry[];
  /** `true` — `POST /api/lexemes` вернул уже существующее слово (HTTP 200). */
  existing?: boolean;
}

/** Счётчики словаря для заголовка (по всему словарю, без фильтров). */
export interface LexemeCounts {
  total: number;
  new: number;
  learning: number;
  mature: number;
}

/** Ответ `GET /api/lexemes`. */
export interface LexemeList {
  items: Lexeme[];
  /** Сколько слов подходит под фильтры (для листания). */
  total: number;
  /** Сколько слов всего и в каком они состоянии. */
  counts: LexemeCounts;
}

/** Пустые счётчики — состояние «до загрузки» и дефолт `useAsyncData`. */
export function emptyLexemeCounts(): LexemeCounts {
  return { total: 0, new: 0, learning: 0, mature: 0 };
}

/** Пустой список — дефолт `useAsyncData`, пока ответ не пришёл. */
export function emptyLexemeList(): LexemeList {
  return { items: [], total: 0, counts: emptyLexemeCounts() };
}

/** Ключ слова в словаре: по нему поповер понимает, «уже добавлено» или нет. */
export function lexemeKey(text: string): string {
  return (text || '').trim().toLowerCase();
}

/**
 * «Слово дня» главной (`GET /api/lexemes/word-of-day`).
 *
 * Выбор делает сервер (детерминированно, по номеру локального дня), поэтому
 * SSR и браузер показывают одно и то же слово и никакого выбора на клиенте нет.
 * `null` вместо объекта — словарь пуст (блок на экране остаётся с заглушкой).
 */
export interface WordOfDay {
  /** Слово или фраза в том же виде, что в словаре. */
  text: string;
  /** Перевод; `null` — в словаре нет ни одного перевода. */
  translation: string | null;
  /** Предложение, в котором слово встретилось; `''` — контекста нет. */
  context: string;
}

/* ───────────────────────── лексика из занятия ───────────────────────── */

/**
 * Почему предпросмотр лексики пуст: в занятии нет реплик или модель не нашла
 * ничего нового. Пустой список — штатный ответ (`200`), а не ошибка.
 */
export type LexemeCandidatesEmptyReason = 'no_messages' | 'nothing_found';

/**
 * Кандидат в словарь из занятия (`POST /api/sessions/:id/lexeme-candidates`).
 *
 * `exists`/`deleted` считает **сервер** по словарю (включая мягко удалённые):
 * клиент не угадывает, «уже есть» это или нет. `context` — реальное предложение
 * из диалога, найденное на сервере, а не пример из головы модели.
 */
export interface LexemeCandidate {
  /** Слово или чанк 2–4 слова в начальной форме. */
  text: string;
  /** Перевод по контексту занятия (правится в предпросмотре). */
  translation: string;
  /** Предложение из диалога, где встретился кандидат (тоже правится). */
  context: string;
  /** `true` — такое слово уже есть в словаре: чекбокс выключен. */
  exists: boolean;
  /** `true` — слово было в словаре и мягко удалено: «вернуть». */
  deleted: boolean;
}

/** Ответ `POST /api/sessions/:id/lexeme-candidates`. */
export interface LexemeCandidatesResponse {
  candidates: LexemeCandidate[];
  /** `null` — кандидаты есть; иначе причина пустого списка. */
  emptyReason: LexemeCandidatesEmptyReason | null;
}

/** Кандидат в предпросмотре: к ответу сервера добавлен выбор чекбокса. */
export interface LexemeCandidateDraft extends LexemeCandidate {
  selected: boolean;
}

/**
 * Ответ сервера → строки предпросмотра.
 *
 * Новые и «было удалено» включены сразу (владелец нажал кнопку именно за этим),
 * «уже есть» — выключены и помечены: повтор ничего не создаст, но и смысла в нём
 * нет.
 */
export function candidateDrafts(response: LexemeCandidatesResponse | null): LexemeCandidateDraft[] {
  return (response?.candidates ?? []).map((candidate) => ({
    ...candidate,
    selected: !candidate.exists,
  }));
}

/** Пустой ответ — дефолт состояния диалога, пока запрос не пришёл. */
export function emptyCandidatesResponse(): LexemeCandidatesResponse {
  return { candidates: [], emptyReason: null };
}

/** Выбранные строки, которые реально уйдут в словарь (с переводом). */
export function readyCandidates(list: LexemeCandidateDraft[]): LexemeCandidateDraft[] {
  return list.filter(
    (candidate) => candidate.selected && !candidate.exists && candidate.translation.trim().length > 0,
  );
}

/** Сколько строк выбрано (счётчик «Добавить выбранные (N)»). */
export function selectedCount(list: LexemeCandidateDraft[]): number {
  return list.filter((candidate) => candidate.selected && !candidate.exists).length;
}

/** Есть ли выбранная строка с пустым переводом — её подсвечиваем и блокируем отправку. */
export function hasEmptyTranslation(list: LexemeCandidateDraft[]): boolean {
  return list.some(
    (candidate) => candidate.selected && !candidate.exists && !candidate.translation.trim(),
  );
}

/**
 * Тексты ошибок извлечения по коду шлюза (`llm_unavailable` и т.п.).
 *
 * Коды в интерфейсе не показываем (`DESIGN.md` §5), но по ним выбираем текст:
 * «лимит токенов» и «модель не отвечает» требуют разных действий владельца.
 */
export const EXTRACTION_ERROR_TEXTS: Record<string, string> = {
  llm_unavailable: 'Модель сейчас не отвечает. Попробуйте ещё раз через минуту.',
  llm_model_unavailable: 'Выбранная модель недоступна. Повторите — сервер попробует другую.',
  llm_budget_exceeded: 'На сегодня лимит токенов исчерпан — слова из занятия вернутся завтра.',
  llm_invalid_json: 'Модель ответила не по формату. Попробуйте ещё раз.',
  llm_paid_model_forbidden:
    'Настроена платная модель, а разрешены только бесплатные. Нужна правка настроек сервера.',
};

/** Русский текст ошибки извлечения: по коду, иначе — то, что пришло с сервера. */
export function extractionErrorText(code?: string | null, fallback?: string | null): string {
  if (code && EXTRACTION_ERROR_TEXTS[code]) return EXTRACTION_ERROR_TEXTS[code];
  const message = String(fallback ?? '').trim();
  return message || 'Слова из занятия сейчас не получились. Попробуйте ещё раз.';
}
