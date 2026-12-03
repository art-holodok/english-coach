/**
 * Чистые функции для «слова в контексте»: нормализация выделения, контекст
 * (предложение вокруг слова) и примитивная лемматизация.
 *
 * Здесь нет ни DOM, ни сети: всё это проверяется отдельно и одинаково работает
 * в читалке (`pages/reading/[id].vue`), в поповере и на витрине `/design`.
 */

/** Состояние поиска слова в словаре — для поповера перевода. */
export type WordLookupState = 'loading' | 'found' | 'notfound' | 'error';

/**
 * Что приходит в читалку при выборе слова/фразы.
 *
 * `offset` — позиция в тексте главы в символах (уходит на бэкенд как
 * `sourceOffset`), `sentence` — предложение вокруг выделения (`context`).
 */
export interface WordPick {
  /** Выделенный текст в нормализованном виде (слово или фраза). */
  word: string;
  /** Предложение вокруг выделения (не длиннее `CONTEXT_MAX_CHARS`). */
  sentence: string;
  /** Смещение начала выделения в тексте главы, в символах. */
  offset: number;
  /** Где на экране выделение — к нему привязывается поповер. */
  rect: DOMRect;
  /** Выделена фраза (а не тап по одному слову). */
  phrase: boolean;
}

/** Максимальная длина контекста-предложения (в символах). */
export const CONTEXT_MAX_CHARS = 400;

/**
 * Сокращения, после которых точка НЕ заканчивает предложение.
 *
 * Список намеренно короткий и практичный: полноценный NLP здесь не нужен, а
 * ошибки стоят дорого — «Mr.» посреди предложения не должен обрезать контекст.
 * Сравнение — по строчными буквами и без хвостовой точки.
 */
const ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'st',
  'jr',
  'sr',
  'vs',
  'etc',
  'eg',
  'ie',
  'e.g',
  'i.e',
  'cf',
  'al',
  'fig',
  'no',
  'vol',
  'ch',
  'pp',
  'p',
  'inc',
  'ltd',
  'co',
  'u.s',
  'u.k',
  'd.c',
  'a.m',
  'p.m',
]);

