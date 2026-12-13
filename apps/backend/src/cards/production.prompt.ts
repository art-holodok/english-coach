import { z } from 'zod';
import type { ErrorTopic } from '../errors/error-topics.service';
import { EXCERPT_MAX } from '../errors/distill.prompt';
import { excerptHash, normalizeExcerpt } from '../errors/distill.service';
import type { LlmMessage } from '../llm/llm.types';
import { REVIEW_ANSWER_MAX, REVIEW_RATINGS, type ReviewRating } from './dto/create-review.dto';

/**
 * Продуктивное повторение (D26): «дай определение слова своими словами».
 *
 * Здесь живёт весь контракт с моделью: промпт, Zod-схема ответа и пост-обработка.
 * Так же, как у дистилляции ошибок (`errors/distill.prompt.ts`), модель просят
 * **строгий JSON**, а всё, что она присылает «почти правильно», чистит
 * пост-обработка — free-модели отвечают частично, и терять из-за этого годную
 * оценку смысла нельзя.
 *
 * Главное правило промпта (и ради чего всё делалось, D26): **смысл важнее формы**.
 * Синоним и парафраз — это `good`/`easy`, а опечатка или мелкая грамматика — не
 * `again`, а `hard` с ошибкой в списке. `again` — только пустой или нерелевантный
 * ответ.
 *
 * Текст владельца уходит только в модель: в логах его нет (D27), в `llm_calls`
 * пишутся лишь токены и `ms`.
 */

/** Сколько токенов просим на оценку: короткий JSON, а не эссе. */
export const PRODUCTION_MAX_TOKENS = 400;

/** Предел обратной связи модели (символы) — 1–2 фразы по-русски. */
export const PRODUCTION_FEEDBACK_MAX = 300;

/** Сколько ошибок принимаем из одного ответа (потолок шума free-моделей). */
export const PRODUCTION_ERRORS_MAX = 3;

/** Предел `correction` — как у колонки `error_events.correction`. */
export const PRODUCTION_CORRECTION_MAX = 200;

/**
 * Схема ответа модели — **строгая по смыслу, мягкая по форме**.
 *
 * Все поля необязательные, числа принимаются и строкой: модель может ответить
 * `"closeness": "0.8"` или вообще забыть поле. Нормализация — в
 * `postProcessProduction`, а не здесь: иначе «почти правильный» ответ целиком
 * превращался бы в `llm_invalid_json` и владелец видел бы «репетитор недоступен».
 */
export const productionResponseSchema = z.object({
  fsrs_rating: z.string().optional(),
  closeness: z.union([z.number(), z.string()]).optional(),
  feedback: z.string().optional(),
  errors: z
    .array(
      z.object({
        topic: z.string().optional(),
        excerpt: z.string().optional(),
        correction: z.string().optional(),
        confidence: z.union([z.number(), z.string()]).optional(),
      }),
    )
    .optional(),
});

export type ProductionResponse = z.infer<typeof productionResponseSchema>;

/** Ошибка, готовая к записи в `error_events` (уже вырезана из ответа владельца). */
export interface ProductionErrorEvent {
  topicCode: string;
  excerpt: string;
  correction: string;
  confidence: number;
  /** SHA-1 нормализованной фразы — та же формула, что у дистилляции (дедупликация). */
  excerptHash: string;
}

/** Результат оценки смысла — то, что видит владелец и что пишется в журнал. */
export interface ProductionGrade {
  suggestedRating: ReviewRating;
  closeness: number;
  feedback: string;
  errors: ProductionErrorEvent[];
  /** Сколько ошибок отброшено (неизвестная тема, фраза не из ответа, дубль) — для лога. */
  dropped: number;
}

/** Простое `{ topicCode, excerpt, correction, confidence }` — форма ответа API. */
export interface ProductionGradeView {
  suggestedRating: ReviewRating;
  closeness: number;
  feedback: string;
  errors: Array<Omit<ProductionErrorEvent, 'excerptHash'>>;
}

/** Что нужно промпту: слово, перевод (для сверки) и ответ владельца. */
export interface ProductionPromptInput {
  word: string;
  translation: string;
  /** Предложение-контекст из лексемы (может быть пустым). */
  context: string;
  answer: string;
}

/** Уверенность по умолчанию, если модель не сказала ничего внятного (ниже порога). */
const DEFAULT_CONFIDENCE = 0.5;

/** Близость по умолчанию, когда модель не дала число: выводим из её же оценки. */
const CLOSENESS_BY_RATING: Record<ReviewRating, number> = {
  again: 0.1,
  hard: 0.4,
  good: 0.7,
  easy: 0.9,
};

