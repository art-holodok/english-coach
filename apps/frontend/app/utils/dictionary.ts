/**
 * Подписи и пределы раздела «Словарь» (`/dictionary`).
 *
 * Один источник слов для строки слова, бейджа статуса, фильтров и формы: если
 * подпись статуса нужна в двух местах (список и витрина `/design`), она берётся
 * отсюда, а не пишется в шаблоне заново.
 *
 * Пределы совпадают с серверными (`apps/backend/src/lexemes/dto/*`): клиент не
 * даёт отправить заведомо неверное значение, сервер всё равно перепроверит.
 */
import type { Lexeme, LexemeSource, LexemeStatus } from '~/utils/lexemes';

/** Подпись статуса — в списке и в фильтре. */
export const LEXEME_STATUS_LABELS: Record<LexemeStatus, string> = {
  new: 'Новое',
  learning: 'В повторении',
  mature: 'Освоено',
};

/**
 * Цвет роли для бейджа: `info` — ещё не спрашивали, `warning` — в работе,
 * `success` — интервал дошёл до зрелого. Это смысловая подсказка, а не акцент
 * экрана: единственный `primary` остаётся у главного действия.
 */
export const LEXEME_STATUS_COLORS: Record<LexemeStatus, 'info' | 'warning' | 'success'> = {
  new: 'info',
  learning: 'warning',
  mature: 'success',
};

/** Иконка статуса — для бейджа и пустых состояний. */
export const LEXEME_STATUS_ICONS: Record<LexemeStatus, string> = {
  new: 'i-lucide-sparkles',
  learning: 'i-lucide-refresh-cw',
  mature: 'i-lucide-circle-check',
};

/** Подпись источника: «Книга: …» или «Вручную». */
export function lexemeSourceLabel(lexeme: Pick<Lexeme, 'source' | 'bookTitle'>): string {
  if (lexeme.source === 'manual') return 'Вручную';
  return lexeme.bookTitle ? `Книга: ${lexeme.bookTitle}` : 'Из книги';
}

/** Подпись источника для фильтра. */
export const LEXEME_SOURCE_LABELS: Record<LexemeSource, string> = {
  book: 'Из книги',
  manual: 'Вручную',
};

/** Пределы полей (совпадают с серверными). */
export const LEXEME_TEXT_MAX = 120;
export const LEXEME_TRANSLATION_MAX = 400;
export const LEXEME_CONTEXT_MAX = 400;

/** Порог «освоенного» слова — подпись в детали строки. */
export const LEXEME_MATURE_INTERVAL_DAYS = 21;

/** Сколько последних оценок показываем в детали строки. */
export const LEXEME_RECENT_REVIEWS = 5;

/** Значения фильтра статуса: `all` — без фильтра. */
export type StatusFilter = LexemeStatus | 'all';
/** Значения фильтра источника: `all` — без фильтра. */
export type SourceFilter = LexemeSource | 'all';
/** Сортировка списка (как на сервере). */
export type SortKey = 'created' | 'alpha' | 'due';

/** Пункты селекта статуса. */
export const LEXEME_STATUS_FILTER_ITEMS = [
  { label: 'Все статусы', value: 'all' },
  { label: LEXEME_STATUS_LABELS.new, value: 'new' },
  { label: LEXEME_STATUS_LABELS.learning, value: 'learning' },
  { label: LEXEME_STATUS_LABELS.mature, value: 'mature' },
];

/** Пункты селекта источника. */
export const LEXEME_SOURCE_FILTER_ITEMS = [
  { label: 'Все источники', value: 'all' },
  { label: LEXEME_SOURCE_LABELS.book, value: 'book' },
  { label: LEXEME_SOURCE_LABELS.manual, value: 'manual' },
];

/** Пункты селекта сортировки. */
export const LEXEME_SORT_ITEMS = [
  { label: 'Свежие сверху', value: 'created' },
  { label: 'По алфавиту', value: 'alpha' },
  { label: 'По сроку повторения', value: 'due' },
];

/** Сколько слов тянем за раз (совпадает с максимумом API). */
export const LEXEME_PAGE_LIMIT = 200;

/** Задержка поиска: поле не дёргает API на каждую букву. */
export const LEXEME_SEARCH_DEBOUNCE_MS = 250;

/** Проверка значений из URL: в query может прийти что угодно. */
export function parseStatusFilter(value: unknown): StatusFilter {
  return value === 'new' || value === 'learning' || value === 'mature' ? value : 'all';
}

export function parseSourceFilter(value: unknown): SourceFilter {
  return value === 'book' || value === 'manual' ? value : 'all';
}

export function parseSortKey(value: unknown): SortKey {
  return value === 'alpha' || value === 'due' ? value : 'created';
}
