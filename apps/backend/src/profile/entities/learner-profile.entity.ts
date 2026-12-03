import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/**
 * Профиль ученика (`learner_profile`) — одна строка на владельца (id = 1).
 *
 * Зачем: новый чат не должен начинаться с нуля. Репетитору нужен уровень,
 * цели, частые ошибки и методика, иначе каждая сессия — «расскажи о себе заново»
 * (D21). Уровень и ошибки **не правятся руками** (D29): их считает система из
 * журнала `error_events`; под владельцем остаются цели, методика и ручные пометки.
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
   * Только для чтения (D29): уровень вычисляет `LevelService` по свидетельствам
   * с гистерезисом, `PATCH /api/profile` это поле не принимает. Историю ведёт
   * `levelHistoryJson`.
   */
  @Column({ type: 'varchar', length: 4, nullable: true })
  level: string | null;

  /** История уровней: `[{ level, confirmedAt, reason? }]` — только дописывается. */
  @Column({ name: 'level_history_json', type: 'text', default: '[]' })
  levelHistoryJson: string;

  /**
   * Последние сигналы уровня (D29): `[{ signal, source, sourceId, reason, at }]`.
   * Гистерезису нужно «3 одинаковых подряд», поэтому сигналы живут рядом с
   * историей: сдвинули уровень — список очищается.
   */
  @Column({ name: 'level_signals_json', type: 'text', default: '[]' })
  levelSignalsJson: string;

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
