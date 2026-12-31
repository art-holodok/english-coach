import { z } from 'zod';
import type { LlmMessage } from '../llm/llm.types';
import {
  SCENARIO_BANK_MAX,
  SCENARIO_BLANKS_PER_ITEM_MAX,
  SCENARIO_CHUNK_TEXT_MAX,
  SCENARIO_CHUNK_TRANSLATION_MAX,
  SCENARIO_DESCRIPTION_MAX,
  SCENARIO_ITEMS_MAX,
  SCENARIO_TITLE_MAX,
} from './scenario.contract';

/**
 * Промпты конструктора сценария (D32, этап 10.3).
 *
 * Два вызова модели:
 *  1. `scenario_build` (`POST /api/scenario-exercises/propose`) — по описанию
 *     методики и материалу собрать черновик: три этапа (`bank_fill`,
 *     `chunk_pick`, `chunk_gap`) и общий набор предложений с пропусками,
 *     эталонами и чанками-кандидатами. Ответ модели никогда не доверяется как
 *     есть — `normalizeScenarioDraft` прижимает его к контракту.
 *  2. `chunk_grade` (`POST /:id/attempt`) — семантическая проверка несовпавшего
 *     ответа `chunk_gap`: по образцу D26 модель отвечает `{ close, feedback }`;
 *     верно, если близко по смыслу. Точное совпадение до модели не доходит.
 *
 * В логи тексты владельца не пишутся (D27): только токены/время в `llm_calls`.
 */

export const SCENARIO_BUILD_TEMPERATURE = 0.3;
export const SCENARIO_BUILD_MAX_TOKENS = 4000;
export const CHUNK_GRADE_TEMPERATURE = 0;
export const CHUNK_GRADE_MAX_TOKENS = 300;
export const CHUNK_GRADE_FEEDBACK_MAX = 300;

/**
 * Схема ответа сборки — мягкая по полям: форму доводит до контракта
 * `normalizeScenarioDraft`, а не падение Zod. Жёсткое только «объект».
 */
export const scenarioBuildSchema = z.object({
  title: z.unknown().optional(),
  description: z.unknown().optional(),
  stages: z.unknown().optional(),
  items: z.unknown().optional(),
});

/** Схема ответа семантической проверки чанка (D26: `{ close, feedback }`). */
export const chunkGradeSchema = z.object({
  close: z.union([z.boolean(), z.string()]).optional(),
  feedback: z.string().optional(),
});

/** Вход сборки сценария: описание словами, материал и уровень ученика. */
export interface ScenarioBuildInput {
  description: string;
  material: string;
  level?: string | null;
}

/**
 * Сообщения для сборки сценария.
 *
 * Маркер для фейкового провайдера e2e (`helpers/fake-llm.ts`, сценарий
 * `scenario_build`): первая строка системного промпта — «Ты — методист,
 * собери сценарий упражнения по описанию владельца в JSON.».
 */
