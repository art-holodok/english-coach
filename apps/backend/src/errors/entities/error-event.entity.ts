import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Одно событие ошибки (`error_events`) — append-only журнал (D29).
 *
 * Строка = одна найденная ошибка в тексте владельца: тема из справочника,
 * фраза как было (`excerpt`), как надо (`correction`), уверенность модели и
 * источник. Журнал не правится и не удаляется: витрины (`progress_snapshots`,
 * `GET /api/progress`) считаются из него, как `reviews` считаются из оценок
 * карточек (D20/D23).
 *
 * Идемпотентность: уникальность `(sourceId, source, topicCode, excerptHash)` —
 * повторный разбор того же источника не плодит дубли, даже если модель
 * сформулирует тот же разбор заново (`excerptHash` — хеш нормализованной фразы).
 *
 * `createdAt` ставит БД (`datetime('now')`, UTC) — как в `app_opens` и
 * `llm_calls`: агрегаты с затуханием считают возраст события в SQL
 * (`julianday('now') - julianday(created_at)`), поэтому запись и чтение должны
 * жить в одном представлении времени.
 */
@Entity('error_events')
@Index('IDX_error_events_topic_created', ['topicCode', 'createdAt'])
@Index('UQ_error_events_source_topic_excerpt', ['sourceId', 'source', 'topicCode', 'excerptHash'], {
  unique: true,
})
export class ErrorEventEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Код темы из `error_topics` (`articles`, `prepositions`, …). */
  @Column({ name: 'topic_code', type: 'varchar', length: 40 })
  topicCode: string;

  /** Фраза владельца с ошибкой (≤200 символов, как было). */
  @Column({ type: 'varchar', length: 200, default: '' })
  excerpt: string;

  /** Как надо (≤200 символов). */
  @Column({ type: 'varchar', length: 200, default: '' })
  correction: string;

  /**
   * Уверенность модели 0..1. `confidence < 0.6` событие сохраняется, но в
   * «темы в фокусе» и в рекомендации не идёт (`0.6` — порог из
   * `docs/tutor/30-ai-and-agents.md`).
   */
  @Column({ type: 'real', default: 0.5 })
  confidence: number;

  /** Откуда ошибка: `chat` | `review` | `essay` | `drill`. */
  @Column({ type: 'varchar', length: 16 })
  source: string;

  /**
   * Источник внутри вида: для `chat` — id реплики ученика, для `review` — id
   * оценки, для `essay` — id сочинения. Вместе с `source` даёт идемпотентность.
   */
  @Column({ name: 'source_id', type: 'integer' })
  sourceId: number;

  /** SHA-1 нормализованного `excerpt` — часть уникального ключа идемпотентности. */
  @Column({ name: 'excerpt_hash', type: 'varchar', length: 40 })
  excerptHash: string;

  /** Когда ошибку нашли (UTC, ставит БД). */
  @Column({ name: 'created_at', type: 'datetime', default: () => "datetime('now')" })
  createdAt: Date;
}
