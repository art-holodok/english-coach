import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Ответ ученика в попытке упражнений (`exercise_attempts`) — одна строка на
 * задание, а не на попытку (в отличие от `drill_attempts`).
 *
 * Почему построчно: так видно **историю по заданиям** (какой рецепт, какая
 * лексема, что ответили, верно ли) — из неё потом считается, какие чанки
 * «не идут», без пересчёта и без хранения правильных ответов отдельно.
 *
 * Идемпотентность держит уникальный индекс `(attempt_id, item_id)`: повторная
 * отправка той же попытки (двойной клик, повтор запроса после обрыва) не
 * плодит записи, а возвращает записанный результат.
 *
 * `expected` — эталон, с которым сверяли ответ. Лежит рядом с ответом, потому
 * что повтор (`attemptId` уже есть) обязан отдать тот же разбор, даже если
 * владелец успел удалить слово из словаря или наступил следующий день — то есть
 * пересобрать задание уже нельзя.
 *
 * `item_id` — uuid задания из `GET /api/exercises/daily`: сам дневной набор в
 * БД не хранится, он детерминированно пересобирается по `date` + рецепту +
 * лексеме (см. `exercises.build.ts`), поэтому `item_id` — не ссылка, а ключ.
 */
@Entity('exercise_attempts')
@Index('UQ_exercise_attempts_attempt_item', ['attemptId', 'itemId'], { unique: true })
@Index('IDX_exercise_attempts_created_at', ['createdAt'])
export class ExerciseAttemptEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Идентификатор попытки от клиента (uuid) — ключ идемпотентности. */
  @Index('IDX_exercise_attempts_attempt_id')
  @Column({ name: 'attempt_id', type: 'varchar', length: 64 })
  attemptId: string;

  /** Идентификатор задания из дневного набора (uuid). */
  @Column({ name: 'item_id', type: 'varchar', length: 64 })
  itemId: string;

  /** Ключ рецепта (`exercise_recipes.key`) — по нему видно, что отрабатывали. */
  @Column({ name: 'recipe_key', type: 'varchar', length: 60 })
  recipeKey: string;

  /** Лексема, на которой собрано задание. */
  @Column({ name: 'lexeme_id', type: 'integer', default: 0 })
  lexemeId: number;

  /** Ответ ученика как он пришёл (сырой текст; нормализация — при проверке). */
  @Column({ type: 'text', default: '' })
  answer: string;

  /** Верно ли (мягкая проверка по эталону на момент ответа). */
  @Column({ type: 'boolean', default: false })
  correct: boolean;

  /** Эталон на момент ответа — для повторного ответа на тот же `attemptId`. */
  @Column({ type: 'text', nullable: true })
  expected: string | null;

  /** Когда ответ записали (UTC, ставит БД). */
  @Column({ name: 'created_at', type: 'datetime', default: () => "datetime('now')" })
  createdAt: Date;
}
