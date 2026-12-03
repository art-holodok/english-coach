import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Недельный срез прогресса (`progress_snapshots`, D29) — производная витрина.
 *
 * Одна строка на неделю (`periodStart` — понедельник этой недели): оценки по
 * навыкам (`levelJson`: `{ grammar, vocabulary, writing }`, числа 0..100) и
 * агрегаты по темам (`errorsJson`). Таблица **только дополняется**: история
 * прогресса не перезаписывается, иначе график «как было месяц назад» исчезает.
 *
 * Считается тем же расчётом, что `GET /api/progress` (`progress.service.ts`),
 * при запросе витрины, если среза за текущую неделю ещё нет.
 */
@Entity('progress_snapshots')
export class ProgressSnapshotEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Понедельник недели, `YYYY-MM-DD`; одна строка на неделю. */
  @Index('IDX_progress_snapshots_period_start', { unique: true })
  @Column({ name: 'period_start', type: 'date' })
  periodStart: string;

  /** Оценки по навыкам: `{ grammar, vocabulary, writing }` — числа 0..100. */
  @Column({ name: 'level_json', type: 'text', default: '{}' })
  levelJson: string;

  /** Агрегаты по темам: `[{ code, events, per100Words }]` (топ на неделю). */
  @Column({ name: 'errors_json', type: 'text', default: '[]' })
  errorsJson: string;

  /** Когда срез посчитан (UTC, ставит БД). */
  @Column({ name: 'created_at', type: 'datetime', default: () => "datetime('now')" })
  createdAt: Date;
}
