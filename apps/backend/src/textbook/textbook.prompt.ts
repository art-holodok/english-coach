import { z } from 'zod';
import type { LlmMessage } from '../llm/llm.types';
import {
  TEXTBOOK_BANK_MAX,
  TEXTBOOK_BLANKS_PER_ITEM_MAX,
  TEXTBOOK_INSTRUCTION_MAX,
  TEXTBOOK_ITEMS_MAX,
  TEXTBOOK_SOURCE_MAX,
  TEXTBOOK_TITLE_MAX,
} from './textbook.contract';

/**
 * Промпт разбора текста учебникового упражнения (`POST /api/textbook-exercises/parse`).
 *
 * Один короткий структурированный вызов: модель получает вставленный владельцем
 * текст из Мёрфи (инструкция, пункты с пропусками, иногда ключ ответов и банк
 * слов) и возвращает строгий JSON — заголовок, источник, задание, банк и пункты
 * с пропусками. Текст — произвольный, поэтому модель не «решает» его, а
 * **разбирает**: если в тексте есть ключ, берёт эталоны оттуда; если нет —
 * решает сама; банк слов выносит в `bank`.
 *
 * Ответ модели никогда не доверяется как есть: `normalizeParsedDraft`
 * (`textbook.contract.ts`) прижимает его к контракту (лимиты, выравнивание
 * `segments`, непустые эталоны). Модель — «мозг программы»
 * (`settings.llm.brain`, purpose `textbook_parse`).
 *
 * В логи текст упражнения не пишется (D27): free-модели могут логировать
 * промпты, а в `llm_calls` уходят только токены/время.
 */

/** Температура низкая: это извлечение и разбор, а не творчество. */
export const TEXTBOOK_PARSE_TEMPERATURE = 0.2;

/**
 * Сколько токенов просим: до 60 пунктов с текстом и эталонами. Упражнение
 * Мёрфи обычно 10–25 пунктов; запас покрывает длинные серии.
 */
export const TEXTBOOK_PARSE_MAX_TOKENS = 4000;

/**
 * Схема ответа модели — мягкая по полям (всё `unknown`): форму ответа доводит до
 * контракта `normalizeParsedDraft`, а не падение Zod. Жёсткой остаётся только
 * «на верхнем уровне объект».
 */
export const textbookParseSchema = z.object({
  title: z.unknown().optional(),
  source: z.unknown().optional(),
  instruction: z.unknown().optional(),
  bank: z.unknown().optional(),
  items: z.unknown().optional(),
});

/**
 * Сообщения для модели: инструкция «как разбирать» + сам текст упражнения.
 *
 * Первая строка системного промпта — узнаваемый маркер для фейкового
 * провайдера e2e (`e2e/tests/helpers/fake-llm.ts`, сценарий `textbook_parse`):
 * «Ты — методист, разбери текст упражнения английской грамматики в JSON».
 */
export function buildTextbookParseMessages(text: string): LlmMessage[] {
  const system = [
    'Ты — методист, разбери текст упражнения английской грамматики в JSON.',
    'Ты не ведёшь диалог и ничего не объясняешь: ответ — строго JSON, без текста вокруг и без markdown.',
    '',
    'Верни JSON ровно такой формы:',
    '{',
    `  "title": "краткое название упражнения по-русски, до ${TEXTBOOK_TITLE_MAX} символов",`,
    '  "source": "источник, например Murphy Unit 5, или null",',
    `  "instruction": "задание словами, как в учебнике, до ${TEXTBOOK_INSTRUCTION_MAX} символов, или null",`,
    '  "bank": ["слова для перетаскивания"] или null,',
    '  "items": [',
    '    {',
    '      "id": "i1",',
    '      "segments": ["I ", " to school every day."],',
    '      "answers": ["go"],',
    '      "alternatives": [["go", "goes"]]',
    '    }',
    '  ]',
    '}',
    '',
    'Правила:',
    '1. Каждый пункт items — одно предложение (или короткий контекст) с одним или несколькими пропусками.',
    `2. Пропуски передавай разрезом segments: segments.length === answers.length + 1.`,
    '   Пример: "I ___ to school" → segments ["I ", " to school"], answers ["go"].',
    '   Текст между пропусками не теряй; знаки препинания и пробелы оставляй в segments.',
    '3. answers[i] — эталон i-го пропуска: слово, форма глагола, предлог или артикль.',
    '   Если в тексте есть ключ ответов — бери эталоны из него; если ключа нет — реши сам.',
    '4. alternatives — необязательное поле: массив по пропускам, alternatives[i] — допустимые варианты',
    '   ответа для i-го пропуска (включая эталон). Не добавляй поле, если вариантов нет.',
    `5. Если в тексте есть банк слов (список слов для вставки) — вынеси его слова в bank (массив строк, до ${TEXTBOOK_BANK_MAX});`,
    '   если банка нет — "bank": null. Эталоны ответов должны быть в answers и в режиме банка.',
    `6. Ограничения: пунктов 1..${TEXTBOOK_ITEMS_MAX}, пропусков в одном пункте 1..${TEXTBOOK_BLANKS_PER_ITEM_MAX}.`,
    `   title ≤ ${TEXTBOOK_TITLE_MAX}, source ≤ ${TEXTBOOK_SOURCE_MAX}, instruction ≤ ${TEXTBOOK_INSTRUCTION_MAX} символов.`,
    '7. Никакого текста вокруг JSON и никаких комментариев внутри JSON.',
  ].join('\n');

  const user = [
    'Текст упражнения из учебника:',
    '---',
    String(text ?? '').trim(),
    '---',
    'Разбери его в JSON по описанной форме.',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
