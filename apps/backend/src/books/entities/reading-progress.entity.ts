import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  UpdateDateColumn,
  JoinColumn,
  ManyToOne,
} from 'typeorm';
import { BookEntity } from './book.entity';

/**
 * Прогресс чтения — одна запись на книгу (владелец в приложении один).
 *
 * Позиция хранится как «глава + смещение в символах текста главы», а не как
 * `scrollTop`: тогда она переносится между устройствами (Mac/Android) и не
 * зависит от размера шрифта и ширины окна.
 *
 * `percent` — доля прочитанного по главам (0–100), её присылает читалка:
 * сервер не знает, сколько страниц текста уже прокручено на экране.
 */
@Entity('reading_progress')
export class ReadingProgressEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Книга. Одна запись прогресса на книгу (`unique`). */
  @Column({ name: 'book_id', type: 'integer', unique: true })
  bookId: number;

  /** Номер текущей главы (с нуля). */
  @Column({ name: 'chapter_index', type: 'integer', default: 0 })
  chapterIndex: number;

  /** Смещение внутри главы в символах текста. */
  @Column({ name: 'char_offset', type: 'integer', default: 0 })
  charOffset: number;

  /** Прочитано, проценты 0–100 (одна цифра после запятой). */
  @Column({ type: 'real', default: 0 })
  percent: number;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @ManyToOne(() => BookEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'book_id' })
  book: BookEntity;
}
