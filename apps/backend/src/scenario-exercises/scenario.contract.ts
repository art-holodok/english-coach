import { BadRequestException } from '@nestjs/common';
import {
  cleanOptionalText,
  cleanText,
  isTextbookBlankCorrect,
  normalizeTextbookAnswer,
  TEXTBOOK_ANSWER_MAX,
  TEXTBOOK_BANK_MAX,
  TEXTBOOK_BANK_WORD_MAX,
  TEXTBOOK_BLANKS_PER_ITEM_MAX,
  TEXTBOOK_SEGMENT_MAX,
} from '../textbook/textbook.contract';

/**
 * Контракт конструктора сценария упражнения (D32, этап 10.3).
 *
 * Владелец описывает методику словами — модель собирает сценарий из трёх
 * этапов на одном и том же наборе предложений (`items`):
 *  1. `bank_fill` — предложения с пропусками и банком слов (выбор/подстановка);
 *  2. `chunk_pick` — те же предложения с подсвеченными чанками-кандидатами
 *     (3–8 чанков; ученик отмечает незнакомые, по умолчанию отмечены все);
 *  3. `chunk_gap` — те же предложения, на месте отмеченных чанков пропуски;
 *     ввод чанка вручную; проверка — точное совпадение (нормализация как в
 *     `textbook.contract.ts`) ИЛИ семантическая близость через LLM
 *     (`purpose: 'chunk_grade'`, `{ close, feedback }` по образцу D26).
 *
 * Один общий `items` на все этапы — инвариант «в тех же предложениях»
 * гарантируется структурой, а не памятью модели. Каждый пункт хранит:
 *  - `segments`/`answers` — пропуски этапа `bank_fill` (`segments.length ===
 *    answers.length + 1`, как у учебникового упражнения);
 *  - `text` — полное предложение (источник чанков и контекст для словаря);
 *  - `chunks` — чанки-кандидаты с `id` (`c1..cN`), позициями `start`/`end` в
 *    `text` и переводом (перевод нужен, чтобы отмеченный чанк попал в словарь
 *    с переводом; без перевода чанк в словарь не пишется).
 *
 * Всё, что приходит от модели, проходит мягкую пост-обработку
 * (`normalizeScenarioDraft`); тело `POST /` — строгую проверку
 * (`parseStrictScenarioDraft`), ошибки — русские `400`.
 */

export const SCENARIO_TITLE_MAX = 200;
export const SCENARIO_DESCRIPTION_MAX = 4000;
export const SCENARIO_DESCRIPTION_INPUT_MAX = 4000;
export const SCENARIO_MATERIAL_MAX = 20_000;
export const SCENARIO_INSTRUCTION_MAX = 2_000;
export const SCENARIO_ITEMS_MAX = 30;
export const SCENARIO_ITEM_TEXT_MAX = 2_000;
export const SCENARIO_BLANKS_PER_ITEM_MAX = TEXTBOOK_BLANKS_PER_ITEM_MAX;
export const SCENARIO_BANK_MAX = TEXTBOOK_BANK_MAX;
export const SCENARIO_BANK_WORD_MAX = TEXTBOOK_BANK_WORD_MAX;
export const SCENARIO_ANSWER_MAX = TEXTBOOK_ANSWER_MAX;
export const SCENARIO_SEGMENT_MAX = TEXTBOOK_SEGMENT_MAX;
export const SCENARIO_CHUNK_TEXT_MAX = 120;
export const SCENARIO_CHUNK_TRANSLATION_MAX = 500;
export const SCENARIO_CHUNKS_MAX = 12;
export const SCENARIO_CHUNKS_MIN = 1;
export const SCENARIO_LIST_LIMIT = 100;

/** Этапы сценария — всегда в этом порядке. */
export type ScenarioStageType = 'bank_fill' | 'chunk_pick' | 'chunk_gap';

export const SCENARIO_STAGE_TYPES: readonly ScenarioStageType[] = [
  'bank_fill',
  'chunk_pick',
  'chunk_gap',
];

/** Описание этапа: инструкция словами; у `bank_fill` ещё и банк слов. */
export interface ScenarioStage {
  type: ScenarioStageType;
  instruction: string | null;
  bank?: string[];
}

