import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Сценарий упражнения (`scenario_exercises`, D32, этап 10.3).
 *
 * Владелец описывает методику словами, модель собирает многошаговый сценарий
 * на его материале (этап 1 — пропуски из банка, этап 2 — незнакомые чанки,
 * этап 3 — ввод чанков по памяти). В `stages_json` лежит канонический JSON
 * `{ stages, items }`: три этапа (инструкции и банк слов) и общий набор
 * предложений (части текста, эталоны и чанки-кандидаты). Один набор на все
 * этапы — «те же предложения» гарантируется структурой, а не памятью модели.
 *
 * Колонки:
 *  - `title` (≤200) — название сценария;
 *  - `description` (≤4000) — описание методики словами (редактируется в
 *    предпросмотре; уходит в промпт репетитора как тема для обсуждения);
 *  - `stages_json` — JSON `{ stages, items }` (см. `scenario.contract.ts`);
 *  - `created_at`/`updated_at` — когда создано и правилось.
 *
 * `IDX_scenario_exercises_created_at` — список «свежие сверху». Попытки лежат в
 * `scenario_attempts` и удаляются вместе со сценарием
 * (`ScenarioExercisesService.remove`).
 */
@Entity('scenario_exercises')
@Index('IDX_scenario_exercises_created_at', ['createdAt'])
export class ScenarioExerciseEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Название сценария (≤200 символов, обязательно). */
  @Column({ type: 'varchar', length: 200 })
  title: string;

  /** Описание методики словами (≤4000, может быть пустым). */
  @Column({ type: 'varchar', length: 4000, default: '' })
  description: string;

  /** JSON `{ stages, items }` — этапы и общий набор предложений. */
  @Column({ name: 'stages_json', type: 'text', default: '{}' })
  stagesJson: string;

  /** Когда сценарий создали (UTC, ставит БД). */
  @Column({ name: 'created_at', type: 'datetime', default: () => "datetime('now')" })
  createdAt: Date;

  /** Когда сценарий последний раз правили (UTC). */
  @Column({ name: 'updated_at', type: 'datetime', default: () => "datetime('now')" })
  updatedAt: Date;
}
