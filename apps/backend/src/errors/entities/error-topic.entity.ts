import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Тема ошибки (`error_topics`) — **справочник** закрытого списка (D29).
 *
 * Это данные, а не код: LLM на дистилляции разрешено возвращать только коды
 * отсюда (неизвестный код отбрасывается — иначе модель изобретает темы и ломает
 * тренды). Справочник наполняется идемпотентным сидом по `code`
 * (`error-topics.seed.ts`), поэтому добавить новую тему можно правкой данных,
 * без пересоздания таблицы и без пересчёта исторических событий.
 *
 * `weight` (1..5) — вклад темы в оценку уровня: артикли и предлоги «весят»
 * больше пунктуации. `drillRecipeJson` — рецепт мини-отработки (D22), появится
 * вместе с экраном отработок; пока `NULL`.
 */
@Entity('error_topics')
export class ErrorTopicEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Код темы в snake_case (`articles`, `tense_present_perfect`) — он и уходит в LLM. */
  @Index('IDX_error_topics_code', { unique: true })
  @Column({ type: 'varchar', length: 40 })
  code: string;

  /** Подпись по-русски для экрана прогресса и фильтров. */
  @Column({ name: 'label_ru', type: 'varchar', length: 80 })
  labelRu: string;

  /** Вклад темы в оценку уровня: 1 (мелочь) … 5 (системная проблема). */
  @Column({ type: 'integer', default: 3 })
  weight: number;

  /** Рецепт отработки (JSON, D22); `NULL` — отработки для темы ещё нет. */
  @Column({ name: 'drill_recipe_json', type: 'text', nullable: true })
  drillRecipeJson: string | null;

  /** `false` — тема скрыта: новые события не принимаются, старые не считаются. */
  @Column({ type: 'boolean', default: true })
  active: boolean;
}
