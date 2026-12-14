/**
 * Сборка задания из рецепта — **чистые функции** от `(дата, рецепт, лексема,
 * пул лексем)`. Ни БД, ни Nest, ни времени внутри: тот же вход даёт тот же
 * выход, поэтому e2e проверяют сборку через API, а дневной набор
 * пересобирается один-в-один при повторном `GET /api/exercises/daily` и при
 * `POST /api/exercises/attempt` (см. `exercises.service.ts`).
 *
 * Детерминизм держится на двух вещах:
 *  - **сид** `date|recipeKey|lexemeId|stepIndex` → `itemId` (uuid-подобный хэш)
 *    и перемешивание вариантов/слов (один и тот же набор вариантов в тот же
 *    день, даже если словарь не менялся);
 *  - **порядок обхода** лексем и рецептов в сервисе (приоритет карточкам в
 *    `learning`/`review`, затем свежие `new`; рецепты — по `sort`).
 *
 * Материал задания (`material` шага) решает, что показать и что считать
 * эталоном:
 *  - `context_cloze`      — `lexemes.context`, целевое слово вырезано в пропуск
 *                           (`before` / `after`), эталон — **форма из контекста**
 *                           (`wielded`, а не `wield`), словарная форма идёт в `accept`;
 *  - `context_sentence`   — предложение целиком, слова перемешаны (`order`),
 *                           эталон — предложение как в контексте (4–12 слов);
 *  - `translation_to_text`— вопрос по переводу (`question`), эталон — `lexeme.text`.
 *
 * Если материал для лексемы не годится (нет `context`, слово в нём не
 * найдено, пустой `translation`, в предложении меньше 4 слов, не набралось
 * дистракторов) — сборка возвращает `null`, и рецепт просто пропускает
 * лексему. Никаких «заглушек вместо задания».
 */
import { createHash } from 'crypto';
import { shuffle } from '../errors/drill-recipe';
import {
  isStepCorrect,
  type ExerciseItem,
  type ExerciseItemPrompt,
  type ExerciseRecipeStep,
  type ExerciseStepRequires,
  type ExerciseStepView,
} from './exercises.recipes';

/** Сколько вариантов в задании выбора, если рецепт не сказал иначе. */
export const DEFAULT_OPTION_COUNT = 4;

/** Минимум слов в предложении для перестановки (переопределяется рецептом). */
export const DEFAULT_CONTEXT_WORDS_MIN = 4;

/** Максимум слов в предложении для перестановки (переопределяется рецептом). */
export const DEFAULT_CONTEXT_WORDS_MAX = 12;

/**
 * Лексема в том виде, в каком она нужна сборщику: только то, что реально
 * участвует в задании (без мягкого удаления, источника и карточек). Пул таких
 * же лексем — источник дистракторов.
 */
export interface ExerciseLexeme {
  id: number;
  text: string;
  translation: string | null;
  context: string | null;
}

/** Собранный шаг: то, что видит экран (`view`) + эталон (только на сервере). */
export interface BuiltExerciseStep {
  view: ExerciseStepView;
  expected: string;
  accept: string[];
}

/**
 * Собранное задание: то, что уходит в API (`ExerciseItem`), плюс эталон для
 * проверки. Эталон в ответ `GET /api/exercises/daily` **не попадает** — экран
 * получает его только после `POST /api/exercises/attempt`.
 */
export interface BuiltExerciseItem extends ExerciseItem {
  expected: string;
  accept: string[];
}

/** Параметры сборки задания. */
export interface BuildExerciseItemParams {
  /** Дата набора `YYYY-MM-DD` (Москва) — база детерминированного сида. */
  date: string;
  recipeKey: string;
  steps: ExerciseRecipeStep[];
  lexeme: ExerciseLexeme;
  /** Другие лексемы словаря — из них берутся дистракторы. */
  pool: ExerciseLexeme[];
}

const cleanText = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim();

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Детерминированный генератор случайных чисел из строки-сида (FNV-1a →
 * mulberry32). Нужен, чтобы `GET /daily` в тот же день отдавал тот же набор
 * вариантов и тот же порядок слов, а не пересобирал задание на каждый запрос.
 */
