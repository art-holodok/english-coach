import { BadRequestException } from '@nestjs/common';

/**
 * Контракт учебниковых упражнений (Мёрфи, D32, этап 10.2).
 *
 * Упражнение — это данные владельца, а не рецепт кода: заголовок, источник
 * (например, «Murphy Unit 5»), задание словами и JSON-массив пунктов
 * (`TextbookItem`). Пункт — предложение с одним или несколькими пропусками,
 * разрезанное на части `segments` так, что `segments.length === answers.length + 1`:
 * между соседними частями стоит пропуск (эталон — `answers[i]`, допустимые
 * варианты — `alternatives[i]`).
 *
 * Здесь только чистые правила: лимиты, строгая проверка тела ручек создания/
 * правки (`parseStrict*` → русская `400`), мягкая пост-обработка ответа модели
 * (`normalizeParsedDraft` — прижимает странный JSON к контракту) и проверка
 * ответа ученика с нормализацией. Модель/БД живут в `textbook.prompt.ts` и
 * `textbook.service.ts`.
 */

/** Максимальная длина вставленного текста упражнения (символов). */
export const TEXTBOOK_TEXT_MAX = 20_000;

/** Заголовок упражнения (≤200 — колонка `textbook_exercises.title`). */
export const TEXTBOOK_TITLE_MAX = 200;

/** Источник («Murphy Unit 5») — колонка `source`. */
export const TEXTBOOK_SOURCE_MAX = 200;

/** Задание словами — колонка `instruction`. */
export const TEXTBOOK_INSTRUCTION_MAX = 2_000;

/** Максимум пунктов в упражнении (и в ответе модели). */
export const TEXTBOOK_ITEMS_MAX = 60;

/** Максимум пропусков в одном пункте. */
export const TEXTBOOK_BLANKS_PER_ITEM_MAX = 6;

/** Максимум слов в банке для перетаскивания. */
export const TEXTBOOK_BANK_MAX = 40;

/** Длина одного слова банка (банк — слова/частицы, а не предложения). */
export const TEXTBOOK_BANK_WORD_MAX = 80;

/** Идентификатор пункта внутри упражнения (`i1`, `i2`, …). */
export const TEXTBOOK_ITEM_ID_MAX = 32;

/** Эталон/ответ одного пропуска. */
export const TEXTBOOK_ANSWER_MAX = 200;

/** Одна часть текста пункта (между пропусками). */
export const TEXTBOOK_SEGMENT_MAX = 2_000;

/** Сколько упражнений отдаёт список (`GET /api/textbook-exercises`). */
export const TEXTBOOK_LIST_LIMIT = 100;

/** Вид упражнения: с банком слов (`bank`) или только ввод (`typing`). */
export type TextbookKind = 'bank' | 'typing';

/**
 * Пункт упражнения (`items_json`).
 *
 * `id` — стабильный внутри упражнения (`i1`, `i2`, …): им помечен ответ в
 * попытке. `segments` — текст до/между/после пропусков, `answers` — эталоны по
 * порядку; `alternatives` (если есть) — допустимые варианты по пропускам,
 * каждый ряд включает сам эталон.
 */
export interface TextbookItem {
  id: string;
  segments: string[];
  answers: string[];
  alternatives?: string[][];
}

/** Черновик разбора текста моделью (`POST /parse`) и то, что сохраняется. */
export interface TextbookDraft {
  title: string;
  source: string | null;
  instruction: string | null;
  bank: string[] | null;
  items: TextbookItem[];
}

