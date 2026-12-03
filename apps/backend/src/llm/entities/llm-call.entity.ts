import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * Журнал вызовов LLM (`llm_calls`) — расход и диагностика шлюза.
 *
 * Одна строка = один вызов `LlmService.chat()` / `json()` / health-пинг.
 * Пишется и на успех, и на ошибку (иначе дневной лимит считал бы только
 * удачные вызовы, а 429/5xx тоже жгут квоту провайдера).
 *
 * Персональных данных нет: только модель, назначение, токены, время и статус.
 * Ни промптов, ни ответов здесь не храним (free-модели могут логировать
 * промпты — D27/`30-ai-and-agents.md`), ни ключа — тем более.
 *
 * Имя таблицы — `llm_calls` (архитектура: `docs/areas/database-structure.md`).
 */
@Entity('llm_calls')
export class LlmCallEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Модель, которой ушёл запрос (`...:free`); при отказе до вызова — `-`. */
  @Column({ type: 'varchar', length: 128 })
  model: string;

  /**
   * Куда пишем расход: `chat`, `translate`, `grade`, `extract`, `json`, `health`, `ping`.
   * Свободная строка, чтобы новые сценарии не требовали миграции.
   */
  @Column({ type: 'varchar', length: 32 })
  purpose: string;

  /** Токены промпта (0, если провайдер их не вернул). */
  @Column({ name: 'tokens_in', type: 'integer', default: 0 })
  tokensIn: number;

  /** Токены ответа. */
  @Column({ name: 'tokens_out', type: 'integer', default: 0 })
  tokensOut: number;

  /** Сколько длился вызов: от отправки до последнего байта. */
  @Column({ name: 'duration_ms', type: 'integer', default: 0 })
  durationMs: number;

  /** `ok` — ответ получен, `error` — отказ (см. `errorCode`). */
  @Column({ type: 'varchar', length: 16, default: 'ok' })
  status: string;

  /** Код ошибки шлюза (`llm_unavailable`, `llm_budget_exceeded`, ...); `null` у успеха. */
  @Column({ name: 'error_code', type: 'varchar', length: 64, nullable: true })
  errorCode: string | null;

  /**
   * Время вызова. Ставит БД (`datetime('now')`, UTC) — как в `app_opens`:
   * дневной лимит считает `date(created_at, 'localtime')`, поэтому запись и
   * агрегат должны жить в одном представлении времени (см. `LlmService.usedToday`).
   */
  @Index('IDX_llm_calls_created_at')
  @CreateDateColumn({ name: 'created_at', type: 'datetime' })
  createdAt: Date;
}
