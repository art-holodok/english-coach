/**
 * Рецепт мини-отработки темы (`error_topics.drill_recipe_json`, D29/D22) и
 * проверка ответа ученика.
 *
 * Отработка v1 — «исправь предложение» на своих же ошибках (`error_events`), а
 * если событий меньше пяти — добираем шаблонными заданиями из рецепта темы.
 * Рецепт — **данные**: `{ items: [{ excerpt, correction, accept? }] }`, где
 * `excerpt` — фраза с ошибкой, `correction` — как надо, `accept` — допустимые
 * варианты ответа (артикль можно опустить, «don't» = «do not» и т.п.).
 *
 * Проверка мягкая к оформлению и строгая к смыслу: регистр, лишние пробелы и
 * финальная пунктуация не считаются ошибкой (иначе ученик «промахивался» бы
 * мимо верного ответа из-за точки). Сравнение — с `correction` и со всеми
 * `accept`.
 */

/** Сколько заданий в одной мини-отработке (≈5 минут). */
export const DRILL_TASKS_MAX = 5;

/** Минимальная оценка, при которой тема «идёт на поправку» (80 %). */
export const DRILL_SUCCESS_RATE = 0.8;

/** Одно задание рецепта: фраза с ошибкой и допустимые правильные ответы. */
export interface DrillRecipeItem {
  /** Фраза с ошибкой (то, что видит ученик). */
  excerpt: string;
  /** Как надо (эталон для проверки; в заданиях не отдаётся). */
  correction: string;
  /** Допустимые варианты ответа помимо `correction`. */
  accept?: string[];
}

/** Рецепт темы целиком. */
export interface DrillRecipe {
  items: DrillRecipeItem[];
}

/**
 * Нормализация ответа для сравнения: `trim` → нижний регистр → схлопывание
 * пробелов → снятие финальной пунктуации.
 *
 * Апострофы не трогаем: «don't» и «dont» — разные записи, но «don't» пишется
 * как в эталоне, а если модель/шаблон допускает оба, это описано в `accept`.
 */
export function normalizeAnswer(text: string): string {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    // Точка/!?/… в конце — оформление, а не ответ.
    .replace(/[\s.,!?;:…]+$/u, '')
    .trim();
}

/** Совпадает ли ответ с эталоном или одним из допустимых вариантов. */
export function isAnswerCorrect(
  answer: string,
  correction: string,
  accept: string[] = [],
): boolean {
  const normalized = normalizeAnswer(answer);
  if (!normalized) return false;

  const expected = [correction, ...accept]
    .map((variant) => normalizeAnswer(variant))
    .filter((variant) => variant.length > 0);

  return expected.includes(normalized);
}

/**
 * Разбор `drill_recipe_json` с защитой от мусора: в БД может лежать что угодно
 * (рецепт правится руками / сидом), а экран отработки не должен падать.
 * Пустые/битые пункты просто выпадают.
 */
export function parseDrillRecipe(raw: string | null | undefined): DrillRecipeItem[] {
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  const items = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as DrillRecipe | null)?.items)
      ? (parsed as DrillRecipe).items
      : [];

  const clean: DrillRecipeItem[] = [];
  for (const item of items) {
    const excerpt = String((item as DrillRecipeItem)?.excerpt ?? '').replace(/\s+/g, ' ').trim();
    const correction = String((item as DrillRecipeItem)?.correction ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!excerpt || !correction) continue;

    const accept = Array.isArray((item as DrillRecipeItem)?.accept)
      ? ((item as DrillRecipeItem).accept as unknown[])
          .map((variant) => String(variant ?? '').replace(/\s+/g, ' ').trim())
          .filter((variant) => variant.length > 0)
      : [];

    clean.push(accept.length > 0 ? { excerpt, correction, accept } : { excerpt, correction });
  }

  return clean;
}

/**
 * Перемешать список (Fisher–Yates) — задания идут «вперемешку», а не по дате,
 * иначе первые пять всегда самые свежие и отработка повторяется слово в слово.
 */
export function shuffle<T>(items: T[], random: () => number = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
