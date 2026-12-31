import type { DrillRecipe } from './drill-recipe';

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
 * `drillRecipe` — шаблонные задания мини-отработки: если в журнале по теме
 * меньше пяти событий, отработка добирается ими (реальные ошибки всегда идут
 * первыми). Это **данные**: правка рецепта не требует миграции, а `accept[]`
 * делает проверку терпимой к вариантам («I've» = «I have»).
 *
 * Сид идемпотентен (`upsert` по `code`, см. `error-topics.service.ts`): добавили
 * тему в этот файл — она появится при следующем старте, старые события при этом
 * не пересчитываются и руками ничего править не нужно. Рецепт из БД сид не
 * затирает (`COALESCE`): правка руками важнее кода.
 */
export interface ErrorTopicSeed {
  /** Код темы (snake_case) — уходит в LLM и хранится в `error_events.topic_code`. */
  code: string;
  /** Подпись по-русски для экрана прогресса. */
  labelRu: string;
  /** Вклад темы в оценку уровня, 1..5. */
  weight: number;
  /** Шаблонные задания отработки (добор до пяти, D29). */
  drillRecipe: DrillRecipe;
}

export const ERROR_TOPIC_SEEDS: ErrorTopicSeed[] = [
  {
    code: 'articles',
    labelRu: 'Артикли',
    weight: 4,
    drillRecipe: {
      items: [
        { excerpt: 'I go to the school every morning.', correction: 'I go to school every morning.' },
        {
          excerpt: 'She is engineer at a big company.',
          correction: 'She is an engineer at a big company.',
          accept: ["She's an engineer at a big company."],
        },
        { excerpt: 'We listened to music for the hour.', correction: 'We listened to music for an hour.' },
      ],
    },
  },
  {
    code: 'prepositions',
    labelRu: 'Предлоги',
    weight: 4,
    drillRecipe: {
      items: [
        { excerpt: "I'm interested about history.", correction: "I'm interested in history." },
        { excerpt: 'He arrived to London last night.', correction: 'He arrived in London last night.' },
        { excerpt: 'We discussed about the plan.', correction: 'We discussed the plan.' },
      ],
    },
  },
  {
    code: 'tense_present_perfect',
    labelRu: 'Present Perfect — настоящее совершённое',
    weight: 4,
    drillRecipe: {
      items: [
        {
          excerpt: 'I live here since 2019.',
          correction: 'I have lived here since 2019.',
          accept: ["I've lived here since 2019.", 'I have been living here since 2019.'],
        },
        { excerpt: 'Did you ever try sushi?', correction: 'Have you ever tried sushi?' },
        { excerpt: 'She has finished her work yesterday.', correction: 'She finished her work yesterday.' },
      ],
    },
  },
  {
    code: 'tense_past_simple',
    labelRu: 'Past Simple — прошедшее простое',
    weight: 3,
    drillRecipe: {
      items: [
        { excerpt: 'Yesterday I go to the gym.', correction: 'Yesterday I went to the gym.' },
        { excerpt: "He didn't went to the meeting.", correction: "He didn't go to the meeting." },
        { excerpt: 'We was at home all evening.', correction: 'We were at home all evening.' },
      ],
    },
  },
  {
    code: 'word_order',
    labelRu: 'Порядок слов',
    weight: 3,
    drillRecipe: {
      items: [
        {
          excerpt: 'I very like this song.',
          correction: 'I really like this song.',
          accept: ['I like this song very much.'],
        },
        {
          excerpt: 'Tell me please where is the station.',
          correction: 'Please tell me where the station is.',
        },
        { excerpt: 'She speaks very well English.', correction: 'She speaks English very well.' },
      ],
    },
  },
  {
    code: 'collocations',
    labelRu: 'Словосочетания (collocations)',
    weight: 3,
    drillRecipe: {
      items: [
        { excerpt: 'I did a mistake in the test.', correction: 'I made a mistake in the test.' },
        { excerpt: 'We need to take a decision.', correction: 'We need to make a decision.' },
        {
          excerpt: 'He gave me an advice.',
          correction: 'He gave me some advice.',
          accept: ['He gave me a piece of advice.'],
        },
      ],
    },
  },
  {
    code: 'plural_forms',
    labelRu: 'Множественное число',
    weight: 2,
    drillRecipe: {
      items: [
        { excerpt: 'There are many childs in the park.', correction: 'There are many children in the park.' },
        { excerpt: 'I need more informations about it.', correction: 'I need more information about it.' },
        { excerpt: 'Two womans were waiting outside.', correction: 'Two women were waiting outside.' },
      ],
    },
  },
  {
    code: 'spelling',
    labelRu: 'Орфография',
    weight: 2,
    drillRecipe: {
      items: [
        { excerpt: 'I recieved your letter yesterday.', correction: 'I received your letter yesterday.' },
        { excerpt: 'He is a succesful businessman.', correction: 'He is a successful businessman.' },
        { excerpt: 'We discussed it seperately.', correction: 'We discussed it separately.' },
      ],
    },
  },
  {
    code: 'punctuation',
    labelRu: 'Пунктуация',
    weight: 1,
    drillRecipe: {
      items: [
        { excerpt: 'In my opinion we should wait.', correction: 'In my opinion, we should wait.' },
        { excerpt: "Its a beautiful day.", correction: "It's a beautiful day." },
        {
          excerpt: 'I bought apples bananas and oranges.',
          correction: 'I bought apples, bananas and oranges.',
          accept: ['I bought apples, bananas, and oranges.'],
        },
      ],
    },
  },
  {
    code: 'phrasal_verbs',
    labelRu: 'Фразовые глаголы',
    weight: 3,
    drillRecipe: {
      items: [
        { excerpt: 'I gave up to smoke last year.', correction: 'I gave up smoking last year.' },
        { excerpt: 'I look forward to see you.', correction: 'I look forward to seeing you.' },
        { excerpt: 'She turned on it.', correction: 'She turned it on.' },
      ],
    },
  },
  {
    code: 'countable_uncountable',
    labelRu: 'Исчисляемое и неисчисляемое',
    weight: 3,
    drillRecipe: {
      items: [
        { excerpt: 'I have a few money.', correction: 'I have a little money.' },
        {
          excerpt: 'There is many furniture in the room.',
          correction: 'There is a lot of furniture in the room.',
        },
        { excerpt: 'How many bread do you need?', correction: 'How much bread do you need?' },
      ],
    },
  },
  {
    code: 'gerund_infinitive',
    labelRu: 'Герундий и инфинитив',
    weight: 3,
    drillRecipe: {
      items: [
        { excerpt: 'I enjoy to read before bed.', correction: 'I enjoy reading before bed.' },
        { excerpt: 'She suggested to go to the cinema.', correction: 'She suggested going to the cinema.' },
        { excerpt: 'He decided going home early.', correction: 'He decided to go home early.' },
      ],
    },
  },
  {
    // Запасная тема для одиночных слов из конструктора сценария (10.3):
    // многословные чанки идут в `collocations`, одиночные — сюда.
    code: 'vocabulary',
    labelRu: 'Лексика',
    weight: 2,
    drillRecipe: {
      items: [
        { excerpt: 'I need to make a decision.', correction: 'I need to make a decision.' },
        { excerpt: 'She is interested in music.', correction: 'She is interested in music.' },
        { excerpt: 'They arrived at the station.', correction: 'They arrived at the station.' },
      ],
    },
  },
];
