import type { LlmMessage } from '../llm/llm.types';

/**
 * Промпт извлечения лексики из занятия (`POST /api/sessions/:id/lexeme-candidates`).
 *
 * Один короткий вызов на занятие: бесплатные модели отвечают медленно и часто
 * шумят, поэтому промпт просит **строгий JSON**, ограничивает число кандидатов и
 * прямо говорит, что брать: слова и чанки 2–4 слова, которые ученику уровня B1+
 * стоит выучить. Контекст (предложение из диалога) у модели **не спрашиваем**:
 * она его придумывает, а нам нужно реальное предложение — его находит
 * `ChatLexemeExtractionService` в тексте занятия.
 *
 * Текст занятия уходит только в модель: в логи он не попадает (free-модели
 * могут логировать промпты — D27), в `llm_calls` пишутся лишь токены и `ms`.
 */

/** Сколько токенов просим: один короткий JSON, не эссе. */
export const EXTRACT_MAX_TOKENS = 800;

/**
 * Сколько символов диалога уходит в модель.
 *
 * Длинное занятие (15–20 реплик) целиком в контекст free-модели не влезает:
 * режем по хвосту, приоритет — репликам ученика (см. `buildDialogueText`).
 */
export const EXTRACT_INPUT_MAX = 12_000;

/** Потолок кандидатов: больше за один раз всё равно не отобрать осмысленно. */
export const EXTRACT_CANDIDATES_MAX = 10;

/** Пределы полей — те же, что у ручного слова (`POST /api/lexemes`). */
export const EXTRACT_TEXT_MAX = 120;
export const EXTRACT_TRANSLATION_MAX = 400;
export const EXTRACT_CONTEXT_MAX = 400;

/** Сколько слов может быть в чанке: слово или фраза 2–4 слова. */
export const EXTRACT_CHUNK_WORDS_MAX = 4;

/** Температура: список должен быть стабильным при повторе, но не дословным. */
export const EXTRACT_TEMPERATURE = 0.2;

/** Профиль — только то, что реально помогает отбору (уровень и цели). */
export interface ExtractionProfile {
  level: string | null;
  goals: string[];
  methodNotes?: string;
}

/**
 * Откуда текст: занятие или сочинение.
 *
 * Промпт у них **один** (слова и чанки 2–4 слова с переводом), меняются только
 * две фразы: что именно дали модели («переписка занятия» / «текст сочинения») и
 * откуда берётся контекст. Копировать промпт ради двух слов было бы дороже:
 * правила отбора должны меняться в одном месте.
 */
export type ExtractionSource = 'session' | 'essay';

/** Реплика занятия, какой её видит промпт (роль и текст). */
export interface ExtractionMessage {
  role: string;
  content: string;
}

