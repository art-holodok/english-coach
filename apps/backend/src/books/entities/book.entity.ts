import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  OneToMany,
} from 'typeorm';
import { BookChapterEntity } from './book-chapter.entity';

/**
 * Книга в библиотеке чтения (`docs/areas/backend-api-structure.md`).
 *
 * Одна книга = один загруженный файл (EPUB или FB2). Сам файл лежит на диске
 * (`BOOKS_DIR`, по умолчанию — папка `books/` рядом с файлом SQLite), в БД —
 * только метаданные и главы (`book_chapters`).
 *
 * Мягкое удаление (`deletedAt`): строку и главы не стираем, чтобы случайное
 * удаление не убивало прогресс чтения; файл на диске тоже остаётся. TypeORM
 * сам исключает такие строки из обычных выборок (`find`, `findOne`).
 */
@Entity('books')
export class BookEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Название: из метаданных файла, фолбэк — имя файла без расширения. */
  @Column({ type: 'varchar', length: 512 })
  title: string;

  /** Автор (может быть пустым — не у всех книг он есть в метаданных). */
  @Column({ type: 'varchar', length: 512, default: '' })
  author: string;

  /** Формат исходного файла: `epub` или `fb2`. */
  @Column({ type: 'varchar', length: 16 })
  format: 'epub' | 'fb2';

  /** Имя файла на диске внутри `BOOKS_DIR` (`<id>.<ext>`). */
  @Column({ name: 'file_name', type: 'varchar', length: 255, default: '' })
  fileName: string;

  /** Размер загруженного файла в байтах (для библиотеки). */
  @Column({ name: 'file_size', type: 'integer', default: 0 })
  fileSize: number;

  /** Число глав — чтобы библиотека не джойнила таблицу глав ради счётчика. */
  @Column({ name: 'chapter_count', type: 'integer', default: 0 })
  chapterCount: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  /** Мягкое удаление: книга скрыта из библиотеки, главы и файл на диске остаются. */
  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deletedAt: Date | null;

  @OneToMany(() => BookChapterEntity, (chapter) => chapter.book)
  chapters: BookChapterEntity[];
}
