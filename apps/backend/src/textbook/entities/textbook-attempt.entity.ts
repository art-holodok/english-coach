import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Попытка учебникового упражнения (`textbook_attempts`, D32, этап 10.2) — одна
 * строка на попытку целиком (в отличие от `exercise_attempts`, где строка на
 * задание).
 *
 * Идемпотентность держит уникальный индекс `UQ_textbook_attempts_attempt_id`:
 * повторная отправка того же `attemptId` (двойной клик, повтор после обрыва
 * сети) возвращает записанный разбор и не плодит строки. `answers_json` хранит
 * именно разбор (`TextbookItemResult[]`: что ввели, верно ли, эталон) — повтор
 * отдаёт его же, не пересчитывая заново.
 *
 * `exercise_id` — упражнение (`textbook_exercises.id`); при удалении упражнения
 * его попытки удаляются физически (`TextbookService.remove`).
 *
 * `count`/`total`/`percent` — итог попытки в колонках: по ним список упражнений
 * одним SQL-агрегатом считает `attemptsCount`/`bestPercent`/`lastAttemptAt`, а
 * «План» — вклад в интенсивность (`textbook_attempts` в
 * `planner/planner.service.ts`, 2 балла за попытку).
 */
@Entity('textbook_attempts')
@Index('UQ_textbook_attempts_attempt_id', ['attemptId'], { unique: true })
@Index('IDX_textbook_attempts_exercise_id', ['exerciseId'])
@Index('IDX_textbook_attempts_created_at', ['createdAt'])
export class TextbookAttemptEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Упражнение, по которому попытка (`textbook_exercises.id`). */
  @Column({ name: 'exercise_id', type: 'integer' })
  exerciseId: number;

  /** UUID попытки от клиента — ключ идемпотентности. */
  @Column({ name: 'attempt_id', type: 'varchar', length: 64 })
  attemptId: string;

  /** Сколько пропусков отвечено верно. */
  @Column({ type: 'integer', default: 0 })
  correct: number;

  /** Сколько всего пропусков в упражнении на момент попытки. */
  @Column({ type: 'integer', default: 0 })
  total: number;

  /** Процент верных 0..100 (`round(correct / total * 100)`). */
  @Column({ type: 'integer', default: 0 })
  percent: number;

  /** Разбор попытки (`TextbookItemResult[]`) — ответ на повтор с тем же `attemptId`. */
  @Column({ name: 'answers_json', type: 'text', default: '[]' })
  answersJson: string;

  /** Когда попытку записали (UTC, ставит БД). */
  @Column({ name: 'created_at', type: 'datetime', default: () => "datetime('now')" })
  createdAt: Date;
}