/** Слово начинается/продолжается этими символами (апостроф и дефис — внутри). */
const WORD_CHAR = /[0-9A-Za-z'’\-]/;

/** Обрезка выделения: кавычки, скобки и знаки по краям — не часть слова/фразы. */
const EDGE_CHARS = ' \t\n\r.,;:!?"\'“”„«»()[]{}—–…·';

const isEdgeChar = (char: string) => EDGE_CHARS.includes(char);

/**
 * Нормализует выделение до «того, что ищем в словаре».
 *
 * Слово или фраза: схлопываем пробелы и снимаем кавычки/знаки по краям.
 * Внутренние апострофы и дефисы остаются — по ним словарь и различает статьи.
 */
export function normalizeWord(raw: string): string {
  const collapsed = (raw || '').replace(/\s+/g, ' ').trim();

  let start = 0;
  let end = collapsed.length;
  while (start < end && isEdgeChar(collapsed.charAt(start))) start += 1;
  while (end > start && isEdgeChar(collapsed.charAt(end - 1))) end -= 1;

  return collapsed.slice(start, end);
}

/**
 * Слово по позиции в тексте: расширяемся влево-вправо по «словесным» символам.
 *
 * `index` — позиция внутри слова или сразу за ним (как ставит браузерный caret).
 * Возвращает нормализованное слово и его границы, чтобы посчитать смещение.
 */
export function extractWordAt(
  text: string,
  index: number,
): { word: string; start: number; end: number } | null {
  if (!text) return null;

  let at = Math.min(Math.max(0, index), text.length - 1);
  // Каретка часто встаёт сразу после слова — тогда шагаем на символ назад.
  if (!WORD_CHAR.test(text.charAt(at)) && at > 0 && WORD_CHAR.test(text.charAt(at - 1))) at -= 1;
  if (!WORD_CHAR.test(text.charAt(at))) return null;

  let start = at;
  while (start > 0 && WORD_CHAR.test(text.charAt(start - 1))) start -= 1;
  let end = at + 1;
  while (end < text.length && WORD_CHAR.test(text.charAt(end))) end += 1;

  const raw = text.slice(start, end);
  const word = normalizeWord(raw);
  if (!/[A-Za-z]/.test(word)) return null;

  // Границы уточняем по нормализованному слову (снятые кавычки/точки не входят).
  const lead = raw.indexOf(word);
  const trimmedStart = start + Math.max(0, lead);

  return { word, start: trimmedStart, end: trimmedStart + word.length };
}

/**
 * Точка/восклицание/вопрос заканчивают предложение?
 *
 * Точка — не всегда: сокращения (`Mr.`, `e.g.`), инициалы (`J.`) и нумерация
 * (`3.`) предложение не закрывают. Перевод строки — всегда граница (конец
 * абзаца), поэтому контекст не «перетекает» в соседний абзац.
 */
function isSentenceEnd(text: string, index: number): boolean {
  const char = text.charAt(index);
  if (char === '\n') return true;
  if (!'.!?…'.includes(char || '')) return false;

  const next = text.charAt(index + 1);
  if (next && !/[\s"'”’»)…]/.test(next)) return false;
  if (char !== '.') return true;

  const before = text.slice(Math.max(0, index - 16), index);
  const token = /([A-Za-z][A-Za-z.]*|\d+)$/.exec(before)?.[1]?.toLowerCase();
  if (!token) return true;
  if (ABBREVIATIONS.has(token.replace(/\.+$/, ''))) return false;
  if (/^\d+$/.test(token)) return false; // «3.» — нумерация, а не конец фразы
  if (token.replace(/\./g, '').length === 1) return false; // инициалы: «J.»
  return true;
}

/**
 * Предложение вокруг выделения — контекст для словаря (`lexemes.context`).
 *
 * Границы: `.`, `!`, `?`, перевод строки (конец абзаца). Длинное предложение
 * подрезается до `CONTEXT_MAX_CHARS` по границам слов, обрезка помечается «…»:
 * в словаре нужен читаемый кусок, а не 2000 символов.
 */
export function sentenceAt(
  text: string,
  start: number,
  end: number,
  max: number = CONTEXT_MAX_CHARS,
): string {
  if (!text) return '';

  const from = Math.max(0, Math.min(start, text.length));
  const to = Math.max(from, Math.min(end, text.length));

  let left = 0;
  for (let i = from - 1; i >= 0; i--) {
    if (isSentenceEnd(text, i)) {
      left = i + 1;
      break;
    }
  }

  let right = text.length;
  for (let i = Math.max(to, from); i < text.length; i++) {
    if (isSentenceEnd(text, i)) {
      right = i + 1;
      // Закрывающая кавычка после точки/восклицания — часть этого же предложения.
      while (right < text.length && '"”’»)'.includes(text.charAt(right))) right += 1;
      break;
    }
  }

  let windowStart = left;
  let windowEnd = right;

  if (windowEnd - windowStart > max) {
    const wordLength = Math.max(1, Math.min(to - from, max));
    windowStart = Math.max(left, from - Math.floor((max - wordLength) / 2));
    windowEnd = Math.min(right, windowStart + max);
    if (windowEnd - windowStart < max) windowStart = Math.max(left, windowEnd - max);

    // Не режем слова: сдвигаем края к ближайшему пробелу внутрь окна.
    if (windowStart > left) {
      const space = text.indexOf(' ', windowStart);
      if (space >= 0 && space < from) windowStart = space + 1;
    }
    if (windowEnd < right) {
      const space = text.lastIndexOf(' ', windowEnd);
      if (space > to) windowEnd = space;
    }
  }

  const body = text
    .slice(windowStart, windowEnd)
    .replace(/\s+/g, ' ')
    .trim()
    // Кавычка от предыдущего предложения ("…конец." Следующее) в контекст не нужна.
    .replace(/^[”’»]+/, '')
    .replace(/[“„«]+$/, '')
    .trim();
  if (!body) return '';

  const prefix = windowStart > left ? '…' : '';
  const suffix = windowEnd < right ? '…' : '';

  return `${prefix}${body}${suffix}`;
}

/**
 * Кандидаты-леммы для второго прохода поиска по словарю.
 *
 * Точная словоформа ищется через `.syn` (там 168 927 форм), поэтому сюда
 * попадают только те случаи, когда формы в словаре нет: правильные флексии,
 * которых не оказалось в индексе. Порядок — от самого вероятного к редкому.
 */
export function lemmaCandidates(word: string): string[] {
  const value = word.toLowerCase();
  const out: string[] = [];
  const push = (candidate: string) => {
    if (candidate && candidate.length > 1 && candidate !== value && !out.includes(candidate)) {
      out.push(candidate);
    }
  };

  // Множественное число и 3-е лицо: geese → нет правила, но boxes/studies — есть.
  if (value.endsWith('ies')) push(`${value.slice(0, -3)}y`);
  if (value.endsWith('ves')) {
    push(`${value.slice(0, -3)}f`); // wolves → wolf
    push(`${value.slice(0, -3)}fe`); // knives → knife
  }
  if (value.endsWith('es')) push(value.slice(0, -2));
  if (value.endsWith('s') && !value.endsWith('ss')) push(value.slice(0, -1));

  // Прошедшее время и причастия.
  if (value.endsWith('ied')) push(`${value.slice(0, -3)}y`);
  if (value.endsWith('ed')) {
    push(value.slice(0, -2));
    push(value.slice(0, -1)); // hoped → hope
  }

  // Длительная форма.
  if (value.endsWith('ing')) {
    push(value.slice(0, -3));
    push(`${value.slice(0, -3)}e`); // making → make
  }

  // Удвоенная согласная перед суффиксом: running → run, stopped → stop.
  for (const candidate of [...out]) {
    if (/([b-df-hj-np-tv-z])\1$/.test(candidate)) push(candidate.slice(0, -1));
  }

  return out;
}
