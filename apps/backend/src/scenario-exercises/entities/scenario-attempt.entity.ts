import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Попытка сценария упражнения (`scenario_attempts`, D32, этап 10.3) — одна
 * строка на попытку целиком (прохождение трёх этапов).
 *
 * Идемпотентность держит уникальный индекс `UQ_scenario_attempts_attempt_id`:
 * повторная отправка того же `attemptId` (двойной клик, повтор после обрыва
 * сети) возвращает записанный разбор (`result_json`) и не плодит строки.
 * `answers_json` хранит присланные ответы (`bankAnswers`, `pickedChunks`,
 * `chunkAnswers`) — для аудита и повтора; `result_json` — полный разбор
 * (`ScenarioAttemptResult`), который отдаётся на повтор.
 *
 * `exercise_id` — сценарий (`scenario_exercises.id`); при удалении сценария
 * его попытки удаляются физически (`ScenarioExercisesService.remove`).
 *
 * `correct`/`total`/`percent` — итог попытки в колонках: по ним список
 * сценариев считает `attemptsCount`/`bestPercent`/`lastAttemptAt`, а «План» —
 * вклад в интенсивность (`scenario_attempts` в `planner/planner.service.ts`,
 * 3 балла за попытку в модуле `exercises`).
 */
@Entity('scenario_attempts')
@Index('UQ_scenario_attempts_attempt_id', ['attemptId'], { unique: true })
@Index('IDX_scenario_attempts_exercise_id', ['exerciseId'])
@Index('IDX_scenario_attempts_created_at', ['createdAt'])
export class ScenarioAttemptEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Сценарий, по которому попытка (`scenario_exercises.id`). */
  @Column({ name: 'exercise_id', type: 'integer' })
  exerciseId: number;

  /** UUID попытки от клиента — ключ идемпотентности. */
  @Column({ name: 'attempt_id', type: 'varchar', length: 64 })
  attemptId: string;

  /** Присланные ответы (`{ bankAnswers, pickedChunks, chunkAnswers }`). */
  @Column({ name: 'answers_json', type: 'text', default: '{}' })
  answersJson: string;

  /** Разбор попытки (`ScenarioAttemptResult`) — ответ на повтор с тем же `attemptId`. */
  @Column({ name: 'result_json', type: 'text', default: '{}' })
  resultJson: string;

  /** Сколько проверяемых ответов верно (пропуски банка + выбранные чанки). */
  @Column({ type: 'integer', default: 0 })
  correct: number;

  /** Сколько всего проверяемых ответов в попытке. */
  @Column({ type: 'integer', default: 0 })
  total: number;

  /** Процент верных 0..100 (`round(correct / total * 100)`). */
  @Column({ type: 'integer', default: 0 })
  percent: number;

  /** Когда попытку записали (UTC, ставит БД). */
  @Column({ name: 'created_at', type: 'datetime', default: () => "datetime('now')" })
  createdAt: Date;
}
