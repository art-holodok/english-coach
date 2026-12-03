import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  Index,
  JoinColumn,
  ManyToOne,
  Unique,
} from 'typeorm';
import { BookEntity } from './book.entity';

/**
 * Глава книги: санитизированный HTML + служебные поля.
 *
 * Читалка тянет главы по одной (`GET /api/books/:id/chapters/:index`), поэтому
 * книга на 500 страниц не уезжает в браузер целиком.
 *
 * `length` — длина текста главы в символах (без тегов). По ней читалка считает
 * процент прочитанного и восстанавливает позицию: смещение хранится в символах,
 * а не в пикселях, поэтому одинаково работает на телефоне и на ноутбуке.
 */
@Entity('book_chapters')
@Unique('UQ_book_chapters_book_index', ['bookId', 'index'])
@Index('IDX_book_chapters_book_id', ['bookId'])
export class BookChapterEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'book_id', type: 'integer' })
  bookId: number;

  /** Порядковый номер главы в книге, с нуля (порядок чтения, не id). */
  @Column({ name: 'chapter_index', type: 'integer' })
  index: number;

  /** Заголовок главы (из `<title>`/первого заголовка документа); может быть пустым. */
  @Column({ type: 'varchar', length: 512, default: '' })
  title: string;

  /** Санитизированный HTML главы (только разрешённые теги, без атрибутов). */
  @Column({ type: 'text' })
  html: string;

  /** Длина текста главы в символах — для процента и восстановления позиции. */
  @Column({ type: 'integer', default: 0 })
  length: number;

  @ManyToOne(() => BookEntity, (book) => book.chapters, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'book_id' })
  book: BookEntity;
}
