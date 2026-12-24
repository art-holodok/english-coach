import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Учебниковое упражнение (`textbook_exercises`, D32, этап 10.2) — упражнение
 * из книги (например, синий Murphy), загруженное владельцем и разобранное в
 * интерактивный формат: пропуски с вводом или перетаскиванием слов из банка.
 *
 * Почему отдельная таблица, а не `exercise_recipes` (дневной набор на лексике):
 * у учебникового упражнения **свой** текст и свои эталоны, оно не собирается из
 * словаря по рецепту, а живёт как самостоятельная библиотечная единица.
 *
 * Колонки:
 *  - `title` (≤200) — заголовок упражнения;
 *  - `source` (≤200, nullable) — откуда упражнение («Murphy Unit 5»);
 *  - `instruction` (≤2000, nullable) — задание словами;
 *  - `bank_json` — JSON-массив слов банка для перетаскивания; `NULL` — режим
 *    ввода (`kind = 'typing'`);
 *  - `items_json` — JSON-массив пунктов `TextbookItem[]` (текст разрезан
 *    `segments`, эталоны в `answers`, допустимые варианты в `alternatives`);
 *  - `created_at`/`updated_at` — когда создано и когда правилось.
 *
 * `IDX_textbook_exercises_created_at` — список «свежие сверху». Попытки лежат в
 * `textbook_attempts` и удаляются вместе с упражнением (`TextbookService.remove`).
 */
@Entity('textbook_exercises')
@Index('IDX_textbook_exercises_created_at', ['createdAt'])
export class TextbookExerciseEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Заголовок упражнения (≤200 символов, обязателен). */
  @Column({ type: 'varchar', length: 200 })
  title: string;

  /** Источник («Murphy Unit 5»); `null` — не указан. */
  @Column({ type: 'varchar', length: 200, nullable: true })
  source: string | null;

  /** Задание словами (≤2000); `null` — не указано. */
  @Column({ type: 'varchar', length: 2000, nullable: true })
  instruction: string | null;

  /**
   * JSON-массив слов банка для перетаскивания (`["was","were",...]`) или
   * `NULL` — режим ввода. Пустой массив не пишем: `[]` и `NULL` — оба `typing`.
   */
  @Column({ name: 'bank_json', type: 'text', nullable: true })
  bankJson: string | null;

  /** JSON-массив пунктов `TextbookItem[]` (текст + эталоны + альтернативы). */
  @Column({ name: 'items_json', type: 'text', default: '[]' })
  itemsJson: string;

  /** Когда упражнение создали (UTC, ставит БД). */
  @Column({ name: 'created_at', type: 'datetime', default: () => "datetime('now')" })
  createdAt: Date;

  /** Когда упражнение последний раз правили (UTC). */
  @Column({ name: 'updated_at', type: 'datetime', default: () => "datetime('now')" })
  updatedAt: Date;
}
