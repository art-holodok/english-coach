import type { ErrorTopic } from './error-topics.service';
import type { LlmMessage } from '../llm/llm.types';

/**
 * Промпт фонового разбора ошибок (D29, `docs/tutor/30-ai-and-agents.md`).
 *
 * Один короткий вызов на источник: бесплатные модели отвечают медленно и часто
 * шумят, поэтому промпт просит **строгий JSON**, ограничивает число ошибок и
 * прямо перечисляет разрешённые коды тем (неизвестные всё равно отбрасываются
 * в пост-обработке — см. `distill.service.ts`).
 *
 * Текст владельца уходит только в модель: в логи он не попадает (free-модели
 * могут логировать промпты — D27), в `llm_calls` пишутся лишь токены и `ms`.
 */

/** Сколько токенов просим на разбор: один короткий JSON, не эссе. */
export const DISTILL_MAX_TOKENS = 600;

/** Сколько символов текста владельца уходит в разбор (обрезка при постановке). */
export const DISTILL_TEXT_MAX = 8_000;

/** Сколько ошибок за один источник принимаем (потолок вклада одной сессии). */
export const DISTILL_ERRORS_MAX = 5;

/** Порог уверенности: ниже — событие сохраняется, но в фокус/уровень не идёт. */
export const CONFIDENCE_THRESHOLD = 0.6;

/** Предельная длина `excerpt`/`correction` (колонки `error_events`). */
export const EXCERPT_MAX = 200;

/**
 * Предельная длина общего отзыва о тексте (`essays.feedback`).
 *
 * Отзыв просим только у источника `essay`: владельцу нужно одно-два
 * предложения «что получилось и что улучшить», а журнал ошибок уже хранит
 * разбор по пунктам. В чате и повторениях отзыв не нужен — лишние токены.
 */
export const DISTILL_FEEDBACK_MAX = 600;

/**
 * Что дополнительно просим у модели.
 *
 * `feedback: true` — добавить в JSON общий отзыв о тексте (сочинение).
 * Остальные источники (`chat`, `review`, `drill`) получают тот же промпт без
 * этого поля: у них разбор идёт по одной реплике/ответу, отзыв был бы шумом.
 */
export interface DistillPromptOptions {
  feedback?: boolean;
}

/** Профиль, каким он нужен промпту (только то, что реально помогает разбору). */
export interface DistillProfile {
  level: string | null;
  goals: string[];
  methodNotes?: string;
}

/** Длина текста в словах — знаменатель «событий на 100 слов письма». */
export function countWords(text: string): number {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/** Компактное описание профиля: одна-две строки, без истории уровней. */
function profileLines(profile: DistillProfile): string[] {
  const lines = [`Уровень ученика: ${profile.level ?? 'не определён'}`];

  const goals = profile.goals.filter((goal) => goal.trim().length > 0).slice(0, 3);
  if (goals.length > 0) lines.push(`Цели: ${goals.join('; ')}`);

  const notes = String(profile.methodNotes ?? '').trim();
  if (notes) lines.push(`Методика (как вести занятие): ${notes.slice(0, 300)}`);

  return lines;
}

/**
 * Запрос к модели: правила разбора + справочник тем + текст владельца.
 *
 * `topics` — активные темы справочника: модель обязана выбирать `topic` из них.
 */
export function buildDistillMessages(
  profile: DistillProfile,
  topics: ErrorTopic[],
  text: string,
  options: DistillPromptOptions = {},
): LlmMessage[] {
  const codes = topics.map((topic) => `${topic.code} — ${topic.labelRu}`).join('\n');
  const wantFeedback = Boolean(options.feedback);

  const system = [
    'Ты — репетитор английского. Разбери письменный текст русскоязычного ученика и найди',
    'только РЕАЛЬНЫЕ ошибки английского языка. Ты не ведёшь диалог: ответ — строго JSON.',
    '',
    'Темы ошибок (поле topic — ТОЛЬКО код из этого списка, других значений нет):',
    codes,
    '',
    'Верни JSON ровно такой формы:',
    '{',
    '  "errors": [',
    '    { "topic": "articles", "excerpt": "фраза ученика как есть", ',
    '      "correction": "как надо", "confidence": 0.9 }',
    '  ],',
    '  "level_signal": "lower" | "same" | "higher",',
    '  "lexicon_notes": [ { "lexeme": "слово", "verdict": "using" | "shaky" | "new" } ]' +
      (wantFeedback ? ',' : ''),
    ...(wantFeedback ? ['  "feedback": "1–2 предложения по-русски о тексте целиком"'] : []),
    '}',
    '',
    'Правила:',
    '1. topic — только код из списка выше; сомневаешься — не включай ошибку.',
    '2. Не больше 5 ошибок. Только разные ошибки: одинаковые фразы не повторяй.',
    '3. excerpt — дословная фраза ученика (до 200 символов), correction — исправленный вариант.',
    '4. confidence — твоя уверенность 0..1. Стилистические придирки — ниже 0.6.',
    '5. Не придумывай ошибок там, где их нет: пустой массив — нормальный ответ.',
    '6. level_signal — как текст выглядит на фоне указанного уровня: lower / same / higher.',
    '7. lexicon_notes — не больше 5 слов; если сказать нечего — пустой массив.',
    ...(wantFeedback
      ? [
          '8. feedback — 1–2 предложения по-русски: что в тексте получилось и что улучшить.',
          '   Без разбора по пунктам (он уже в errors) и без готового переписанного текста.',
          '9. Никакого текста вокруг JSON, только сам JSON.',
        ]
      : ['8. Никакого текста вокруг JSON, только сам JSON.']),
  ].join('\n');

  const user = [
    ...profileLines(profile),
    '',
    'Текст ученика (между тройными кавычками):',
    '"""',
    String(text ?? '').trim().slice(0, DISTILL_TEXT_MAX),
    '"""',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