/** Чанк-кандидат внутри предложения. */
export interface ScenarioChunk {
  id: string;
  text: string;
  translation: string | null;
  /** Позиция в `ScenarioItem.text` (начало включительно, конец — нет). */
  start: number;
  end: number;
}

/** Пункт сценария (предложение) — общий для всех трёх этапов. */
export interface ScenarioItem {
  id: string;
  /** Полное предложение — источник чанков и контекст для словаря. */
  text: string;
  /** Части предложения с пропусками `bank_fill` (`segments.length = answers.length + 1`). */
  segments: string[];
  /** Эталоны пропусков `bank_fill`. */
  answers: string[];
  /** Чанки-кандидаты (в порядке появления в тексте). */
  chunks: ScenarioChunk[];
}

/** Черновик сценария от модели (`POST /propose`) и тело `POST /`. */
export interface ScenarioDraft {
  title: string;
  description: string;
  stages: ScenarioStage[];
  items: ScenarioItem[];
}

/** Чанк в детали для прохождения — без перевода (он не нужен для отметки). */
export interface ScenarioChunkView {
  id: string;
  text: string;
  start: number;
  end: number;
}

/** Пункт для прохождения — эталоны `bank_fill` скрыты. */
export interface ScenarioItemView {
  id: string;
  text: string;
  segments: string[];
  chunks: ScenarioChunkView[];
}

/** Деталь сценария для прохождения (`GET /:id`) — без ответов. */
export interface ScenarioView {
  id: number;
  title: string;
  description: string;
  stages: ScenarioStage[];
  items: ScenarioItemView[];
}

/** Деталь сценария с эталонами (`POST /`, `GET /:id/manage`). */
export interface ScenarioManaged extends ScenarioDraft {
  id: number;
}

/** Строка списка (`GET /api/scenario-exercises`). */
export interface ScenarioSummary {
  id: number;
  title: string;
  description: string;
  stages: ScenarioStageType[];
  itemsCount: number;
  chunksCount: number;
  attemptsCount: number;
  bestPercent: number | null;
  lastAttemptAt: string | null;
}

/** Ответ списка сценариев. */
export interface ScenarioList {
  items: ScenarioSummary[];
}

/** Ответ ученика по пропускам `bank_fill`. */
export interface ScenarioBankAnswerInput {
  itemId: string;
  answers: string[];
}

/** Ответ ученика по одному выбранному чанку (`chunk_gap`). */
export interface ScenarioChunkAnswerInput {
  chunkId: string;
  answer: string;
}

/** Тело `POST /api/scenario-exercises/:id/attempt`. */
export interface ScenarioAttemptInput {
  attemptId: string;
  bankAnswers?: ScenarioBankAnswerInput[];
  /** id отмеченных незнакомых чанков; `undefined` — отмечены все (по умолчанию). */
  pickedChunks?: string[];
  chunkAnswers?: ScenarioChunkAnswerInput[];
}

/** Разбор одного пропуска `bank_fill`. */
export interface ScenarioBankBlankResult {
  index: number;
  given: string;
  correct: boolean;
  expected: string;
}

/** Разбор пункта `bank_fill`. */
export interface ScenarioBankItemResult {
  itemId: string;
  correct: boolean;
  answers: ScenarioBankBlankResult[];
}

/** Способ проверки ответа `chunk_gap`. */
export type ScenarioChunkMethod = 'exact' | 'semantic' | 'unavailable' | 'empty';

/** Разбор одного выбранного чанка (`chunk_gap`). */
export interface ScenarioChunkResult {
  chunkId: string;
  itemId: string;
  expected: string;
  given: string;
  correct: boolean;
  method: ScenarioChunkMethod;
  close: boolean;
  feedback: string;
}

/** Разбор пункта `chunk_gap` (только отмеченные чанки). */
export interface ScenarioChunkGapItemResult {
  itemId: string;
  chunks: ScenarioChunkResult[];
}

