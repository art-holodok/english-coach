/**
 * Типы и подписи учебниковых упражнений (Мёрфи, D32, этап 10.2) — экраны
 * `/exercises` (библиотека), `/exercises/new` (разбор текста) и
 * `/exercises/:id` (прохождение и разбор).
 *
 * Повторяют контракт бэкенда (`apps/backend/src/textbook/textbook.contract.ts`,
 * `docs/areas/textbook-exercises.md`): ручки `/api/textbook-exercises*` и
 * лимиты полей.
 *
 * **Эталонов в упражнении для прохождения нет** — `GET /:id` отдаёт только
 * `segments`, а `answers`/`alternatives` приходят либо в черновике разбора
 * (`POST /parse`), либо в разборе попытки (`POST /:id/attempt`). Поэтому
 * локальной проверки на клиенте не существует: верность пропусков, число
 * верных, `percent` и эталоны считает и присылает сервер.
 *
 * Попытка отправляется **одним запросом** (`attemptId` — один на прохождение):
 * `POST /:id/attempt` идемпотентна по `attemptId`, поэтому повтор после обрыва
 * связи возвращает уже записанный разбор и не плодит строк в
 * `textbook_attempts`. Клиент не досчитывает ни верность, ни проценты.
 */

/** Вид упражнения: слова вписываются (`typing`) или берутся из банка (`bank`). */
export type TextbookKind = 'bank' | 'typing';

/** Пределы полей — как в `textbook.contract.ts` (проверяет и сервер, и поле). */
export const TEXTBOOK_TEXT_MAX = 20_000;
export const TEXTBOOK_TITLE_MAX = 200;
export const TEXTBOOK_SOURCE_MAX = 200;
export const TEXTBOOK_INSTRUCTION_MAX = 2_000;
export const TEXTBOOK_ANSWER_MAX = 200;
export const TEXTBOOK_ITEMS_MAX = 60;
export const TEXTBOOK_BLANKS_PER_ITEM_MAX = 6;
export const TEXTBOOK_BANK_MAX = 40;
export const TEXTBOOK_BANK_WORD_MAX = 80;
/** Сколько упражнений отдаёт список библиотеки (`GET /api/textbook-exercises`). */
export const TEXTBOOK_LIST_LIMIT = 100;

/** Подписи вида упражнения — бейдж в списке и в шапке упражнения. */
export const TEXTBOOK_KIND_LABELS: Record<TextbookKind, string> = {
  typing: 'Вписать',
  bank: 'Из списка слов',
};

/** Что вид упражнения значит словами — подсказка на экране прохождения. */
export const TEXTBOOK_KIND_HINTS: Record<TextbookKind, string> = {
  typing: 'Слова вписываются в пропуски с клавиатуры. Регистр и лишние пробелы не важны — ответ проверяет сервер.',
  bank:
    'Слова берутся из банка: на компьютере слово можно перетащить в пропуск, на телефоне — нажать слово, затем пропуск. Нажатие по заполненному пропуску возвращает слово в банк.',
};

/** Пункт упражнения с эталонами (черновик разбора, `POST /parse`, `GET /:id/manage`). */
export interface TextbookItem {
  id: string;
  /** Части текста: `segments.length === answers.length + 1`. */
  segments: string[];
  /** Эталоны по пропускам. */
  answers: string[];
  /** Допустимые варианты по пропускам (каждый ряд включает эталон). */
  alternatives?: string[][];
}

/** Пункт для прохождения — **без эталонов**. */
export interface TextbookItemView {
  id: string;
  segments: string[];
}

/** Черновик разбора текста моделью (`POST /parse`) — ещё не сохранён. */
export interface TextbookDraft {
  title: string;
  source: string | null;
  instruction: string | null;
  bank: string[] | null;
  items: TextbookItem[];
}

/** Деталь упражнения для прохождения (`GET /:id`). */
export interface TextbookExerciseView {
  id: number;
  title: string;
  source: string | null;
  instruction: string | null;
  kind: TextbookKind;
  bank: string[] | null;
  items: TextbookItemView[];
}

