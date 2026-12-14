/**
 * Контракт упражнений на чанках (D22): **рецепт — данные**, примитивы — код.
 *
 * Тип упражнения = запись-рецепт в `exercise_recipes` (`steps_json` + рендерер из
 * фиксированного набора примитивов). Новая методика = новая строка в сиде
 * (`recipes.seed.ts`) на существующем примитиве: сервис и контроллер не
 * меняются. Код меняется только когда нужен **новый примитив** (renderer) —
 * это и есть «небольшой набор рендереров» из D22.
 *
 * Что описано здесь:
 *  - набор примитивов (`EXERCISE_RENDERERS`) и материалов задания;
 *  - схема шага рецепта (`ExerciseRecipeStep`) — то, что лежит в `steps_json`;
 *  - то, что видит экран (`ExerciseItemPrompt`, `ExerciseStepView`) — **без**
 *    правильного ответа: он остаётся на сервере до `POST /attempt`;
 *  - мягкое сравнение ответа (`isStepCorrect`) — правила те же, что у
 *    мини-отработок ошибок (`errors/drill-recipe.ts`), не копия.
 *
 * Контракт шага (в API заданий):
 *   `{ renderer, prompt }`, где `prompt` — один из наборов полей:
 *     `{ before, after }`               пропуск в предложении (mask / cloze-choice),
 *     `{ question, options }`           выбор из вариантов (choice),
 *     `{ words }`                       перестановка слов (order),
 *     `{ question }`                    ввод с клавиатуры (typing),
 *   плюс необязательная `hint` (подсказка — перевод лексемы).
 *   `answer` / `accept` в ответ API **не входят**.
 */
import { isAnswerCorrect, normalizeAnswer } from '../errors/drill-recipe';

/** Сколько заданий в ежедневном наборе (≈5–7 минут). */
export const EXERCISES_DAILY_MAX = 10;

/** Сколько заданий может дать одна лексема в наборе. */
export const EXERCISES_PER_LEXEME_MAX = 2;

/**
 * Фиксированный набор примитивов (D22). Расширять можно только здесь — новый
 * ключ требует и рендерера на фронте, и ветки в `exercises.build.ts`.
 */
export const EXERCISE_RENDERERS = ['mask', 'choice', 'typing', 'order'] as const;
export type ExerciseRenderer = (typeof EXERCISE_RENDERERS)[number];

/**
 * Материал задания: **откуда** берём предложение/слово. Это тоже данные —
 * рецепт выбирает материал, а код лишь умеет его собрать.
 */
export const EXERCISE_MATERIALS = [
  /** `lexemes.context` с пропуском целевого слова (`before` / `after`). */
  'context_cloze',
  /** `lexemes.context` целиком — предложение для перестановки слов. */
  'context_sentence',
  /** `lexemes.translation` — вопрос «как это по-английски». */
  'translation_to_text',
] as const;
export type ExerciseMaterial = (typeof EXERCISE_MATERIALS)[number];

/** Откуда берётся эталон ответа для проверки. */
export const EXERCISE_ANSWER_SOURCES = ['lexeme.text', 'context.sentence'] as const;
export type ExerciseAnswerSource = (typeof EXERCISE_ANSWER_SOURCES)[number];

/**
 * Подсказка ученику. Только перевод лексемы: подсказка самим словом выдала бы
 * правильный ответ (правило «в API заданий ответа нет»).
 */
export const EXERCISE_HINT_SOURCES = ['lexeme.translation'] as const;
export type ExerciseHintSource = (typeof EXERCISE_HINT_SOURCES)[number];

/** Условия применимости шага: не подошли — рецепт пропускает лексему. */
export interface ExerciseStepRequires {
  /** Целевое слово должно встречаться в `lexemes.context`. */
  wordInContext?: boolean;
  /** Нужен непустой перевод лексемы. */
  translation?: boolean;
  /** Минимум слов в предложении (для перестановки — 4). */
  contextWordsMin?: number;
  /** Максимум слов в предложении (для перестановки — 12). */
  contextWordsMax?: number;
}

/**
 * Шаг рецепта (`steps_json`). Всё — данные: правка такого шага в сиде меняет
 * упражнение без правки кода.
 */
export interface ExerciseRecipeStep {
  /** Ключ примитива (что рисует экран). */
  renderer: ExerciseRenderer;
  /** Откуда берём материал задания. */
  material: ExerciseMaterial;
  /** Откуда берётся эталон (в API не отдаётся). */
  answer: ExerciseAnswerSource;
  /** Подсказка ученику (`null` — без подсказки). */
  hint?: ExerciseHintSource | null;
  /** Сколько вариантов в `choice` (по умолчанию 4: эталон + дистракторы). */
  optionCount?: number;
  /** Дополнительные допустимые ответы (для мягкой проверки `typing`). */
  accept?: string[];
  /** Ограничения: почему рецепт может пропустить лексему. */
  requires?: ExerciseStepRequires;
}