/** Разбор попытки сценария — ответ `POST /:id/attempt`. */
export interface ScenarioAttemptResult {
  attemptId: string;
  correct: number;
  total: number;
  percent: number;
  stages: {
    bank_fill: { items: ScenarioBankItemResult[] };
    chunk_pick: { pickedChunks: string[] };
    chunk_gap: {
      items: ScenarioChunkGapItemResult[];
      /**
       * `true` — хотя бы один несовпавший ответ не удалось оценить моделью:
       * он засчитан неверным с честным пояснением (деградация не 500).
       */
      semanticUnavailable: boolean;
    };
  };
}

/** Сохранённая в `stages_json` форма: этапы + общий набор предложений. */
export interface ScenarioStored {
  stages: ScenarioStage[];
  items: ScenarioItem[];
}

/** Ошибка валидации тела ручки — русский текст для экрана. */
function invalid(message: string, code = 'scenario_invalid'): never {
  throw new BadRequestException({ code, message });
}

/** Найти чанк в тексте (сначала точно, затем без регистра) и вернуть фактические границы. */
function findChunkRange(
  text: string,
  needle: string,
): { start: number; end: number; text: string } | null {
  if (!needle) return null;
  let start = text.indexOf(needle);
  if (start < 0) {
    start = text.toLowerCase().indexOf(needle.toLowerCase());
  }
  if (start < 0) return null;
  return { start, end: start + needle.length, text: text.slice(start, start + needle.length) };
}

/** Нормализация банка слов из ответа модели: массив/строка, ≤ 40 слов. */
function normalizeParsedBank(raw: unknown): string[] {
  let list: unknown[];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === 'string') list = raw.split(/[,;\n]/);
  else return [];

  const words: string[] = [];
  for (const value of list) {
    const word = cleanText(value).slice(0, SCENARIO_BANK_WORD_MAX);
    if (!word) continue;
    words.push(word);
    if (words.length >= SCENARIO_BANK_MAX) break;
  }
  return words;
}

/** Этапы из ответа модели: массив объектов или объект по ключам. */
function extractStages(raw: unknown): Record<string, Record<string, unknown>> {
  const result: Record<string, Record<string, unknown>> = {};
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const source = entry as Record<string, unknown>;
      const type = String(source.type ?? '').trim();
      if (!SCENARIO_STAGE_TYPES.includes(type as ScenarioStageType)) continue;
      if (!result[type]) result[type] = source;
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const type of SCENARIO_STAGE_TYPES) {
      const entry = (raw as Record<string, unknown>)[type];
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        result[type] = entry as Record<string, unknown>;
      }
    }
  }
  return result;
}

/** Части текста из ответа модели: массив `segments` или строка с пропусками. */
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

/** Выровнять части текста к `answersCount`: ровно `n + 1` строк. */
function alignSegments(raw: string[], answersCount: number): string[] {
  const count = Math.max(0, answersCount);
  const head = raw
    .slice(0, count)
    .map((segment) => String(segment).slice(0, SCENARIO_SEGMENT_MAX));
  while (head.length < count) head.push('');
  const tail = raw.slice(count).join('').slice(0, SCENARIO_SEGMENT_MAX);
  return [...head, tail];
}

