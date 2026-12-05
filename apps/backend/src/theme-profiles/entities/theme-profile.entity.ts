import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { UserEntity } from '../../users/entities/user.entity';

/**
 * Профиль вида (`theme_profiles`) — сохранённая кастомизация темы.
 *
 * Зачем таблица: кастомизация должна переезжать между устройствами, но
 * **выбираться отдельно на каждом** (решение владельца 2026-12-05, D30).
 * Поэтому настройки вида лежат в профилях на сервере, а устройство помнит только
 * id активного профиля (cookie `theme_profile`) — правки профиля на телефоне
 * подхватываются на ноутбуке при следующем заходе.
 *
 * Ограничения:
 *   - не больше 3 профилей на пользователя (`ThemeProfilesService.create`,
 *     лимит проверяет сервер, не UI);
 *   - `name` — 1–40 символов после `trim` (колонка `varchar(40)`);
 *   - `settings_json` — `ThemeTune` из `theme-tune.ts` (JSON-строка, как
 *     `settings.value_json`): состав свободный, корректность обеспечивает
 *     сервис при чтении (битое → чистые темы, не `500`);
 *   - профили принадлежат пользователю (`user_id`, `ON DELETE CASCADE`): чужой
 *     профиль не виден и не правится (`404`, а не `403` — не подтверждаем
 *     существование чужих записей).
 *
 * В приложении пока один владелец, но изоляция по `user_id` уже здесь: иначе
 * «профили» стали бы общими для всех, кто однажды получит доступ.
 */
@Entity('theme_profiles')
@Index('IDX_theme_profiles_user_id', ['userId'])
export class ThemeProfileEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Владелец профиля. Индекс — по нему строится список (`GET /api/theme-profiles`). */
  @Column({ name: 'user_id', type: 'integer' })
  userId: number;

  /** Название профиля: 1–40 символов после `trim`, например «Моя тема». */
  @Column({ type: 'varchar', length: 40 })
  name: string;

  /** Настройки вида — JSON-строка `ThemeTune` (см. `theme-tune.ts`). */
  @Column({ name: 'settings_json', type: 'text', default: '{}' })
  settingsJson: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  /** Владелец (нужен для FK `ON DELETE CASCADE`; связи не выбираем). */
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: UserEntity;
}
