import { Entity, PrimaryGeneratedColumn, Column, Unique } from 'typeorm';

/**
 * Пользовательская настройка приложения (`settings`) — пары «ключ → JSON».
 *
 * Зачем отдельная таблица: часть поведения принадлежит владельцу (сколько новых
 * карточек в день, какая методика), а не коду. Первый ключ — `cards`
 * (`{ newPerDay }`), дальше здесь появятся методика и лимиты. Хранится
 * минимально: одна строка на раздел настроек, значение — JSON-строка.
 *
 * Валидация значений — в `SettingsService`: в БД может лежать что угодно
 * (например, после ручной правки), поэтому чтение всегда возвращает корректный
 * объект (неизвестное/битое значение заменяется дефолтом).
 */
@Entity('settings')
@Unique('UQ_settings_key', ['key'])
export class SettingEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Ключ раздела настроек (`cards`). Уникален (`UQ_settings_key`). */
  @Column({ type: 'varchar', length: 64 })
  key: string;

  /** Значение раздела — JSON-строка (`{"newPerDay":10}`). */
  @Column({ name: 'value_json', type: 'text' })
  valueJson: string;
}