/** Деталь с эталонами (`POST /`, `PATCH /:id`, `GET /:id/manage`). */
export interface TextbookExerciseManaged extends Omit<TextbookExerciseView, 'items'> {
  items: TextbookItem[];
}

/** Строка библиотеки (`GET /api/textbook-exercises`). */
export interface TextbookSummary {
  id: number;
  title: string;
  source: string | null;
  instruction: string | null;
  kind: TextbookKind;
  itemsCount: number;
  blanksCount: number;
  attemptsCount: number;
  /** Лучший процент 0..100; `null` — попыток ещё не было. */
  bestPercent: number | null;
  lastAttemptAt: string | null;
}

/** Ответ списка (`GET /api/textbook-exercises`). */
export interface TextbookList {
  items: TextbookSummary[];
}

/** Ответ одного пропуска в разборе попытки. */
export interface TextbookBlankResult {
  index: number;
  given: string;
  correct: boolean;
  expected: string;
}

/** Разбор одного пункта: решён ли целиком и по пропускам. */
export interface TextbookItemResult {
  itemId: string;
  correct: boolean;
  answers: TextbookBlankResult[];
}

/** Ответ `POST /api/textbook-exercises/:id/attempt`. */
export interface TextbookAttemptResult {
  attemptId: string;
  correct: number;
  total: number;
  percent: number;
  items: TextbookItemResult[];
}

/** Ответы по пунктам: `itemId → массив по пропускам`. */
export type TextbookAnswerMap = Record<string, string[]>;

/** Пункт, которому хватает `segments` (и черновик, и прохождение). */
interface TextbookSegmented {
  segments: string[];
}

/** Пустой список библиотеки — дефолт `useAsyncData`. */
export function emptyTextbookList(): TextbookList {
  return { items: [] };
}

/** Вид упражнения подписью; неизвестное значение читается как «Вписать». */
export function textbookKindLabel(kind: unknown): string {
  return kind === 'bank' ? TEXTBOOK_KIND_LABELS.bank : TEXTBOOK_KIND_LABELS.typing;
}

/** Сколько пропусков в одном пункте: `segments.length - 1`. */
export function textbookBlankCount(item: TextbookSegmented): number {
  return Math.max(0, (item.segments?.length ?? 1) - 1);
}

/** Всего пропусков в упражнении. */
export function textbookBlanksTotal(items: TextbookSegmented[]): number {
  return items.reduce((sum, item) => sum + textbookBlankCount(item), 0);
}

/**
 * Номера пропусков по всему упражнению (с единицы): `numbers[itemIndex][blankIndex]`.
 * Нумерация сквозная — так один и тот же пропуск называется одинаково в
 * подписи поля, в подсказке «осталось заполнить» и в разборе.
 */
export function textbookBlankNumbers(items: TextbookSegmented[]): number[][] {
  let next = 1;
  return items.map((item) => {
    const count = textbookBlankCount(item);
    const row: number[] = [];
    for (let index = 0; index < count; index += 1) row.push(next++);
    return row;
  });
}

/** Пустые ответы под форму упражнения: `itemId → [ '', '' ]` по числу пропусков. */
export function emptyTextbookAnswers(
  items: (TextbookSegmented & { id: string })[],
): TextbookAnswerMap {
  const map: TextbookAnswerMap = {};
  for (const item of items) {
    map[item.id] = Array.from({ length: textbookBlankCount(item) }, () => '');
  }
  return map;
}

/**
 * Русское согласование числа с существительным: 1 → `one`, 2–4 → `few`, 5+ → `many`.
 * То же правило, что у счётчиков главной (`utils/today.ts`).
 */
