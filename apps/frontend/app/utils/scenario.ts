/**
 * Типы и подписи конструктора сценария упражнения (D32, этап 10.3) — экраны
 * `/exercises/constructor`, `/exercises/scenario/:id`, секция «Сценарии» на
 * `/exercises` и витрина `/design`.
 *
 * Повторяют контракт бэкенда (`apps/backend/src/scenario-exercises/scenario.contract.ts`,
 * `docs/areas/scenario-exercises.md`): ручки `/api/scenario-exercises*`, лимиты
 * и формы черновика/прохождения/разбора.
 *
 * Эталонов в `GET /:id` нет: `bank_fill` отдаёт только `segments` (без
 * `answers`), чанки — id/текст/позиции (без переводов). Проверка — только на
 * сервере; один `POST /:id/attempt` на попытку с `attemptId` (идемпотентность).
 */

export type ScenarioStageType = 'bank_fill' | 'chunk_pick' | 'chunk_gap';

export const SCENARIO_STAGE_TYPES: readonly ScenarioStageType[] = [
  'bank_fill',
  'chunk_pick',
  'chunk_gap',
];

export const SCENARIO_TITLE_MAX = 200;
export const SCENARIO_DESCRIPTION_MAX = 4_000;
export const SCENARIO_MATERIAL_MAX = 20_000;
export const SCENARIO_INSTRUCTION_MAX = 2_000;
export const SCENARIO_ANSWER_MAX = 200;
export const SCENARIO_LIST_LIMIT = 100;

/** Подписи этапов — шаги прохождения и карточка списка. */
export const SCENARIO_STAGE_LABELS: Record<ScenarioStageType, string> = {
  bank_fill: 'Подстановка слов',
  chunk_pick: 'Незнакомые чанки',
  chunk_gap: 'Ввод чанков',
};

/** Короткая подсказка, что происходит на этапе. */
export const SCENARIO_STAGE_HINTS: Record<ScenarioStageType, string> = {
  bank_fill: 'Вставьте пропущенные слова из банка в предложения.',
  chunk_pick: 'Отметьте чанки, которые вы знаете плохо или не знаете.',
  chunk_gap: 'Впишите отмеченные чанки по памяти — в те же предложения.',
};

/** Этап сценария (у `bank_fill` есть банк слов). */
export interface ScenarioStage {
  type: ScenarioStageType;
  instruction: string | null;
  bank?: string[];
}

/** Чанк-кандидат с переводом (черновик, manage, предпросмотр). */
export interface ScenarioChunk {
  id: string;
  text: string;
  translation: string | null;
  start: number;
  end: number;
}

/** Чанк для прохождения — без перевода. */
export interface ScenarioChunkView {
  id: string;
  text: string;
  start: number;
  end: number;
}

/** Пункт черновика/предпросмотра/правки. */
export interface ScenarioItem {
  id: string;
  text: string;
  segments: string[];
  answers: string[];
  chunks: ScenarioChunk[];
}

/** Пункт для прохождения — без эталонов. */
export interface ScenarioItemView {
  id: string;
  text: string;
  segments: string[];
  chunks: ScenarioChunkView[];
}

/** Черновик сценария от модели (`POST /propose`). */
export interface ScenarioDraft {
  title: string;
  description: string;
  stages: ScenarioStage[];
  items: ScenarioItem[];
}

/** Сохранённый сценарий с эталонами (`POST /`, `GET /:id/manage`). */
export interface ScenarioManaged extends ScenarioDraft {
  id: number;
}