/** Пункт для прохождения — **без эталонов**. */
export interface TextbookItemView {
  id: string;
  segments: string[];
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

/** Деталь упражнения с ответами (`POST /`, `PATCH /:id`, `GET /:id/manage`). */
export interface TextbookExerciseManaged extends Omit<TextbookExerciseView, 'items'> {
  items: TextbookItem[];
}

/** Строка списка (`GET /api/textbook-exercises`). */
export interface TextbookSummary {
  id: number;
  title: string;
  source: string | null;
  instruction: string | null;
  kind: TextbookKind;
  /** Сколько пунктов в упражнении. */
  itemsCount: number;
  /** Сколько всего пропусков (сумма по пунктам). */
  blanksCount: number;
  /** Сколько попыток записано. */
  attemptsCount: number;
  /** Лучший процент 0..100; `null` — попыток ещё не было. */
  bestPercent: number | null;
  /** Когда была последняя попытка (ISO); `null` — попыток не было. */
  lastAttemptAt: string | null;
}

/** Ответ списка. */
export interface TextbookList {
  items: TextbookSummary[];
}

/** Разбор одного пропуска в попытке: что ввели и что было эталоном. */
export interface TextbookBlankResult {
  index: number;
  given: string;
  correct: boolean;
  expected: string;
}

/** Разбор одного пункта: решён ли целиком и по пропускам. */
export interface TextbookItemResult {
  itemId: string;
  /** `true` — верны все пропуски пункта. */
  correct: boolean;
  answers: TextbookBlankResult[];
}

/** Ответ `POST /api/textbook-exercises/:id/attempt`. */
export interface TextbookAttemptResult {
  attemptId: string;
  /** Сколько пропусков верно во всей попытке. */
  correct: number;
  /** Сколько всего пропусков в упражнении. */
  total: number;
  percent: number;
  items: TextbookItemResult[];
}

/** Ошибка валидации тела ручки — русский текст для экрана (D27/DESIGN §5). */
function invalid(message: string, code = 'textbook_invalid'): never {
  throw new BadRequestException({ code, message });
}

/** Однострочный текст: схлопнуть пробелы и обрезать края. */
export function cleanText(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Необязательный текст с лимитом колонки: пусто/`null` → `null`. */
export function cleanOptionalText(value: unknown, limit: number): string | null {
  const text = cleanText(value).slice(0, limit);
  return text.length > 0 ? text : null;
}

/**
 * Нормализация ответа для сравнения (по контракту этапа 10.2):
 * `trim`, нижний регистр, `ё→е`, схлопывание пробелов, типографские апострофы
 * (`’`, `‘`, `ʼ`, `′`) → обычный `'`.
 */
export function normalizeTextbookAnswer(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u2018\u2019\u02BC\u2032]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е');
}

/** Вид упражнения по банку слов: непустой банк → `bank`, иначе `typing`. */
export function textbookKind(bank: string[] | null | undefined): TextbookKind {
  return Array.isArray(bank) && bank.length > 0 ? 'bank' : 'typing';
}

/**
 * Верен ли ответ пропуска: совпал с эталоном или любым допустимым вариантом
 * после нормализации. Пустой ответ — неверный (а не ошибка запроса).
 */
export function isTextbookBlankCorrect(
  given: string,
  expected: string,
  alternatives: string[] = [],
): boolean {
  const normalized = normalizeTextbookAnswer(given);
  if (!normalized) return false;

  const variants = [expected, ...alternatives]
    .map(normalizeTextbookAnswer)
    .filter((variant) => variant.length > 0);
  return variants.includes(normalized);
}

/**
 * Строгая проверка банка слов (`POST /`, `PATCH /:id`): массив строк, ≤ 40.
 * Пустой банк или `null` — режим ввода (`null`).
 */
export function parseStrictBank(raw: unknown): string[] | null {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) invalid('bank должен быть массивом слов');

  const words: string[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const value = raw[index];
    if (typeof value !== 'string') invalid(`Слово ${index + 1} в банке должно быть строкой`);
    const word = cleanText(value).slice(0, TEXTBOOK_BANK_WORD_MAX);
    if (word) words.push(word);
  }

  if (words.length > TEXTBOOK_BANK_MAX) {
    invalid(`В банке не может быть больше ${TEXTBOOK_BANK_MAX} слов`);
  }
  return words.length > 0 ? words : null;
}

/**
 * Строгая проверка пунктов (`POST /`, `PATCH /:id`).
 *
 * Идентификаторы пунктов нормализуются: `i1`, `i2`, … по порядку (присланный
 * `id` не сохраняется — он должен оставаться стабильным внутри упражнения).
 */
export function parseStrictItems(raw: unknown): TextbookItem[] {
  if (!Array.isArray(raw)) invalid('items должен быть массивом пунктов');
  if (raw.length === 0) invalid('В упражнении должен быть хотя бы один пункт');
  if (raw.length > TEXTBOOK_ITEMS_MAX) {
    invalid(`В упражнении не может быть больше ${TEXTBOOK_ITEMS_MAX} пунктов`);
  }
  return raw.map((entry, index) => parseStrictItem(entry, index + 1));
}