/** Схлопнуть переносы и двойные пробелы: реплика живёт в одну строку промпта. */
function flatten(text: unknown): string {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Обрезка по лимиту без разрыва посреди слова. */
function trimToWord(text: string, limit: number): string {
  if (text.length <= limit) return text;

  const cut = text.slice(0, Math.max(0, limit - 1));
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > limit / 2 ? cut.slice(0, lastSpace) : cut;
  return `${base.trimEnd()}…`;
}

/** Компактное описание профиля: одна-две строки, без истории уровней. */
function profileLines(profile: ExtractionProfile): string[] {
  const lines = [`Уровень ученика: ${profile.level ?? 'не определён'}`];

  const goals = profile.goals.filter((goal) => goal.trim().length > 0).slice(0, 3);
  if (goals.length > 0) lines.push(`Цели: ${goals.join('; ')}`);

  const notes = String(profile.methodNotes ?? '').trim();
  if (notes) lines.push(`Методика (как вести занятие): ${notes.slice(0, 300)}`);

  return lines;
}

/**
 * Диалог занятия текстом для промпта, с усечением по лимиту.
 *
 * Приоритет репликам ученика: ему нужны слова, которые **он** не смог сказать,
 * а длинные ответы репетитора — вспомогательный материал. Поэтому бюджет делится
 * 70/30 (ученик/репетитор), а заполняется от свежих реплик к старым: в занятии на
 * час последние двадцать минут полезнее первых.
 *
 * Обе роли сохраняют хронологический порядок в выводе — модели проще понимать
 * диалог, когда реплики не перемешаны.
 */
export function buildDialogueText(
  messages: ExtractionMessage[],
  limit = EXTRACT_INPUT_MAX,
): string {
  const userBudgetTotal = Math.round(limit * 0.7);
  let userLeft = userBudgetTotal;
  let otherLeft = limit - userBudgetTotal;

  const chosen: Array<{ index: number; line: string }> = [];

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const content = flatten(message?.content);
    if (!content) continue;

    const isUser = message.role === 'user';
    const left = isUser ? userLeft : otherLeft;
    // Мельче 80 символов реплика уже бесполезна как контекст — не начинаем.
    if (left < 80) continue;

    const prefix = isUser ? 'Ученик: ' : 'Репетитор: ';
    const line = trimToWord(`${prefix}${content}`, left);

    chosen.push({ index, line });
    if (isUser) userLeft -= line.length + 1;
    else otherLeft -= line.length + 1;
  }

  return chosen
    .sort((a, b) => a.index - b.index)
    .map((item) => item.line)
    .join('\n');
}

/**
 * Сообщения для модели: правила отбора + профиль + текст источника.
 *
 * Схема ответа описана здесь же, чтобы модель видела ровно те поля, которые
 * разбирает пост-обработка: `items[].text` и `items[].translation`.
 *
 * `source` меняет только обращение к материалу (переписка занятия или текст
 * сочинения) — правила отбора общие, чтобы занятие и сочинение давали
 * однотипные кандидаты и один и тот же диалог предпросмотра.
 */
export function buildExtractionMessages(
  profile: ExtractionProfile,
  text: string,
  options: { source?: ExtractionSource } = {},
): LlmMessage[] {
  const source = options.source ?? 'session';
  const isEssay = source === 'essay';

  const system = [
    isEssay
      ? 'Ты — репетитор английского. Тебе дают текст сочинения русскоязычного ученика.'
      : 'Ты — репетитор английского. Тебе дают переписку занятия с русскоязычным учеником.',
    'Выбери слова и короткие выражения, которые этому ученику стоит выучить или закрепить.',
    'Ты не ведёшь диалог и не объясняешь: ответ — строго JSON.',
    '',
    'Верни JSON ровно такой формы:',
    '{',
    '  "items": [',
    '    { "text": "look forward to", "translation": "с нетерпением ждать" }',
    '  ]',
    '}',
    '',
    'Правила:',
    `1. Только то, что реально встречается ${isEssay ? 'в тексте' : 'в переписке'}. Ничего не придумывай.`,
    '2. От 1 до 10 элементов. Бери слова и чанки из 2–4 слов.',
    '3. Не бери имена, названия, числа, артикли и служебные слова (the, a, of, to).',
    '4. Не бери то, что ученик уже уверенно использует сам.',
    `5. text — как ${isEssay ? 'в тексте' : 'в переписке'}, в начальной форме, строчными буквами: look forward to.`,
    `6. translation — по-русски, коротко (до 60 символов), по смыслу ${isEssay ? 'из текста' : 'из переписки'}.`,
    '7. Предложения и фразы длиннее 4 слов не бери.',
    '8. Если учить нечего — { "items": [] }. Пустой список — нормальный ответ.',
    '9. Никакого текста вокруг JSON, только сам JSON.',
  ].join('\n');

  const user = [
    ...profileLines(profile),
    '',
    isEssay
      ? 'Текст сочинения (между тройными кавычками):'
      : 'Переписка занятия (между тройными кавычками):',
    '"""',
    String(text ?? '').trim(),
    '"""',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
