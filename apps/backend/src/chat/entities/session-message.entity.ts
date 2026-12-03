import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Сообщение занятия (`session_messages`): реплика ученика или ответ репетитора.
 *
 * Порядок и сохранность: сообщение ученика пишется **до** вызова модели (иначе
 * оно терялось бы при обрыве), ответ — по завершении стрима. Если стрим
 * оборвался, частичный ответ сохраняется с `interrupted = true`: ученик видит,
 * что ответ неполный, а история не превращается в «вопрос без ответа».
 *
 * `tokensIn`/`tokensOut` приходят из `usage` провайдера; если он их не прислал —
 * `null` (не считаем на глаз). `role` — `user | assistant | system`.
 */
@Entity('session_messages')
@Index('IDX_session_messages_session_id', ['sessionId'])
export class SessionMessageEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Занятие, которому принадлежит реплика. */
  @Column({ name: 'session_id', type: 'integer' })
  sessionId: number;

  /** Кто говорит: `user` | `assistant` | `system`. */
  @Column({ type: 'varchar', length: 16 })
  role: string;

  /** Текст реплики как есть (markdown-минимум разбирает клиент). */
  @Column({ type: 'text', default: '' })
  content: string;

  /** Токены промпта по данным провайдера; `null` — провайдер не прислал. */
  @Column({ name: 'tokens_in', type: 'integer', nullable: true })
  tokensIn: number | null;

  /** Токены ответа; `null` — провайдер не прислал. */
  @Column({ name: 'tokens_out', type: 'integer', nullable: true })
  tokensOut: number | null;

  /** `true` — ответ оборвался (обрыв сети, отмена, ошибка модели). */
  @Column({ type: 'boolean', default: false })
  interrupted: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'datetime' })
  createdAt: Date;
}
