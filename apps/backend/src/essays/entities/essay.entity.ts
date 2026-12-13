import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Статусы сочинения: черновик → отправлено → разобрано (или не разобралось). */
export const ESSAY_STATUSES = ['draft', 'submitted', 'reviewed', 'failed'] as const;
export type EssayStatus = (typeof ESSAY_STATUSES)[number];

/** Откуда тема: придумал репетитор (модель) или вписал владелец сам. */
export const ESSAY_TOPIC_SOURCES = ['llm', 'manual'] as const;
export type EssayTopicSource = (typeof ESSAY_TOPIC_SOURCES)[number];

/**
 * Сочинение (`essays`, этап 6: D21/D26/D29).
 *
 * Зачем таблица: раньше `POST /api/progress/essay` отдавал текст только модели —
 * в базе не оставалось ни текста, ни темы, поэтому нельзя было ни перечитать
 * сочинение, ни взять из него лексику, ни разобрать повторно. Теперь текст
 * владельца **хранится целиком** (это его история, а не производная витрина),
 * а разбор остаётся производной: ошибки живут в append-only журнале
 * `error_events` (`source = 'essay'`, `source_id = essays.id`), поэтому
 * `GET /api/progress` и «темы в фокусе» видят сочинение без отдельной связки.
 *
 * Правила жизни строки:
 *  - `draft` — текст можно править (`PATCH`), разбора ещё нет;
 *  - `submitted` — текст заморожен, задача дистилляции в `distill_jobs` ждёт
 *    воркера (`distillJobId` — ссылка на неё);
 *  - `reviewed` — разбор записан в журнал; `failed` — 3 попытки модели
 *    исчерпаны (текст цел, разбор можно запустить снова).
 *
 * `status` — **кэш** для списка: правду о разборе знает задача
 * (`GET /api/essays/:id` вычисляет статус из `distill_jobs`), а колонку
 * обновляет `DistillService` по завершении. Так список не делает N запросов в
 * очередь, но и не может «зависнуть» в неверном статусе.
 *
 * Удаление физическое (`DELETE /api/essays/:id`): мягкое удаление здесь не
 * нужно — сочинение не влияет на расписание повторений, а его ошибки вместе с
 * фрагментами текста (`excerpt`) удаляются вместе с ним.
 */
@Entity('essays')
@Index('IDX_essays_created_at', ['createdAt'])
@Index('IDX_essays_status', ['status'])
export class EssayEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /**
   * Тема сочинения (≤200 символов). Пустая строка — только у легаси-сочинений,
   * созданных старым `POST /api/progress/essay` (там темы не было).
   */
  @Column({ type: 'varchar', length: 200, default: '' })
  topic: string;

  /** `llm` — тему предложил репетитор, `manual` — вписал владелец. */
  @Column({ name: 'topic_source', type: 'varchar', length: 16, default: 'manual' })
  topicSource: EssayTopicSource;

  /** Текст сочинения целиком (≤8000 символов — столько же уходит в разбор). */
  @Column({ type: 'text', default: '' })
  text: string;

  /** Длина текста в словах: счётчик на экране и порог «≥30 слов» для отправки. */
  @Column({ name: 'word_count', type: 'integer', default: 0 })
  wordCount: number;

  /**
   * Статус (кэш разбора). `draft` | `submitted` | `reviewed` | `failed`.
   * Правду хранит задача `distill_jobs`; колонка обновляется её итогом.
   */
  @Column({ type: 'varchar', length: 16, default: 'draft' })
  status: EssayStatus;

  /** Задача разбора (`distill_jobs.id`); `null` — сочинение ещё не отправляли. */
  @Column({ name: 'distill_job_id', type: 'integer', nullable: true })
  distillJobId: number | null;

  /**
   * Подсказка репетитора к теме (1–2 предложения по-русски: что покрыть).
   *
   * Это не часть обязательной схемы сочинения, а контекст задания: экран
   * показывает подсказку рядом с темой, а модель её не разбирает.
   */
  @Column({ type: 'varchar', length: 400, nullable: true })
  hint: string | null;

  /** Сколько слов просил репетитор (80–150); `null` — тема была ручной. */
  @Column({ name: 'target_words', type: 'integer', nullable: true })
  targetWords: number | null;

  /**
   * Общий отзыв модели о сочинении (1–2 предложения по-русски), если она его дала.
   *
   * Отдельная колонка, а не строка журнала: отзыв — свойство сочинения (как тема
   * и текст), а `error_events` — append-only журнал отдельных ошибок, куда
   * суммарная оценка не ложится (её нельзя привязать к теме и `excerptHash`).
   * Заполняется дистилляцией: промпт просит `feedback` только для источника
   * `essay` (в чате и повторениях он не нужен).
   */
  @Column({ type: 'text', nullable: true })
  feedback: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime' })
  updatedAt: Date;
}