/** Один пункт строгой проверки; `number` — человеческий номер (с единицы). */
function parseStrictItem(raw: unknown, number: number): TextbookItem {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    invalid(`Пункт ${number} должен быть объектом`);
  }
  const source = raw as Record<string, unknown>;

  if (!Array.isArray(source.answers)) {
    invalid(`Пункт ${number}: answers должен быть массивом строк`);
  }
  if (source.answers.length === 0) {
    invalid(`Пункт ${number}: нужен хотя бы один пропуск`);
  }
  if (source.answers.length > TEXTBOOK_BLANKS_PER_ITEM_MAX) {
    invalid(
      `Пункт ${number}: пропусков не может быть больше ${TEXTBOOK_BLANKS_PER_ITEM_MAX}`,
    );
  }

  const answers = source.answers.map((value, blankIndex) => {
    if (typeof value !== 'string') {
      invalid(`Пункт ${number}: эталон пропуска ${blankIndex + 1} должен быть строкой`);
    }
    const text = cleanText(value).slice(0, TEXTBOOK_ANSWER_MAX);
    if (!text) {
      invalid(`Пункт ${number}: у пропуска ${blankIndex + 1} пустой эталон`);
    }
    return text;
  });

  if (!Array.isArray(source.segments)) {
    invalid(`Пункт ${number}: segments должен быть массивом строк`);
  }
  if (source.segments.some((segment) => typeof segment !== 'string')) {
    invalid(`Пункт ${number}: segments должен быть массивом строк`);
  }

  const segments = source.segments.map((segment) =>
    String(segment).slice(0, TEXTBOOK_SEGMENT_MAX),
  );
  if (segments.length !== answers.length + 1) {
    invalid(
      `Пункт ${number}: частей текста (segments) должно быть на одну больше, чем пропусков (${answers.length + 1})`,
    );
  }

  let alternatives: string[][] | undefined;
  if (source.alternatives !== undefined && source.alternatives !== null) {
    if (!Array.isArray(source.alternatives)) {
      invalid(`Пункт ${number}: alternatives должен быть массивом массивов строк`);
    }
    if (source.alternatives.length !== answers.length) {
      invalid(
        `Пункт ${number}: alternatives должен быть по числу пропусков (${answers.length})`,
      );
    }
    for (const row of source.alternatives) {
      if (!Array.isArray(row) || row.some((variant) => typeof variant !== 'string')) {
        invalid(`Пункт ${number}: alternatives должен быть массивом массивов строк`);
      }
    }
    alternatives = buildAlternatives(answers, source.alternatives);
  }

  const item: TextbookItem = {
    id: `i${number}`,
    segments,
    answers,
  };
  if (alternatives) item.alternatives = alternatives;
  return item;
}

/**
 * Собрать `alternatives` в каноническом виде: каждый ряд начинается с эталона,
 * пустые дубли выброшены. Если ни у одного пропуска нет доп. вариантов —
 * поле не нужно вовсе (`undefined`).
 */
function buildAlternatives(answers: string[], rawRows: unknown): string[][] | undefined {
  if (!Array.isArray(rawRows)) return undefined;

  const rows: string[][] = [];
  let hasExtra = false;

  for (let index = 0; index < answers.length; index += 1) {
    const answer = answers[index];
    const seen = new Set([normalizeTextbookAnswer(answer)]);
    const row = [answer];
    const rawRow = rawRows[index];

    if (Array.isArray(rawRow)) {
      for (const variant of rawRow) {
        const text = cleanText(variant).slice(0, TEXTBOOK_ANSWER_MAX);
        if (!text) continue;
        const key = normalizeTextbookAnswer(text);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        row.push(text);
        hasExtra = true;
      }
    }

    rows.push(row);
  }

  return hasExtra ? rows : undefined;
}

/**
 * Мягкая пост-обработка ответа модели (`POST /parse`): странный, но
 * осмысленный JSON прижимается к контракту, а не роняет ручку `500`.
 *
 * Ужимаем лишнее (пунктов ≤ 60, пропусков в пункте ≤ 6, банк ≤ 40), обрезаем
 * строки, выбрасываем пункты без эталонов, выравниваем `segments` к
 * `answers.length + 1`, перенумеровываем `id` в `i1..iN`. Нет ни одного
 * валидного пункта — `null`: сервис ответит `502 llm_invalid_json` с русским
 * текстом.
 */