/** Пункт ответа модели: выравнивание пропусков, текста и чанков. */
function normalizeParsedItem(
  raw: unknown,
  seenChunks: Set<string>,
  chunkBudget: { used: number },
): Omit<ScenarioItem, 'id' | 'chunks'> & { chunks: Omit<ScenarioChunk, 'id'>[] } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;

  const rawAnswers = Array.isArray(source.answers) ? source.answers : [];
  if (rawAnswers.length === 0) return null;

  const rawSegments = extractSegments(source);
  if (!rawSegments || rawSegments.every((segment) => !segment.trim())) return null;
  const segments = alignSegments(rawSegments, rawAnswers.length);

  const answers: string[] = [];
  const keptIndexes: number[] = [];
  for (let index = 0; index < rawAnswers.length; index += 1) {
    const text = cleanText(rawAnswers[index]).slice(0, SCENARIO_ANSWER_MAX);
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
  if (finalAnswers.length > SCENARIO_BLANKS_PER_ITEM_MAX) {
    finalAnswers = finalAnswers.slice(0, SCENARIO_BLANKS_PER_ITEM_MAX);
    finalSegments = [
      ...finalSegments.slice(0, SCENARIO_BLANKS_PER_ITEM_MAX),
      finalSegments.slice(SCENARIO_BLANKS_PER_ITEM_MAX).join(''),
    ];
  }

  const rawText =
    typeof source.text === 'string'
      ? cleanText(source.text)
      : typeof source.sentence === 'string'
        ? cleanText(source.sentence)
        : '';
  let text = rawText.slice(0, SCENARIO_ITEM_TEXT_MAX);
  if (!text) {
    let built = finalSegments[0] ?? '';
    for (let index = 0; index < finalAnswers.length; index += 1) {
      built += finalAnswers[index] + (finalSegments[index + 1] ?? '');
    }
    text = cleanText(built).slice(0, SCENARIO_ITEM_TEXT_MAX);
  }
  if (!text) return null;

  // Чанки: строки или объекты { text, translation }. Берём только реальные
  // подстроки предложения, без пересечений и повторов по всему сценарию.
  const rawChunks = Array.isArray(source.chunks) ? source.chunks : [];
  const candidates: Array<{ start: number; end: number; text: string; translation: string | null }> = [];
  for (const entry of rawChunks) {
    if (chunkBudget.used >= SCENARIO_CHUNKS_MAX) break;
    const textValue =
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object' && !Array.isArray(entry)
          ? (entry as Record<string, unknown>).text
          : undefined;
    const translationValue =
      entry && typeof entry === 'object' && !Array.isArray(entry)
        ? (entry as Record<string, unknown>).translation
        : undefined;
    const chunkText = cleanText(textValue).slice(0, SCENARIO_CHUNK_TEXT_MAX);
    if (!chunkText) continue;
    const key = chunkText.toLowerCase();
    if (seenChunks.has(key)) continue;
    const range = findChunkRange(text, chunkText);
    if (!range) continue;
    if (candidates.some((c) => range.start < c.end && c.start < range.end)) continue;
    candidates.push({
      start: range.start,
      end: range.end,
      text: range.text,
      translation: cleanOptionalText(translationValue, SCENARIO_CHUNK_TRANSLATION_MAX),
    });
  }

  candidates.sort((a, b) => a.start - b.start);
  const chunks: Omit<ScenarioChunk, 'id'>[] = [];
  for (const candidate of candidates) {
    const key = candidate.text.toLowerCase();
    if (seenChunks.has(key)) continue;
    if (chunks.some((c) => candidate.start < c.end && c.start < candidate.end)) continue;
    seenChunks.add(key);
    chunkBudget.used += 1;
    chunks.push(candidate);
  }

  return { text, segments: finalSegments, answers: finalAnswers, chunks };
}

/**
 * Мягкая пост-обработка ответа модели (`POST /propose`): странный, но
 * осмысленный JSON прижимается к контракту, а не роняет ручку `500`.
 * Нет ни одного валидного пункта или чанка — `null` (сервис отвечает `502`).
 */
