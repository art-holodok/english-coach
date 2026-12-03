/**
 * Разбор формата StarDict — чистый код без сети и DOM.
 *
 * Отдельно от загрузчика (`stardict.ts`), чтобы парсер можно было проверять
 * на настоящих файлах словаря обычным Node-скриптом: `.idx`/`.syn` — это
 * бинарные форматы, и ошибка в разборе ломает поиск целиком.
 *
 * Формат (StarDict 2.4.2, см. `en-ru.ifo`):
 *   - `.idx` — записи `headword\0` + 4 байта offset + 4 байта size (big-endian),
 *     offset/size — координаты статьи в распакованном `.dict`;
 *   - `.syn` — словоформы `form\0` + 4 байта номера headword'а в `.idx`
 *     (`wielded` → `wield`, `geese` → `goose`).
 *
 * Файлы StarDict не отсортированы по байтам (`Zebra` и `abb.` стоят не там,
 * где ждёт `strcmp`), поэтому свой порядок строим один раз — по
 * (lowercase, как есть) — и ищем по нему.
 */
import { lemmaCandidates, normalizeWord } from './lookup';

const textDecoder = new TextDecoder('utf-8');

/** Всё, что нужно для поиска, после разбора файлов словаря. */
export interface Dictionary {
  bookname: string;
  /** Headword'ы в порядке файла `.idx`. */
  words: string[];
  /** Смещения статей в распакованном `.dict`. */
  offsets: Uint32Array;
  /** Длины статей в байтах. */
  sizes: Uint32Array;
  /** Порядок `words` для бинарного поиска. */
  wordOrder: Uint32Array;
  /** Словоформы из `.syn`. */
  synForms: string[];
  /** Номер headword'а в `.idx` для каждой словоформы. */
  synTargets: Uint32Array;
  /** Порядок `synForms` для бинарного поиска. */
  synOrder: Uint32Array;
  /** Распакованный `.dict`, из него режем статьи. */
  articles: Uint8Array;
}

/** Найденная статья: headword + сырой HTML (санитайз — на стороне UI). */
export interface DictionaryArticle {
  headword: string;
  html: string;
  /** Какая форма сработала: само слово, словоформа или лемма. */
  matched: string;
}

/** Четыре байта big-endian по смещению (в StarDict так хранятся offset/size). */
function readUint32(bytes: Uint8Array, at: number): number {
  return (
    (((bytes[at] ?? 0) << 24) |
      ((bytes[at + 1] ?? 0) << 16) |
      ((bytes[at + 2] ?? 0) << 8) |
      (bytes[at + 3] ?? 0)) >>>
    0
  );
}

/** Параметры из `.ifo` (`key=value` построчно). */
export function parseIfo(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) result[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return result;
}

/** `.idx`: `headword\0` + offset (4 байта big-endian) + size (4 байта big-endian). */
export function parseIndex(bytes: Uint8Array): {
  words: string[];
  offsets: Uint32Array;
  sizes: Uint32Array;
} {
  const words: string[] = [];
  const offsets: number[] = [];
  const sizes: number[] = [];

  let start = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 0) continue;

    words.push(textDecoder.decode(bytes.subarray(start, i)));

    const at = i + 1;
    offsets.push(readUint32(bytes, at));
    sizes.push(readUint32(bytes, at + 4));

    i = at + 7;
    start = i + 1;
  }

  return { words, offsets: Uint32Array.from(offsets), sizes: Uint32Array.from(sizes) };
}

/** `.syn`: `словоформа\0` + 4 байта номера headword'а (big-endian). */
export function parseSyn(bytes: Uint8Array): { forms: string[]; targets: Uint32Array } {
  const forms: string[] = [];
  const targets: number[] = [];

  let start = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 0) continue;

    forms.push(textDecoder.decode(bytes.subarray(start, i)));

    const at = i + 1;
    targets.push(readUint32(bytes, at));

    i = at + 3;
    start = i + 1;
  }

  return { forms, targets: Uint32Array.from(targets) };
}

/**
 * Порядок для бинарного поиска: сортируем номера, а не сами строки, — так
 * `values` остаётся единственной копией строк в памяти.
 */
export function buildOrder(values: string[]): Uint32Array {
  const lower = values.map((value) => value.toLowerCase());
  const index = values.map((_, i) => i);

  index.sort((a, b) => {
    const left = lower[a] ?? '';
    const right = lower[b] ?? '';
    if (left < right) return -1;
    if (left > right) return 1;
    const leftRaw = values[a] ?? '';
    const rightRaw = values[b] ?? '';
    if (leftRaw < rightRaw) return -1;
    if (leftRaw > rightRaw) return 1;
    return 0;
  });

  return Uint32Array.from(index);
}

