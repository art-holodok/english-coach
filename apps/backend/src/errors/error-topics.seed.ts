/**
 * Стартовый справочник тем ошибок (D29).
 *
 * Список **закрытый**: LLM разрешено возвращать только эти коды, иначе модель
 * изобретает темы и тренды перестают быть сравнимыми. Названия кодов —
 * английские (их же видит модель в промпте), подписи — русские (их видит
 * владелец).
 *
 * `weight` (1..5) — вклад темы в оценку уровня: системная ошибка («артикли»)
 * весит больше точечной («пунктуация»).
 *
 * Сид идемпотентен (`upsert` по `code`, см. `error-topics.service.ts`): добавили
 * тему в этот файл — она появится при следующем старте, старые события при этом
 * не пересчитываются и руками ничего править не нужно.
 */
export interface ErrorTopicSeed {
  /** Код темы (snake_case) — уходит в LLM и хранится в `error_events.topic_code`. */
  code: string;
  /** Подпись по-русски для экрана прогресса. */
  labelRu: string;
  /** Вклад темы в оценку уровня, 1..5. */
  weight: number;
}

export const ERROR_TOPIC_SEEDS: ErrorTopicSeed[] = [
  { code: 'articles', labelRu: 'Артикли', weight: 4 },
  { code: 'prepositions', labelRu: 'Предлоги', weight: 4 },
  { code: 'tense_present_perfect', labelRu: 'Present Perfect — настоящее совершённое', weight: 4 },
  { code: 'tense_past_simple', labelRu: 'Past Simple — прошедшее простое', weight: 3 },
  { code: 'word_order', labelRu: 'Порядок слов', weight: 3 },
  { code: 'collocations', labelRu: 'Словосочетания (collocations)', weight: 3 },
  { code: 'plural_forms', labelRu: 'Множественное число', weight: 2 },
  { code: 'spelling', labelRu: 'Орфография', weight: 2 },
  { code: 'punctuation', labelRu: 'Пунктуация', weight: 1 },
  { code: 'phrasal_verbs', labelRu: 'Фразовые глаголы', weight: 3 },
  { code: 'countable_uncountable', labelRu: 'Исчисляемое и неисчисляемое', weight: 3 },
  { code: 'gerund_infinitive', labelRu: 'Герундий и инфинитив', weight: 3 },
];