export function normalizeScenarioDraft(raw: unknown): ScenarioDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;

  const rawItems = Array.isArray(source.items) ? source.items : [];
  const seenChunks = new Set<string>();
  const chunkBudget = { used: 0 };
  const items: ScenarioItem[] = [];

  for (const entry of rawItems) {
    if (items.length >= SCENARIO_ITEMS_MAX) break;
    const normalized = normalizeParsedItem(entry, seenChunks, chunkBudget);
    if (!normalized) continue;
    const itemChunks = normalized.chunks.map((chunk, index) => ({
      ...chunk,
      id: `pending-${items.length}-${index}`,
    }));
    items.push({
      id: `i${items.length + 1}`,
      text: normalized.text,
      segments: normalized.segments,
      answers: normalized.answers,
      chunks: itemChunks,
    });
  }
  if (items.length === 0) return null;

  // Чанки получают сквозные id `c1..cN` в порядке пунктов и позиций.
  let chunkNumber = 0;
  for (const item of items) {
    item.chunks = item.chunks.map((chunk) => ({
      ...chunk,
      id: `c${(chunkNumber += 1)}`,
    }));
  }
  if (chunkNumber < SCENARIO_CHUNKS_MIN) return null;

  const stagesRaw = extractStages(source.stages);
  const bankStage = stagesRaw.bank_fill ?? {};
  let bank = normalizeParsedBank(bankStage.bank);
  if (bank.length === 0) {
    const seen = new Set<string>();
    for (const item of items) {
      for (const answer of item.answers) {
        const word = cleanText(answer).slice(0, SCENARIO_BANK_WORD_MAX);
        if (!word) continue;
        const key = word.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        bank.push(word);
        if (bank.length >= SCENARIO_BANK_MAX) break;
      }
      if (bank.length >= SCENARIO_BANK_MAX) break;
    }
  }
  if (bank.length === 0) return null;
  bank = bank.slice(0, SCENARIO_BANK_MAX);

  const instruction = (type: ScenarioStageType): string | null =>
    cleanOptionalText(stagesRaw[type]?.instruction, SCENARIO_INSTRUCTION_MAX);

  const stages: ScenarioStage[] = [
    { type: 'bank_fill', instruction: instruction('bank_fill'), bank },
    { type: 'chunk_pick', instruction: instruction('chunk_pick') },
    { type: 'chunk_gap', instruction: instruction('chunk_gap') },
  ];

  const title =
    cleanOptionalText(source.title, SCENARIO_TITLE_MAX) ??
    (cleanOptionalText(source.description, SCENARIO_TITLE_MAX) ?? 'Сценарий упражнения');
  const description = cleanOptionalText(source.description, SCENARIO_DESCRIPTION_MAX) ?? '';

  return { title, description, stages, items };
}

/** Строгая проверка этапов тела `POST /` — ровно три этапа в каноническом порядке. */
function parseStrictStages(raw: unknown): ScenarioStage[] {
  if (!Array.isArray(raw)) invalid('stages должен быть массивом этапов');
  if (raw.length !== SCENARIO_STAGE_TYPES.length) {
    invalid('В сценарии должно быть ровно три этапа: bank_fill, chunk_pick и chunk_gap');
  }
  const byType = new Map<string, Record<string, unknown>>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      invalid('Этап сценария должен быть объектом');
    }
    const source = entry as Record<string, unknown>;
    const type = String(source.type ?? '').trim();
    if (!SCENARIO_STAGE_TYPES.includes(type as ScenarioStageType)) {
      invalid(`Неизвестный этап сценария: «${type || 'без типа'}»`);
    }
    if (byType.has(type)) invalid(`Этап ${type} указан дважды`);
    byType.set(type, source);
  }
  for (const type of SCENARIO_STAGE_TYPES) {
    if (!byType.has(type)) invalid(`В сценарии нет этапа ${type}`);
  }

  const stageOf = (type: ScenarioStageType): ScenarioStage => {
    const source = byType.get(type)!;
    const instruction = cleanOptionalText(source.instruction, SCENARIO_INSTRUCTION_MAX);
    if (source.instruction !== undefined && source.instruction !== null && typeof source.instruction !== 'string') {
      invalid(`instruction этапа ${type} должен быть строкой`);
    }
    if (type === 'bank_fill') {
      if (!Array.isArray(source.bank)) {
        invalid('У этапа bank_fill должен быть банк слов (bank)');
      }
      const bank: string[] = [];
      for (let index = 0; index < source.bank.length; index += 1) {
        const value = source.bank[index];
        if (typeof value !== 'string') invalid(`Слово ${index + 1} в банке должно быть строкой`);
        const word = cleanText(value).slice(0, SCENARIO_BANK_WORD_MAX);
        if (!word) invalid(`Слово ${index + 1} в банке пустое`);
        bank.push(word);
      }
      if (bank.length === 0) invalid('В банке этапа bank_fill должно быть хотя бы одно слово');
      if (bank.length > SCENARIO_BANK_MAX) {
        invalid(`В банке не может быть больше ${SCENARIO_BANK_MAX} слов`);
      }
      return { type, instruction, bank };
    }
    return { type, instruction };
  };

  return SCENARIO_STAGE_TYPES.map((type) => stageOf(type));
}

/**
 * Строгая проверка черновика `POST /api/scenario-exercises` (русские `400`).
 * Пересобирает канонический вид: `id` пунктов `i1..iN`, чанки `c1..cN` по
 * порядку появления, позиции `start`/`end` пересчитываются по тексту.
 */