/**
 * Бинарный поиск по порядку: `compare(value)` возвращает знак сравнения
 * значения с искомым (`< 0` — значение меньше). Массив `order` отсортирован
 * тем же компаратором, поэтому сравнение обязано быть монотонным.
 *
 * Имя не `search`: всё из `app/utils/` Nuxt автоимпортирует глобально, и
 * `search` перебивал одноимённые локальные переменные в шаблонах других
 * страниц (`pages/admin/files.vue` — `vue-tsc` падал на `:empty="search ? …"`).
 */
export function binarySearch(
  values: string[],
  order: Uint32Array,
  compare: (value: string) => number,
): number {
  let low = 0;
  let high = order.length - 1;

  while (low <= high) {
    const middle = (low + high) >> 1;
    const index = order[middle] ?? 0;
    const result = compare(values[index] ?? '');
    if (result === 0) return index;
    if (result < 0) low = middle + 1;
    else high = middle - 1;
  }

  return -1;
}

/** Собирает словарь из уже прочитанных файлов. */
export function createDictionary(parts: {
  ifo: string;
  idx: Uint8Array;
  syn: Uint8Array;
  articles: Uint8Array;
}): Dictionary {
  const parsedIfo = parseIfo(parts.ifo);
  const parsedIdx = parseIndex(parts.idx);
  const parsedSyn = parseSyn(parts.syn);

  return {
    bookname: parsedIfo.bookname || 'en-ru',
    words: parsedIdx.words,
    offsets: parsedIdx.offsets,
    sizes: parsedIdx.sizes,
    wordOrder: buildOrder(parsedIdx.words),
    synForms: parsedSyn.forms,
    synTargets: parsedSyn.targets,
    synOrder: buildOrder(parsedSyn.forms),
    articles: parts.articles,
  };
}

/** Headword по точному написанию (регистр важен), затем — без учёта регистра. */
function findHeadword(dict: Dictionary, word: string): string | null {
  const lowerWord = word.toLowerCase();

  const exact = binarySearch(dict.words, dict.wordOrder, (value) => {
    const lower = value.toLowerCase();
    if (lower < lowerWord) return -1;
    if (lower > lowerWord) return 1;
    if (value < word) return -1;
    if (value > word) return 1;
    return 0;
  });
  if (exact >= 0) return dict.words[exact] ?? null;

  const loose = binarySearch(dict.words, dict.wordOrder, (value) => {
    const lower = value.toLowerCase();
    return lower < lowerWord ? -1 : lower > lowerWord ? 1 : 0;
  });
  return loose >= 0 ? (dict.words[loose] ?? null) : null;
}

/** Headword по словоформе из `.syn` (`wielded` → `wield`, `geese` → `goose`). */
function findForm(dict: Dictionary, form: string): string | null {
  const lowerForm = form.toLowerCase();
  const index = binarySearch(dict.synForms, dict.synOrder, (value) => {
    const lower = value.toLowerCase();
    return lower < lowerForm ? -1 : lower > lowerForm ? 1 : 0;
  });
  if (index < 0) return null;

  return dict.words[dict.synTargets[index] ?? -1] ?? null;
}

/** HTML-статья для headword'а (смещение и длина — из `.idx`). */
function articleHtml(dict: Dictionary, headword: string): string | null {
  const lowerWord = headword.toLowerCase();
  const index = binarySearch(dict.words, dict.wordOrder, (value) => {
    const lower = value.toLowerCase();
    if (lower < lowerWord) return -1;
    if (lower > lowerWord) return 1;
    if (value < headword) return -1;
    if (value > headword) return 1;
    return 0;
  });
  if (index < 0) return null;

  const offset = dict.offsets[index] ?? 0;
  const size = dict.sizes[index] ?? 0;
  if (!size) return null;

  return textDecoder.decode(dict.articles.subarray(offset, offset + size));
}

/**
 * Поиск статьи: точное слово → словоформа из `.syn` → примитивная лемматизация.
 *
 * Второй проход нужен, когда флексии нет в `.syn` (словарь покрывает 168 927
 * форм, но не все): `-s/-es/-ed/-ing/-ies→-y` и удвоенная согласная.
 */
export function lookupInDictionary(dict: Dictionary, raw: string): DictionaryArticle | null {
  const word = normalizeWord(raw);
  if (!word || !/[A-Za-z]/.test(word)) return null;

  const candidates: string[] = [word];
  for (const lemma of lemmaCandidates(word)) candidates.push(lemma);

  for (const candidate of candidates) {
    const headword = findHeadword(dict, candidate) ?? findForm(dict, candidate);
    if (!headword) continue;

    const html = articleHtml(dict, headword);
    if (!html) continue;

    return { headword, html, matched: candidate };
  }

  return null;
}
