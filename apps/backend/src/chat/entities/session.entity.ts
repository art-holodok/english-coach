import { Column, CreateDateColumn, DeleteDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Занятие (`sessions`) — контейнер разговора с репетитором.
 *
 * В v1 вид занятия один — `chat` (`kind` оставлен, чтобы позже приехали
 * `essay`/`speaking-text` без миграции). `title` появляется из первого
 * сообщения ученика (первые ~60 символов, без LLM), `summaryJson` — резюме
 * занятия (пишется позже, в контекст модели попадает, если есть).
 *
 * `occurredAt` — когда занятие было (обновляется при новой реплике, поэтому
 * список «продолжить» показывает свежие сверху), `createdAt` — когда создано.
 * Удаление мягкое: случайное «удалить» не убивает историю и расход токенов.
 */
@Entity('sessions')
export class SessionEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Вид занятия: пока всегда `chat`. */
  @Column({ type: 'varchar', length: 16, default: 'chat' })
  kind: string;

  /** Заголовок для списка: из первого сообщения либо «Занятие <дата>». */
  @Column({ type: 'varchar', length: 200, default: '' })
  title: string;

  /** Резюме занятия (`{ text }` и что угодно ещё); `null` — резюме ещё нет. */
  @Column({ name: 'summary_json', type: 'text', nullable: true })
  summaryJson: string | null;

  /** Когда занятие было: создание + каждая новая реплика. */
  @Index('IDX_sessions_occurred_at')
  @Column({ name: 'occurred_at', type: 'datetime' })
  occurredAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'datetime' })
  createdAt: Date;

  /** Мягкое удаление: занятие и его сообщения остаются в БД. */
  @DeleteDateColumn({ name: 'deleted_at', type: 'datetime', nullable: true })
  deletedAt: Date | null;
}