export function parseStrictScenarioDraft(raw: unknown): ScenarioDraft {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    invalid('Черновик сценария должен быть объектом');
  }
  const source = raw as Record<string, unknown>;

  const title = cleanText(source.title).slice(0, SCENARIO_TITLE_MAX);
  if (!title) invalid('Впишите название сценария');
  if (typeof source.title === 'string' && source.title.length > SCENARIO_TITLE_MAX) {
    invalid(`Название длиннее ${SCENARIO_TITLE_MAX} символов`);
  }

  if (source.description !== undefined && source.description !== null && typeof source.description !== 'string') {
    invalid('Описание должно быть строкой');
  }
  const description = cleanText(source.description).slice(0, SCENARIO_DESCRIPTION_MAX);
  if (typeof source.description === 'string' && source.description.length > SCENARIO_DESCRIPTION_MAX) {
    invalid(`Описание длиннее ${SCENARIO_DESCRIPTION_MAX} символов`);
  }

  const stages = parseStrictStages(source.stages);

  if (!Array.isArray(source.items)) invalid('items должен быть массивом пунктов');
  if (source.items.length === 0) invalid('В сценарии должен быть хотя бы один пункт');
  if (source.items.length > SCENARIO_ITEMS_MAX) {
    invalid(`В сценарии не может быть больше ${SCENARIO_ITEMS_MAX} пунктов`);
  }

  const seenChunks = new Set<string>();
  let chunkNumber = 0;
  const items: ScenarioItem[] = source.items.map((entry, index) => {
    const number = index + 1;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      invalid(`Пункт ${number} должен быть объектом`);
    }
    const item = entry as Record<string, unknown>;

    if (typeof item.text !== 'string') invalid(`Пункт ${number}: text должен быть строкой`);
    const text = cleanText(item.text);
    if (!text) invalid(`Пункт ${number}: нужен текст предложения`);
    if (text.length > SCENARIO_ITEM_TEXT_MAX) {
      invalid(`Пункт ${number}: текст длиннее ${SCENARIO_ITEM_TEXT_MAX} символов`);
    }

    if (!Array.isArray(item.answers)) {
      invalid(`Пункт ${number}: answers должен быть массивом строк`);
    }
    if (item.answers.length === 0) invalid(`Пункт ${number}: нужен хотя бы один пропуск`);
    if (item.answers.length > SCENARIO_BLANKS_PER_ITEM_MAX) {
      invalid(`Пункт ${number}: пропусков не может быть больше ${SCENARIO_BLANKS_PER_ITEM_MAX}`);
    }
    const answers = item.answers.map((value, blankIndex) => {
      if (typeof value !== 'string') {
        invalid(`Пункт ${number}: эталон пропуска ${blankIndex + 1} должен быть строкой`);
      }
      const answer = cleanText(value).slice(0, SCENARIO_ANSWER_MAX);
      if (!answer) invalid(`Пункт ${number}: у пропуска ${blankIndex + 1} пустой эталон`);
      return answer;
    });

    if (!Array.isArray(item.segments)) {
      invalid(`Пункт ${number}: segments должен быть массивом строк`);
    }
    if (item.segments.some((segment) => typeof segment !== 'string')) {
      invalid(`Пункт ${number}: segments должен быть массивом строк`);
    }
    if (item.segments.length !== answers.length + 1) {
      invalid(
        `Пункт ${number}: частей текста (segments) должно быть на одну больше, чем пропусков (${answers.length + 1})`,
      );
    }
    const segments = item.segments.map((segment, segmentIndex) => {
      if (String(segment).length > SCENARIO_SEGMENT_MAX) {
        invalid(`Пункт ${number}: часть текста ${segmentIndex + 1} длиннее ${SCENARIO_SEGMENT_MAX} символов`);
      }
      return String(segment);
    });

    if (item.chunks !== undefined && !Array.isArray(item.chunks)) {
      invalid(`Пункт ${number}: chunks должен быть массивом чанков`);
    }
    const rawChunks = Array.isArray(item.chunks) ? item.chunks : [];
    const chunks: ScenarioChunk[] = [];
    for (const rawChunk of rawChunks) {
      if (!rawChunk || typeof rawChunk !== 'object' || Array.isArray(rawChunk)) {
        invalid(`Пункт ${number}: чанк должен быть объектом { text, translation }`);
      }
      const chunkSource = rawChunk as Record<string, unknown>;
      if (typeof chunkSource.text !== 'string') {
        invalid(`Пункт ${number}: у чанка нужен текст (text)`);
      }
      const chunkText = cleanText(chunkSource.text).slice(0, SCENARIO_CHUNK_TEXT_MAX);
      if (!chunkText) invalid(`Пункт ${number}: пустой текст чанка`);
      if (chunkSource.text.length > SCENARIO_CHUNK_TEXT_MAX) {
        invalid(`Пункт ${number}: текст чанка длиннее ${SCENARIO_CHUNK_TEXT_MAX} символов`);
      }
      if (chunkSource.translation !== undefined && chunkSource.translation !== null && typeof chunkSource.translation !== 'string') {
        invalid(`Пункт ${number}: перевод чанка должен быть строкой`);
      }
      const translation = cleanOptionalText(chunkSource.translation, SCENARIO_CHUNK_TRANSLATION_MAX);
      const key = chunkText.toLowerCase();
      if (seenChunks.has(key)) invalid(`Чанк «${chunkText}» повторяется`);
      const range = findChunkRange(text, chunkText);
      if (!range) invalid(`Пункт ${number}: чанк «${chunkText}» не найден в тексте предложения`);
      if (chunks.some((chunk) => range.start < chunk.end && chunk.start < range.end)) {
        invalid(`Пункт ${number}: чанки пересекаются («${chunkText}»)`);
      }
      if (chunkNumber >= SCENARIO_CHUNKS_MAX) {
        invalid(`Чанков не может быть больше ${SCENARIO_CHUNKS_MAX}`);
      }
      seenChunks.add(key);
      chunkNumber += 1;
      chunks.push({
        id: `c${chunkNumber}`,
        text: range.text,
        translation,
        start: range.start,
        end: range.end,
      });
    }
    chunks.sort((a, b) => a.start - b.start);
    // id чанков внутри пункта — по порядку появления в тексте.
    return {
      id: `i${number}`,
      text,
      segments,
      answers,
      chunks,
    };
  });

  // После сортировки по позициям перенумеровываем чанки сквозным `c1..cN`.
  let nextChunk = 0;
  for (const item of items) {
    item.chunks = item.chunks.map((chunk) => ({ ...chunk, id: `c${(nextChunk += 1)}` }));
  }
  if (nextChunk < SCENARIO_CHUNKS_MIN) {
    invalid('Нужен хотя бы один чанк-кандидат');
  }

  return { title, description, stages, items };
}

