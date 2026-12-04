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
