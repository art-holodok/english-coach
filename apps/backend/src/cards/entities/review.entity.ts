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
 * из вариантов, `production` — написал определение своими словами), `rating` —
 * оценка FSRS (`again|hard|good|easy`).
 *
 * `elapsed_days` — сколько целых суток прошло от предыдущей оценки (или от
 * создания карточки) до этой: по нему видно, выдержан ли интервал.
 *
 * `llm_rating` — что предложила модель в продуктивном режиме (D26, `nullable`):
 * `rating` остаётся **итоговой** оценкой владельца, а здесь видно расхождение
 * «модель сказала hard, владелец — good». Оценки не редактируются (D23), поэтому
 * это отдельная колонка, а не правка `rating`. У узнавания и подтверждённого
 * предложения она совпадает с `rating`, у ответа без модели — `NULL`.
 *
 * `reviewed_at` пишется приложением (`new Date()`), а не БД: одна и та же метка
 * нужна и в ответе API, и в JSON-состоянии карточки. SQLite-колонки `datetime`
 * TypeORM пишет в локальной зоне сервера, поэтому «сегодня» в агрегатах
 * сравнивается с `date('now','localtime')` (см. `cards.service.ts`).
 *
 * `client_event_id` — ключ идемпотентности офлайн-события (D23): uuid, который
 * клиент генерирует в outbox **до** отправки. Уникальный индекс не даёт записать
 * одну и ту же офлайн-оценку дважды, даже если пачка ушла повторно после
 * обрыва связи. У оценок из онлайна ключа нет (`NULL`) — им хватает окна
 * двойного клика в `createReview()`; `NULL` в уникальном индексе не конфликтует
 * (SQLite и Postgres пропускают сколько угодно `NULL`).
 */
@Entity('reviews')
@Index('IDX_reviews_reviewed_at', ['reviewedAt'])
@Index('IDX_reviews_card_id', ['cardId'])
// Дневной лимит продукции: счётчик оценок `mode = 'production'` за сегодня.
@Index('IDX_reviews_mode_reviewed_at', ['mode', 'reviewedAt'])
// Идемпотентность офлайн-пачек: один `client_event_id` — одна строка `reviews`.
@Index('UQ_reviews_client_event_id', ['clientEventId'], { unique: true })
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

  /** Сценарий ответа: `self` | `choice` | `production`. */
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

  /**
   * Предложение модели в продуктивном режиме (`again|hard|good|easy`), `NULL` —
   * модель не участвовала или была недоступна. Итоговая оценка — в `rating`.
   */
  @Column({ name: 'llm_rating', type: 'varchar', length: 16, nullable: true })
  llmRating: string | null;

  /**
   * Ключ идемпотентности офлайн-события (uuid с клиента), `NULL` — онлайн-оценка.
   *
   * Уникален: повторная отправка той же офлайн-оценки не создаёт вторую строку
   * и не двигает FSRS (`createReview`/`applyBatch` возвращают прежнюю запись).
   */
  @Column({ name: 'client_event_id', type: 'varchar', length: 64, nullable: true })
  clientEventId: string | null;
}
