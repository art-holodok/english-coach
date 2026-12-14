import type { ExerciseRecipeStep, ExerciseRenderer } from './exercises.recipes';

/**
 * Стартовый набор рецептов упражнений (D22, этап 7).
 *
 * Это **данные**: рецепт — строка в `exercise_recipes`, а не код. Добавить тип
 * упражнения = добавить запись сюда (и, если нужен новый примитив отрисовки, —
 * нарисовать его на фронте); сервис и контроллер при этом не меняются.
 *
 * Все три рецепта v1 детерминированные: собираются из данных лексемы
 * (`context`, `translation`, `text`) и других слов словаря, модель не зовётся.
 * `promptTemplate` в v1 не используется — поле оставлено под LLM-рецепты.
 *
 * Сид идемпотентен (`upsert` по `key`, см. `ExercisesService.seed`): новые
 * рецепты появляются при старте сами, подписи/шаги/порядок обновляются из
 * этого файла, а строки, которых здесь больше нет, **не удаляются** (история
 * попыток ссылается на `recipe_key`). Выключить рецепт можно и здесь
 * (`enabled: false`), и руками в БД (`enabled = 0`) — второй вариант сид
 * обратно не включает.
 */
export interface ExerciseRecipeSeed {
  /** Ключ рецепта в snake_case — он же `recipeKey` в API. */
  key: string;
  /** Подпись по-русски. */
  titleRu: string;
  /** Примитив отрисовки — совпадает с рендерером первого шага. */
  renderer: ExerciseRenderer;
  /** Схема шагов (кладётся в `steps_json`). */
  steps: ExerciseRecipeStep[];
  /** Prompt-шаблон под LLM-рецепты (в v1 — `null`). */
  promptTemplate?: string | null;
  /** `false` — рецепт выключен и в дневной набор не попадает. */
  enabled?: boolean;
  /** Порядок обхода при сборке набора (меньше — раньше). */
  sort?: number;
}

export const EXERCISE_RECIPE_SEEDS: ExerciseRecipeSeed[] = [
  /**
   * 1. Пропуск в реальном предложении из книги: `lexemes.context` с вырезанным
   *    целевым словом, выбор из четырёх вариантов (правильное слово + три
   *    других английских слова из словаря), подсказка — перевод лексемы.
   *    Нет `context` или слово в нём не нашлось — рецепт пропускает лексему.
   */
  {
    key: 'cloze_context',
    titleRu: 'Пропуск в предложении из книги',
    renderer: 'mask',
    sort: 10,
    steps: [
      {
        renderer: 'mask',
        material: 'context_cloze',
        answer: 'lexeme.text',
        hint: 'lexeme.translation',
        optionCount: 4,
        requires: { wordInContext: true },
      },
    ],
  },
  /**
   * 2. Перестановка слов предложения из контекста: только если в предложении
   *    4–12 слов и целевое слово входит в него (иначе собирать нечего).
   */
  {
    key: 'order_sentence',
    titleRu: 'Соберите предложение из слов',
    renderer: 'order',
    sort: 20,
    steps: [
      {
        renderer: 'order',
        material: 'context_sentence',
        answer: 'context.sentence',
        hint: 'lexeme.translation',
        requires: { wordInContext: true, contextWordsMin: 4, contextWordsMax: 12 },
      },
    ],
  },
  /**
   * 3. Перевод RU→EN выбором из четырёх английских вариантов (дистракторы —
   *    другие лексемы словаря). Только для лексем с непустым `translation`.
   */
  {
    key: 'translate_choice',
    titleRu: 'Перевод: выберите английское слово',
    renderer: 'choice',
    sort: 30,
    steps: [
      {
        renderer: 'choice',
        material: 'translation_to_text',
        answer: 'lexeme.text',
        optionCount: 4,
        requires: { translation: true },
      },
    ],
  },
];