export function seededRandom(seed: string): () => number {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }

  return () => {
    hash = (hash + 0x6d2b79f5) >>> 0;
    let t = hash;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * `itemId` задания — uuid-подобный хэш (SHA-1) от сида
 * `date|recipeKey|lexemeId|stepIndex`. Стабилен в рамках дня и не зависит от
 * порядка запроса, поэтому попытка ссылается на задание просто его id, а сам
 * дневной набор в БД хранить не нужно.
 */
export function exerciseItemId(seed: string): string {
  const hex = createHash('sha1').update(`exercise:${seed}`).digest('hex');
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${variant}${hex.slice(18, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/** Найденное в предложении целевое слово: где оно и в какой форме. */
export interface WordMatch {
  index: number;
  length: number;
  /** Форма из контекста (`wielded`), а не словарная (`wield`). */
  form: string;
}

/**
 * Найти слово (или фразу) словаря в предложении-контексте.
 *
 * Сначала — точное вхождение по границе слова (регистр не важен). Если это
 * одно слово и точной формы в предложении нет, допускаем словоформу: токен,
 * начинающийся с основы лексемы (`wield` → `wielded`, `run` → `running`).
 * Основу не угадываем (чередования вида `make` → `made` не ловим): такое слово
 * рецепт просто пропустит — лучше меньше заданий, чем задание с пропуском не
 * в том месте.
 */
export function findWordInContext(context: string, text: string): WordMatch | null {
  const sentence = cleanText(context);
  const word = cleanText(text);
  if (!sentence || !word) return null;

  const exact = new RegExp(
    `(?<![A-Za-z0-9'])${escapeRegExp(word)}(?![A-Za-z0-9'])`,
    'i',
  ).exec(sentence);
  if (exact) return { index: exact.index, length: exact[0].length, form: exact[0] };

  if (/\s/.test(word) || word.length < 3) return null;

  const lower = word.toLowerCase();
  const stem = lower.replace(/e$/, '');
  for (const token of sentence.matchAll(/[A-Za-z][A-Za-z']*/g)) {
    const value = token[0];
    const valueLower = value.toLowerCase();
    if (valueLower === lower || (stem.length >= 3 && valueLower.startsWith(stem))) {
      return { index: token.index ?? 0, length: value.length, form: value };
    }
  }

  return null;
}

/** Число слов в предложении (для ограничений `order`). */
const countWords = (sentence: string): number => sentence.split(' ').filter(Boolean).length;

/**
 * Условия применимости шага (`requires`). Не подошли — рецепт пропускает
 * лексему целиком, а не «дорисовывает» задание.
 */
function isApplicable(step: ExerciseRecipeStep, lexeme: ExerciseLexeme): boolean {
  const requires: ExerciseStepRequires = step.requires ?? {};
  if (requires.wordInContext && !findWordInContext(lexeme.context, lexeme.text)) return false;
  if (requires.translation && !cleanText(lexeme.translation)) return false;

  if (requires.contextWordsMin !== undefined || requires.contextWordsMax !== undefined) {
    const words = countWords(cleanText(lexeme.context));
    const min = requires.contextWordsMin ?? DEFAULT_CONTEXT_WORDS_MIN;
    const max = requires.contextWordsMax ?? DEFAULT_CONTEXT_WORDS_MAX;
    if (words < min || words > max) return false;
  }

  return true;
}

/**
 * Варианты ответа для примитивов выбора: эталон + дистракторы из словаря
 * (другие английские слова, без дублей и без самого эталона), перемешаны
 * сидом дня. `null` — дистракторов нет вовсе (выбор из одного варианта
 * бессмыслен, задание пропускается).
 */
function buildOptions(
  correct: string,
  lexeme: ExerciseLexeme,
  pool: ExerciseLexeme[],
  optionCount: number,
  rng: () => number,
): string[] | null {
  const answer = cleanText(correct);
  if (!answer) return null;

  const banned = new Set([answer.toLowerCase(), cleanText(lexeme.text).toLowerCase()]);
  const distractors: string[] = [];

  for (const candidate of pool) {
    if (candidate.id === lexeme.id) continue;
    const text = cleanText(candidate.text);
    if (!text) continue;
    const key = text.toLowerCase();
    if (banned.has(key)) continue;
    if (distractors.some((existing) => existing.toLowerCase() === key)) continue;
    distractors.push(text);
  }

  if (distractors.length === 0) return null;

  const needed = Math.max(1, optionCount - 1);
  const picked = shuffle(distractors, rng).slice(0, needed);
  return shuffle([answer, ...picked], rng);
}

/** Подсказка: перевод лексемы (само слово в подсказку не попадает — это ответ). */
function hintFor(step: ExerciseRecipeStep, lexeme: ExerciseLexeme): string | undefined {
  if (step.hint !== 'lexeme.translation') return undefined;
  const translation = cleanText(lexeme.translation);
  return translation.length > 0 ? translation : undefined;
}

/** `context_cloze`: предложение из контекста с пропуском целевого слова. */
function buildContextCloze(
  step: ExerciseRecipeStep,
  lexeme: ExerciseLexeme,
  pool: ExerciseLexeme[],
  rng: () => number,
): BuiltExerciseStep | null {
  const sentence = cleanText(lexeme.context);
  const match = findWordInContext(sentence, lexeme.text);
  if (!match) return null;

  const before = sentence.slice(0, match.index).replace(/\s+$/, '');
  const after = sentence.slice(match.index + match.length).replace(/^\s+/, '');

  const prompt: ExerciseItemPrompt = { before, after };
  const hint = hintFor(step, lexeme);
  if (hint) prompt.hint = hint;

  if (step.renderer !== 'typing') {
    const options = buildOptions(
      match.form,
      lexeme,
      pool,
      step.optionCount ?? DEFAULT_OPTION_COUNT,
      rng,
    );
    if (!options) return null;
    prompt.options = options;
  }

  // Эталон — форма из предложения (`wielded`); словарная форма (`wield`) тоже
  // принимается: ученик мог ввести её по памяти.
  const accept = [...(step.accept ?? [])];
  const base = cleanText(lexeme.text);
  if (base && base.toLowerCase() !== match.form.toLowerCase()) accept.push(base);

  return { view: { renderer: step.renderer, prompt }, expected: match.form, accept };
}

/** `context_sentence`: слова предложения в перемешанном порядке (`order`). */
function buildContextSentence(
  step: ExerciseRecipeStep,
  lexeme: ExerciseLexeme,
  rng: () => number,
): BuiltExerciseStep | null {
  const sentence = cleanText(lexeme.context);
  if (!sentence) return null;
  if (!findWordInContext(sentence, lexeme.text)) return null;

  const words = sentence.split(' ').filter(Boolean);
  const min = step.requires?.contextWordsMin ?? DEFAULT_CONTEXT_WORDS_MIN;
  const max = step.requires?.contextWordsMax ?? DEFAULT_CONTEXT_WORDS_MAX;
  if (words.length < min || words.length > max) return null;

  // Перемешиваем сидом дня; если случайно выпал исходный порядок — сдвигаем на
  // слово, иначе задание решается в один клик.
  const expected = words.join(' ');
  let mixed = shuffle(words, rng);
  if (mixed.join(' ') === expected) mixed = [...words.slice(1), words[0]];

  const prompt: ExerciseItemPrompt = { words: mixed };
  const hint = hintFor(step, lexeme);
  if (hint) prompt.hint = hint;

  return {
    view: { renderer: step.renderer, prompt },
    expected,
    accept: [...(step.accept ?? [])],
  };
}

/** `translation_to_text`: «как это по-английски» по переводу лексемы. */
function buildTranslationToText(
  step: ExerciseRecipeStep,
  lexeme: ExerciseLexeme,
  pool: ExerciseLexeme[],
  rng: () => number,
): BuiltExerciseStep | null {
  const translation = cleanText(lexeme.translation);
  const expected = cleanText(lexeme.text);
  if (!translation || !expected) return null;

  const prompt: ExerciseItemPrompt = { question: `Как это по-английски: «${translation}»?` };
  const hint = hintFor(step, lexeme);
  if (hint) prompt.hint = hint;

  if (step.renderer !== 'typing') {
    const options = buildOptions(
      expected,
      lexeme,
      pool,
      step.optionCount ?? DEFAULT_OPTION_COUNT,
      rng,
    );
    if (!options) return null;
    prompt.options = options;
  }

  return {
    view: { renderer: step.renderer, prompt },
    expected,
    accept: [...(step.accept ?? [])],
  };
}

/** Собрать один шаг рецепта на конкретной лексеме (`null` — не подошло). */
export function buildExerciseStep(
  step: ExerciseRecipeStep,
  lexeme: ExerciseLexeme,
  pool: ExerciseLexeme[],
  rng: () => number,
): BuiltExerciseStep | null {
  if (!isApplicable(step, lexeme)) return null;

  switch (step.material) {
    case 'context_cloze':
      return buildContextCloze(step, lexeme, pool, rng);
    case 'context_sentence':
      return buildContextSentence(step, lexeme, rng);
    case 'translation_to_text':
      return buildTranslationToText(step, lexeme, pool, rng);
    default:
      return null;
  }
}

/**
 * Собрать задание рецепта на лексеме. В v1 задание одношаговое (ответ — одна
 * строка), поэтому берётся первый шаг рецепта, который вообще собрался;
 * `steps` в API — список из одного шага (задел под многошаговые рецепты).
 */
export function buildExerciseItem(params: BuildExerciseItemParams): BuiltExerciseItem | null {
  const { date, recipeKey, steps, lexeme, pool } = params;
  if (!cleanText(lexeme.text)) return null;

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    const seed = `${date}|${recipeKey}|${lexeme.id}|${index}`;
    const built = buildExerciseStep(step, lexeme, pool, seededRandom(seed));
    if (!built) continue;

    return {
      itemId: exerciseItemId(seed),
      recipeKey,
      renderer: step.renderer,
      lexemeId: lexeme.id,
      prompt: built.view.prompt,
      steps: [built.view],
      expected: built.expected,
      accept: built.accept,
    };
  }

  return null;
}

/** То, что видит экран: копия задания **без эталона**. */
export function toPublicExerciseItem(item: BuiltExerciseItem): ExerciseItem {
  return {
    itemId: item.itemId,
    recipeKey: item.recipeKey,
    renderer: item.renderer,
    lexemeId: item.lexemeId,
    prompt: item.prompt,
    steps: item.steps,
  };
}

/** Мягкая проверка ответа по собранному заданию (правила — в `exercises.recipes.ts`). */
export function isItemAnswerCorrect(item: BuiltExerciseItem, answer: string): boolean {
  return isStepCorrect(item.renderer, answer, item.expected, item.accept);
}
