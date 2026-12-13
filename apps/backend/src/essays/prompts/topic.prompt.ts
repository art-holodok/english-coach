import type { LlmMessage } from '../../llm/llm.types';
import {
  ESSAY_HINT_MAX,
  ESSAY_TARGET_WORDS_DEFAULT,
  ESSAY_TARGET_WORDS_MAX,
  ESSAY_TARGET_WORDS_MIN,
} from '../essay.limits';

/**
 * Промпт темы сочинения (`POST /api/essays/topic`).
 *
 * Один короткий структурированный вызов на тему: бесплатные модели отвечают
 * медленно и часто шумят, поэтому промпт просит **строгий JSON** и прямо
 * называет поля. Тема строится по профилю (уровень, цели, методика) и «темам в
 * фокусе» из журнала ошибок: письмо должно тренировать то, что ученик сейчас
 * путает, а не случайный топик из учебника.
 *
 * Профиль и темы владельца в логи не попадают (free-модели могут логировать
 * промпты — D27); в `llm_calls` пишутся только токены и `ms`.
 */

/** Сколько токенов просим: тема, подсказка и число слов — один короткий JSON. */
export const TOPIC_MAX_TOKENS = 500;

/**
 * Температура выше нуля: темы не должны повторяться от вызова к вызову.
 * Схема при этом жёсткая, поэтому «творчество» не ломает разбор ответа.
 */
export const TOPIC_TEMPERATURE = 0.8;

/** Профиль, каким он нужен промпту (подмножество `LearnerProfile`). */
export interface TopicProfile {
  level: string | null;
  goals: string[];
  methodNotes?: string;
}

/** Тема в фокусе (из `GET /api/progress/focus`) — только код и подпись. */
export interface TopicFocus {
  code: string;
  labelRu: string;
}

/** Схлопнуть переносы: профиль должен занимать по строке, а не по абзацу. */
function flatten(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Компактное описание профиля: уровень, цели, методика (без истории уровней). */
function profileLines(profile: TopicProfile): string[] {
  const lines = [`Уровень ученика: ${profile.level ?? 'не определён'}`];

  const goals = profile.goals.map(flatten).filter((goal) => goal.length > 0).slice(0, 3);
  if (goals.length > 0) lines.push(`Цели: ${goals.join('; ')}`);

  const notes = flatten(profile.methodNotes).slice(0, 300);
  if (notes) lines.push(`Методика (как вести занятие): ${notes}`);

  return lines;
}

/**
 * Сообщения для модели: правила задания + профиль + фокус + уже бывшие темы.
 *
 * `recentTopics` нужны, чтобы репетитор не предлагал одно и то же («мой день»
 * третий раз подряд); пустой список — блок не добавляется.
 */
export function buildEssayTopicMessages(
  profile: TopicProfile,
  focus: TopicFocus[],
  recentTopics: string[] = [],
): LlmMessage[] {
  const system = [
    'Ты — репетитор английского языка. Придумай одно задание на письмо для русскоязычного',
    'ученика: тему, подсказку по-русски и объём. Ты не ведёшь диалог: ответ — строго JSON.',
    '',
    'Верни JSON ровно такой формы:',
    '{',
    '  "topic": "тема задания по-английски, до 120 символов",',
    '  "hint": "1–2 предложения по-русски: что стоит покрыть в тексте",',
    '  "target_words": 120',
    '}',
    '',
    'Правила:',
    '1. topic — по-английски, как формулировка задания на экзамене (например:',
    '   "Should schools ban smartphones during lessons?"). Без перевода в скобках.',
    '2. Тема должна соответствовать уровню ученика и его целям: не проси рассуждение',
    '   уровня C2 у уровня A2.',
    '3. Если у ученика есть слабые темы (артикли, времена, предлоги) — придумай такую',
    `   тему, где эти конструкции понадобятся естественно.`,
    '4. hint — по-русски, 1–2 предложения: какие пункты раскрыть и какой грамматике',
    '   уделить внимание. Не пересказывай будущий текст и не давай готовых фраз.',
    `5. target_words — целое число от ${ESSAY_TARGET_WORDS_MIN} до ${ESSAY_TARGET_WORDS_MAX};`,
    `   для уровня ниже B1 — ближе к ${ESSAY_TARGET_WORDS_MIN}, для B2 и выше — ближе к ${ESSAY_TARGET_WORDS_MAX}.`,
    '6. Никакого текста вокруг JSON, только сам JSON.',
  ].join('\n');

  const byFocus = focus
    .map((item) => `${item.code} — ${item.labelRu}`)
    .filter((line) => line.trim().length > 0)
    .slice(0, 2);

  const used = recentTopics
    .map((topic) => flatten(topic))
    .filter((topic) => topic.length > 0)
    .slice(0, 5);

  const user = [
    ...profileLines(profile),
    ...(byFocus.length > 0 ? ['', `Слабые темы (что тренировать в первую очередь):`, ...byFocus] : []),
    ...(used.length > 0 ? ['', 'Эти темы уже были — придумай другую:', ...used.map((t) => `— ${t}`)] : []),
    '',
    'Придумай одно новое задание.',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** Обрезка подсказки по лимиту колонки (без разрыва посреди слова). */
export function trimHint(value: unknown, limit = ESSAY_HINT_MAX): string {
  const text = flatten(value);
  if (text.length <= limit) return text;

  const cut = text.slice(0, Math.max(0, limit - 1));
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > limit / 2 ? cut.slice(0, lastSpace) : cut;
  return `${base.trimEnd()}…`;
}

/**
 * Число слов из ответа модели: строка/число, границы 80–150, мусор → 120.
 *
 * Клампим, а не отбрасываем: объём — подсказка экрана, а не смысл задания;
 * из-за странного числа терять хорошую тему было бы глупо.
 */
export function normalizeTargetWords(value: unknown): number {
  const raw = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value);
  if (!Number.isFinite(raw)) return ESSAY_TARGET_WORDS_DEFAULT;
  return Math.min(ESSAY_TARGET_WORDS_MAX, Math.max(ESSAY_TARGET_WORDS_MIN, Math.round(raw)));
}