function textbookPlural(count: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.trunc(count));
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** «5 пунктов · 8 пропусков» — счётчики упражнения в списке и в шапке. */
export function textbookCountsLabel(itemsCount: number, blanksCount: number): string {
  const items = Math.max(0, Math.trunc(itemsCount));
  const blanks = Math.max(0, Math.trunc(blanksCount));
  const itemsWord = textbookPlural(items, 'пункт', 'пункта', 'пунктов');
  const blanksWord = textbookPlural(blanks, 'пропуск', 'пропуска', 'пропусков');
  return `${items} ${itemsWord} · ${blanks} ${blanksWord}`;
}

/** Попытки упражнения словами: «2 попытки · лучший 80%» или «Ещё не проходили». */
export function textbookAttemptsLabel(
  attemptsCount: number,
  bestPercent: number | null,
): string {
  const count = Math.max(0, Math.trunc(attemptsCount));
  if (count === 0 || bestPercent === null || bestPercent === undefined) {
    return 'Ещё не проходили';
  }
  const word = textbookPlural(count, 'попытка', 'попытки', 'попыток');
  return `${count} ${word} · лучший ${Math.round(bestPercent)}%`;
}

/** Сколько пропусков ещё пусто — подсказка рядом с «Проверить». */
export function textbookRemainingLabel(count: number): string {
  const value = Math.max(0, Math.trunc(count));
  const word = textbookPlural(value, 'пропуск', 'пропуска', 'пропусков');
  return `Осталось заполнить: ${value} ${word}`;
}

/** Итог попытки заголовком: «Верно 6 из 8 · 75%». */
export function textbookResultTitle(correct: number, total: number, percent: number): string {
  return `Верно ${Math.max(0, Math.trunc(correct))} из ${Math.max(0, Math.trunc(total))} · ${Math.round(percent)}%`;
}

/**
 * Коды отказа разбора (`POST /parse`) → русский текст.
 *
 * Модель может не ответить (`503`), упереться в дневной лимит (`429`) или
 * вернуть мусор (`502`) — это не тупик: текст остаётся в поле, а кнопка
 * «Разобрать» повторяет запрос.
 */
export const TEXTBOOK_PARSE_ERROR_TEXTS: Record<string, string> = {
  llm_unavailable:
    'Модель сейчас не отвечает. Текст не потерялся — попробуйте разобрать ещё раз чуть позже.',
  llm_model_unavailable:
    'Выбранная модель недоступна. Нажмите «Повторить» — сервер попробует другую.',
  llm_budget_exceeded:
    'На сегодня лимит токенов исчерпан — разбор вернётся завтра. Текст останется в поле, его можно разобрать позже.',
  llm_invalid_json:
    'Модель не смогла разобрать текст в пункты с пропусками. Попробуйте ещё раз или вставьте текст иначе.',
  llm_paid_model_forbidden:
    'Настроена платная модель, а разрешены только бесплатные. Нужна правка настроек сервера.',
  textbook_text_empty: 'Вставьте текст упражнения.',
};

/** Русский текст ошибки разбора: по коду отказа, иначе — сообщение сервера. */
export function textbookParseErrorText(code?: string | null, fallback?: string | null): string {
  if (code && TEXTBOOK_PARSE_ERROR_TEXTS[code]) return TEXTBOOK_PARSE_ERROR_TEXTS[code];
  const message = String(fallback ?? '').trim();
  return message || 'Не удалось разобрать текст — проверьте соединение и попробуйте ещё раз.';
}

/**
 * Русский текст ошибки сохранения: сообщения сервера несут цифры и названия
 * полей («Пункт 2: пропусков не может быть больше 6»), поэтому они в приоритете.
 */
export function textbookSaveErrorText(fallback?: string | null): string {
  const message = String(fallback ?? '').trim();
  return message || 'Упражнение не сохранилось — проверьте соединение и попробуйте ещё раз.';
}

/** Русский текст ошибки отправки попытки. */
export function textbookAttemptErrorText(fallback?: string | null): string {
  const message = String(fallback ?? '').trim();
  return message || 'Проверить не получилось — проверьте соединение и попробуйте ещё раз.';
}
