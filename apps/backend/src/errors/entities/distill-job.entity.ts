import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Задача фонового разбора (`distill_jobs`, D29) — «очередь» без очереди.
 *
 * Воркер — обычный `setInterval` в процессе backend (`distill.service.ts`),
 * поэтому состояние задачи живёт в таблице: рестарт сервера не теряет разбор, а
 * `attempts`/`lastError` дают видимую причину, не показывая её пользователю.
 *
 * Уникальность `(source, sourceId)`: постановка задачи идемпотентна — повторный
 * хук после того же сообщения/оценки не создаёт вторую строку.
 *
 * `text` — текст владельца, который разбираем (обрезка при постановке);
 * `wordCount` — его длина в словах. Знаменатель «событий на 100 слов письма»
 * считается из `wordCount`, поэтому агрегатам не нужно перечитывать сообщения
 * чата или сочинения.
 */
@Entity('distill_jobs')
@Index('UQ_distill_jobs_source', ['source', 'sourceId'], { unique: true })
@Index('IDX_distill_jobs_status', ['status'])
export class DistillJobEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Источник: `chat` | `review` | `essay` | `drill`. */
  @Column({ type: 'varchar', length: 16 })
  source: string;

  /** id источника внутри вида (реплика ученика / оценка / сочинение). */
  @Column({ name: 'source_id', type: 'integer' })
  sourceId: number;

  /** `pending` — ждёт воркера, `done` — разобрана, `failed` — 3 попытки исчерпаны. */
  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status: string;

  /** Сколько раз пытались разобрать (растёт на каждой ошибке LLM). */
  @Column({ type: 'integer', default: 0 })
  attempts: number;

  /** Код/короткая причина последней неудачи (`llm_unavailable`, …); без текста владельца. */
  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  /** Длина текста в словах — знаменатель нормировки «на 100 слов». */
  @Column({ name: 'word_count', type: 'integer', default: 0 })
  wordCount: number;

  /** Текст владельца для разбора (обрезка при постановке, ≤8000 символов). */
  @Column({ type: 'text', default: '' })
  text: string;

  /** Когда задача поставлена (UTC, ставит БД). */
  @Column({ name: 'created_at', type: 'datetime', default: () => "datetime('now')" })
  createdAt: Date;

  /** Когда задача последний раз менялась (UTC, ставит приложение). */
  @Column({ name: 'updated_at', type: 'datetime', nullable: true })
  updatedAt: Date | null;
}