/** Деталь для прохождения (`GET /:id`). */
export interface ScenarioView {
  id: number;
  title: string;
  description: string;
  stages: ScenarioStage[];
  items: ScenarioItemView[];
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

export interface ScenarioList {
  items: ScenarioSummary[];
}

/** Разбор пропуска `bank_fill`. */
export interface ScenarioBankBlankResult {
  index: number;
  given: string;
  correct: boolean;
  expected: string;
}

export interface ScenarioBankItemResult {
  itemId: string;
  correct: boolean;
  answers: ScenarioBankBlankResult[];
}

export type ScenarioChunkMethod = 'exact' | 'semantic' | 'unavailable' | 'empty';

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

export interface ScenarioChunkGapItemResult {
  itemId: string;
  chunks: ScenarioChunkResult[];
}

export interface ScenarioAttemptResult {
  attemptId: string;
  correct: number;
  total: number;
  percent: number;
  stages: {
    bank_fill: { items: ScenarioBankItemResult[] };
    chunk_pick: { pickedChunks: string[] };
    chunk_gap: { items: ScenarioChunkGapItemResult[]; semanticUnavailable: boolean };
  };
}

export function emptyScenarioList(): ScenarioList {
  return { items: [] };
}

function scenarioPlural(count: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.trunc(count));
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** «3 этапа · 2 пункта · 4 чанка» — компактная подпись сценария. */
export function scenarioCountsLabel(itemsCount: number, chunksCount: number): string {
  const items = Math.max(0, Math.trunc(itemsCount));
  const chunks = Math.max(0, Math.trunc(chunksCount));
  const itemsWord = scenarioPlural(items, 'пункт', 'пункта', 'пунктов');
  const chunksWord = scenarioPlural(chunks, 'чанк', 'чанка', 'чанков');
  return `${items} ${itemsWord} · ${chunks} ${chunksWord}`;
}

/** «2 попытки · лучший 80%» или «Ещё не проходили». */
export function scenarioAttemptsLabel(attemptsCount: number, bestPercent: number | null): string {
  const count = Math.max(0, Math.trunc(attemptsCount));
  if (count === 0 || bestPercent === null || bestPercent === undefined) {
    return 'Ещё не проходили';
  }
  const word = scenarioPlural(count, 'попытка', 'попытки', 'попыток');
  return `${count} ${word} · лучший ${Math.round(bestPercent)}%`;
}

/** Все id чанков сценария в каноническом порядке. */
export function scenarioAllChunkIds(
  items: Array<{ chunks: Array<{ id: string }> }>,
): string[] {
  const ids: string[] = [];
  for (const item of items) {
    for (const chunk of item.chunks) ids.push(chunk.id);
  }
  return ids;
}

/** Всего чанков в сценарии. */
export function scenarioChunksTotal(items: Array<{ chunks: unknown[] }>): number {
  return items.reduce((sum, item) => sum + item.chunks.length, 0);
}

/** Эталон сценария нужного типа (или `null`). */
export function scenarioStage<T extends ScenarioStageType>(
  stages: ScenarioStage[],
  type: T,
): ScenarioStage | null {
  return stages.find((stage) => stage.type === type) ?? null;
}

/** Банк слов этапа `bank_fill` (пустой — режим ввода с клавиатуры). */
export function scenarioBank(stages: ScenarioStage[]): string[] {
  const stage = scenarioStage(stages, 'bank_fill');
  return Array.isArray(stage?.bank) ? stage.bank : [];
}

/**
 * Собрать пропуски `chunk_gap` по выбранным чанкам: в `item.text` на месте
 * каждого отмеченного чанка пропуск, соседний текст — части `segments`.
 * Возвращает `null`, если в этом предложении нечего показывать.
 */
export function scenarioChunkGap(
  item: ScenarioItemView,
  pickedChunks: string[],
): { segments: string[]; chunkIds: string[]; expected: string[] } | null {
  const picked = new Set(pickedChunks);
  const chunks = [...item.chunks]
    .filter((chunk) => picked.has(chunk.id))
    .sort((a, b) => a.start - b.start);
  if (chunks.length === 0) return null;

  const segments: string[] = [];
  const chunkIds: string[] = [];
  const expected: string[] = [];
  let cursor = 0;
  for (const chunk of chunks) {
    if (chunk.start < cursor) continue;
    segments.push(item.text.slice(cursor, chunk.start));
    chunkIds.push(chunk.id);
    expected.push(chunk.text);
    cursor = chunk.end;
  }
  segments.push(item.text.slice(cursor));
  return { segments, chunkIds, expected };
}

/** Ключ строки результата `chunk_gap` по itemId (для разбора). */
export function scenarioChunkResultsByItem(
  result: ScenarioAttemptResult,
): Map<string, ScenarioChunkResult[]> {
  const map = new Map<string, ScenarioChunkResult[]>();
  for (const item of result.stages.chunk_gap.items) map.set(item.itemId, item.chunks);
  return map;
}

/** Подпись способа проверки чанка. */
export function scenarioChunkMethodLabel(method: ScenarioChunkMethod): string {
  switch (method) {
    case 'exact':
      return 'точное совпадение';
    case 'semantic':
      return 'оценка смысла';
    case 'unavailable':
      return 'модель недоступна';
    default:
      return 'пустой ответ';
  }
}

export const SCENARIO_PROPOSE_ERROR_TEXTS: Record<string, string> = {
  llm_unavailable:
    'Модель сейчас не отвечает. Описание и материал остались на месте — нажмите «Повторить» чуть позже.',
  llm_model_unavailable:
    'Выбранная модель недоступна. Нажмите «Повторить» — сервер попробует другую.',
  llm_budget_exceeded:
    'На сегодня лимит токенов исчерпан — набор вернётся завтра. Описание и материал остались на месте.',
  llm_invalid_json:
    'Модель не смогла собрать сценарий по формату. Попробуйте ещё раз или опишите методику иначе.',
  llm_paid_model_forbidden:
    'Настроена платная модель, а разрешены только бесплатные. Нужна правка настроек сервера.',
  scenario_description_empty: 'Опишите сценарий словами.',
  scenario_material_empty: 'Добавьте материал — предложения или текст для упражнения.',
};

export function scenarioProposeErrorText(code?: string | null, fallback?: string | null): string {
  if (code && SCENARIO_PROPOSE_ERROR_TEXTS[code]) return SCENARIO_PROPOSE_ERROR_TEXTS[code];
  const message = String(fallback ?? '').trim();
  return message || 'Не удалось собрать сценарий — проверьте соединение и попробуйте ещё раз.';
}

export function scenarioSaveErrorText(fallback?: string | null): string {
  const message = String(fallback ?? '').trim();
  return message || 'Сценарий не сохранился — проверьте соединение и попробуйте ещё раз.';
}

export function scenarioAttemptErrorText(fallback?: string | null): string {
  const message = String(fallback ?? '').trim();
  return message || 'Проверить не получилось — проверьте соединение и попробуйте ещё раз.';
}

/** «Осталось заполнить: 2 пропуска» — переиспользуем подпись учебниковых. */
export function scenarioRemainingLabel(count: number): string {
  const value = Math.max(0, Math.trunc(count));
  const word = scenarioPlural(value, 'ответ', 'ответа', 'ответов');
  return `Осталось заполнить: ${value} ${word}`;
}