/**
 * Словесные значения близости: черновик `docs/tutor/30-ai-and-agents.md` описывал
 * `closeness` словом (`exact`/`close`/`paraphrase_ok`/`wrong`). API отдаёт число
 * 0..1, но и слова понимаем — модель может ответить по старому описанию.
 */
const CLOSENESS_WORDS: Record<string, number> = {
  exact: 1,
  full: 1,
  close: 0.8,
  good: 0.75,
  paraphrase_ok: 0.7,
  paraphrase: 0.7,
  partial: 0.5,
  partial_ok: 0.5,
  weak: 0.3,
  wrong: 0.1,
  none: 0,
  off_topic: 0.05,
};

/** Схлопывает пробелы: модель и владелец ставят их по-разному. */
function collapse(text: unknown): string {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Обрезка по границе слова: не рвём фразу «на самом интересном». */
function truncate(text: string, limit: number): string {
  const flat = collapse(text);
  if (flat.length <= limit) return flat;

  const cut = flat.slice(0, limit);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > limit / 2 ? cut.slice(0, lastSpace) : cut).trim();
}

/** Уверенность: число или строка, границы 0..1, мусор → 0.5 (ниже порога фокуса). */
function normalizeConfidence(value: unknown): number {
  const raw = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value);
  if (!Number.isFinite(raw)) return DEFAULT_CONFIDENCE;
  return Math.max(0, Math.min(1, raw));
}

/** Неизвестная оценка → `again`: не падаем и не «тихо good» (иначе портим расписание). */
function normalizeRating(value: unknown): ReviewRating {
  const code = String(value ?? '')
    .trim()
    .toLowerCase();
  return (REVIEW_RATINGS as readonly string[]).includes(code) ? (code as ReviewRating) : 'again';
}

/**
 * Близость зажимается в 0..1: число — как есть (выход за границы обрезаем),
 * строка — понимаем слово или процент («80» → 0.8), мусор — из оценки.
 */
function normalizeCloseness(value: unknown, rating: ReviewRating): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.min(1, value));
  }

  const text = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(',', '.');
  if (!text) return CLOSENESS_BY_RATING[rating];

  const word = CLOSENESS_WORDS[text];
  if (word !== undefined) return word;

  const num = Number(text);
  if (Number.isFinite(num)) {
    // «80» от модели — это проценты, а не «в 80 раз ближе»: переводим в 0..1.
    const scaled = num > 1 && num <= 100 ? num / 100 : num;
    return Math.max(0, Math.min(1, scaled));
  }

  return CLOSENESS_BY_RATING[rating];
}

/**
 * `excerpt` берётся **из ответа владельца**, а не из фантазии модели: иначе в
 * журнал ошибок попадёт фраза, которой владелец не писал, и отработка
 * (`/progress`, `drills`) будет исправлять несуществующее предложение.
 *
 * Возвращает фразу в исходном регистре владельца (пробелы схлопнуты) или пустую
 * строку — тогда ошибка отбрасывается.
 */
export function excerptFromAnswer(answer: string, excerpt: string): string {
  const flatAnswer = collapse(answer);
  const flatExcerpt = collapse(excerpt);
  if (!flatAnswer || !flatExcerpt) return '';

  const index = flatAnswer.toLowerCase().indexOf(flatExcerpt.toLowerCase());
  if (index < 0) return '';

  return truncate(flatAnswer.slice(index, index + flatExcerpt.length), EXCERPT_MAX);
}

/**
 * Пост-обработка ответа модели (правила D26/D29):
 *  - неизвестный `fsrs_rating` → `again` (не падаем и не льстим);
 *  - `closeness` зажимается в 0..1, слово/процент тоже понимаем;
 *  - `feedback` схлопывается и обрезается по 300;
 *  - `topic` вне справочника → ошибка отбрасывается (модель не изобретает темы);
 *  - `excerpt` не найден в ответе владельца → ошибка отбрасывается;
 *  - дубли по нормализованной фразе схлопываются (остаётся более уверенная);
 *  - не больше 3 ошибок, `correction` обрезается по 200.
 *
 * Функция чистая (без БД и сети) — её же проверяют временные скрипты.
 */
