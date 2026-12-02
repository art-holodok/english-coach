import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * Одно открытие приложения (метрика D25: «ежедневные открытия»).
 *
 * Пишется публичным `POST /api/app-opens` — фронтенд отмечает факт открытия
 * один раз за сессию браузера. Персональных данных нет: только время и источник,
 * поэтому таблица не привязана к пользователю.
 *
 * Имя таблицы в БД — `app_opens` (как в архитектуре: `docs/tutor/20-architecture.md`).
 */
@Entity('app_opens')
export class AppOpenEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /**
   * Когда приложение открыли. Значение ставит БД (`datetime('now')`, UTC) —
   * см. `AppOpensService.register()`, чтобы запись и агрегаты считались
   * в одном представлении времени.
   */
  @Index('IDX_app_opens_occurred_at')
  @CreateDateColumn({ name: 'occurred_at', type: 'datetime' })
  occurredAt: Date;

  /**
   * Откуда пришло открытие. Сейчас всегда `web`; колонка на будущее
   * (например, `pwa`, если понадобится разделять установленное приложение).
   */
  @Column({ type: 'varchar', length: 16, default: 'web' })
  source: string;
}
