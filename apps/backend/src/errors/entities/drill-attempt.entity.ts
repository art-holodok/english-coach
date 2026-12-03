import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Попытка мини-отработки (`drill_attempts`, D29) — журнал попыток по темам.
 *
 * Зачем таблица, а не только `settings`:
 *  - **идемпотентность**: `(topic_code, started_at)` уникальны, поэтому повторная
 *    отправка того же результата (двойной клик, повтор запроса после обрыва) не
 *    задваивает события в `error_events` и возвращает тот же ответ;
 *  - **правило «закрыто»**: по последней успешной попытке видно, что тема
 *    отработана, а по событиям после неё — что ошибка не вернулась;
 *  - **история**: экран прогресса может показать, когда тему отрабатывали.
 *
 * `startedAt` — строка от клиента (`ISO`, момент начала отработки): по ней же
 * считается «что случилось после отработки», поэтому её и делает ключом
 * идемпотентности. `resultsJson` — ответ попытки целиком (что было верно, что
 * нет): повтор запроса отдаёт его же, не пересчитывая заново.
 */
@Entity('drill_attempts')
@Index('UQ_drill_attempts_topic_started', ['topicCode', 'startedAt'], { unique: true })
@Index('IDX_drill_attempts_topic_created', ['topicCode', 'createdAt'])
export class DrillAttemptEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Код темы из `error_topics` (`articles`, `prepositions`, …). */
  @Column({ name: 'topic_code', type: 'varchar', length: 40 })
  topicCode: string;

  /** Когда отработку начали (ISO-строка от клиента); вместе с темой — ключ идемпотентности. */
  @Column({ name: 'started_at', type: 'varchar', length: 40 })
  startedAt: string;

  /** Доля верных ответов 0..1 (успех — `score >= 0.8`). */
  @Column({ type: 'real', default: 0 })
  score: number;

  /** Сколько заданий решено верно. */
  @Column({ type: 'integer', default: 0 })
  correct: number;

  /** Сколько заданий было в попытке. */
  @Column({ type: 'integer', default: 0 })
  total: number;

  /** `true` — попытка успешная (≥80 %): тема «идёт на поправку». */
  @Column({ type: 'boolean', default: false })
  success: boolean;

  /**
   * `true` — после этой попытки тема считается закрытой: отработка успешна и
   * новых событий по теме не появилось (история при этом остаётся).
   */
  @Column({ type: 'boolean', default: false })
  closed: boolean;

  /** Результаты по заданиям — ответ повторного запроса с тем же `startedAt`. */
  @Column({ name: 'results_json', type: 'text', default: '[]' })
  resultsJson: string;

  /** Когда попытку записали (UTC, ставит БД). */
  @Column({ name: 'created_at', type: 'datetime', default: () => "datetime('now')" })
  createdAt: Date;
}
