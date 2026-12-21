import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { PlannerModule } from '../planner.intensity';

/**
 * Время, проведённое в модуле (`planner_activity_time`, этап 8: «План»).
 *
 * Зачем таблица: время действия ниоткуда не выводится — его измеряет клиент
 * (активная видимая вкладка, `composables/useActivityTime.ts`) и присылает
 * пачками на `POST /api/planner/time`. Единица хранения — не событие, а
 * **агрегат по дню и модулю**: одна строка на пару `(day, module)`, поэтому
 * таблица не растёт от каждого тика таймера (тик — раз в секунду, запись — раз
 * в ~30 секунд).
 *
 * `day` — календарный день сервера `YYYY-MM-DD` (его ставит БД:
 * `date('now','localtime')`, как в `app_opens`). День, а не момент времени:
 * «минуты за день» — это свойство дня, и сравнивать его надо с такими же
 * днями, а не с UTC-полуночью.
 *
 * `module` — один из фиксированных модулей (`cards|exercises|essays|chat|drills|reading`,
 * см. `PLANNER_MODULES`): список закрыт, потому что это ось графика и микса.
 *
 * Уникальный индекс `(day, module)` — тот же ключ, по которому идёт
 * `INSERT ... ON CONFLICT DO UPDATE` (`PlannerService.addTime`): секунды
 * прибавляются к строке дня, а не пишутся новой.
 */
@Entity('planner_activity_time')
@Index('UQ_planner_activity_time_day_module', ['day', 'module'], { unique: true })
export class PlannerActivityTimeEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Календарный день сервера `YYYY-MM-DD` (ставит БД, `date('now','localtime')`). */
  @Column({ type: 'varchar', length: 10 })
  day: string;

  /** Модуль из фиксированного списка (`cards|exercises|essays|chat|drills|reading`). */
  @Column({ type: 'varchar', length: 16 })
  module: PlannerModule;

  /** Секунды активного времени за этот день в этом модуле. */
  @Column({ type: 'integer', default: 0 })
  seconds: number;

  /** Когда строку обновили в последний раз (UTC, ставит БД). */
  @UpdateDateColumn({ name: 'updated_at', type: 'datetime' })
  updatedAt: Date;
}