export function postProcessProduction(
  response: ProductionResponse,
  knownTopics: Set<string>,
  answer: string,
): ProductionGrade {
  const suggestedRating = normalizeRating(response?.fsrs_rating);
  const items = Array.isArray(response?.errors) ? response.errors : [];

  let dropped = 0;
  const byExcerpt = new Map<string, ProductionErrorEvent>();

  for (const item of items) {
    const topicCode = String(item?.topic ?? '')
      .trim()
      .toLowerCase();
    if (!knownTopics.has(topicCode)) {
      dropped += 1;
      continue;
    }

    const excerpt = excerptFromAnswer(answer, String(item?.excerpt ?? ''));
    const normalized = normalizeExcerpt(excerpt);
    if (!normalized) {
      dropped += 1;
      continue;
    }

    const candidate: ProductionErrorEvent = {
      topicCode,
      excerpt,
      correction: truncate(String(item?.correction ?? ''), PRODUCTION_CORRECTION_MAX),
      confidence: normalizeConfidence(item?.confidence),
      excerptHash: excerptHash(normalized),
    };

    const existing = byExcerpt.get(normalized);
    if (!existing) {
      byExcerpt.set(normalized, candidate);
      continue;
    }

    dropped += 1;
    if (candidate.confidence > existing.confidence) byExcerpt.set(normalized, candidate);
  }

  const errors = [...byExcerpt.values()]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, PRODUCTION_ERRORS_MAX);

  return {
    suggestedRating,
    closeness: normalizeCloseness(response?.closeness, suggestedRating),
    feedback: truncate(String(response?.feedback ?? ''), PRODUCTION_FEEDBACK_MAX),
    errors,
    dropped,
  };
}

/** Ответ модели в форме API: без служебного `excerptHash`. */
export function productionGradeView(grade: ProductionGrade): ProductionGradeView {
  return {
    suggestedRating: grade.suggestedRating,
    closeness: grade.closeness,
    feedback: grade.feedback,
    errors: grade.errors.map((error) => ({
      topicCode: error.topicCode,
      excerpt: error.excerpt,
      correction: error.correction,
      confidence: error.confidence,
    })),
  };
}

/**
 * Запрос к модели: правила оценки смысла + справочник тем + слово и ответ.
 *
 * `topics` — активные темы справочника: модель обязана выбирать `topic` из них.
 * Перевод уходит модели для сверки (владелец его в этом режиме не видит), а
 * ошибки ищутся только в тексте ответа.
 */
export function buildProductionMessages(
  input: ProductionPromptInput,
  topics: ErrorTopic[],
): LlmMessage[] {
  const codes = topics.map((topic) => `${topic.code} — ${topic.labelRu}`).join('\n');
  const context = collapse(input.context);

  const system = [
    'Ты — репетитор английского. Ученик пишет определение слова своими словами,',
    'а ты оцениваешь, насколько ответ верен ПО СМЫСЛУ. Ты не ведёшь диалог: ответ — строго JSON.',
    '',
    'Правила:',
    '1. Смысл важнее совпадения слов: синоним, парафраз и правильная мысль другими словами —',
    '   это good (верно по смыслу) или easy (верно и полно).',
    '2. Опечатка или мелкая грамматика НЕ повод для again: такая ошибка попадает в errors,',
    '   а оценка — не ниже hard. Again — только пустой, бессмысленный или нерелевантный ответ.',
    '3. Если ответ не про это слово (или «asdf») — again и closeness близко к 0.',
    '4. Отмечай только реальные ошибки английского в ответе ученика.',
    '5. excerpt — дословный кусок ИЗ ОТВЕТА ученика (как он написал), не придумывай и не переписывай;',
    '   correction — как надо (до 200 символов).',
    '6. Не больше 3 ошибок. Одинаковые ошибки не повторяй. confidence — уверенность 0..1.',
    '7. feedback — 1–2 короткие фразы по-русски: что получилось и что поправить (до 300 символов),',
    '   без markdown и без списков.',
    '8. closeness — число 0..1: 0 — совсем не про то, 1 — полностью верно.',
    '9. fsrs_rating — итоговая оценка: again | hard | good | easy.',
    '10. Никакого текста вокруг JSON, только сам JSON.',
    '',
    'Темы ошибок (поле topic — ТОЛЬКО код из этого списка, других значений нет):',
    codes,
    '',
    'Верни JSON ровно такой формы:',
    '{',
    '  "fsrs_rating": "good",',
    '  "closeness": 0.8,',
    '  "feedback": "Мысль верная: синоним подобран правильно, но потерялся артикль.",',
    '  "errors": [ { "topic": "articles", "excerpt": "he is teacher", ',
    '                "correction": "he is a teacher", "confidence": 0.9 } ]',
    '}',
  ].join('\n');

  const user = [
    `Слово: ${collapse(input.word)}`,
    `Перевод (для сверки, ученик его не видел): ${collapse(input.translation) || '—'}`,
    context ? `Предложение из книги (контекст): ${context}` : 'Предложения-контекста нет.',
    '',
    'Ответ ученика (между тройными кавычками):',
    '"""',
    collapse(input.answer).slice(0, REVIEW_ANSWER_MAX),
    '"""',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
