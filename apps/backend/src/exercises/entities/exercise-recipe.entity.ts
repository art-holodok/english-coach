import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Рецепт упражнения (`exercise_recipes`, D22) — **данные, а не код**.
 *
 * Тип упражнения = строка в этой таблице: `renderer` (примитив отрисовки из
 * фиксированного набора `EXERCISE_RENDERERS`) + `steps_json` (схема шагов —
 * что за материал, откуда эталон, какие ограничения). Новая методика на
 * существующем примитиве = новая строка в `recipes.seed.ts`: сервис и
 * контроллер не меняются. Код меняется только когда нужен **новый примитив**
 * (тогда его надо нарисовать на фронте).
 *
 * `key` уникален и человекочитаем (`cloze_context`): он уходит в API заданий
 * (`recipeKey`) и в `exercise_attempts.recipe_key`, поэтому по нему же потом
 * видно, какой рецепт сколько раз отрабатывали.
 *
 * `prompt_template` — резерв под LLM-рецепты (D22: «плюс, опционально,
 * prompt-шаблон»). В v1 упражнения детерминированные, модель не зовётся, поле
 * `NULL`.
 *
 * `enabled` — выключатель без удаления: выключенный рецепт не попадает в
 * `GET /api/exercises/daily`, но его строка и история попыток остаются.
 * Сид (`recipes.seed.ts`) обновляет строки по `key` и **не удаляет** ничего,
 * а выключенный руками в БД рецепт обратно не включает (см. `ExercisesService`).
 *
 * `sort` — порядок обхода рецептов при сборке дневного набора (меньше — раньше).
 */
@Entity('exercise_recipes')
export class ExerciseRecipeEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Ключ рецепта в snake_case (`cloze_context`) — он же `recipeKey` в API. */
  @Index('UQ_exercise_recipes_key', { unique: true })
  @Column({ type: 'varchar', length: 60 })
  key: string;

  /** Подпись по-русски (витрина/админка/подсказка на экране). */
  @Column({ name: 'title_ru', type: 'varchar', length: 120 })
  titleRu: string;

  /**
   * Ключ примитива отрисовки (`mask` | `choice` | `typing` | `order`).
   * Должен совпадать с рендерером первого шага `steps_json`.
   */
  @Column({ type: 'varchar', length: 16 })
  renderer: string;

  /** Схема шагов (JSON-массив `ExerciseRecipeStep[]`, см. `exercises.recipes.ts`). */
  @Column({ name: 'steps_json', type: 'text', default: '[]' })
  stepsJson: string;

  /** Prompt-шаблон под LLM-рецепты (D22); в v1 — `NULL`. */
  @Column({ name: 'prompt_template', type: 'text', nullable: true })
  promptTemplate: string | null;

  /** `false` — рецепт выключен: в дневной набор не попадает. */
  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  /** Порядок обхода рецептов при сборке набора (меньше — раньше). */
  @Column({ type: 'integer', default: 0 })
  sort: number;

  @Column({ name: 'created_at', type: 'datetime', default: () => "datetime('now')" })
  createdAt: Date;

  @Column({ name: 'updated_at', type: 'datetime', default: () => "datetime('now')" })
  updatedAt: Date;
}