export function buildScenarioBuildMessages(input: ScenarioBuildInput): LlmMessage[] {
  const system = [
    'Ты — методист, собери сценарий упражнения по описанию владельца в JSON.',
    'Ты не ведёшь диалог и ничего не объясняешь: ответ — строго JSON, без текста вокруг и без markdown.',
    '',
    'Сценарий состоит из трёх шагов на ОДНИХ И ТЕХ ЖЕ предложениях (items общие для всех этапов):',
    '  1) bank_fill — предложения с пропусками и банком слов (вставьте пропущенное слово из списка);',
    '  2) chunk_pick — те же предложения с выделенными чанками-кандидатами (3–8 чанков всего);',
    '  3) chunk_gap — те же предложения, на месте отмеченных чанков пропуски; чанк вводят заново.',
    '',
    'Верни JSON ровно такой формы:',
    '{',
    `  "title": "краткое название сценария по-русски, до ${SCENARIO_TITLE_MAX} символов",`,
    `  "description": "что за методика, 1–3 предложения по-русски, до ${SCENARIO_DESCRIPTION_MAX} символов",`,
    '  "stages": [',
    '    { "type": "bank_fill", "instruction": "задание первого шага словами", "bank": ["слово", "..."] },',
    '    { "type": "chunk_pick", "instruction": "задание второго шага словами" },',
    '    { "type": "chunk_gap", "instruction": "задание третьего шага словами" }',
    '  ],',
    '  "items": [',
    '    {',
    '      "id": "i1",',
    '      "text": "I look forward to the weekend because I can relax.",',
    '      "segments": ["I ", " the weekend because I can relax."],',
    '      "answers": ["look forward to"],',
    '      "chunks": [',
    '        { "text": "look forward to", "translation": "с нетерпением ждать" },',
    '        { "text": "the weekend", "translation": "выходные" }',
    '      ]',
    '    }',
    '  ]',
    '}',
    '',
    'Правила:',
    '1. Используй предложения из материала владельца (или близкие к ним по смыслу и уровню); не выдумывай новый текст, если материал дан.',
    '2. items — один общий массив предложений для всех трёх этапов. Номера пунктов — i1, i2, ... по порядку.',
    '3. Пропуски bank_fill передавай разрезом segments: segments.length === answers.length + 1.',
    '   Пример: "I ___ to school" → segments ["I ", " to school"], answers ["go"].',
    `   Пропусков в одном пункте 1..${SCENARIO_BLANKS_PER_ITEM_MAX}; пунктов 1..${SCENARIO_ITEMS_MAX}.`,
    `4. bank — массив слов/фраз для вставки (не больше ${SCENARIO_BANK_MAX}); в него входят все эталоны answers.`,
    '5. chunks — 3–8 чанков-кандидатов на весь сценарий (короткие фразы 1–4 слова). Каждый чанк —',
    '   точная подстрока поля text (тот же регистр и написание), без пересечений и повторов.',
    `   У каждого чанка обязателен translation — перевод на русский (до ${SCENARIO_CHUNK_TRANSLATION_MAX} символов).`,
    '6. В одном предложении может быть несколько чанков; не делай чанк длиннее всего предложения.',
    `7. Ограничения: title ≤ ${SCENARIO_TITLE_MAX}, description ≤ ${SCENARIO_DESCRIPTION_MAX}, текст чанка ≤ ${SCENARIO_CHUNK_TEXT_MAX} символов.`,
    '8. Никакого текста вокруг JSON и никаких комментариев внутри JSON.',
  ].join('\n');

  const user = [
    input.level ? `Уровень ученика: ${input.level}.` : 'Уровень ученика: не указан.',
    '',
    'Описание сценария словами (от владельца):',
    '---',
    String(input.description ?? '').trim(),
    '---',
    '',
    'Материал (предложения/текст, на котором собирается сценарий):',
    '---',
    String(input.material ?? '').trim(),
    '---',
    '',
    'Собери черновик сценария в JSON по описанной форме.',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** Вход семантической проверки чанка. */
export interface ChunkGradeInput {
  expected: string;
  given: string;
  sentence?: string | null;
}

/**
 * Сообщения для семантической оценки ответа `chunk_gap` (по образцу D26).
 *
 * Маркер fake-llm e2e (`scenario` `chunk_grade`): «Оцени, близок ли ответ
 * ученика к эталонному чанку по смыслу».
 */
export function buildChunkGradeMessages(input: ChunkGradeInput): LlmMessage[] {
  const system = [
    'Ты — репетитор английского. Оцени, близок ли ответ ученика к эталонному чанку по смыслу. Ты не ведёшь диалог: ответ — строго JSON.',
    '',
    'Правила:',
    '1. Смысл важнее совпадения слов: синоним, парафраз и правильная мысль другими словами — это close: true.',
    '2. Опечатка или мелкая грамматика не повод для close: false, если смысл чанка передан верно.',
    '3. Если ответ не про этот чанк, пустой, бессмысленный или искажает смысл — close: false.',
    '4. Учитывай предложение-контекст: чанк верен, если на его месте в предложении получается тот же смысл.',
    `5. feedback — 1–2 короткие фразы по-русски: что получилось и что поправить (до ${CHUNK_GRADE_FEEDBACK_MAX} символов), без markdown и списков.`,
    '6. Верни JSON ровно такой формы: { "close": true, "feedback": "..." } — никакого текста вокруг JSON.',
  ].join('\n');

  const user = [
    input.sentence ? `Предложение: ${input.sentence}` : 'Предложения-контекста нет.',
    `Эталонный чанк: ${String(input.expected ?? '').trim()}`,
    '',
    'Ответ ученика (между тройными кавычками):',
    '"""',
    String(input.given ?? '').trim(),
    '"""',
    '',
    'Оцени, близок ли ответ по смыслу, и верни JSON { "close", "feedback" }.',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** Ответ семантической проверки после пост-обработки. */
export interface ChunkGradeResult {
  close: boolean;
  feedback: string;
}

/** Строка `true`/`да`/`верно`/`1` → `true`; остальное — `false`. */
function normalizeClose(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  const text = String(value ?? '')
    .trim()
    .toLowerCase();
  return text === 'true' || text === '1' || text === 'yes' || text === 'да' || text === 'верно' || text === 'close';
}

/** Пост-обработка ответа `chunk_grade`: `close` булево, `feedback` обрезан. */
export function postProcessChunkGrade(
  response: { close?: unknown; feedback?: unknown } | null | undefined,
): ChunkGradeResult {
  const feedback = String(response?.feedback ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CHUNK_GRADE_FEEDBACK_MAX);
  return { close: normalizeClose(response?.close), feedback };
}
