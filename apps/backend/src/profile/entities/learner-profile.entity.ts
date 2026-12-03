import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/**
 * Профиль ученика (`learner_profile`) — одна строка на владельца (id = 1).
 *
 * Зачем: новый чат не должен начинаться с нуля. Репетитору нужен уровень,
 * цели, частые ошибки и методика, иначе каждая сессия — «расскажи о себе заново»
 * (D21). Профиль правится руками (`PATCH /api/profile`), автодистилляция —
 * отдельная задача; `error_tracking_core` (D29) переведёт уровень и ошибки в
 * автоматический режим.
 *
 * JSON-поля хранятся строками (как `settings.value_json`): состав внутри
 * свободный, а корректность обеспечивает сервис — при чтении битое значение
 * заменяется пустым, поэтому ручная правка БД не ломает экран и промпт.
 */
@Entity('learner_profile')
export class LearnerProfileEntity {
  /** Всегда `1`: профиль один (одна строка, без автоинкремента). */
  @PrimaryColumn({ type: 'integer' })
  id: number;

  /**
   * Стартовый уровень CEFR (`A1`, `A2`, `B1`, `B1+`, `B2`, `C1`, `C2`) или `NULL`.
   * Это **начальная калибровка**, а не приговор: историю ведёт `levelHistoryJson`,
   * а уточнять уровень будет `LevelService` (D29).
   */
  @Column({ type: 'varchar', length: 4, nullable: true })
  level: string | null;

  /** История уровней: `[{ level, confirmedAt, note? }]` — только дописывается. */
  @Column({ name: 'level_history_json', type: 'text', default: '[]' })
  levelHistoryJson: string;

  /** Цели занятий: массив строк (`["сдать IELTS 6.5", "свободно говорить"]`). */
  @Column({ name: 'goals_json', type: 'text', default: '[]' })
  goalsJson: string;

  /** Частые ошибки: `[{ kind, example, lastSeen }]` — до 50 записей. */
  @Column({ name: 'errors_json', type: 'text', default: '[]' })
  errorsJson: string;

  /**
   * Методика: как репетитору вести занятие (`{ notes }`). Свободный объект —
   * сюда же позже приедут правила генерации карточек и упражнений.
   */
  @Column({ name: 'method_json', type: 'text', default: '{}' })
  methodJson: string;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime' })
  updatedAt: Date;
}
