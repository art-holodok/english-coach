import { Entity, PrimaryGeneratedColumn, Column, Index } from 'typeorm';

/**
 * Оценка карточки (`reviews`) — журнал событий повторения.
 *
 * Запись привязана и к лексеме (`lexeme_id`), и к карточке (`card_id`): методика
 * генерации карточек может измениться (карточки перегенерируются), а история
 * повторений слова при этом сохраняется (D20). `card_id` nullable — на случай
 * оценки лексемы без карточки в будущих сценариях (например, продукция с LLM).
 *
 * `mode` различает сценарий ответа (`self` — сам себя оценил, `choice` — выбрал
 * из вариантов), `rating` — оценка FSRS (`again|hard|good|easy`).
 *
 * `elapsed_days` — сколько целых суток прошло от предыдущей оценки (или от
 * создания карточки) до этой: по нему видно, выдержан ли интервал.
 *
 * `reviewed_at` пишется приложением (`new Date()`), а не БД: одна и та же метка
 * нужна и в ответе API, и в JSON-состоянии карточки. SQLite-колонки `datetime`
 * TypeORM пишет в локальной зоне сервера, поэтому «сегодня» в агрегатах
 * сравнивается с `date('now','localtime')` (см. `cards.service.ts`).
 */
@Entity('reviews')
@Index('IDX_reviews_reviewed_at', ['reviewedAt'])
@Index('IDX_reviews_card_id', ['cardId'])
export class ReviewEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Лексема, к которой относится оценка (история слова). */
  @Index('IDX_reviews_lexeme_id')
  @Column({ name: 'lexeme_id', type: 'integer' })
  lexemeId: number;

  /** Карточка, которую оценивали (nullable — на будущие сценарии без карточки). */
  @Column({ name: 'card_id', type: 'integer', nullable: true })
  cardId: number | null;

  /** Направление карточки на момент оценки. */
  @Column({ type: 'varchar', length: 16 })
  direction: string;

  /** Сценарий ответа: `self` | `choice`. */
  @Column({ type: 'varchar', length: 16 })
  mode: string;

  /** Оценка FSRS: `again` | `hard` | `good` | `easy`. */
  @Column({ type: 'varchar', length: 16 })
  rating: string;

  /** Когда оценили (UTC-момент; пишет приложение). */
  @Column({ name: 'reviewed_at', type: 'datetime' })
  reviewedAt: Date;

  /** Целых суток с предыдущей оценки (для новой карточки — с её создания). */
  @Column({ name: 'elapsed_days', type: 'integer', default: 0 })
  elapsedDays: number;
}