/** Упаковать этапы и пункты в `stages_json`. */
export function serializeScenario(stages: ScenarioStage[], items: ScenarioItem[]): string {
  return JSON.stringify({ stages, items });
}

/** Прочитать `stages_json` из БД (устойчиво к мусору); `null` — битые данные. */
export function readStoredScenario(raw: string | null | undefined): ScenarioStored | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const draft = normalizeScenarioDraft(parsed);
  if (!draft) return null;
  return { stages: draft.stages, items: draft.items };
}

/** Разбор попытки из `result_json` для повтора по `attemptId`. */
export function readStoredAttemptResult(raw: string | null | undefined): ScenarioAttemptResult | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const source = parsed as Record<string, unknown>;
    if (!source.stages || typeof source.stages !== 'object') return null;
    return parsed as ScenarioAttemptResult;
  } catch {
    return null;
  }
}

/** Точное совпадение ответа чанка с эталоном (нормализация как в 10.2). */
export function isScenarioChunkExact(given: string, expected: string): boolean {
  return isTextbookBlankCorrect(given, expected, []);
}

/** Совпадает ли ответ с эталоном пропуска `bank_fill` (та же нормализация). */
export function isScenarioBankAnswerCorrect(given: string, expected: string): boolean {
  return isTextbookBlankCorrect(given, expected, []);
}

/** Нормализованный ключ ответа — для сравнений и отладки. */
export function normalizeScenarioAnswer(value: unknown): string {
  return normalizeTextbookAnswer(value);
}