/** То, что видит экран в `prompt` задания (правильного ответа здесь нет). */
export interface ExerciseItemPrompt {
  /** Текст предложения до пропуска (mask / cloze-choice). */
  before?: string;
  /** Текст предложения после пропуска. */
  after?: string;
  /** Вопрос задания (перевод RU→EN или подпись для ввода). */
  question?: string;
  /** Варианты ответа (перемешаны; для `choice`). */
  options?: string[];
  /** Слова предложения в перемешанном порядке (для `order`). */
  words?: string[];
  /** Подсказка — перевод лексемы (если он есть). */
  hint?: string;
}

/** Шаг задания в API: рендерер + prompt, без эталона. */
export interface ExerciseStepView {
  renderer: ExerciseRenderer;
  prompt: ExerciseItemPrompt;
}

/** Задание в `GET /api/exercises/daily` (правильного ответа в нём нет). */
export interface ExerciseItem {
  /** Идентификатор задания (uuid), стабилен в рамках дня. */
  itemId: string;
  /** Ключ рецепта из `exercise_recipes`. */
  recipeKey: string;
  /** Примитив отрисовки (первый шаг рецепта). */
  renderer: ExerciseRenderer;
  /** Лексема, на которой собрано задание. */
  lexemeId: number;
  /** `prompt` первого шага — короткий доступ для одношаговых рецептов. */
  prompt: ExerciseItemPrompt;
  /** Все шаги рецепта (v1 — один шаг). */
  steps: ExerciseStepView[];
}

const isRenderer = (value: unknown): value is ExerciseRenderer =>
  typeof value === 'string' && (EXERCISE_RENDERERS as readonly string[]).includes(value);

const isMaterial = (value: unknown): value is ExerciseMaterial =>
  typeof value === 'string' && (EXERCISE_MATERIALS as readonly string[]).includes(value);

const isAnswerSource = (value: unknown): value is ExerciseAnswerSource =>
  typeof value === 'string' && (EXERCISE_ANSWER_SOURCES as readonly string[]).includes(value);

const isHintSource = (value: unknown): value is ExerciseHintSource =>
  typeof value === 'string' && (EXERCISE_HINT_SOURCES as readonly string[]).includes(value);

const toInt = (value: unknown): number | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined;
};

const cleanText = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim();

/**
 * Разбор `exercise_recipes.steps_json` с защитой от мусора: в БД может лежать
 * что угодно (рецепт правится руками), а экран упражнений не должен падать.
 * Шаг с неизвестным примитивом/материалом/источником эталона просто выпадает.
 */
export function parseRecipeSteps(raw: string | null | undefined): ExerciseRecipeStep[] {
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { steps?: unknown })?.steps)
      ? ((parsed as { steps: unknown[] }).steps)
      : [];

  const steps: ExerciseRecipeStep[] = [];
  for (const entry of list) {
    const source = (entry ?? {}) as Record<string, unknown>;
    const renderer = source.renderer;
    const material = source.material;
    const answer = source.answer;
    if (!isRenderer(renderer) || !isMaterial(material) || !isAnswerSource(answer)) continue;

    const step: ExerciseRecipeStep = { renderer, material, answer };

    const hint = source.hint;
    if (isHintSource(hint)) step.hint = hint;
    else step.hint = null;

    const optionCount = toInt(source.optionCount);
    if (optionCount !== undefined && optionCount >= 2) step.optionCount = optionCount;

    if (Array.isArray(source.accept)) {
      const accept = source.accept.map(cleanText).filter((variant) => variant.length > 0);
      if (accept.length > 0) step.accept = accept;
    }

    const requires = source.requires;
    if (requires && typeof requires === 'object') {
      const raw = requires as Record<string, unknown>;
      const clean: ExerciseStepRequires = {};
      if (raw.wordInContext === true) clean.wordInContext = true;
      if (raw.translation === true) clean.translation = true;
      const min = toInt(raw.contextWordsMin);
      const max = toInt(raw.contextWordsMax);
      if (min !== undefined && min > 0) clean.contextWordsMin = min;
      if (max !== undefined && max > 0) clean.contextWordsMax = max;
      if (Object.keys(clean).length > 0) step.requires = clean;
    }

    steps.push(step);
  }

  return steps;
}

/**
 * Проверка ответа ученика — мягкая, как у мини-отработок ошибок
 * (`normalizeAnswer` / `isAnswerCorrect` из `errors/drill-recipe.ts`): регистр,
 * лишние пробелы и финальная пунктуация не считаются ошибкой.
 *
 * Для `order` сравнивается **последовательность слов**: тот же ответ, но с
 * переставленными словами, — ошибка.
 */
export function isStepCorrect(
  renderer: ExerciseRenderer,
  answer: string,
  expected: string,
  accept: string[] = [],
): boolean {
  if (!normalizeAnswer(answer)) return false;

  if (renderer === 'order') {
    const given = normalizeAnswer(answer).split(' ').filter(Boolean);
    const wanted = normalizeAnswer(expected).split(' ').filter(Boolean);
    if (wanted.length === 0 || given.length !== wanted.length) return false;
    // Допустимые варианты (`accept`) для перестановки — тоже последовательности.
    return [expected, ...accept].some((variant) => {
      const words = normalizeAnswer(variant).split(' ').filter(Boolean);
      return words.length === given.length && words.every((word, index) => word === given[index]);
    });
  }

  return isAnswerCorrect(answer, expected, accept);
}