export function normalizeParsedDraft(raw: unknown): TextbookDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;

  const items = normalizeParsedItems(source.items);
  if (items.length === 0) return null;

  const instruction = cleanOptionalText(source.instruction, TEXTBOOK_INSTRUCTION_MAX);
  const title =
    cleanOptionalText(source.title, TEXTBOOK_TITLE_MAX) ??
    (instruction ? instruction.slice(0, TEXTBOOK_TITLE_MAX) : null) ??
    'Упражнение из учебника';

  return {
    title,
    source: cleanOptionalText(source.source, TEXTBOOK_SOURCE_MAX),
    instruction,
    bank: normalizeParsedBank(source.bank),
    items,
  };
}

/** Пункты ответа модели: мусор пропускаем, лишние отбрасываем, id — заново. */
function normalizeParsedItems(raw: unknown): TextbookItem[] {
  if (!Array.isArray(raw)) return [];

  const items: TextbookItem[] = [];
  for (const entry of raw) {
    if (items.length >= TEXTBOOK_ITEMS_MAX) break;
    const normalized = normalizeParsedItem(entry);
    if (!normalized) continue;
    items.push({ id: `i${items.length + 1}`, ...normalized });
  }
  return items;
}

/** Один пункт ответа модели: выравнивание пропусков, текста и альтернатив. */
function normalizeParsedItem(raw: unknown): Omit<TextbookItem, 'id'> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;

  const rawAnswers = Array.isArray(source.answers) ? source.answers : [];
  if (rawAnswers.length === 0) return null;

  const rawSegments = extractSegments(source);
  if (!rawSegments || rawSegments.every((segment) => !segment.trim())) return null;

  // Сначала выравниваем текст под все пропуски модели: n ответов → n + 1 частей.
  const segments = alignSegments(rawSegments, rawAnswers.length);

  // Пустой эталон — не пропуск: склеиваем соседние части текста, как будто
  // пропуска не было (модель иногда оставляет «дырку» без ответа).
  const answers: string[] = [];
  const keptIndexes: number[] = [];
  for (let index = 0; index < rawAnswers.length; index += 1) {
    const text = cleanText(rawAnswers[index]).slice(0, TEXTBOOK_ANSWER_MAX);
    if (!text) continue;
    answers.push(text);
    keptIndexes.push(index);
  }
  if (answers.length === 0) return null;

  const keptSegments: string[] = [];
  let carry = segments[0];
  let nextKept = 0;
  for (let index = 0; index < rawAnswers.length; index += 1) {
    if (nextKept < keptIndexes.length && keptIndexes[nextKept] === index) {
      keptSegments.push(carry);
      carry = segments[index + 1];
      nextKept += 1;
    } else {
      carry += segments[index + 1];
    }
  }
  keptSegments.push(carry);

  let finalAnswers = answers;
  let finalSegments = keptSegments;
  if (finalAnswers.length > TEXTBOOK_BLANKS_PER_ITEM_MAX) {
    finalAnswers = finalAnswers.slice(0, TEXTBOOK_BLANKS_PER_ITEM_MAX);
    finalSegments = [
      ...finalSegments.slice(0, TEXTBOOK_BLANKS_PER_ITEM_MAX),
      finalSegments.slice(TEXTBOOK_BLANKS_PER_ITEM_MAX).join(''),
    ];
  }

  const rawAlternatives = Array.isArray(source.alternatives) ? source.alternatives : null;
  const alternativeRows = rawAlternatives
    ? keptIndexes.slice(0, finalAnswers.length).map((index) => rawAlternatives[index])
    : undefined;
  const alternatives = alternativeRows
    ? buildAlternatives(finalAnswers, alternativeRows)
    : undefined;

  const item: Omit<TextbookItem, 'id'> = {
    segments: finalSegments,
    answers: finalAnswers,
  };
  if (alternatives) item.alternatives = alternatives;
  return item;
}

/**
 * Части текста из ответа модели: массив `segments`, либо строка с пропусками
 * (`text`/`sentence`/`segments` с `___`, `[]`, `()`). `null` — текста нет.
 */
function extractSegments(source: Record<string, unknown>): string[] | null {
  const rawSegments = source.segments;
  if (Array.isArray(rawSegments)) {
    return rawSegments.map((segment) =>
      segment === null || segment === undefined ? '' : String(segment),
    );
  }

  const text =
    typeof rawSegments === 'string'
      ? rawSegments
      : typeof source.text === 'string'
        ? source.text
        : typeof source.sentence === 'string'
          ? source.sentence
          : '';
  if (!text) return null;
  if (!/(?:_{2,}|\[\s*\]|\(\s*\))/.test(text)) return null;
  return text.split(/(?:_{2,}|\[\s*\]|\(\s*\))/);
}

/** Выровнять части текста к `answersCount`: ровно `n + 1` строк (лишнее — в хвост). */
function alignSegments(raw: string[], answersCount: number): string[] {
  const count = Math.max(0, answersCount);
  const head = raw.slice(0, count).map((segment) => String(segment).slice(0, TEXTBOOK_SEGMENT_MAX));
  while (head.length < count) head.push('');
  const tail = raw.slice(count).join('').slice(0, TEXTBOOK_SEGMENT_MAX);
  return [...head, tail];
}

/** Банк слов из ответа модели: массив, строка через запятую/перенос, ≤ 40 слов. */
function normalizeParsedBank(raw: unknown): string[] | null {
  let list: unknown[];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === 'string') list = raw.split(/[,;\n]/);
  else return null;

  const words: string[] = [];
  for (const value of list) {
    const word = cleanText(value).slice(0, TEXTBOOK_BANK_WORD_MAX);
    if (!word) continue;
    words.push(word);
    if (words.length >= TEXTBOOK_BANK_MAX) break;
  }
  return words.length > 0 ? words : null;
}

/**
 * Чтение `items_json` из БД: устойчиво к мусору (ручная правка/старая версия).
 * Битые пункты выпадают, id всегда `i1..iN` по порядку — идемпотентно к тому,
 * что записала валидация.
 */
export function readStoredItems(raw: string | null | undefined): TextbookItem[] {
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const items: TextbookItem[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const source = entry as Record<string, unknown>;

    if (!Array.isArray(source.segments) || !Array.isArray(source.answers)) continue;
    if (source.answers.length === 0) continue;

    const answers = source.answers.map((value) => cleanText(value).slice(0, TEXTBOOK_ANSWER_MAX));
    if (answers.some((answer) => !answer)) continue;

    const segments = source.segments.map((value) =>
      String(value ?? '').slice(0, TEXTBOOK_SEGMENT_MAX),
    );
    if (segments.length !== answers.length + 1) continue;

    const item: TextbookItem = { id: `i${items.length + 1}`, segments, answers };

    if (Array.isArray(source.alternatives) && source.alternatives.length === answers.length) {
      const rows = source.alternatives.map((row) =>
        Array.isArray(row)
          ? row.map((variant) => cleanText(variant).slice(0, TEXTBOOK_ANSWER_MAX)).filter(Boolean)
          : [],
      );
      if (rows.some((row) => row.length > 0)) {
        // Каждый ряд альтернатив включает эталон (контракт `TextbookItem`).
        item.alternatives = rows.map((row, index) => {
          const seen = new Set([normalizeTextbookAnswer(answers[index])]);
          const merged = [answers[index]];
          for (const variant of row) {
            const key = normalizeTextbookAnswer(variant);
            if (!key || seen.has(key)) continue;
            seen.add(key);
            merged.push(variant);
          }
          return merged;
        });
      }
    }

    items.push(item);
  }

  return items;
}

/** Чтение `bank_json` из БД: массив слов ≤ 40 или `null` (режим ввода). */
export function readStoredBank(raw: string | null | undefined): string[] | null {
  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;

  const words = parsed
    .map((value) => cleanText(value).slice(0, TEXTBOOK_BANK_WORD_MAX))
    .filter((word) => word.length > 0)
    .slice(0, TEXTBOOK_BANK_MAX);
  return words.length > 0 ? words : null;
}

/** Чтение разбора попытки из `answers_json` (для повтора по `attemptId`). */
export function readStoredAttemptItems(raw: string | null | undefined): TextbookItemResult[] {
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const items: TextbookItemResult[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const source = entry as Record<string, unknown>;
    const itemId = typeof source.itemId === 'string' ? source.itemId : '';
    if (!itemId) continue;

    const rawAnswers = Array.isArray(source.answers) ? source.answers : [];
    const answers: TextbookBlankResult[] = [];
    for (const blank of rawAnswers) {
      if (!blank || typeof blank !== 'object' || Array.isArray(blank)) continue;
      const row = blank as Record<string, unknown>;
      answers.push({
        index: Number(row.index ?? answers.length),
        given: String(row.given ?? ''),
        correct: row.correct === true,
        expected: String(row.expected ?? ''),
      });
    }

    items.push({ itemId, correct: source.correct === true, answers });
  }
  return items;
}
